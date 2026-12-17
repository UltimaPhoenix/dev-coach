// How the CLI names a setup where no environment can: in a hook entry. The setup itself — "mcp"
// or "cli", the DEVCOACH_TRANSPORT of a process — is src/api/transport.ts; this file is the flag
// `install` writes after a hook's subcommand, and how a hook process and `doctor` read it back.
// It imports that one module, which imports nothing: src/bin.ts loads both on any Node.
import { TRANSPORTS, type Transport } from "../api/transport";

export const TRANSPORT_FLAG = "--transport";

/**
 * What a hook entry carries after its subcommand to say which setup it belongs to:
 * `devcoach stop-hook --transport cli`. The MCP setup carries nothing, so the entries of every
 * install so far already are its entries.
 *
 * A flag and not a `DEVCOACH_TRANSPORT=cli` prefix, because it is the one form every client
 * can run: where a hook is an argument vector with no shell around it (Claude Code on Windows)
 * nothing interprets a prefix, a prefix is not PowerShell syntax either, and no client's hook
 * entry has an environment of its own.
 */
export function hookFlags(transport: Transport): string[] {
  return transport === "mcp" ? [] : [TRANSPORT_FLAG, transport];
}

/** The value that follows `flag` on a command line, or null. */
function valueAfter(argv: readonly string[], flag: string): string | null {
  const at = argv.indexOf(flag);
  return at < 0 ? null : (argv[at + 1] ?? null);
}

/** The setup named on a command line (a hook's arguments, or its text split on spaces). */
export function transportNamedIn(argv: readonly string[]): Transport | null {
  const named = valueAfter(argv, TRANSPORT_FLAG);
  return TRANSPORTS.find((name) => name === named) ?? null;
}

/**
 * A second flag, for a wrapper that brings its own command (the plugin's `devcoach-cli`, which
 * nothing earlier on the PATH can shadow): `… stop-hook --transport cli --command devcoach-cli`.
 * It becomes DEVCOACH_COMMAND, the name a cue tells the model to type.
 */
export const COMMAND_FLAG = "--command";

/**
 * Make what a hook entry says after its subcommand the environment of this process: a hook
 * process pins nothing and reads DEVCOACH_TRANSPORT and DEVCOACH_COMMAND. The entry's flags win
 * over variables inherited from the agent — they are the more specific of the two. A flag that
 * is absent, or names no setup, changes nothing.
 */
export function adoptTransport(
  argv: readonly string[],
  env: NodeJS.ProcessEnv = process.env,
): void {
  const named = transportNamedIn(argv);
  if (named) env.DEVCOACH_TRANSPORT = named;
  const command = valueAfter(argv, COMMAND_FLAG)?.trim();
  if (command && !command.startsWith("-")) env.DEVCOACH_COMMAND = command;
}
