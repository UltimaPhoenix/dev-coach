---
title: Claude Code plugin
sidebar_label: Claude Code plugin
description: Install devcoach in Claude Code with two commands. The plugin brings the MCP server, two coaching hooks, the devcoach skill and six slash commands.
keywords: [devcoach claude code plugin, claude code marketplace, claude code mcp server, claude code hooks, claude code skills]
---

import { Card, Cards } from "@site/src/components/Cards";
import FileTree from "@site/src/components/FileTree";
import Terminal from "@site/src/components/Terminal";
import cli from "@site/src/data/cli-output.json";
import Tabs from "@theme/Tabs";
import TabItem from "@theme/TabItem";

# Claude Code plugin

## What you get here

<Cards columns={4}>
  <Card title="MCP server" to="/reference/mcp-server">

Tools the agent calls to save lessons and read your profile.

  </Card>
  <Card title="Two hooks" to="/how-it-works">

Around each turn they check whether a lesson is due.

  </Card>
  <Card title="The skill" to="/usage/coaching">

The devcoach skill: how to teach you. The hook's cue loads it.

  </Card>
  <Card title="Six commands" to="#the-cli-next-to-the-plugin">

`/devcoach:setup`, `:doctor`, `:ui`, `:share`, `:import`, `:course`.

  </Card>
</Cards>

