---
title: Upgrade an older install
sidebar_label: Upgrade an older install
description: Already have devcoach? Find how you installed it in one table and bring it up to date with one or two commands. Your lessons, knowledge map and settings stay.
keywords: [upgrade devcoach, update devcoach, devcoach registered TWICE, brew upgrade devcoach, update claude code plugin, npx devcoach install]
---

import { Card, Cards } from "@site/src/components/Cards";

# Upgrade an older install

You already have devcoach. Find your case in the table: each one takes one or two commands.

**What stays.** Your lessons, knowledge map, settings, notebook and courses are in `~/.devcoach/`, apart
from the program. Nothing on this page touches them. If you want a backup first, run `devcoach backup`
(`npx -y devcoach backup` without the command).

**What changes for you:**

- **The Claude Code plugin downloads nothing when it starts** and needs no npm. It still needs Node.js 24
  or newer.
- **No more "Stop hook error occurred"** next to a lesson in Claude Code.
- **`/devcoach:doctor`** tells you, in Claude Code, why a lesson does or does not come.
- **A setting out of range is refused**, with the range it accepts.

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

## Check it worked {/* #check */}

Type `/devcoach:doctor` in Claude Code, or run `devcoach doctor` in a terminal. A `✗` line says what to
run. If it says **TWICE**, go back to [the plugin and `devcoach install`](#twice).

**Two versions on one computer?** Upgrade both: they share one database, and an older devcoach can only read
it once a newer one has upgraded it ([more](../reference/data.md#two-versions)).

<Cards columns={2}>
  <Card label="Next" title="Coaching in your agent" to="/usage/coaching">
    How a lesson looks, your answers, and the pace.
  </Card>
  <Card label="A message you don't know" title="Troubleshooting" to="/troubleshooting">
    The messages devcoach shows, and their fixes.
  </Card>
</Cards>
