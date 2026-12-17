// devcoach CLI entry. The shebang is injected by tsup. Hook subcommands run on EVERY
// agent stop, so they load the lean hooks chunk (node built-ins + core only); `api` runs once
// per operation an agent asks for through its shell, so it loads the operations registry and
// none of the human CLI; every other subcommand loads the full CLI (Commander/zod/MCP SDK/Hono)
// via dynamic import, which tsup code-splits into separate chunks. The one static import is
// `core/runtime` (node:fs + node:os + the version): it must load on ANY Node, to say what is wrong
// (`cli/transport` beside it imports nothing at all).
import { adoptTransport } from "./cli/transport";
import { describeRuntime, describeWhere, nodeProblem } from "./core/runtime";

const cmd = process.argv[2] ?? "";
const HOOK_CMDS = new Set([
  "stop-hook",
  "prompt-hook",
  "gemini-stop-hook",
  "gemini-prompt-hook",
  "codex-stop-hook",
  "codex-prompt-hook",
  "onboard-hook",
  "lesson-ready",
]);

/** `devcoach 2.6.3 (homebrew): ` — so a crash in a host's log says which install it came from. */
function prefix(): string {
  const info = describeRuntime();
  return `devcoach ${info.version} (${describeWhere(info.where)}): `;
}

// Below Node 24 `node:sqlite` does not exist, and the first import of it dies with a bare
// stack. Say it instead — except in a hook, which must never break the agent's turn.
const tooOld = nodeProblem(process.versions.node);
if (tooOld) {
  if (HOOK_CMDS.has(cmd)) process.exit(0);
  console.error(`${tooOld} at ${process.execPath}. Upgrade Node, then restart.`);
  process.exit(1);
}

// `devcoach lessons | head`, or a pager closed before the end: the reader left, so there is
// nobody to write to. That is the user stopping the command, not a failure: leave quietly
// instead of dying on an unhandled EPIPE with a stack.
for (const stream of [process.stdout, process.stderr]) {
  stream.on("error", (err: NodeJS.ErrnoException) => {
    if (err.code === "EPIPE") process.exit(0);
    throw err;
  });
}

try {
  if (HOOK_CMDS.has(cmd)) {
    // `stop-hook --transport cli`: the entry names its setup. Adopted before the hooks load,
    // so that nothing in them can have read the variable first.
    adoptTransport(process.argv.slice(3));
    const { runHook } = await import("./cli/hooks");
    runHook(cmd);
  } else if (cmd === "api") {
    const { runApi } = await import("./cli/api");
    await runApi();
  } else {
    const { runCli } = await import("./cli/commands");
    await runCli();
  }
} catch (err) {
  // A write refused because the database was upgraded by a newer devcoach: the message says
  // which versions, no stack. Exit 3 tells it apart from a crash (1) and a usage error (2).
  if ((err as { name?: string } | null)?.name === "SchemaTooNewError") {
    console.error((err as Error).message);
    process.exit(3);
  }
  console.error(prefix(), err);
  process.exit(1);
}
