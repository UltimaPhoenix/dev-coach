// MCP server on the official MCP TypeScript SDK v2 (@modelcontextprotocol/server): one transport
// over the operations registry (src/api/operations). Each operation is offered as a tool — its
// name, title, description, schemas and annotations come from the registry, and so does what it
// does; this file only says how an operation's answer travels as an MCP result. The server's
// own are the 11 devcoach:// resources, the lesson card's page and the devcoach_instructions prompt.
import { existsSync, readFileSync } from "node:fs";
import { McpServer, ResourceTemplate } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { lessonForModel } from "../api/for-model";
import type { Operation, OperationResult } from "../api/operation";
import { OPERATIONS } from "../api/operations";
import { briefingPayload, onboardingPayload, profilePayload } from "../api/state";
import { pinTransport } from "../api/transport";
import { wireDiagnostics } from "../cli/diagnostics";
import * as coach from "../core/coach";
import * as db from "../core/db";
import { detectGitContext } from "../core/git";
import { describeRuntime, displayPath, runtimeLine } from "../core/runtime";
import { readLessonCardApp, readSkill, readSkillReferences } from "../skill";
import { VERSION } from "../version";
import {
  HOOK_TOOLS,
  hookToolDescription,
  hookToolInput,
  hookToolsEnabled,
  hookToolText,
} from "./hook-tools";
import { servesSkill, skillExtension } from "./skills";

// ── An operation as an MCP tool ──────────────────────────────────────────────

const txt = (s: string) => ({ type: "text" as const, text: s });

// ── The lesson card as an MCP App ─────────────────────────────────────────────
// A chat client that draws MCP Apps (Claude Desktop) shows devcoach's own card under the
// `log_lesson` call: the tool names a `ui://` page, the client frames it and hands it the tool's
// result. In such a client the model writes no card. The constants are the MCP Apps
// specification's (2026-01-26); tests/lesson-app.test.ts holds them to the official SDK's.
export const LESSON_CARD_URI = "ui://devcoach/lesson-card.html";
export const APP_MIME_TYPE = "text/html;profile=mcp-app";
const UI_EXTENSION = "io.modelcontextprotocol/ui";
const CLIENT_CAPABILITIES = "io.modelcontextprotocol/clientCapabilities";

