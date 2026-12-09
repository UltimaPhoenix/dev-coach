// The transport as a value (src/api/transport.ts): which one a process serves, and the words
// that depend on it outside the skill — the hook cues (tests/hooks-wire.test.ts records those),
// log_lesson's reply_check and the operation descriptions that name how devcoach is reached.
// "mcp" is today's wording, held by the golden records of the MCP wire; "cli" is recorded here.
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runOperation } from "../src/api/operation";
import { findOperation, OPERATIONS } from "../src/api/operations";
import {
  apiCommand,
  currentTransport,
  devcoachCommand,
  pinTransport,
  TRANSPORTS,
  wording,
} from "../src/api/transport";

afterEach(() => {
  pinTransport(null);
  delete process.env.DEVCOACH_TRANSPORT;
  delete process.env.DEVCOACH_COMMAND;
});

/** Every operation's description as one transport words it. */
function descriptions(transport: "mcp" | "cli"): Record<string, string> {
  pinTransport(transport);
  try {
    return Object.fromEntries(OPERATIONS.map((op) => [op.name, op.description]));
  } finally {
    pinTransport(null);
  }
}

describe("the transport of a process", () => {
  it("is mcp unless DEVCOACH_TRANSPORT says cli", () => {
    expect(TRANSPORTS).toEqual(["mcp", "cli"]);
    expect(currentTransport({})).toBe("mcp");
    expect(currentTransport({ DEVCOACH_TRANSPORT: "cli" })).toBe("cli");
    expect(currentTransport({ DEVCOACH_TRANSPORT: " CLI " })).toBe("cli");
    expect(currentTransport({ DEVCOACH_TRANSPORT: "mcp" })).toBe("mcp");
    // a value that names no transport never changes today's setup
    for (const odd of ["", "shell", "true", "cli,mcp"]) {
      expect(currentTransport({ DEVCOACH_TRANSPORT: odd }), odd).toBe("mcp");
    }
    process.env.DEVCOACH_TRANSPORT = "cli";
    expect(currentTransport()).toBe("cli");
  });

  it("a process that IS a transport pins it, whatever it inherited", () => {
    process.env.DEVCOACH_TRANSPORT = "cli";
    pinTransport("mcp");
    expect(currentTransport()).toBe("mcp");
    expect(wording()).toBe(wording("mcp"));
    pinTransport("cli");
    expect(currentTransport({})).toBe("cli");
    pinTransport(null);
    expect(currentTransport({})).toBe("mcp");
  });
});

describe("the command of the cli transport", () => {
  it("is `devcoach api <operation> [input]`, under the name the setup runs it with", () => {
    expect(devcoachCommand({})).toBe("devcoach");
    expect(devcoachCommand({ DEVCOACH_COMMAND: "  " })).toBe("devcoach");
    expect(devcoachCommand({ DEVCOACH_COMMAND: "npx -y devcoach" })).toBe("npx -y devcoach");
    expect(apiCommand("get_briefing")).toBe("devcoach api get_briefing");
    expect(apiCommand("log_lesson", "-")).toBe("devcoach api log_lesson -");
    process.env.DEVCOACH_COMMAND = 'node "/opt/dc/launch.mjs"';
    expect(apiCommand("skip_lesson", `'{"reason":"x"}'`)).toBe(
      `node "/opt/dc/launch.mjs" api skip_lesson '{"reason":"x"}'`,
    );
    expect(wording("cli").cue.readOnboarding).toBe(
      'run `node "/opt/dc/launch.mjs" api get_onboarding`',
    );
    // the mcp words never name a command
    expect(JSON.stringify(wording("mcp"))).not.toContain("launch.mjs");
  });

  it("names only operations of the registry", () => {
    const { cue } = wording("cli");
    const texts = [
      cue.readOnboarding,
      cue.saveOnboarding,
      cue.readBriefing,
      cue.saveLesson("…"),
      cue.declineCue,
    ];
    const named = texts.flatMap((text) =>
      [...text.matchAll(/devcoach api ([a-z_]+)/g)].map((match) => match[1] as string),
    );
    expect(named.sort()).toEqual([
      "complete_onboarding",
      "get_briefing",
      "get_onboarding",
      "log_lesson",
      "skip_lesson",
    ]);
    for (const name of named) expect(findOperation(name), name).not.toBeNull();
    // what the fallback's save asks for is what log_lesson requires
    const logLesson = findOperation("log_lesson");
    if (!logLesson) throw new Error("no log_lesson");
    const fields = (logLesson.input as unknown as { shape: Record<string, unknown> }).shape;
    for (const field of ["id", "topic_id", "categories", "title", "level", "summary", "body"]) {
      expect(fields[field], field).toBeDefined();
      expect(cue.saveLesson("…"), field).toContain(`\`${field}\``);
    }
  });
});

describe("the operations, worded for a transport", () => {
  it("cli: no description sends the model to a tool, a resource or a server", async () => {
    const mcp = descriptions("mcp");
    const cli = descriptions("cli");
    const differing = Object.keys(mcp).filter((name) => mcp[name] !== cli[name]);
    // exactly the descriptions that named the MCP side of devcoach
    expect(differing).toEqual([
      "log_lesson",
      "complete_onboarding",
      "get_briefing",
      "get_onboarding",
      "get_profile",
    ]);
    for (const [name, text] of Object.entries(cli)) {
      expect(text, name).not.toMatch(
        /devcoach:\/\/|\bMCP\b|\bresource\b|server[- ]side|server name/,
      );
    }

    pinTransport("cli");
    const saved = await runOperation(findOperation("log_lesson") as never, {
      id: "cli-worded",
      topic_id: "sqlite",
      categories: ["sqlite"],
      title: "Worded for the shell",
      level: "mid",
      summary: "s",
      body: "The body.",
    });
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;
    const replyCheck = (saved.result as { reply_check: string }).reply_check;
    expect(replyCheck).toContain("the title/body inside this command's JSON input are invisible");
    expect(replyCheck).not.toContain("ARGUMENTS");
    expect(saved.text?.[0]).toBe(`Lesson saved. ${replyCheck}`);

    await expect(
      `${JSON.stringify(
        {
          descriptions: Object.fromEntries(differing.map((name) => [name, cli[name]])),
          log_lesson_reply_check: replyCheck,
        },
        null,
        2,
      )}\n`,
    ).toMatchFileSnapshot(join(import.meta.dirname, "golden", "cli-wording.json"));
  });

  it("mcp: the pinned server keeps today's words under a cli environment", async () => {
    process.env.DEVCOACH_TRANSPORT = "cli";
    pinTransport("mcp");
    expect(findOperation("get_briefing")?.description).toContain(
      "Same data as the devcoach://briefing resource — call the tool, it needs no server name.",
    );
    expect(findOperation("log_lesson")?.description).toContain("stamped server-side");
  });
});
