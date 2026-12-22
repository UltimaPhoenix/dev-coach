---
title: Claude Code plugin
sidebar_label: Claude Code plugin
description: Install devcoach in Claude Code with two lines. The plugin brings the MCP server, the two hooks that cue lessons, the devcoach skill, the dashboard and seven slash commands.
keywords: [devcoach claude code plugin, claude code marketplace, claude code mcp server, claude code hooks, claude code skills]
---

import Link from "@docusaurus/Link";
import { Card, Cards } from "@site/src/components/Cards";
import FileTree from "@site/src/components/FileTree";
import RefTable from "@site/src/components/RefTable";
import Terminal from "@site/src/components/Terminal";
import cli from "@site/src/data/cli-output.json";

# Claude Code plugin

<Link id="what-you-get-here" style={{ display: "block", scrollMarginTop: "calc(var(--ifm-navbar-height) + 0.5rem)" }} />

The plugin is all of devcoach for Claude Code: lessons that come by themselves after a task, courses,
the [dashboard](../usage/web-ui.md) and seven [slash commands](#the-cli-next-to-the-plugin). It holds
devcoach itself and downloads nothing when it runs.

## You need

- **Node.js 24 or newer** on the PATH Claude Code is started with. `node --version` shows yours. To
  install it: `brew install node` on macOS, `winget install OpenJS.NodeJS.LTS` on Windows.
- **Claude Code 2.1.163 or newer, on this computer.** Cloud sessions (claude.ai/code) do not load
  your plugins.

## Install

:::warning[Did you run `devcoach install` on this computer?]

Then Claude Code already has devcoach. Run `devcoach uninstall --claude-code` first, or every turn counts
twice ([more](./upgrade.md#twice)). The `devcoach` command and Claude Desktop stay as they are.

:::

```text title="Type in Claude Code"
/plugin marketplace add UltimaPhoenix/claude-plugins-marketplace
/plugin install devcoach@ultimaphoenix
```

Claude Code opens its plugin panel on devcoach. Choose **Install for you (user scope)**: devcoach then
works in all your projects, and its own check finds it. No restart is needed. If Claude Code leaves
devcoach pending, run `/reload-plugins --force` or start a new session.

<details id="beta-channel">
<summary>Want the beta channel?</summary>

It gives you each change before it is released, and it may break. It has its own marketplace:

```text title="Type in Claude Code"
/plugin marketplace add UltimaPhoenix/claude-plugins-marketplace-beta
/plugin install devcoach@ultimaphoenix-beta
```

**Enable one channel at a time.** Both carry the same server, hooks and commands: turn
`devcoach@ultimaphoenix` off in `/plugin` while the beta is on. `/devcoach:doctor` warns when both are
enabled.

**The beta may upgrade your lessons' database.** An older devcoach on the same computer, such as a
Homebrew or npm command, can then read it but not write to it
([two versions, one database](../reference/data.md#two-versions)).

The notes of the [`next` prerelease](https://github.com/UltimaPhoenix/dev-coach/releases/tag/next) say
which commit the beta was built from.

</details>

<details>
<summary>Installing from a downloaded zip?</summary>

Download `devcoach-plugin-<version>.zip` from the
[GitHub Releases](https://github.com/UltimaPhoenix/dev-coach/releases), unzip it, then point Claude
Code at the folder:

```text title="Type in Claude Code"
/plugin marketplace add /path/to/unzipped-folder
/plugin install devcoach@devcoach
```

Claude Code runs the plugin from that folder, so keep it. To update, unzip the next release into the
same folder and run `/reload-plugins`.

</details>

## Check it worked

Type **`/devcoach:setup`** in Claude Code. It checks that devcoach is running, then sets up your profile.
**`/devcoach:doctor`** shows the whole report at any time; so does `npx -y devcoach doctor` in a terminal.

<Terminal
  command="node …/dist/bin.js doctor"
  output={cli.doctorPlugin}
  caption="The report right after install, home shown as ~. Here the plugin's own copy of devcoach prints it in a terminal."
/>

## First run

`/devcoach:setup` asks how to build your profile: **Automatic** (recommended), **Automatic (Deep)**,
**Guided** or **Import backup**. If you skip it, devcoach asks after your first task.
`/devcoach:setup redo` builds the profile again from scratch.

From then on, when Claude finishes a task and a lesson is due, devcoach teaches one short lesson on
something that task touched. The pace is yours to set:
[Coaching in your agent](../usage/coaching.md).

**You're set.** The rest of this page is for later: [slash commands](#the-cli-next-to-the-plugin),
[updating](#updating), [removing](#remove) and [fixes](#troubleshooting).

## Slash commands {/* #the-cli-next-to-the-plugin */}

You can also ask in words: *open the devcoach dashboard*, *back up devcoach to ~/devcoach-backup.zip*.

<RefTable>

| Command | What it does |
|---|---|
| `/devcoach:setup` | Checks that devcoach is running and sets up your profile. |
| `/devcoach:doctor` | Says what is wrong, or why no lesson has come. |
| `/devcoach:ui` | Opens the [dashboard](../usage/web-ui.md); `/devcoach:ui stop` stops it. |
| `/devcoach:share` | [Shares a lesson](../usage/sharing.md): the last one, or *about* a topic. |
| `/devcoach:import` | Saves a lesson someone shared with you. |
| `/devcoach:course` | Starts or continues a step-by-step [course](../usage/courses.md). |
| `/devcoach:app` | Builds [your own app](../usage/app.md) *(experimental)*. The app reads devcoach through Claude Desktop: `/devcoach:app connect` connects the plugin's own copy to it. |

</RefTable>

**In a terminal.** The plugin adds no `devcoach` command. Put `npx -y` in front of any
[command](../usage/cli.md), as in `npx -y devcoach stats`, or install the command with
[Homebrew](./homebrew.md), [npm](./npx.md) or on [Windows](./windows.md). `devcoach install` sees the
plugin and leaves Claude Code alone.

## What it set up

<FileTree
  root="~/"
  items={[
    { name: ".claude/plugins/cache/ultimaphoenix/devcoach/<version>/", note: "the plugin: the server, the two hooks, the devcoach skill and the slash commands" },
    { name: ".devcoach/", note: "your lessons, profile, notebook and courses. Kept when you update or remove the plugin" },
  ]}
  caption="Where the plugin and your data live."
/>

The hooks are two calls to devcoach's own server, so no process starts on a turn
([How it works](../how-it-works.md)).

## Update {/* #updating */}

- **Let Claude Code do it:** `/plugin` → **Marketplaces** → `ultimaphoenix` → turn auto-update on. It is
  off at first. Claude Code then updates devcoach after a session starts and tells you to run
  `/reload-plugins`.
- **Update now:** `/plugin` → **Installed** → devcoach → **Update now**, then `/reload-plugins`. From a
  terminal: `claude plugin update devcoach@ultimaphoenix`.

Coming from an older devcoach, or from the `UltimaPhoenix/dev-coach` marketplace?
[Upgrade from devcoach 2 to 3](./upgrade.md#plugin).

## Remove

```text title="Type in Claude Code"
/plugin uninstall devcoach@ultimaphoenix
```

If you connected the plugin to Claude Desktop for [your own app](../usage/app.md), run
`npx -y devcoach uninstall --claude-desktop` too: it takes that entry away.

Your lessons, profile, notebook and courses stay in `~/.devcoach/`. To delete them too, back up first if
you might come back (`npx -y devcoach backup`), then run this; it asks before deleting:

```bash
npx -y devcoach uninstall --claude-code --data
```

## If it doesn't work {/* #troubleshooting */}

### `plugin:devcoach:devcoach` failed to connect to MCP server

Claude Code could not start devcoach. The plugin says so when the session starts, *🎓 devcoach is not
running. … Run /devcoach:doctor.*, and Claude Code shows a hook error on each turn until it runs. Your
work is not blocked. Type **`/devcoach:doctor`**: it then runs devcoach's own check in the shell, and
Claude Code may ask you first.

| What it shows | Fix |
|---|---|
| `node` was not found | Install Node.js 24 or newer, then restart Claude Code |
| `devcoach <version> needs Node 24 or newer … this is Node 22.x at …` | The same. With a version manager, make 24 the **default**: Claude Code uses the `node` on its own PATH, not the one your terminal picked |
| The report, with no line about Node | Open `/mcp`, choose `plugin:devcoach:devcoach`, reconnect it and read the error shown there |

Still stuck? Uninstall the plugin and install it again: your lessons are not touched. Anything else:
[Troubleshooting](../troubleshooting.md).

Are MCP servers not allowed where you work? Use [devcoach with no MCP server](./no-server.md).

### Coaching never starts

Run `/devcoach:doctor`: the report ends with a **Verdict**, whether the next turn would bring a lesson
and why. *No database yet*, or *onboarding not complete*? You have no profile: run
`/devcoach:setup`. The pace is quiet on purpose: by default one cue about every 10 interactions in a chat, at most
2 lessons a day, at least 4 hours apart. Each one is a [setting](../reference/configuration.md#settings).

<Cards>
  <Card label="Next" title="Coaching in your agent" to="/usage/coaching">
    Your profile and your first lesson.
  </Card>
</Cards>
