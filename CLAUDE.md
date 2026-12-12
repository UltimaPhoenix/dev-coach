# devcoach — CLAUDE.md

## What is this project

`devcoach` is a local MCP server (TypeScript/Node) that acts as a progressive technical coach.
It integrates with Claude Code, Claude Desktop, Gemini CLI (beta), Codex CLI (beta), and other
MCP-compatible agents via stdio transport.
Every time the agent completes a technical task, devcoach decides whether to deliver a lesson based on
the user's knowledge map, the rate limit, and what has already been taught. It also ships a CLI and a
local web dashboard. Everything is local — one SQLite file at `~/.devcoach/coaching.db`.

- Repo: https://github.com/UltimaPhoenix/dev-coach
- npm package: `devcoach`
- End-user command: `npx -y devcoach mcp` (MCP server) · `npx -y devcoach <cmd>` (CLI) · `… ui` (dashboard)

---

## Stack

- **Node.js ≥ 24** (required for the embedded `node:sqlite`), ESM, TypeScript
- **`@modelcontextprotocol/server`** — official MCP TypeScript SDK **v2** (`McpServer`, `ResourceTemplate`;
  `StdioServerTransport` from `@modelcontextprotocol/server/stdio`); `@modelcontextprotocol/client` is a
  dev dependency for the in-memory tests only. Runtime dependency tree: 7 packages (the v1 monolith
  dragged in ~90 — express, ajv, jose, …)
- **`node:sqlite`** (`DatabaseSync`) — zero-dependency embedded SQLite at `~/.devcoach/coaching.db`
- **Zod** — schema validation + tool `inputSchema`/`outputSchema`
- **Hono** + `@hono/node-server` — web dashboard (server-rendered `hono/html`, vendored Tailwind/Alpine/HTMX).
  **Palette = tokens**: `assets/static/style.css` defines `--dc-gray-*` / `--dc-accent-*` as RGB
  triplets (light = Tailwind gray, dark = an IDE ramp `#1e1f22` → `#2b2d30` → `#393b40` →
  `#43454a`, accent = brand teal) and `layout()` points Tailwind's `gray` + `accent` scales at them
  — never type a hex or an `indigo-*` class in `views.ts` (`tests/theme.test.ts` fails on both and
  holds the WCAG contrast floor). Theme: `applyTheme()` is the single writer and fires `dc:theme`;
  the nav toggle shows the CURRENT scheme and stores a per-browser choice (`theme-override`) that
  only saving Settings clears; `system` follows the OS live
- **Commander** — CLI arg parsing (`--help`, friendly errors)
- **fflate** — ZIP backup/restore
- **Biome** (lint/format) · **Vitest** (tests; coverage thresholds 92% lines / 95% functions /
  91% statements / 76% branches) · **tsup** (bundle → `dist/bin.js` + code-split chunks along the
  dynamic-import boundaries in `bin.ts`/`commands.ts`: hooks (~26 KB, every agent stop), CLI
  (~34 KB), MCP server (~20 KB, only `mcp`), web UI (~67 KB, only `ui`))

---

## Project structure

```
dev-coach/
├── package.json            # bin: devcoach → dist/bin.js; engines.node >=24; ESM
├── tsconfig.json  biome.json  vitest.config.ts  tsup.config.ts  tsup.mcpb.config.ts  .node-version (26)
├── assets/                 # tracked single source of truth
│   ├── SKILL.md            # coaching instructions (slim body; served as the MCP prompt)
│   ├── references/         # skill progressive disclosure: onboarding.md, calibration.md, review.md, sharing.md, course.md, app.md
│   ├── app/index.html      # the template of the user's own app (see "The user's own app"); mirrored into the skill folders
│   └── static/             # vendored web bundle (tailwind.js, alpinejs, htmx, flatpickr, …)
├── src/
│   ├── bin.ts              # #!/usr/bin/env node → runCli(); Node < 24 → one sentence and exit (hooks: silent exit 0)
│   ├── version.ts  skill.ts
│   ├── core/               # pure logic, no I/O coupling to mcp/cli/web
│   │   ├── models.ts       # Zod: Lesson, KnowledgeEntry/Group, Profile, Settings, RateLimitResult; lesson_format/language checks
│   │   ├── db.ts           # node:sqlite schema + migrations + query helpers + DEFAULT_PROFILE
│   │   ├── coach.ts        # rate limit, cue engine (evaluateCue/explainCue), profile, stats
│   │   ├── git.ts  detect.ts  prompts.ts   # prompts.ts: the lesson card (formatLessonForDisplay) + stripCardChrome
│   │   ├── share.ts  share-fetch.ts   # lesson sharing: payload, code/link/.devcoach.md codecs, parseSharedInput; URL fetch
│   │   ├── claude-history.ts   # cross-project stack scan of ~/.claude (projects map, manifests, activity, memories)
│   │   ├── courses.ts      # courses: directory + document validation over the db.ts rows (see Courses below)
│   │   ├── runtime.ts      # where devcoach runs from: classifyPath (channel × Node manager × OS), describeRuntime, the stderr startup line,
│   │   │                   #   doctorHint (channel → the diagnostic the dashboard's first-run / empty states show)
│   │   ├── text.ts         # stripControlChars(+Inline/Deep): escape sequences + control chars out of someone else's text
│   │   ├── time.ts         # the local clock: localDate/localDateTime/localIso, startOfLocalDay, lastLocalDays, rangeStart/rangeEnd, localClock
│   ├── mcp/server.ts       # McpServer: 29 tools + 11 resources + devcoach_instructions prompt
│   ├── cli/commands.ts     # Commander dispatcher (35 subcommands: 27 visible + 8 hidden hooks) + term.ts (colours, tables, displayWidth, sanitizeForTerminal, trustedLink, rule) + open.ts (browser)
│   │                       #   install.ts (install/uninstall/doctor) + mcp-command.ts (resolveCommand, chooseServerCommand, checkServerCommand)
│   │                       #   prompt.ts: every question goes through `ask`. Left with Ctrl+C or Ctrl+D, or when the input ends, it rejects;
│   │                       #   the command rethrows it as `Cancelled` with what the stop left behind (`orCancelled`) and `runCli` prints that
│   │                       #   note and exits 130, never a stack. `bin.ts` exits 0 on EPIPE (`| head`), for hooks and the MCP server too
│   │                       #   + skill-copy.ts (the skill copies: state by content, atomic write, removal)
│   └── web/app.ts          # Hono app (33 routes incl. POST /shutdown) + views.ts (hono/html pages); assets/static/share.js
│                           #   startUi returns the server; SIGINT/SIGTERM/SIGHUP → gracefulShutdown (close, 2 s drain, exit);
│                           #   the open_ui child is detached, so stop_ui / `ui --stop` POST /shutdown (same-origin guarded)
├── tests/                  # Vitest (16 files: core, db-extra, coach/git/claude-history, share, mcp, mcpb, web,
│                           #   cli, setup-wizard, hooks, hooks-spawn, plugin, gemini-extension, mcp-registry, …)
├── website/src/pages/lesson.tsx  # the share link's landing page (+ src/lib/shareCode.ts: browser decoder)
├── scripts/e2e-claude.mjs  # local-only e2e (SPENDS TOKENS): real `claude -p` sessions over a grid of installation methods
│                           #   (plugin-tree, plugin-market, mcp-entry, homebrew) × session kinds (fresh-cue, fresh-explicit,
│                           #   lesson, skip, plan-mode, restored, course). `npm run test:e2e` = smoke (4 calls);
│                           #   `-- --all` = 28 scenarios; `-- --list`, `-- --only a:b`; one sandbox per scenario
├── scripts/app-harness.mjs # the app template outside Claude: a stand-in runtime over a real `devcoach mcp` (--check, --shots)
├── scripts/build-standalone.mjs # devcoach-<v>-standalone.zip: the same self-contained bundle + scripts/standalone/
│                       #   {devcoach.cmd, devcoach} launchers — what install.ps1 and the Scoop bucket download
├── scripts/scoop-manifest.mjs # bucket/devcoach.json for UltimaPhoenix/scoop-bucket (CI job `scoop`, twin of `homebrew`)
├── website/static/install.ps1 # the Windows one-liner (irm … | iex): private Node + standalone zip + PATH + devcoach install
├── scripts/sync-plugin.mjs # pins plugin/, gemini-extension/, server.json + self-marketplace to package.json; copies the skill,
│                           #   the LICENSE and the launcher (assets/launcher/launch.mjs → both scripts/launch.mjs)
├── scripts/marketplace-entry.mjs # the devcoach marketplace entry, derived from plugin.json (+ category/tags); used by update-marketplace.mjs
├── scripts/screenshots.mjs # Playwright capture of docs/screenshots from scripts/screenshots/fixture.zip (5 lessons + 1 shared
│                           #   by "Ada" + 2 demo courses with SVG charts; the zip keeps the highlighter placeholder — filled on
│                           #   restore). Course pages: viewport sized to the page (OOPIF + fullPage clips). The docs site's
│                           #   share page is captured from website/build (the workflow builds it; /ping stubbed via page.route)
├── mcpb/                   # Claude Desktop Extension: manifest.json (v0.4, server.type node) + icon.png/svg
├── scripts/build-mcpb.mjs  # stages scripts/lib/self-contained.mjs (tsup.mcpb.config.ts, deps inlined; guards: no bare imports,
│                           #   CLI + MCP initialize from outside the repo) → validate → pack via @anthropic-ai/mcpb
├── plugin/                 # Claude Code plugin (launcher + hooks + /devcoach:setup, :ui, :share, :import, :course, :app commands + skill
│                           #   mirror — skills/ and scripts/launch.mjs synced, never hand-edited; scripts/launch.config.json is its own)
├── gemini-extension/       # Gemini CLI extension (same launcher, AfterAgent/BeforeAgent hooks) — synced
├── server.json             # MCP Registry manifest (io.github.UltimaPhoenix/devcoach) — version pinned by sync
└── docs/  website/  .github/workflows/{ci,docs,update-screenshots,cla}.yml
```

