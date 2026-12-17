// `devcoach api <operation> [<json-arguments> | -]`: the operations registry as a shell command,
// for an agent that reaches devcoach through its shell tool and no MCP server (the full-CLI
// setup). One call is one process and one line of stdout: the JSON envelope of the result,
// `{"ok":true,"result":…}` or `{"ok":false,"error":"…"}`, and nothing else there. The exit
// status says the same thing to a script: 0 done, 1 the operation failed, 2 the call itself was
// wrong (an operation that does not exist, arguments that are not JSON), 3 the database is
// read-only for this build.
//
// Nothing is implemented here: an operation is found in the registry and run by `runOperation`,
// exactly as the MCP server does. Kept in a file of its own, loaded by src/bin.ts without the
// human CLI around it (Commander, the tables, install): this runs once per operation.
import { text } from "node:stream/consumers";
import { z } from "zod";
import { type Envelope, envelope, type Operation, runOperation } from "../api/operation";
import { findOperation, OPERATIONS } from "../api/operations";
import { devcoachCommand, pinTransport } from "../api/transport";
import { SchemaTooNewError } from "../core/db";
import { wireDiagnostics } from "./diagnostics";

/** What the process exits with: a script reads this, a model reads the envelope. */
export const API_EXIT = { done: 0, failed: 1, usage: 2, readOnly: 3 } as const;

/** What one `devcoach api …` call prints on stdout, and how it exits. */
export interface ApiAnswer {
  stdout: string;
  code: number;
}

const line = (value: unknown): string => `${JSON.stringify(value)}\n`;

const usageError = (error: string): ApiAnswer => ({
  stdout: line({ ok: false, error } satisfies Envelope),
  code: API_EXIT.usage,
});

function usage(): string {
  const cmd = devcoachCommand();
  return [
    `Usage: ${cmd} api <operation> [<json-arguments> | -]`,
    "",
    "Run one devcoach operation. stdout carries one JSON object and nothing else:",
    '  {"ok":true,"result":…}   or   {"ok":false,"error":"…"}',
    "",
    `  ${cmd} api                          list the operations`,
    `  ${cmd} api --json [<operation>]     their input schemas (or one operation's)`,
    `  ${cmd} api get_briefing             no arguments means {}`,
    `  ${cmd} api get_lessons '{"search":"sqlite"}'`,
    `  ${cmd} api log_lesson - < lesson.json   "-" reads the arguments from stdin`,
    "",
    "In single quotes a shell changes nothing of the JSON; an apostrophe inside is written '\\''.",
    "",
    "Exit status: 0 done · 1 the operation failed · 2 usage (no such operation, arguments that",
    "are not JSON) · 3 the database is read-only for this devcoach (a newer one upgraded it)",
    "",
  ].join("\n");
}

/** One operation as the catalogue shows it: what it is, what it takes. */
function catalogueEntry(operation: Operation): Record<string, unknown> {
  // The dialect line says the same thing 25 times to a reader that does not need it once.
  const { $schema: _dialect, ...input } = z.toJSONSchema(operation.input, { io: "input" });
  return {
    name: operation.name,
    title: operation.title,
    description: operation.description,
    readOnly: operation.annotations.readOnly,
    destructive: operation.annotations.destructive,
    input,
  };
}

function listing(operations: readonly Operation[]): string {
  const cmd = devcoachCommand();
  const width = Math.max(...operations.map((operation) => operation.name.length));
  return [
    ...operations.map((operation) => `${operation.name.padEnd(width)}  ${operation.title}`),
    "",
    `Run one:  ${cmd} api <operation> [<json-arguments> | -]     (${cmd} api --help)`,
    `Schemas:  ${cmd} api --json [<operation>]`,
    "",
  ].join("\n");
}

/** The arguments of a call: `{}` when none are given, the JSON given, or the JSON on stdin. */
async function readArguments(
  given: string | undefined,
  readStdin: () => Promise<string>,
): Promise<{ ok: true; value: unknown } | { ok: false; error: string }> {
  if (given === undefined) return { ok: true, value: {} };
  const fromStdin = given === "-";
  // A PowerShell pipe may put a byte-order mark before the text.
  const source = (fromStdin ? await readStdin() : given).replace(/^﻿/, "");
  if (fromStdin && source.trim() === "") {
    return { ok: false, error: 'nothing on stdin: "-" reads the JSON arguments from there' };
  }
  try {
    return { ok: true, value: JSON.parse(source) };
  } catch (err) {
    const where = fromStdin ? "the arguments on stdin" : "the arguments";
    return {
      ok: false,
      error:
        `${where} are not JSON (${(err as Error).message}) — pass ONE JSON object in single ` +
        "quotes (an apostrophe inside is written '\\''), or \"-\" and the object on stdin",
    };
  }
}

/**
 * Answer one call: `argv` is what follows `api` on the command line. Never throws, and neither
 * prints nor exits — `runApi` does both with what this returns.
 *
 * A call through this command IS the CLI setup, whatever started the process (the shell a model
 * runs it from carries no DEVCOACH_TRANSPORT): it is pinned, so that every text an operation
 * hands the model — a description, a `reply_check` — names commands and not tools.
 */
export async function answerApi(
  argv: readonly string[],
  readStdin: () => Promise<string> = () => text(process.stdin),
): Promise<ApiAnswer> {
  pinTransport("cli");
  // get_diagnostics asks the doctor, which loads only when that one operation runs.
  wireDiagnostics();
  const cmd = devcoachCommand();
  if (argv.includes("--help") || argv.includes("-h")) {
    return { stdout: usage(), code: API_EXIT.done };
  }
  const json = argv.includes("--json");
  const [name, given, ...extra] = argv.filter((arg) => arg !== "--json");
  const unknown = (asked: string): ApiAnswer =>
    usageError(`no operation is called "${asked}" — \`${cmd} api\` lists them`);

  if (json) {
    if (given !== undefined) {
      return usageError(
        `--json prints schemas and runs nothing: \`${cmd} api --json [<operation>]\``,
      );
    }
    if (name === undefined) {
      return { stdout: line({ ok: true, result: OPERATIONS.map(catalogueEntry) }), code: 0 };
    }
    const operation = findOperation(name);
    if (!operation) return unknown(name);
    return { stdout: line({ ok: true, result: catalogueEntry(operation) }), code: 0 };
  }

  if (name === undefined) return { stdout: listing(OPERATIONS), code: API_EXIT.done };
  if (extra.length > 0) {
    return usageError(
      `too many arguments: \`${cmd} api <operation> [<json-arguments> | -]\` takes the ` +
        "arguments as ONE JSON object",
    );
  }
  const operation = findOperation(name);
  if (!operation) return unknown(name);
  const args = await readArguments(given, readStdin);
  if (!args.ok) return usageError(args.error);

  const result = await runOperation(operation, args.value);
  const readOnly = !result.ok && result.cause instanceof SchemaTooNewError;
  return {
    stdout: line(envelope(result)),
    code: result.ok ? API_EXIT.done : readOnly ? API_EXIT.readOnly : API_EXIT.failed,
  };
}

/**
 * The process around `answerApi`: print the answer, then leave with its code. The exit waits
 * for stdout to be written — a pipe takes a long answer (the briefing) in more than one piece —
 * and is explicit, so that nothing an operation started (a dashboard, a socket) keeps a
 * one-call process alive.
 */
export async function runApi(argv: readonly string[] = process.argv.slice(3)): Promise<never> {
  const answer = await answerApi(argv);
  await new Promise<void>((written) => {
    process.stdout.write(answer.stdout, () => written());
  });
  process.exit(answer.code);
}
