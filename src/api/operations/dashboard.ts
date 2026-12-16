// The web dashboard: starting it in the background, stopping whichever one listens on a port.
import { spawn } from "node:child_process";
import type { Server } from "node:http";
import { z } from "zod";
import * as courses from "../../core/courses";
import * as db from "../../core/db";
import {
  defineOperation,
  fail,
  type OperationFailure,
  type OperationSuccess,
  ok,
} from "../operation";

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

/** A course by id, or null: an unknown id, an id that is not one, a database that cannot be read. */
function readCourse(id: string): ReturnType<typeof courses.getCourse> {
  try {
    return db.withConnection((c) => courses.getCourse(c, id));
  } catch {
    return null;
  }
}

/**
 * Start the dashboard so that it outlives this call: a second devcoach, detached, run by the
 * program that runs this one. Under Claude Desktop's extension that program is Claude itself, and
 * Claude refuses to act as Node (Electron's RunAsNode is off): the child would die unseen. There
 * the dashboard runs in this process instead, silent (stdout is the protocol's), ending with it.
 */
async function startDashboard(port: number): Promise<void> {
  if (process.versions.electron) {
    const { startUi } = await import("../../web/app");
    const server = startUi(port, { handleSignals: false, quiet: true, onListenError: () => {} });
    (server as Partial<Server>).unref?.(); // an open dashboard never keeps a closed chat alive
    return;
  }
  const child = spawn(process.execPath, [process.argv[1] ?? "", "ui", "--port", String(port)], {
    detached: true,
    stdio: "ignore",
    windowsHide: true, // a detached child would open its own console window on Windows
  });
  child.unref();
}

const DASHBOARD_START_MS = 5000;
const DASHBOARD_POLL_MS = 150;

/** Whether the dashboard just started on `port` answers before the wait runs out. */
export async function dashboardAnswers(
  port: number,
  ping: (port: number) => Promise<unknown>,
  waitMs = DASHBOARD_START_MS,
): Promise<boolean> {
  const deadline = Date.now() + waitMs;
  while (Date.now() < deadline) {
    if (await ping(port)) return true;
    await new Promise((resolve) => setTimeout(resolve, DASHBOARD_POLL_MS));
  }
  return false;
}

/**
 * What open_ui answers: a sentence for the transports that carry text, fields for those that
 * read data. Asked to open and not opened means no devcoach dashboard answered on the port — it
 * is another program's, or the start failed — and the answer says so in both forms.
 */
export function openUiAnswer(o: {
  port: number;
  page: string;
  running: boolean;
  openAsked: boolean;
  opened: boolean;
}): OperationSuccess {
  const home = `http://localhost:${o.port}`;
  const silent = o.openAsked && !o.opened;
  const note = silent
    ? `No devcoach dashboard answered on port ${o.port}, so nothing was opened: the port may ` +
      "belong to another program. Try another port."
    : null;
  const said = [
    o.running ? `devcoach UI is already running at ${home}` : `devcoach UI starting at ${home}`,
    ...(o.page === home ? [] : [`Course page: ${o.page}`]),
    ...(o.opened ? ["Opened in the browser."] : []),
    ...(note ? [note] : []),
  ].join("\n");
  return ok(
    {
      url: o.page,
      dashboard: o.running ? "running" : silent ? "not answering" : "started",
      opened: o.opened,
      ...(note ? { note } : {}),
    },
    [said],
  );
}

export const openUi = defineOperation({
  name: "open_ui",
  title: "Open UI",
  description:
    "Launch the devcoach web dashboard in the background. port must be 1024-65535. With " +
    "course_id the address is that course's page (it shows the first step still to do); " +
    "with open: true the page is also opened in the user's default browser — pass it only " +
    "when the user asked to see the page.",
  input: portInput.extend({
    course_id: z
      .string()
      .nullish()
      .describe("A course id: answer with (and open) that course's page, not the home page"),
    open: z
      .boolean()
      .default(false)
      .describe("Also open the page in the user's default browser (default false)"),
  }),
  annotations: { readOnly: false, destructive: false, idempotent: false, openWorld: true },
  async run(args) {
    const { port } = args;
    if (!inRange(port)) return outOfRange(port);
    const home = `http://localhost:${port}`;
    let page = home;
    if (args.course_id) {
      const course = readCourse(args.course_id);
      if (!course) return fail(`open_ui: course '${args.course_id}' not found — call get_courses`);
      page = `${home}/courses/${encodeURIComponent(course.id)}`;
    }
    // A detached child on a busy port would just die unseen (stdio is ignored) — say so instead.
    const { pingUi } = await import("../../web/app");
    const running = Boolean(await pingUi(port));
    if (!running) await startDashboard(port);
    // A browser pointed at a port nothing answers on shows an error page, and one pointed at
    // another program's port shows that program: open only what a devcoach dashboard serves.
    let opened = false;
    if (args.open && (running || (await dashboardAnswers(port, pingUi)))) {
      const { openInBrowser } = await import("../../core/open");
      openInBrowser(page);
      opened = true;
    }
    return openUiAnswer({ port, page, running, openAsked: args.open, opened });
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
    const { explainNotStopped, stopUi: stop } = await import("../../web/app");
    const stopped = await stop(port);
    return ok({ stopped, port }, [
      stopped ? `devcoach UI on port ${port} stopped` : await explainNotStopped(port),
    ]);
  },
});
