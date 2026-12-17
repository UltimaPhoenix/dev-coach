// What devcoach does for an agent, whichever way the agent reaches it. An operation is one named
// thing the coaching skill asks for (`get_briefing`, `log_lesson`, …): its name, what it takes,
// what it answers. The MCP server offers each one as a tool (src/mcp/server.ts); any other
// transport runs the same ones through `runOperation`. Nothing in src/api knows which transport
// carried a call: no MCP type, no process, no stdout.
import { z } from "zod";

/** What a caller may assume about an operation before running it. */
export interface OperationAnnotations {
  /** Reads state only: it changes nothing and is safe to repeat. */
  readOnly: boolean;
  /** Deletes or overwrites what the user built (a lesson, a topic, the profile). */
  destructive: boolean;
  /** Running it again with the same input changes nothing more. */
  idempotent: boolean;
  /** Reaches beyond devcoach's own data: the network, another process. */
  openWorld: boolean;
}

export interface OperationSuccess {
  ok: true;
  /**
   * The answer: an object, a list, or a bare value (`true`, `7`, a sentence for the model).
   * A transport that speaks JSON hands this over as it is.
   */
  result: unknown;
  /**
   * For a transport that carries text beside the result (MCP content blocks): the texts to
   * carry, one block each, in place of the result's own JSON. Absent when the result says it all.
   */
  text?: readonly string[];
}

export interface OperationFailure {
  ok: false;
  /** What went wrong and what to do about it: one message, written for the model. */
  error: string;
  /**
   * What was thrown, when a throw is behind the failure. Never part of what a transport says:
   * it is there to be recognised (`instanceof SchemaTooNewError`: the database is read-only for
   * this build), not to be printed.
   */
  cause?: unknown;
  /**
   * A refusal the MCP tool has always answered as ordinary text, with no error flag (an
   * out-of-range port for open_ui / stop_ui). A transport that has such a flag leaves it off,
   * so that wire stays as it was; to every other caller this is a failure like any other.
   */
  unflagged?: true;
}

/** What an operation answers. Every transport builds its own reply from this one value. */
export type OperationResult = OperationSuccess | OperationFailure;

export const ok = (result: unknown, text?: readonly string[]): OperationSuccess =>
  text === undefined ? { ok: true, result } : { ok: true, result, text };

export const fail = (error: string, cause?: unknown): OperationFailure =>
  cause === undefined ? { ok: false, error } : { ok: false, error, cause };

/** What a transport knows about the caller of one call, for the operations that need it. */
export interface CallContext {
  /**
   * The client displays the lesson card itself (it draws MCP Apps): the model then writes none.
   * Only a transport that can know says so; absent means the model writes the card.
   */
  cardShownByClient?: boolean;
}

export interface Operation<Args = unknown> {
  /** The name the skill, the hook cues and every transport know it by. */
  name: string;
  /** A human title, for a client that lists operations to a person. */
  title: string;
  /** What it does and when to use it, written for the model. */
  description: string;
  /** What it takes: a Zod object, every field with its `.describe()`. */
  input: z.ZodType<Args>;
  /** The shape of a successful `result`, for the operations that promise one. */
  output?: z.ZodType;
  annotations: OperationAnnotations;
  /**
   * Do it. `args` has already passed `input`. What the operation foresees (not found, a value
   * out of range, a database it may not write) comes back as a failure with a way out; only
   * the unforeseen throws, and `runOperation` turns that into a failure too.
   */
  run(args: Args, context?: CallContext): OperationResult | Promise<OperationResult>;
}

/** A result as the one JSON object a transport that prints JSON hands back. */
export type Envelope = { ok: true; result: unknown } | { ok: false; error: string };

/**
 * The JSON form of a result: the answer or the error, and nothing that belongs to one transport
 * (`text` is for those that carry text beside the result) or to the code (`cause`, `unflagged`).
 */
export function envelope(result: OperationResult): Envelope {
  return result.ok ? { ok: true, result: result.result } : { ok: false, error: result.error };
}

/** Declare an operation: `args` in `run` is typed by `input`, and the table holds them all alike. */
export function defineOperation<Args>(operation: Operation<Args>): Operation {
  return operation as Operation;
}

/** Annotations of an operation that only reads devcoach's own data. */
export const READ_ONLY: OperationAnnotations = {
  readOnly: true,
  destructive: false,
  idempotent: true,
  openWorld: false,
};

/**
 * Check `input` against the operation's schema and run it: the one call a transport needs when
 * nothing has validated the input for it. Never throws — input the schema refuses, and anything
 * the operation did not foresee, are failures that say what happened.
 */
export async function runOperation(
  operation: Operation,
  input: unknown,
  context?: CallContext,
): Promise<OperationResult> {
  const parsed = operation.input.safeParse(input ?? {});
  if (!parsed.success) {
    return fail(`${operation.name}: invalid input — ${z.prettifyError(parsed.error)}`);
  }
  try {
    return await operation.run(parsed.data, context);
  } catch (err) {
    return fail(err instanceof Error ? err.message : String(err), err);
  }
}
