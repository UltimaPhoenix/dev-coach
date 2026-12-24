---
title: Coaching in your agent
sidebar_label: Coaching in your agent
description: How to set up your devcoach profile, what a lesson looks like in your agent, what the three answers under it do, and how to change how often lessons come.
---

# Coaching in your agent

import { Cards, Card } from "@site/src/components/Cards";
import PacingDay from "@site/src/components/PacingDay";

:::tip[Not installed yet?]
Pick a method in **[Installation](../install/index.md)**, then come back here.
:::

When your agent finishes a task and a lesson is due, devcoach teaches one short lesson on something
that task touched and you don't know yet, at [your level on that topic](../how-it-works.md#depth-calibration).

- **By itself** in Claude Code, Gemini CLI *(beta)* and Codex CLI *(beta)*: nothing to open, no
  command to run.
- **When you ask** in Claude Desktop, Cursor and other agents
  ([what each agent can do](../install/index.md#what-each-agent-gets)).

**You can ask in any agent, at any time:** say *coach me* or *teach me something*. A lesson you ask for
comes even when the [pace](#staying-unobtrusive) would make you wait, and it counts like any other.

## Onboarding

Lessons are fitted to your **knowledge map**: the technologies you use, each rated from 0 to 10. Where
lessons come by themselves, your agent offers to build it after your first task. In any agent you can
start it yourself: say *set up devcoach*, or run **`/devcoach:setup`** with the Claude Code plugin.
There are four ways, below. If you already use Claude Code on real projects, take **Automatic**.

Whichever way you pick, your agent saves the map, writes the [coaching notebook](#the-coaching-notebook)
and shows you a summary:

<details>
<summary>What the summary looks like</summary>

```
### Languages
- **typescript** — 6/10
- **python** — 4/10

### DevOps
- **docker** — 7/10
- **github_actions** — 6/10

### Other
- **redis** — 3/10
```

</details>

You can change the map at any time. Tell your agent (*set my Python confidence to 7*), press **Edit** on
the [dashboard's Knowledge Map](./web-ui.md#knowledge-map-knowledge), or use the
[`devcoach` command](./cli.md#knowledge-map). `devcoach setup` does the onboarding in a terminal.

### Automatic (recommended) {/* #automatic-strongly-recommended */}

devcoach scans your 15 most recently active Claude Code projects: their dependency lists
(`package.json`, `requirements*.txt`, `pyproject.toml`) and file names, how much you work in each, and
Claude Code's auto-memory notes. It counts your prompts and keeps none of their text. Your agent saves
the topics, their starting confidence and groups (Languages, Frontend, DevOps, …) without asking
anything more; you review them afterwards.

No Claude Code history on this computer? It starts from the current project and devcoach's general map,
which adjusts as you work. What the scan reads, exactly:
[Privacy & security](../reference/privacy.md#what-devcoach-reads).

### Automatic (Deep)

For a finer map, your agent also reads what you discussed with Claude Code. The question after your first
task does not offer it: say *set up devcoach with Automatic (Deep)*, or run `/devcoach:setup`. It tells you
what that means before you choose:

```mermaid
flowchart TD
    P["1 · Pre-check<br/>paths and dates only"] -- "the projects" --> S["2 · Separate subagent<br/>at most 5 recent sessions<br/>per project"]
    T[("Session transcripts<br/>~/.claude/projects/")] -- "read here" --> S
    S -- "3 · topics, groups,<br/>notebook notes" --> M(["Your main conversation"])
```

With more than eight projects active in the last three months, your agent first asks whether to take a
shorter period, the 25 most recent projects, or the ones you pick. The separate subagent is told to
send back only what step 3 shows; what it reads goes to your agent's model
([Privacy & security](../reference/privacy.md#what-devcoach-reads)).

### Guided

Your agent asks about each technology you use and how confident you are with it: 1–3 *still
learning*, 4–6 *comfortable*, 7–9 *strong*, 10 *expert*. Once the list is complete it proposes groups.

### Import backup

On a new computer? Give the path of your devcoach backup zip: your settings, knowledge map, lessons,
notebook and courses come back. What a restore keeps and replaces is in
[Your data](../reference/data.md#backup-strategy).

## Your first lesson

You work on a task as normal. When a lesson is due, your agent ends its reply with a lesson card:

> `🎓 devcoach` · typescript · mid
>
> **Promise.allSettled vs Promise.all**
>
> Promise.all rejects the moment any promise rejects, and you lose the results of the ones that
> already succeeded. For independent work, use Promise.allSettled… [3–6 short paragraphs, code
> blocks included]
>
> 💡 **Senior tip:** map each task to a `{ ok, value }` / `{ ok, error }` result up front so callers
> never have to branch on `status` strings.

Did that land? ✅ knew it (y) · 💡 understood (u) · ❌ couldn't follow (n)

The senior tip is there when the lesson has one. Under the card is the question you answer with one
letter: see [the feedback loop](#the-feedback-loop).

devcoach saves the lesson itself, without the label and the question, with where it happened: project
folder, repository, branch and commit. Find it again on the [dashboard](./web-ui.md#lessons-lessons),
with [`devcoach lessons`](./cli.md#lessons), or by asking your agent.

### Choosing how the card looks

The card has four formats:

| Format | What you see |
| --- | --- |
| `quote-color` (default) | One quote from the `🎓 devcoach` label to the tip, with the rail and the label in devcoach's teal and the text upright. |
| `boxed` | The same lesson inside a closed teal frame. |
| `quote` | The plain quote: a grey rail, and in Claude Code the text in italics. |
| `bands` | Two bold dash bands around the lesson, and no quote. |

You see each one before you choose:

- **On the dashboard**, Settings has *Lesson card in the chat*: the preview under the list changes as
  you pick.
- **In a terminal**, `devcoach set lesson_format` opens a picker: ↑/↓ to move, Enter to save, Esc to
  leave it as it was.
- **In the chat**, ask: *use the boxed lesson format*.

**The teal and the frame show only where devcoach can draw the card.** In Claude Code that takes the
plugin, and the card takes its colour when the reply is complete. In Claude Desktop the lesson comes as
devcoach's own card, under the tool call. The card fills in while the lesson is being written, and
its code takes its colours when the lesson is complete.
Everywhere else, `quote-color` and `boxed` are the plain quote. A new format applies from the next lesson.

### Choosing the language of lessons and courses

A lesson or a course comes in the language you write to your agent in. To have them all in one
language, set `language` to its tag, such as `it`, `en` or `pt-BR`: `devcoach set language it`. On the
dashboard it is *Language of lessons and courses*, or ask your agent (*write my lessons in Italian*).
`auto` goes back to the default. Code and the card's labels stay as they are.

## The feedback loop

Answer the question under the card. A bare `y`, `u` or `n` is enough:

<Cards columns={3}>
  <Card label="y · yes" title="✅ knew it">You already knew this. If the topic is rated below the lesson's level, it goes up one point, and its next lessons go deeper.</Card>
  <Card label="u · got it" title="💡 understood">It was new and it is clear: the level was right. Nothing changes.</Card>
  <Card label="n · no" title="❌ couldn't follow">Too much for this session. Nothing changes, and the coach offers once to turn the lesson into a step-by-step [course](./courses.md).</Card>
</Cards>

**Anything else, or no reply:** nothing is recorded, and you carry on. In the chat, a ✅ on a topic already
at the lesson's level is not recorded either. The dashboard and the terminal record every answer, and there
✅ always adds the point.

**About twice a month** the coach looks back at the lessons since the last time and may move a topic
one point: up when its answers were all ✅ or 💡, down when it had two or more lessons and a ❌. A topic
you gave no answer on stays where it is. It may also add a topic that keeps coming up.

**To change an answer**, use the lesson's page on the [dashboard](./web-ui.md#lesson-detail-lessonsid)
or `devcoach feedback <id> know|understood|dont_know`. Moving off ✅ takes its point back.

## The coaching notebook

Your agent keeps notes on how you learn in `~/.devcoach/learning-state.md`. It writes them at onboarding,
and updates them when it gives you a lesson: after ten lessons, or after two weeks when there were fewer,
and never twice in the same week. Say *update my devcoach notebook* to have it done now. The file is
outside your project, so your agent may ask you before it writes there.

The file is yours to edit: write what didn't click or what is now clear, and later lessons take it into
account. Open it in any editor, or say *review my notebook* and your agent goes through it with you. A
change of yours counts as an update: the next one looks at the lessons that come after it. The dashboard's
Settings page shows the notebook, read-only.

## Sharing a lesson with a teammate

Ask your agent to *share the last lesson*, or to *import this devcoach lesson* when you were given one.
[Sharing lessons](./sharing.md) has the rest.

## How often lessons come {/* #staying-unobtrusive */}

The pace is yours to set. This is a day with the defaults:

<PacingDay />

A short chat can end without a lesson: each chat keeps its own count, and in Claude Code and Codex CLI
the replies in plan mode are not counted. The daily limit looks at the last 24 hours, not at the
calendar day. [Why no lesson this time?](../how-it-works.md#why-no-lesson-this-time) lists every check.

To change the pace, ask your agent (*set my max lessons per day to 3*), use the dashboard's Settings
page, or type in a terminal:

```bash
# Fewer: one lesson in 24 hours
devcoach set max_per_day 1
# Sooner: after 5 replies
devcoach set nudge_every 5
# Many short chats: count them together
devcoach set nudge_scope global
# No lesson until the course is over
devcoach set nudge_in_course pause
```

Every setting and its range are in [Configuration](../reference/configuration.md#settings).

**Lessons only when you ask?** Say *turn lesson cues off*, put 0 in *Interactions between lessons* on
the dashboard, or type:

```bash
# No lesson by itself; "teach me something" still works
devcoach set nudge off
# Back to the default pace
devcoach set nudge on
```

To remove devcoach itself, see the page of your install method in
[Installation](../install/index.md).
