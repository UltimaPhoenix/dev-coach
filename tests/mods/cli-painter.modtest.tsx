// The hooks module of the plugin's CLI flavour, run by Claude Code's own test kit against the
// BUILT plugin (`node scripts/test-plugin-mods.mjs`, which needs `claude` on the PATH; vitest
// does not run this file). It holds what no unit test of card.ts can: that the module, loaded
// by the engine, learns the lesson format from what `devcoach-cli api` printed and paints the
// card accordingly, on a terminal and on a desktop.
import { expect, test } from "claude-code/testing";

const CARD = [
  "Fixed: the loop bound was off by one.",
  "",
  "> `🎓 devcoach` · typescript · mid",
  ">",
  "> **Bounds are checked at run time**",
  ">",
  "> An index past the end reads `undefined`.",
  "",
  "Did that land? ✅ knew it (y) · 💡 understood (u) · ❌ couldn't follow (n)",
].join("\n");

const TEAL_DARK = "#5eead4";

const message = <S extends "terminal" | "desktop">(surface: S) =>
  ({
    plugin: "devcoach-cli",
    surface,
    component: "AssistantMessage",
    props: { text: CARD, isFirstOfReply: true },
  }) as const;

/** What the Bash tool hands back for a command: what it printed, as its record's `stdout`. */
const printed = (stdout: string) => ({ result: { stdout, stderr: "", interrupted: false } });
/** …and for a `devcoach-cli api` call: the one JSON envelope, on one line. */
const envelope = (value: unknown): string => `${JSON.stringify(value)}\n`;

/** The label devcoach draws over a card it paints (the card's own header is not a Text of ours). */
const LABEL = { type: "Text", text: /^🎓 devcoach$/ } as const;

test("the card is painted in the format the command's answer names", async ($, on) => {
  // Nothing sits beneath the plugin: each hook here stands for the engine.
  on("config.list", () => ({ value: [{ key: "theme", value: "dark" }] }));
  let answer: unknown = { ok: true, result: { id: "a-lesson", lesson_format: "boxed" } };
  on("tool.call", () => printed(envelope(answer)));

  // Before any devcoach command ran: the default paint, a teal rail and a teal label.
  const terminal = await $.ui.mount(message("terminal"));
  expect((await terminal.find(LABEL))?.props.color).toBe(TEAL_DARK);
  expect((await terminal.find({ type: "Text", text: /^┃\n┃/ }))?.props.color).toBe(TEAL_DARK);
  expect(await terminal.find({ type: "Markdown", text: "Bounds are checked" })).toBeDefined();
  expect(
    (await terminal.findAll({ type: "Box" })).some((box) => box.props.borderStyle === "round"),
  ).toBe(false);

  // log_lesson answered `lesson_format: "boxed"`: the same card, in a closed frame.
  await $.tool.call({ tool: "Bash", command: 'devcoach-cli api log_lesson \'{"id":"a-lesson"}\'' });
  await terminal.redraw();
  const framed = (await terminal.findAll({ type: "Box" })).filter(
    (box) => box.props.borderStyle === "round",
  );
  expect(framed).toHaveLength(1);
  expect(framed[0]?.props.borderColor).toBe(TEAL_DARK);
  expect(await terminal.find({ type: "Text", text: /^┃\n┃/ })).toBeUndefined();

  // get_briefing answers the format as { name, instructions }: `quote` is the user asking for
  // no paint, so the drawing is Claude Code's own and devcoach adds no label of its own.
  answer = { ok: true, result: { lesson_format: { name: "quote", instructions: "…" } } };
  await $.tool.call({ tool: "Bash", command: "devcoach-cli api get_briefing" });
  await terminal.redraw();
  expect(await terminal.find(LABEL)).toBeUndefined();
  expect((await terminal.findAll({ type: "Box" })).some((box) => box.props.borderStyle)).toBe(
    false,
  );

  // Back to the default by name; a desktop draws the rail as a border of its own.
  answer = { ok: true, result: { lesson_format: "quote-color" } };
  await $.tool.call({ tool: "Bash", command: "devcoach-cli api log_lesson '{}'" });
  const desktop = await $.ui.mount(message("desktop"));
  const rail = (await desktop.findAll({ type: "Box" })).filter(
    (box) => box.props.borderStyle === "quote",
  );
  expect(rail).toHaveLength(1);
  expect(rail[0]?.props.borderColor).toBe(TEAL_DARK);
  await desktop.unmount();
  await terminal.unmount();
});

test("only devcoach's own two commands are read, and only an answer that succeeded", async ($, on) => {
  on("config.list", () => ({ value: [{ key: "theme", value: "dark" }] }));
  let stdout = envelope({ ok: true, result: { lesson_format: "boxed" } });
  on("tool.call", () => printed(stdout));
  const ui = await $.ui.mount(message("terminal"));
  const isBoxed = async (): Promise<boolean> => {
    await ui.redraw();
    return (await ui.findAll({ type: "Box" })).some((box) => box.props.borderStyle === "round");
  };

  // another command that happens to print the same JSON, another devcoach operation, another
  // program whose name merely starts the same way
  for (const command of [
    "cat notes.json",
    "devcoach-cli api get_lessons '{\"limit\":1}'",
    "devcoach-cli-old api log_lesson '{}'",
    "echo devcoach-cli api log_lesson",
  ]) {
    await $.tool.call({ tool: "Bash", command });
    expect(await isBoxed()).toBe(false);
  }
  // a failed call names no format, and text that is no envelope is not read
  stdout = envelope({
    ok: false,
    error: "log_lesson: invalid input",
    result: { lesson_format: "boxed" },
  });
  await $.tool.call({ tool: "Bash", command: "devcoach-cli api log_lesson '{}'" });
  expect(await isBoxed()).toBe(false);
  stdout = "not json";
  await $.tool.call({ tool: "Bash", command: "devcoach-cli api get_briefing" });
  expect(await isBoxed()).toBe(false);
  // …and the command itself, answered as it answers, is read
  stdout = envelope({ ok: true, result: { lesson_format: "boxed" } });
  await $.tool.call({ tool: "Bash", command: "devcoach-cli api get_briefing" });
  expect(await isBoxed()).toBe(true);
  await ui.unmount();
});

test("it is no watchdog: a session starts without a word about a server", async ($, on) => {
  const asked: string[] = [];
  on("mcp.connect", (_$, e) => {
    asked.push(JSON.stringify(e));
    return { value: { isConnected: false, reason: "failed", message: "x" } };
  });
  const toasts: unknown[] = [];
  on("ui.toast", (_$, e) => {
    toasts.push(e);
    return { value: undefined };
  });
  on("session.start", (_$, e) => ({ cwd: e.cwd }));
  await $.session.start({ cwd: "/", surface: "terminal", isInteractive: true });
  expect(asked).toEqual([]);
  expect(toasts).toEqual([]);
});
