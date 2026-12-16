---
title: Gemini CLI
sidebar_label: Gemini CLI (beta)
description: Connect devcoach to Gemini CLI (beta) with one command, or with the extension. Lessons come by themselves when one is due after a task.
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

<Cards columns={3}>
  <Card title="Lessons by themselves" to="/how-it-works">
    When Gemini finishes a task and a lesson is due, it ends its reply with one.
  </Card>
  <Card title="Everything in the chat" to="/usage">
    Ask Gemini for a lesson, a course, your lessons or your knowledge map.
  </Card>
  <Card title="The dashboard" to="/usage/web-ui">
    Say *open the devcoach dashboard*, or run `devcoach ui`.
  </Card>
</Cards>

Every agent on this computer shares your lessons in `~/.devcoach/`
([what each agent gets](./index.md#what-each-agent-gets)).

## You need

- **The `devcoach` command**, from [Homebrew](./homebrew.md) or [npm](./npx.md). The
  [extension](#or-the-gemini-extension) does without it.
- **Node.js 24 or newer** on the PATH Gemini is started with (`node --version`). Homebrew brings it.
- **A Gemini CLI with hooks and skills.** This page was checked with Gemini CLI 0.70.0.
- **macOS or Linux.** On Windows the hooks are untested.

## Install

```bash
devcoach install --gemini
```

Most readers should take this route. (It works through npx too, but then every turn starts npx twice,
and without a network no lesson comes.)

### Or the Gemini extension

The extension holds devcoach itself: no `devcoach` command, no npm. You update it by hand, from the next
release's zip.

Download `devcoach-gemini-extension-<version>.zip` from the
[latest release](https://github.com/UltimaPhoenix/dev-coach/releases/latest). Its files sit at the top
level, so unzip it into a folder of its own, then install from there:

```bash
unzip ~/Downloads/devcoach-gemini-extension-<version>.zip -d ~/devcoach-gemini
gemini extensions install ~/devcoach-gemini
```

Keep that folder: updates are read from it. Gemini asks you to trust it and the folder you run the
command from, lists what the extension brings, and asks you to continue.

**Use one of the two.** To switch, [remove](#remove) the first before you add the other, or every turn
can count twice.

## Check it worked

<Tabs groupId="gemini-route">
<TabItem value="command" label="Install command" default>

<Terminal
  command="devcoach doctor"
  output={cli.doctorGemini}
  caption="Right after the install, on a computer with Gemini CLI and no Claude Code."
/>

Look for four ✓: the two hooks, the server and the skill. If you don't use Claude Code, ignore its
lines, the red ✗ included.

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

Read the **Gemini CLI wiring** section. If you don't use Claude Code, ignore its lines, the red ✗
included.

</TabItem>
</Tabs>

In a Gemini session, `/mcp list` shows devcoach as **Connected**, `/skills list` the devcoach skill and
`/hooks list` the two hooks.

## First run

Start a new `gemini` session in a project folder you trust: in a folder it does not trust, Gemini starts
no MCP server. After your first task devcoach offers to set up your profile and asks how: **Automatic**
(recommended), **Automatic (Deep)**, **Guided** or **Import backup**.

:::note[Gemini asks you first]

- **The skill.** For a lesson, Gemini asks to load the devcoach skill. Allow it: the skill holds the
  coaching rules.
- **The tools.** Gemini asks before it runs a tool of a server you have not trusted. You can allow the
  whole devcoach server instead of each tool.

:::

By default a lesson can come about every 10 replies. In Gemini CLI every reply counts: its hooks are not
told about planning.

**You're set.** How a lesson looks and how to change the pace:
[Coaching in your agent](../usage/coaching.md). The rest of this page is for later.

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
    { name: ".agents/skills/devcoach/", note: "the devcoach skill's files, shared with Codex CLI" },
    { name: ".devcoach/", note: "your lessons, profile, notebook and courses, shared with every agent" },
  ]}
  caption="What the install writes."
/>

</TabItem>
<TabItem value="extension" label="Extension">

<FileTree
  root="~/"
  items={[
    { name: "devcoach-gemini/", note: "the unzipped release: keep it for updates" },
    { name: ".gemini/extensions/devcoach/", note: "Gemini's copy of it: devcoach itself, the server, the two hooks and the devcoach skill" },
    { name: ".devcoach/", note: "your lessons, profile, notebook and courses, shared with every agent" },
  ]}
  caption={<>After <code>gemini extensions install</code>. Nothing is installed or downloaded when the extension runs.</>}
/>

</TabItem>
</Tabs>

## Update

<Tabs groupId="gemini-route">
<TabItem value="command" label="Install command" default>

```bash
brew upgrade devcoach        # or: npm install -g devcoach
devcoach install --gemini
```

The second line updates the devcoach skill: it says what differs and asks first (Enter is yes).

</TabItem>
<TabItem value="extension" label="Extension">

Unzip the next release into the same folder, then update from it:

```bash
unzip -o ~/Downloads/devcoach-gemini-extension-<version>.zip -d ~/devcoach-gemini
gemini extensions update devcoach
```

Gemini asks for the same consent as at install. A folder `~/.devcoach/gemini-ext/`, left by an older
extension, is no longer used: you can delete it.

</TabItem>
</Tabs>

## Remove

<Tabs groupId="gemini-route">
<TabItem value="command" label="Install command" default>

```bash
devcoach uninstall --gemini
```

<Terminal command="devcoach uninstall --gemini" output={cli.uninstallGemini} />

The devcoach skill stays if Codex CLI still uses it.

</TabItem>
<TabItem value="extension" label="Extension">

```bash
gemini extensions uninstall devcoach
```

Gemini removes its copy of the extension, devcoach included.

</TabItem>
</Tabs>

Your lessons, profile, notebook and courses stay in `~/.devcoach/`. To delete them too, run
`npx -y devcoach uninstall --gemini --data`: it asks first. Back up with `npx -y devcoach backup` if you
might come back.

## If it doesn't work

| What you see | What to do |
|---|---|
| `gemini mcp list`: *MCP servers are configured but disabled because this folder is untrusted.* | Trust the folder when Gemini asks, or with `/permissions trust` |
| devcoach is **Disconnected** in `gemini mcp list`, in a trusted folder (extension) | Gemini found no Node 24 or newer on its PATH: the [check](#check-it-worked) names the Node it finds |
| `/hooks list` shows no devcoach hooks | `hooksConfig.enabled` must not be `false` in Gemini's `settings.json`. Then restart Gemini |
| `devcoach doctor`: *devcoach hooks are registered TWICE (extension + settings.json)* | Keep the extension: `npx -y devcoach uninstall --gemini` takes the other one out |
| `devcoach doctor`: *hook runs via npx* | Install the `devcoach` command, then run `devcoach install --gemini --force` |

Anything else: [Troubleshooting](../troubleshooting.md). This integration is in beta: please report what
looks wrong on [GitHub issues](https://github.com/UltimaPhoenix/dev-coach/issues).

<Cards>
  <Card label="Next" title="Coaching in your agent" to="/usage/coaching">
    Onboarding, your first lesson, and how to set the pace.
  </Card>
</Cards>
