---
title: Claude Desktop
sidebar_label: Claude Desktop
description: Add devcoach to Claude Desktop with its extension, one file and no terminal, or with devcoach install. Claude gets every devcoach tool, and you ask for a lesson when you want one.
keywords: [devcoach claude desktop, claude desktop extension, mcpb, claude desktop mcp server, claude_desktop_config.json, failed to spawn process]
---

import Link from "@docusaurus/Link";
import { Card, Cards } from "@site/src/components/Cards";
import FileTree from "@site/src/components/FileTree";
import LogLine from "@site/src/components/LogLine";
import Terminal from "@site/src/components/Terminal";
import cli from "@site/src/data/cli-output.json";

export const doctorDesktop = (() => {
  // The Claude Desktop section of `doctor` after an npm install, the other sections cut (…).
  const lines = cli.doctorGlobal.split("\n");
  const plain = (line) => line.replace(new RegExp("\\u001b\\[\\d+m", "g"), "");
  const from = lines.findIndex((line) => plain(line) === "Claude Desktop");
  const to = lines.findIndex((line, i) => i > from && plain(line) === "");
  if (from < 1 || to < 0) return cli.doctorGlobal;
  // The line before a heading is blank and opens the heading's bold: it comes along.
  return [...lines.slice(0, 2), "", "…", ...lines.slice(from - 1, to), "", "…"].join("\n");
})();

# Claude Desktop

<Link id="what-you-get-here" style={{ display: "block", scrollMarginTop: "calc(var(--ifm-navbar-height) + 0.5rem)" }} />

