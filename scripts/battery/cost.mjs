// What a lesson costs, counted in conversations: the battery's sessions, or Claude Code's own
// transcripts (~/.claude/projects/…/*.jsonl). It spends no tokens.
//
//   npm run battery -- cost [<file or folder>…]     nothing named: the last round of sessions
//     --context 25000,100000,400000   price each flow at these context sizes, in tokens
//     --later-calls 0                 the model calls that follow in the session: each reads again
//                                     what the lesson left in the conversation
//     --json                          the same numbers as JSON, one record for each lesson or decline
//
// A lesson costs the model calls that would not exist without it. Each of them reads the whole
// conversation again, so the same lesson costs more in a long session: what it adds and what it
// writes stay the same, what is read again grows with the context. That is why a flow is priced at
// several context sizes, and why two flows are compared at the same one.
//
// It prints numbers and the names of operations: never a word of a conversation.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { LAB, tilde } from "./shared.mjs";

/**
 * USD for a million tokens: read from the cache, written to the one-hour cache (the one Claude
 * Code uses), written by the model. From platform.claude.com/docs/en/about-claude/pricing, read on
 * 2026-12-22. Haiku 5.5 costs more for a prompt over 100,000 tokens.
 */
export const PRICES = {
  haiku: {
    name: "Haiku 5.5",
    read: 0.01,
    write: 0.2,
    output: 0.5,
    over: { tokens: 100_000, read: 0.05, write: 1, output: 2.5 },
  },
  sonnet: { name: "Sonnet 5.6", read: 0.1, write: 4, output: 10 },
  opus: { name: "Opus 5.6", read: 0.2, write: 8, output: 20 },
  fable: { name: "Fable 5.2", read: 0.2, write: 16, output: 40 },
};

/** The sizes a flow is priced at unless --context names others: a short session, a long one, a very long one. */
const CONTEXTS = [25_000, 100_000, 400_000];

/** Used only where no result of these conversations could be measured against its tokens. */
const ASSUMED_CHARS_PER_TOKEN = 3;

