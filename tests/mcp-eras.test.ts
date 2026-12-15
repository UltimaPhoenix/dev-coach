import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

// Both protocols a client may open with, on the server as a child process: the 2026-07-28 one has
// no initialize, so who the client is travels in every request.
const repo = join(dirname(fileURLToPath(import.meta.url)), "..");
const tsx = join(repo, "node_modules", "tsx", "dist", "cli.mjs");
const CARDS = {
  extensions: { "io.modelcontextprotocol/ui": { mimeTypes: ["text/html;profile=mcp-app"] } },
};
const MODERN = "2026-07-28";

let child: ChildProcess | undefined;
afterEach(() => child?.kill());

type Answer = { result?: Record<string, unknown>; error?: { message: string } };

function connect() {
  const home = mkdtempSync(join(tmpdir(), "devcoach-eras-"));
  const env = { ...process.env, HOME: home, USERPROFILE: home, DEVCOACH_DIR: join(home, "data") };
  const server = spawn(process.execPath, [tsx, join(repo, "src", "bin.ts"), "mcp"], { env });
  child = server;
  const waiting = new Map<number, (answer: Answer) => void>();
  createInterface({ input: server.stdout }).on("line", (line) => {
    const message = JSON.parse(line) as Answer & { id: number };
    waiting.get(message.id)?.(message);
  });
  let id = 0;
  return (method: string, params: object): Promise<Answer> =>
    new Promise((resolve) => {
      id += 1;
      waiting.set(id, resolve);
      server.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    });
}

const envelope = (capabilities: object) => ({
  _meta: {
    "io.modelcontextprotocol/protocolVersion": MODERN,
    "io.modelcontextprotocol/clientInfo": { name: "test", version: "1" },
    "io.modelcontextprotocol/clientCapabilities": capabilities,
  },
});

type Briefing = { lesson_format: { shown_by?: string } };
const shownBy = ({ result }: Answer) => {
  const briefing = result?.structuredContent as Briefing | undefined;
  if (!briefing) throw new Error("get_briefing answered nothing");
  return briefing.lesson_format.shown_by;
};

describe.skipIf(!existsSync(tsx))("the server over stdio, in both protocols", () => {
  it("2026-07-28: lists the skill, and draws the card for the request that says it can", async () => {
    const rpc = connect();
    const skills = await rpc("skills/list", envelope({}));
    expect(skills.result?.skills).toMatchObject([{ uri: "skill://devcoach/SKILL.md" }]);
    const briefing = (capabilities: object) =>
      rpc("tools/call", { name: "get_briefing", arguments: {}, ...envelope(capabilities) });
    expect(shownBy(await briefing(CARDS))).toBe("devcoach");
    expect(shownBy(await briefing({}))).toBeUndefined();
  }, 30_000);

  it("the older one: initialize says it once", async () => {
    const rpc = connect();
    await rpc("initialize", {
      protocolVersion: "2025-06-18",
      capabilities: CARDS,
      clientInfo: { name: "test", version: "1" },
    });
    const briefing = await rpc("tools/call", { name: "get_briefing", arguments: {} });
    expect(shownBy(briefing)).toBe("devcoach");
  }, 30_000);
});
