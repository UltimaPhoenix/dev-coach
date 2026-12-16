// A devcoach server started on stdio and spoken to as an agent does, with nothing in between.
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";

const ANSWER_MS = 15_000;
const refuse = (line) => {
  throw new Error(`not a protocol message on stdout: ${line}`);
};

/**
 * Starts a server. A request resolves to its result, to `{ error }` when it is refused, and to null
 * when the server does not start, stops, or stays silent. stdout belongs to the protocol: any other
 * line stops the script, unless `onStray` takes it.
 */
export function startServer(command, args, env, { onStray = refuse } = {}) {
  const child = spawn(command, args, { env, stdio: "pipe" });
  const waiting = new Map();
  let lastId = 0;
  let stopped = false;
  let errors = "";
  child.stderr.on("data", (data) => {
    errors += data;
  });
  child.stdin.on("error", () => {}); // the server is gone: its end, below, answers who waits
  const exited = new Promise((done) => {
    child.on("close", done);
    child.on("error", (error) => {
      errors += error.message;
      done(null);
    });
  }).then((code) => {
    stopped = true;
    for (const answer of waiting.values()) answer(null);
    return code;
  });
  createInterface({ input: child.stdout }).on("line", (line) => {
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      onStray(line);
      return;
    }
    waiting.get(message.id)?.(message.result ?? { error: message.error });
  });

  const send = (message) =>
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
  const request = (method, params) =>
    new Promise((resolve) => {
      if (stopped) {
        resolve(null);
        return;
      }
      lastId += 1;
      const id = lastId;
      const answer = (result) => {
        clearTimeout(timer);
        waiting.delete(id);
        resolve(result);
      };
      const timer = setTimeout(answer, ANSWER_MS, null);
      waiting.set(id, answer);
      send({ id, method, params });
    });

  return {
    async initialize(clientName, capabilities = {}) {
      const answer = await request("initialize", {
        protocolVersion: "2025-06-18",
        capabilities,
        clientInfo: { name: clientName, version: "0" },
      });
      if (answer?.serverInfo) send({ method: "notifications/initialized" });
      return answer;
    },
    request,
    call: (name, args = {}) => request("tools/call", { name, arguments: args }),
    /** What the server wrote on stderr, or why it did not start. */
    errors: () => errors,
    /** What a client does when its chat is closed. */
    closeInput: () => child.stdin.end(),
    kill: () => child.kill(),
    /** The exit code, once the server has ended. */
    exited,
  };
}