---

## Exposed MCP tools (29)

`log_lesson`, `skip_lesson`, `update_knowledge`, `get_lessons`, `star_lesson`, `delete_lesson`,
`submit_feedback`, `add_topic`, `remove_topic`, `add_group`, `remove_group`, `update_settings`,
`open_ui`, `complete_onboarding`, `preview_deep_scan`, `get_briefing`, `get_onboarding`, `get_profile`,
`share_lesson`, `import_lesson`, `stop_ui`, `create_course`, `add_course_step`,
`update_course_progress`, `get_courses`, `get_stats`, `get_settings`, `get_skill`,
`save_course_document`.

**Feedback** (`submit_feedback`) has three answers: `know` = already knew it (the only one that moves
confidence: +1 entering, −1 leaving), `understood` = new and clear (no change), `dont_know` = couldn't
follow this session (no change; the lesson is a course seed). `coach.recordFeedback` is the single
writer (one transaction, idempotent) for MCP, CLI and the dashboard. Schema v4 rewrote pre-existing
`dont_know` rows to `understood` once (gated on the stored `user_version`).

Every tool registers a `title` + read-only/destructive annotations, a tight Zod `inputSchema` with
`.describe()` on each param, `outputSchema`/`structuredContent` for model-shaped returns
(`Lesson`/`Profile`/`Settings`), and returns `{ isError: true, … }` with a recovery hint on failure.
**The card** is ONE markdown blockquote — `` > `🎓 devcoach` · topic · level ``, the bold title,
the body (its `💡 **Senior tip:**` last, when it has one), every line behind `>` (blank and code lines too) — so a rail
runs along the whole lesson in Claude Code and in the GFM chats; the feedback line sits under
it, outside the quote (`formatLessonForDisplay` = the same shape for shares). `log_lesson`
stores `stripCardChrome(body, title)`: the quote markers, the header, the title line, the
feedback line and the `###` dash bands of the pre-2.8 card come off, so the database, the
dashboard and every share hold the lesson only (a body that quotes a passage on purpose keeps it).
**The saved lesson is the shown lesson**: `body` is the lesson exactly as the card shows it under
the title — the prose and, when the lesson has one, its `💡` tip as the last line — and the card is
its header, the title, then that body word for word, in the same language; a tip is in the card
only if it is in the saved body. The tip is optional and the server checks nothing about it (it
cannot see the reply): the rule lives in the wording of SKILL.md, the `body` `.describe()` and
`cardReplyCheck`. They once named the tip apart from the body, and a real session saved English
prose without a tip while the user read an Italian card with one.
`log_lesson` is a **pure save** — it never elicits — and resets the pacing counters. Inline
elicitation was removed: in the card-last flow the tool runs before the card is visible, so the
"Did that land?" dialog asked about an unseen lesson (observed live in Claude Code, which DOES
declare the elicitation capability) and the `null` fallback then printed the text prompt too,
asking twice. Feedback is the text line under the card, recorded next turn via `submit_feedback`. **Ordering is log_lesson-first, card-last**: the skill has the
model call the tool silently and write the card as the FINAL message of the turn. Card-first was
tried and empirically fails — every Claude harness teaches "text between tool calls may not be
shown; the deliverable is the final message", so models refuse the mid-turn card, bury the lesson
in the tool args, and end the turn with nothing visible (saved-but-never-shown). The result
deliberately does **not** echo the rendered card (the echo made the model re-print it after the
tool-approval pause → double card); instead the `structuredContent` carries a `reply_check`
self-check ("tool ARGUMENTS are invisible to the user … write the card as the final text") — it
must live there because Claude Code surfaces structured output to the model and drops the
plain-text content blocks. `skip_lesson` is the explicit no-op: it records
why no lesson was warranted and re-arms the pacing (clears `cue_state.pending`).
`log_lesson`'s `timestamp` is not an argument — always server-stamped with the real current time
(a model has no clock; `min_gap_minutes` depends on this being accurate). `complete_onboarding`
no longer accepts `notebook` either — it only guarantees `learning-state.md` is non-empty (a
placeholder) the instant it saves the profile; the skill writes the real notebook directly to the
path exposed by `devcoach://onboarding`/`devcoach://briefing`'s `notebook_path` field, same as
`references/calibration.md` and `references/review.md` do at their own notebook touchpoints —
there is no `update_notebook` tool. `preview_deep_scan` is a cheap, metadata-only pre-check (a
real rolling date window, not `scanClaudeHistory`'s top-N-by-recency cap) used before "Automatic
(Deep)" onboarding spawns a subagent to read real local conversation history — see `assets/
references/onboarding.md` for the full flow and its privacy tradeoff.

## MCP resources (11)

**The skill reads state through the `get_briefing` / `get_onboarding` / `get_profile` tools**, built
from the same payload builders as the resources (`profilePayload`/`briefingPayload`/`onboardingPayload`
in `mcp/server.ts`): tool names resolve in every client, whereas a resource read needs the
client-specific server name (`plugin:devcoach:devcoach` under the plugin vs `devcoach` as a plain MCP
entry) — a model once guessed `devcoach` under the plugin and the read failed. Resources stay for
clients that browse them; never hardcode a server name in the skill.

`devcoach://briefing` (**the pre-lesson read** — one call returns onboarding status, rate limit,
taught topics, profile, the lesson format and language, and the notebook; SKILL.md prescribes this
single read instead of five),
`profile`, `notebook` (text/markdown — the coaching notebook),
`settings`, `lessons/recent`, `stats`, `taught-topics`, `rate-limit`, `context`,
`onboarding`, and the templated `lessons/{lesson_id}`. Each returns JSON (except `notebook`)
and never throws (returns
`{ error }` on failure). `onboarding` carries the **history-wide** `detected_stack`
(`scanClaudeHistory()` over the `~/.claude.json` projects map + depth-limited manifest walks +
`history.jsonl` activity + per-project auto-memory excerpts, merged with the cwd's
`detectStack`) plus `detected_projects` provenance (name, topics, prompt_count, last_activity,
memory) and `scanned_projects` — only the `MAX_RECENT_PROJECTS` most recently active projects
are scanned, prompt text is never read, and any failure degrades to an empty scan. Both
`onboarding` and `briefing` also carry `notebook_path` (`db.LEARNING_STATE_PATH`, resolved) so
the model can Read/Write/Edit the notebook file directly instead of passing its markdown through
a tool call, and `time: { now, zone }` (`localClock`: local ISO 8601 with the UTC offset, the
IANA name or null) — the model has no clock, and dates the notebook and "today" from it.

## MCP prompt

`devcoach_instructions` returns the bundled `assets/SKILL.md` + inlined `assets/references/*.md`
(single source of truth; read at runtime by `src/skill.ts`). MCP prompts are surfaced as
user-invocable slash commands, **not** auto-injected — so coaching is driven by the hooks:

- **`stop-hook`** (Stop, one spawn per stop): onboarding check + cue engine. When a lesson is due
  it emits `{decision:"block", reason, systemMessage}` — the reason is a pure-delegation directive
  that **invokes the devcoach skill via the Skill tool** and repeats NONE of its rules (a duplicated
  copy once drifted to a flat "output NOTHING else" with no recovery clause — the card got saved but
  never printed; a test locks the cue rule-free). It carries only the notebook-checkpoint count, the
  5-line fallback for missing skills (the sole place allowed to instruct), and `skip_lesson` as the
  explicit no-op. The `systemMessage` toast is neutral ("checking whether a lesson is due…") so a
  silent skip doesn't read as a failed lesson.
