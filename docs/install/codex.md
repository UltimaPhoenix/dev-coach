---
title: Codex CLI
sidebar_label: Codex CLI (beta)
description: Connect devcoach to Codex CLI (beta) with one command, then trust its two hooks. Lessons come by themselves when one is due after a task.
keywords: [devcoach codex, codex cli mcp server, codex hooks, codex hooks trust, codex skills, codex config.toml]
---

import { Card, Cards } from "@site/src/components/Cards";
import FileTree from "@site/src/components/FileTree";
import Terminal from "@site/src/components/Terminal";
import cli from "@site/src/data/cli-output.json";

export const trustScreen = "\u001b[0m  \u001b[0;1mHooks need review\u001b[0m\u001b[0m\n\u001b[0m  \u001b[0;33m2 hooks are new or changed.\u001b[0m\u001b[0m\n\u001b[0m  Hooks can run outside the sandbox after you trust them.\u001b[0m\n\u001b[0m\u001b[0m\n\u001b[0m\u001b[0m\n\u001b[0;1m› 1. Review hooks\u001b[0m\n\u001b[0m  2. Trust all and continue\u001b[0m\n\u001b[0m  3. Continue without trusting (hooks won't run)\u001b[0m\n\u001b[0m\u001b[0m\n\u001b[0m  \u001b[0;1menter\u001b[0m confirm · \u001b[0;1mesc\u001b[0m skip\u001b[0m";

# Codex CLI (beta)

## What you get here

<Cards columns={3}>
  <Card title="Lessons by themselves" to="/how-it-works">
    When Codex finishes a task and a lesson is due, it ends its reply with one. You trust the hooks first.
  </Card>
  <Card title="Everything in the chat" to="/usage">
    Ask Codex for a lesson, a course, your lessons or your knowledge map.
  </Card>
  <Card title="The dashboard" to="/usage/web-ui">
    Say *open the devcoach dashboard*, or run `devcoach ui`.
  </Card>
</Cards>

Every agent on this computer shares your lessons in `~/.devcoach/`
([what each agent gets](./index.md#what-each-agent-gets)).

## You need

- **The `devcoach` command**, from [Homebrew](./homebrew.md) or [npm](./npx.md).
- **Node.js 24 or newer** on the PATH Codex is started with (`node --version`). Homebrew brings it.
- **A Codex CLI with hooks.** This page was checked with Codex CLI 0.171.0.
- **macOS or Linux.** On Windows the hooks are untested.

## Install

```bash
devcoach install --codex
```

Then start a new `codex` session and [trust the two hooks](#first-run). (The install works through npx
too, but then every turn starts npx twice, and without a network no lesson comes.)

### Add the server by hand

With `codex` on your PATH, the install registers devcoach's MCP server through `codex mcp add` and you can
skip this section. Otherwise it says *Manual step — codex CLI not found* and prints three lines: add them
to `~/.codex/config.toml`, and create the file if it does not exist.

```toml title="~/.codex/config.toml"
[mcp_servers.devcoach]
command = "/opt/homebrew/bin/devcoach"
args = ["mcp"]
```

Use the path the install printed, written out in full: TOML does not expand `~` or `$HOME`. This one is
Homebrew's on Apple silicon.

Without these lines Codex runs the hooks and loads the devcoach skill, but has none of the tools a lesson
needs. Rather not edit that file? [devcoach with no MCP server](./no-server.md) does not need it.

## Check it worked

<Terminal
  command="devcoach doctor"
  output={cli.doctorCodex}
  caption="After the install, on a computer with Codex CLI and no Claude Code. The → line about trust always shows: doctor cannot see whether you trusted the hooks."
/>

Look for four ✓: the two hooks, the server and the skill. If you don't use Claude Code, ignore its
lines, the red ✗ included.

In a Codex session, `/mcp` lists devcoach's tools, `/hooks` the two hooks and whether they need review, and
`/skills` the devcoach skill.

## First run

Start a new `codex` session. Codex keeps new hooks off until you trust them, and opens on this
screen:

<Terminal
  command="codex"
  output={trustScreen}
  caption={<>Codex CLI 0.171.0 on its first start after <code>devcoach install --codex</code>, redrawn from a recording of the terminal.</>}
/>

| Choice | What happens |
|---|---|
| **Review hooks** | You read each command and trust it (`t`) |
| **Trust all and continue** | Both hooks run from now on (Codex asks you to confirm) |
| **Continue without trusting** | No lesson comes by itself. `/hooks` can trust them later |

After your first task devcoach offers to set up your profile and asks how: **Automatic**
(recommended), **Automatic (Deep)**, **Guided** or **Import backup**.

Codex trusts each hook's exact command. When an install changes the command, for example when you move
from npx to Homebrew, Codex shows this screen again.

By default a lesson can come about every 10 replies. Replies in plan mode don't count.

**You're set.** How a lesson looks and how to change the pace:
[Coaching in your agent](../usage/coaching.md). The rest of this page is for later.

## What it set up

<Terminal
  command="devcoach install --codex"
  output={cli.installCodex}
  caption={<>Without <code>codex</code> on the PATH, so it prints the manual step. Captured after the Gemini CLI install: the shared skill was already there. Your own output prints the full path, not <code>~</code>.</>}
/>

<FileTree
  root="~/"
  items={[
    { name: ".codex/hooks.json", note: <>the hooks <code>Stop</code> and <code>UserPromptSubmit</code></> },
    { name: ".codex/config.toml", note: <>the server, written by <code>codex mcp add</code> or by you, never by devcoach. Codex records here which hooks you trust</> },
    { name: ".agents/skills/devcoach/", note: "the devcoach skill's files, shared with Gemini CLI" },
    { name: ".devcoach/", note: "your lessons, profile, notebook and courses, shared with every agent" },
  ]}
  caption="Where devcoach is after the install."
/>

## Update

```bash
brew upgrade devcoach        # or: npm install -g devcoach
devcoach install --codex
```

The second line updates the devcoach skill: it says what differs and asks first (Enter is yes). Codex
keeps its trust as long as the hook commands stay the same.

## Remove

```bash
devcoach uninstall --codex
```

It removes the hooks and the server. Without `codex` on your PATH it cannot remove the server: delete the
three lines of `[mcp_servers.devcoach]` from `~/.codex/config.toml` yourself. The devcoach skill stays
if Gemini CLI still uses it.

Your lessons, profile, notebook and courses stay in `~/.devcoach/`. To delete them too, run
`devcoach uninstall --codex --data`: it asks first. Back up with `devcoach backup` if you might come back.

## If it doesn't work

| What you see | What to do |
|---|---|
| No lessons, and `/hooks` says hooks need review | Trust them, as in [First run](#first-run) |
| `/mcp` lists no devcoach tools | [Add the server by hand](#add-the-server-by-hand) |
| `/hooks` lists no devcoach hooks | Run `codex features list`: `hooks` must read `true`. If it does not, add `[features]` with `hooks = true` to `~/.codex/config.toml` |
| `devcoach doctor`: *hook runs via npx* | Install the `devcoach` command, run `devcoach install --codex --force`, then trust the changed hooks |

Anything else: [Troubleshooting](../troubleshooting.md). This integration is in beta: please report what
looks wrong on [GitHub issues](https://github.com/UltimaPhoenix/dev-coach/issues).

<Cards>
  <Card label="Next" title="Coaching in your agent" to="/usage/coaching">
    Onboarding, your first lesson, and how to set the pace.
  </Card>
</Cards>