// ── What devcoach leaves in a conversation ────────────────────────────────────
/** A card's first line, in the quote formats and in bands. */
const CARD_HEADER = /^(?:> ?)*(?:`🎓 devcoach`|###\s*─+\s*🎓 devcoach)/m;
/** What Claude Code puts in the conversation when a skill is loaded. */
const SKILL_TEXT = /^Base directory for this skill: [^\n]*devcoach/;
const SKILL_FILE = /skills[\\/]+devcoach[^"]*\.(?:md|html)/;
/** How the hooks open what they ask, where a transcript keeps their text and not their answer. */
export const ASKED_AT_STOP = "devcoach: a lesson is due";
export const ASKED_AT_PROMPT = "devcoach: the lesson pacing threshold";

const parsed = (line) => {
  try {
    return JSON.parse(line);
  } catch {
    return null;
  }
};
const sum = (list, pick = (one) => one) => list.reduce((total, one) => total + pick(one), 0);

/** The characters of a tool's result, as the model receives it. */
function sizeOf(content) {
  if (typeof content === "string") return content.length;
  if (!Array.isArray(content)) return 0;
  return sum(content, (block) => block?.text?.length ?? JSON.stringify(block ?? "").length);
}

/** What a tool call has to do with devcoach: its operations, its skill, its tools, its files. */
function usesOf({ name = "", input = {} }) {
  if (name.startsWith("mcp__") && /devcoach/.test(name)) return [name.replace(/^.*__/, "")];
  const said = JSON.stringify(input);
  if (name === "Bash")
    return [...said.matchAll(/devcoach(?:-cli)? api (\w+)/g)].map((match) => match[1]);
  if (name === "Skill" && /devcoach/.test(said)) return ["Skill"];
  if (name === "ToolSearch" && /devcoach|log_lesson|skip_lesson|get_briefing/.test(said))
    return ["ToolSearch"];
  if (name === "Read" && SKILL_FILE.test(said)) return ["Read"];
  return [];
}

/** One block of a model's answer as sizes: its characters, and how many of them are a lesson card. */
function blockOf(block) {
  if (block?.type === "text") {
    const start = block.text.search(CARD_HEADER);
    return { text: block.text.length, card: start < 0 ? 0 : block.text.length - start };
  }
  if (block?.type !== "tool_use") return null;
  return { id: block.id, tool: JSON.stringify(block.input ?? {}).length, uses: usesOf(block) };
}

// ── Reading a conversation ────────────────────────────────────────────────────
// Two shapes, one reader. A battery session is Claude Code's stream: a turn ends with a `result`
// event, a call's real output comes in a `message_delta` (kept by sessions.mjs), a hook's answer in
// a `hook_response`. A transcript has one line for each block: a turn starts with what the user
// typed, and the usage of a call is on its lines.
const isTranscript = (event) => "isSidechain" in event || "parentUuid" in event;
/** A subagent's calls are not the conversation's. */
const isAside = (event) =>
  event.isSidechain === true || (event.parent_tool_use_id ?? null) !== null;

const newCall = (reader, message) => ({
  id: message.id,
  turn: reader.turn,
  model: message.model ?? "?",
  blocks: [],
  input: 0,
  written: 0,
  read: 0,
  output: 0,
  thinking: 0,
  thinkingGuess: reader.thinkingAhead,
  isMeasured: false,
});

/** The call of a message, known or new, with what it read as the API counted it. */
function callOf(reader, message) {
  let call = reader.byId.get(message.id);
  if (!call) {
    call = newCall(reader, message);
    reader.thinkingAhead = 0;
    reader.byId.set(message.id, call);
    reader.calls.push(call);
  }
  const usage = message.usage ?? {};
  call.model = message.model ?? call.model;
  call.input = usage.input_tokens ?? call.input;
  call.written = usage.cache_creation_input_tokens ?? call.written;
  call.read = usage.cache_read_input_tokens ?? call.read;
  return call;
}

function readAnswer(reader, event) {
  const message = event.message ?? {};
  if (!message.id) return;
  const call = callOf(reader, message);
  const usage = message.usage ?? {};
  if (isTranscript(event)) {
    call.output = Math.max(call.output, usage.output_tokens ?? 0);
    call.isMeasured = true;
  }
  for (const block of message.content ?? []) {
    const one = blockOf(block);
    if (one && !(one.id && call.blocks.some((known) => known.id === one.id))) call.blocks.push(one);
  }
}

/** The devcoach hook text inside a transcript's line, wherever that version of Claude Code put it. */
function askedIn(value, found = { chars: 0, atStop: false }) {
  if (typeof value === "string") {
    for (const [opening, atStop] of [
      [ASKED_AT_STOP, true],
      [ASKED_AT_PROMPT, false],
    ]) {
      const start = value.indexOf(opening);
      if (start >= 0 && value.length - start > found.chars)
        Object.assign(found, { chars: value.length - start, atStop });
    }
  } else if (value && typeof value === "object")
    for (const inner of Object.values(value)) askedIn(inner, found);
  return found;
}

function noteAsked(reader, { chars, atStop }) {
  if (chars) reader.asked.push({ turn: reader.turn, before: reader.calls.length, chars, atStop });
}

/** A hook's answer in a battery session: what it adds to the conversation is devcoach's when it says so. */
function readHookAnswer(reader, event) {
  const answer = parsed(event.output ?? event.stdout ?? "") ?? {};
  const text = answer.hookSpecificOutput?.additionalContext ?? answer.reason ?? "";
  if (!/devcoach/.test(text)) return;
  const atStop = /stop|afteragent/i.test(event.hook_event ?? "");
  noteAsked(reader, { chars: text.length, atStop });
}

function readUser(reader, event) {
  const content = event.message?.content;
  const blocks = Array.isArray(content) ? content : [{ type: "text", text: String(content ?? "") }];
  const results = blocks.filter((block) => block?.type === "tool_result");
  for (const block of results)
    reader.results.set(block.tool_use_id, {
      chars: sizeOf(block.content),
      failed: Boolean(block.is_error),
    });
  const text = blocks.map((block) => (block?.type === "text" ? block.text : "")).join("");
  if (event.isMeta || event.isSynthetic) {
    if (SKILL_TEXT.test(text))
      reader.loads.push({ turn: reader.turn, before: reader.calls.length, chars: text.length });
    return;
  }
  const asked = askedIn(text);
  // What the stop hook asks is no new turn, whoever the transcript says it comes from.
  if (isTranscript(event) && text && !results.length && !asked.atStop) reader.turn += 1;
  noteAsked(reader, asked);
}

function readSystem(reader, event) {
  if (event.subtype === "thinking_tokens") reader.thinkingAhead = event.estimated_tokens ?? 0;
  else if (event.subtype === "hook_response") readHookAnswer(reader, event);
  else if (isTranscript(event)) noteAsked(reader, askedIn(event));
}

/**
 * The real output of a call, which the stream says only when the call ends. A call that wrote
 * nothing to show (the empty reply after a decline) has no other line: it is counted from this one.
 */
function readStream(reader, { event = {}, api_message_id: id }) {
  if (event.type !== "message_delta" || !id) return;
  const usage = event.usage ?? {};
  Object.assign(callOf(reader, { id, usage }), {
    output: usage.output_tokens ?? 0,
    thinking: usage.output_tokens_details?.thinking_tokens ?? 0,
    isMeasured: true,
  });
}

function readTurnEnd(reader, event) {
  const usage = event.usage ?? {};
  reader.turns.set(reader.turn, {
    output: usage.output_tokens ?? 0,
    thinking: usage.output_tokens_details?.thinking_tokens ?? 0,
  });
  reader.turn += 1;
}

const READERS = {
  assistant: readAnswer,
  user: readUser,
  system: readSystem,
  attachment: (reader, event) => noteAsked(reader, askedIn(event)),
  stream_event: readStream,
  result: readTurnEnd,
};

/** `total` shared among weights; equally when they are all zero. */
function shared(total, weights) {
  const all = sum(weights);
  return weights.map((weight) => (all ? (total * weight) / all : total / weights.length));
}

const visible = (call) => sum(call.blocks, (block) => (block.text ?? 0) + (block.tool ?? 0));

/**
 * A stream without `message_delta` lines says the output of a whole turn only: it is shared among
 * the turn's calls, the visible part by their characters and the thinking by Claude Code's own
 * running estimate. Such an output is marked as not measured.
 */
function guessOutputs(reader) {
  for (const [turn, total] of reader.turns) {
    const calls = reader.calls.filter((call) => call.turn === turn);
    const unknown = calls.filter((call) => !call.isMeasured);
    if (!unknown.length) continue;
    const known = calls.filter((call) => call.isMeasured);
    const left = Math.max(0, total.output - sum(known, (call) => call.output));
    const thinking = Math.min(left, Math.max(0, total.thinking - sum(known, (c) => c.thinking)));
    const written = shared(left - thinking, unknown.map(visible));
    const thought = shared(
      thinking,
      unknown.map((call) => call.thinkingGuess),
    );
    unknown.forEach((call, i) => {
      call.output = written[i] + thought[i];
      call.thinking = thought[i];
    });
  }
}

/** A conversation as calls, results and what devcoach's hooks and skill added: sizes, no text. */
export function readConversation(text) {
  const reader = {
    calls: [],
    byId: new Map(),
    results: new Map(),
    loads: [],
    asked: [],
    turns: new Map(),
    turn: 0,
    thinkingAhead: 0,
  };
  for (const line of text.split("\n")) {
    const event = line && parsed(line);
    if (event && !isAside(event)) READERS[event.type]?.(reader, event);
  }
  guessOutputs(reader);
  const { calls, results, loads, asked } = reader;
  return { calls, results, loads, asked };
}

// ── A lesson, or a decline, in a turn ─────────────────────────────────────────
const usesIn = (call) => call.blocks.flatMap((block) => block.uses ?? []);
const cardIn = (call) => sum(call.blocks, (block) => block.card ?? 0);
const isDevcoachs = (call) => usesIn(call).length > 0 || cardIn(call) > 0;
const callsATool = (call) => call.blocks.some((block) => block.id);
const doesOtherWork = (call) => call.blocks.some((block) => block.id && !block.uses.length);
const totalOf = (call) => call.input + call.written + call.read;

/** What is no operation of devcoach's: loading its skill, finding its tools, reading its files. */
const NO_OPERATION = ["Skill", "ToolSearch", "Read"];

/**
 * What a turn is for devcoach. `lesson`: saved with log_lesson. `decline`: skip_lesson. `card`: a
 * lesson card in the reply and no operation of devcoach's at all. `silent`: a hook asked and
 * nothing shows it. Anything else devcoach did (a course, a share, a question about the log) is
 * no lesson: null.
 */
function kindOf(calls, asked) {
  const uses = calls.flatMap(usesIn);
  if (uses.includes("log_lesson")) return "lesson";
  if (uses.includes("skip_lesson")) return "decline";
  if (uses.some((use) => !NO_OPERATION.includes(use))) return null;
  if (calls.some(cardIn)) return "card";
  return !uses.length && asked.length ? "silent" : null;
}

/** The share of a call's output that is the lesson's: its devcoach calls and its card, by characters. */
function lessonShare(call, isExtra) {
  let lesson = 0;
  let rest = 0;
  for (const block of call.blocks) {
    if (block.id) {
      if (block.uses.length) lesson += block.tool;
      else rest += block.tool;
    } else {
      // In a call that exists for the lesson, a text with no card is the lesson's too.
      const own = block.card || (isExtra && !cardIn(call) ? block.text : 0);
      lesson += own;
      rest += block.text - own;
    }
  }
  if (lesson + rest === 0) return isExtra ? 1 : 0;
  return lesson / (lesson + rest);
}

/** The characters of the results of the uses that `picks` chooses. */
function resultsOf(conversation, calls, picks) {
  const blocks = calls.flatMap((call) => call.blocks).filter((block) => block.id);
  const chosen = blocks.filter((block) => block.uses.some(picks));
  return sum(chosen, (block) => conversation.results.get(block.id)?.chars ?? 0);
}

function sizesOf(conversation, calls, turn, asked, answer) {
  const blocks = calls.flatMap((call) => call.blocks);
  const is = (name) => (use) => use === name;
  return {
    skill: sum(
      conversation.loads.filter((load) => load.turn === turn),
      (load) => load.chars,
    ),
    search: resultsOf(conversation, calls, is("ToolSearch")),
    briefing: resultsOf(conversation, calls, is("get_briefing")),
    files: resultsOf(conversation, calls, is("Read")),
    answer: resultsOf(conversation, calls, is(answer)),
    input: sum(
      blocks.filter((block) => block.uses?.includes(answer)),
      (block) => block.tool,
    ),
    card: sum(calls, cardIn),
    hook: sum(asked, (one) => one.chars),
  };
}

/**
 * One turn as a lesson's cost, or null when the turn has none.
 *
 * The extra calls are the ones after the first that touches devcoach, and that one too when the
 * turn had already ended and a stop hook made it go on (the call before it called no tool).
 * `context` is what the first extra call reads from the cache: the conversation as it was.
 * `own` is what the extra calls read beyond that, `fresh` what they found new, `output` what the
 * model wrote for the lesson, `left` what stays in the conversation when the turn is over.
 * `mixed`: other work went on among those calls, so they cannot be told apart from it.
 */
function episodeOf(conversation, turn, calls) {
  const asked = conversation.asked.filter((one) => one.turn === turn);
  const kind = kindOf(calls, asked);
  if (!kind) return null;
  const ended = (i) => i > 0 && !callsATool(calls[i - 1]);
  const first =
    kind === "silent" ? calls.findIndex((_, i) => ended(i)) : calls.findIndex(isDevcoachs);
  const span = first < 0 ? [] : calls.slice(first);
  const isForced = first >= 0 && ended(first);
  const extras = isForced ? span : span.slice(1);
  const lessonOutput = (call) => call.output * lessonShare(call, extras.includes(call));
  const before = isForced ? calls[first - 1] : span[0];
  const carried = !extras.length ? 0 : before.output - (isForced ? 0 : lessonOutput(before));
  const fresh = sum(extras, (call) => call.written + call.input);
  const context = extras.length ? extras[0].read : totalOf(span[0] ?? calls.at(-1));
  const answer = kind === "decline" ? "skip_lesson" : "log_lesson";
  return {
    kind,
    model: calls.find((call) => call.model !== "?")?.model ?? "?",
    askedBy: asked.length ? (asked.some((one) => one.atStop) ? "stop" : "prompt") : "nobody",
    mixed: span.some(doesOtherWork),
    isMeasured: span.every((call) => call.isMeasured),
    uses: span.flatMap(usesIn),
    calls: extras.length,
    context,
    own: Math.max(0, sum(extras, (call) => call.read) - extras.length * context),
    fresh,
    output: sum(span, lessonOutput),
    left: Math.max(0, fresh - carried) + (span.length ? lessonOutput(span.at(-1)) : 0),
    // A prime is in a call that would exist anyway: only its characters say what it adds.
    hookChars: isForced ? 0 : sum(asked, (one) => one.chars),
    sizes: sizesOf(conversation, span, turn, asked, answer),
  };
}

/** Every lesson and decline of a conversation, in order. */
export function episodesOf(conversation) {
  const turns = Map.groupBy(conversation.calls, (call) => call.turn);
  return [...turns].map(([turn, calls]) => episodeOf(conversation, turn, calls)).filter(Boolean);
}

/**
 * Characters for one token, measured here: where ONE call follows devcoach's results and the
 * output of the call before is known, the tokens it found new, less that output, are those
 * results. A search for tools is left out: its result stands for definitions it does not hold.
 */
export function charsPerToken(conversations) {
  let chars = 0;
  let tokens = 0;
  let samples = 0;
  for (const { calls, results, loads } of conversations)
    calls.forEach((call, i) => {
      const before = calls[i - 1];
      if (!before?.isMeasured || before.turn !== call.turn) return;
      const blocks = before.blocks.filter((block) => block.id);
      if (!blocks.length || blocks.some((block) => block.uses.join() === "ToolSearch")) return;
      const added =
        sum(blocks, (block) => results.get(block.id)?.chars ?? 0) +
        sum(
          loads.filter((load) => load.before === i),
          (load) => load.chars,
        );
      const found = call.written + call.input - before.output;
      if (added < 400 || found < 50) return;
      chars += added;
      tokens += found;
      samples += 1;
    });
  return samples >= 3
    ? { value: chars / tokens, samples }
    : { value: ASSUMED_CHARS_PER_TOKEN, samples: 0 };
}

// ── The numbers of a round ────────────────────────────────────────────────────
const KINDS = {
  lesson: "A lesson saved with log_lesson",
  decline: "A decline, with skip_lesson",
  card: "A lesson card with no devcoach call",
  silent: "Asked, and nothing done (a decline, where none needs a call)",
};
const NUMBERS = ["calls", "context", "own", "fresh", "output", "left", "hook"];
const SIZES = {
  skill: "the skill's text",
  search: "the search for its tools",
  briefing: "get_briefing's answer",
  files: "files of the skill, read",
  answer: "the answer of the operation",
  input: "what the model sent to it",
  card: "the card",
  hook: "the hook's text",
};
const mean = (list, pick) => (list.length ? sum(list, pick) / list.length : 0);

/** The means of one kind of episode: over the ones not mixed with other work. */
function summaryOf(episodes, ratio) {
  const counted = episodes.filter((episode) => !episode.mixed);
  const withHook = counted.map((episode) => ({ ...episode, hook: episode.hookChars / ratio }));
  const means = Object.fromEntries(NUMBERS.map((key) => [key, mean(withHook, (one) => one[key])]));
  const sizes = Object.fromEntries(
    Object.keys(SIZES).map((key) => {
      const present = counted.filter((episode) => episode.sizes[key] > 0);
      return [key, { chars: mean(present, (one) => one.sizes[key]), in: present.length }];
    }),
  );
  const askedBy = Object.groupBy(counted, (episode) => episode.askedBy);
  return {
    all: episodes.length,
    counted: counted.length,
    measured: counted.filter((episode) => episode.isMeasured).length,
    fewestCalls: Math.min(...counted.map((episode) => episode.calls)),
    mostCalls: Math.max(...counted.map((episode) => episode.calls)),
    askedBy: Object.fromEntries(Object.entries(askedBy).map(([who, list]) => [who, list.length])),
    ...means,
    sizes,
  };
}

/**
 * The price of one episode of this summary in a conversation of `context` tokens: each extra call
 * reads the context and what the lesson added before it; `laterCalls` calls read what it left.
 */
export function priceAt(summary, context, prices, laterCalls = 0) {
  const { read, write, output } =
    prices.over && context > prices.over.tokens ? prices.over : prices;
  const readAgain = summary.calls * context + summary.own + laterCalls * summary.left;
  const added = summary.fresh + summary.hook;
  return (readAgain * read + added * write + summary.output * output) / 1e6;
}

/** The two ways to a lesson: a hook asked for it, or nobody did (the user asked, in words). */
const WAYS = { hook: "that a hook asked for", nobody: "that no hook asked for" };
const wayOf = (episode) => (episode.askedBy === "nobody" ? "nobody" : "hook");

/**
 * Everything the command prints, as data: one summary for each kind of episode found, and under
 * `ways` the same kind apart for each way to it, where a kind came both ways.
 */
export function costOf(texts) {
  const conversations = texts.map(readConversation);
  const ratio = charsPerToken(conversations);
  const episodes = conversations.flatMap((conversation, file) =>
    episodesOf(conversation).map((episode) => ({ file, ...episode })),
  );
  const kinds = {};
  for (const kind of Object.keys(KINDS)) {
    const those = episodes.filter((episode) => episode.kind === kind);
    if (!those.length) continue;
    kinds[kind] = summaryOf(those, ratio.value);
    const ways = Object.entries(Object.groupBy(those, wayOf));
    if (ways.length > 1)
      kinds[kind].ways = Object.fromEntries(
        ways.map(([way, list]) => [way, summaryOf(list, ratio.value)]),
      );
  }
  const models = [...new Set(episodes.map((episode) => episode.model))];
  return { conversations: texts.length, models, charsPerToken: ratio, kinds, episodes };
}

// ── What is printed ───────────────────────────────────────────────────────────
const whole = (number) => Math.round(number).toLocaleString("en");
const usd = (number) => `$${number.toFixed(number < 0.1 ? 4 : 2)}`;
const row = (label, value) => `  ${label.padEnd(30)}${value}`;

function pricesOf(summary, contexts, laterCalls) {
  const sizes = [Math.round(summary.context), ...contexts];
  const lines = [row("priced at a context of", sizes.map((one) => whole(one).padEnd(11)).join(""))];
  for (const prices of Object.values(PRICES)) {
    const cells = sizes.map((size) => usd(priceAt(summary, size, prices, laterCalls)).padEnd(11));
    lines.push(row(`  ${prices.name}`, cells.join("")));
  }
  return lines;
}

function linesOf(name, summary, { contexts, laterCalls }) {
  const { all, counted, measured } = summary;
  const title = `${name}: ${all}`;
  if (!counted) return ["", `${title} (all mixed with other work: none can be counted)`];
  const asked = Object.entries(summary.askedBy).map(([who, count]) => `${who} ${count}`);
  const readAgain = summary.calls * summary.context + summary.own;
  const hook = summary.hook
    ? ` + ${whole(summary.hook)} for the hook's text (from its characters)`
    : "";
  const guessed =
    measured === counted
      ? ""
      : ` (shared by characters in ${counted - measured}: no output kept for each call)`;
  const lines = [
    "",
    all === counted ? title : `${title} (${counted} counted, the others mixed with other work)`,
    row("asked by", asked.join(" · ")),
    row(
      "extra model calls",
      `${summary.calls.toFixed(1)} (${summary.fewestCalls} to ${summary.mostCalls})`,
    ),
    row("context when it came", `${whole(summary.context)} tokens`),
    row(
      "read again",
      `${whole(readAgain)} tokens: ${summary.calls.toFixed(1)} × the context + ${whole(summary.own)} of its own`,
    ),
    row("new", `${whole(summary.fresh)} tokens${hook}`),
    row("written by the model", `${whole(summary.output)} tokens${guessed}`),
    row("stays in the conversation", `about ${whole(summary.left + summary.hook)} tokens`),
    "  what devcoach put there, in characters (and in how many):",
  ];
  for (const [key, label] of Object.entries(SIZES)) {
    const size = summary.sizes[key];
    if (size.in) lines.push(row(`  ${label}`, `${whole(size.chars)} (${size.in} of ${counted})`));
  }
  return [...lines, ...pricesOf(summary, contexts, laterCalls)];
}

/** The report as lines of text. */
export function report(cost, { contexts = CONTEXTS, laterCalls = 0 } = {}) {
  const { conversations, models, charsPerToken: ratio, kinds } = cost;
  const lines = [
    `What a lesson costs: ${conversations} conversation${conversations === 1 ? "" : "s"}${models.length ? `, ${models.join(", ")}` : ""}`,
  ];
  if (!Object.keys(kinds).length) return [...lines, "No lesson and no decline in them."];
  lines.push(
    ratio.samples
      ? `Characters for one token: ${ratio.value.toFixed(2)}, measured on ${ratio.samples} results`
      : `Characters for one token: ${ratio.value} (assumed: no result here can be measured)`,
  );
  if (laterCalls) lines.push(`Priced with ${laterCalls} later calls that read again what stays.`);
  for (const [kind, summary] of Object.entries(kinds)) {
    // A kind that came both ways is shown for each: a lesson a hook asks for and one the user
    // asks for do not cost the same.
    const apart = Object.entries(summary.ways ?? {}).map(([way, one]) => [
      `${KINDS[kind]}, ${WAYS[way]}`,
      one,
    ]);
    for (const [name, one] of apart.length ? apart : [[KINDS[kind], summary]])
      lines.push(...linesOf(name, one, { contexts, laterCalls }));
  }
  return lines;
}

/** One lesson or decline on one line, for the session that made it. */
export function briefly(episode) {
  const { kind, calls, context, own, fresh, output, mixed } = episode;
  const numbers = `${calls} extra calls · ${whole(calls * context + own)} read again · ${whole(fresh)} new · ${whole(output)} written`;
  return `${kind}: ${numbers}${mixed ? " (mixed with other work)" : ""}`;
}

// ── The command ───────────────────────────────────────────────────────────────
/** The conversations in a path: the file itself, or every .jsonl under the folder. */
function conversationsIn(path) {
  if (!statSync(path).isDirectory()) return [path];
  return readdirSync(path, { recursive: true })
    .filter((name) => String(name).endsWith(".jsonl"))
    .map((name) => join(path, String(name)))
    .sort();
}

/** The conversations of the last round of sessions that kept any. */
function lastRound() {
  const results = join(LAB, "results");
  const rounds = existsSync(results) ? readdirSync(results).sort().reverse() : [];
  const kept = rounds.map((round) => join(results, round, "conversations")).find(existsSync);
  return kept ? [kept] : [];
}

const USAGE =
  "usage: npm run battery -- cost [--context 25000,100000] [--later-calls 0] [--json] [<file or folder>…]";

function main(args) {
  const option = (name, fallback) => {
    const i = args.indexOf(name);
    return i < 0 ? fallback : args.splice(i, 2)[1];
  };
  const contexts = String(option("--context", CONTEXTS.join(",")))
    .split(",")
    .map(Number);
  const laterCalls = Number(option("--later-calls", "0"));
  const asJson = args.includes("--json");
  const named = args.filter((arg) => !arg.startsWith("--"));
  const paths = named.length ? named : lastRound();
  const missing = paths.find((path) => !existsSync(path));
  if (!paths.length || missing || contexts.some(Number.isNaN) || Number.isNaN(laterCalls)) {
    console.log(missing ? `No such file or folder: ${missing}` : USAGE);
    process.exit(2);
  }
  const files = paths.flatMap(conversationsIn);
  const cost = costOf(files.map((file) => readFileSync(file, "utf8")));
  if (asJson) {
    const episodes = cost.episodes.map((one) => ({ ...one, file: basename(files[one.file]) }));
    console.log(JSON.stringify({ ...cost, episodes }, null, 2));
    return;
  }
  if (!named.length) console.log(`The last round: ${tilde(paths[0])}`);
  for (const line of report(cost, { contexts, laterCalls })) console.log(line);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main(process.argv.slice(2));
