// The plugin is ONE self-contained devcoach (scripts/lib/self-contained.mjs: dist/bin.js with
// every dependency inlined, plus assets/) with a little wiring around it, and the wiring comes
// in flavours. A flavour is `plugin/` — the tracked files of the plugin, which are the `mcp`
// flavour as they stand — with some of them dropped and a folder of its own laid over the rest:
//
//   mcp    the MCP server started straight from the bundle (.mcp.json), the pacing hooks as
//          `mcp_tool` entries on that server, the skill written for the MCP transport.
//   codex  the same folder for Codex CLI, which reads Claude's plugin layout. Two files differ
//          (plugin-flavours/codex/): the hooks are command hooks on the bundle, because Codex
//          starts a stdio server lazily and a hook does not start one; and .mcp.json names the
//          plugin's folder as Codex does, `${PLUGIN_ROOT}` (it sets CLAUDE_PLUGIN_ROOT for hook
//          commands only), with no hook tools to list.
//   cli    no server: the skill written for the CLI transport, command hooks, a `devcoach` shim
//          on the PATH. Its files live in plugin-flavours/cli/ (see FLAVOURS.cli.needs).
//
// The slash commands are written per flavour from one source (assets/commands/*.md, see
// plugin-commands.mjs): `commands` says which tools run an operation there, and in one sentence
// how. plugin/commands/ is the `mcp` flavour's copy, a synced mirror.
//
// To add a flavour: one entry here, and its folder under plugin-flavours/.
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
// The one place that says what a copy of the skill holds and how SKILL.md is written for a
// transport. Node runs the TypeScript as it is.
import { readSkillFiles } from "../../src/skill.ts";
import { composeCommand, readCommandSources } from "./plugin-commands.mjs";
import { root, version } from "./self-contained.mjs";

// Where the operations are MCP tools: under a plugin Claude Code names them after the plugin and
// its server, and a plain MCP entry (or Codex) after the server alone. Both spellings are
// allowed, so a command works however the server was registered.
const asMcpTools = (plugin) => ({
  tools: (operation) => [
    `mcp__plugin_${plugin}_devcoach__${operation}`,
    `mcp__devcoach__${operation}`,
  ],
  how:
    "Each operation named below is the devcoach tool of the same name: run it by calling that " +
    "tool with the arguments given.",
});

export const FLAVOURS = {
  mcp: {
    name: "devcoach",
    dir: "devcoach",
    transport: "mcp",
    overlay: null,
    drop: [],
    needs: [],
    commands: asMcpTools("devcoach"),
  },
  codex: {
    name: "devcoach",
    dir: "devcoach-codex",
    transport: "mcp",
    overlay: "plugin-flavours/codex",
    drop: [],
    needs: ["plugin-flavours/codex/hooks/hooks.json", "plugin-flavours/codex/.mcp.json"],
    commands: asMcpTools("devcoach"),
  },
  cli: {
    name: "devcoach-cli",
    dir: "devcoach-cli",
    transport: "cli",
    overlay: "plugin-flavours/cli",
    drop: [".mcp.json", "hooks/hooks.json"],
    // What the flavour cannot be built without: its hooks (command hooks on the bundle), the
    // shim that puts `devcoach` on the Bash tool's PATH, and how the skill calls an operation.
    needs: [
      "plugin-flavours/cli/hooks/hooks.json",
      "plugin-flavours/cli/bin/devcoach",
      "assets/transports/cli.md",
    ],
    // To fill in with the files above: `{ tools: (operation) => [...], how: "…" }` — what a
    // command may run without asking to reach an operation through the shell, and the one
    // sentence that says how (see asMcpTools). Until then the flavour does not build.
    commands: null,
  },
};

/** The flavour called `name`, or an exit that lists the ones there are. */
export function flavourNamed(name) {
  const flavour = FLAVOURS[name];
  if (!flavour) {
    console.error(`unknown plugin flavour '${name}': ${Object.keys(FLAVOURS).join(", ")}`);
    process.exit(1);
  }
  const missing = flavour.needs.filter((path) => !existsSync(join(root, path)));
  if (!flavour.commands)
    missing.push(`FLAVOURS.${name}.commands (scripts/lib/plugin-flavours.mjs)`);
  if (missing.length) {
    console.error(
      `the '${name}' plugin flavour is not filled in yet; missing: ${missing.join(", ")}`,
    );
    process.exit(1);
  }
  return flavour;
}

/** A flavour's slash commands in `dir`: every source composed for it, nothing left from before. */
export function writeCommands(flavour, dir) {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  for (const { file, source } of readCommandSources(join(root, "assets", "commands"))) {
    writeFileSync(join(dir, file), composeCommand(source, flavour));
  }
}

/**
 * Assemble one flavour of the plugin in `out`, around `bundle` (a folder `stageSelfContained`
 * filled). What is in `out` afterwards is a whole plugin: `claude --plugin-dir <out>` loads it,
 * and a zip of it is what a marketplace's `archive` source installs.
 */
export function assemblePlugin(flavour, bundle, out) {
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  cpSync(bundle, out, { recursive: true });
  cpSync(join(root, "plugin"), out, { recursive: true });
  for (const path of flavour.drop) rmSync(join(out, path), { recursive: true, force: true });
  if (flavour.overlay) cpSync(join(root, flavour.overlay), out, { recursive: true });

  writeCommands(flavour, join(out, "commands"));
  for (const file of readSkillFiles(flavour.transport)) {
    const path = join(out, "skills", "devcoach", ...file.path.split("/"));
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, file.content);
  }

  const manifestPath = join(out, ".claude-plugin", "plugin.json");
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  writeFileSync(
    manifestPath,
    `${JSON.stringify({ ...manifest, name: flavour.name, version }, null, 2)}\n`,
  );
  return out;
}
