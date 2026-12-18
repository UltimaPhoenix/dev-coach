---
title: Installation
sidebar_label: Choose your setup
description: Pick the agent you work in and install devcoach for it. Claude Code with the plugin, Claude Desktop with the extension, Gemini CLI, Codex CLI, Cursor and other MCP agents, and the devcoach command for your terminal.
keywords: [install devcoach, devcoach Claude Code plugin, devcoach Claude Desktop extension, devcoach homebrew, devcoach windows, devcoach npm, Gemini CLI, Codex CLI, Cursor MCP server]
---

# Installation

import Link from "@docusaurus/Link";
import { Card, Cards } from "@site/src/components/Cards";
import Matrix, { Legend, No, Note, Notes, Partly, Ref, Yes } from "@site/src/components/Matrix";

devcoach runs on your computer, next to the AI agent you work in. Pick your agent and follow its page.

## Where do you work with your agent? {/* #which-agent-do-you-use */}

**Automatic lessons** come by themselves, when your agent finishes a task and a lesson is due. In the
other agents you ask for a lesson when you want one.

<Cards columns={3}>
  <Card label="Automatic lessons" title="Claude Code" to="/install/claude-code-plugin">
    The **plugin**: two lines typed in Claude Code. Needs Node.js 24 or newer.
  </Card>
  <Card label="When you ask" title="Claude Desktop" to="/install/claude-desktop">
    The **extension** *(beta)*: download one file and double-click it. Nothing else to install.
  </Card>
  <Card label="Automatic lessons · beta" title="Gemini CLI" to="/install/gemini-cli">
    Get the `devcoach` command (below), then run `devcoach install --gemini`.
  </Card>
  <Card label="Automatic lessons · beta" title="Codex CLI" to="/install/codex">
    Get the `devcoach` command (below), run `devcoach install --codex`, then trust its hooks.
  </Card>
  <Card label="When you ask" title="Cursor and other MCP agents" to="/install/other-agents">
    Cursor, Windsurf, Cline, Continue, Zed: one entry in the agent's settings. Needs Node.js 24 or newer.
  </Card>
  <Card label="Not supported" title="claude.ai in the browser" to="#claude-ai-web">
    It cannot reach devcoach on your computer. Use Claude Desktop.
  </Card>
</Cards>

**Two agents on one computer?** Set up each one its own way: they share your lessons.

## Want the `devcoach` command too? {/* #want-the-devcoach-command-too */}

It is devcoach in your terminal: it opens the [dashboard](../usage/web-ui.md), lists your lessons and
makes backups ([Command line](../usage/cli.md)). Claude Code and Claude Desktop do not need it. Gemini
CLI and Codex CLI do.

<Link id="compare-the-methods" style={{ display: "block", scrollMarginTop: "calc(var(--ifm-navbar-height) + 0.5rem)" }} />

<Cards columns={3}>
  <Card label="macOS · Linux" title="Homebrew" to="/install/homebrew">
    One `brew install` line. It brings Node.js.
  </Card>
  <Card label="Windows · beta" title="PowerShell or Scoop" to="/install/windows">
    One line in PowerShell. It brings its own Node.js.
  </Card>
  <Card label="Any system" title="npm" to="/install/npx">
    One `npm install` line, with your own Node.js 24 or newer.
  </Card>
</Cards>

Then `devcoach install` connects Claude Code and Claude Desktop. It skips the one that already has the
plugin or the extension.

**Claude Code on Windows, without Node.js 24?** Install it (`winget install OpenJS.NodeJS.LTS`) and use
the plugin, or run the PowerShell line and let it connect Claude Code.

- **Already have an older devcoach?** [Upgrade from devcoach 2 to 3](./upgrade.md).
- **No MCP server allowed on your computer, or none wanted?**
  [devcoach with no MCP server](./no-server.md).

## What each agent gets {/* #what-each-agent-gets */}

In all of them you can ask in the chat: for a lesson, for what you learned this week, for a backup.
The rest depends on the agent:

<Matrix label="What each agent gets" minWidth={42}>

| Agent | Lessons | The lesson card | Coaching rules | Courses | Your own app *(experimental)* |
|---|---|---|---|---|---|
| **Claude Code** · plugin *(recommended)* | <Yes>Automatic</Yes> | <Yes>Drawn in teal (Claude Code 2.1.287 or newer)</Yes> | <Yes>In the plugin</Yes> | <Yes>Yes</Yes> | <Partly>You build it here<Ref n={3} to="app" /></Partly> |
| **Claude Code** · `devcoach install` | <Yes>Automatic</Yes> | <Partly>Plain quote</Partly> | <Partly>A copy<Ref n={1} to="copy" /></Partly> | <Yes>Yes</Yes> | <Partly>You build it here<Ref n={3} to="app" /></Partly> |
| **Claude Desktop** | <No>When you ask</No> | <Yes>devcoach's own card</Yes> | <Partly>A tool or a prompt<Ref n={2} to="rules" /></Partly> | <Partly>Read them in the dashboard</Partly> | <Yes>Runs here<Ref n={3} to="app" /></Yes> |
| **Gemini CLI** *(beta)* | <Yes>Automatic</Yes> | <Partly>Plain quote</Partly> | <Partly>A copy<Ref n={1} to="copy" />, or in the extension; Gemini asks you to allow it</Partly> | <Yes>Yes</Yes> | <No>No</No> |
| **Codex CLI** *(beta)* | <Yes>Automatic, once you trust the hooks</Yes> | <Partly>Plain quote</Partly> | <Partly>A copy<Ref n={1} to="copy" /></Partly> | <Yes>Yes</Yes> | <No>No</No> |
| **Other MCP agents** | <No>When you ask</No> | <Partly>Plain quote</Partly> | <Partly>A tool or a prompt<Ref n={2} to="rules" /></Partly> | <Partly>Where the agent can write a file</Partly> | <No>No</No> |

</Matrix>

<Notes>
<Legend />
<Note n={1} id="copy">`devcoach install` copies the devcoach skill, the coaching rules your agent follows. Run it again after each upgrade; `devcoach doctor` says when the copy is out of date.</Note>
<Note n={2} id="rules">The agent reads the same rules with the `get_skill` tool, or from the **devcoach_instructions** prompt if you add it to the chat.</Note>
<Note n={3} id="app">[Your own app](../usage/app.md) runs in Claude Desktop and needs devcoach installed there, as its MCP server: the extension, or `devcoach install --claude-desktop`. The plugin in Claude Code alone is not enough, whichever way Claude Code is set up.</Note>
</Notes>

## claude.ai in the browser {/* #claude-ai-web */}

devcoach does not work on claude.ai in the browser. It runs on your computer and keeps your data there,
and claude.ai connects only to servers it reaches over the internet
([why devcoach stays local](../reference/privacy.md#why-it-cant-be-a-hosted--remote-connector)). Use
[Claude Desktop](./claude-desktop.md) or [Claude Code](./claude-code-plugin.md) instead.

<Cards>
  <Card label="Next" title="Coaching in your agent" to="/usage/coaching">
    Once installed: your profile and your first lesson.
  </Card>
</Cards>