- **`prompt-hook`** (UserPromptSubmit): read-only peek (`explainCue`, never bumps); when this turn's
  stop would reach the threshold it primes the model via `hookSpecificOutput.additionalContext`.
- `onboard-hook` / `lesson-ready` remain as the legacy two-entry layout; `devcoach install`
  repairs/normalizes hook entries without `--force` and skips them when the devcoach plugin is
  enabled (double registration would double-count).

**The paint** (`assets/hooks/`, mirrored into `plugin/skills/devcoach/hooks/` by `plugin:sync`):
Claude Code draws any quote with a grey rail and italics, and no markdown a model writes can
carry a colour. `register.tsx` is a Claude Code *mod* (a hooks module, named under `modules` in
`plugin/hooks/hooks.json` beside the classic hooks): its `ui.render` hook on `AssistantMessage`
finds the quoted card (`card.ts` `splitCard`: the `🎓 devcoach` header outside any code fence),
and draws it itself — a rail of heavy line characters (`┃`) in the teal `accentFor(theme)` picks (the site's
`#5eead4` / `#0f766e`, the terminal's cyan on the ANSI themes), the label in the same teal, the
body through `Markdown`, upright. It changes the drawing only: the stored message stays the
quote, the reply's own text goes through `next`. **The rail is `┃`, not the quote border's
`▎`** (maintainer's pick, 2026-12-05, after seeing the first real card): Apple Terminal leaves a
gap between rows for block glyphs, so `▎` read as dashes there; `┃` closes most of the gap and
is about as thick, `│` was too thin, a filled cell too thick. No per-side border exists, so in
the terminal the rail is a `<Text>` of `┃` repeated 400 times, placed `position="absolute"` in
a row Box with `overflow="hidden"` that cuts it at the lesson's height; other surfaces keep
`borderStyle="quote"` (a Box background does NOT paint cells — tried). The CLI preview draws
the same `┃` for the painted formats and keeps `▎` for the plain `quote`, as Claude Code does. It calls `$.ui.resolve` and `$.config.list`
and nothing else, and listens to devcoach's own two tools (a test holds that). Verified in real sessions (2.1.337, light and dark, 100
and 64 columns): the streaming preview is NOT painted (the card turns teal when the reply is
complete), `disableAllHooks` turns the module off too, a card shown inside a code fence is left
alone. `card.ts` has no engine import so `tests/card-paint.test.ts` loads it as it is, and
checks it against `formatLessonForDisplay`. Biome lints the mirror (`assets/` is ignored), so
keep the source in its style.

**Lesson formats** (`assets/formats/<name>.md`, the `lesson_format` setting, `LESSON_FORMATS`
in `core/models.ts`): `quote-color` (default), `boxed`, `quote`, `bands`. The files are the
source of how a card is written; `SKILL.md` only points at them and `get_briefing` hands the
active one over as `lesson_format: { name, instructions }` (`lessonFormatPayload`), so the model
needs no extra read. Two layers, never to be confused: what the model WRITES (`writtenAs`:
`quote-color` and `boxed` are written exactly as `quote`; `bands` is the other text) and what
devcoach PAINTS (`paintFor` in `assets/hooks/card.ts`: rail, box, none). The painter learns the
format from devcoach's own tool results — `log_lesson` answers `lesson_format: <name>`,
`get_briefing` the object — through a `tool.call` hook on those two tools under both server
names; a `tool.call` hook receives an MCP tool's structured result as JSON TEXT (verified,
2.1.337), hence `formatIn` parses. Until a result arrives (a resumed session, a shared lesson
shown) the card gets the default rail. `devcoach share` and the hook's no-skill fallback always
write the quote. Adding a format = a file in `assets/formats/`, a name in `LESSON_FORMATS`, a
line in `writtenAs`/`paintFor`, the dashboard option, a case in `cardPreview`
(`tests/lesson-formats.test.ts` holds files and names together).
**Language of lessons and courses** (the `language` setting): `get_briefing` carries `language:
null` for `auto` (the model writes in the user's language), else `{ tag, name, instructions }`
(`languagePayload`: the whole lesson in that language, saved and shown alike, and a course
too; code, identifiers and the card's labels untouched) — the rule travels in the data, like
`next_step`, because the cue path does not always load the skill. `log_lesson`'s `reply_check`
names the language too. Imported/shared lessons keep their own language, an existing course the
one it was written in; the hooks say nothing about it.
**Previews** (`core/card-preview.ts`): ONE description of how a sample lesson looks per format
(frame, painted, italic, lines, a note), drawn twice — `cli/format-picker.ts` (ANSI:
`renderCardPreview`, and `pickLessonFormat`, the raw-mode picker behind `devcoach set
lesson_format` with no value; a missing value anywhere else stays a usage error, exit 2) and
`lessonFormatPreview` in `web/views.ts` (all four rendered, Alpine `x-show` on the select's
`x-model`). It mirrors what Claude Code shows; it never writes a card.

**The launcher** (`assets/launcher/launch.mjs`, the single source for the plugin and the Gemini
extension; `tests/launcher.test.ts` runs it as real child processes against a fake `npm`): installs
the pinned devcoach once into `<data>/runtime/<version>/` — npm runs in `<version>.tmp-<pid>/` and
the directory is **renamed** into place, so a runtime exists only when its install finished (an
interrupted install once looked installed and failed on every later start, and the MCP start raced
the first prompt's hook in one directory). `mcp` installs synchronously and exits **1 with the
reason** on failure (exit 0 was a mute "failed to connect"); hooks never wait for npm — they start
a detached `--install`, and after a failure show ONE `systemMessage` a day (`install-failed.json`,
`notice.stamp`); any other subcommand (`doctor`) prints the launcher's own diagnosis. Node < 24 is
named before anything else. `DEVCOACH_RUNTIME_DIR` / `DEVCOACH_RUNTIME_SPEC` relocate the data dir
and what gets installed (tests, e2e). `/devcoach:setup` (`plugin/commands/setup.md`) is the
explicit entry: runtime → server → profile, running the skill's `references/onboarding.md` — there
is no second onboarding skill, on purpose. **The hooks were deliberately left as they are** (user
decision, 2026-10-03): `ONBOARD_CUE` still carries its own short flow and does not load the skill,
so a rule that lives only in `references/onboarding.md` never reaches the cue path. A real session
showed the cost: on a machine with no Claude Code history (every new device) the model would not
build a profile from an empty scan and asked the user again, forever. The rule therefore travels
in the data the cue already asks for: `get_onboarding` (and the `devcoach://onboarding` resource)
returns **`next_step`** (`onboardingNextStep` in `mcp/server.ts`) — what to do with this payload,
including "an empty scan does not block Automatic: use `default_topics` as returned". Verified in
real sessions with the unchanged hook (`fresh-cue`, plugin and plain MCP entry). When onboarding
needs a new rule on the cue path, put it there, not in the hook.

The **skill copies**: `devcoach install` copies the skill folder (`readSkillFiles` in `src/skill.ts`:
`SKILL.md` + `references/` + `formats/` — that list IS the folder) into the two folders devcoach owns,
`~/.claude/skills/devcoach/` (Claude Code) and `~/.agents/skills/devcoach/` (shared by Gemini CLI and
Codex CLI), with a `.devcoach-version` stamp. `cli/skill-copy.ts` is the one place that reads and
writes them: `inspectSkillCopy` tells the state **by content**, byte for byte against the shipped
files — `missing` (no `SKILL.md`), `current`, `outdated` (changed / absent / stale lists; a stale
file is anything not shipped, except the stamp) or `unmanaged` (the folder or its `SKILL.md` is a
symbolic link: reported, never written into). The stamp decides nothing; doctor shows it as
"written by x.y.z". `writeSkillCopy` leaves exactly the shipped set: it builds a hidden sibling
(`.devcoach.tmp-<pid>`), renames the old copy aside (`.devcoach.old-<pid>`), renames the new one in
(the old one goes back on a failure) and sweeps leftovers of dead pids on the next run — the
launcher's rename-into-place, so files a later version drops never linger and an interrupted
install is never half old, half new. `install` writes a missing copy, says "Up to date" and writes
nothing for a current one, lists what differs in an outdated one (counts + ≤ 5 names) and asks
`Update it? [Y/n]` on a terminal — no terminal or `--force` updates without asking (scripted
installs) — and skips a link. **Beside an enabled devcoach plugin** a `~/.claude/skills/devcoach`
copy is a second skill (`devcoach` + the plugin's `devcoach:devcoach`, possibly two versions):
install writes none, offers to remove one on a terminal, prints the remedy otherwise. Doctor's
**Skills** section (after the client sections) replaces the per-client skill lines: each managed
copy (a missing one only for a client whose hooks are wired; the shared `~/.agents` copy once, its
remedy `--gemini` or `--codex` by which client is wired), the plugin double as a warning, and
information lines for the bundled skills it can see — the enabled plugin's (version from the
`installPath` in `~/.claude/plugins/installed_plugins.json`, that folder only, never the cache's
other versions) and the Gemini extension's. `skillHint` (welcome screen, `stats`) uses the same state.
`devcoach uninstall` is the exact inverse of `install` (MCP registration, devcoach-owned hook
entries, skill dirs — a linked one is removed as a link, its target untouched; user hooks
untouched; `--data` wipes `~/.devcoach` after a prompt) — it exists
because Homebrew formulae have no uninstall hook, so the formula's `caveats` tell users to run it before
`brew uninstall`. `devcoach doctor` diagnoses the whole wiring and explains why the next stop would(n't) cue;
`DEVCOACH_HOOK_DEBUG=1` traces every hook decision to `~/.devcoach/hook.log`.

**Diagnostics in the hosts' logs** (from a real Claude Desktop log, 2026-10-05: six `Failed to spawn
process: No such file or directory` and not one line from devcoach, because it never ran — Desktop
logs only method names since 2026-07, so not even the version was visible on good days):
- `devcoach mcp` writes ONE line to **stderr** before connecting (`startupLine` in `mcp/server.ts`:
  version · Node + manager · install channel, Node-version binding · data dir + schema, read with
  `db.peekSchema`, which never creates or migrates the file) and one with the client after
  `initialize`. Every host copies stderr into its MCP log. Never stdout. Home shown as `~`.
- `core/runtime.ts` `classifyPath` is the single table of where devcoach and Node live per OS
  (Homebrew Cellar incl. Linuxbrew, npm global, nvm / nvm-windows / fnm / volta / asdf / mise / n,
  `_npx` and `fnm_multishells` = ephemeral, plugin / Gemini / `.mcpb` dirs); paths are normalised
  (`\` → `/`, lower-case on Windows) so Windows cases are tested from any OS.
- `cli/mcp-command.ts`: `resolveCommand` = the lookup a spawn does (`;` + PATHEXT on Windows —
  the old `findOnPath` split on `:` and never found anything there); `chooseServerCommand` = what
  `install` writes (absolute PATH hit, not its realpath, so `brew upgrade` keeps it; Windows:
  `node.exe` + `bin.js`; ephemeral or absent → `npx -y devcoach mcp`; version-bound → a note);
  `checkServerCommand` = doctor's explanation, in the order a spawn fails (file → `#!` interpreter
  → location → Node version → devcoach version). Doctor's *Claude Desktop* section resolves a bare
  name on the PATH Desktop printed in its own log (`readHostLog`) and shows its last error.
  `tests/fixtures/claude-desktop-mcp-devcoach.log` is that real log (user name replaced).
- **Twice in Claude Desktop** (a real log, 2026-12-06): the `.mcpb` extension AND the
  `mcpServers.devcoach` entry of `claude_desktop_config.json`. For each configured server Desktop
  asks whether an installed extension has that NAME; it finds one, takes the entry for the
  extension, runs it on its built-in Node (a UtilityProcess) and fails with `Node.js server
  requires a resolvable entry point`, then `Couldn't start for Cowork and Code sessions`.
  devcoach cannot write into that log: Desktop fails before starting it, and under the built-in
  Node our stderr startup line does not reach `mcp-server-devcoach.log` at all. So the words live
  where devcoach does speak: `core/claude-desktop.ts` (`devcoachDesktopExtension`: a folder under
  `Claude Extensions` whose manifest names devcoach; `doubleRegistrationAdvice`), doctor's
  *Claude Desktop* section (extension recognised; both → three red lines with the fix) and
  `install`, which skips Desktop while the extension is installed.

---

## DB schema (shared `~/.devcoach/coaching.db`)

`lessons` (19 cols incl. `categories` JSON, `feedback`, `starred`, git metadata, `body`,
`imported` + `shared_by`), `courses` + `course_steps` (schema v5, see Courses below),
`knowledge` (topic, confidence 0–10, updated_at), `settings`, `knowledge_group_names`,
`knowledge_groups` (composite PK), `nudge_state` (per-session lesson-cue counter + `asked`, schema
v7: a prime or a cue addressed to that session is not answered yet) and `cue_state`
(single row: `pending`, `last_cue_at`, `last_skip_reason` — cue lifecycle; both runtime only,
never backed up), `schema_migrations` (one-shot data migrations by name — runtime, never backed
up) plus 6 indexes (incl. the unique `(course_id, anchor)` on `course_steps`). All DDL is
`CREATE … IF NOT EXISTS` + `INSERT OR IGNORE` (idempotent). Connections set
`PRAGMA busy_timeout = 3000` (concurrent hook + MCP writers).
**Schema guard (v6)**: `PRAGMA user_version` is the fast-path stamp; a stamp NEWER than
`SCHEMA_VERSION` means another channel (release/beta plugin, Homebrew CLI — they share one file)
upgraded it, and `getInitializedConnection` then opens the file **read-only** (`compatOf(conn)`
non-null): no DDL, no re-stamp; `withTransaction` and the read-only SQLite error both surface as
`SchemaTooNewError` (`readOnlyMessage`: both versions, taken from the `schema_app_version` /
`schema_min_app_version` settings rows `initSchema` writes; bump `SCHEMA_MIN_APP_VERSION` with
the schema). Surfaces: hooks silent (no prime, no onboarding cue), MCP `isError` + `compat` in
`get_briefing`/`get_profile`/`get_onboarding` (SKILL.md says it in one line), CLI read commands
end with a yellow notice and a refused write exits 3 (`bin.ts`), dashboard banner via `/ping`
`compat` + a 503 page from `app.onError`, `doctor` red line. One-shot data migrations (the v4
`dont_know → understood` rewrite) are gated by the `schema_migrations` ledger, seeded on first run
from the stamp OR the presence of `courses` (a v5+ build was here) — a stamp an old build
downgraded never repeats them. An already-shipped build without the guard (≤ 2.4.0) is not
protected; the ledger protects the data from it.
`DEFAULT_SETTINGS`: `max_per_day=2`, `min_gap_minutes=240`, `ui_theme=system`, `ui_home=auto` (`/` → `/lessons` once a lesson exists, else `/knowledge`), `share_name=""`,
`nudge_every=10` (interactions between lesson cues; 1 = every turn; **0 = off**: no hook ever cues
and the briefing's derived `nudge: "off"` tells the agent not to volunteer a lesson — only explicit
requests are served. `devcoach set nudge off|on` are CLI words for it, not a setting: `off` writes 0,
`on` writes the default when it was 0. Until schema v8, 0 meant "every turn", like 1: the one-shot
`v8-nudge-every-zero-is-one` rewrites a stored 0 to 1, and the schema bump keeps a build that still
reads 0 as "every turn" read-only), `nudge_scope=session` (count
per chat session, or `global`) — the quiet session-scoped pacing is an explicit product decision;
never raise cue frequency by default. `nudge_in_course=continue` (lesson cues during an active
course; `pause` = wait until it is over). `language=auto` (nothing forced, the agent writes in
the user's language) or a BCP 47 tag stored canonical (`it`, `pt-BR`): `normalizeLanguage` in
`core/models.ts` is the one check, Node built-ins only (`Intl.getCanonicalLocales` +
`Intl.DisplayNames` with `fallback: "none"`: a tag it cannot name is no language). A typed invalid
value is an error on every surface (CLI exit 1, MCP `isError`, dashboard notice); a stored one reads
back as `auto` (`parseLanguage`, also on restore). No schema bump: settings are key/value rows.
One setting governs lessons AND courses (the dashboard says "Language of lessons and courses"): a
new course is written in it, an existing one keeps its own. It is a human language, never the
programming language of a lesson's code or a course's snippets.
`DEFAULT_PROFILE` (`core/db.ts`) seeds 24 topics only via `complete_onboarding` (an empty knowledge
table reliably means onboarding hasn't run).

## Courses (`core/courses.ts`, `references/course.md`)

A course is ONE rich, self-contained HTML document the model writes itself at
`~/.devcoach/courses/<id>/index.html` (`COURSES_DIR`; the notebook precedent — no tool carries
HTML), indexed by `courses` (id = `slugify(title, "course")`, `lesson_id` seed, `prerequisites` JSON
from the Q&A, status active|completed|abandoned) and `course_steps` (one row per `<section id=anchor>`,
status todo|done|skipped). `core/courses.ts` owns every path check: ids match `^[a-z0-9-]+$` before any
filesystem access, `courseDocument(id)` re-validates on every read (under the course dir, regular
file, no symlink, ≤ 2 MB), `addStep` refuses an anchor the document does not contain. Backups carry
`courses.json` + `courses/<id>/index.html`; restore whitelists entry names and never overwrites.
Tools: `create_course` (returns `course_dir`, `document_path`, `seed_context`, a `reply_check` that
has the model write the file), `add_course_step`, `update_course_progress`, `get_courses`.
**Language**: a course is written in the `language` setting; `references/course.md` has the model
read it from `get_briefing` before the first question (title and goal are `create_course`
arguments), and `create_course` returns it (`language`, the briefing's shape) and names it in its
`reply_check` (`courseReplyCheck`); a course keeps the language it was written in.
Dashboard: `/courses`, `/courses/:id` (steps + `<iframe sandbox="allow-scripts allow-forms">`),
`/courses/:id/index.html` served under `Content-Security-Policy: sandbox …; default-src 'none';
script-src 'unsafe-inline' 'unsafe-eval'; form-action 'none'; base-uri 'none'; frame-ancestors
'self'` so a top-level open is as confined as the frame — course HTML is never inlined or
DOMPurify'd; `eval` is allowed on purpose so editable JS examples run (the sandbox leaves it
nothing to reach). The document shows **one step at a time** (its own `nav.steps` + hash routing,
per the contract in `references/course.md`; `<title>` is short and the tokens/dark-mode rules make
the same file publishable as a Claude artifact — an offer the skill makes once, nothing stored).
The server appends `assets/static/course-frame.js` to every served document (sets `data-embedded`,
which hides the in-document menu, and `postMessage`s height + current anchor); the page's
`assets/static/course-viewer.js` grows the frame so the **page** scrolls, keeps the pinned step list
in sync, turns step clicks into a hash change on the frame (no reload) and answers every frame
report with `{type:"devcoach:theme"}` so the embedded document follows the dashboard's toggle
(the bridge sets `data-theme` and the dashboard's neutral tokens; the document's own
`.theme-switch` is for standalone/artifact opens and is hidden when embedded). Course colours are
tokens that **conform to the palette without copying it** (neutrals = dashboard, accent = the
course's own; `tests/theme.test.ts` checks the skeleton's values). **Code highlighting**
(`core/highlighter.ts`): the document carries ONE `<script data-devcoach="highlighter"></script>`
placeholder and `ensureHighlighter` (called by `addStep` / `setStepStatus`) fills it with the
vendored highlight.js + its BSD-3-Clause licence text + a `--syn-*` token stylesheet — the only
write devcoach makes to a model-written document, and only where the placeholder asks for it;
the dashboard appends the same block on the way out to documents that have code and no filled
block. One copy of the library everywhere it can be one: the vendored file is the dashboard's
own `highlight.min.js`, a document without `<pre><code>` is never filled, a filled document is
never filled or served with a second block, and backups store the placeholder
(`stripHighlighter` on export, `fillHighlighter` on restore — exact inverse, byte for byte). The
copy inside each course file is the one duplication kept on purpose: it is what makes the
document self-contained (disk, artifact). Vendored licences live in `THIRD_PARTY_NOTICES.md`. The skill flow
(`references/course.md`) is user-initiated, never starts inside a cued turn, finds a seed lesson
from a few words of its title (`get_lessons` `search`, several matches → a pick), explores
prerequisites one question per message as Yes / Roughly / No choices, asks pick-type checks as
choices and typed ones as text, keeps code in the seed's language (only JS-family code gets a real
runner; the rest get simulations / predict-the-output / spot-the-bug). **A written course is handed
over, not taught** (`references/course.md` §5, `tests/course-skill.test.ts`): when the last step is
registered the user has not opened the document, so a check asked in chat then is about a page
nobody has seen — the same defect as the inline elicitation `log_lesson` lost. The model asks ONE
yes/no question, *open it now?* (the maintainer's design, 2026-12-10): yes →
`open_ui({course_id, open: true})` starts the dashboard and opens `/courses/<id>`, which lands on
the first `todo` step, and the reply carries the link; no → nothing opens or starts, the reply says
the course is saved. **Either answer ends with the tip and the line about the chat** (the
maintainer's request, 2026-12-12): how to open the course from now on, relayed from
`create_course`'s `how_to_open` (`courseHowToOpen`: the prompt *open my course*, the plugin's
`/devcoach:course continue` or null, the terminal command for this install from
`dashboardCommand(channel)`, the dashboard page, the document as a real `file://` URL — data,
because a model cannot know whether `devcoach` is on the PATH), then one line saying the course
can also be taken in the chat and that the coach does not recommend it (the live examples run
only in the page). The chat must be named; it is never offered as an equal choice.
What the user already asked for is done without the question. Teaching in chat (the old flow, one
step per message, now §6) happens only on request, and opens with one line pointing back at the
page; the artifact offer follows the question, with its upload disclosure. The rule has three copies that must agree: the skill, `create_course`'s `reply_check`
(`COURSE_HAND_OVER`) and `plugin/commands/course.md`. `open_ui` opens a browser only after a
devcoach dashboard answers on the port (`dashboardAnswers`), never another program's page; its
answer is built by `openUiAnswer`. A course finished in the dashboard is closed by the skill the
next time it comes up — the dashboard itself makes no closing offer. **A course in progress does
not silence the coach** (user decision, 2026-12-04: a course lasts weeks and `hasActiveCourse` is
global, so the old unconditional pause switched lessons off in every session): cues keep coming,
and the skill answers one that lands on a course turn with `skip_lesson`. The pause is opt-in,
`nudge_in_course=pause`, and lives in the cue engine (`cuesPausedByCourse` in `evaluateCue` /
`explainCue`, no counter bump) so both hooks and `doctor`'s verdict agree. `/devcoach:course`
is the plugin command.
**The docs home runs the demo course** (`website/src/components/Tour`, the Courses tab): the
`devcoach-demo-course` plugin in `website/docusaurus.config.ts` reads the screenshot fixture's course
out of `scripts/screenshots/fixture.zip` (`website/src/lib/zipEntry.ts`, Node built-ins) and emits
it at `/demo/course.html`, prepared the way the dashboard serves one: `highlighterBlock()` from
`src/core/highlighter.ts` and `assets/static/course-frame.js` appended, the file itself untouched;
the dashboard's CSP header travels as a `<meta>` (GitHub Pages sends none of ours) and the frame is
`sandbox="allow-scripts allow-forms"`. The Tour is the docs-side twin of `course-viewer.js` (same
`devcoach:course` / `devcoach:theme` messages), so a change to that protocol, to the bridge or to
the highlighter block changes the docs site too.

## The user's own app (`references/app.md`, `assets/app/index.html`)

**Experimental**, with the AI embedded: a user can ask and have courses generated from inside the app.
A user's devcoach app is a Claude artifact in THEIR account, installed from the Claude desktop
app ("Install as app"), that calls devcoach's MCP tools as `host:devcoach`. What shapes the design
comes from the artifact platform (runtime contract 0.2.110 when this was written, pre-1.0: re-read
it before changing anything here, `describe_capabilities` for `desktop`, `mcp`, `sample`):

- A page reaches a local MCP server only inside the Claude app and **only for the artifact's
  owner**; `full-access` is refused outside the owner's organization. So one app published by us
  cannot work for anyone else: each user owns theirs, and **a skill that builds it is the only
  distribution**. Artifact types are Anthropic's own; there is none to ship.
- A page cannot fetch another host: it never talks to the dashboard. Do not add CORS to the
  dashboard for it (`refusal` in `web/app.ts` stays as it is).
- The app calls **tools only**: no resource, no skill folder, no file. Hence the four tools added
  for clients: `get_stats` and `get_settings` (twins of the resources), `get_skill` (a file of the
  skill by path: SKILL.md, `references/*.md`, `formats/*.md`, `app/*.html`; it also returns the
  file's `path` so a model copies the template instead of retyping it; same name and shape as the
  3.0 base's operation) and `save_course_document` (`courses.saveDocument`: the document of a course
  just created, written once with an exclusive create, so nothing is ever replaced from a tool; it
  is the one tool that carries HTML, for a caller that has no file tools).
- The Claude app asks the user to confirm a call that is not annotated read-only: every `get_*`
  tool is (a test holds it).
- The platform enforces the declared tool list. Three files must agree on it and
  `tests/app.test.ts` holds them together: the tools the template names, the declaration in
  `references/app.md` (one JSON block, which `scripts/app-harness.mjs` also reads) and the server.
  **Never from an app**: `log_lesson`, `skip_lesson`, `complete_onboarding`, `update_knowledge`
  (the coach's own: pacing, profile) and everything that deletes. The template asks for the
  `menu-bar` permission only; no `full-access`.

**The template is shipped, not generated**: `assets/app/index.html` (one file, vanilla JS, mirrored
by `plugin:sync` into both skill folders, copied by `devcoach install`; Biome lints the mirrors, so
buttons carry a `type` and the CSS has no `!important`). The skill has a model copy it and change
only its `devcoach-app-config` JSON block, then publish and declare; a user's later changes are
edits to their own page. Views: Today, Lessons, Knowledge, Courses, an Ask panel and a new-course
form. Rules it embodies: everything from devcoach or Claude goes in as text, lesson markdown only
through DOMPurify (an imported lesson is someone else's text); Claude (`sample`) is asked only on a
click; the chat's tools read, and `propose_course` only opens the form; a course's document is
written by Claude to §4 of `references/course.md` (the template cuts that section out of
`get_skill`'s answer, so the `## 4.` / `## 5.` headings are its API) and stored through
`create_course` → `save_course_document` → `add_course_step`, after which the app asks the
hand-over question; **a course is never rendered in the app** (model-written HTML next to an app's
permissions): it opens in the dashboard with `open_ui`. The menu bar item shows what is there and
reminds of nothing (the pacing philosophy applies to apps too).

`scripts/app-harness.mjs` runs the template outside Claude: a stand-in `window.claude` whose `mcp`
forwards to a real `devcoach mcp` on the screenshot fixture and allows exactly the declared tools;
`--check` drives it in a browser (18 assertions, incl. a course stored end to end), `--shots`
takes the docs' pictures (the screenshots workflow runs it). Its Claude and its desktop are
scripted: **nothing here has run on the real platform** (the `host:` bridge, the consent prompts,
`sample`, an installed window) until a user installs the app; say so wherever it matters.

## Rate-limit logic (`core/coach.ts`)

1. Count lessons in the last 24h → if ≥ `max_per_day`: denied.
2. Last lesson timestamp → if elapsed < `min_gap_minutes`: denied (reason includes remaining time).
3. Otherwise allowed. Graceful: returns `allowed: true` on any error.

Both steps count **own lessons only** (`imported = 0`): a shared lesson never uses the daily budget,
never starts the gap (`getLastLessonTimestamp`), and never resets the pacing (`log_lesson` alone does).

## Lesson sharing (`core/share.ts`, `core/share-fetch.ts`)

One payload (`SharedLessonSchema`: format `devcoach.lesson`, version 1, the lesson minus every local
path, `origin {id, timestamp}`, `shared_by`, `shared_at`, `app_version`), three encodings of it:
the **code** `devcoach:lesson:1:<base64url(raw deflate JSON)>` (`encodeShareCode`/`decodeShareCode`,
fflate level 9 — decodable in a browser with `DecompressionStream("deflate-raw")`, which is what
`website/src/lib/shareCode.ts` does), the **text** (`formatLessonForDisplay` card + a hint line + the
code as the LAST line), the **link** (`SHARE_PAGE_URL#code` — must equal the docs site's
`url + baseUrl + "lesson"`) and the **`.devcoach.md` file** (strict YAML-subset front matter +
markdown body, no YAML dependency). `parseSharedInput` accepts all of them plus a legacy lessons JSON
array, finds the code anywhere in a card/link, and re-joins email-wrapped codes. Privacy rules live
in `buildSharePayload`: `folder` never, `repository` only for github/gitlab/bitbucket, the other
context keys only with `includeContext`. `resolveSharedBy`: explicit → anonymous → `share_name`
setting → git `user.name` → null. Storage: `coach.importSharedLesson` keeps the sender's id, suffixes
`-shared`/`-shared-2`… only on collision with a different lesson, and reports a re-import of the same
share as `duplicated` (`isSameSharedLesson`: imported + same title/topic/sender — no `LIKE`).
Surfaces: CLI `share`/`import` (no arg = clipboard), MCP `share_lesson`/`import_lesson`
(`reply_check`: code verbatim in a fenced block), the skill (`assets/references/sharing.md` holds the
flows: pick lesson → transport → privacy → verbatim reply; import outcomes; "show me the lesson X
shared" = card without `log_lesson`; the ONE unprompted offer, right after `star_lesson`), the plugin
commands `/devcoach:share` + `/devcoach:import` (`plugin/commands/`), the user guide `docs/usage/sharing.md`, dashboard (`/lessons/:id/share`,
`POST /lessons/import`, the share route (also refuses cross-site GETs; it persists `share_name`
only when the popover posts `persist=1`, set by Alpine on the name input's `change`, not per keystroke),
read-only `GET /lessons/import?code=`, **one request guard before every route** (`refusal` in
`web/app.ts`, `app.use`): Host must be `127.0.0.1`/`localhost`/`[::1]` (DNS rebinding — reads too) and
any method but GET/HEAD/OPTIONS with a `Sec-Fetch-Site` other than same-origin/none is 403. Never add a
per-route check for writes: the docs page only ever GETs (`/ping` + its preflight, the import preview link),
and once Chrome grants it local network access ANY script on that origin can POST to 127.0.0.1;
`tests/web.test.ts` loops over `app.routes`,
`/ping` = the app's only CORS route, locked to the docs origin + `Access-Control-Allow-Private-Network`),
and the docs page `website/src/pages/lesson.tsx` — whose dashboard probe (`website/src/lib/dashboardProbe.ts`,
`npm test --prefix website`) must stay browser-aware: WebKit blocks https→http://127.0.0.1 subresources as
mixed content (bug 171934, open), so Safari/iOS get an "unsupported" state and NO fetch; Chrome 142+ gates
loopback behind the `local-network-access` permission (queried before/after the fetch to tell a refusal
from a dead dashboard; `targetAddressSpace: "loopback"` on the request). Hardening (from two ultrareview rounds, keep it):
imported text is stripped of escape sequences and control characters (`importSharedLesson`, `core/text.ts`) and
the CLI strips every printed lesson/course string again (`printable`, `sanitizeLine`) — only `trustedLink` emits OSC 8;
markdown from lessons is always `DOMPurify.sanitize`d before `innerHTML` (dashboard) / rendered
through `marked` + DOMPurify (docs page); `decodeShareCode` caps the input at `MAX_CODE_CHARS` and
inflates with a byte budget (`inflateBounded`; the docs decoder streams the same way); `fetchSharedInput`
refuses non-public hosts after DNS resolution, pins the socket to the resolved address (`nodeTransport`:
Node's http/https client with a `lookup` that answers the validated IP — defeats DNS rebinding; global
fetch has no such hook and an undici Agent from npm is NOT interoperable with the fetch bundled in Node 24,
tried and reverted), follows ≤ 3 redirects by hand and reads the body with a byte cap;
`share_name` is normalised by one helper (`normalizeShareName`, `SHARE_NAME_MAX`). Roadmap, not built:
short links (secret Gist) and ephemeral one-use links.

## Cue engine (`core/coach.ts`)

`evaluateCue(db, sessionId, {planMode})` — the Stop hook's decision, mutating: plan-mode gate
(plan turns never count nor cue) → onboarding gate → cues off (`nudge_every=0`, not counted) → course pause (only with
`nudge_in_course=pause`, not counted) → bump counter (`stop_hook_active` stops never
reach it) → threshold (`isRetryArmed ? min(NUDGE_RETRY_AFTER=3, nudge_every) : nudge_every`) →
rate limit (denied stops keep accumulating) → cue: `markCuePending(session, scope)` (reset + arm
retry). Every silent exit returns a human-readable `reason` (consumed by doctor +
`DEVCOACH_HOOK_DEBUG`). `explainCue` is the read-only dry run (doctor verdict); `primeCue` is the
prompt hook's version of it — the same dry run plus, when it primes, `markSessionAsked`.
Resolution: `log_lesson` → `resetNudge(scope)`; `skip_lesson` → `clearCuePending(scope, reason)`
(a primed turn resolves BEFORE the Stop hook, so no block is needed).
**Who restarts** (the bug behind "devcoach went quiet", 2026-12): the MCP tools are never told
which session calls them, so every cue, lesson and skip used to `DELETE FROM nudge_state` — with
`nudge_scope=session` one long non-technical chat (primed every 10 turns, skipped every time)
kept every working session from reaching its own threshold. The hooks know the session, so they
mark it (`nudge_state.asked`: the prime in `primeCue`, the cue in `markCuePending`) and the answer
restarts the asked rows only (`restartAnsweredCounters`); the retry window is per session
(`isSessionAsked`). `global` keeps the old rules: one sum, one restart, `cue_state.pending` as the
shared retry flag. A lesson nobody was asked for (user-requested, skill-initiated) restarts no
counter under `session` — the rate limit is what keeps it from repeating. Two sessions primed in
the same minutes both restart on the first answer: the error is always towards fewer cues.
Note: current Claude Code shows a generic "Stop hook error occurred" notice on ANY blocking Stop
hook (verified empirically) — hence priming-first design; blocks are the rare fallback.

---

## Development conventions

- **Branching model**: `develop` is the integration branch — every PR (features, Dependabot, the
  screenshots workflow) targets it; `main` only ever receives release commits, fast-forwarded by the
  `bump` job, so it is always the last release. `main` stays the **default branch** on purpose:
  the self-marketplace (`/plugin marketplace add UltimaPhoenix/dev-coach`, `source: "./plugin"` — the
  maintainer / local-testing path; user docs point only at `UltimaPhoenix/claude-plugins-marketplace`,
  which CI pins to each release tag) clones the default branch and `claude plugin marketplace add` has
  no ref option, so whatever is on `main` is what that path installs. Feature branches from `develop`; hotfixes from `main` (release on
  `main`, then merge `main` into `develop` — the next release preflight refuses to run until
  `main` is an ancestor of `develop`). Release pushes carry `[skip ci]`, so `main` never gets a
  CI run: SonarCloud's main branch and the README CI badge point at `develop`.
- **Clean Code**; match surrounding style.
- **Biome** must pass: `npm run lint` (and `npm run format` to fix). **Typecheck**: `npm run typecheck`.
- **Coverage thresholds** (`vitest.config.ts`): 92% lines · 95% functions · 91% statements · 76%
  branches — `npm run test:cov`. Do not merge below threshold.
- One-way dependency: `core/` never imports from `mcp/`, `cli/`, or `web/`.
- `db.ts` = pure query helpers; every DB access wrapped in try/catch with graceful fallback —
  **never crash the server**.
- DB/notebook paths always derived from `os.homedir()/.devcoach`, never hardcoded. Sole exceptions:
  the `DEVCOACH_DIR` env override (`core/db.ts`) for test/e2e sandboxing, and
  `DEVCOACH_CLAUDE_DIR`/`CLAUDE_CONFIG_DIR` (`core/claude-history.ts`) to relocate the
  Claude Code history the onboarding scan reads.
- `assets/` is the tracked source of truth (SKILL.md + web static) — `package.json` `files` ships it.
  `plugin/skills/`, `gemini-extension/skills/` and both `LICENSE` copies are byte-checked mirrors: never
  edit them, run `npm run plugin:sync` (it also pins every manifest version to `package.json`).
  Marketplace entries (public tap + self-marketplace) mirror `plugin.json`'s metadata — change it there.
- Prefer a Node built-in over a dependency; pin deps at latest stable.
- **Time: stored UTC, shown and cut local, through `core/time.ts`.** Stored times are UTC
  instants and stay so (`2026-12-06T14:45:32Z`; courses keep `toISOString()`). The CLI, the MCP
  server and the dashboard server show them, and cut days, on the process's clock (the system
  zone; `TZ` overrides): `localDate` (`2026-12-06`) and `localDateTime`
  (`2026-12-06 00:30 +01:00`: the offset says whose clock), never `.slice(0, 10)` on a timestamp.
  **The principle is the user's date**: whatever is shown as a date, or cut into days, is a local
  calendar day, computed with the calendar (`startOfLocalDay`: a DST day is 23 or 25 hours).
  A period is whole local days, today included (`lastLocalDays`: `today` 1, `week` 7, `month`
  30, `year` 365), so it cuts where the dates the user reads change; the stats'
  `lessons_today` / `lessons_this_week` are those same cuts. Filter bounds become stored-shape
  UTC (`rangeStart`, `rangeEnd` exclusive) before SQL. **What the model reads is local too**:
  `lessonForModel` / `courseForModel` in `mcp/server.ts` turn every time a tool or a resource
  returns into `localIso` (`2026-12-06T00:30:00+01:00`, the same instant), so it never converts.
  A stored value with no zone is UTC (`parseToUtc`). The one duration is the pacing: the rate
  limit counts the last 24 hours and the minutes since the last lesson (a calendar day would
  allow more lessons around midnight), and its count is `lessons_last_24h`, never called
  "today". What leaves the machine stays UTC (a share's `shared_at`, backups). The browser
  formats in its own zone (`relative-time.js`: `localDayNumber` counts calendar days, minutes
  are elapsed). Tests run under `TZ=UTC` (`tests/setup.ts`); `tests/local-time.test.ts` sets
  its own zones.
- **The docs describe the version they ship with** (`docs/`, `website/`). The released site is built
  from `main` at each release and `/next/` from `develop`, from the same sources, so a page never
  names the release a feature arrives in ("from 2.8.0") and never shows an unreleased version number.
  What must differ between the two sites goes in `<OnStable>` / `<OnNext>`
  (`website/src/components/ReleaseChannel`). The roadmap's timeline (`docs/vision.md`) dates a stop
  from `CHANGELOG.md` by its entry, `<Stop entry="Windows, in one line">` (`website/src/lib/changelog.ts`,
  plugin `devcoach-changelog`): it reads "next" while the entry is under `## [Unreleased]` and takes
  the version and date once that heading becomes `## [x.y.z] — YYYY-MM-DD`, which is the only edit a
  release needs. A version in an example is written `<version>`; real captures keep the version they
  were captured with.
- **Reading time and page budgets** (`website/src/lib/readingTime.ts`): the guides and the essays
  show "N min read" under their title. `READING_TIME_PAGES` lists them; the minutes are measured
  from each page's source when the site is built (plugin `devcoach-reading-time`, drawn by
  `website/src/theme/MDXComponents/Heading`): words at 200 a minute, code by the line, 6 seconds a
  figure, without what a `<details>` folds and the tabs not shown first. With the same measure,
  `readingBudget.test.ts` (`npm test --prefix website`) fails when a guide or an essay passes
  13 minutes, an install page 9 or a landing page 4: shorten the page (move what is looked up to a
  reference page, fold, split) before raising a ceiling there. Reference and lookup pages have no
  label and no budget.

---

## Local development & testing

```bash
npm install
npm run dev -- mcp                 # run the MCP server from source (tsx)
npm run dev -- ui                  # web dashboard from source
npm run lint && npm run typecheck && npm run test:cov
npm run build                      # tsup → dist/bin.js + code-split chunks (lean hook path)
npm run test:e2e                   # local-only: real `claude -p` sessions (sandboxed DEVCOACH_DIR)
npx @modelcontextprotocol/inspector node dist/bin.js mcp   # exercise tools/resources/prompt
node dist/bin.js --help            # CLI
node dist/bin.js doctor            # diagnose wiring + pacing (read-only)

# Sandbox mutating commands so they don't touch your real ~/.devcoach:
HOME=$(mktemp -d) node dist/bin.js stats     # or DEVCOACH_DIR=$(mktemp -d) …
```

## MCP config (Claude Code / Desktop)

```json
{ "mcpServers": { "devcoach": { "type": "stdio", "command": "npx", "args": ["-y", "devcoach", "mcp"] } } }
```

## Windows

Three channels, one artifact: `devcoach-<version>-standalone.zip` (`npm run standalone`; the
`.mcpb`'s self-contained bundle + `devcoach.cmd`/`devcoach` launchers that prefer a `node.exe` in a
sibling `node\` directory and fall back to the PATH). `website/static/install.ps1` (served at
`ultimaphoenix.github.io/dev-coach/install.ps1`, `/next/` for the canary) downloads it and a private
Node LTS from nodejs.org, verifies both against their `SHASUMS256.txt`, lays out
`%LOCALAPPDATA%\devcoach\{app,node,bin}` (data stays in `~\.devcoach`), prepends `bin\` to the user
PATH (`HKCU\Environment` + `WM_SETTINGCHANGE`), writes `uninstall.ps1` + an Apps & Features entry,
then runs `devcoach install`. Windows PowerShell 5.1 and 7, x64 + ARM64, no admin, no execution
policy (`irm | iex` runs in memory; `.cmd` launchers, never `.ps1` shims). The Scoop bucket
(`UltimaPhoenix/scoop-bucket`, `bucket/devcoach.json` from `scripts/scoop-manifest.mjs`, pushed by
the `scoop` CI job — the bucket is shared by every UltimaPhoenix project, one manifest per app)
`depends` on Scoop's `nodejs-lts` and shims
`devcoach.cmd` — Scoop never shims a `.js`. winget was studied and deferred: it only takes exe/msi/
msix (a `.cmd`/`.js` portable is rejected), i.e. a Node SEA + code signing.

What Windows changes in the code: Claude Code hooks are written in the **exec form** (`command:
node.exe`, `args: [bin.js, "stop-hook"]`, `hookCommandFor` in `cli/mcp-command.ts`) — shell form
breaks in Git Bash (unquoted backslashes) and in PowerShell (`npx` → `npx.ps1` → execution policy);
`npx` keeps the shell form (a `.cmd` shim cannot be spawned without a shell); `hookText()` in
`install.ts` is the one string every ownership check reads, both forms. `chooseServerCommand`
rewrites Scoop's version directory to the `current` junction (`scoopStablePath`). Every
`detached: true` spawn passes `windowsHide: true` (else a console window pops up). `tests/setup.ts`
sandboxes `USERPROFILE` too (`os.homedir()` reads it on Windows). `classifyPath` knows the channels
`scoop` and `windows-installer`, `nodeManagerOf` the providers `scoop` and `bundled`. CI: the
`windows` job (windows-latest, Node 24) runs the unit suite (advisory until green there) and
`install.ps1 -Archive` end to end — install, exec-form hooks, user PATH, the hook on the private
Node, uninstall. Gemini/Codex hook forms on Windows are untested.

## Release

Releases are cut from the `workflow_dispatch` run of `.github/workflows/ci.yml` **on `develop`**
(patch/minor/major or an exact version): `bump` commits `chore: release v<version> [skip ci]` on
`develop`, tags it and pushes — atomically — the bump to `develop`, the fast-forward of `main` and
the tag (a non-fast-forward `main` rejects all three); dispatched on `main` it is a hotfix release
(bump on `main` only). Every green push to `develop` also publishes a **canary**: the `prerelease`
job computes `<next minor>-next.<run>.g<sha>` in the runner (never committed, never a `v*` tag —
the release preflight derives versions from `v*` tags only), publishes it to npm under the dist-tag
`next` (`npx -y devcoach@next`), and recreates the rolling GitHub prerelease `next` with the
`.mcpb` + plugin/Gemini zips — `build-plugin-zip.mjs` packs TWO plugin zips: the offline-marketplace
layout `devcoach-plugin-<v>.zip` (root `marketplace.json` + `plugin/`) and the plugin-root layout
`devcoach-plugin-archive-<v>.zip` (what an `archive` marketplace source needs; the first one installs
inert) — and the `marketplace-beta` job pins the **archive** zip (archive source + sha256, via
`scripts/update-beta-marketplace.mjs`) in `UltimaPhoenix/claude-plugins-marketplace-beta`
— a **separate** marketplace so the plugin keeps its name (`devcoach@ultimaphoenix-beta`, same
tools/commands/skill as the release; `doctor` warns when both channels are enabled). **CI
credentials**: the pipeline has ONE secret, `CI_DEVCOACH_TOKEN` — the admin's fine-grained PAT
(Contents RW on dev-coach + the four destination repos: homebrew-tap, scoop-bucket,
claude-plugins-marketplace, claude-plugins-marketplace-beta), stored only in the `publishing`
environment. `bump` (pushes past the branch protection) and the four publishing jobs
(`marketplace-beta`, `homebrew`, `scoop`, `marketplace`) all run in that environment, whose
deployment branch policy (develop, main, `v*`) refuses them on any other ref. In the publishing
jobs the token lives in the `env` of the one step that pushes and reaches git as a header via
`scripts/ci/git-token-auth.sh` (never in a URL, never on disk); actions are referenced by major
tag (Dependabot's `github-actions` ecosystem bumps them). `npm` and `mcp-registry` stay tokenless
(OIDC). **The CLA check and `pull_request_target`**: since 2026-12-02 GitHub blocks that
event on public repositories by default (`startup_failure`, no job — the required `CLA Assistant`
status never arrives and every PR is BLOCKED). The repository has an Actions policy that allows
`issue_comment` + `pull_request_target` for `.github/workflows/cla.yml` only; its definition is
`.github/actions-policy-cla.json` and the header of `cla.yml` says how to recreate it. Never drop
its `workflow_path` condition (it would restrict every workflow's events), and never make the CLA
job check out the PR's code. The docs site
deploys both branches from one Pages artifact:
`main` at `/dev-coach/`, `develop` at `/dev-coach/next/` (`DOCS_NEXT=1` build: noindex, no sitemap,
banner). Then `publish` (`npm publish`, OIDC
trusted publishing, tokenless), `release` (GitHub Release with the self-signed `.mcpb`, the Claude
Code plugin zip, the Gemini extension zip, a CycloneDX SBOM and `SHASUMS256.txt`), `homebrew`
(regenerates `Formula/devcoach.rb` in `UltimaPhoenix/homebrew-tap`), `marketplace` (pins the entry
in `UltimaPhoenix/claude-plugins-marketplace`) and `mcp-registry`. A plain `v*` tag push runs the
same publish/release jobs, plus `scoop` (the bucket) after `release`; the standalone zip joins the
release assets and the canary prerelease (with its own `SHASUMS256.txt`). CI checks run on Node 24 and the `.node-version` (26). The `.mcpb` is
built via `npm run mcpb` (`scripts/build-mcpb.mjs` + `mcpb/manifest.json` + `icon.png`);
`npm run mcpb:sign` self-signs it (no code-signing certificate is configured — it installs as an
unverified publisher). The release run also publishes
`server.json` (root) to the official MCP Registry via `mcp-publisher login github-oidc` (job
`mcp-registry`, tokenless — ownership = repo OIDC + `mcpName` in the npm tarball);
`scripts/sync-plugin.mjs` pins `server.json`'s versions in the bump commit and
`tests/mcp-registry.test.ts` fails on drift, like the plugin/gemini-extension pins.

### Before a release: the changelog, the roadmap, the captures

The docs need no version edits at a release (see *The docs describe the version they ship with* under
Development conventions). Three things are still done by hand, in one PR to `develop`, before the
release run is dispatched:

1. **`CHANGELOG.md`**: rename `## [Unreleased]` to `## [x.y.z] — YYYY-MM-DD` (the version the run
   will produce, today's date) and open a new, empty `## [Unreleased]` above it. The release job
   does not do this. It is also what updates the roadmap: every `<Stop entry="…">` in
   `docs/vision.md` whose entry is in that section turns from "next" into a shipped stop with that
   version and date. Do not reword the bold title of an entry a stop points at
   (`npm test --prefix website` fails if a stop's entry is gone). Docs-only changes (the docs site,
   the README, the guides, nothing in the product) go under `### Documentation`: the site's *What's
   new* page (`docs/news.md`) lists every other group's bold titles but neither that group nor
   `### Security`, so the heading is how it tells them apart. It does not list patch releases
   either (`isPatchRelease`: x.y.1 and up are fixes); a line at its foot sends the reader to the
   changelog for all of it.
2. **The roadmap (`docs/vision.md`)**: read it once. Keep the timeline to about six stops: when one
   ships and the row gets crowded, drop the oldest. For the release after this one, add a stop
   that names its headline changelog entry as soon as that entry exists under `## [Unreleased]`;
   until then the timeline has no "next" stop. Take out of *Exploring* any idea that has shipped. An
   idea never gets a version.
3. **Captures**, when what they show has changed: `npm run docs:cli-output` (the real CLI output the
   guides print) and the *Update documentation screenshots* workflow, dispatched on `develop`
   (screenshots and clips).
   `docs:cli-output` also takes the install pages' captures, one throwaway home per install
   method (`SCENES` in `scripts/docs-cli-output.mjs`: npm global, npx, Homebrew laid out as the
   formula does, Gemini CLI, Codex CLI, the Claude Code plugin installed by `claude` itself, the
   Gemini extension). The plugin's and the extension's launchers install the devcoach they pin
   from npm, so those two show the last released build: exact right after a release, one behind
   while the next is prepared. Still pasted in their pages, with the version they were captured
   with: the launchers' failure messages (they need Node 22, no npm or no network), Codex's
   trust screen, and the Claude Desktop page's `doctor` against a real Desktop log (it looks
   for devcoach on that log's PATH, in the capturing machine's real folders).

The release run then deploys both sites itself (`gh workflow run docs.yml --ref main` at the end of
`bump`), so the released docs and `/next/` are rebuilt from the bump commit.
