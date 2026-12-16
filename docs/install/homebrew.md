---
title: Homebrew
sidebar_label: Homebrew
description: Get the devcoach command on macOS or Linux with Homebrew, which brings Node.js too. Then devcoach install connects Claude Code, Claude Desktop, Gemini CLI or Codex CLI.
keywords: [devcoach homebrew, brew install devcoach, homebrew tap, devcoach macOS, devcoach linux, devcoach command]
---

import { Card, Cards } from "@site/src/components/Cards";
import FileTree from "@site/src/components/FileTree";
import Terminal from "@site/src/components/Terminal";
import cli from "@site/src/data/cli-output.json";

# Homebrew

The `devcoach` command on macOS and Linux. Homebrew brings Node.js with it.

## What you get here

<Cards columns={3}>
  <Card label="In your terminal" title="The devcoach command">
    Your lessons, stats and backups, the check of your setup, and `devcoach ui` for the dashboard.
  </Card>
  <Card label="devcoach install" title="Claude Code and Claude Desktop">
    Lessons by themselves in Claude Code. In Claude Desktop, when you ask.
  </Card>
  <Card label="--gemini · --codex" title="Gemini CLI and Codex CLI">
    Lessons by themselves, both in beta: [Gemini CLI](./gemini-cli.md), [Codex CLI](./codex.md).
  </Card>
</Cards>

Claude Code and Claude Desktop do not need the command: the [plugin](./claude-code-plugin.md) and the
[extension](./claude-desktop.md) work without it. [Which one is for you?](./index.md)

## You need

- **macOS or Linux with [Homebrew](https://brew.sh).**
- **No Node.js of your own.** devcoach runs on Node.js 24 or newer, and Homebrew installs its own for it.
- **With Claude Code: version 2.1.163 or newer** (`claude --version`). On an older one devcoach cannot ask
  for your profile: say *set up devcoach* yourself.

## Install

```bash
brew install UltimaPhoenix/tap/devcoach
devcoach install
```

The first line adds the tap, trusts this formula and no other, and installs devcoach. The second
connects Claude Code and Claude Desktop. Then restart Claude Desktop and start a new Claude Code
session: both load devcoach when they start.

For another agent, name it: `devcoach install --gemini`, `devcoach install --codex`. The flags combine,
and only the agents you name are connected.

### With the Claude Code plugin {/* #with-the-claude-code-plugin */}

`devcoach install` sees the [plugin](./claude-code-plugin.md) and leaves Claude Code alone. The plugin and
the command share your lessons.

## Check it worked

Run `devcoach doctor`:

<Terminal
  command="devcoach doctor"
  output={cli.brewDoctor}
  caption="Right after install, in a test home (home shown as ~). Homebrew sits under ~/.linuxbrew there, so that it fits in that home: yours is /opt/homebrew on a Mac."
/>

Look for a ✓ on the two hooks, the server and the skill. **no database yet** is normal before your
first lesson. A ✗ line says what to run.

## First run

After your first task devcoach offers to set up your profile and asks how: **Automatic**
(recommended), **Automatic (Deep)**, **Guided** or **Import backup**. In Claude Desktop, say *set up
devcoach* once, then ask for a lesson when you want one (*teach me something from what we just did*).

**You're set.** How a lesson looks and how to change the pace:
[Coaching in your agent](../usage/coaching.md). The rest of this page is for later.

## What it set up

<FileTree
  root="~/"
  items={[
    { name: ".claude.json", note: <>Claude Code's server entry <code>devcoach</code>, for all your projects</> },
    { name: ".claude/", children: [
      { name: "settings.json", note: <>the two hooks: <code>…/bin/devcoach stop-hook</code> and <code>prompt-hook</code></> },
      { name: "skills/devcoach/", note: "the devcoach skill's files" },
    ] },
    { name: "Library/Application Support/Claude/", children: [
      { name: "claude_desktop_config.json", note: <>Claude Desktop's server entry (Linux: <code>~/.config/Claude/</code>)</> },
    ] },
    { name: ".devcoach/", note: "your lessons, profile, notebook and courses, created when devcoach first runs" },
  ]}
  caption="What devcoach install writes. devcoach uninstall removes all of it except ~/.devcoach/."
/>

Your agents start `/opt/homebrew/bin/devcoach` (`/usr/local/bin` on Intel Macs,
`/home/linuxbrew/.linuxbrew/bin` on Linux), a path that stays valid after `brew upgrade`.

<details>
<summary>What does the install print?</summary>

<Terminal
  command="devcoach install"
  output={cli.brewInstall}
  caption="In the same test home. On a Mac the path is /opt/homebrew/bin/devcoach."
/>

</details>

## Update

```bash
brew upgrade devcoach
devcoach install
```

Your agents run the new version at their next start. The second line updates their copy of the devcoach
skill: it says what differs and asks first (Enter is yes). For Gemini CLI and Codex CLI, add their flag.
An install from long ago: [Upgrade an older install](./upgrade.md).

## Remove

Take devcoach out of your agents first, because `brew uninstall` cannot:

```bash
devcoach uninstall        # add --all for Gemini CLI and Codex CLI
brew uninstall devcoach
```

Then restart Claude Desktop. Your lessons, profile, notebook and courses stay in `~/.devcoach/`. To
delete them too, make the first line `devcoach uninstall --data`: it asks before deleting. Run
`devcoach backup` before that if you might come back.

## If it doesn't work

| What you see | What to do |
|---|---|
| `brew install devcoach` fails on an untrusted tap | Use the full name: `brew install UltimaPhoenix/tap/devcoach` |
| A hook error on every turn after `brew uninstall devcoach` | The hooks still call the removed program: [take them out](../troubleshooting.md#uninstalling) |
| A ✗ line in `devcoach doctor` | Run the command it names |

Anything else: [Troubleshooting](../troubleshooting.md).

<Cards>
  <Card label="Next" title="Coaching in your agent" to="/usage/coaching">
    Onboarding and your first lesson.
  </Card>
</Cards>
