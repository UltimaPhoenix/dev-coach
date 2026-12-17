// The transport as a value: how the model reaches devcoach's operations in this setup — the MCP
// server's tools ("mcp"), or shell commands ("cli"). The skill learns it from its transport file
// (assets/transports/<name>.md); every OTHER text that tells a model how to call an operation —
// the hook cues and primes, log_lesson's reply_check, a few operation descriptions — takes its
// words from here, so that no setup hears the other one's.
//
// The "cli" words follow one contract, and nothing else is assumed about the command:
//   devcoach api <operation> [<json-arguments> | -]     (`-`: the JSON on stdin; nothing: `{}`)
//   stdout: one JSON object, `{"ok":true,"result":…}` or `{"ok":false,"error":"…"}`
//   the command's name is DEVCOACH_COMMAND when set, else `devcoach`
//
// What they tell a model to TYPE is narrower than what the command takes: the arguments as ONE
// JSON object in single quotes, an apostrophe inside written '\''. Never the stdin form, which a
// model fills with a heredoc: Claude Code refuses a command whose heredoc holds a brace beside
// a quote ("Contains brace with quote character (expansion obfuscation)", seen on 2.1.340), and
// JSON always does. Inside single quotes a shell changes nothing, and only an apostrophe ends them.
//
// This module is on the path of every agent stop (src/api/hooks.ts reads it): no import at all.

export const TRANSPORTS = ["mcp", "cli"] as const;
export type Transport = (typeof TRANSPORTS)[number];

let pinned: Transport | null = null;

/**
 * Say which transport this process IS, whatever its environment says: the MCP server is "mcp",
 * a command that answers `devcoach api …` is "cli". `null` lets the environment decide again.
 * A hook process is neither — it cannot know which setup wired it — and reads the environment.
 */
export function pinTransport(transport: Transport | null): void {
  pinned = transport;
}

/**
 * The transport of this process: the pinned one, else `DEVCOACH_TRANSPORT`, else "mcp" (also
 * for a value that names no transport: today's setup must never change by accident).
 */
export function currentTransport(env: NodeJS.ProcessEnv = process.env): Transport {
  if (pinned) return pinned;
  const named = env.DEVCOACH_TRANSPORT?.trim().toLowerCase();
  return named === "cli" ? "cli" : "mcp";
}

/** The command a model types to reach devcoach in a shell: `DEVCOACH_COMMAND`, else `devcoach`. */
export function devcoachCommand(env: NodeJS.ProcessEnv = process.env): string {
  return env.DEVCOACH_COMMAND?.trim() || "devcoach";
}

/** An operation as the shell command of the "cli" transport: `devcoach api <operation> [input]`. */
export function apiCommand(operation: string, input?: string): string {
  return `${devcoachCommand()} api ${operation}${input ? ` ${input}` : ""}`;
}

/** The phrases that differ between transports, each named by the one place that says it. */
export interface Wording {
  /** The hook cues and primes (src/api/hooks.ts). */
  cue: {
    /** Onboarding cue: "…across all their projects (<this> for the detected stack…)". */
    readOnboarding: string;
    /** Onboarding cue: "…build the profile and save it by <this> before ending your turn." */
    saveOnboarding: string;
    /** The lesson cue's no-skill fallback: "fall back to: <this>; pick ONE untaught…". */
    readBriefing: string;
    /** The fallback's save, around what the body must be: "…band; <this>; THEN write the card…". */
    saveLesson(body: string): string;
    /** Declining a cue: "…does not warrant a lesson (…), <this>." and "silently <this> and…". */
    declineCue: string;
    /** "Work in silence: <this> ('checking your profile…')." */
    neverNarrate: string;
  };
  /** log_lesson's reply_check: "the title/body inside <this> are invisible to them". */
  lessonInput: string;
  /** The operation descriptions that name a transport (src/api/operations). */
  description: {
    /** log_lesson: "timestamp is always stamped <this> with the current time". */
    stampedBy: string;
    /** complete_onboarding: "directly to the path in <this> notebook_path field". */
    notebookPathOf: string;
    /** get_briefing, get_onboarding, get_profile: what follows the description, if anything. */
    sameData: Record<"briefing" | "onboarding" | "profile", string>;
  };
}

/** Today's words, byte for byte: the hooks' and the MCP wire's golden records hold them. */
const MCP: Wording = {
  cue: {
    readOnboarding: "call get_onboarding",
    saveOnboarding: "calling the devcoach `complete_onboarding` MCP tool (not a shell command)",
    readBriefing: "call get_briefing (one call: profile, taught topics, notebook)",
    saveLesson: (body) => `call log_lesson silently (body = ${body})`,
    declineCue: "call the devcoach `skip_lesson` tool with a one-line reason",
    neverNarrate: "never narrate devcoach tool calls or resource reads",
  },
  lessonInput: "this tool call's ARGUMENTS",
  description: {
    stampedBy: "server-side",
    notebookPathOf: "devcoach://onboarding's",
    sameData: {
      briefing:
        " Same data as the devcoach://briefing resource — call the tool, it needs no server name.",
      onboarding: " Same data as the devcoach://onboarding resource.",
      profile: " Same data as the devcoach://profile resource.",
    },
  },
};

/** The same sentences for a model that reaches devcoach through its shell. */
function cli(): Wording {
  return {
    cue: {
      readOnboarding: `run \`${apiCommand("get_onboarding")}\``,
      saveOnboarding:
        `running \`${apiCommand("complete_onboarding", `'{"topics":{"<topic>":<0-10>},"groups":{"<Group>":["<topic>"]}}'`)}\` ` +
        "in your shell",
      readBriefing:
        `run \`${apiCommand("get_briefing")}\` (one command; the \`result\` of the JSON it ` +
        "prints has the profile, the taught topics and the notebook)",
      saveLesson: (body) =>
        `run \`${apiCommand("log_lesson", "'<json>'")}\` silently, with the lesson as ONE JSON ` +
        "object in single quotes (an apostrophe inside it is written `'\\''`; no heredoc) — `id` " +
        "(a kebab-case slug of the title), `topic_id`, `categories` (a list), " +
        `\`title\`, \`level\` (junior | mid | senior), \`summary\` and \`body\` (${body})`,
      declineCue: `run \`${apiCommand("skip_lesson", `'{"reason":"<one line, no apostrophe: why no lesson>"}'`)}\``,
      neverNarrate: "never narrate devcoach commands",
    },
    lessonInput: "this command's JSON input",
    description: {
      stampedBy: "by devcoach",
      notebookPathOf: "get_onboarding's",
      sameData: { briefing: "", onboarding: "", profile: "" },
    },
  };
}

/** The words of a transport: this process's own unless one is named. */
export function wording(transport: Transport = currentTransport()): Wording {
  return transport === "cli" ? cli() : MCP;
}