The plugin adds no `devcoach` terminal command ([see below](#the-cli-next-to-the-plugin)). Other
agents: [what each agent gets](./index.md#what-each-agent-gets).

## You need

- **Node.js 24 or newer** on the PATH Claude Code is started with (`node --version`). The plugin
  holds devcoach itself: it needs no npm and downloads nothing when it starts.
- **Claude Code 2.1.163 or newer, on this computer.** Cloud sessions (claude.ai/code) do not load
  your plugins.

## Install

```text title="Type in Claude Code"
/plugin marketplace add UltimaPhoenix/claude-plugins-marketplace
/plugin install devcoach@ultimaphoenix
```

The second command opens Claude Code's plugin panel on devcoach. **Choose "Install for you (user
scope)"**: the plugin then works in every project, in the terminal, the desktop app and VS Code.
devcoach's own checks look for it only in your user settings (`~/.claude/settings.json`). At project
or local scope, `devcoach doctor` reports no hooks and tells you to run `devcoach install`, which
would wire the hooks a second time.

No restart is needed. If Claude Code leaves devcoach pending, run `/reload-plugins --force` or start
a new session.

:::warning[Don't also run `devcoach install`]

With the plugin enabled, `devcoach install` skips the hooks and the skill but registers a second
devcoach server. A copy of the skill an earlier install left in `~/.claude/skills/devcoach` is a
second skill: install offers to remove it, and `devcoach doctor` flags it. Ran it already? This
removes the server and the copy, and leaves the plugin alone:

```bash
npx -y devcoach uninstall --claude-code
```

:::

<details id="beta-channel">
<summary>Want the beta channel?</summary>

Every green push to `develop` builds a canary (the `next` prerelease on GitHub, also
`npx -y devcoach@next`) and pins it in a separate beta marketplace:

```text title="Type in Claude Code"
/plugin marketplace add UltimaPhoenix/claude-plugins-marketplace-beta
/plugin install devcoach@ultimaphoenix-beta
```

The beta keeps the plugin's name, so its tools, commands and skill have the same names as the
release's. Update it as in [Update](#updating), from the `ultimaphoenix-beta` marketplace; the
[`next` prerelease](https://github.com/UltimaPhoenix/dev-coach/releases/tag/next) notes say which
commit it is. Canaries are unreleased and may break.

**Enable one channel at a time.** Both carry the same server, hooks and commands: turn
`devcoach@ultimaphoenix` off while the beta is on (`/plugin`, or `enabledPlugins` in your settings).
`devcoach doctor` warns when both are enabled.

**A canary may upgrade the shared database.** An older devcoach (the release plugin, a Homebrew or npm
CLI behind the canary) then opens it read-only: `stats`, `lessons` and the dashboard keep working,
writes are refused with a message naming both versions, and `devcoach doctor` says so. Keep the CLI
you write with on the same channel as the plugin.

</details>

<details>
<summary>Installing from a downloaded zip?</summary>

Download `devcoach-plugin-<version>.zip` from the
[GitHub Releases](https://github.com/UltimaPhoenix/dev-coach/releases), unzip it, then point Claude
Code at the folder (the zip carries its own marketplace, named `devcoach`):

```text title="Type in Claude Code"
/plugin marketplace add /path/to/unzipped-folder
/plugin install devcoach@devcoach
```

The zip holds the whole plugin, devcoach included: the plugin downloads nothing when it starts.
Claude Code runs the plugin from that folder, so keep it. To update, unzip the next release into the
same folder and run `/reload-plugins`.

</details>

## Check it worked

Type **`/devcoach:setup`** in Claude Code. It checks that devcoach's server is connected, then sets
up your profile ([First run](#first-run)). Run it again any time: it tells you what is already in
place. **`/devcoach:doctor`** shows the whole diagnosis: the server, Node, the wiring, the database
and the pacing.

From a terminal (macOS or Linux), the plugin's own devcoach prints the same report:

```bash
plugin=$(ls -d ~/.claude/plugins/cache/ultimaphoenix/devcoach/*/ | sort -V | tail -1)
node "${plugin}dist/bin.js" doctor
```

<Terminal
  command="node …/dist/bin.js doctor"
  output={cli.doctorPlugin}
  caption="Right after install, home shown as ~. The server, the hooks and the skill all come from the plugin."
/>

The first line picks the newest version (Claude Code keeps the previous one for a while after an
update). Beta channel: use `ultimaphoenix-beta` in place of `ultimaphoenix`. Zip install: run
`dist/bin.js` in your unzipped `plugin/` folder.

## First run

After your first task devcoach offers to set up your profile and asks how: **Automatic**
(recommended), **Automatic (Deep)**, **Guided** or **Import backup**. `/devcoach:setup` starts the same
setup right away, and `/devcoach:setup redo` rebuilds the profile from scratch.

From then on, when your agent finishes a task and a lesson is due, devcoach teaches one short lesson
on something that task touched. The pace is yours to set:
[Coaching in your agent](../usage/coaching.md).

**You're set.** The rest of this page is for later:
[what the install changed](#what-it-set-up), [what each client gets](#full-mcp),
[updating](#updating), [removing](#remove), [fixes](#troubleshooting) and
[the command line](#the-cli-next-to-the-plugin).

## What it set up

Claude Code keeps the plugin in a folder of its own. Your lessons live apart from it:

<FileTree
  root="~/"
  items={[
    { name: ".claude/plugins/", children: [
      { name: "cache/ultimaphoenix/devcoach/", children: [
        { name: "<version>/", note: "the plugin, one folder per version", children: [
          { name: ".mcp.json", note: "starts the MCP server: node dist/bin.js mcp" },
          { name: "hooks/hooks.json", note: "the Stop and UserPromptSubmit hooks: two calls on that server" },
          { name: "commands/", note: "the six slash commands" },
          { name: "skills/devcoach/", note: "the devcoach skill and its references" },
          { name: "dist/bin.js", note: "devcoach itself, in one file" },
          { name: "assets/", note: "what devcoach reads when it runs: the dashboard's files, the skill" },
        ] },
      ] },
    ] },
    { name: ".devcoach/", note: "your lessons: coaching.db, the notebook, courses/. Kept when you update, clean up or remove the plugin" },
  ]}
  caption="Where the plugin and your data live."
/>

The plugin holds devcoach itself. Claude Code starts the server with `node` from that folder, and
nothing is installed or downloaded when it runs. The two hooks are calls on the running server, so no
process starts on a turn. How the hooks decide: [How it works](../how-it-works.md). Your data:
[Privacy & security](../reference/privacy.md).

## Everything through the plugin {/* #full-mcp */}

The plugin is a full-MCP setup: one install brings the server, the devcoach skill, the pacing hooks,
the dashboard and the diagnosis, and your agent reaches all of it through the server's tools. You
need no `devcoach` command on your PATH and no `devcoach install`. Ask in words for what the command
line would do: *open the devcoach dashboard*, *back up devcoach to ~/devcoach-backup.zip*.

What each client gets from this setup:

| Client | What it gets |
|---|---|
| **Claude Code**, in the terminal | Everything above. Claude Code in the VS Code extension and in the desktop app's Code tab is expected to behave the same; neither is verified |
| **Gemini CLI** *(beta)* | The same devcoach, in the [extension](./gemini-cli.md). Its hooks start a command on each turn, because Gemini CLI has command hooks only |
| **Codex CLI** *(beta)* | It can load the same plugin, but this is not verified end to end: use [`devcoach install --codex`](./codex.md) |
| **Claude Desktop chat** (the [`.mcpb` extension](./claude-desktop.md)), **Cursor** and other MCP-only clients | The tools only. These clients have no hooks, so there is no pacing: no lesson is cued, and one comes only when you ask. The `get_skill` tool gives such a client the coaching rules |

## Update {/* #updating */}

Claude Code updates a plugin on its own only when its marketplace has auto-update on, and that is
**off by default** for third-party marketplaces like `ultimaphoenix` (pinned to each devcoach
release). Two ways to stay current:

- **Turn auto-update on, once:** `/plugin` → **Marketplaces** → `ultimaphoenix` → turn auto-update
  on. Claude Code then updates devcoach in the background after a session starts. When it says
  `Plugin updated: … · Run /reload-plugins to apply`, run `/reload-plugins` or wait for your next
  launch.
- **Update now:** `/plugin` → **Installed** → devcoach → **Update now**, then `/reload-plugins`.
  From a shell:

```bash
claude plugin update devcoach@ultimaphoenix
```

Refreshing the marketplace listing alone does not update the plugin: from a shell,
`claude plugin marketplace update` with no name leaves installed plugins at their current versions.

<details>
<summary>Installed it from <code>UltimaPhoenix/dev-coach</code> earlier?</summary>

Older docs showed `/plugin marketplace add UltimaPhoenix/dev-coach`. That marketplace no longer
installs or updates the plugin: the plugin is built at each release, and the repository holds its
sources only. Move over once:

```text title="Type in Claude Code"
/plugin uninstall devcoach@devcoach
/plugin marketplace remove devcoach
/plugin marketplace add UltimaPhoenix/claude-plugins-marketplace
/plugin install devcoach@ultimaphoenix
```

</details>

## Remove

```text title="Type in Claude Code"
/plugin uninstall devcoach@ultimaphoenix
```

(From a shell: `claude plugin uninstall devcoach@ultimaphoenix`.) Claude Code removes the server,
hooks, commands and skill. The cache folder goes in a clean-up 14 days later.

Your lessons, profile, notebook and courses stay in `~/.devcoach/`. To delete them too (back up first
with `npx -y devcoach backup` if you might come back), run this; it asks before deleting:

```bash
npx -y devcoach uninstall --claude-code --data
```

## If it doesn't work {/* #troubleshooting */}

### `plugin:devcoach:devcoach` failed to connect to MCP server

Claude Code could not start devcoach's server. When the session starts, the plugin says so once,
*🎓 devcoach is not running. … Run /devcoach:doctor.* (the dots stand for the reason Claude Code
gives), and Claude Code shows a hook error of its own on each turn until the server runs. Type
**`/devcoach:doctor`**: with no server to ask, it runs the plugin's own devcoach from the shell and
shows what that prints.

| What `/devcoach:doctor` shows | Fix |
|---|---|
| `node` was not found | Install Node 24 or newer, then restart Claude Code |
| `devcoach <version> needs Node 24 or newer … this is Node 22.x at …` | Install Node 24 or newer, then restart Claude Code. With a version manager, make 24 the **default**: Claude Code uses the `node` on its own PATH, not your shell's current pick |
| The report, with no line about Node | Open `/mcp`, reconnect `plugin:devcoach:devcoach` and read the error shown there, or restart Claude Code |

After a fix, reconnect without restarting: `/mcp` → `plugin:devcoach:devcoach` → *Reconnect*. For
the full story of one failed start, run `claude --debug` and read `~/.claude/debug/<session-id>.txt`:
the server's own error line is in there.

Still stuck? Reinstall the plugin; `~/.devcoach/` is not touched
([What it set up](#what-it-set-up)):

```text title="Type in Claude Code"
/plugin uninstall devcoach@ultimaphoenix
/plugin install devcoach@ultimaphoenix
```

### Coaching never starts

Run `/devcoach:setup` first. When all is in place, the pace is quiet on purpose: by default a lesson
is cued after about ten interactions in a chat session, at most two a day and at least four hours
apart (each a [setting](../reference/configuration.md)). `/devcoach:doctor` ends with a verdict on
the next stop. Anything else:
[Troubleshooting](../troubleshooting.md).

## The CLI next to the plugin

The [command line (CLI)](../usage/cli.md) gives you the dashboard, stats, lessons, sharing, backups
and `doctor` without a Claude session. The plugin does not add it to your PATH. Three ways to reach it:

<Tabs>
<TabItem value="claude-code" label="In Claude Code" default>

**Nothing to install.** Type `/devcoach:ui` (a port is optional, as in `/devcoach:ui 8080`;
`/devcoach:ui stop` stops it), or ask *"open the devcoach dashboard"*. Claude reports the URL
(default http://localhost:7860). The other commands:

- `/devcoach:share [last | <id> | about <topic>] [as link|file]` and `/devcoach:import <code or link>`
  for [sharing lessons](../usage/sharing.md),
- `/devcoach:course [last | a few words of the lesson's title | a concept] [continue]` for a
  [step-by-step course](../usage/courses.md),
- `/devcoach:doctor` for the diagnosis `devcoach doctor` prints.

Claude runs them with the plugin's own copy of devcoach.

</TabItem>
<TabItem value="npx" label="npx, no install">

**From a terminal, without installing:** prefix any [CLI command](../usage/cli.md) with `npx -y`.

```bash
npx -y devcoach ui
npx -y devcoach stats
```

</TabItem>
<TabItem value="global" label="Bare command">

**A bare `devcoach` command:** install the npm package globally (`npm install -g devcoach`) or with
[Homebrew](./homebrew.md), and skip its `devcoach install` step ([why](#install)). Claude Desktop is
then not connected either: `devcoach install --claude-desktop` afterwards. Running both is fine:

- both read the same `~/.devcoach/`,
- the plugin brings the hooks and the skill, current with each release once auto-update is on
  ([Update](#updating)); a Homebrew-only install needs `devcoach install` again after each
  `brew upgrade` for that,
- and Homebrew gives you the CLI.

</TabItem>
</Tabs>

<Cards>
  <Card label="Next" title="Coaching in your agent" to="/usage/coaching">
    Onboarding and your first lesson.
  </Card>
</Cards>
