// What happens when the user stops a command at a question: Ctrl+C or Ctrl+D on a terminal, or
// an input that ends (`devcoach setup < /dev/null`). Left to readline these show as a crash: an
// AbortError with its stack, ERR_USE_AFTER_CLOSE, or an answer that never comes, which Node
// reports as an unsettled await. Every question goes through `ask`, which turns all three into
// one rejection. A command makes that a `Cancelled` saying what the stop left behind (thrown,
// so its `finally` blocks still close the prompt), and `runCli` ends the question's line, prints
// that note and exits with the status a shell gives an interrupted command.
import type { Interface } from "node:readline/promises";

/** 128 + SIGINT: the exit status of a command stopped with Ctrl+C. */
export const INTERRUPTED = 130;

/** The note for a question left without a word about what the command had done so far. */
const CANCELLED = "Cancelled.";

/** The user left a question with Ctrl+C or Ctrl+D; the message says what that leaves behind. */
export class Cancelled extends Error {
  override readonly name = "Cancelled";
}

// readline's own refusals. ABORT_ERR: Ctrl+C or Ctrl+D while a question waits.
// ERR_USE_AFTER_CLOSE: a question asked after the input ended, or after Ctrl+D between two.
const READLINE_REFUSALS = new Set(["ABORT_ERR", "ERR_USE_AFTER_CLOSE"]);

/** The input ended while a question waited: readline closes and never answers. */
class InputEnded extends Error {
  override readonly name = "InputEnded";
}

/** The user leaving a question, whichever way the terminal or the input reports it. */
export function isPromptAbort(err: unknown): boolean {
  if (err instanceof InputEnded) return true;
  const code = (err as { code?: unknown } | null)?.code;
  return typeof code === "string" && READLINE_REFUSALS.has(code);
}

/**
 * One question on `rl`: the answer, or a rejection `isPromptAbort` recognises when the user
 * leaves it. Without the `close` listener an input that ends while the question waits would
 * leave the answer pending for ever.
 */
export function ask(rl: Interface, question: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const inputEnded = (): void => reject(new InputEnded("the input ended at a question"));
    const settled =
      <T>(done: (value: T) => void) =>
      (value: T): void => {
        rl.off("close", inputEnded);
        done(value);
      };
    rl.once("close", inputEnded);
    rl.question(question).then(settled(resolve), settled(reject));
  });
}

/** Rethrows `err`: as a `Cancelled` carrying `note` when it is the user leaving a question. */
export function orCancelled(err: unknown, note: string): never {
  throw isPromptAbort(err) ? new Cancelled(note) : err;
}

/** What to tell the user when `err` is a cancellation; null for any other error. */
export function cancellationNote(err: unknown): string | null {
  if (err instanceof Cancelled) return err.message;
  return isPromptAbort(err) ? CANCELLED : null;
}