/** True when these client capabilities say that it renders MCP Apps pages. */
export function drawsApps(capabilities: unknown): boolean {
  const extensions = (capabilities as { extensions?: Record<string, unknown> } | undefined)
    ?.extensions;
  const ui = extensions?.[UI_EXTENSION] as { mimeTypes?: unknown } | undefined;
  return Array.isArray(ui?.mimeTypes) && ui.mimeTypes.includes(APP_MIME_TYPE);
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * An operation's annotations as MCP hints. Only a read-only operation carries `readOnlyHint`:
 * the others have never sent the key, and a client reads its absence as "may write".
 */
function toolAnnotations(operation: Operation) {
  const { readOnly, destructive, idempotent, openWorld } = operation.annotations;
  return {
    title: operation.title,
    ...(readOnly ? { readOnlyHint: true } : {}),
    destructiveHint: destructive,
    idempotentHint: idempotent,
    openWorldHint: openWorld,
  };
}

/**
 * An operation's answer as a `tools/call` result.
 * - A failure is `isError` with its message — except one marked `unflagged`, plain text.
 * - A success shows the operation's `text` blocks when it names some, else the result itself:
 *   a sentence as it is, anything else as JSON.
 * - `structuredContent` is the result whenever it is an object (a list or a bare value cannot
 *   be one). Claude Code hands the model that and drops the text blocks, which is why every
 *   instruction for the model (`reply_check`) lives in the result.
 */
export function toolResult(result: OperationResult) {
  if (!result.ok) {
    const content = [txt(result.error)];
    return result.unflagged ? { content } : { isError: true, content };
  }
  const answer = result.result;
  const texts = result.text ?? [typeof answer === "string" ? answer : JSON.stringify(answer)];
  const content = texts.map(txt);
  return isRecord(answer) ? { content, structuredContent: answer } : { content };
}

// ── JSON resource helper ─────────────────────────────────────────────────────

function jsonResource(uri: URL, payload: unknown) {
  return {
    contents: [{ uri: uri.href, mimeType: "application/json", text: JSON.stringify(payload) }],
  };
}

// ── Server ───────────────────────────────────────────────────────────────────

export function createServer(): McpServer {
  wireDiagnostics(); // get_diagnostics asks the doctor, which loads only when it is asked
  const server = new McpServer(
    { name: "devcoach", version: VERSION },
    {
      instructions:
        "Progressive technical coaching server. " +
        "Use the devcoach_instructions prompt for full coaching behaviour guidelines. " +
        "Read coaching state with the get_briefing / get_onboarding / get_profile tools; the " +
        "devcoach:// resources expose the same data for clients that browse resources. " +
        "share_lesson hands a lesson to another person (text, link or file); import_lesson stores " +
        "one they were given. If you have no devcoach skill to load, get_skill returns the " +
        "coaching rules; get_diagnostics says why a lesson does or does not arrive.",
    },
  );

  // ── Tools ──────────────────────────────────────────────────────────────────
  // The SDK validates the arguments against `inputSchema` before the callback runs, and turns
  // anything the operation throws into an `isError` result carrying the bare message.

  // Whether this client draws the lesson card itself (it declared MCP Apps): a client of the
  // 2026-07-28 protocol says so in every request, an older one once, at initialize.
  const showsCards = (envelope: object | undefined) =>
    drawsApps(
      (envelope as Record<string, unknown> | undefined)?.[CLIENT_CAPABILITIES] ??
        server.server.getClientCapabilities(),
    );

  for (const operation of OPERATIONS) {
    server.registerTool(
      operation.name,
      {
        title: operation.title,
        description: operation.description,
        inputSchema: operation.input,
        ...(operation.output ? { outputSchema: operation.output } : {}),
        annotations: toolAnnotations(operation),
        // A client that draws MCP Apps shows the lesson card from this page; others ignore it.
        ...(operation.name === "log_lesson"
          ? { _meta: { ui: { resourceUri: LESSON_CARD_URI } } }
          : {}),
      },
      async (args, ctx) =>
        toolResult(
          await operation.run(args, { cardShownByClient: showsCards(ctx.mcpReq.envelope) }),
        ),
    );
  }

  // ── Hook tools ─────────────────────────────────────────────────────────────
  // Not operations: a client's `mcp_tool` hook entry calls them, the model never does. Listed
  // only where such an entry exists (the plugin sets DEVCOACH_HOOK_TOOLS=1 in its .mcp.json).

  if (hookToolsEnabled()) {
    for (const tool of HOOK_TOOLS) {
      server.registerTool(
        tool.name,
        {
          title: tool.title,
          description: hookToolDescription(tool),
          inputSchema: hookToolInput,
          annotations: {
            title: tool.title,
            destructiveHint: false,
            idempotentHint: false,
            openWorldHint: false,
          },
        },
        (args) => ({ content: [txt(hookToolText(tool, args))] }),
      );
    }
  }

  // ── Resources ────────────────────────────────────────────────────────────

  server.registerResource(
    "lesson-card",
    LESSON_CARD_URI,
    {
      title: "Lesson Card",
      description:
        "The page a chat client frames to display a lesson card (an MCP App): the view of " +
        "log_lesson. Self-contained, no network access.",
      mimeType: APP_MIME_TYPE,
    },
    (uri) => ({
      contents: [
        {
          uri: uri.href,
          mimeType: APP_MIME_TYPE,
          text: readLessonCardApp(),
          // The card brings its own rail or frame: no border or background from the host.
          _meta: { ui: { prefersBorder: false } },
        },
      ],
    }),
  );

  const meta = (title: string, description: string) => ({
    title,
    description,
    mimeType: "application/json",
  });

  server.registerResource(
    "profile",
    "devcoach://profile",
    meta("Knowledge Profile", "Current knowledge map — topics, confidence scores, and groups."),
    (uri) => jsonResource(uri, profilePayload()),
  );

  server.registerResource(
    "notebook",
    "devcoach://notebook",
    {
      title: "Coaching Notebook",
      description:
        "The coaching notebook (learning-state.md): observations, recurring patterns, " +
        "recommended focus, and open hypotheses about the user. Read it to decide what to teach.",
      mimeType: "text/markdown",
    },
    (uri) => {
      let text = "";
      try {
        if (existsSync(db.LEARNING_STATE_PATH)) text = readFileSync(db.LEARNING_STATE_PATH, "utf8");
      } catch {
        // notebook not readable yet — return empty
      }
      return { contents: [{ uri: uri.href, mimeType: "text/markdown", text }] };
    },
  );

  server.registerResource(
    "settings",
    "devcoach://settings",
    meta("Settings", "Current coaching settings (rate limits, UI theme)."),
    (uri) => {
      try {
        return jsonResource(
          uri,
          db.withConnection((c) => db.getSettings(c)),
        );
      } catch (err) {
        return jsonResource(uri, { error: String(err) });
      }
    },
  );

  server.registerResource(
    "recent-lessons",
    "devcoach://lessons/recent",
    meta("Recent Lessons", "Last 10 lessons from the current week."),
    (uri) => {
      try {
        return jsonResource(
          uri,
          db
            .withConnection((c) => db.getLessons(c, { period: "week", page: 1, per_page: 10 }))
            .map(lessonForModel),
        );
      } catch (err) {
        return jsonResource(uri, [{ error: String(err) }]);
      }
    },
  );

  server.registerResource(
    "stats",
    "devcoach://stats",
    meta("Stats", "Aggregate coaching statistics: counts and weakest/strongest topics."),
    (uri) => {
      try {
        return jsonResource(
          uri,
          db.withConnection((c) => coach.getStats(c)),
        );
      } catch (err) {
        return jsonResource(uri, { error: String(err) });
      }
    },
  );

  server.registerResource(
    "taught-topics",
    "devcoach://taught-topics",
    meta(
      "Taught Topics",
      "All topic_ids already taught — read before selecting a new lesson topic.",
    ),
    (uri) => {
      try {
        return jsonResource(
          uri,
          db.withConnection((c) => coach.listTaughtTopics(c)),
        );
      } catch {
        return jsonResource(uri, []);
      }
    },
  );

  server.registerResource(
    "rate-limit",
    "devcoach://rate-limit",
    meta("Rate Limit", "Current rate-limit status and running lesson total."),
    (uri) => {
      try {
        const { r, total } = db.withConnection((c) => ({
          r: coach.checkRateLimit(c),
          total: db.countFilteredLessons(c),
        }));
        const payload: Record<string, unknown> = { allowed: r.allowed, total_lessons: total };
        if (r.reason != null) payload.reason = r.reason;
        return jsonResource(uri, payload);
      } catch (err) {
        return jsonResource(uri, {
          allowed: false,
          reason: `Rate limit check unavailable: ${err}`,
        });
      }
    },
  );

  server.registerResource(
    "briefing",
    "devcoach://briefing",
    meta(
      "Lesson Briefing",
      "Everything needed before delivering a lesson in ONE read: onboarding status, " +
        "rate limit, taught topics, knowledge profile, and the coaching notebook.",
    ),
    (uri, ctx) => jsonResource(uri, briefingPayload(showsCards(ctx.mcpReq.envelope))),
  );

  server.registerResource(
    "context",
    "devcoach://context",
    meta("Workspace Context", "Auto-detected git context and most-used lesson metadata defaults."),
    (uri) => {
      try {
        const git = detectGitContext();
        const usage = db.withConnection((c) => db.getUsageDefaults(c));
        return jsonResource(uri, { git, usage_defaults: usage });
      } catch (err) {
        return jsonResource(uri, { error: String(err) });
      }
    },
  );

  server.registerResource(
    "onboarding",
    "devcoach://onboarding",
    meta(
      "Onboarding",
      "Onboarding status, the stack detected across the full Claude Code history " +
        "(with per-project provenance), and project topic defaults.",
    ),
    (uri) => jsonResource(uri, onboardingPayload()),
  );

  server.registerResource(
    "lesson",
    new ResourceTemplate("devcoach://lessons/{lesson_id}", { list: undefined }),
    meta("Lesson", "A single lesson by id."),
    (uri, variables) => {
      try {
        const lessonId = String(variables.lesson_id);
        const lesson = db.withConnection((c) => db.getLessonById(c, lessonId));
        if (!lesson) return jsonResource(uri, { error: `Lesson '${lessonId}' not found` });
        return jsonResource(uri, lessonForModel(lesson));
      } catch (err) {
        return jsonResource(uri, { error: String(err) });
      }
    },
  );

  // ── Prompt ───────────────────────────────────────────────────────────────

  server.registerPrompt(
    "devcoach_instructions",
    {
      title: "devcoach coaching instructions",
      description:
        "Full coaching instructions for the devcoach skill (SKILL.md plus its reference files).",
    },
    () => {
      // Clients without a skill directory (Claude Desktop) can't do progressive
      // disclosure — inline the reference files after the main instructions.
      const refs = readSkillReferences()
        .map((r) => `\n\n---\n\n<!-- reference: ${r.name} -->\n\n${r.content}`)
        .join("");
      return {
        messages: [{ role: "user", content: { type: "text", text: readSkill() + refs } }],
      };
    },
  );

  return server;
}

/**
 * The startup line: which devcoach, on which Node, installed how, on which data. Every MCP host
 * copies a server's stderr into its log, and hosts have stopped logging payloads (Claude Desktop
 * only writes method names since 2026-07), so without this line a shared log cannot say which
 * devcoach was running. stderr only — stdout is the protocol.
 */
export function startupLine(): string {
  const schema = db.peekSchema();
  const data = schema.exists
    ? `schema ${schema.schema ?? "?"}` +
      (schema.schema !== null && schema.schema > db.SCHEMA_VERSION
        ? `, read-only: upgraded by devcoach ${schema.upgradedBy ?? "newer"}`
        : "")
    : "no database yet";
  return runtimeLine("mcp", describeRuntime(), [`data ${displayPath(db.DEVCOACH_DIR)} (${data})`]);
}

export async function runStdio(): Promise<void> {
  // This process is the MCP transport, whatever DEVCOACH_TRANSPORT it inherited: its tools, its
  // reply checks and any hook decision taken in here speak of tools.
  pinTransport("mcp");
  process.stderr.write(`${startupLine()}\n`);
  let skill: Awaited<ReturnType<typeof skillExtension>> | undefined;
  if (servesSkill()) {
    try {
      skill = await skillExtension();
    } catch (err) {
      // The tools, get_skill among them, work without it.
      process.stderr.write(`devcoach ${VERSION} mcp · skill not served: ${err}\n`);
    }
  }
  // serveStdio, not connect: the client's first message picks the protocol, and only with the
  // 2026-07-28 one does Claude Code ask a server for its skills.
  serveStdio(({ era }) => {
    const server = createServer();
    skill?.attach(server);
    const sayClient = (client: string) =>
      process.stderr.write(`devcoach ${VERSION} mcp · client ${client}\n`);
    if (era === "modern") sayClient("of the 2026-07-28 protocol");
    server.server.oninitialized = () => {
      const client = server.server.getClientVersion();
      sayClient(client ? `${client.name} ${client.version}` : "unknown");
    };
    return server;
  });
}
