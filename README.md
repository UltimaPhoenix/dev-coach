# devcoach

<div align="center">

<a href="https://ultimaphoenix.github.io/dev-coach/"><img src="website/static/img/og-card.jpg" alt="devcoach. Learn from the code your AI writes. Tailored to you. After the task, at your pace. No account, no telemetry. Free and open source." width="760"></a>

[![npm](https://img.shields.io/npm/v/devcoach?logo=npm)](https://www.npmjs.com/package/devcoach)
[![CI](https://github.com/UltimaPhoenix/dev-coach/actions/workflows/ci.yml/badge.svg?branch=develop)](https://github.com/UltimaPhoenix/dev-coach/actions/workflows/ci.yml?query=branch%3Adevelop)
[![Quality Gate](https://sonarcloud.io/api/project_badges/measure?project=UltimaPhoenix_dev-coach&metric=alert_status)](https://sonarcloud.io/summary/new_code?id=UltimaPhoenix_dev-coach)
[![Coverage](https://sonarcloud.io/api/project_badges/measure?project=UltimaPhoenix_dev-coach&metric=coverage)](https://sonarcloud.io/summary/new_code?id=UltimaPhoenix_dev-coach)
[![Node](https://img.shields.io/badge/node-%E2%89%A524-brightgreen?logo=node.js)](https://nodejs.org/)
[![Docs](https://img.shields.io/badge/docs-GitHub%20Pages-purple)](https://ultimaphoenix.github.io/dev-coach/)
[![License](https://img.shields.io/badge/license-AGPL%203.0-blue)](https://github.com/UltimaPhoenix/dev-coach/blob/main/LICENSE)

**[Documentation](https://ultimaphoenix.github.io/dev-coach/)** · [Install](https://ultimaphoenix.github.io/dev-coach/install) · [How it works](https://ultimaphoenix.github.io/dev-coach/how-it-works) · [Why devcoach](https://ultimaphoenix.github.io/dev-coach/why) · [FAQ](https://ultimaphoenix.github.io/dev-coach/faq)

</div>

AI agents now write much of our code, which makes it easy to ship more while understanding less.
devcoach has your agent teach you one short lesson on something its last task touched and you don't
know yet, pitched at your level. In Claude Code, Gemini CLI and Codex CLI a lesson comes by itself when
one is due; in Claude Desktop, Cursor and other agents you ask for one. Free, open source and local: no
account, no telemetry.

**Install in Claude Code** (needs Node.js 24 or newer). Type both lines in Claude Code:

```text
/plugin marketplace add UltimaPhoenix/claude-plugins-marketplace
/plugin install devcoach@ultimaphoenix
```

You use another agent? [Find yours](#install).

<p align="center">
  <img src="docs/screenshots/lesson-loop.gif" alt="A Claude Code session: the agent adds a Redis cache, then devcoach appends a short lesson on cache stampedes and the developer answers with one key" width="640">
</p>

## Install

One way for each agent. Find yours:

| You use | Do this | Lessons come |
|---|---|---|
| **[Claude Code](https://ultimaphoenix.github.io/dev-coach/install/claude-code-plugin)** | The plugin: the two lines above | By themselves |
| **[Claude Desktop](https://ultimaphoenix.github.io/dev-coach/install/claude-desktop)** | The extension *(beta)*: download `devcoach-<version>.mcpb` from the [latest release](https://github.com/UltimaPhoenix/dev-coach/releases/latest) and double-click it | When you ask |
| **[Gemini CLI](https://ultimaphoenix.github.io/dev-coach/install/gemini-cli)** *(beta)* | Get the `devcoach` command (below), then run `devcoach install --gemini` | By themselves |
| **[Codex CLI](https://ultimaphoenix.github.io/dev-coach/install/codex)** *(beta)* | Get the `devcoach` command (below), run `devcoach install --codex`, then trust its hooks in Codex | By themselves |
| **[Cursor, Windsurf, Cline, Continue, Zed](https://ultimaphoenix.github.io/dev-coach/install/other-agents)** | Add one entry to the agent's MCP settings: it runs `npx -y devcoach mcp` | When you ask |
| **claude.ai in the browser** | [Not supported](https://ultimaphoenix.github.io/dev-coach/install#claude-ai-web): it cannot reach devcoach on your computer. Use Claude Desktop | |

Where you ask for lessons, say *set up devcoach* once, then *teach me something from what we just did*.
Agents on one computer share the same profile and lessons.

### The `devcoach` command

Gemini CLI and Codex CLI need it (Gemini's [extension](https://ultimaphoenix.github.io/dev-coach/install/gemini-cli#or-the-gemini-extension) does
without). Claude Code and Claude Desktop do not.

**macOS, Linux**: [Homebrew](https://ultimaphoenix.github.io/dev-coach/install/homebrew), which brings Node.js:

```bash
brew install UltimaPhoenix/tap/devcoach
```

With your own Node.js 24 or newer, `npm install -g devcoach` does the same ([npm](https://ultimaphoenix.github.io/dev-coach/install/npx)).

**Windows** *(beta)*: [one PowerShell line](https://ultimaphoenix.github.io/dev-coach/install/windows), which brings its own Node.js and
connects Claude Code and Claude Desktop (or use [Scoop](https://ultimaphoenix.github.io/dev-coach/install/windows#scoop)):

```powershell
irm https://ultimaphoenix.github.io/dev-coach/install.ps1 | iex
```

Already have an older devcoach? → [Upgrade an older install](https://ultimaphoenix.github.io/dev-coach/install/upgrade)

## What happens next

1. **One question to start.** After your first task, devcoach asks how to build your profile:
   Automatic (recommended), Automatic (Deep), Guided, or Import backup. Automatic reads your local
   Claude Code history (projects, their files and activity; never what you typed) and asks nothing
   more. → [Onboarding](https://ultimaphoenix.github.io/dev-coach/usage/coaching#onboarding)
2. **A lesson when one is due.** The pace is yours to set. By default devcoach looks for a lesson
   about every 10 interactions in a chat session and teaches at most 2 a day, at least 4 hours apart,
   never while Claude Code or Codex CLI is in plan mode. → [Configuration](https://ultimaphoenix.github.io/dev-coach/reference/configuration)
3. **One key to answer.** `y` knew it (on a lesson above your level, that topic goes up a point) ·
   `u` understood (no change) · `n` couldn't follow (the lesson becomes the seed of a step-by-step
   [course](https://ultimaphoenix.github.io/dev-coach/usage/courses), which the coach offers once).
   → [The feedback loop](https://ultimaphoenix.github.io/dev-coach/usage/coaching#the-feedback-loop)

Look back at your lessons, your knowledge map and your courses in the local web dashboard
(`devcoach ui`, or `/devcoach:ui` with the plugin) or the
[command line](https://ultimaphoenix.github.io/dev-coach/usage/cli), and
[share a lesson](https://ultimaphoenix.github.io/dev-coach/usage/sharing) with a teammate as text, a
link or a file.

<p>
<a href="https://ultimaphoenix.github.io/dev-coach/#see-it">
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="https://raw.githubusercontent.com/UltimaPhoenix/dev-coach/main/docs/screenshots/lessons-light.png">
    <img src="https://raw.githubusercontent.com/UltimaPhoenix/dev-coach/main/docs/screenshots/lessons-dark.png" alt="The devcoach web dashboard: the lesson history, with each lesson's date, topic, title, level, categories and your answer">
  </picture>
</a>
</p>

**Local by design.** Your coaching data lives in `~/.devcoach/`: a SQLite database, your coaching
notebook and your course files. No account, no telemetry, no update check. It leaves your machine
only when you share a lesson, publish a course, or ask Claude inside your own devcoach app; as in any
session, what your agent reads from devcoach becomes part of its conversation with its model.
→ [Privacy & security](https://ultimaphoenix.github.io/dev-coach/reference/privacy)

## Documentation

The guides live at **[ultimaphoenix.github.io/dev-coach](https://ultimaphoenix.github.io/dev-coach/)**:

- **[Why devcoach](https://ultimaphoenix.github.io/dev-coach/why)** · **[How it works](https://ultimaphoenix.github.io/dev-coach/how-it-works)**: the coaching loop, how a lesson is chosen and how deep it goes
- **[Install](https://ultimaphoenix.github.io/dev-coach/install)**: agent by agent, and what each one gets
- **[Coaching in your agent](https://ultimaphoenix.github.io/dev-coach/usage/coaching)**: onboarding, your first lesson, the feedback loop, what to expect
- **[Courses](https://ultimaphoenix.github.io/dev-coach/usage/courses)** · **[Sharing lessons](https://ultimaphoenix.github.io/dev-coach/usage/sharing)** · **[Web dashboard](https://ultimaphoenix.github.io/dev-coach/usage/web-ui)** · **[Your own app](https://ultimaphoenix.github.io/dev-coach/usage/app)** *(experimental)* · **[Command line (CLI)](https://ultimaphoenix.github.io/dev-coach/usage/cli)**
- **[Configuration](https://ultimaphoenix.github.io/dev-coach/reference/configuration)**: the settings, the pacing rules, environment variables
- **[Your data](https://ultimaphoenix.github.io/dev-coach/reference/data)** · **[Privacy & security](https://ultimaphoenix.github.io/dev-coach/reference/privacy)** · **[MCP server reference](https://ultimaphoenix.github.io/dev-coach/reference/mcp-server)**
- **[Troubleshooting](https://ultimaphoenix.github.io/dev-coach/troubleshooting)**: `devcoach doctor`, common errors, known limitations, uninstalling
- **[FAQ](https://ultimaphoenix.github.io/dev-coach/faq)** · **[Glossary](https://ultimaphoenix.github.io/dev-coach/glossary)** · **[Vision & roadmap](https://ultimaphoenix.github.io/dev-coach/vision)**: free, local, not commercialized; ideas we're exploring next

## Community & contributing

- **Star the repo** to help others find it
- **[GitHub Issues](https://github.com/UltimaPhoenix/dev-coach/issues)**: feature requests, feedback and questions
- **[CONTRIBUTING.md](https://github.com/UltimaPhoenix/dev-coach/blob/main/CONTRIBUTING.md)**: quick start, architecture rules, testing, branches and releases

Built on the official [Model Context Protocol TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk), Node's embedded `node:sqlite`, [Hono](https://hono.dev) (web dashboard), and [Commander](https://github.com/tj/commander.js) (CLI).

## License

Copyright (C) 2026 [UltimaPhoenix](https://github.com/UltimaPhoenix)

devcoach is licensed under the [GNU Affero General Public License v3.0](https://github.com/UltimaPhoenix/dev-coach/blob/main/LICENSE) (`AGPL-3.0-only`).
You may use, modify, and distribute it — **provided that any modified version you distribute, or run
as a network service, is also released as open source under the AGPL**. There is **no commercial
license on offer today**; if you need to embed devcoach in a closed-source product,
[open an issue](https://github.com/UltimaPhoenix/dev-coach/issues) and ask.

> **devcoach is and stays 100% free** to download, install, and use — for everyone, forever, including
> at work and on commercial projects. **Using devcoach does not put your code under the AGPL**: it runs
> as a separate process over stdio/MCP, so your own projects keep whatever license you choose.
> Examples and the details: **[License & commercial use](https://ultimaphoenix.github.io/dev-coach/reference/license)**.
