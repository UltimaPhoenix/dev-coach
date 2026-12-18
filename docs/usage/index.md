---
title: Use devcoach
sidebar_label: Use devcoach
description: "What you can do with devcoach and where: lessons and courses in your agent's chat, the dashboard, your own app and the devcoach command."
keywords: [use devcoach, devcoach lessons, devcoach courses, devcoach dashboard, devcoach command line]
---

# Use devcoach

import { Card, Cards } from "@site/src/components/Cards";
import Matrix, { Legend, No, Note, Notes, Partly, Ref, Yes } from "@site/src/components/Matrix";

You use devcoach from your agent's chat, from a dashboard in your browser, and from the `devcoach`
command in a terminal. They share one profile and one lesson log, so start wherever you are.

## What do you want to do?

<Cards columns={3}>
  <Card label="Start here" title="Get a lesson and answer it" to="/usage/coaching#your-first-lesson">
    A short lesson at the end of your agent's reply, and three one-key answers.
  </Card>
  <Card label="Your profile" title="Set up, and set the pace" to="/usage/coaching#onboarding">
    How devcoach learns what you know, and how often lessons come.
  </Card>
  <Card label="Go deeper" title="Take a course" to="/usage/courses">
    A lesson you couldn't follow, or any concept, step by step from what you already know.
  </Card>
  <Card label="With others" title="Share a lesson" to="/usage/sharing">
    Hand one over as text, a link or a file, or add one you were sent.
  </Card>
  <Card label="In a browser" title="Open the dashboard" to="/usage/web-ui">
    Your lessons, knowledge map, courses and settings, served from your own computer.
  </Card>
  <Card label="On your desktop · experimental" title="Build your own app" to="/usage/app">
    Your lessons and courses in a window of their own, with Claude inside. Needs devcoach installed in
    Claude Desktop.
  </Card>
  <Card label="In a terminal" title="Use the command line" to="/usage/cli">
    Lessons, stats, settings, backups and `devcoach doctor`.
  </Card>
</Cards>

## Where you can do it

Lessons come only in the chat. Almost everything else works in all three places.

<Matrix label="What you can do in the chat, on the dashboard and in a terminal" minWidth={38}>

| What | In the chat | Dashboard | `devcoach` command |
|---|---|---|---|
| **Get a lesson** | <Yes>When one is due, or when you ask<Ref n={1} to="lessons" /></Yes> | <No>No</No> | <No>No</No> |
| **Answer a lesson** | <Yes>One key under the card</Yes> | <Yes>On the lesson's page</Yes> | <Yes>`devcoach feedback`</Yes> |
| **Read past lessons** | <Yes>Ask for them</Yes> | <Yes>Search and filters</Yes> | <Partly>`devcoach lessons`<Ref n={2} to="summary" /></Partly> |
| **Take a course** | <Yes>Ask: your agent writes it<Ref n={3} to="courses" /></Yes> | <Yes>Read it, try it, mark its steps</Yes> | <Partly>Courses and their progress</Partly> |
| **Share or import a lesson** | <Yes>Ask</Yes> | <Yes>Share and Import buttons</Yes> | <Yes>`devcoach share`, `import`</Yes> |
| **Edit the knowledge map** | <Yes>Ask</Yes> | <Yes>In place</Yes> | <Yes>`knowledge-add`, `group-add` and the like</Yes> |
| **Change the pace** | <Yes>Ask</Yes> | <Yes>Settings</Yes> | <Yes>`devcoach set`</Yes> |
| **Back up and restore** | <Yes>Ask</Yes> | <Yes>Settings</Yes> | <Yes>`devcoach backup`, `restore`</Yes> |
| **Check the setup** | <Yes>Ask, or `/devcoach:doctor`<Ref n={4} to="doctor" /></Yes> | <No>No</No> | <Yes>`devcoach doctor`</Yes> |

</Matrix>

<Notes>
<Legend />
<Note n={1} id="lessons">By itself in Claude Code, Gemini CLI (beta) and Codex CLI (beta). In Claude Desktop and other agents, when you ask ([what each agent can do](../install/index.md#what-each-agent-gets)).</Note>
<Note n={2} id="summary">`devcoach lesson <id>` prints a lesson's details and summary. The full text is in the chat and on the dashboard.</Note>
<Note n={3} id="courses">In the agents that can write a file. You read the course on the dashboard, or in the chat if you prefer ([Courses](./courses.md)).</Note>
<Note n={4} id="doctor">The slash command comes with the Claude Code plugin.</Note>
</Notes>

No `devcoach` command on your computer? The [Claude Code plugin](../install/claude-code-plugin.md) and
the Claude Desktop extension do not add one. With Node.js 24 you can run any command as
`npx -y devcoach <command>`, or
[install the command](../install/index.md#want-the-devcoach-command-too).
