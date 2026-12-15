---
title: Your own app
sidebar_label: Your own app
description: "A devcoach app of your own: your lessons, knowledge and courses in a window you install from the Claude desktop app, with Claude inside. Experimental."
---

# Your own app

import ThemedShot from "@site/src/components/ThemedShot";
import { Chat, Say, Choices } from "@site/src/components/Chat";

**devcoach can be an app on your desktop, and the app is yours.** You ask your agent for it. It
publishes a page to your Claude account, and you install that page from the Claude desktop app.
It opens in its own window with your lessons, your knowledge and your courses, and with Claude
inside to ask about them. Then you reshape it by asking: *add a streak*, *show only this
project*, *make it Italian*.

:::note[Experimental]

The app needs the Claude desktop app, and the part of Claude it is built on is new and still
changing. The [dashboard](./web-ui.md) stays the complete place for your data, with every agent.

:::

<ThemedShot
  alt="The devcoach app on its Today tab: lesson counts, the lessons waiting for an answer with their three buttons, and the course in progress"
  light={require("../screenshots/app-today-light.png").default}
  dark={require("../screenshots/app-today-dark.png").default}
/>

## What you need

- **The Claude desktop app, with devcoach connected in it**: the extension or `devcoach install`
  ([Claude Desktop](../install/claude-desktop.md)). A page reaches devcoach on your computer only
  inside that app, and only for the person who owns the page.
- **An agent that can publish an artifact** to your Claude account.

That is why the app is built for you and not downloaded: one made by somebody else could not
reach your devcoach.

## Get it

Say *make me a devcoach app*. With the Claude Code plugin, `/devcoach:app` does the same.

<Chat label="Asking for the app">
  <Say who="you">Make me a devcoach app.</Say>
  <Say who="coach">I'll publish the app's page to your Claude account, private to you. **The page's code is uploaded to claude.ai; your lessons are not**: the app reads them from devcoach on this machine each time it opens. When you ask the coach inside the app, your question and the lessons it looks at go to Claude, on your account. Build it?</Say>
  <Choices options={["Yes", "No"]} picked="Yes" />
  <Say who="coach">It is published: open the link in the Claude desktop app and choose **Install as app**. The app asks once to use devcoach, and again the first time it shows its menu bar item and the first time it asks Claude.</Say>
</Chat>

The coach does not write the app from nothing. devcoach ships a page that is tested against its
own tools, and the coach publishes that page with your choices set: which tabs, the chat panel,
the course form, the menu bar item.

## What is in it

| Where | What you do there |
|---|---|
| **Today** | Lesson counts, today's lessons, the lessons still waiting for your answer (✅ 💡 ❌), the course in progress with its next step. |
| **Lessons** | Search and filter (starred, couldn't follow, shared with you), read a lesson, star it, answer it. |
| **Knowledge** | Your topics by group, each with its confidence. |
| **Courses** | Every course with its steps and progress. **Open course** opens it in the [dashboard](./courses.md#the-dashboard), where a course is read. |
| **Menu bar** | While the app is open: today's count, the next step of your course. It shows what is there and never reminds you of anything. |

<ThemedShot
  alt="The app's Lessons tab: the list on the left, a lesson shared by someone else open on the right with its text and code"
  light={require("../screenshots/app-lesson-light.png").default}
  dark={require("../screenshots/app-lesson-dark.png").default}
/>

## Claude inside

<ThemedShot
  alt="The app's Courses tab with the Ask panel open: a question about the latest lesson and Claude's answer"
  light={require("../screenshots/app-ask-light.png").default}
  dark={require("../screenshots/app-ask-dark.png").default}
/>

- **Ask.** A panel where you ask about what you learned: *what did I learn about caching?*,
  *explain that lesson another way*. Claude looks at your lessons, your topics and your courses
  to answer. It can read them and nothing more.
- **New course.** Say what you want to be taught, or press **Make it a course** on a lesson.
  Claude plans the steps, you say what you already know, and Claude writes the course to the
  same document contract the coach in the chat follows. devcoach stores it, and the app asks
  the usual question: open it now? A course opens in the dashboard. Writing takes a few minutes:
  a line at the top of every tab shows the step being written and the time, with *Stop*. Keep the
  window open until it is done; nothing is saved before.

Claude answers on your account: it uses your Claude usage, and your question and the lessons it
looks at are sent to Claude. Claude is asked only when you press a button.

## Make it yours

The page is in your account, so your agent can change it: *add a streak to my devcoach app*,
*put the weakest topics on Today*, *translate it*. It shows what devcoach's tools return. For
what they do not return, the coach says so and adds nothing invented. Each new version of the
app asks for its permissions again.

## What it can touch

| The app | What that covers |
|---|---|
| **It reads** | Your lessons, knowledge, courses, counts and settings. |
| **It changes, on your click** | A star, your answer to a lesson, a new course. The Claude desktop app may ask you to confirm. |
| **It never does** | Deliver or log a lesson, change the lesson pacing or your profile, delete anything. The coach in the chat and the dashboard do those. |
| **It cannot reach** | Your files and your programs: it asks for no such permission. |

Where things go is on the [privacy page](../reference/privacy.md#your-own-app). The tools it
calls are listed in the [MCP reference](../reference/mcp-server.md#tools-for-an-app).
