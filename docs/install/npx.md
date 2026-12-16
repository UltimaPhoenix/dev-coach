---
title: npm
sidebar_label: npm
description: Get the devcoach command with npm on your own Node.js 24, then connect your agents with devcoach install. Or run one devcoach command with npx, without installing.
keywords: [npm install -g devcoach, devcoach npm, devcoach npx, devcoach node 24, devcoach command not found, nvm]
---

import Link from "@docusaurus/Link";
import { Card, Cards } from "@site/src/components/Cards";
import FileTree from "@site/src/components/FileTree";
import Terminal from "@site/src/components/Terminal";
import cli from "@site/src/data/cli-output.json";

# npm

The `devcoach` command on your own Node.js. No Node.js 24 yet? [Homebrew](./homebrew.md) and the
[Windows installer](./windows.md) bring it with them.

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

- **Node.js 24 or newer**, with npm (`node --version`). Node 20 and 22 cannot run devcoach.
- **macOS, Linux or Windows.**
- **With Claude Code: version 2.1.163 or newer** (`claude --version`). On an older one devcoach cannot ask
  for your profile: say *set up devcoach* yourself.

## Install

```bash
npm install -g devcoach
devcoach install
```

The second line connects Claude Code and Claude Desktop. Then restart Claude Desktop and start a new
Claude Code session: both load devcoach when they start.

For another agent, name it: `devcoach install --gemini`, `devcoach install --codex`. Only the agents you
name are connected. `devcoach install` sees the Claude Code [plugin](./claude-code-plugin.md) and leaves
Claude Code alone.

## Run one command without installing {/* #npx */}

<Link id="through-npx-or-installed-globally" style={{ display: "block", scrollMarginTop: "calc(var(--ifm-navbar-height) + 0.5rem)" }} />

With the plugin or the extension you can still run a devcoach command now and then. Put `npx -y` in front:

```bash
npx -y devcoach doctor
npx -y devcoach backup
```

Don't use `npx -y devcoach install`: your agents then ask npm at every start, and without a network no
lesson comes. Did that already? [Move to npm or to the plugin](./upgrade.md#npx). Cursor, Windsurf and
the rest do start devcoach through npx: [Other MCP agents](./other-agents.md).

## Check it worked

Run `devcoach doctor`:

<Terminal
  command="devcoach doctor"
  output={cli.doctorGlobal}
  caption="Right after the install, in a test home (home shown as ~), with Node from nvm."
/>

Look for a ✓ on the two hooks, the server and the skill. **bound to Node** shows only with a Node
version manager ([what it means](#node-version-managers)), and **no database yet** is normal before your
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
      { name: "settings.json", note: <>the two hooks: <code>…/devcoach stop-hook</code> and <code>prompt-hook</code></> },
      { name: "skills/devcoach/", note: "the devcoach skill's files" },
    ] },
    { name: "Library/Application Support/Claude/", children: [
      { name: "claude_desktop_config.json", note: <>Claude Desktop's server entry (Linux: <code>~/.config/Claude/</code>; Windows: <code>%APPDATA%\Claude\</code>)</> },
    ] },
    { name: ".devcoach/", note: "your lessons, profile, notebook and courses, created when devcoach first runs" },
  ]}
  caption="What devcoach install writes. devcoach uninstall removes all of it except ~/.devcoach/."
/>

Your agents start devcoach by its full path, so they find it even when their PATH is shorter than your
shell's. On Windows they start `node.exe` with devcoach's script.

## Update

```bash
npm install -g devcoach
devcoach install
```

Your agents run the new version at their next start. The second line updates their copy of the devcoach
skill: it says what differs and asks first (Enter is yes). For Gemini CLI and Codex CLI, add their flag.

<details>
<summary>Want the unreleased version?</summary>

Every change merged into the `develop` branch is published to npm under the `next` tag, and documented
at [ultimaphoenix.github.io/dev-coach/next](https://ultimaphoenix.github.io/dev-coach/next/):

```bash
npm install -g devcoach@next
devcoach install
```

`npm install -g devcoach@latest` goes back to the release. If the unreleased version upgraded your
database in between, the release can only read it ([why](../reference/data.md#two-versions)).

</details>

## Remove

Take devcoach out of your agents first, because `npm uninstall` cannot:

```bash
devcoach uninstall        # add --all for Gemini CLI and Codex CLI
npm uninstall -g devcoach
```

Then restart Claude Desktop. Your lessons, profile, notebook and courses stay in `~/.devcoach/`. To
delete them too, make the first line `devcoach uninstall --data`: it asks before deleting. Run
`devcoach backup` before that if you might come back.

## If it doesn't work

| What you see | What to do |
|---|---|
| `devcoach <version> needs Node 24 or newer` | The `node` on your PATH is older. Make 24 or newer the default, then restart your agent |
| `devcoach: command not found` after you changed Node version | [Node version managers](#node-version-managers) |
| No lesson ever comes | On an older Node the hooks stay silent: check `node --version` in a new terminal, then run `devcoach doctor` |
| A ✗ line in `devcoach doctor` | Run the command it names |

Anything else: [Troubleshooting](../troubleshooting.md).

## Node version managers {/* #node-version-managers */}

With nvm, nvm-windows, fnm, volta, asdf or mise, each Node version has its own global packages. devcoach is
**bound to** the version you installed it on: switch, and your terminal does not find `devcoach`; remove that
version, and your agents cannot start it. To move to another version, run this on the new one:

```bash
npm install -g devcoach
devcoach install --force   # Claude Code and Claude Desktop; or --gemini, --codex
```

## Wire it by hand

To write your config files yourself instead of running `devcoach install`:

<details>
<summary>What to write, and where</summary>

Use devcoach's full path, which `command -v devcoach` prints. On Windows, copy the form shown in
[How Claude Code is wired on Windows](./windows.md#how-claude-code-is-wired-on-windows).

**The server**, for all your projects:

```bash
claude mcp add --scope user devcoach "$(command -v devcoach)" -- mcp
```

**The hooks**, in `~/.claude/settings.json`. `stop-hook` decides after each turn whether a lesson is
due; `prompt-hook` tells your agent in advance when one is:

```json
{
  "hooks": {
    "Stop": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "/full/path/to/devcoach stop-hook",
            "timeout": 60
          }
        ]
      }
    ],
    "UserPromptSubmit": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "/full/path/to/devcoach prompt-hook",
            "timeout": 30
          }
        ]
      }
    ]
  }
}
```

**No skill.** Only `devcoach install` writes `~/.claude/skills/devcoach/`. Without it the stop hook
falls back to a short instruction of its own. Run `devcoach doctor` to check your entries.

</details>

<Cards>
  <Card label="Next" title="Coaching in your agent" to="/usage/coaching">
    Onboarding and your first lesson.
  </Card>
</Cards>
