---
title: Your own app
sidebar_label: Your own app
description: "A devcoach app of your own: your lessons, knowledge and courses in a window you install from Claude Desktop, with Claude inside. Experimental."
---

# Your own app

import ThemedShot from "@site/src/components/ThemedShot";
import { Chat, Say, Choices } from "@site/src/components/Chat";

**devcoach can be an app on your desktop, and the app is yours.** Your agent publishes a page to your
Claude account, and you install that page from Claude Desktop. It opens in its own window with your
lessons, your knowledge map and your courses, and with Claude inside to ask about them. Then you change
it by asking: *add a streak*, *show only this project*, *make it Italian*.

:::note[Experimental]

The part of Claude the app is built on is still changing. The [dashboard](./web-ui.md) stays the
complete place for your data, with every agent.

:::

<ThemedShot
  alt="The devcoach app on its Today tab: lesson counts, the lessons waiting for an answer with their three buttons, and the course in progress"
  light={require("../screenshots/app-today-light.png").default}
  dark={require("../screenshots/app-today-dark.png").default}
/>

## What you need

- **devcoach in [Claude Desktop](../install/claude-desktop.md)**, however you set up Claude Code.
  It has been tried with the entry that `devcoach install` writes, not yet with the extension.
- **Claude, in a session that can publish an artifact** to your account, to make the page: Claude Code or
  the Claude desktop app. A session that cannot says so: ask in the Claude desktop app.

Claude Desktop lets a page reach devcoach on your computer only for the person who owns the page. That
is why the app is made for you and not downloaded.

## Get it

Say *make me a devcoach app*, or type `/devcoach:app` with the Claude Code plugin.

<Chat label="Asking for the app">
  <Say who="you">Make me a devcoach app.</Say>
  <Say who="coach">I'll publish the app's page to your Claude account, private to you. **The page's code is uploaded to claude.ai; your lessons are not**: the app reads them from devcoach on this machine each time it opens. When you ask the coach inside the app, your question and the lessons it looks at go to Claude, on your account. Build it?</Say>
  <Choices options={["Yes", "No"]} picked="Yes" />
  <Say who="coach">It is published: open the link in the Claude desktop app and choose **Install as app**.</Say>
</Chat>

devcoach ships the page, tested against its own tools, and prepares it with your choices. The coach
publishes it and writes none of it. You choose the tabs, the chat panel, the course form and the menu bar
item.

**The app asks for your permission** three times: to use devcoach, when you press **Show in the menu
bar**, and the first time you ask Claude. A new version of the app asks again.

**Its icon follows your system's theme**, light or dark. After you change the theme, the Mac's Dock
shows the other icon the next time you open the app.

## What is in it

| Where | What you do there |
|---|---|
| **Today** | Lesson counts, today's lessons, the lessons waiting for your answer (✅ 💡 ❌), the course in progress with its next step. |
| **Lessons** | Each level in its colour. Search, filter (starred, couldn't follow, shared with you, level) or click a tag, then read a lesson with its code in colour, star it, answer it. |
| **Knowledge** | Your topics by group, each with its confidence. |
| **Courses** | Every course with its steps and progress. **Open course** opens it on the [dashboard](./courses.md#the-dashboard). |
| **Settings** (the gear, or the menu bar item) | Pacing, the look of the lesson card, language, your name for sharing. Each change is saved at once. |
| **Menu bar** (the tray on Windows) | While the app is open: today's count, the next step of your course, the settings. It never reminds you of anything. |

<ThemedShot
  alt="The app's Lessons tab: the list on the left, a lesson shared by someone else open on the right with its text and code"
  light={require("../screenshots/app-lesson-light.png").default}
  dark={require("../screenshots/app-lesson-dark.png").default}
/>

<ThemedShot
  alt="The app's Settings page: the pacing of the lessons, their language, your name for sharing, and a picture of each lesson card to choose from"
  light={require("../screenshots/app-settings-light.png").default}
  dark={require("../screenshots/app-settings-dark.png").default}
/>

## Claude inside

<ThemedShot
  alt="The app's Courses tab with the Ask panel open: a question about the latest lesson and Claude's answer"
  light={require("../screenshots/app-ask-light.png").default}
  dark={require("../screenshots/app-ask-dark.png").default}
/>

- **Ask.** Ask about what you learned: *what did I learn about caching?*, *explain that lesson another
  way*. Claude looks at your lessons, your topics and your courses to answer. It can only read them.
- **New course.** Say what you want to learn, or press **Make it a course** on a lesson. Claude plans the
  steps, you say what you already know, and Claude writes the course. It takes a few minutes, and you can
  use the other tabs: a line at the top shows the step being written and the time, with **Stop**. On the
  Courses tab, that course comes first. Keep the window open until it is done: nothing is saved before.
  Then the app asks whether to open the course.

Claude answers on your account, so this uses your Claude usage. It is asked only when you press a button.

## Make it yours

The page is in your account, so your agent can change it: *add a streak to my devcoach app*, *put the
weakest topics on Today*, *translate it*. The app can show only what devcoach's tools return. When you
ask for something else, the coach says so.

## What it can touch

| The app | What that covers |
|---|---|
| **It reads** | Your lessons, knowledge, courses, counts and settings. |
| **It changes, on your click** | A star, your answer to a lesson, a setting, a new course. Claude Desktop may ask you to confirm. |
| **It never does** | Deliver or log a lesson, rewrite your profile, delete anything. |
| **It cannot reach** | Your files and your programs: it asks for no such permission. |

What leaves your computer is on the [privacy page](../reference/privacy.md#your-own-app). The tools it
calls are listed in the [MCP reference](../reference/mcp-server.md#tools-for-an-app).
