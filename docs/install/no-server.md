---
title: devcoach with no MCP server
sidebar_label: With no MCP server
description: Set up devcoach in Claude Code, Gemini CLI or Codex CLI without an MCP server. Your agent runs devcoach as a command in its shell, and the lessons, the courses and your data stay the same.
keywords: [devcoach without mcp, devcoach no mcp server, devcoach-cli plugin, devcoach install transport cli, devcoach api]
---

import { Card, Cards } from "@site/src/components/Cards";
import Tabs from "@theme/Tabs";
import TabItem from "@theme/TabItem";

# devcoach with no MCP server

Your agent's hooks pace the lessons as usual, and your agent runs devcoach as a command in its shell
instead of talking to a server. Lessons, courses, sharing, the dashboard and your data are the same.

## Is it for you? {/* #who-its-for */}

Choose it when:

- MCP servers are not allowed where you work,
- you want nothing running beside your agent,
- or you use Codex CLI and do not want to edit its `config.toml`.

**None of these?** Use the [Claude Code plugin](./claude-code-plugin.md) or
[your agent's page](./index.md): you get the same with fewer questions. On Windows, use those too: this
setup is not tested there yet.

## Install {/* #install */}

<Tabs groupId="no-server-route">
<TabItem value="plugin" label="Claude Code, plugin" default>

You need Node.js 24 or newer on the PATH Claude Code is started with, and Claude Code 2.1.163 or newer.

```text title="Type in Claude Code"
/plugin marketplace add UltimaPhoenix/claude-plugins-marketplace
/plugin install devcoach-cli@ultimaphoenix
```

Choose **Install for you (user scope)**, then type **`/devcoach-cli:setup`**. It asks about
[one permission](#permission), then sets up your profile. The other commands are `/devcoach-cli:doctor`,
`:ui`, `:share`, `:import`, `:course` and `:app` (the app itself needs devcoach [in Claude Desktop](#app)).

This plugin does not give you a `devcoach` command in your terminal.

Is the `devcoach` plugin installed? [Uninstall it first](#switch).

</TabItem>
<TabItem value="command" label="With the devcoach command">

You need the `devcoach` command, from [Homebrew](./homebrew.md#install) or [npm](./npx.md#install). Run only
the first line there: the second, `devcoach install`, adds an MCP server. `npx` is not enough: your agent must
find `devcoach` in its shell.

```bash
devcoach install --transport cli            # Claude Code
devcoach install --transport cli --gemini   # Gemini CLI (beta)
devcoach install --transport cli --codex    # Codex CLI (beta): then trust its hooks
```

In Claude Code it asks about [one permission](#permission). Gemini CLI and Codex CLI share one copy of
the devcoach skill: if you use both, set them up in one run, with `--gemini --codex`.

Then say *set up devcoach*, or let it ask you after your first task. In Claude Code the lesson card is a
plain quote here; the plugin draws it in teal.

</TabItem>
</Tabs>

## The one permission, in Claude Code {/* #permission */}

Claude Code asks you before it runs a command that no rule allows.

- **With the `devcoach` command:**
  The installer asks whether to add one rule, `Bash(devcoach api *)`. Type `y`: Enter means no.
- **With the `devcoach-cli` plugin**, `/devcoach-cli:setup` offers the rule, `Bash(devcoach-cli api *)`.
  Say yes, then confirm the command Claude Code shows you.

**What the rule allows.**
It lets your agent run every coaching command, deleting a lesson included, and no other `devcoach` command.

With the rule, Claude Code runs devcoach's commands without asking you each time:

- When there is nothing to teach, you see nothing.
- Your answer under a lesson is saved without a question.
- Say yes when it asks whether to open a course, and the course opens.

**Said no?** Claude Code asks you at those moments. To add the rule later, run `devcoach allow-api`, or
`/devcoach-cli:setup` with the plugin.

**Gemini CLI and Codex CLI** ask in their own way: allow `devcoach api` when they do.

## Check it worked {/* #check-it-worked */}

Run `devcoach doctor`, or type `/devcoach-cli:doctor` with the plugin. Under your agent, one line says *no
MCP server*. `devcoach doctor` calls this setup *CLI setup*.

**You're set.** When a lesson is due after a task, it comes by itself:
[Coaching in your agent](../usage/coaching.md).

## What it does not have {/* #limits */}

| Not here | Because |
|---|---|
| **Claude Desktop's chat**, and its lesson card | Claude Desktop reaches devcoach through a server only |
| **Cursor, Windsurf, Cline, Continue, Zed** | devcoach has no hooks there, only its server's tools |

You can use both on one computer: the [extension](./claude-desktop.md) in Claude Desktop and this setup in
Claude Code. They share your lessons.

## Your own app, with this setup {/* #app */}

You can have [your own app](../usage/app.md). It runs in Claude Desktop and reads devcoach through a server
**there**, whatever Claude Code uses. So connect the devcoach you have to Claude Desktop too, and leave
Claude Code as it is:

| You installed | Connect it to Claude Desktop with |
|---|---|
| **The `devcoach-cli` plugin** | `/devcoach-cli:app connect` in Claude Code, then restart Claude Desktop. Nothing is downloaded |
| **The `devcoach` command** | `devcoach install --claude-desktop`, then restart Claude Desktop |

Neither adds a server to Claude Code: `devcoach doctor` still says *CLI setup: no MCP server*. Then ask for
the app, with `/devcoach-cli:app` or *make me a devcoach app*. The coach looks at Claude Desktop first and
says what is missing.

If your organization allows no local MCP server in Claude Desktop either, the app cannot work there. The
[dashboard](../usage/web-ui.md) shows everything the app does.

## Switch {/* #switch */}

Each agent has one setup at a time. Your lessons stay as they are.

- **From the server to this one:** run the command of [Install](#install) again. It also removes the
  server an earlier `devcoach install` added to that agent. The one in Claude Desktop stays: to take it out,
  run `devcoach uninstall --claude-desktop`.
- **Back to the server:** `devcoach install --claude-code --transport mcp`. It also removes the permission
  rule. For Gemini CLI or Codex CLI, use `--gemini` or `--codex`, and both together if you have both.
- **With the plugins:** uninstall one, then install the other. With both on, every turn counts twice.

```text title="Type in Claude Code"
/plugin uninstall devcoach@ultimaphoenix
/plugin install devcoach-cli@ultimaphoenix
```

After you update the `devcoach` command, run `devcoach install` again as usual: each agent keeps its setup.

## Remove {/* #remove */}

- **The command's setup:** `devcoach uninstall --claude-code` (or `--gemini`, `--codex`). It removes the
  hooks, the devcoach skill and the rule.
- **The plugin:** first ask Claude to run `devcoach-cli allow-api --remove`, which takes the rule back. Then
  `/plugin uninstall devcoach-cli@ultimaphoenix`.

Your lessons, profile, notebook and courses stay in `~/.devcoach/`.

## If it doesn't work {/* #if-it-doesnt-work */}

| What you see | What to do |
|---|---|
| `devcoach` is not on this shell's PATH | Install the command with [Homebrew](./homebrew.md) or [npm](./npx.md), then run the install again |
| The `devcoach` on this shell's PATH has no `api` command | An older devcoach comes first on your PATH: upgrade or remove it |
| Claude Code asks before every devcoach command, or refuses it | Add [the rule](#permission) |
| `both setups are wired` in `devcoach doctor` | Run the command that line names: it removes the server. For Gemini CLI or Codex CLI, `devcoach install` with its flag |
| `2 devcoach plugins enabled` in `devcoach doctor` | Keep one, in `/plugin` |

Anything else: [Troubleshooting](../troubleshooting.md).

<Cards>
  <Card label="Next" title="Coaching in your agent" to="/usage/coaching">
    Your profile and your first lesson.
  </Card>
</Cards>
