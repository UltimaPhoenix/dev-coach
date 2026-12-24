---
title: How it works
description: What devcoach does around a task in your AI agent. What happens after your first task, when a lesson comes and why most replies end without one, how its topic and depth are chosen, and what your answer changes.
keywords: [how devcoach works, coaching loop, lesson pacing, hooks, onboarding, lesson selection, rate limit, knowledge map]
---

import Scale from "@site/src/components/Scale";

# How it works

devcoach works next to your AI agent and stays quiet while you work. When your agent finishes a task
**and a lesson is due**, it ends its reply with one short lesson on something that task touched and
you don't know yet. Most replies end without one, and you see nothing. The pace is yours to set. By
default a lesson can come after about 10 replies of your agent in a chat, at most twice in 24 hours,
at least 4 hours apart.

What starts a lesson depends on your agent:

| Your agent | What starts a lesson | What sets the pace |
|---|---|---|
| Claude Code, Gemini CLI *(beta)*, Codex CLI *(beta)* | devcoach's hooks, when a task ends | A count of replies, a daily limit, a gap |
| Claude Desktop, Cursor and other MCP agents | You ask for one: *"teach me something from what we just did"* | You |

[What each agent can do](./install/index.md#what-each-agent-gets) has the full comparison. Agents on
one computer share one profile and one lesson log. The rest of this page follows an agent with hooks.

## Your first task

Nothing happens when a session starts. When your first task ends, devcoach finds no profile and has
your agent ask how to set one up:

```mermaid
%%{init: {"flowchart": {"nodeSpacing": 18, "rankSpacing": 24, "padding": 8, "wrappingWidth": 300}}}%%
flowchart TD
    A(["Your first task ends"]) --> B["The stop hook finds no profile"]
    B --> C["Your agent asks how<br/>to set up your profile"]:::primary
    C --> D["Automatic (recommended)<br/>Guided · Import backup"]
    D --> E(["Profile saved, notebook written,<br/>no lesson in this turn"])
```

**Automatic** is the one to take if you use Claude Code on real projects: it builds your topics from
the projects you worked on lately, saves them and shows you the result, which you can change.
A fourth way, *Automatic (Deep)*, is there when you ask for it: [Onboarding](./usage/coaching.md#onboarding)
describes them all.

Until a profile exists, devcoach asks again at the end of every reply, except in plan mode. To start it yourself, say *"set
up devcoach"*, or run `/devcoach:setup` with the Claude Code plugin.

## One coached turn {/* #coaching-loop */}

A turn is one message of yours and the reply to it. Two **hooks**, which your agent runs by itself,
surround it: the **prompt hook** when you send the message, the **stop hook** when the reply ends.
The stop hook counts the replies, which the settings call *interactions*. The prompt hook only looks.

### Usually: your agent knows before it starts

When your message arrives, the prompt hook checks whether the count will reach the threshold at the end
of this turn. If it will, it tells your agent, out of your sight, that a lesson is due. This message
to your agent is called a **cue**:

```mermaid
%%{init: {"sequence": {"width": 80, "actorMargin": 10, "diagramMarginX": 2, "diagramMarginY": 4, "mirrorActors": false, "noteMargin": 6, "boxMargin": 6}}}%%
sequenceDiagram
    autonumber
    actor You
    participant P as Prompt<br/>hook
    participant A as Agent
    participant D as devcoach
    You->>A: your message
    A->>P: runs the hook
    P-->>A: lesson due<br/>(hidden)
    Note over A: does the<br/>task
    A->>D: get_briefing
    A->>D: log_lesson
    Note over D: saved,<br/>count restarts
    A->>You: reply, then<br/>the lesson card
    Note over You,D: your next message
    You->>A: "u" (understood)
    A->>D: submit_feedback
    Note over D: answer<br/>saved
```

Your agent loads the devcoach skill, the coaching rules it follows, and reads what it needs in one
`get_briefing` call: your profile, the topics already taught, the coaching notebook. `log_lesson`
only saves the lesson. The card you read is your agent's own text, written once, at the end of its
reply. Saving restarts the count, and this reply is not counted: your next one is 1 of 10.

### Otherwise: the stop hook asks

If your agent was not told, or did not act on it, the stop hook asks when the reply ends:

```mermaid
%%{init: {"sequence": {"width": 80, "actorMargin": 10, "diagramMarginX": 2, "diagramMarginY": 4, "mirrorActors": false, "noteMargin": 6, "boxMargin": 6}}}%%
sequenceDiagram
    autonumber
    actor You
    participant A as Agent
    participant D as devcoach
    participant S as Stop<br/>hook
    You->>A: your message
    Note over A: does the<br/>task
    A->>You: the reply
    A->>S: turn ends
    Note over S: 10 of 10,<br/>limits clear
    S-->>A: a lesson is due
    alt worth a lesson
        A->>D: get_briefing,<br/>log_lesson
        A->>You: the lesson card
    else nothing to teach
        A->>D: skip_lesson
    end
    A->>S: ends again
    Note over S: not counted
```

The turn then goes on. Your agent delivers a lesson the same way or, with nothing worth teaching (a
question, a chat), declines with `skip_lesson`, and you see nothing. Either answer restarts the
count. If your agent does neither, devcoach asks again after 3 more replies instead of 10.

In Claude Code the line *"🎓 devcoach: checking whether a lesson is due…"* shows that the stop hook
has asked. Claude Code older than 2.1.163 does not pass that request on: there, say *set up
devcoach* yourself, and a lesson comes only through the prompt hook ([Troubleshooting](./troubleshooting.md#stop-hook-error)).

## Why no lesson this time?

Most replies end without a lesson, on purpose. When a reply ends, the stop hook runs these checks in
this order and stops at the first *yes*:

```mermaid
%%{init: {"flowchart": {"nodeSpacing": 18, "rankSpacing": 22, "padding": 8, "wrappingWidth": 320}}}%%
flowchart TD
    T(["Your agent ends a reply"]) --> O
    O["<b>1 · No profile yet?</b><br/>Asks for setup (not in plan mode)<br/><code>onboarding cue</code>"] --> P
    P["<b>2 · Plan mode?</b><br/>Silent, not counted<br/><code>plan mode (not counted)</code>"] --> F
    F["<b>3 · Lesson cues turned off?</b><br/>Silent, not counted<br/><code>lesson cues are off</code>"] --> C
    C["<b>4 · A course in progress,<br/>and cues set to wait for it?</b><br/>Silent, not counted<br/><code>course in progress — cues paused</code>"] --> N
    N["<b>5 · This reply is counted. Still under 10?</b><br/>(under 3 after an unanswered cue)<br/>Silent<br/><code>paced (4/10)</code>"] --> D
    D["<b>6 · Already 2 lessons in 24 hours?</b><br/>Silent, keeps counting<br/><code>rate limited: Daily limit reached</code>"] --> G
    G["<b>7 · Under 4 hours since the last one?</b><br/>Silent, keeps counting<br/><code>rate limited: Too soon</code>"] --> L
    L(["Asks for a lesson<br/><code>cue (10/10)</code>"]):::primary
```

- **The numbers are the defaults.** You can change each one, and turn the cues of check 3 off and on
  ([How often lessons come](./usage/coaching.md#staying-unobtrusive)). A lesson you ask for does not
  wait for the count or the limits.
- **A reply held back by a limit still counts**, so the lesson comes at the first reply the limits
  allow.
- **Each chat keeps its own count.** A lesson or a decline in one chat does not restart another. To
  count all your chats together, set `nudge_scope` to `global`.
- **A course in progress does not stop lessons**, because a course can last weeks. Check 4 applies only
  if you set `nudge_in_course` to `pause`.
- **In Gemini CLI every reply counts:** its hooks are not told about planning.
- **The limits count your own lessons only**, never one that someone shared with you.

No lesson ever comes? See [Troubleshooting](./troubleshooting.md#no-lessons).

<details>
<summary>How to see each check happen</summary>

The code in each box is how that check's line starts in `~/.devcoach/hook.log`. The hooks write to that
file when `DEVCOACH_HOOK_DEBUG=1` is set in your agent's environment. A full line reads, for example,
`rate limited: Too soon: last lesson 0m ago, minimum interval is 4h 0m (3h 59m remaining)`.

Two lines can come before check 1: `hook-forced continuation`, for the extra turn that a request from
the stop hook starts (never counted), and one starting `error: SchemaTooNewError:`, when a newer
devcoach has upgraded your database (the hooks then stay silent).

`devcoach doctor` says under **Verdict** which of these would stop your next reply: cues turned off, a
course they wait for, the count or a limit.

</details>

## How a lesson is chosen and pitched

### What it teaches {/* #lesson-selection */}

When a lesson is due, the coach looks at the task that just ended and takes the first match:

| | What the coach looks for |
|:---:|---|
| ① | **Notebook follow-up:** an angle your coaching notebook recommends, on a topic the task touched |
| ② | **Profile pitfall:** a pitfall you avoided or ran into in the task, on a topic in your profile |
| ③ | **Profile pattern:** a pattern in the task worth a name, on a topic in your profile |
| ④ | **Off-profile pitfall or pattern:** the same, on a task topic that is not in your profile (the coach may offer to add that topic instead) |
| ⑤ | **Knowledge gap:** a profile topic related to the task, where your confidence is below 5 |
| ⑥ | **Deep-dive:** a profile topic at confidence 4 to 6 |

On a tie, a topic in your profile wins, and a lesson never strays from the task. A topic already
taught does not come back, nor a close variant of it; lessons
[shared with you](./usage/sharing.md) count as taught too. With nothing worth teaching, there is no
lesson.

### How deep it goes {/* #depth-calibration */}

Depth follows your confidence in the one topic being taught, never an average:

<Scale
  bands={[
    { from: 0, to: 3, label: "junior", tone: "low" },
    { from: 4, to: 6, label: "mid", tone: "mid" },
    { from: 7, to: 9, label: "senior", tone: "high" },
  ]}
  marks={[{ at: 10, label: "cutting-edge only" }]}
  caption="Your confidence in a topic, from 0 to 10, and the level of its lessons."
/>

| Confidence | Level and angle |
|:---:|---|
| 0–3 | **junior:** correct professional practice from scratch, with analogies and no jargon |
| 4–6 | **mid:** the why, the alternatives and the trade-offs |
| 7–9 | **senior:** edge cases, production trade-offs, architecture, historical context |
| 10 | **cutting-edge only:** a lesson comes when your work touched something that changed in the last six months or so, even on a topic already taught. A pitfall you know is not a lesson |

Levels follow professional practice: even a junior lesson is about real failures. The coach never
teaches below your level and, when in doubt, aims higher. Its notes in the
[coaching notebook](./usage/coaching.md#the-coaching-notebook) can shift the angle too.

### What your answer changes {/* #your-answer */}

| Your answer | What changes |
|---|---|
| ✅ knew it (`y`) | If the topic is rated below the lesson's level, your confidence in it goes up one point, so its next lessons go deeper. On the dashboard and in a terminal it always goes up |
| 💡 understood (`u`) | Nothing: the level was right |
| ❌ couldn't follow (`n`) | Nothing for now. The lesson is kept as the start of a step-by-step course, which the coach offers once |

About twice a month the coach also looks back at your answers and may correct your map:
[The feedback loop](./usage/coaching.md#the-feedback-loop).
