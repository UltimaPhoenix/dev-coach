---
title: Vision & roadmap
sidebar_label: Vision & roadmap
description: "Free, local, open source and not for sale. Shipped: courses, a lesson card in the format you choose, and lessons in your language. Exploring: a learning path across topics, a course offered when a topic keeps coming back, and a 3.0 that runs as CLI only or MCP only."
keywords: [devcoach roadmap, open source AI coaching, learning paths, developer knowledge map]
---

# Vision & roadmap

import { Card, Cards } from "@site/src/components/Cards";
import { Stop, Timeline } from "@site/src/components/Timeline";

Where devcoach is going, and what stays the same on the way: the promises first, then what has
shipped and what we're exploring next.

## What never changes

<Cards columns={3}>
<Card title="Local-first for individuals">

Your coaching data lives on your machine, with no account and no telemetry. That is a deliberate
design, and it stays.

</Card>
<Card title="Free for everyone">

Using devcoach costs nothing, at home or at work, and always will.

</Card>
<Card title="Unobtrusive by default">

One short lesson when one is due, at a pace you set, or only when you ask for one. Nothing to open
or maintain.

</Card>
</Cards>

## Not commercialized

devcoach is free and open source under AGPL-3.0, and **it is not being commercialized**. There is
no paid tier, no subscription, no commercial license on offer, and **no plans to sell the core
tool**.

If anything is ever sold, it would be a **separate, derivative product** built alongside devcoach,
never a paywall bolted onto the tool you already use.

Using devcoach, at home or at work, never puts your own code under the AGPL. The AGPL's conditions
are about devcoach itself: a copy you pass on goes with its source, and if you distribute a modified
devcoach, or run one as a network service, you release your changes under the AGPL too. Embedding devcoach in a **closed-source product** is not
covered; if that is ever your case, open an issue and it will be considered case by case.
[License & commercial use](./reference/license) has the details and examples.

## Roadmap

What has shipped, what comes next, and the ideas we're exploring. The ideas are not a commitment.
Each release, change by change, is on [What's new](./news.md).

<Timeline
  label="devcoach releases with their dates, then what comes next"
  caption={<>Release dates from the <a href="https://github.com/UltimaPhoenix/dev-coach/blob/main/CHANGELOG.md">changelog</a>.</>}
>
<Stop version="2.7.0" date="2026-10-06" title="Guided setup" to="/install/claude-code-plugin">`/devcoach:setup`; `doctor` checks Claude Desktop.</Stop>
<Stop entry="Windows, in one line" title="Windows" to="/install/windows">A one-line installer, and Scoop (beta).</Stop>
<Stop entry="The lesson card comes in devcoach's teal" title="Lesson card formats" to="/usage/coaching#choosing-how-the-card-looks">A quote in devcoach's teal; four formats to choose from.</Stop>
<Stop entry="Choose the language of lessons and courses: language" title="Your language, your dates" to="/usage/coaching#choosing-the-language-of-lessons-and-courses">Lessons and courses in the language you choose; days on your calendar.</Stop>
<Stop entry="Your own devcoach app" title="Your own app" to="/usage/app">Your lessons and courses in a desktop app you shape, with Claude inside (experimental).</Stop>
<Stop when="exploring" status="exploring" title="Ideas" to="#exploring">A learning path; a course when a topic keeps coming back; devcoach as a CLI alone.</Stop>
</Timeline>

**In progress:** in the Claude Desktop chat, the lesson card drawn by devcoach itself, in the format
you chose, instead of the plain quote the model writes. It is still being checked in the app.

### Exploring

Three directions we find interesting, written down to invite discussion.

<Cards columns={3}>
<Card title="A learning path across topics">

devcoach already knows where you're weak: topics with low confidence on your knowledge map, lessons
you marked ❌, patterns the notebook flags. Today each lesson still starts from the task your agent
just finished. The idea is to connect those gaps into an order: the next thing to learn, and the one
after.

</Card>
<Card title="A course when a topic keeps coming back">

Today the coach offers a [course](./usage/courses.md) once, when you answer *couldn't follow* under a
lesson, or starts one when you ask. The idea is to offer one by itself when the same topic keeps
getting ❌.

</Card>
<Card title="A CLI alone, with no MCP server">

With the [Claude Code plugin](./install/claude-code-plugin.md#full-mcp), devcoach already runs as an
MCP server alone, with no command line to install. The idea is the other half: all CLI, for an agent
that runs commands and has no MCP server to start.

</Card>
</Cards>

## Shape the roadmap

Have a feature request, a use case the current tool doesn't cover, or thoughts on any of the ideas
above? [Open an issue on GitHub](https://github.com/UltimaPhoenix/dev-coach/issues): feature
requests, feedback and questions all live there.
