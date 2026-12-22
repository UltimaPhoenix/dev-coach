---
title: Courses
sidebar_label: Courses
description: "A course is a step-by-step path from a lesson you couldn't follow, or any concept: how it starts, how the coach finds where you stand, and how you follow it on the dashboard."
---

# Courses

import { Chat, Say, Choices } from "@site/src/components/Chat";
import { DemoCourse } from "@site/src/components/Tour";
import Clip from "@site/src/components/Clip";

**Couldn't follow a lesson? devcoach makes you a course.** Another lesson at the same level doesn't
help when the first was too much. A course is a step-by-step path that starts where you actually
stand, and devcoach finds that starting point by asking.

Your agent writes the course as a file, so it takes an agent that can write files: Claude Code, Gemini
CLI *(beta)*, Codex CLI *(beta)*, or an editor's agent such as Cursor's
([what each agent can do](../install/index.md#what-each-agent-gets)). In Claude Desktop,
[your own app](./app.md) *(experimental)* can have one written. You follow it on the dashboard, at your own
pace.

## From ❌ to a course

This is one course from start to finish, on the documentation's demo data. The questions are worded as
an example.

### 1 · You say you couldn't follow

Answer `n` under a lesson card and the coach offers a course, once.

<Chat label="After a lesson on cache stampedes">
  <Say who="coach">Did that land? ✅ knew it (y) · 💡 understood (u) · ❌ couldn't follow (n)</Say>
  <Say who="you">n</Say>
  <Say who="coach">Want a step-by-step course on this? 🎓</Say>
  <Say who="you">yes</Say>
</Chat>

Say yes and it begins right there. Say nothing and nothing happens: you can start the course whenever
you like ([other ways to start](#other-ways-to-start)).

### 2 · It asks what you already know

One question per message, from the concept you want down to one you know. A *no* goes one level down;
a *yes* is where the course starts.

<Chat label="Finding where to start">
  <Say who="coach">To explain how to stop a **cache stampede** I first need **single-flight rebuilds**. Do you know what it means to let one request rebuild a key while the others wait?</Say>
  <Choices options={["Yes", "Roughly", "No"]} picked="No" />
  <Say who="coach">Under that sits **the thundering herd**. Do you know what happens when many readers miss the cache at the same moment?</Say>
  <Choices options={["Yes", "Roughly", "No"]} picked="No" />
  <Say who="coach">And under that, **cache keys with a TTL**. Do you know what a TTL does to a cached value?</Say>
  <Choices options={["Yes", "Roughly", "No"]} picked="Yes" />
  <Say who="coach">So: cache keys with a TTL ✓ → the thundering herd ✗ → single-flight rebuilds ✗. I'll start from one key and its readers.</Say>
</Chat>

In Claude Code the three answers are choices you click; Gemini CLI and Codex CLI ask in text. *Roughly*
counts as known, with a short refresher as the first step. The questions stop at something you know, at
a topic rated 6 or more in your profile, or after five levels.

### 3 · It writes your course

It plans three to seven short steps, one idea each, from what you know up to the concept. Then it
writes the course as **one self-contained HTML document** on your computer, which shows one step at a
time. Every step has the idea, a worked example (from the work that led to the lesson, when it can), a
*Try it* box and a *Check yourself* question. This is the course of the conversation above. It is the
real document, and it runs here:

<div className="margin-bottom--lg">
  <DemoCourse
    caption={{
      still: "The course in the dashboard, on its third step. Run it to move through the steps yourself.",
      running: "The course document itself, framed here as the dashboard frames it. In the dashboard your progress is saved step by step.",
    }}
    shot={{
      light: require("../screenshots/course-cache-stampede-light.png").default,
      dark: require("../screenshots/course-cache-stampede-dark.png").default,
    }}
  />
</div>

### 4 · It asks whether to open it

When the document is written the coach asks one thing: open it now?

<Chat label="The course is ready">
  <Say who="coach">**From a cache miss to a stampede** is ready: 5 steps. Open it now?</Say>
  <Choices options={["Yes", "No"]} picked="Yes" />
  <Say who="coach">It is open in your browser: `http://localhost:7860/courses/from-a-cache-miss-to-a-stampede`. Tick each step off there with *✓ Mark done*.</Say>
  <Say who="coach">Next time: say *open my course*, or run `devcoach ui --open` in a terminal. You can also take it here in the chat (say *teach it here*), but I don't recommend it: the live examples and the checks only run in the page. Stuck on a step? Tell me which one.</Say>
</Chat>

- **Yes** starts the dashboard if it is not running, opens the course in your browser on the first step
  you have not done, and gives you the link. You read the step, try its example, answer its check and
  press *✓ Mark done*.
- **No** opens nothing. The course is saved.

Either way the coach tells you how to open it from then on:

| Way | What happens |
|---|---|
| **Say it** | *open my course*, to your agent. It opens on the first step you have not done |
| **Type it** | `/devcoach:course continue` in Claude Code with the plugin. In a terminal, `devcoach ui --open` (`npx -y devcoach ui --open` without the command): the course is under **Courses** |
| **Open the file** | The coach gives it as a link. It opens in any browser without the dashboard, and keeps no progress |

You can also decide in advance: ask for the course *and open it when it is ready*, and the coach does
that without asking.

**The coach stays your tutor, wherever you read.** Say *I'm stuck on step 3*, or paste what an example
printed, and it explains that step another way.

### In the chat {/* #in-the-chat */}

The coach also teaches a course in the chat, when you say *teach it here*. It does not recommend it:
the examples you can edit and run are only in the page. Each step gets one message, with the idea in a
few lines and the check question.

<Chat label="Step 1 of 5">
  <Say who="coach">**One key, many readers.** A cache key with a TTL is a promise with a deadline: until the deadline every reader gets the copy; after it, the first reader finds nothing and goes to the origin. With a hot key the first reader is not alone. The whole step, with its live example, is step 1 of the document.</Say>
  <Say who="coach">A hot key expires and the rebuild takes 300 ms. Who calls the origin?</Say>
  <Choices
    stacked
    options={[
      "The first reader only, the others wait for its result",
      "Every reader that arrives during those 300 ms",
      "Nobody: the cache keeps serving the old value",
      "Not sure",
    ]}
    picked="Every reader that arrives during those 300 ms"
  />
  <Say who="coach">Right. Step 1 is done: 1 of 5.</Say>
</Chat>

A correct answer marks the step done and moves on. After a wrong one the coach explains it another way;
after two, it offers to split the step in two. Say *skip* to skip a step and *later* to pause. Steps
you ticked off on the dashboard count.

### While a course is in progress {/* #what-happens-next */}

- **Coming back.** *Continue the course* says where you are and opens it on the next step. *Continue
  here* goes on in the chat.
- **Set aside, not lost.** Tell the coach to drop a course and it is *abandoned*: its steps stay as you
  left them. To take it up again, say *resume my course*, press **Resume course** on its
  [dashboard page](#the-dashboard), or run `devcoach course <id> --resume`. It goes on from the first
  step you have not done. With no course in progress, *continue the course* offers the ones you set
  aside, and resumes only the one you pick.
- **Lessons keep coming** for the rest of your work. None
  interrupts the course itself. [To stop them until the course is over](./coaching.md#staying-unobtrusive),
  set `nudge_in_course` to `pause`.
- **At the end**, if the course grew from a lesson you couldn't follow, the coach offers once to mark
  that lesson as understood.

## Other ways to start

You don't have to wait for a ❌. Start a course on any lesson, or on any concept at all:

```text title="In Claude Code (plugin)"
/devcoach:course                   # the newest ❌, else your newest lesson
/devcoach:course node error event  # the lesson these words describe
/devcoach:course logarithms        # a concept, when no lesson matches
/devcoach:course continue          # the course in progress
```

Or just ask: *"explain this properly"*, *"teach me X from the basics"*, *"start a course
on the HTMX redirect lesson"*.

- **You never need a lesson's ID.** A few words of its title are enough. When several lessons match, you
  pick one from a list, or *none* for a free concept.
- **If that lesson already has a course**, the coach asks first: continue it, redo it, keep both, or
  cancel.
- **Someone invited you to a course?** Hand your agent the invitation: it offers to start a course with
  the same goal, written for you. To invite someone to yours, use **↗ Share** on its page:
  [Sharing a course](./sharing.md#sharing-a-course).

## The dashboard

<Clip
  alt="A course page in the dashboard: clicking steps 2 and 3 in the step list switches the document to each step, then Mark done on step 3 moves the progress from 2/5 to 3/5"
  mp4={require("../clips/course-steps.mp4").default}
  webm={require("../clips/course-steps.webm").default}
  poster={require("../clips/course-steps.png").default}
  width={1640}
  height={1074}
/>

**Courses**, in the menu at the top, lists every course with its progress and the lesson it grew from. A
course opens on the first step you have not done. Beside the document is the list of steps: click one
to show it, then *Mark done*, *Skip* or *Reopen* it. *About this course* has the goal and what you
said you knew. *⋯ → Delete course…* removes the course and its folder; the lesson stays.

A course you abandoned can still be read. Its steps are not ticked off while it is set aside: the bar
above the document says how far you got, and **Resume course** makes it active again, on the first
step you have not done.

While your agent writes a course, it is listed as *being written*, and the page looks again by itself
until the course is there. If the document has not come after half an hour, it is listed as *not
finished*: ask your agent to continue the course.

<details>
<summary>Is a course safe to open?</summary>

Your agent wrote the document, so the dashboard confines it. It runs in a sandboxed frame
(`sandbox="allow-scripts allow-forms"`), and a Content-Security-Policy applies the same limits when you
open its dashboard address in a tab of its own. Under that policy the document cannot request anything
from the web (scripts, styles, images, fonts or a fetch), post a form, open a window or a dialog, or
read or change the dashboard. Scripts inside it do run, `eval` included, on purpose: that is what makes
the editable JavaScript examples work.

Two limits. The policy does not stop the document from loading another web address in its place,
through a link or a script; the page that loads then is not under the course's rules. And a file opened
straight from disk is an ordinary local page: treat a course file from someone else as you would any
HTML file from someone else.

</details>

## What is in a course

**In your language.** The questions, the document and the teaching come in the language you write in, or
in [the one you chose](./coaching.md#choosing-the-language-of-lessons-and-courses). A course keeps the
language it was written in.

**Code in the lesson's own language.** JavaScript examples are editable and really run in the page. A
Java, Rust, Go, Python or Swift course keeps its code read-only and has you predict the output, fill a
blank, spot the bug, or drive a simulation instead.

**A copy as a Claude artifact, if you want one.** Where your agent can publish artifacts, the coach
offers it once, after the course is written:

<Chat label="The offer, in the devcoach skill's words">
  <Say who="coach">*Publish this course as a Claude artifact too? That **uploads a copy to claude.ai** — it leaves this machine. Only you can open it until you share the link.* *It mentions lolcoach and the hang you debugged.*</Say>
  <Choices options={["Yes", "No"]} />
</Chat>

**Saying yes is the one case where a course leaves your computer.** A course often quotes your own work,
so the coach tells you what this one contains when it asks. The copy keeps no progress, and devcoach
records nothing about it: you manage or delete it on claude.ai. The full statement is in
[Privacy & security](../reference/privacy.md#publishing-a-course-as-an-artifact).

## Where it lives

The document is `~/.devcoach/courses/<course-id>/index.html`, and its progress is in devcoach's database,
next to your lessons. A [backup](./cli.md#backup-export--import) includes both.

## In a terminal {/* #cli */}

`devcoach courses` lists your courses with their progress, `devcoach course <id>` shows one, and
`devcoach course <id> --resume` takes up a course you abandoned: [Command line](./cli.md#courses).

## Editing a course document

<details>
<summary>It is plain HTML: what to keep when you change it</summary>

Edit `index.html` in the course's folder, and the dashboard shows the change the next time you open the
course.

| Keep | Why |
|---|---|
| Inline styles and scripts only: nothing loaded from a URL, no forms, no `alert` / `confirm` | The frame blocks all of those |
| The one-section-at-a-time script and the `nav.steps` menu | The dashboard hides the menu and switches steps from its own list |
| Colours as CSS variables on `:root` | They follow the light and dark themes, on the dashboard and on their own |
| A new section registered with the agent (`add_course_step`) | Only registered sections appear in the step list; any other stays as extra reading |

</details>

<details>
<summary>For course authors: code highlighting, the colour tokens and what the dashboard adds</summary>

**Code is highlighted.** A course that shows code carries highlight.js (BSD-3-Clause) inside the
file: devcoach fills a placeholder the document leaves for it, licence text included, so the code is
coloured in the dashboard, from disk and in a published artifact alike. Colours follow the palette
and the theme. Documents written before this existed are highlighted by the dashboard when it serves
them; the file on disk stays as it was. A course without code never carries the library, and a
backup stores the placeholder rather than one copy of the library per course: restore puts it back,
so a restored course is self-contained again. See
[`THIRD_PARTY_NOTICES.md`](https://github.com/UltimaPhoenix/dev-coach/blob/main/THIRD_PARTY_NOTICES.md).

**Colour tokens.** `--bg --panel --text --muted --line --code-bg --accent --accent-soft --on-accent
--ok --ok-soft --warn --warn-soft --log-bg --log-text`, set for light, for
`@media (prefers-color-scheme: dark)` and for `:root[data-theme="dark"]`. A course **conforms to the
dashboard's palette without copying it**: the neutrals are the dashboard's, the accent is the
course's own. Opened on its own, the document follows your OS and has its own light/dark switch;
inside the dashboard that switch is hidden, and the document follows the dashboard's theme toggle,
with the dashboard's neutrals. The demo course on this page draws its charts and diagrams as
plain SVG from a function, so they follow the theme like everything else.

**What the dashboard adds, and the one thing devcoach writes.** The dashboard appends a small script
to the file it serves: it sets `data-embedded`, which hides the menu, and reports the frame's height
and current step. Those additions are never written to the file. The one write devcoach makes
to a course document is filling the highlighter placeholder, when a step is registered or its
progress changes (the dashboard's *Mark done* included).

</details>
