# devcoach — CLAUDE.md

## What is this project

`devcoach` is a local MCP server (TypeScript/Node) that acts as a progressive technical coach.
It integrates with Claude Code, Claude Desktop, Gemini CLI (beta), Codex CLI (beta), and other
MCP-compatible agents via stdio transport.
Every time the agent completes a technical task, devcoach decides whether to deliver a lesson based on
the user's knowledge map, the rate limit, and what has already been taught. It also ships a CLI and a
local web dashboard. Everything is local — one SQLite file at `~/.devcoach/coaching.db`.
An agent with a shell can also be set up with **no MCP server** (`devcoach install --transport cli`):
the same hooks and skill, and the operations as shell commands, `devcoach api <operation>` — see
*The full-CLI setup* below.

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
│   ├── SKILL.md            # coaching instructions (slim body; served as the MCP prompt). Names operations, never a transport
│   ├── references/         # skill progressive disclosure: onboarding.md, calibration.md, review.md, queries.md, after-lesson.md,
│   │                       #   sharing.md, course.md, app.md, card-display.md (what a lesson does not need: read when it is asked for)
│   ├── commands/           # the plugin's slash commands, ONE source each: operations named, never a transport
│   │                       #   (`operations:` in the front matter, the `<!-- devcoach:transport -->` slot, only/end marks)
│   ├── transports/         # ONE short file per transport: how an operation is called there and how its answer comes back
│   │                       #   (mcp.md, cli.md). Its text is written into SKILL.md's slot wherever a copy of the skill is made
│   └── static/             # vendored web bundle (tailwind.js, alpinejs, htmx, flatpickr, …)
├── src/
│   ├── bin.ts              # #!/usr/bin/env node → runCli(); Node < 24 → one sentence and exit (hooks: silent exit 0)
│   ├── version.ts  skill.ts  # skill.ts: reads assets/ and writes the skill for a transport (composeSkill, readSkill, readSkillFiles)
│   ├── core/               # pure logic, no I/O coupling to mcp/cli/web
│   │   ├── models.ts       # Zod: Lesson, KnowledgeEntry/Group, Profile, Settings, RateLimitResult; lesson_format/language checks
│   │   ├── db.ts           # node:sqlite schema + migrations + query helpers + DEFAULT_PROFILE
│   │   ├── coach.ts        # rate limit, cue engine (evaluateCue/explainCue), profile, stats
│   │   ├── notebook.ts     # when the coaching notebook is due for its update (isNotebookUpdateDue)
│   │   ├── git.ts  detect.ts  prompts.ts   # prompts.ts: the lesson card (formatLessonForDisplay) + stripCardChrome
│   │   ├── share.ts  share-fetch.ts   # lesson sharing: payload, code/link/.devcoach.md codecs, parseSharedInput; URL fetch
│   │   ├── claude-history.ts   # cross-project stack scan of ~/.claude (projects map, manifests, activity, memories)
│   │   ├── courses.ts      # courses: directory + document validation over the db.ts rows (see Courses below)
│   │   ├── runtime.ts      # where devcoach runs from: classifyPath (channel × Node manager × OS), describeRuntime, the stderr startup line,
│   │   │                   #   doctorHint (channel → the diagnostic the dashboard's first-run / empty states show)
│   │   ├── text.ts         # stripControlChars(+Inline/Deep): escape sequences + control chars out of someone else's text
│   │   ├── time.ts         # the local clock: localDate/localDateTime/localIso, startOfLocalDay, lastLocalDays, rangeStart/rangeEnd, localClock
│   ├── api/                # what devcoach does for an agent, whichever transport carries the call (see "Operations" below)
│   │   ├── operation.ts    # the contract: Operation, OperationResult (ok / fail), runOperation, envelope
│   │   ├── operations/     # the registry: index.ts = OPERATIONS (35, in listing order) + findOperation; one file per domain
│   │   │                   #   (lessons, knowledge, settings, dashboard, onboarding, reads, sharing, courses, backup, skill, diagnostics) + shapes.ts (shared output schemas)
│   │   ├── state.ts        # the payload builders: briefingPayload / onboardingPayload / profilePayload, onboardingNextStep,
│   │   │                   #   languagePayload, lessonFormatPayload — read by the get_* operations and by the MCP resources
│   │   ├── diagnostics.ts  # the port get_diagnostics asks through: provideDiagnostics / collectDiagnostics (the doctor stays in cli/)
│   │   ├── for-model.ts    # lessonForModel / courseForModel / stepForModel / projectsForModel: times on the user's clock
│   │   ├── hooks.ts        # what each agent hook decides: the payload in, the JSON object for the agent out (or null).
│   │                       #   No stdin, no stdout, no exit; imports node built-ins + core + transport.ts only (it loads on every stop)
│   │   └── transport.ts    # the transport as a value ("mcp" | "cli", DEVCOACH_TRANSPORT) and the words that depend on it
│   │                       #   outside the skill: the hook cues, log_lesson's reply_check, five descriptions. No import at all
│   ├── mcp/hook-tools.ts   # hook_stop / hook_prompt: api/hooks.ts's decisions as tools for a client's mcp_tool hook entries
│   ├── mcp/server.ts       # McpServer: one tool per operation (`toolResult` = an OperationResult as a tools/call result)
│   │                       #   + 11 resources + devcoach_instructions prompt + the stderr startup line
│   ├── cli/commands.ts     # Commander dispatcher (36 subcommands: 28 visible + 8 hidden hooks) + term.ts (colours, tables, displayWidth, sanitizeForTerminal, trustedLink, rule) + open.ts (browser)
│   │                       #   install.ts (install/uninstall/doctor, both setups; doctorLines = the doctor's lines kept, not printed) + diagnostics.ts
│   │                       #   (toDiagnostics, wireDiagnostics: the doctor as get_diagnostics' report) + mcp-command.ts (resolveCommand, chooseServerCommand, checkServerCommand)
│   │                       #   api.ts: `devcoach api`, the registry as a shell command (bin.ts loads it alone, without the human CLI)
│   │                       #   transport.ts: the flags a hook entry names its setup with (`--transport cli`, `--command <name>`)
│   │                       #   cli-setup.ts: the full-CLI setup's decisions (the shell-command check, the permission rule)
│   │                       #   prompt.ts: every question goes through `ask`. Left with Ctrl+C or Ctrl+D, or when the input ends, it rejects;
│   │                       #   the command rethrows it as `Cancelled` with what the stop left behind (`orCancelled`) and `runCli` prints that
│   │                       #   note and exits 130, never a stack. `bin.ts` exits 0 on EPIPE (`| head`), for hooks and the MCP server too
│   │                       #   + skill-copy.ts (the skill copies: state by content, atomic write, removal)
│   │                       #   + hooks.ts: the hooks as processes — read the payload on stdin, print what api/hooks.ts decides, exit 0
│   └── web/app.ts          # Hono app (34 routes incl. POST /shutdown) + views.ts (hono/html pages); assets/static/share.js
│                           #   startUi returns the server; SIGINT/SIGTERM/SIGHUP → gracefulShutdown (close, 2 s drain, exit);
│                           #   the open_ui child is detached, so stop_ui / `ui --stop` POST /shutdown (same-origin guarded)
├── tests/                  # Vitest (core, db-extra, coach/git/claude-history, share, mcp, mcpb, web,
│                           #   cli, setup-wizard, hooks, hooks-spawn, plugin, gemini-extension, mcp-registry, …)
│                           #   mcp-wire.test.ts + golden/: the recorded MCP wire (tools/list + 172 tools/call results);
│                           #   operations.test.ts: the registry with no transport (results, envelopes, the import rules)
│                           #   hooks-wire.test.ts + golden/hooks-*: the recorded stdout and trace of the 8 hooks in every state
│                           #   skill.test.ts: the skill body names no transport, the transport slot, the two bundled skills
│                           #   transport.test.ts + golden/cli-wording.json; golden/hooks-output.cli.json: the "cli" words
│                           #   api-command.test.ts: `devcoach api` (envelope, exit codes, catalogue, real shells);
│                           #   cli-setup.test.ts: install/uninstall/doctor for the setup with no MCP server
├── website/src/pages/lesson.tsx  # the share link's landing page (+ src/lib/shareCode.ts: browser decoder)
├── scripts/e2e-claude.mjs  # local-only e2e (SPENDS TOKENS): real `claude -p` sessions over a grid of installation methods
│                           #   (plugin-tree, plugin-market, mcp-entry, homebrew) × session kinds (fresh-cue, fresh-explicit,
│                           #   lesson, skip, plan-mode, restored, course). `npm run test:e2e` = smoke (4 calls);
│                           #   `-- --all` = 28 scenarios; `-- --list`, `-- --only a:b`; one sandbox per scenario
├── scripts/battery/        # the hand-run test battery (`npm run battery`) and the install lab (`npm run lab`): README.md there,
│                           #   and "Trying a build on this computer" below. No token unless `sessions`; state in ~/devcoach-lab
├── scripts/app-harness.mjs # the app template outside Claude: a stand-in runtime over a real `devcoach mcp` (--check, --shots)
├── scripts/build-standalone.mjs # devcoach-<v>-standalone.zip: the same self-contained bundle + scripts/standalone/
│                       #   {devcoach.cmd, devcoach} launchers — what install.ps1 and the Scoop bucket download
├── scripts/scoop-manifest.mjs # bucket/devcoach.json for UltimaPhoenix/scoop-bucket (CI job `scoop`, twin of `homebrew`)
├── website/static/install.ps1 # the Windows one-liner (irm … | iex): private Node + standalone zip + PATH + devcoach install
├── scripts/sync-plugin.mjs # pins plugin/, gemini-extension/, server.json + self-marketplace to package.json; writes the skill
│                           #   (readSkillFiles("mcp"), imported from src/skill.ts as it is) and copies the LICENSE
├── scripts/build-plugin.mjs # the plugin as users get it: the self-contained bundle + a flavour's wiring → dist-plugin/<dir>/
│                           #   (`npm run plugin:build`; `--flavour mcp|codex|cli`, repeatable). scripts/lib/plugin-flavours.mjs is the table
├── scripts/build-plugin-zip.mjs # two zips per flavour: the offline marketplace and the plugin-root archive both marketplaces pin
│                           #   (a file that is executable on disk is marked so in the zip: the cli flavour's command)
├── scripts/test-plugin-mods.mjs # local only: builds a flavour and runs tests/mods/<flavour>-*.modtest.tsx against its hooks
│                           #   module with Claude Code's own kit (`claude plugin test`; no model call). vitest skips those files
├── scripts/build-gemini-extension.mjs # the Gemini extension around the same bundle → dist-gemini/devcoach/ + its zip
├── scripts/marketplace-entry.mjs # the devcoach marketplace entry, derived from plugin.json (+ category/tags); used by update-marketplace.mjs
├── scripts/screenshots.mjs # Playwright capture of docs/screenshots from scripts/screenshots/fixture.zip (5 lessons + 1 shared
│                           #   by "Ada" + 2 demo courses with SVG charts; the zip keeps the highlighter placeholder — filled on
│                           #   restore). Course pages: viewport sized to the page (OOPIF + fullPage clips). The docs site's
│                           #   share page is captured from website/build (the workflow builds it; /ping stubbed via page.route)
├── scripts/logo/           # the logo (a cap on a terminal): shapes.mjs = one drawing per place and size, `npm run logo` writes every
│                           #   file that shows it (src/web/logo.ts, the app's page, the site's logo*.svg, favicon.svg, mcpb/icon.svg, brand/;
│                           #   tests/logo.test.ts). Beside the name: no tile, the name's two colours. Text surfaces keep the 🎓
├── brand/                  # the logo's files for use outside the code, with a README: which one where, colours, rules
├── mcpb/                   # Claude Desktop Extension: manifest.json (v0.4, server.type node) + icon.png/svg
├── scripts/build-mcpb.mjs  # stages scripts/lib/self-contained.mjs (tsup.mcpb.config.ts, deps inlined; guards: no bare imports,
│                           #   CLI + MCP initialize from outside the repo) → validate → pack via @anthropic-ai/mcpb → read the
│                           #   file back with scripts/lib/strict-zip.mjs (yauzl, the strict reader Claude Desktop uses). NOT signed
├── plugin/                 # The Claude Code plugin's TRACKED files, which are its `mcp` flavour: .mcp.json (starts the bundle),
│                           #   hooks/hooks.json (mcp_tool hooks + the hooks module), /devcoach:setup, :doctor, :ui, :share, :import,
│                           #   :course commands, the skill mirror (skills/ synced, never hand-edited). NOT a whole plugin: the
│                           #   bundle (dist/bin.js + assets/) is a build product — `npm run plugin:build` → dist-plugin/devcoach/
├── plugin-flavours/        # what a flavour lays over plugin/: codex/ (command hooks, ${PLUGIN_ROOT}); cli/ (command hooks in exec
│                           #   form, `--transport cli --command devcoach-cli`; bin/devcoach-cli (+ .cmd), the flavour's own command;
│                           #   skills/devcoach/hooks/register-cli.tsx, its own hooks module: the paint, no watchdog)
├── scripts/lib/plugin-commands.mjs # composeCommand: a command source written for a flavour (allowed-tools, its lines, its name)
├── gemini-extension/       # Gemini CLI extension's tracked files (manifest starts the bundle; AfterAgent/BeforeAgent command
│                           #   hooks on the bundle; skill mirror) — synced; built by scripts/build-gemini-extension.mjs
├── server.json             # MCP Registry manifest (io.github.UltimaPhoenix/devcoach) — version pinned by sync
└── docs/  website/  .github/workflows/{ci,docs,update-screenshots,cla}.yml
```

---

## Operations (`src/api/`): one registry, every transport an adapter

What the coaching skill asks devcoach for is an **operation**: a name, a title, a description, a
Zod `input` (`.describe()` on every field), an optional `output` schema, four annotations
(`readOnly`, `destructive`, `idempotent`, `openWorld`) and `run(args)`. The 35 of them live in
`src/api/operations/` and `OPERATIONS` (`index.ts`) is the whole table, in the order clients list
them. Nothing under `src/api/` knows a transport: no MCP SDK type, no stdout, no `process.exit`
(`tests/operations.test.ts` scans the imports: `api/` never reaches `mcp/`, `cli/`, the MCP SDK or
Commander; `core/` never reaches `api/`, `mcp/`, `cli/`, `web/`).

`run` answers ONE neutral value, `OperationResult` (`src/api/operation.ts`):
- `{ ok: true, result, text? }` — `result` is the answer: an object (most), a list (`get_lessons`),
  or a bare value (`true`, a confidence, a sentence such as `skip_lesson`'s). `text` is only for a
  transport that carries text beside the result: the blocks to show instead of the result's JSON
  (`log_lesson`: "Lesson saved. …" + the lesson; `stop_ui`: the sentence).
- `{ ok: false, error, cause?, unflagged? }` — `error` is the message with the way out;
  `cause` is what was thrown, to be recognised and never printed (`instanceof SchemaTooNewError`
  = the database is read-only for this build); `unflagged` marks the one refusal the MCP wire has
  always sent as plain text (an out-of-range port for `open_ui` / `stop_ui`).
An operation returns the failures it foresees and may throw the rest (`update_settings` lets a
refused write throw). `runOperation(operation, input)` is the transport-neutral runner: it
validates `input`, runs, and turns a throw into a failure — it never throws. `envelope(result)`
is the JSON form (`{ ok, result }` / `{ ok, error }`), for a transport that prints one object.

**The MCP server is an adapter** (`src/mcp/server.ts`): it walks `OPERATIONS` and registers one
tool each — `inputSchema` = `input` (the SDK validates before `run`, and answers a throw with the
bare message), `outputSchema` = `output`, annotations as hints (`readOnlyHint` only when true).
`toolResult` is the whole mapping: a failure → `isError` + the message (plain text when
`unflagged`); a success → the `text` blocks, else the result itself (a sentence as it is, anything
else as JSON), and `structuredContent` = the result whenever it is an object. **What it puts on
the wire is recorded**: `tests/mcp-wire.test.ts` taps the server's transport and compares
`tools/list` and 172 `tools/call` results (every tool; not found, refused input, a newer
database, a database that throws) with `tests/golden/*.json`, taken before the tools moved into
the registry. A change there is a change of what every MCP client reads: make it on purpose, and
update the record with `npx vitest run tests/mcp-wire.test.ts -u`.

**A new operation** = a `defineOperation({...})` in the right domain file and its place in
`OPERATIONS`; every transport gets it. **A new transport** = an adapter over `OPERATIONS` +
`runOperation`, beside `mcp/` — never a second implementation of an operation.

## The full-CLI setup (`--transport cli`): hooks, the skill, and `devcoach api`

The second way to wire an agent, for the ones that have a shell: **no MCP server is registered or
running**. The hooks pace the lessons (they always were commands), the skill is written with
`assets/transports/cli.md`, and the model runs each operation in its shell tool. Claude Code,
Gemini CLI and Codex CLI; never Claude Desktop's chat or an MCP-only client (no shell, no hooks).

**`devcoach api <operation> [<json-arguments> | -]`** (`src/cli/api.ts`) is the whole transport,
an adapter over `OPERATIONS` + `runOperation` like the MCP server: stdout carries exactly ONE
JSON envelope (`envelope()`), exit 0 done / 1 the operation failed / 2 usage (no such operation,
arguments that are not JSON, nothing on stdin after `-`: the envelope is printed for these too) /
3 read-only database (`cause instanceof SchemaTooNewError`). No argument is `{}`; `-` reads the
JSON from stdin. `devcoach api` lists names and titles, `devcoach api --json [<operation>]`
prints the catalogue (or one entry: name, title, description, readOnly, destructive, the input's
JSON Schema) inside an envelope, `--help` the contract. It pins the transport (`pinTransport("cli")`),
names itself with `devcoachCommand()`, and wires the doctor's report like every transport
(`wireDiagnostics()`: `get_diagnostics` loads `cli/install.ts` only when it is asked). `bin.ts` hands `api` straight to this file — one
process per operation, so no Commander, installer or dashboard loads (about 50 ms over a bare
`node`); the Commander entry exists so that `--help` lists it. `runApi` exits after stdout is
written: nothing an operation started keeps a one-call process alive.

**How the model passes arguments is decided by Claude Code's shell guard, not by the shell**
(real sessions, 2.1.340). A quoted heredoc is the obvious way and the shell leaves its body
untouched (`tests/api-command.test.ts` proves it in sh, bash and zsh), but Claude Code refuses
the command before it runs — *"Contains brace with quote character (expansion obfuscation)"* —
whenever a heredoc body holds a brace beside a quote, quoted delimiter or not, and an allow rule
does not lift that. JSON always does. What passes: ONE single-quoted argument (multi-line too), a
here-string, `- < file`. So `cli.md` prescribes the single-quoted argument and says "no heredoc".
Do not bring the heredoc back without a session that shows the guard changed.
**The apostrophe is the one weak point of single quotes, and a model forgets it.** Told only
"write every apostrophe as `'\''`", Haiku sent a lesson with three bare ones ("the query's
shape"): the quotes ended early, Claude Code refused the command with a message about
something else (*"backtick substitution scan could not be trusted"*), and the model got it
through by rewording the lesson without apostrophes or inline code. Hence the three things
`cli.md` says now: prose takes the typographic apostrophe (`it’s`), which no shell reads; one
that code needs is written `'\''`; and a command refused before `devcoach` answers had a bare
apostrophe — fix that character, never reword the lesson. With that text the same task was
saved at the first call twice, four code apostrophes escaped in one, a fenced block with both
kinds of quotes in the other. (`\u0027` is no way out: a model writing it loses it to the JSON
of its own tool call, seen.) The cue's no-skill fallback (`api/transport.ts`) says the short
form: one single-quoted argument, `'\''` for an apostrophe, no heredoc.

**A hook entry names its setup with flags** (`src/cli/transport.ts`): `devcoach stop-hook
--transport cli`, and for a wrapper with its own command `--command <name>`. `bin.ts` adopts them
(`adoptTransport`) as `DEVCOACH_TRANSPORT` / `DEVCOACH_COMMAND` of the hook process before the
hooks load; the flags win over inherited variables. Flags, because a hook entry has no `env`
field in any client and Claude Code on Windows runs hooks in exec form (no shell to read a
`VAR=value` prefix, which PowerShell would not read either). The MCP setup carries no flag, so
every entry written before is already an `mcp` one. **The hook entries are the one record of an
agent's setup** (`wiredTransport` in `install.ts`): nothing else is stored.

**`install` / `uninstall` / `doctor`** (`install.ts`, decisions in `cli-setup.ts`):
- `devcoach install --transport cli|mcp`; without the flag each agent keeps the setup its hooks
  name (so "re-run `devcoach install` after an upgrade" never switches one), else
  `DEVCOACH_TRANSPORT`, else `mcp`. A bare install includes Claude Desktop only beside an MCP
  Claude Code; `--claude-desktop --transport cli` is refused with the reason.
- The CLI setup first checks the command the agent's shell will run (`checkShellCommand`:
  `devcoach` on the PATH, not in npx's cache, and answering `api --help` — an older devcoach
  earlier on the PATH has no `api`) and changes NOTHING when that fails. Then: the MCP
  registration an earlier install left is removed (the client's CLI, else the JSON file; Codex's
  TOML is never edited), the hooks are written with the flag, the skill copy is written for
  `cli` (a copy that is byte for byte the other setup's skill is rewritten without a question),
  and for Claude Code the permission rule is offered. `--transport mcp` is the way back and
  removes the rule. Never both setups for one agent.
- **The permission rule** is `Bash(devcoach api *)` (`API_PERMISSION_RULE`), the narrowest that
  works: not `Bash(devcoach *)`, which would cover `devcoach uninstall --data --yes`. Install
  never adds it unasked: it says what it allows and asks `Add it? [y/N]` on a terminal — **No
  is the default: a grant of permissions is not something Enter gives**, only a typed `y` —
  adds nothing without a terminal, and `--allow-api` / `--no-allow-api` decide for a script.
  `uninstall` removes exactly that rule. The skill's front matter carries the same rule as `allowed-tools`, which pre-approves the
  calls for the turn that loads the skill (verified: a cued lesson with no rule in settings);
  the settings rule is for the calls made outside one (the onboarding cue, a prime declined
  without loading the skill, feedback on the next turn). What that costs without the rule,
  under `-p`: a primed non-technical turn ran `skip_lesson` at once, was refused ("This command
  requires approval"), and the model told the user so; the cue stayed pending. In a terminal
  the same call is a permission prompt.
- **Gemini CLI and Codex CLI read ONE skill copy** (`~/.agents/skills/devcoach`), written for one
  setup: `install` refuses to give one of them a setup the other is not wired for
  (`sharedSkillConflict`) unless both are named in the run; doctor says when they disagree.
- `doctor` reads the setup from the hooks: "CLI setup", the shell command's findings, the rule
  (or how to add it), no complaint about a missing server, a ✗ "both setups are wired" for a
  server registered beside it (Claude Code user scope and each project's local scope in
  `~/.claude.json`, Gemini's `settings.json`, Codex's TOML table), and each skill copy against
  the skill of its agent's setup ("written for the MCP setup…" when it is the other one's).

**The plugin's `cli` flavour** (`node scripts/build-plugin.mjs --flavour cli` →
`dist-plugin/devcoach-cli/`, see *Flavours*): the same bundle, no `.mcp.json`, and four things of
its own.
- **Its command is `devcoach-cli`, not `devcoach`.** Claude Code puts an enabled plugin's `bin/`
  on the shell tool's PATH **last** (verified, 2.1.340: entry 21 of 21), so a `devcoach`
  installed any other way answers first, in whatever version it is — a real session ran
  Homebrew's 2.12.2, which has no `api`. `bin/devcoach-cli` runs the plugin's bundle and sets
  `DEVCOACH_COMMAND`; the hooks say `--transport cli --command devcoach-cli`; the skill is
  `readSkillFiles("cli", "devcoach-cli")`. The skill, the cues, the slash commands and the
  command's own messages name one command. The zips mark the file executable (fflate writes no
  Unix mode unless told), or `unzip` would hand back a command the shell refuses to run.
- **Its hooks are commands on the bundle, in exec form** (`plugin-flavours/cli/hooks/hooks.json`):
  the one form that runs the same on every system, the flags being how a hook with no shell
  around it names its setup and its command.
- **Its slash commands are the same sources written for it** (`FLAVOURS.cli.commands`): an
  operation is `devcoach-cli api <operation>` with ONE single-quoted JSON argument, and a command
  pre-approves `Bash(devcoach-cli api *)` and nothing else (no `node`). With the MCP writing of
  `/share` and `/setup` a model searched for MCP tools and gave up; with this one both ran, and
  `/devcoach-cli:doctor` typed as a `-p` prompt runs too.
- **Its hooks module is its own** (`register-cli.tsx`, see *The paint*): the card's paint, the
  format read from the command's answers, no watchdog.
`claude plugin validate --strict` cannot pass for it: the validator warns about any plugin
with a `bin/` folder (*"claude.ai refuses a plugin with files in its bin/ folder, though Claude
Code loads it"*), and this flavour's command is that file; CI validates it without `--strict`.
**install and doctor know it** (`enabledDevcoachPlugins`: `devcoach@…` and `devcoach-cli@…`):
beside either plugin install writes no hooks and no skill copy; the doctor reads the flavour's
wiring from the folder Claude Code installed (the bundle, `bin/devcoach-cli`), calls a server
registered beside it "both setups are wired" (it brings none of its own, so it is not "TWICE"),
checks the rule under its own command's name (`Bash(devcoach-cli api *)`, which nothing adds
for the user: the skill pre-approves its own turn, and Claude Code's "don't ask again" writes
it), and names both flavours enabled at once: two sets of hooks count every turn twice, and
the agent is told two ways to reach devcoach.

## Exposed MCP tools (35)

`log_lesson`, `skip_lesson`, `update_knowledge`, `get_lessons`, `star_lesson`, `delete_lesson`,
`submit_feedback`, `add_topic`, `remove_topic`, `add_group`, `remove_group`, `update_settings`,
`open_ui`, `complete_onboarding`, `preview_deep_scan`, `get_briefing`, `get_onboarding`, `get_profile`,
`share_lesson`, `import_lesson`, `stop_ui`, `create_course`, `add_course_step`,
`update_course_progress`, `get_courses`, `get_settings`, `get_stats`, `get_diagnostics`, `get_skill`,
`export_backup`, `restore_backup`, `create_app`, `save_course_document`, `share_course`,
`import_course` — the operations of the registry, one tool each.

**What waits on somebody else** is an issue of this repository labelled `upstream`: it links the
report made there and lists what changes here once it is solved; the code beside a workaround names
both numbers.
**`create_app` prepares the user's own app**: the shipped page (`assets/app/index.html`), configured,
written to `~/.devcoach/app/index.html`, with what to declare. The model publishes that file and
writes nothing: a chat with the server alone has no skill, and once invented a page of its own
(2026-12-16). Its answer carries **`desktop_app`**: what the Claude desktop app on this machine has
(`core/claude-desktop.ts` `devcoachInDesktop`: the extension, the config entry with the version of
the package it starts, both, nothing, or no desktop app) and, from `core/app-needs.ts`
`appReadiness`, whether the app would work and what to tell the user. The app reads `host:devcoach`,
a local server of the Claude desktop app: a plugin's server in Claude Code is not one, so the
plugin alone leaves the app at "devcoach is not connected" (seen 2026-12-18). **The app uses the
devcoach the user ALREADY has, the way they installed it** (the user's rule, 2026-12-21): never the
step of another kind of install, never a list of alternatives. `connect` is the one command, run by
the agent on the user's yes; `tell_the_user` says it in words. A `devcoach` command on the PATH
(`devcoachCommand`, npx's cache passed over) → `devcoach install --claude-desktop`, updated first
when older than the app; the plugin with no command → the plugin's own bundle runs that same
install; an npx setup → npx; the extension → itself. The page gets the same step in its
configuration (`connectStep`: a fixed form, never a path, because the page is uploaded).
**The plugin's copy in Claude Desktop** (`core/plugin-server.ts`): the desktop app lists its
extensions and the servers of `claude_desktop_config.json`, nothing of Claude Code's (read in its
code, 19.39161), so its config gets an entry `node ~/.devcoach/claude-desktop/plugin-server.mjs mcp`.
That file reads the plugin's current folder from Claude Code's `installed_plugins.json` and imports
the bundle in it. Not the folder itself: it changes at every update and the old one is deleted, and
an entry with the plugin's exact command would make the plugin's own server a duplicate in the
desktop app's Code sessions (Claude Code matches plugins by command). **It must never install or
download anything** (the pre-3.0 launcher did, and most "failed to connect" reports came from it),
and it says on stderr why it cannot start. **It is a workaround**, waiting on
anthropics/claude-ai-mcp#1454 (offer a plugin's servers to artifact pages): dev-coach#268 has the
map of the places, each marked `dev-coach#268`, and what to undo, first of all the entries already
written on users' computers. A new place that knows of it gets the same mark. Codex's and Gemini's copies have no such file: neither
can publish an app. **Which app**
(`references/app.md`): the ready one with no question; ONE question when the user asked for
something it is not — start from the ready app (published, then changed) or from scratch
(`custom: true`: the file is the reference, `reply_check` carries the contract's rules). The
default stays guarded on purpose. **The six before it are what only the CLI could do before** (so no setup needs the other):
`get_settings` and `get_stats` are reads; `get_lessons` takes `lesson_id` for one lesson;
`get_skill` hands the skill's files (`readSkillFiles`) to an agent with no skill folder — a file
by its name in the folder, never a path; `export_backup` writes the zip at an absolute `.zip`
path in a folder that exists and **never overwrites**; `restore_backup` is annotated
`destructive` because the backup's settings, confidences and notebook replace the current ones
(nothing is deleted; deleting data stays out of the model's reach). **`get_diagnostics` is the
doctor's own report, not a second doctor**: `src/api/diagnostics.ts` is a port
(`provideDiagnostics` / `collectDiagnostics`), `src/cli/diagnostics.ts` the adapter —
`wireDiagnostics()` (called by `createServer`; any other transport calls it once) loads
`cli/install.ts` only when a report is asked for, `doctorLines()` runs `cmdDoctor` with its
lines kept instead of printed, and `toDiagnostics` reads them back by the three forms the doctor
writes (a title at the margin, a finding behind ✓ → ✗, detail under either) into
`{ text, sections, problems, warnings }`. Where no transport wired it, the operation fails with
a sentence.

**Two tools are not operations**: `hook_stop` and `hook_prompt` (`src/mcp/hook-tools.ts`), listed
only when the server starts with `DEVCOACH_HOOK_TOOLS=1` (the plugin's `.mcp.json` sets it). A
client's `mcp_tool` hook entry calls them; the model never does (their descriptions say so). Each
answers ONE text block: `JSON.stringify` of what `api/hooks.ts` decides (`hookNamed("stop-hook")`
/ `"prompt-hook"`, the arguments read by `readHookArguments`), `{}` for nothing — never
`isError`, never a throw. The file decides nothing and delivers nothing of its own: the form of
a cue (`CUE_DELIVERY`) and the reading of an entry's string arguments are the base's.
`tests/hook-tools.test.ts` holds the tool's text to what the `stop-hook` / `prompt-hook`
processes print for the same payload and state.

**Feedback** (`submit_feedback`) has three answers: `know` = already knew it (the only one that moves
confidence: +1 entering, −1 leaving), `understood` = new and clear (no change), `dont_know` = couldn't
follow this session (no change; the lesson is a course seed). `coach.recordFeedback` is the single
writer (one transaction, idempotent) for MCP, CLI and the dashboard. Schema v4 rewrote pre-existing
`dont_know` rows to `understood` once (gated on the stored `user_version`).

Every tool registers a `title` + read-only/destructive annotations, a tight Zod `inputSchema` with
`.describe()` on each param, `outputSchema`/`structuredContent` for model-shaped returns
(`Lesson`/`Profile`/`Settings`), and returns `{ isError: true, … }` with a recovery hint on failure
— all of it taken from the operation.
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
**A code block names its language** on its opening fence — the language the text is written in
(a Compose file is `yaml`), bare only for what is not code. The dashboard and the app colour a
block by that name and never guess (a guess colours prose), and the name is all devcoach can
give a terminal or a chat that draws the card: a YAML block once came out plain. The server
cannot check this either, so it is wording: SKILL.md (*A lesson*, step 3), `formats/quote.md` and
`bands.md`, `references/card-display.md` and the `body` `.describe()`, the one text the cue's
no-skill path reads; `references/course.md` says the same for `class="language-…"` and lists
what the highlighter knows. `tests/skill.test.ts` holds the wording and checks every language
those texts name against the vendored highlight.js (a language added to the library must be
added to the course list); the battery's lesson scenarios read the fences of the saved lesson
and of the card (`base/mcp-yaml` is the YAML case).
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
plain-text content blocks. **Nor does it send the lesson back**: the answer is `id`, `topic_id`
and `timestamp` as saved, `lesson_format` and `reply_check` (about 950 characters, where the
whole lesson made it 2,400 to 3,000). The model wrote the lesson in the call's arguments a
moment before, read the echo at once, and every later call of the session read it again. The
whole lesson is in the answer only with `card_shown`, where the card's page draws it from there.
**The reply check says to copy** ("copy it from what you sent, sentence by sentence, changing
nothing"): the echo was also what the model copied the card from. Without it, and without
those words, the battery's sessions showed the card written again from memory (67 cards of 91
word for word with the saved lesson, 7 rewritten, against 78 of 84 and 2 with the echo); with
the words and no echo, 44 of 47 and none rewritten. Sending back the body alone did less (41
of 48, 4 rewritten) and costs more. Do not shorten that sentence without measuring the same
thing: `npm run battery -- sessions` prints "reworded, read it" for each card that differs.
`tests/operations.test.ts` holds a ceiling on the answer's size (`LOG_LESSON_ANSWER_CEILING`): a
field added to it is paid at every lesson, so it must be something the reply needs or a caller
cannot know from what it sent (`topic_id` is there for a host built on devcoach, which needs
the stored spelling). `npm run battery -- cost` measures what an answer of another size costs.
`skip_lesson` is the explicit no-op: it records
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

## MCP resources (12)

**The skill reads state through the `get_briefing` / `get_onboarding` / `get_profile` tools**, built
from the same payload builders as the resources (`profilePayload`/`briefingPayload`/`onboardingPayload`
in `api/state.ts`): tool names resolve in every client, whereas a resource read needs the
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

`devcoach_instructions` returns the bundled `assets/SKILL.md` (written for the MCP transport, see
*The skill names operations* below) + inlined `assets/references/*.md`
(single source of truth; read at runtime by `src/skill.ts`). MCP prompts are surfaced as
user-invocable slash commands, **not** auto-injected — so coaching is driven by the hooks:

- **`stop-hook`** (Stop; a process per stop where the hook is a command, a tool call on the
  running server under the plugin — see *The plugin starts its own bundle*): onboarding check + cue engine. When a lesson is due
  it hands the cue back in the form its client takes (see *How a cue is delivered* below) — the cue
  is a pure-delegation directive
  that **invokes the devcoach skill via the Skill tool** and repeats NONE of its rules (a duplicated
  copy once drifted to a flat "output NOTHING else" with no recovery clause — the card got saved but
  never printed; a test locks the cue rule-free). It carries only that the notebook is due for its update, the
  5-line fallback for missing skills (the sole place allowed to instruct), and `skip_lesson` as the
  explicit no-op. The `systemMessage` toast is neutral ("checking whether a lesson is due…") so a
  silent skip doesn't read as a failed lesson.
- **`prompt-hook`** (UserPromptSubmit): read-only peek (`explainCue`, never bumps); when this turn's
  stop would reach the threshold it primes the model via `hookSpecificOutput.additionalContext`.
- `onboard-hook` / `lesson-ready` remain as the legacy two-entry layout; `devcoach install`
  repairs/normalizes hook entries without `--force` and skips them when the devcoach plugin is
  enabled (double registration would double-count).

**A hook decides in `src/api/hooks.ts`, and a process only carries the decision.** Each decision
takes the hook's payload (`HookPayload`: `stop_hook_active`, `permission_mode`, `session_id`) and
returns the exact object to hand back to the agent, or `null` for nothing: `decideStop(payload,
client)` → a `StopCue` (below), `decidePrompt(payload, client)` →
`{ hookSpecificOutput: { hookEventName, additionalContext } }`,
`decideOnboard` / `decideLessonReady` for the legacy pair; `hookNamed(name)` finds one by its
subcommand name and `HOOK_NAMES` lists the eight. The payload has two readers: `parseHookPayload`
for the JSON a command hook gets on stdin, and `readHookArguments` for a hook that is a tool call
(an `mcp_tool` entry delivers every value as a string — `"true"`, `"default"` — an absent one
empty or as the unfilled `${…}`; anything odd reads as a fresh stop, never a throw). They read and write the database (the counter,
the asked mark) and the `DEVCOACH_HOOK_DEBUG` trace, and nothing else: no stdin, no stdout, no
`process.exit`, no throw. `src/cli/hooks.ts` is the process around them — `readHookPayload` (stdin
when it is piped), `JSON.stringify` of the object on one line, exit 0 — and any other carrier
(a tool the agent's hook entry calls on the running server) hands back the same object.
`tests/hooks-wire.test.ts` holds both to one record (`tests/golden/hooks-output.json`, the stdout
of every hook in every state, and `hooks-trace.txt`, the trace lines), taken before the split, and
holds the hook path lean: `cli/hooks.ts` loads `api/hooks.ts`, `core/` and nothing else (never
the operations registry), and `bin.ts`'s own list of hook names equals `HOOK_NAMES`.

**The paint** (`assets/hooks/`, mirrored into `plugin/skills/devcoach/hooks/` by `plugin:sync`):
Claude Code draws any quote with a grey rail and italics, and no markdown a model writes can
carry a colour. `register.tsx` is a Claude Code *mod* (a hooks module, named under `modules` in
`plugin/hooks/hooks.json` beside the classic hooks). The drawing is `paint.tsx`
(`paintCards(on, format)`), one file that every flavour's module calls with the lesson format
it knows: its `ui.render` hook on `AssistantMessage`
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
the same `┃` for the painted formats and keeps `▎` for the plain `quote`, as Claude Code does. To draw, it calls `$.ui.resolve` and `$.config.list`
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
2.1.337), hence `formatIn` parses. **Where there is no server, the format is in what the
command printed**: the cli flavour has a module of its own (`plugin-flavours/cli/skills/devcoach/
hooks/register-cli.tsx`), whose `tool.call` hook sits on Bash — the engine hands a hook the
command's text as `e.command` and, after `next(e)`, Bash's record, `stdout` included (read in
the engine's types, 2.1.340) — and reads the JSON envelope of `devcoach-cli api log_lesson` and
`devcoach-cli api get_briefing` alone (`formatInAnswer`). A hook on Bash exists only there: the
module of the plugin with the server still listens to devcoach's own two tools and nothing
else. `node scripts/test-plugin-mods.mjs` runs both facts through Claude Code's own test kit
against the built flavour (rail, frame, no paint, other commands ignored, no call about a
server). Until a result arrives (a resumed session, a shared lesson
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

**The module is also the watchdog.** The plugin's pacing hooks are calls on devcoach's MCP
server, and a server that did not start can say nothing; this module runs inside Claude Code,
so it can. At `session.start` it asks `$.mcp.connect("devcoach")` (the server's key in the
plugin's `.mcp.json`; the engine answers the name it runs under) and, when the answer is
`failed`, toasts once: `🎓 devcoach is not running. <the engine's sentence> Run /devcoach:doctor.`
A server the user turned off is as they want it and gets no word. **The flavour with no server
has no watchdog at all**: its module is another file, and the one that watches is dropped from
it. The wait is bounded (`$.clock.sleep`, 2 s) so a slow start never holds the
session. **It carries no pacing and answers no classic hook** (`tests/card-paint.test.ts` holds
each file's calls on the engine: `clock.sleep`, `mcp.connect`, `ui.toast` here, `config.list`
and `ui.resolve` in `paint.tsx`, none in the cli flavour's module): a hooks
module as the carrier was tried and works, but a break in an API only Claude Code has would
then be silent — no cue, ever.

**The plugin starts its own bundle: no launcher, nothing installed at run time.** Until 3.0 the
plugin started devcoach through a launcher that ran `npm install` of the pinned version into the
plugin's data folder on first use; most "failed to connect" reports came from there, and it is
gone (`assets/launcher/`, its mirrors, `tests/launcher.test.ts`, `DEVCOACH_RUNTIME_DIR` /
`DEVCOACH_RUNTIME_SPEC`, doctor's `Runtime:` line). The plugin now ships the self-contained
bundle the `.mcpb` ships (`scripts/lib/self-contained.mjs`: `dist/bin.js` with every dependency
inlined + `assets/`), and `plugin/.mcp.json` runs it: `node ${CLAUDE_PLUGIN_ROOT}/dist/bin.js
mcp`, `env: { DEVCOACH_HOOK_TOOLS: "1" }`. It connects in about 120 ms and uses no plugin data
folder; each installed version is its own folder (Claude Code keeps a replaced one 14 days), so
two sessions on two versions no longer evict each other's runtime. The bundle holds the whole
CLI too, so the plugin runs it by path where the server cannot answer: `/devcoach:doctor`
(`get_diagnostics` when the server is up, else `node "${CLAUDE_PLUGIN_ROOT}/dist/bin.js"
doctor`) and `open_ui` (`node <bundle> ui`, detached).
**The pacing hooks are `mcp_tool` entries** (`plugin/hooks/hooks.json`): Stop → `hook_stop`,
UserPromptSubmit → `hook_prompt`, on `plugin:devcoach:devcoach` — a tool call on the running
server (about 12 ms), no process. `input` passes only what the event carries (`session_id`,
`stop_hook_active`, `permission_mode`; the prompt entry has no `stop_hook_active`). What such a
hook does when the server is not there, **verified in real sessions (2.1.340)**: not connected →
a non-blocking hook error on every prompt and every stop (`MCP server
'plugin:devcoach:devcoach' not connected`, with Claude Code's `stop hook problem` notice) — the
turn is never blocked; still connecting → the hook WAITS for the server within its own timeout,
which holds the user's prompt. Hence the **short timeouts, 5 s (prompt) and 10 s (stop)**: a
session with a server that needed 25 s showed the prompt released after exactly 5 s and the stop
after 10 s, both as non-blocking errors. Never raise them, and never put a slow start (an
install, a download) back in front of the server.
**Flavours** (`scripts/lib/plugin-flavours.mjs`, `scripts/build-plugin.mjs`): the plugin is the
bundle plus a little wiring, and the wiring is a parameter. `mcp` is `plugin/` as it stands.
`codex` lays `plugin-flavours/codex/` over it for Codex CLI, which installs Claude's plugin
layout as it is: command hooks on the bundle (`node "${CLAUDE_PLUGIN_ROOT}/dist/bin.js"
codex-stop-hook` — Codex starts a stdio server lazily and "hooks use an existing MCP
connection", so an `mcp_tool` hook could find no server) and a `.mcp.json` with `${PLUGIN_ROOT}`
(the placeholder Codex expands in a plugin's MCP configuration; it sets `CLAUDE_PLUGIN_ROOT` for
hook commands only). `cli` is the plugin with no server (see *The full-CLI setup*): named
`devcoach-cli`, it drops `.mcp.json`, the `mcp_tool` hooks and the module that watches the
server, lays `plugin-flavours/cli/` over the rest, and writes the skill for the `cli` transport
under its own command's name (`FLAVOURS.cli.command`). A flavour whose `needs` are not all
there refuses to build and names them. A flavour = one entry in `FLAVOURS` + its folder.
**The slash commands have one source** (`assets/commands/*.md`), written per flavour like the
skill: a source lists the operations it runs (`operations: open_ui, stop_ui`, plus `tools:` for
what it needs anyway — inside an `only mcp` mark where one transport alone needs it: `Bash(node:*)`
is pre-approved only where a command runs the bundle because the server is down), has the
`<!-- devcoach:transport -->` slot for the one sentence that says
how an operation is run, keeps lines for one transport between `<!-- devcoach:only mcp -->` and
`<!-- devcoach:end -->` (a server to reconnect), and says `/devcoach:` for its plugin's name.
`composeCommand(source, flavour)` (`scripts/lib/plugin-commands.mjs`) turns that into the
flavour's file: `allowed-tools` from `flavour.commands.tools(operation)` (for `mcp`: both
spellings, `mcp__plugin_devcoach_devcoach__x` and `mcp__devcoach__x`), the sentence from
`flavour.commands.how`, the other transports' lines dropped. `plugin/commands/` is the `mcp`
writing, a synced mirror (never hand-edited; `tests/plugin.test.ts` holds it, and holds every
`operations:` name to the registry and every source free of a transport outside its marks).
**The Gemini CLI extension** has no launcher either: `gemini-extension.json` starts `node
${extensionPath}/dist/bin.js mcp` and its hooks are command hooks on the same bundle (`…
gemini-stop-hook` / `gemini-prompt-hook`) — Gemini has command hooks only, so there a hook is a
process. What is verified without a model call, and what is not: see *Full MCP: which clients*.

`/devcoach:setup` (`plugin/commands/setup.md`) is the explicit entry: server → profile, running
the skill's `references/onboarding.md` — when no devcoach tool is there it runs the bundle's
doctor by path and stops. There is no second onboarding skill, on purpose. **The hooks were deliberately left as they are** (user
decision, 2026-10-03): `ONBOARD_CUE` still carries its own short flow and does not load the skill,
so a rule that lives only in `references/onboarding.md` never reaches the cue path. A real session
showed the cost: on a machine with no Claude Code history (every new device) the model would not
build a profile from an empty scan and asked the user again, forever. The rule therefore travels
in the data the cue already asks for: `get_onboarding` (and the `devcoach://onboarding` resource)
returns **`next_step`** (`onboardingNextStep` in `api/state.ts`) — what to do with this payload,
including "an empty scan does not block Automatic: use `default_topics` as returned". Verified in
real sessions with the unchanged hook (`fresh-cue`, plugin and plain MCP entry). When onboarding
needs a new rule on the cue path, put it there, not in the hook.

**The lesson card as an MCP App** (chat clients that draw MCP Apps: Claude Desktop):
`log_lesson` carries `_meta.ui.resourceUri = ui://devcoach/lesson-card.html` and the server
serves that page (`text/html;profile=mcp-app`, `prefersBorder: false`) from
`assets/static/lesson-card-app.html`. The page is BUILT and tracked: `npm run app:build`
(`scripts/build-lesson-app.mjs`: esbuild bundles `scripts/lesson-app/view.mjs` + `card.mjs`,
and inlines the dashboard's vendored marked + DOMPurify + highlight.js into `template.html`);
`tests/lesson-app.test.ts` fails when the tracked file is stale. The view speaks the protocol
itself (JSON-RPC over postMessage, spec 2026-01-26: `ui/initialize`, the tool-input /
tool-result / host-context notifications, `size-changed`, `ui/resource-teardown`) instead of
bundling the MCP Apps SDK, which would add 650 KB (zod, the MCP client) to a page of about
223 KB (89 KB of it the card, 134 KB the highlighter; the test's ceiling is 250 000 characters);
`@modelcontextprotocol/ext-apps` is a DEV dependency, the reference: the tests hold
`APP_MIME_TYPE` and `drawsApps` to its constants and `getUiCapability`, and the page was checked
in a local host built on its `AppBridge`. **Who writes the card**: where the client declared the
UI extension at initialize (`drawsApps(getClientCapabilities())`), `get_briefing` answers
`lesson_format.shown_by = "devcoach"` with the instructions of `references/card-display.md` and
`log_lesson` answers `card_shown: true` with a reply check that forbids the card — the model
writes only the feedback line (SKILL.md's hard rule 1 names the exception). Everywhere else
nothing changes. The page draws all four formats; it calls no tool (feedback buttons would be
the next slice). Not yet verified in the real Claude Desktop.
**Code in the card**: the page carries the highlighter `core/highlighter.ts` describes, and
nothing of its own: the build takes `highlighterLibrary()` (the licence text in a comment, the
library, the extra languages) and `highlighterStylesheet()` (the `--syn-*` tokens under the
three selectors the template already uses) from that file, so there is one palette and one
library text. `renderBody` (`card.mjs`, pure) colours through marked's `highlight` option, so
DOMPurify sees the highlighter's markup too: a block is coloured only when its fence names a
language the library has (never a guess: the demo data's bare fences are a query plan and a
table), and only for the whole lesson, not on the frames of a draft. A code block is a surface
of its own (`--dc-block`, `--dc-block-text`): the card sits on the chat's colour, which
devcoach does not know, and on the old translucent grey the tokens fell under 4.5:1 on a
stand-in chat background; `tests/theme.test.ts` holds every token on that surface. Seen in a
stand-in host, light and dark, not in Claude Desktop.
**Terminal and app together** (the maintainer's own use: one Claude Code session watched from
the desktop app too): Claude Code declares only `elicitation` and `roots` at initialize
(probed, 2.1.337), so in its sessions the model always writes the card and the page is never
assumed; the plugin's hook then draws for each attached surface. `npm run test:mod`
(`scripts/test-mod.mjs` stages `assets/hooks` + `tests/mod/card.test.tsx` and runs `claude
plugin test`; CI runs it with the published Claude Code) holds the returned tree valid on
`terminal`, `desktop`, `vscode` and `mobile`, and the format read from `log_lesson`'s JSON-text
result. The kit judges the tree, not the paint: how the app draws it was not seen.

**The skill's body is what a lesson needs; everything else is a reference file.** The body
(`assets/SKILL.md` under its front matter) enters the conversation the first time the skill is
loaded, and every later model call of the session reads it again: its size is paid by every
lesson, and by every turn after one. So it holds the hard rules, how an operation is called and
the lesson, and it sends elsewhere for the rest. **The lesson is ONE section, *A lesson*, with
each rule once**: when a lesson is due, then five steps in the order they happen: *Read* (the
briefing, field by field: no profile yet, a read-only database, the rate limit and cues off,
taught topics, the profile, the notebook, the clock), *Choose* (the order of what to teach, the
depth for each confidence band, when to decline), *Save* (`log_lesson`'s fields, the code rule,
the tone), *Show* (the format the briefing hands over, the saved body word for word, the
language, the feedback line), *Feedback* (how an answer is read and recorded, the one offer of
a course). It used to be eight sections that said some rules two or three times (silence, the
card at the bottom, what the card holds, never mention the rate limit), and copies drift: put a
new rule in the step it belongs to, once, and check that no other step already says it. The
three hard rules above it are word for word what they were. **Two sentences of *Show* were
added after the battery's sessions, and are not to be folded away**: "copy it, do not write it
again … nothing saved is shortened or left out" (with the rule left in one short clause, more
cards came out as a shorter rewrite of the saved lesson: 11 of 168 against 3 of 174), and "the
lesson never replaces the answer" (a model that starts the lesson before answering sometimes
ended the turn with the card alone: 2 replies of 60, none of 60 once the sentence was there). Everything else has ONE table,
*Everything else*: the profile and notebook reviews (`references/review.md`), the
questions about the user's own record (`queries.md`: their week, their level, their courses, the
dashboard), courses, sharing, the app, and what may follow a lesson's feedback
(`after-lesson.md`: the star, a new topic to track). `calibration.md`, how the notebook is
updated, travels in the briefing (see *The notebook's update*). A rule about one of those lives in its reference and nowhere else: the body
carries no copy that could drift (the course's "teach in chat only on request" and the app's
"the ready one unless they ask" were such copies). `tests/skill.test.ts` holds a ceiling on the
body's size for each transport (`BODY_CEILING`), that the lesson is that one section with its
steps in order and a set of rules written once, that every reference file is reached from the
body or from the reference that needs it, and that the moved sections stay out. Before raising
the ceiling, ask whether a lesson needs the new text: if only a request of the user does, it
is a reference. Claude Code keeps about 5,000 tokens of a skill after it compacts a
conversation: a body under that stays whole.

**The skill names operations; one file per transport says how to call one.** `assets/SKILL.md`
and `assets/references/*.md` say *what* to ask devcoach for — `get_briefing`,
`get_lessons({search: "sqlite"})`, arguments by their schema names — and never *how*: no "MCP",
no "the `x` tool", no `devcoach://`, no `isError`, no "server" (`tests/skill.test.ts` fails on
each, and on a called name that is no operation of the registry). How an operation is called
and how its answer comes back is the one thing that differs between transports, and it lives in
ONE short file each, `assets/transports/<name>.md` (`mcp.md`: an operation is the tool of the same
name, the answer is the tool's result, state is read through tools and not resources, with the
older-server fallback). **The text is written into the skill, not linked from it**: `SKILL.md` has
one slot, the line `<!-- devcoach:transport -->` under `## Operations` (after the three hard
rules), and `composeSkill` (`src/skill.ts`) puts the transport file's text there — the model
needs it before its first call, and a file it must read first is a call it can skip. A
transport file may open with front matter of its own (`allowed-tools: …`): those lines join the
skill's. `readSkill(transport)` / `readSkillFiles(transport)` are the only readers, default
`mcp`: the MCP prompt, `devcoach install`'s copies, and — through `scripts/sync-plugin.mjs`,
which imports `src/skill.ts` as it is (so that file imports node built-ins only) — the plugin's
and the Gemini extension's bundled skills. `cli.md` is the other one (see *The full-CLI setup*);
both readers take a second argument, the command's name, for a wrapper that brings its own
(`readSkillFiles("cli", "devcoach-cli")`: `namingCommand` rewrites every `devcoach api` of the
transport file, its `allowed-tools` rule included). **A new transport** = one file in
`assets/transports/` and its name passed where that setup's copies are written; the skill body
is not touched.

**The skill's `description` stays within 1,024 characters** (the Agent Skills limit: over it the
MCP SDK refuses to serve the skill and Codex CLI cuts it; it was 1,323). It decides when the
skill fires, so it still names the six numbered cases and the "Do NOT use for" clause, in fewer
words and in ASCII; `tests/skill.test.ts` measures it as YAML folds it (characters and bytes) and
fails when a case loses its words.

**Outside the skill, the transport is a value** (`src/api/transport.ts`). Some texts that reach
a model say how an operation is called and are not the skill's: the hook cues and primes (the
onboarding cue, the lesson cue's no-skill fallback, "decline with `skip_lesson`", "never
narrate…"), `log_lesson`'s `reply_check` ("inside this tool call's ARGUMENTS") and five operation
descriptions (`log_lesson`, `complete_onboarding`, `get_briefing`, `get_onboarding`,
`get_profile`: "server-side", the `devcoach://` resources). They take those words from
`wording(transport)`: `"mcp"` is today's text, byte for byte (the four golden records of the MCP
wire and of the hooks do not move); `"cli"` says the same sentences for a model that reaches
devcoach through its shell, by ONE contract — `devcoach api <operation> [<json> | -]`, one JSON
object on stdout (`envelope()`), the command's name from `DEVCOACH_COMMAND` when set
(`apiCommand`). What they have the model type is narrower than what the command takes: the
arguments as ONE JSON object in single quotes, an apostrophe inside written `'\''`, never the
stdin form — a model fills stdin with a heredoc, and Claude Code refuses a command whose heredoc
holds a brace beside a quote (seen on 2.1.340), which JSON always does. `currentTransport()` is the pinned transport, else `DEVCOACH_TRANSPORT`
(`cli`; anything else, or nothing, is `mcp`). **A process that IS a transport pins it**
(`pinTransport`): the MCP server does in `runStdio`, a command that answers `devcoach api` must
too (`answerApi` in `cli/api.ts` does), because the shell a model runs it from carries no
`DEVCOACH_TRANSPORT`. A hook process is neither and reads the environment: the hook entry names
its setup with a flag, which `bin.ts` turns into the variable (see *The full-CLI setup*). The five
descriptions are getters, so `operation.description` is the wording of the moment it is read.
The `cli` words are recorded like the `mcp` ones: `tests/golden/hooks-output.cli.json` (every hook
in every state) and `cli-wording.json` (the five descriptions, the reply check). Add a phrase =
a field of `Wording` with both values; never an `if (transport)` at the place that says it.
Still worded for one setup, on purpose: onboarding's "three surfaces" list, which names the
human CLI (`devcoach profile`, `devcoach ui`) — commands a plugin user has under the plugin's
own name or not at all.

The **skill copies**: `devcoach install` copies the skill folder (`readSkillFiles` in `src/skill.ts`:
`SKILL.md` — written for the transport — + `references/` + `formats/` — that list IS the folder) into the two folders devcoach owns,
`~/.claude/skills/devcoach/` (Claude Code) and `~/.agents/skills/devcoach/` (shared by Gemini CLI and
Codex CLI), with a `.devcoach-version` stamp. `cli/skill-copy.ts` is the one place that reads and
writes them: `inspectSkillCopy` tells the state **by content**, byte for byte against the shipped
files — `missing` (no `SKILL.md`), `current`, `outdated` (changed / absent / stale lists; a stale
file is anything not shipped, except the stamp) or `unmanaged` (the folder or its `SKILL.md` is a
symbolic link: reported, never written into). The stamp decides nothing; doctor shows it as
"written by x.y.z". `writeSkillCopy` leaves exactly the shipped set: it builds a hidden sibling
(`.devcoach.tmp-<pid>`), renames the old copy aside (`.devcoach.old-<pid>`), renames the new one in
(the old one goes back on a failure) and sweeps leftovers of dead pids on the next run,
so files a later version drops never linger and an interrupted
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
  (`\` → `/`, lower-case on Windows) so Windows cases are tested from any OS. A plugin holds
  its own bundle, so the channel is told by the folder's shape, not by the name `.claude`:
  `…/plugins/cache/<marketplace>/<plugin>/<version>/dist/` = `claude-plugin` (Claude Code's
  plugins root follows `CLAUDE_CONFIG_DIR`), the same under `~/.codex/` = `codex-plugin`,
  `~/.gemini/extensions/` = `gemini-extension`; a checkout's `dist-plugin/` is still `source`.
- **Doctor and the plugin** (`cmdDoctor`'s *Claude Code wiring*): the plugin is on when
  `settings.json` enables one OR when this code runs from a plugin's folder (a `--plugin-dir`
  session, a configuration kept elsewhere). `doctorPluginWiring` tells how each enabled plugin
  is wired from the folder Claude Code installed — `dist/bin.js` = its own bundle and `mcp_tool`
  hooks (✓), `scripts/launch.mjs` = a pre-3.0 launcher (→ update the plugin), neither (✗: its
  server cannot start). The plugin is the whole install, so what can be wrong is what an
  earlier `devcoach install` left beside it, each named with a way out that needs no `devcoach`
  command: settings hooks (✗ TWICE: which events, which file), a plain `mcpServers.devcoach`
  in `~/.claude.json` (✗ a second server, every tool offered twice: `claude mcp remove
  devcoach`), a `~/.claude/skills/devcoach` copy (→ a second skill: delete the folder).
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

## Full MCP: which clients (one bundle, the wiring each client allows)

"Full MCP" = a user installs ONE thing and gets the server, the skill, the pacing hooks, the
dashboard and the diagnosis, with no `devcoach` on the PATH and no `devcoach install`. It needs a
client that can run a hook; where there is none there is no pacing, and the docs say so.

| Client | Server | Skill | Pacing hooks | What is verified |
|---|---|---|---|---|
| Claude Code plugin | the bundle, direct | the plugin's folder | `mcp_tool` on its own server | real sessions (2.1.340): cue → lesson, prime, skip, onboarding, server down, slow start, the new tools |
| Codex CLI (beta) | the same folder, `codex` flavour | the plugin's folder | command hooks on the bundle | no model call: the folder installs (`codex plugin marketplace add`, `codex plugin add`), the server is listed, the skill reaches the model's prompt (`codex debug prompt-input`). NOT verified: that Codex starts the server and fires the hooks in a session |
| Gemini CLI (beta) | the bundle, direct | the extension's folder | command hooks on the bundle (Gemini has no other kind) | no model call: installs, `gemini mcp list` says Connected, the skill is listed, the hook prints its `deny` directive. NOT verified in a session |
| Claude Desktop chat (`.mcpb`), Cursor, other MCP clients | the bundle / a plain entry | none; `get_skill` | **none exist: no pacing** | tools only; lessons on request |

Things found on the way that the next change must not undo: the MCP **Skills extension**
(`io.modelcontextprotocol/skills`, SEP-2640) can serve the skill from the server (SDK:
`SkillCatalog`, `serveStdio` in place of `StdioServerTransport`), but Claude Code offers it only
in interactive sessions, asks approval for it, and under a plugin it would be a second copy of
the skill — it is not wired. It also refuses a skill whose `description` is over 1,024
characters. It was wired once on the integration branch and taken out (2026-12-16): `get_skill`
serves the one client that would use it. **To run a real session against the built plugin**, alone: `claude -p …
--plugin-dir <built plugin> --setting-sources "" --no-session-persistence`, with
`DEVCOACH_DIR`, `ENABLE_CLAUDEAI_MCP_SERVERS=false` and `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1` in
the environment; never `--strict-mcp-config` (it drops the plugin's own server). To see what a
session would load without a model call, send it SDK control requests only
(`initialize`, `mcp_status`) in stream-json mode.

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
Sharing one = an invitation, never this document (see *Lesson sharing*).
Tools: `create_course` (returns `course_dir`, `document_path`, `seed_context`, a `reply_check` that
has the model write the file), `add_course_step`, `update_course_progress`, `get_courses`.
**Abandoned is set aside, not lost**: `courses.resumeCourse` is the way back, and
`setCourseStatus(…, "active")` goes through it (so `update_course_progress` with `status: "active"`
is the tool's resume). The steps keep their status, so the course opens on its first `todo` step;
one with no `todo` step left comes back `completed` (an active course with nothing to do would hold
the cues forever under `nudge_in_course=pause`); a course already there is not written to. The
surfaces: the skill (`references/course.md` §5 *None active, one set aside*: offered as choices,
never resumed silently; the user naming it is the yes), `/devcoach:course continue`, the dashboard
(`POST /courses/:id/resume`; an abandoned course's page has a *Resume course* bar and no step
actions), `devcoach course <id> --resume` and the app's **Resume**. Reopening a completed course
is a step reopened (*↺ Reopen*), which makes it active again.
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
block. One copy of the library everywhere it can be one: the vendored files are the ones the
dashboard's lesson pages load, a document without `<pre><code>` is never filled, a filled document is
never filled or served with a second block, and backups store the placeholder
(`stripHighlighter` on export, `fillHighlighter` on restore — exact inverse, byte for byte). The
copy inside each course file is the one duplication kept on purpose: it is what makes the
document self-contained (disk, artifact). Vendored licences live in `THIRD_PARTY_NOTICES.md`.
**What the highlighter is** (`HIGHLIGHTER_FILES` in `core/highlighter.ts`, the one list): the
common build `highlight.min.js` (36 languages) and one file per name in `EXTRA_LANGUAGES`
(`dockerfile`, `powershell`), vendored as `highlight.<name>.min.js`. Every file is the one
`@highlightjs/cdn-assets` publishes for the SAME version, unmodified (`npm pack` it and compare
before touching any of them; never mix builds). The dashboard's lesson pages load the list,
`highlighterLibrary()` joins it for a course's block and for the lesson card, and the user's app
pins the same files on the CDN. **A new language** = its file from that package, its name in
`EXTRA_LANGUAGES`, its pinned `<script>` in `assets/app/index.html` (then `plugin:sync` and
`app:build`); `tests/highlighter.test.ts` loads the shipped text as a page does and holds the
versions, the languages and that **every fence of the demo data names a language the library
has** (a tag it lacks stays plain with no sign of it: the demo's `dockerfile` lesson was plain
under a docs line that said "highlighted code"). What a new language costs: the block changes,
so a course already filled keeps the library it has and travels whole in a backup (only the
exact current block is stripped), and a course block with no language is guessed among one
more language. Lessons, the card and the app never guess. The skill flow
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
  `menu-bar` permission only; no `full-access`. It declares `update_course_progress` for one call,
  **Resume** on an abandoned course (`{course_id, status: "active"}`): a test holds that it ticks
  no step off.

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
Surfaces (a course: see the end of this section): CLI `share`/`import` (no arg = clipboard), MCP `share_lesson`/`import_lesson`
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

**A course is shared as an invitation, never as the course** (user decision, 2026-12-21: "not the
content, only the goal or the starting lesson"). A course is written for one person, after their
prerequisite answers, so what travels is what it is about: `SharedCourseSchema` (format
`devcoach.course`, version 1) = `course {title, topic_id, goal}` + `lesson` (the seed as a full
lesson share, always without context — the receiver's course draws on the receiver's work — or
null) + `shared_by`, `shared_at`, `app_version`. `buildCourseSharePayload` copies those three
fields by name: the document, the steps, the progress, the prerequisite answers (they say what the
sender did not know), the course id and paths never travel (`tests/share.test.ts` looks for each).
Same codec and caps (`devcoach:course:1:<base64url(deflate)>`, `inflateCodeJson`,
`decodeLastCode`), same share page (the link stays `…/lesson#devcoach:course:1:…`), two encodings:
text and link, no file. `findCourseInvitation(text)` is asked FIRST wherever a user may hand over
anything (CLI `import`, `POST /lessons/import`, `GET /lessons/import?code=`), then
`parseSharedInput`; `needsFetch` (`share-fetch.ts`) keeps both kinds of link local.
**An invitation always says what the course is for: its goal or its lesson** (user decision,
2026-12-21: sharing works only when the course already has one of the two). A course need not have a
lesson, so `buildCourseSharePayload` answers null when neither would travel and the types make every
surface handle it: `share_course` fails naming the operation that saves a goal, the CLI exits 1, the
route answers 422, **↗ Share** stays visible turned off (`aria-disabled`, it opens the line), and the
popover's copy buttons go off when the lesson is unticked. The three that cannot write a goal say one
line, `noGoalToShare`: what to tell the coach in chat. No field and no flag for it, on purpose: the
sentence is the coach's to write from the course (title, topic, steps) and the user's to confirm, and
`update_course_progress({course_id, goal})` keeps it in `courses.goal`, so every surface can share
the course afterwards. `create_course` refuses a course with neither a `lesson_id` nor a `goal`
(checked in `run`; the app's template catches a plan with no goal before the document is written).
Rows made earlier, and courses whose lesson was deleted, are why the check cannot live there alone.
What travelled is said from `invitationContents`, so nothing speaks of a lesson that is not there.
Import (`coach.importCourseInvitation`) creates no course: the seed, if there is one, joins the log through
`importSharedLesson` with the invitation's sender, duplicates included, and the title, topic and
goal are the answer. The course flow is user-initiated, so `import_course`'s `reply_check` has the
coach ask ONE question, start it now?, and a yes runs `references/course.md` §1 *From an
invitation* (the prerequisites come first; with neither a goal nor a lesson, an invitation made by
hand, what the user wants to be able to do is asked before them). The dashboard and the CLI cannot write a course: they
store the lesson and say to paste the invitation to the agent. Two operations, one per thing:
`share_course` / `import_course`; `import_lesson` refuses an invitation and names `import_course`.
Surfaces: CLI `share --course <id> [--without-lesson]`, the course page's **↗ Share** popover
(`courseSharePanel`, `GET|POST /courses/:id/share`, same guard and `persist` rule as the lesson's),
`courseInvitationPage`, the skill (`references/sharing.md`), `/devcoach:share course …`,
`/devcoach:import`, the docs page (`decodeAnyShareCode`, the invitation's own view).

## The notebook's update (`core/notebook.ts`)

The coach's notes on how the user learns (`~/.devcoach/learning-state.md`) are brought up to date
**with a lesson, before it is chosen**: after 10 own lessons, or after 14 days with at least one,
never within 7 days of the last update, and at once when the user asks (`isNotebookUpdateDue` is
the one place that decides; the user's rule, 2026-12-24). It used to be a sentence in the Stop
hook's cue, on every tenth lesson's number: most lessons come from the prompt hook, which said
nothing, and a tenth lesson that missed it was gone, so a notebook could stand still for weeks.
- **The file's modification time is the record of the last update.** The model writes the file with
  its own tools and no operation sees it, so there is no row to keep in step and no schema change;
  an update that never reached the file is still due. A restore, an onboarding and an edit by hand
  restart the count, on purpose.
- **The rule travels in the data** (`notebook_update` in `get_briefing`, null while none is due):
  the lessons since the last update without their text, and `references/calibration.md` as the
  `instructions`. So every way to a lesson gets it: either hook, a request, no skill loaded. Both
  hooks say only that it is due and to read the briefing again, which a conversation that has
  been open for days read before (`notebookStep` in `api/hooks.ts`). A lesson asked for by hand has
  no hook's word: there the field is what speaks, so it is the briefing's last one and closes with
  its `next_step` (in the middle, a Haiku session read it and went straight on to the lesson).
- **The file is written before the profile changes** (the order of `calibration.md`'s steps): a
  confidence moved first would move again at the next lesson when the write fails.
- **One try a day**: where the file cannot be written (a sandbox, a permission the user refused) it
  stays due, and must not come back with every lesson.
- Null for a client that draws the card itself (a chat with no hand on files) and on a database this
  build can only read. `get_briefing({notebook_update: true})` is the user's request: it fills the
  field whether or not an update is due (`references/review.md`, *Update*).
- The file is outside the project: Claude Code in its default mode asks the user before the write.
  It is never pre-approved in the skill's front matter: the notebook is read before every lesson,
  and a silent write would let a text injected once stay.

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
(a primed turn resolves BEFORE the Stop hook, so no block is needed). **The answer holds for the
turn it is given in**: an asked session restarts from −1, so that turn's own stop brings it to 0
instead of counting (with `nudge_every=1` it used to ask again for what had just been declined); the
stop of a turn the cue forced is never counted, and `endForcedTurn` brings the −1 to 0 there.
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
**How a cue is delivered** is a per-client choice, made in ONE place (`CUE_DELIVERY` and
`deliverCue` in `api/hooks.ts`), for the lesson cue and the onboarding cue alike:
- **Claude Code**: `{ hookSpecificOutput: { hookEventName: "Stop", additionalContext: <cue> },
  systemMessage? }` — context added to the Stop event. The turn continues exactly as with a block
  and the next stop arrives with `stop_hook_active: true`. Accepted since Claude Code 2.1.163; an
  older one ignores it (no cue from the Stop hook there; the prime still works).
- **Codex CLI**: `{ decision: "block", reason: <cue>, systemMessage? }`.
- **Gemini CLI**: `{ decision: "deny", reason: <cue>, systemMessage? }` (AfterAgent).
Claude Code was `block` too until 2.12.x, and drew every block as a hook failure — a generic
"Stop hook error occurred", later "stop hook problem · ctrl+o to see" (`notification`, key
`stop-hook-error`), on ANY blocking Stop hook. Real sessions on 2.1.340 with the command hook
(2026-12-09): the context form raises no such notice, the `systemMessage` toast is still shown
("Stop says: 🎓 devcoach: checking whether a lesson is due…"), and a cue from the Stop hook alone
ends in a lesson or in `skip_lesson` as before. **Priming stays the first channel** all the same:
a primed lesson closes the turn it belongs to, while a Stop cue costs one more model call, and a
declined one leaves an empty reply that Claude Code asks the model to fill (the answer is then
said twice). Not checked in an interactive session: Claude Code's documentation says a Stop
hook's added context is shown in the transcript as "Stop hook says: …".

---

## Development conventions

- **Branching model**: `develop` is the integration branch — every PR (features, Dependabot, the
  screenshots workflow) targets it; `main` only ever receives release commits, fast-forwarded by the
  `bump` job, so it is always the last release. `main` stays the **default branch**.
  (Until 3.0 one reason was the self-marketplace, which installed `./plugin` from whatever the
  default branch held. It no longer installs from GitHub at all: the plugin holds a built bundle
  that no git ref contains, so `.claude-plugin/marketplace.json` points at
  `./dist-plugin/devcoach` and serves a LOCAL checkout after `npm run plugin:build` —
  `/plugin marketplace add <this folder>`, the maintainer / local-testing path. User docs point
  only at `UltimaPhoenix/claude-plugins-marketplace`.) Feature branches from `develop`; hotfixes from `main` (release on
  `main`, then merge `main` into `develop` — the next release preflight refuses to run until
  `main` is an ancestor of `develop`). Release pushes carry `[skip ci]`, so `main` never gets a
  CI run: SonarCloud's main branch and the README CI badge point at `develop`.
- **Clean Code**; match surrounding style.
- **Biome** must pass: `npm run lint` (and `npm run format` to fix). **Typecheck**: `npm run typecheck`.
- **Coverage thresholds** (`vitest.config.ts`): 92% lines · 95% functions · 91% statements · 76%
  branches — `npm run test:cov`. Do not merge below threshold.
- One-way dependencies: `core/` never imports from `api/`, `mcp/`, `cli/`, or `web/`; `api/` never
  imports from `mcp/` or `cli/` (a test scans both).
- `db.ts` = pure query helpers; every DB access wrapped in try/catch with graceful fallback —
  **never crash the server**.
- DB/notebook paths always derived from `os.homedir()/.devcoach`, never hardcoded. Sole exceptions:
  the `DEVCOACH_DIR` env override (`core/db.ts`) for test/e2e sandboxing, and
  `DEVCOACH_CLAUDE_DIR`/`CLAUDE_CONFIG_DIR` (`core/claude-history.ts`) to relocate the
  Claude Code history the onboarding scan reads.
- `assets/` is the tracked source of truth (SKILL.md + web static) — `package.json` `files` ships it.
  `plugin/commands/` (assets/commands written for the `mcp` flavour),
  `plugin/skills/`, `gemini-extension/skills/` (the skill as `readSkillFiles("mcp")` writes it:
  `SKILL.md` with the transport text in its slot) and both `LICENSE` copies are byte-checked mirrors: never
  edit them, run `npm run plugin:sync` (it also pins every manifest version to `package.json`).
  Marketplace entries (public tap + self-marketplace) mirror `plugin.json`'s metadata — change it there.
  `plugin/` and `gemini-extension/` hold tracked files only: the bundle is built
  (`npm run plugin:build`, `npm run gemini:zip`), never committed. Test or validate the BUILT
  folder: `claude --plugin-dir dist-plugin/devcoach`, `claude plugin validate dist-plugin/devcoach --strict`.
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
  `lessonForModel` / `courseForModel` in `api/for-model.ts` turn every time a tool or a resource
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
  were captured with. The one exception is the migration guide (`docs/install/upgrade.md`,
  *Upgrade from devcoach 2 to 3*): it names the two major versions, and only those, because that is
  what it is about. The next major version gets its own page.
- **Reading time and page budgets** (`website/src/lib/readingTime.ts`): the guides and the essays
  show "N min read" under their title. `READING_TIME_PAGES` lists them; the minutes are measured
  from each page's source when the site is built (plugin `devcoach-reading-time`, drawn by
  `website/src/theme/MDXComponents/Heading`): words at 200 a minute, code by the line, 6 seconds a
  figure, without what a `<details>` folds and the tabs not shown first. With the same measure,
  `readingBudget.test.ts` (`npm test --prefix website`) fails when a guide or an essay passes
  13 minutes, an install page 9 or a landing page 4: shorten the page (move what is looked up to a
  reference page, fold, split) before raising a ceiling there. Reference and lookup pages have no
  label and no budget.
- **Code colours on the docs site** (`website/src/lib/codeLanguages.ts`, `codeThemes.ts`,
  `colourCode.ts`): Prism colours a block only when it has the language the fence names, and says
  nothing when it does not. `ADDITIONAL_LANGUAGES` is what the site loads on top of
  prism-react-renderer's own set (never a language that set already has: each one is a prismjs file
  inside the script every page loads), and `codeLanguages.test.ts` fails for a fence of `docs/`
  that names anything else; output stays bare or `text`. The two code themes give every standard
  Prism token a style, at 4.5:1 (`src/css/tokens.test.ts`). The share page colours a lesson's code
  with the same Prism and the same themes, after DOMPurify and from each block's text:
  `colourCodeBlocks` creates only `<span class="token …">` and text nodes, in DOMPurify's own
  document, one span for each name of a token (the type outside, its aliases inside) so that the
  rules of `codeThemeCss` resolve as prism-react-renderer does for the docs' own blocks; a block
  with no language, one Prism lacks or elements inside stays as it was sanitised. The language
  lists are kept by hand because CI's `check` runs these tests with nothing installed; the docs
  workflow, which installs the site's packages, compares them with the Prism the site ships.

---

## Local development & testing

```bash
npm install
npm run dev -- mcp                 # run the MCP server from source (tsx)
npm run dev -- ui                  # web dashboard from source
npm run lint && npm run typecheck && npm run test:cov
npm run build                      # tsup → dist/bin.js + code-split chunks (lean hook path)
npm run test:e2e                   # local-only: real `claude -p` sessions (sandboxed DEVCOACH_DIR)
npm run battery -- build           # local-only: build every format into ~/devcoach-lab …
npm run battery -- all             # … and check it all, no tokens (see below)
npx @modelcontextprotocol/inspector node dist/bin.js mcp   # exercise tools/resources/prompt
node dist/bin.js --help            # CLI
node dist/bin.js doctor            # diagnose wiring + pacing (read-only)
DEVCOACH_DIR=$(mktemp -d) node dist/bin.js api get_briefing   # one operation as a command (api --help)

# Sandbox mutating commands so they don't touch your real ~/.devcoach:
HOME=$(mktemp -d) node dist/bin.js stats     # or DEVCOACH_DIR=$(mktemp -d) …
```

**A real session must see ONE devcoach skill.** A personal `~/.claude/skills/devcoach` is a
second skill beside the one a `--plugin-dir` session brings (`devcoach` and `devcoach:devcoach`),
and a cue that says "invoke the `devcoach` skill" loads either: a session meant to test this
checkout's skill then tests the installed copy (seen 2026-12-09, with a pre-2.12 copy that lacked
the rules under test). Run `claude -p` with `--setting-sources project,local` to leave the user
scope out, and check the session's `init` event (`skills`) and the Skill result's "Base directory".

### Trying a build on this computer: the battery, then the lab

`scripts/battery/` (its `README.md` is the full guide, also for an agent asked to "run the
battery"). By hand only, never in the CI. State lives outside the repository, in `~/devcoach-lab`
(`DEVCOACH_LAB`), one folder for all the worktrees; the code under test is the checkout the command
runs from (`DEVCOACH_REPO` names another).

1. `npm run battery -- build`: every format from the code (npm package, plugins + a local
   marketplace, Gemini extension, `.mcpb`, standalone zip). `--bump` raises a `…-test.N` version.
2. `npm run battery -- all`: lint/types/tests, the package from scratch, edge cases, hooks for each
   install method, the lab in a fake home, the app page in a browser, Claude Desktop's wiring, the
   extension. No tokens, and nothing installed here is touched.
3. When the skill, a hook or the pacing changed: `npm run battery -- sessions base paths uses maps
   permissions` (real sessions, SPENDS TOKENS, Haiku unless `--model` says otherwise; `--repeat 3`
   before calling a lone ✗ a defect). Courses, formats or language: `sessions courses config`.
   `base` is the lesson a hook asks for at the prompt and the one the user asks for; `paths` the
   other ways to one (the stop hook where no prime came, a request in Italian, the skill called by
   name); `uses` what the user asks besides (their week, their level, a share, feedback).
   Then `npm run battery -- cost`: what the lessons and declines of that round cost (extra model
   calls, tokens read again, new, written, what stays in the conversation), priced at several
   context sizes, apart for the lessons a hook asked for and the ones nobody did. It spends no
   tokens and prints no word of a conversation; it reads Claude Code's own transcripts too.
   A change to the skill, to a cue or to what an operation answers is measured with it, before
   and after, on the same scenarios.
4. To use it for real: `npm run lab` (macOS) installs the build one way at a time and puts everything
   back. It changes the real configuration, so an agent never picks a menu action without the
   user's yes for that time; `--status` and `--dry-run` are free.
5. What only a person can see (Claude Desktop, Gemini, Codex, Windows) is recorded with
   `npm run battery -- record <area> …`; `~/devcoach-lab/COVERAGE.md` then says what is checked,
   broken, or never tried.

A defect the battery missed becomes a check in `scripts/battery/`. These scripts carry no personal
path, name or date: state a reason, not who found it or when.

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
`.mcpb` + plugin/Gemini zips — `build-plugin-zip.mjs` builds the plugin (the self-contained
bundle + its wiring) once per published flavour, `mcp` (`devcoach`) and `cli` (`devcoach-cli`, the
same file names with that prefix), and packs TWO zips of each: the offline-marketplace layout
`devcoach-plugin-<v>.zip` (root `marketplace.json` + `plugin/`) and the plugin-root layout
`devcoach-plugin-archive-<v>.zip` (what an `archive` marketplace source needs; the first one installs
inert) — and the `marketplace-beta` job pins the **archive** zip of both (archive source + sha256, via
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
trusted publishing, tokenless), `release` (GitHub Release with the `.mcpb`, the Claude
Code plugin zip, the Gemini extension zip, a CycloneDX SBOM and `SHASUMS256.txt`), `homebrew`
(regenerates `Formula/devcoach.rb` in `UltimaPhoenix/homebrew-tap`), `marketplace` (pins the entry
in `UltimaPhoenix/claude-plugins-marketplace` — **an `archive` source too, since 3.0**: it waits
for `release`, downloads that release's `devcoach-plugin-archive-<v>.zip` and pins its URL and
sha256 with `scripts/update-marketplace.mjs`, for `devcoach` and `devcoach-cli` alike; a
`git-subdir` source at the tag would install a plugin with no bundle) and `mcp-registry`. A plain `v*` tag push runs the
same publish/release jobs, plus `scoop` (the bucket) after `release`; the standalone zip joins the
release assets and the canary prerelease (with its own `SHASUMS256.txt`). CI checks run on Node 24 and the `.node-version` (26). The `.mcpb` is
built via `npm run mcpb` (`scripts/build-mcpb.mjs` + `mcpb/manifest.json` + `icon.png`), the same
file in the check job, the canary and the release. **It is not signed**: `mcpb sign` (2.1.2, the
last release) appends its block without counting it in the zip's comment length, Claude Desktop's
strict reader refuses that ("Invalid comment length"; the self-signed 3.0.0 asset did not install,
modelcontextprotocol/mcpb#278), and Claude Desktop never reports a signature as valid anyway
(mcpb#260). The build reads its output with yauzl and fails on a refusal; `tests/mcpb.test.ts`
holds that nothing signs it. The release run also publishes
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
   Gemini extension). The plugin and the extension are built from this checkout (their own
   bundle), so those two show this build. Still pasted in their pages, with the version they
   were captured with: Codex's
   trust screen, and the Claude Desktop page's `doctor` against a real Desktop log (it looks
   for devcoach on that log's PATH, in the capturing machine's real folders).

The release run then deploys both sites itself (`gh workflow run docs.yml --ref main` at the end of
`bump`), so the released docs and `/next/` are rebuilt from the bump commit.
