---
title: Upgrade from devcoach 2 to 3
sidebar_label: Upgrade from 2 to 3
description: "Moving from devcoach 2 to 3: what changed, the one or two commands for the way you installed it, and how to go back. Your lessons, knowledge map and settings stay."
keywords: [devcoach 3, migration guide, upgrade devcoach, update devcoach, breaking changes, devcoach registered TWICE, brew upgrade devcoach, update claude code plugin, npx devcoach install]
---

import { Card, Cards } from "@site/src/components/Cards";

# Upgrade from devcoach 2 to 3

You already have devcoach 2. Version 3 changes how devcoach is installed and how your agent reaches it.
Read [what changed](#what-changed), then find [your case](#find-your-case): each one takes one or two
commands.

**What stays.** Your lessons, knowledge map, settings, notebook and courses are in `~/.devcoach/`, apart
from the program. Nothing on this page touches them. If you want a backup first, run `devcoach backup`
(`npx -y devcoach backup` without the command).

## What changed {/* #what-changed */}

| In devcoach 2 | In devcoach 3 | What you do |
|---|---|---|
| **The plugin** downloaded devcoach from npm the first time it started | It holds devcoach itself and starts at once. It still needs Node.js 24 or newer | [Update it](#plugin) |
| **Its hooks** started a program on every turn | They are two calls on devcoach's own server | Nothing. If the server is down, Claude Code shows a hook error on each turn: type `/devcoach:doctor` |
| **A lesson as a turn ends** came with *"Stop hook error occurred"* | It comes with no error | Use Claude Code 2.1.163 or newer. An older one loses that lesson |
| **`devcoach install`** beside the plugin added a second server and a second pair of hooks | It leaves Claude Code to the plugin | [Remove what the older one left](#twice) |
| **The plugin from `UltimaPhoenix/dev-coach`** worked | It does not run | [Move to the marketplace](#old-marketplace) |
| **One setup**: an MCP server | Two: an MCP server, or [no server at all](./no-server.md) | Nothing. Enable one devcoach plugin at a time |
| **A number out of range** was stored | It is refused, with the range it accepts | In a script, stop the lesson cues with `devcoach set nudge off`, not with `max_per_day 0` |
| **25 tools** for your agent | 35. None was removed or renamed | Nothing |
| **`DEVCOACH_RUNTIME_DIR` and `DEVCOACH_RUNTIME_SPEC`** moved what the plugin downloaded | They are gone, with the download | Take them out of your scripts |

**New in 3**, with nothing to migrate: `/devcoach:doctor` in Claude Code, [your own app](../usage/app.md),
and [`devcoach api`](../usage/cli.md) for scripts and agents. The full list is on
[What's new](../news.md).

## Find your case {/* #find-your-case */}

More than one row can be yours. Do each of them.

| You have | Do this |
|---|---|
| **The Claude Code plugin** | `/plugin` → **Installed** → devcoach → **Update now**, then `/reload-plugins` ([more](#plugin)) |
| **The plugin, and you ran `devcoach install` too** | `npx -y devcoach uninstall --claude-code` ([why](#twice)) |
| **The plugin from `UltimaPhoenix/dev-coach`** | Move to the current marketplace ([four lines](#old-marketplace)) |
| **Homebrew, npm or Windows** | Upgrade it, then `devcoach install` ([commands](#commands)) |
| **Homebrew, npm or Windows, and you want the plugin** | `devcoach uninstall --claude-code`, then [install the plugin](./claude-code-plugin.md#install). The command stays |
| **`npx -y devcoach install`** | Move to the plugin, or install the command ([how](#npx)) |
| **The Claude Desktop extension** | Install the new file ([more](#desktop)) |
| **The Gemini CLI extension** | Unzip the new release into the same folder, then `gemini extensions update devcoach` ([more](#gemini)) |
| **The beta plugin** | Update it as the first row says, and keep one channel on ([more](#beta)) |

Not sure? Run `npx -y devcoach doctor` in a terminal and read **Claude Code wiring**: it names
`devcoach@ultimaphoenix` for the plugin, `…/bin/devcoach` for Homebrew or npm, `npx -y devcoach` for npx.

### The Claude Code plugin {/* #plugin */}

From a terminal it is `claude plugin update devcoach@ultimaphoenix`. Then restart the other Claude Code
sessions you have open: they still run the older plugin. The folder
`~/.claude/plugins/data/devcoach-ultimaphoenix/` is no longer used, so you can delete it.

### The plugin and `devcoach install` {/* #twice */}

An older `devcoach install` can leave a second server, a second pair of hooks and a second skill beside the
plugin. Every turn then counts twice and Claude sees each tool twice. This removes them, and leaves the
plugin, Claude Desktop and your data alone:

```bash
npx -y devcoach uninstall --claude-code
```

You can keep the `devcoach` command: `devcoach install` sees the plugin and leaves Claude Code alone.

### The plugin from `UltimaPhoenix/dev-coach` {/* #old-marketplace */}

That marketplace no longer gives a plugin that runs. Move over once:

```text title="Type in Claude Code"
/plugin uninstall devcoach@devcoach
/plugin marketplace remove devcoach
/plugin marketplace add UltimaPhoenix/claude-plugins-marketplace
/plugin install devcoach@ultimaphoenix
```

### Homebrew, npm or Windows {/* #commands */}

```bash
brew upgrade devcoach        # Homebrew
npm install -g devcoach      # npm
scoop update devcoach        # Windows, with Scoop
```

Then run `devcoach install`: it updates the hooks and the devcoach skill. For Gemini CLI and Codex CLI, run
`devcoach install --gemini` and `devcoach install --codex`. On Windows without Scoop, run the
[PowerShell line](./windows.md#updating) again: it does both steps.

### npx {/* #npx */}

Through npx every start asks npm first, and without a network no lesson comes. Either take devcoach out of
Claude Code and [install the plugin](./claude-code-plugin.md#install):

```bash
npx -y devcoach uninstall --claude-code
```

Or install the command and point Claude Code and Claude Desktop at it. Without `--force` they keep npx:

```bash
npm install -g devcoach
devcoach install --force
```

For Gemini CLI or Codex CLI, run the second line again with `--gemini` or `--codex`.

### The Claude Desktop extension {/* #desktop */}

Download the new `.mcpb` and install it [as you did the first time](./claude-desktop.md#install). If
devcoach is missing in Claude Desktop afterwards, an older `devcoach install` is in its way:
`npx -y devcoach uninstall --claude-desktop` takes that out and leaves the extension.

### The Gemini CLI extension {/* #gemini */}

```bash
unzip -o ~/Downloads/devcoach-gemini-extension-<version>.zip -d ~/devcoach-gemini
gemini extensions update devcoach
```

Use the folder you unzipped the first one into. The new extension holds devcoach itself, so you can
delete the folder `~/.devcoach/gemini-ext/`.

### The beta plugin {/* #beta */}

With the release and the [beta](./claude-code-plugin.md#beta-channel) both on, every turn counts twice.
Turn one off in `/plugin`.

## Claude Desktop after the move {/* #desktop-after */}

The Claude Code plugin sets up Claude Code and nothing else. Claude Desktop is a separate program with its
own copy of devcoach:

- **It keeps what it had.** The extension stays, and so does the entry an older `devcoach install` wrote.
  `devcoach uninstall --claude-code` leaves that entry alone. `devcoach uninstall` with no option removes
  it too.
- **Update it as well.** With Homebrew, npm or Scoop, upgrading the command is enough. The extension is a
  [new file to install](#desktop).
- **[Your own app](../usage/app.md) reads devcoach through Claude Desktop.** It needs devcoach 3 there:
  the plugin in Claude Code does not count. If the app says *devcoach is not connected in the Claude app*,
  [add devcoach to Claude Desktop](./claude-desktop.md#install) and restart it.

## Check it worked {/* #check */}

Type `/devcoach:doctor` in Claude Code, or run `devcoach doctor` in a terminal. A `✗` line says what to
run. If it says **TWICE**, go back to [the plugin and `devcoach install`](#twice).

**Two versions on one computer?** Upgrade both: they share one database, and an older devcoach can only read
it once a newer one has upgraded it ([more](../reference/data.md#two-versions)).

## Going back to 2 {/* #going-back */}

Your data has the same format in both, so devcoach 2 reads and writes what devcoach 3 used.

1. **Take 3 out.** Turn the plugin off in `/plugin`. For an install made with the command, run
   `devcoach uninstall`, then remove the command (`brew uninstall devcoach`, `scoop uninstall devcoach`).
   Your data is not touched.
2. **Install 2 from npm**, then connect it. The plugin marketplace and Homebrew offer the latest release
   only.

   ```bash
   npm install -g devcoach@2
   devcoach install
   ```

3. **In Claude Desktop**, install the `.mcpb` of the older
   [release](https://github.com/UltimaPhoenix/dev-coach/releases) if you use the extension.

An app made with devcoach 3 stops working until devcoach 3 is back in Claude Desktop.

<Cards columns={2}>
  <Card label="Next" title="Coaching in your agent" to="/usage/coaching">
    How a lesson looks, your answers, and the pace.
  </Card>
  <Card label="A message you don't know" title="Troubleshooting" to="/troubleshooting">
    The messages devcoach shows, and their fixes.
  </Card>
</Cards>
