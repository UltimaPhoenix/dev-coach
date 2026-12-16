---
title: Windows
sidebar_label: Windows (beta)
description: Get the devcoach command on Windows with one PowerShell line or with Scoop. Both bring Node.js; devcoach install connects Claude Code and Claude Desktop.
keywords: [devcoach windows, install devcoach powershell, scoop devcoach, claude code windows, claude code hooks windows]
---

import { Card, Cards } from "@site/src/components/Cards";
import FileTree from "@site/src/components/FileTree";
import { OnNext, OnStable } from "@site/src/components/ReleaseChannel";

# Windows

The `devcoach` command on Windows, in beta. One PowerShell line or Scoop: both bring their own Node.js.

## What you get here

<Cards columns={3}>
  <Card label="In your terminal" title="The devcoach command">
    Your lessons, stats and backups, the check of your setup, and `devcoach ui` for the dashboard.
  </Card>
  <Card label="devcoach install" title="Claude Code">
    Lessons by themselves, also when you have no Node.js 24 of your own.
  </Card>
  <Card label="devcoach install" title="Claude Desktop">
    Lessons when you ask.
  </Card>
</Cards>

You may not need this page. Claude Code has the [plugin](./claude-code-plugin.md), if you have Node.js 24
or newer yourself (`winget install OpenJS.NodeJS.LTS`): the Node.js of this page is private to devcoach.
Claude Desktop has the [extension](./claude-desktop.md), which needs no Node.js. Neither adds the
`devcoach` command.

[Gemini CLI](./gemini-cli.md) and [Codex CLI](./codex.md) *(beta)* need the command, but their hooks are
untested on Windows.

## You need

- **Windows 10 or 11, 64-bit** (x64 or ARM64), with Windows PowerShell 5.1 or PowerShell 7.
- **No administrator rights, Git for Windows or Node.js.** The line installs a private Node, Scoop its
  `nodejs-lts`. The line runs in memory, so no execution policy applies.
- **The network:** github.com for devcoach, nodejs.org for Node.js.
- **With Claude Code: version 2.1.163 or newer** (`claude --version`). On an older one devcoach cannot ask
  for your profile: say *set up devcoach* yourself.

## Install

### One line (PowerShell)

<OnStable>

```powershell
irm https://ultimaphoenix.github.io/dev-coach/install.ps1 | iex
```

</OnStable>
<OnNext>

This is the unreleased documentation: this line installs the canary built from `develop`, which may
break.

```powershell
$env:DEVCOACH_CHANNEL = "next"
irm https://ultimaphoenix.github.io/dev-coach/next/install.ps1 | iex
```

</OnNext>

In order, the line:

