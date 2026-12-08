// The questions' own plumbing, on a real readline over in-memory streams: what `ask` does when
// the input ends, which the mocked prompts of the wizard tests cannot show.
import { createInterface } from "node:readline/promises";
import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import { ask, isPromptAbort } from "../src/cli/prompt";

function prompt() {
  const input = new PassThrough();
  const rl = createInterface({ input, output: new PassThrough() });
  return { input, rl };
}

describe("ask", () => {
  it("gives the answer, and closing the prompt afterwards rejects nothing", async () => {
    const { input, rl } = prompt();
    const listeners = rl.listenerCount("close");
    const answer = ask(rl, "Name? ");
    input.write("Ada\n");
    expect(await answer).toBe("Ada");
    expect(rl.listenerCount("close")).toBe(listeners); // its own listener is gone
    rl.close();
  });

  it("an input that ends while a question waits is the user leaving, not a pending answer", async () => {
    const { input, rl } = prompt();
    const answer = ask(rl, "Name? ");
    input.end();
    await expect(answer).rejects.toSatisfy(isPromptAbort);
  });

  it("a question asked after the input ended is the user leaving too", async () => {
    const { input, rl } = prompt();
    input.end();
    await new Promise((resolve) => rl.once("close", resolve));
    await expect(ask(rl, "Name? ")).rejects.toSatisfy(isPromptAbort);
  });
});
