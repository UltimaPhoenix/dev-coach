---
title: Gemini CLI
sidebar_label: Gemini CLI (beta)
description: Install devcoach in Gemini CLI (beta) with one command or the extension. Two hooks cue a lesson when one is due; the devcoach skill and the MCP server come with them.
keywords: [devcoach gemini cli, gemini cli mcp server, gemini cli extension, gemini cli hooks, gemini cli skills]
---

import { Card, Cards } from "@site/src/components/Cards";
import FileTree from "@site/src/components/FileTree";
import Terminal from "@site/src/components/Terminal";
import cli from "@site/src/data/cli-output.json";
import Tabs from "@theme/Tabs";
import TabItem from "@theme/TabItem";

# Gemini CLI (beta)

## What you get here

<Cards columns={4}>
  <Card title="Automatic lessons" to="/how-it-works">

When Gemini finishes a task and a lesson is due, a hook cues one.

  </Card>
  <Card title="The devcoach skill" to="/usage/coaching">

How to teach you. Gemini loads it for each lesson.

  </Card>
  <Card title="MCP server" to="/reference/mcp-server">

Tools Gemini calls to save lessons and read your profile.

  </Card>
  <Card title="Web dashboard" to="/usage/web-ui">

Ask Gemini to *open the devcoach dashboard*, or run `devcoach ui`.

  </Card>
</Cards>