The devcoach **extension** *(beta)* is one file and needs no terminal. With it, Claude builds your
profile, teaches you, and saves, finds and shares your lessons. **You ask for each lesson:** no lesson
comes by itself in Claude Desktop, because it has no hooks. Want automatic lessons? They come in
[Claude Code, Gemini CLI and Codex CLI](./index.md#what-each-agent-gets), and all of them share your
lessons.

## You need

**Claude Desktop on macOS or Windows**, and nothing else: the extension runs on the Node.js inside
Claude Desktop ([if that one is too old](#installed-as-the-extension)).

## Install

1. Download `devcoach-<version>.mcpb` from the
   [latest release](https://github.com/UltimaPhoenix/dev-coach/releases/latest).
2. **Double-click the file**, or drag it onto Claude Desktop's Settings window.
3. Review the details and install. **Unverified publisher** is expected: the file is self-signed.

:::warning[Did you run `devcoach install` on this computer?]

Then Claude Desktop already has devcoach: skip the extension, or [remove that entry](#remove) first.
With both, neither starts ([how to fix it](../troubleshooting.md#desktop-twice)).

:::

<details>
<summary>Double-click does nothing?</summary>

Open **Settings → Desktop app** and click **Manage** next to **Extensions** (older layout: **Settings →
Extensions**), then **Advanced settings**. Under **Extension Developer**, click **Install Extension…**
and pick the file. The names are those of
[Anthropic's guide](https://support.claude.com/en/articles/10949351-getting-started-with-local-mcp-servers-on-claude-desktop).

</details>

<details>
<summary>Check the download</summary>

Every release publishes `SHASUMS256.txt` next to the `.mcpb`. Save it in the same folder, then on
macOS:

```bash
shasum -a 256 -c SHASUMS256.txt --ignore-missing
```

It prints `devcoach-<version>.mcpb: OK`. In Windows PowerShell, print the file's hash and compare it
with its line in `SHASUMS256.txt` (PowerShell prints it in capitals):

```powershell
(Get-FileHash .\devcoach-<version>.mcpb -Algorithm SHA256).Hash
```

</details>

## Check it worked

In Claude Desktop, click **+** at the bottom of the chat box, then **Connectors**: devcoach and its
tools are listed.

## First run

Open a new conversation and say *set up devcoach*. Claude asks how to build your profile and recommends
**Automatic**: it starts from your Claude Code projects if you have some, otherwise from devcoach's
general topics.

Then ask for a lesson when you want one: *teach me something from what we just did*.

## The lesson card {/* #lesson-card */}

In Claude Desktop the lesson comes as devcoach's own card, under the tool call.
The card fills in while the lesson is being written. Below it Claude asks *Did that land?*: answer `y`,
`u` or `n` in your next message ([what each answer does](../usage/coaching.md#the-feedback-loop)). You
can also [change how the card looks](../usage/coaching.md#choosing-how-the-card-looks).

<details>
<summary>The lesson does not follow devcoach's rules?</summary>

Claude reads the coaching rules with the `get_skill` tool: ask it to. Or add the
**devcoach_instructions** prompt, titled *devcoach coaching instructions*, where your Claude Desktop
lists MCP prompts.

</details>

**You're set.** The rest of this page is for later: [the dashboard and your own app](#dashboard-and-app),
[the other way to install](#with-devcoach-install), [updating](#update), [removing](#remove) and
[fixes](#when-devcoach-does-not-start).

## The dashboard and your own app {/* #dashboard-and-app */}

- **The [dashboard](../usage/web-ui.md)** shows every lesson, course and setting in your browser: ask
  *open the devcoach dashboard*. With the extension this is not tested yet; `npx -y devcoach ui` in a
  terminal does the same, with Node.js 24.
- **[Your own app](../usage/app.md)** *(experimental)* is a devcoach window you build by asking. It runs
  in Claude Desktop, with devcoach connected here.

## With `devcoach install` instead {/* #with-devcoach-install */}

If you have the `devcoach` command ([Homebrew](./homebrew.md), [npm](./npx.md) or
[Windows](./windows.md)), it can connect Claude Desktop in place of the extension:

```bash
devcoach install --claude-desktop
```

Then restart Claude Desktop. You may have done it already: `devcoach install` with no option sets up
Claude Code and Claude Desktop. It skips Claude Desktop when it finds the extension.

`devcoach doctor` checks it, in its **Claude Desktop** section:

<Terminal
  command="devcoach doctor"
  output={doctorDesktop}
  caption="devcoach installed with npm under nvm, in a test home (home shown as ~), the other sections cut (…)."
/>

If you do not use Claude Code, ignore the ✗ lines about it.

## What it set up

<FileTree
  root="~/  (macOS)"
  items={[
    { name: "Library/Application Support/Claude/", children: [
      { name: "Claude Extensions/", note: "the extension, unpacked here by Claude Desktop" },
      { name: "claude_desktop_config.json", note: <>the entry from <code>devcoach install</code>: the full path of your devcoach, then <code>mcp</code></> },
    ] },
    { name: ".devcoach/", note: "your lessons, profile, notebook and courses, shared with every agent" },
  ]}
  caption={<>On Windows the first two are under <code>%APPDATA%\Claude\</code>, your data in <code>%USERPROFILE%\.devcoach\</code>.</>}
/>

## Update

**The extension:** install the new `.mcpb` the same way. Claude Desktop does not update an extension
installed from a file.

**`devcoach install`:** update devcoach the way you installed it, then restart Claude Desktop. With a
Node version manager (nvm, fnm, volta, asdf, mise), devcoach sits inside one Node version: after you
change Node, [write the entry again](#write-an-absolute-command).

## Remove

**The extension:** remove devcoach on the Extensions page of Claude Desktop's settings.

**`devcoach install`:** remove the entry, then restart Claude Desktop:

```bash
devcoach uninstall --claude-desktop
```

Your data stays in `~/.devcoach/`, which every agent on this computer uses. To delete it too, back up
first if you might come back (`devcoach backup`), then add `--data` to that command: it asks first. With
only the extension, put `npx -y` in front, or delete the `.devcoach` folder in your home folder.

## If it doesn't work {/* #when-devcoach-does-not-start */}

### Installed as the extension

| What you see | What to do |
|---|---|
| No **Extensions** in Settings | Update Claude Desktop; if it is still missing, your organization may have turned extensions off |
| Claude Desktop refuses the file, or devcoach's log says `needs Node 24 or newer` | Update Claude Desktop, or [use `devcoach install`](#with-devcoach-install) instead |
| Installed, but no devcoach tools | Restart Claude Desktop, then look in **+** → **Connectors** |
| The log says *Node.js server requires a resolvable entry point* | devcoach is there twice: [keep one](../troubleshooting.md#desktop-twice) |

The log is on the Extensions page, under **Local MCP servers** (older layout: **Settings → Developer**).

### Added by `devcoach install`

Claude Desktop keeps a log for devcoach: `~/Library/Logs/Claude/mcp-server-devcoach.log` on macOS,
`%APPDATA%\Claude\logs\mcp-server-devcoach.log` on Windows. Each time devcoach starts, it writes one line
there that begins with `devcoach <version> mcp`.

- **The line is there:** devcoach ran, and the lines after it say why it stopped.
- **It is not there**, and the log says `Failed to spawn process: No such file or directory`: devcoach
  never ran. `devcoach doctor` says why, under **Claude Desktop**:

| `devcoach doctor` says | What to do |
|---|---|
| ✗ `is not found` | Reinstall devcoach if it is gone, then [write the entry again](#write-an-absolute-command) |
| ✗ `its interpreter … does not exist` | The Node.js that devcoach was installed with is gone: reinstall that Node.js, or devcoach |
| ✗ `devcoach needs Node 24 or newer` | Upgrade that Node.js, then restart Claude Desktop |
| → ``starts via `npx -y devcoach` `` or `lives in a temporary location` | Install devcoach with Homebrew or npm, then [write the entry again](#write-an-absolute-command) |
| Only ✓ | Restart Claude Desktop |

<details>
<summary>What does devcoach's line say?</summary>

<LogLine
  parts={[
    { text: "devcoach 2.7.1 mcp", label: "Version", note: <>which devcoach ran; <code>mcp</code> is the server.</> },
    { text: "node 24.22.3 via nvm (~/.nvm/versions/node/v24.22.3/bin/node)", label: "Node.js", note: <>the version it runs on, and what provides it: <code>homebrew</code>, <code>nvm</code>, <code>fnm</code>, <code>volta</code>, <code>asdf</code>, <code>mise</code>, <code>n</code> or <code>system</code>; on Windows also <code>nvm-windows</code>, <code>scoop</code> or <code>bundled</code> (the Windows installer's own Node). <code>unknown</code> when devcoach cannot tell.</> },
    { text: "npm-global, bound to Node v24.22.3 (nvm) (~/.nvm/versions/node/v24.22.3/lib/node_modules/devcoach)", label: "Install channel", note: <>how devcoach was installed (<code>homebrew</code>, <code>npm-global</code>, <code>npx</code>; the extension is <code>claude-desktop-extension</code>) and what it depends on, here one Node version.</> },
    { text: "data ~/.devcoach (schema 6)", label: "Data", note: <>your data folder and its database version. <code>(no database yet)</code> on the first start is normal.</> },
  ]}
  caption={<>A real start of devcoach 2.7.1, captured on Linux in a test home. devcoach writes your home folder as <code>~</code> (<code>%USERPROFILE%</code> on Windows); Claude Desktop's own lines in the log may still show it.</>}
/>

Once Claude Desktop connects, a second line names the client: `devcoach <version> mcp · client …`.

</details>

#### Write an absolute command

```bash
devcoach install --claude-desktop --force
```

It writes the full path of your devcoach in Claude Desktop's config, so the app does not have to find
it. Then restart Claude Desktop. While you read the log, ignore `Server started and connected
successfully`: Claude Desktop writes it before the process starts.

Anything else: [Troubleshooting](../troubleshooting.md).

<Cards>
  <Card label="Next" title="Coaching in your agent" to="/usage/coaching">
    What a lesson looks like and what your answers do. In Claude Desktop, each lesson starts when you ask.
  </Card>
</Cards>