1. Downloads `devcoach-<version>-standalone.zip` from the
   [latest release](https://github.com/UltimaPhoenix/dev-coach/releases/latest) (the canary: the
   [`next` prerelease](https://github.com/UltimaPhoenix/dev-coach/releases/tag/next)) and checks its
   SHA-256 against the release's `SHASUMS256.txt`.
2. Downloads the current Node.js LTS from nodejs.org, checks it against Node's own `SHASUMS256.txt`
   and checks `node.exe`'s Authenticode signature (OpenJS Foundation). This Node is **private to
   devcoach**: your own Node, nvm-windows, fnm or Volta is neither needed nor touched.
3. Puts both under `%LOCALAPPDATA%\devcoach` and adds its `bin\` folder, with the `devcoach`
   command, to your **user** PATH.
4. Runs `devcoach install`, which connects Claude Code and Claude Desktop. With the Claude Code
   [plugin](./claude-code-plugin.md), it leaves Claude Code to the plugin.

### Options

Set a variable before the line (`$env:DEVCOACH_SKIP_CONNECT = "1"`), or save the script and pass
parameters:

<OnStable>

```powershell
irm https://ultimaphoenix.github.io/dev-coach/install.ps1 -OutFile install.ps1
powershell -ExecutionPolicy Bypass -File .\install.ps1 -InstallDir D:\tools\devcoach
```

</OnStable>
<OnNext>

```powershell
irm https://ultimaphoenix.github.io/dev-coach/next/install.ps1 -OutFile install.ps1
powershell -ExecutionPolicy Bypass -File .\install.ps1 -Channel next
```

</OnNext>

<details>
<summary>All options</summary>

Each as a parameter, or as a variable:

- `-Version <x.y.z>`, `DEVCOACH_VERSION`: a specific release (default: the latest).
- `-Channel next`, `DEVCOACH_CHANNEL`: the canary built from `develop`.
- `-InstallDir D:\tools\devcoach`, `DEVCOACH_INSTALL_DIR`: another place for the runtime.
- `-NodeVersion 26.13.0`, `DEVCOACH_NODE_VERSION`: a specific private Node (default: the newest LTS).
- `-UseSystemNode`, `DEVCOACH_USE_SYSTEM_NODE=1`: no private Node; the `node` on your PATH, 24 or
  newer.
- `-NoModifyPath`, `DEVCOACH_NO_MODIFY_PATH=1`: leave your user PATH alone.
- `-SkipConnect`, `DEVCOACH_SKIP_CONNECT=1`: don't run `devcoach install` at the end.
- `-SkipSignatureCheck`, `DEVCOACH_SKIP_SIGNATURE_CHECK=1`: accept a `node.exe` whose Authenticode
  check fails (refused by default).

Parameters only:

- `-ConnectArgs --gemini`: arguments for `devcoach install`; they replace the default (here: Gemini
  CLI only).
- `-Archive path\to\devcoach-<version>-standalone.zip`: devcoach from a downloaded zip instead of
  GitHub. Node still comes from nodejs.org, unless you use the system Node.
- `-Uninstall`: runs the uninstaller described in [Remove](#uninstall).

An agent flag connects only that agent. For Claude Code, Claude Desktop and Gemini CLI, skip the
connect step, then run this in the same window (after the saved script: in a new window):

```powershell
devcoach install --claude-code --claude-desktop --gemini
```

</details>

### Scoop

```powershell
scoop bucket add ultimaphoenix https://github.com/UltimaPhoenix/scoop-bucket
scoop install devcoach
devcoach install
```

Scoop installs its `nodejs-lts` with devcoach. If you manage Node yourself (nvm-windows, fnm), choose
the PowerShell line: its Node stays private.

## Check it worked

The line ends with `devcoach <version> is installed.` Its window has `devcoach` already; in a
terminal opened before, reopen it first:

```powershell
devcoach --version
devcoach doctor
```

Look for `this devcoach: windows-installer` (`scoop` with Scoop), then `✓ Stop hook wired` and
`✓ UserPromptSubmit priming hook wired`. A `shell-form hook on Windows` line means hooks from an older
devcoach: run `devcoach install` again, as it says.

## First run

Start a new Claude Code session and restart Claude Desktop. After your first task devcoach offers to
set up your profile and asks how: **Automatic** (recommended), **Automatic (Deep)**, **Guided** or
**Import backup**. In Claude Desktop, say *set up devcoach* once, then ask for a lesson when you want
one (*teach me something from what we just did*).

**You're set.** How a lesson looks and how to change the pace:
[Coaching in your agent](../usage/coaching.md). The rest of this page is for later.

## What it set up

<FileTree
  root="%LOCALAPPDATA%\devcoach\"
  items={[
    { name: "app\\", note: "devcoach itself, the standalone bundle from the release", children: [
      { name: "dist\\bin.js", note: "the script every agent starts" },
    ] },
    { name: "node\\", note: <>the private Node.js; not there with <code>-UseSystemNode</code></>, children: [
      { name: "node.exe", note: "signed by the OpenJS Foundation" },
    ] },
    { name: "bin\\", note: <>added to your user PATH (<code>HKCU\Environment</code>)</>, children: [
      { name: "devcoach.cmd", note: "the command, for PowerShell and cmd" },
      { name: "devcoach", note: "the same, for Git Bash" },
    ] },
    { name: "uninstall.ps1", note: <>what <strong>Apps &amp; Features → devcoach</strong> runs; registered under <code>HKCU\…\Uninstall\devcoach</code></> },
  ]}
  caption={<>The runtime, from <code>install.ps1</code>. Your data lives apart, in <code>~\.devcoach\</code>: the installer never touches it, not even to uninstall.</>}
/>

`devcoach install` writes into your agents' settings: the hooks in `~\.claude\settings.json`, the
devcoach skill in `~\.claude\skills\devcoach\`, Claude Code's server entry, and
`%APPDATA%\Claude\claude_desktop_config.json`. With Scoop, agents start devcoach from
`apps\devcoach\current\`, which `scoop update` keeps valid.

<details id="how-claude-code-is-wired-on-windows">
<summary>How is Claude Code wired on Windows?</summary>

Each hook, and the MCP server, starts the private `node.exe` with devcoach's script, in the exec form
(`command` plus `args`). The Stop hook in `~\.claude\settings.json`, for user `x`:

```json
{
  "type": "command",
  "command": "C:\\Users\\x\\AppData\\Local\\devcoach\\node\\node.exe",
  "args": ["C:\\Users\\x\\AppData\\Local\\devcoach\\app\\dist\\bin.js", "stop-hook"],
  "timeout": 60
}
```

Claude Code runs it without a shell, so it works with or without Git Bash, and PowerShell's
execution policy never sees it. On macOS and Linux a hook is one string (`…/bin/devcoach stop-hook`);
on Windows that string would reach Git Bash, which drops unquoted backslashes, or PowerShell, where
`npx` becomes `npx.ps1` and the execution policy refuses it. `UserPromptSubmit` is the same, with
`prompt-hook`.

For every change, CI runs this installer on a Windows runner from a freshly built zip: it checks the
private Node, the user PATH and this hook, runs the hook and `devcoach doctor`, then uninstalls. It
does not run the `irm | iex` line or Scoop.

</details>

## Update {/* #updating */}

**PowerShell line:** run it again. It replaces devcoach, downloads a newer Node.js LTS when there is a
new line (26 → 28), and runs `devcoach install` so the hooks and the skill match. If it says a folder is
in use, close Claude Code and Claude Desktop: they hold `node.exe`.

**Scoop:**

```powershell
scoop update devcoach
devcoach install
```

An install from long ago: [Upgrade an older install](./upgrade.md).

## Remove {/* #uninstall */}

**PowerShell line:** open **Settings → Apps → Installed apps** (Windows 10: **Apps & Features**), find
**devcoach** and uninstall it. From PowerShell, the same command that entry runs:

```powershell
$u = "$env:LOCALAPPDATA\devcoach\uninstall.ps1"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File $u
```

It runs `devcoach uninstall --all` (devcoach out of every agent), then removes the runtime, the PATH
entry and the Apps & Features entry. With `-InstallDir`, use that folder.

**Scoop:** take devcoach out of your agents first, because Scoop cannot:

```powershell
devcoach uninstall --all
scoop uninstall devcoach
```

Your lessons, profile, notebook and courses stay in `~\.devcoach\`. To delete them too, run
`devcoach uninstall --data` **before** removing devcoach (back up first with `devcoach backup` if you
might come back).

## If it doesn't work {/* #troubleshooting */}

| What you see | What to do |
|---|---|
| `… is in use - close Claude Code / Claude Desktop (they run devcoach) and re-run.` | An agent is running devcoach and holds `node.exe`. Close them, run the line again |
| `the release at … has no standalone zip …` | That release predates Windows support. The message names the first release that has it: ask for that one or a newer one with the version option ([Options](#options)), or leave the option out for the latest |
| `node.exe's Authenticode signature is …` | The downloaded Node is not signed as expected, so the install stops. The signature option in [Options](#options) overrides it |
| `devcoach install exited with …` | Open a new terminal and run `devcoach install` |
| `devcoach` not found in a terminal you had open | Open a new one: the PATH change reaches new processes only |
| A policy blocks `irm … \| iex` | Save the script and run it with `-ExecutionPolicy Bypass`, as in [Options](#options) |
| No lesson ever arrives | `devcoach doctor` checks the hooks, the MCP entry, the skill and the pacing |
| Windows Defender SmartScreen | Nothing to confirm: the only executable is `node.exe`, signed by the OpenJS Foundation; devcoach itself is JavaScript |

Anything else: [Troubleshooting](../troubleshooting.md).

## npm instead

With your own Node.js 24, `npm install -g devcoach` and then `devcoach install` work on Windows too:
[npm](./npx.md). With nvm-windows or fnm, read
[Node version managers](./npx.md#node-version-managers) first.

<Cards>
  <Card label="Next" title="Coaching in your agent" to="/usage/coaching">
    Onboarding and your first lesson.
  </Card>
</Cards>