Every agent on this computer shares your profile and lessons in `~/.devcoach/`
([what each agent gets](./index.md#what-each-agent-gets)).

## You need

- **Node.js 24 or newer** on the PATH your agent uses (`node --version`). Homebrew, Scoop and the
  Windows installer install it for you.
- **devcoach installed** ([Homebrew](./homebrew.md), [npm](./npx.md), [Windows](./windows.md)), or npm
  and the network for npx. The [extension](#or-the-gemini-extension) holds its own devcoach.
- **A Gemini CLI with hooks and skills.** This page was checked with Gemini CLI 0.70.0, where hooks
  are on by default.
- **macOS or Linux.** This integration is in beta, and on Windows its hooks are untested.

## Install

```bash
devcoach install --gemini
```

Most readers should take this route, with devcoach installed: the hooks call it directly, nothing
downloads on a turn, and you get the `devcoach` command too. Without devcoach installed,
`npx -y devcoach install --gemini` works as well, but its hooks then start npx twice per turn, and npx
asks the npm registry at every start. Offline, each hook waits out npm's network retries (over a
minute in our test), longer than the agent lets a devcoach hook run (60 seconds at most), so no lesson
is cued.

### Or the Gemini extension

| | Install command | Extension |
|---|---|---|
| npm and the network to start | Not with devcoach installed; npx needs both | No: the extension holds devcoach itself |
| Offline | Yes with devcoach installed; through npx, no lesson is cued ([why](#install)) | Yes |
| Updates | Upgrade devcoach, run the install again | The next release's zip, then `gemini extensions update` |
| The `devcoach` command | Yes, with devcoach installed | No: `npx -y devcoach …` |
| Remove with | `devcoach uninstall --gemini` | `gemini extensions uninstall devcoach` |

Download `devcoach-gemini-extension-<version>.zip` from the
[latest release](https://github.com/UltimaPhoenix/dev-coach/releases/latest). Its files sit at the top
level, so unzip it into a folder of its own, then install from there:

```bash
unzip ~/Downloads/devcoach-gemini-extension-<version>.zip -d ~/devcoach-gemini
gemini extensions install ~/devcoach-gemini
```

Keep that folder: Gemini installs a copy and reads updates from it. Gemini asks you to trust that
folder and the one you run the command from, then lists what the extension brings (the devcoach MCP
server, a warning that it contains hooks, the devcoach skill) and asks you to continue.

:::warning[Pick one route]

Don't run `devcoach install --gemini` next to the extension. It skips the hooks and the skill, but
adds a second devcoach server to `~/.gemini/settings.json`, and Gemini then uses that one instead of
the extension's. To switch routes, [remove](#remove) the first one before you add the other.

:::

## Check it worked

<Tabs groupId="gemini-route">
<TabItem value="command" label="Install command" default>

<Terminal
  command="devcoach doctor"
  output={cli.doctorGemini}
  caption="Right after the install, on a computer with Gemini CLI and no Claude Code."
/>

Look for four ✓: the two hooks, the skill and the server.
`devcoach doctor` always checks Claude Code first. If you don't use Claude Code, ignore its lines,
the red ✗ included. Through npx, each hook adds a `hook runs via npx` line: the cost described in
[Install](#install).

</TabItem>
<TabItem value="extension" label="Extension">

The extension adds no `devcoach` command; run its own devcoach instead (macOS or Linux):

```bash
node ~/.gemini/extensions/devcoach/dist/bin.js doctor
```

<Terminal
  command="node …/dist/bin.js doctor"
  output={cli.doctorExtension}
  caption={<>The extension's own devcoach. The server comes from the extension, so the line about <code>settings.json</code> is expected.</>}
/>

Read the **Gemini CLI wiring** section. `devcoach doctor` always checks Claude Code first. If you
don't use Claude Code, ignore its lines, the red ✗ included.

</TabItem>
</Tabs>

Gemini's own checks: `gemini mcp list` (or `/mcp list` in a session) shows devcoach as
**Connected**, `gemini skills list` (`/skills list`) shows the devcoach skill and its folder, and
`/hooks list` in a session shows the two hooks.

## First run

Start a new `gemini` session in a project folder you trust: Gemini loads servers, hooks and skills
when a session starts, and connects no MCP server in a folder it does not trust.

After your first task devcoach offers to set up your profile and asks how: **Automatic**
(recommended), **Automatic (Deep)**, **Guided** or **Import backup**.

:::note[Gemini asks you first]

- **The skill.** When the cue has Gemini load the devcoach skill, Gemini asks you to allow it, with
  the skill's name, purpose and folder. Allow it, or devcoach cannot follow its own rules. Gemini's
  docs say it asks each time a skill is triggered in a session.
- **The tools.** Gemini asks before it runs a tool from an MCP server you have not trusted,
  devcoach's included. You can allow the whole devcoach server instead of each tool.

:::

The pace is yours to set: by default about one cue every 10 interactions in a chat session, at most
2 lessons a day, at least 4 hours apart, and never one that interrupts a course
([Coaching in your agent](../usage/coaching.md)). Gemini sends its hooks no plan-mode flag, so every
turn counts, planning included.

**You're set.** The rest of this page is for later:
[what the install changed](#what-it-set-up), [updating](#update), [removing](#remove) and
[fixes](#if-it-doesnt-work).

## What it set up

<Tabs groupId="gemini-route">
<TabItem value="command" label="Install command" default>

<Terminal
  command="devcoach install --gemini"
  output={cli.installGemini}
  caption="With devcoach from npm on Node from nvm, the install also says its commands are tied to that Node version."
/>

<FileTree
  root="~/"
  items={[
    { name: ".gemini/settings.json", note: <>the server (<code>mcpServers.devcoach</code>) and the hooks <code>AfterAgent</code> and <code>BeforeAgent</code></> },
    { name: ".agents/skills/devcoach/", note: "the devcoach skill, shared with Codex CLI", children: [
      { name: "SKILL.md", note: "how to teach you" },
      { name: "references/", note: "five more files: onboarding, calibration, review, sharing, courses" },
      { name: ".devcoach-version", note: "the version this copy came from" },
    ] },
    { name: ".devcoach/", note: "your lessons, profile, notebook and courses: created at onboarding, shared with every agent" },
  ]}
  caption={<>What the install writes. With <code>gemini</code> on your PATH it registers the server through <code>gemini mcp add</code>, which writes the same file.</>}
/>

</TabItem>
<TabItem value="extension" label="Extension">

<FileTree
  root="~/"
  items={[
    { name: "devcoach-gemini/", note: "the unzipped release: keep it for updates" },
    { name: ".gemini/extensions/devcoach/", note: "Gemini's copy of the extension", children: [
      { name: "gemini-extension.json", note: "starts the MCP server: node dist/bin.js mcp" },
      { name: "hooks/hooks.json", note: "the AfterAgent and BeforeAgent hooks: two commands that run dist/bin.js" },
      { name: "skills/devcoach/", note: "the devcoach skill and its references" },
      { name: "dist/bin.js", note: "devcoach itself, in one file" },
      { name: "assets/", note: "what devcoach reads when it runs: the dashboard's files, the skill" },
    ] },
    { name: ".devcoach/", note: "your lessons, profile, notebook and courses: created at onboarding, shared with every agent" },
  ]}
  caption={<>After <code>gemini extensions install</code>. Nothing is installed or downloaded when the extension runs.</>}
/>

</TabItem>
</Tabs>

How the hooks decide: [How it works](../how-it-works.md). Your data:
[Privacy & security](../reference/privacy.md).

## Update

<Tabs groupId="gemini-route">
<TabItem value="command" label="Install command" default>

Upgrade devcoach the way you installed it, then run the install again:

```bash
brew upgrade devcoach        # or: npm install -g devcoach@latest
devcoach install --gemini
```

The hooks and the server already run the new version; the second command refreshes the devcoach
skill, and `devcoach doctor` says when it is out of date. Through npx, npx runs the newest devcoach
whenever it is online; run `npx -y devcoach install --gemini` again to refresh the skill.

</TabItem>
<TabItem value="extension" label="Extension">

Unzip the next release into the same folder, then update from it:

```bash
unzip -o ~/Downloads/devcoach-gemini-extension-<version>.zip -d ~/devcoach-gemini
gemini extensions update devcoach
```

Gemini compares the folder's version with the installed one, shows the same consent as at install,
and reports both versions.

</TabItem>
</Tabs>

## Remove

<Tabs groupId="gemini-route">
<TabItem value="command" label="Install command" default>

```bash
devcoach uninstall --gemini
```

<Terminal command="devcoach uninstall --gemini" output={cli.uninstallGemini} />

It removes the server and the hooks from `~/.gemini/settings.json`. The devcoach skill in
`~/.agents/skills/devcoach/` goes too, unless Codex CLI still uses it.

</TabItem>
<TabItem value="extension" label="Extension">

```bash
gemini extensions uninstall devcoach
```

Gemini removes its copy of the extension, devcoach included. A folder `~/.devcoach/gemini-ext/` was
left by an earlier extension, which downloaded devcoach there: it is no longer used and you can
delete it; your lessons are not in it.

</TabItem>
</Tabs>

Your lessons, profile, notebook and courses stay in `~/.devcoach/`. To delete them too, run
`devcoach uninstall --gemini --data` (`npx -y devcoach …` without devcoach installed); it asks first.
Back up with `devcoach backup` if you might come back.

## If it doesn't work

| What you see | What to do |
|---|---|
| `gemini mcp list`: *MCP servers are configured but disabled because this folder is untrusted.* | Gemini connects no MCP server in a folder it does not trust, user-level ones included. Trust the folder when Gemini asks, or with `/permissions trust` |
| No lessons, and devcoach shows **Disconnected** in `gemini mcp list` in a trusted folder (extension) | Gemini could not start the extension's devcoach, and its hooks cue nothing. The usual cause is no Node 24 or newer on the PATH Gemini was started with: the [terminal check](#check-it-worked) names the Node it finds |
| `/hooks list` shows no devcoach hooks | Check that `hooksConfig.enabled` is not `false` in Gemini's `settings.json`, then restart Gemini |
| `devcoach doctor`: *devcoach hooks are registered TWICE (extension + settings.json)* | Both routes are wired and every turn counts twice. Keep one: `devcoach uninstall --gemini` |
| `devcoach doctor`: *hook runs via npx* | Expected through npx. Install devcoach, then run `devcoach install --gemini` again |

**Beta.** The coaching engine is the one Claude Code uses; the wiring for this agent is newer, and
untested on Windows. Please report anything odd on
[GitHub issues](https://github.com/UltimaPhoenix/dev-coach/issues). Anything else:
[Troubleshooting](../troubleshooting.md).

<Cards>
  <Card label="Next" title="Coaching in your agent" to="/usage/coaching">
    Onboarding, your first lesson, and how to set the pace.
  </Card>
</Cards>
