// The plugin's slash commands, written for a flavour from ONE source (assets/commands/*.md).
// A command names devcoach's operations and never says how one is called; like the skill, it has
// a slot for that, and here the front matter needs it too (what a command may call without
// asking depends on how it calls). The source says:
//
//   operations: open_ui, stop_ui      the operations the command runs → the flavour's
//   tools: Read(*)                    `allowed-tools`, after any tool the command needs anyway: never
//                                   a shell (`Bash(node:*)` is any program at all)
//   <!-- devcoach:transport -->       → one sentence: how an operation is run on this transport
//   <!-- devcoach:only mcp -->        lines for one transport alone (a server to reconnect, …),
//   <!-- devcoach:end -->             in the body or in the front matter (a `tools:` line)
//   /devcoach:name                    → /<plugin name>:name
//
// A flavour gives `commands`: { tools(operation) → the tool names that run it, how }.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

export const COMMAND_SLOT = "<!-- devcoach:transport -->";
const ONLY = /<!-- devcoach:only ([a-z]+) -->\r?\n([\s\S]*?)<!-- devcoach:end -->\r?\n?/g;
const line = (name) => new RegExp(`^${name}: (.+)\\r?\\n`, "m");

/** Every command source of `dir`, by file name. */
export function readCommandSources(dir) {
  return readdirSync(dir)
    .filter((file) => file.endsWith(".md"))
    .sort()
    .map((file) => ({ file, source: readFileSync(join(dir, file), "utf8") }));
}

/** The operations a command source names in its front matter. */
export function commandOperations(source) {
  return (line("operations").exec(source)?.[1] ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

/** One command as a flavour ships it: `flavour` is an entry of FLAVOURS (name, transport, commands). */
export function composeCommand(source, flavour) {
  const { tools, how } = flavour.commands;
  // The other transports' lines go first, so that a `tools:` line kept for one transport (the
  // `node` a command runs only where a server can be down) never pre-approves it for another.
  const own = source.replace(ONLY, (_, transport, lines) =>
    transport === flavour.transport ? lines : "",
  );
  const always = (line("tools").exec(own)?.[1] ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const allowed = [...always, ...commandOperations(own).flatMap((operation) => tools(operation))];
  return (
    own
      .replace(line("tools"), "")
      .replace(line("operations"), `allowed-tools: ${[...new Set(allowed)].join(", ")}\n`)
      .replace(COMMAND_SLOT, how)
      .replaceAll("/devcoach:", `/${flavour.name}:`)
      // a command typed in the shell goes by the flavour's own name
      .replace(
        /\bdevcoach (api|allow-api)\b/g,
        (_, sub) => `${flavour.command ?? "devcoach"} ${sub}`,
      )
  );
}
