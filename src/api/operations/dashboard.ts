// The web dashboard: starting it in the background, stopping whichever one listens on a port.
import { spawn } from "node:child_process";
import { z } from "zod";
import { defineOperation, type OperationFailure, ok } from "../operation";

const portInput = z.object({
  port: z.number().int().default(7860).describe("Port (default 7860)"),
});

const inRange = (port: number): boolean => port >= 1024 && port <= 65535;

/** A port outside the range: a refusal the MCP tools answer as plain text (see `unflagged`). */
const outOfRange = (port: number): OperationFailure => ({
  ok: false,
  error: `error: port ${port} is out of valid range (1024-65535)`,
  unflagged: true,
});

export const openUi = defineOperation({
  name: "open_ui",
  title: "Open UI",
  description: "Launch the devcoach web dashboard in the background. port must be 1024-65535.",
  input: portInput,
  annotations: { readOnly: false, destructive: false, idempotent: false, openWorld: true },
  async run({ port }) {
    if (!inRange(port)) return outOfRange(port);
    // A detached child on a busy port would just die unseen (stdio is ignored) — say so instead.
    const { pingUi } = await import("../../web/app");
    if (await pingUi(port)) return ok(`devcoach UI is already running at http://localhost:${port}`);
    const child = spawn(process.execPath, [process.argv[1] ?? "", "ui", "--port", String(port)], {
      detached: true,
      stdio: "ignore",
      windowsHide: true, // a detached child would open its own console window on Windows
    });
    child.unref();
    return ok(`devcoach UI starting at http://localhost:${port}`);
  },
});

export const stopUi = defineOperation({
  name: "stop_ui",
  title: "Stop UI",
  description:
    "Stop the devcoach web dashboard listening on port (whoever started it — open_ui or a " +
    "terminal). Graceful: in-flight requests finish first. Reports stopped=false when nothing " +
    "is running there. port must be 1024-65535.",
  input: portInput,
  annotations: { readOnly: false, destructive: false, idempotent: true, openWorld: true },
  async run({ port }) {
    if (!inRange(port)) return outOfRange(port);
    const { stopUi: stop } = await import("../../web/app");
    const stopped = await stop(port);
    return ok({ stopped, port }, [
      stopped ? `devcoach UI on port ${port} stopped` : `No devcoach UI is running on port ${port}`,
    ]);
  },
});
