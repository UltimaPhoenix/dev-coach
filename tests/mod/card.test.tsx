import { expect, test } from "claude-code/testing";

const CARD = [
  "Done.",
  "",
  "> `🎓 devcoach` · redis · senior",
  ">",
  "> **Cache stampede**",
  ">",
  "> A hot key expires for everyone at once.",
  ">",
  "> 💡 **Senior tip:** add jitter.",
  "",
  "Did that land? ✅ knew it (y) · 💡 understood (u) · ❌ couldn't follow (n)",
].join("\n");

const MESSAGE = {
  plugin: "devcoach-card",
  component: "AssistantMessage",
  requestId: "m1",
  props: { text: CARD, isFirstOfReply: true },
} as const;

for (const surface of ["terminal", "desktop", "vscode", "mobile"] as const) {
  test(`the card is drawn on ${surface}`, async ($, on) => {
    on("config.list", () => ({ value: [{ key: "theme", value: "dark" }] }));
    const ui = await $.ui.mount({ ...MESSAGE, surface });
    const label = await ui.find({ type: "Text", text: /devcoach/ });
    expect(label?.text).toContain("🎓 devcoach");
    const body = await ui.find({ type: "Markdown" });
    expect(body).toBeTruthy();
    const rail = await ui.find({ type: "Text", text: /┃/ });
    expect(Boolean(rail)).toBe(surface === "terminal");
    await ui.unmount();
  });
}

test("the format of the last saved lesson decides the paint", async ($, on) => {
  on("config.list", () => ({ value: [{ key: "theme", value: "light" }] }));
  let format = "boxed";
  // What Claude Code hands a tool.call hook for an MCP tool: the structured result as JSON text.
  on("tool.call", () => ({ result: JSON.stringify({ id: "t", lesson_format: format }) }));

  await $.tool.call({ tool: "mcp__plugin_devcoach_devcoach__log_lesson", id: "t" });
  let ui = await $.ui.mount({ ...MESSAGE, surface: "terminal" });
  expect(Boolean(await ui.find({ type: "Text", text: /devcoach/ }))).toBe(true);
  expect(Boolean(await ui.find({ type: "Text", text: /┃/ }))).toBe(false); // a frame, not the rail
  await ui.unmount();

  format = "quote";
  await $.tool.call({ tool: "mcp__devcoach__log_lesson", id: "t" });
  ui = await $.ui.mount({ ...MESSAGE, surface: "terminal" });
  // `quote` is never painted: the message goes to the engine as it is.
  expect(Boolean(await ui.find({ type: "Markdown" }))).toBe(false);
  await ui.unmount();
});
