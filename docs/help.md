---
title: Help
sidebar_label: Help
description: "devcoach is not doing what you expect? Run its check, find what you see, or read the questions people ask."
keywords: [devcoach help, devcoach troubleshooting, devcoach doctor, devcoach FAQ, no lesson appears]
---

# Help

import { Card, Cards } from "@site/src/components/Cards";

## First, run the check

devcoach can check your whole setup: the server, the hooks, the devcoach skill and the pace. It says what
is wrong, and why the next task would or would not bring a lesson.

| You have | Run |
|---|---|
| The Claude Code plugin | `/devcoach:doctor`, in Claude Code |
| The `devcoach` command | `devcoach doctor`, in a terminal |
| Claude Desktop, Cursor or another agent | Ask in the chat: *check my devcoach setup*. No devcoach tools there? See [your agent's page](./install/index.md) |
| None of these | `npx -y devcoach doctor`, in a terminal, with Node.js 24 or newer |

[How to read what it prints →](./troubleshooting.md#doctor)

## What do you see?

<Cards columns={3}>
  <Card title="No lesson appears" to="/troubleshooting#no-lessons">
    Your agent finishes tasks and nothing follows.
  </Card>
  <Card title="The agent cannot start devcoach" to="/troubleshooting#mcp-server-not-connecting">
    "Failed to connect", or devcoach is missing from the agent's tools.
  </Card>
  <Card title="Node is too old" to="/troubleshooting#node-version-error">
    A message that devcoach needs Node 24 or newer.
  </Card>
  <Card title="devcoach is there twice" to="/troubleshooting#hooks-twice">
    The check says TWICE: two installs in one agent.
  </Card>
  <Card title="A newer devcoach upgraded the database" to="/troubleshooting#database-newer">
    Reading works; saving is refused.
  </Card>
  <Card title="Something else" to="/troubleshooting#symptoms">
    The messages devcoach shows, and where each fix is.
  </Card>
</Cards>

## Have a question?

<Cards columns={3}>
  <Card title="What devcoach is" to="/faq#about">
    What it does, how it differs from inline explanations, what a course is.
  </Card>
  <Card title="Getting lessons" to="/faq#getting-lessons">
    Why none has come yet, how to change the pace, sharing.
  </Card>
  <Card title="Your data and privacy" to="/faq#your-data-and-privacy">
    Where it is stored and what leaves your computer.
  </Card>
  <Card title="Install and agents" to="/faq#install-and-agents">
    Which agents work, and what each one gets.
  </Card>
  <Card title="Cost and license" to="/faq#cost-and-license">
    Free for everyone, and what AGPL-3.0 means for you.
  </Card>
  <Card title="What a word means" to="/glossary">
    Hook, cue, skill, pace and the rest, each in a sentence or two.
  </Card>
</Cards>

## Still stuck?

[Open an issue on GitHub](https://github.com/UltimaPhoenix/dev-coach/issues) and paste what
`devcoach doctor` prints. If the problem is that lessons don't come, add a
[trace of the hooks](./troubleshooting.md#hook-trace) too.
