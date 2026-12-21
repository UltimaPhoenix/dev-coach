---
title: Web dashboard
sidebar_label: Web dashboard
description: The devcoach dashboard shows your lessons, knowledge map, courses and settings in your browser, and lets you change them. How to open and stop it, and what each page shows.
---

# Web dashboard

import ThemedShot from "@site/src/components/ThemedShot";
import Clip from "@site/src/components/Clip";
import Scale from "@site/src/components/Scale";
import Peek from "@site/src/components/Peek";
import { Cards, Card } from "@site/src/components/Cards";

The dashboard shows your lessons, knowledge map, courses and settings in your browser, and lets you
change them. It reads and writes the same data as [your agent](./coaching.md) and the
[`devcoach` command](./cli.md).

<Cards columns={3}>
  <Card label="Nav: Profile" title="Knowledge map" to="#knowledge-map-knowledge">
    Every topic with its confidence bar, which you adjust by clicking.
  </Card>
  <Card label="Nav: Lessons" title="Lessons" to="#lessons-lessons">
    Your whole lesson history to search, filter, sort, star, share and delete.
  </Card>
  <Card label="Click a row" title="A lesson's page" to="#lesson-detail-lessonsid">
    The full lesson, where it happened, and the feedback buttons.
  </Card>
  <Card label="Nav: Courses" title="Courses" to="#courses-courses">
    Every step-by-step course with its progress, one step at a time.
  </Card>
  <Card label="↗ Share · ＋ Import" title="Sharing a lesson" to="#sharing-a-lesson">
    Hand a lesson to a teammate, or add one they sent you.
  </Card>
  <Card label="⚙️ Top right" title="Settings" to="#settings-settings">
    Pacing, theme, backup and restore, and your coaching notebook.
  </Card>
</Cards>

## Launch

```bash title="Open the dashboard"
devcoach ui              # http://localhost:7860
devcoach ui --open       # also open it in your default browser
devcoach ui --port 8080  # another port
```

With the [Claude Code plugin](../install/claude-code-plugin.md), type `/devcoach:ui`, or
`/devcoach:ui 8080` for another port. In any agent, say *open the devcoach dashboard* (not tested yet with the Claude Desktop extension). No `devcoach`
command? `npx -y devcoach ui` starts it too.

- **Local only.** The dashboard listens on `127.0.0.1`, so no other computer can reach it.
- **Where it opens:** your lessons once you have one, the knowledge map before that. Settings →
  *Home page* changes it.
- **Port taken?** `devcoach ui` says by what. A dashboard already running there: open it, or `--stop`
  it. Another program: choose another port with `--port`.

## Stop

- **In the terminal that runs it:** press **Ctrl+C**. Requests in progress get up to 2 seconds to
  finish; a second Ctrl+C exits at once.
- **Started by your agent:** type `/devcoach:ui stop`, or say *stop the devcoach dashboard*.
- **From any terminal:** `devcoach ui --stop`, with `--port 8080` if you changed the port.

The last two stop only a devcoach dashboard, never another program on that port.

## Profile: the knowledge map {/* #knowledge-map-knowledge */}

Address: `/knowledge`

<Clip
  alt="The knowledge map: Edit is pressed, the plus beside django raises it from 3 (red) to 4 (yellow), and Done leaves edit mode"
  mp4={require("../clips/knowledge-edit.mp4").default}
  webm={require("../clips/knowledge-edit.webm").default}
  poster={require("../clips/knowledge-edit.png").default}
  width={1640}
  height={1026}
/>

The map lists every topic you track, in its group, with a confidence bar from 0 to 10. The bar's colour
says how deep the lessons on that topic go ([the levels](../how-it-works.md#depth-calibration)):

<Scale
  bands={[
    { from: 0, to: 3, label: "learning", tone: "low" },
    { from: 4, to: 6, label: "intermediate", tone: "mid" },
    { from: 7, to: 10, label: "strong", tone: "high" },
  ]}
  caption="Below 4, junior lessons. From 4 to 6, mid. From 7, senior; at 10, only what is new."
/>

- **Where you stand.** Once you have a lesson, the line under the title counts your lessons: in total,
  today, in the last 7 days, and in the last 24 hours against your daily limit. It ends with *Available
  now* or why the next lesson has to wait.
- **A topic's lessons.** Click a topic name to search your lessons for it.
- **Change your map.** Click **✎ Edit**. Every change saves as you make it; **✓ Done** leaves edit
  mode.

<details>
<summary>What does each button do in edit mode?</summary>

| Button | What it does |
|---|---|
| `+` / `−` beside a bar | Raises or lowers that topic's confidence by 1 |
| `⇄` | Moves a topic to another group |
| `×` beside a topic | Removes the topic |
| `+ topic` in a group's header | Adds a topic to that group |
| `+ Add topic` at the top | Adds a topic, with its confidence and group (Other unless you pick one) |
| `+ Add group` at the top | Creates a group (Languages, DevOps, Frontend…) |
| `×` beside a group's name | Deletes the group; its topics move to Other |

</details>

<details>
<summary>What does the map show before the first lesson?</summary>

- **Not set up yet:** a *Set up devcoach* block, with what to say to your agent and the command that
  checks your setup: `/devcoach:doctor` with the plugin, `devcoach doctor` where you have the command,
  `npx -y devcoach doctor` otherwise.
- **Set up, no lesson yet:** the map alone.

</details>

## Lessons {/* #lessons-lessons */}

Address: `/lessons`

<Clip
  alt="The Lessons page: typing cache in the search box, clicking a senior level pill to filter by it, then opening a lesson"
  mp4={require("../clips/lessons-find.mp4").default}
  webm={require("../clips/lessons-find.webm").default}
  poster={require("../clips/lessons-find.png").default}
  width={1640}
  height={922}
/>

Every lesson you received or imported, newest first, 25 to a page.

- **Find a lesson.** Type in the search box, use the filters, or click a level pill or a category
  chip in a row. The filters cover period, feedback, level, category, project and more. Each active
  filter shows as a chip above the table; its `×` removes it.
- **Open it** by clicking anywhere else on its row. **Star it** with `☆`.
- **Share it** with `↗`, which appears at the end of the row when you point at it.
- **Add one someone sent you** with **＋ Import**, at the right of the toolbar. More under
  [Sharing a lesson](#sharing-a-lesson).

<details>
<summary>Which filters are there?</summary>

| Filter | Options |
|---|---|
| Period | All time / Today / Last 7 days / Last 30 days / Last year (whole days on your calendar, today included) / Custom range (whole days too; the dates take an optional time: `2026-04-25T14:30`) |
| Feedback | All feedback / ✓ Knew it / 💡 Understood / ✗ Couldn't follow / — No response |
| Level | All levels / 🟢 Junior / 🟡 Mid / 🔴 Senior |
| Filters | Category / Project / Repository / Branch / Commit |
| Starred | Starred only |
| Shared | All lessons / 👤 My own / 🤝 Shared with me / 🤝 from `<name>` (one entry per sender) |
| Search | Free text (also matches the sender of a shared lesson) |

When the filters hide every lesson, the page names them
(*No lessons match 🔍 "kafka" in 🕐 Last 7 days.*) and offers **Clear every filter** and, when a
period or a date range is set, **Search all time**, which drops only that.

</details>

<details>
<summary>Which columns are there, and how do I sort and resize them?</summary>

- **Columns:** ★, Date, Topic, Title, Level, Categories, Feedback, Share (`↗`). A narrower
  window hides Feedback first (under 1280 px), then Categories (under 1024 px), then Topic (under 640 px).
- **Date** says how long ago, with *today* and *yesterday* on your calendar; point at it for the
  exact time and its UTC offset (`2026-12-06 00:30 +01:00`).
- **Topic** carries `🤝 <sender>` under it for a lesson someone shared with you. **Feedback** shows
  `✓ Knew it`, `💡 Understood` or `✗ Couldn't follow`, or nothing yet.
- **Sort:** click the Date, Topic, Title, Level or Feedback header; click again to reverse.
- **Resize:** in a wide window, drag the line between two headers. The column on one side grows as
  much as the other shrinks, so the table keeps its width. Widths are remembered in this browser.
  Double-click a line to reset the two columns beside it, or use **⋯ → Reset column widths**.

</details>

<details>
<summary>How do I delete lessons, and what else is under ⋯?</summary>

**⋯** (at the right of the toolbar) holds two actions:

- **Delete lessons…** turns the star column into checkboxes: click the rows to delete, or the header's
  checkbox for the whole page, then **Delete selected**. Esc or **✕ Cancel** leaves without deleting.
  Deleting is permanent.
- **Reset column widths**: see *Which columns are there* above.

</details>

<details>
<summary>What does the list show before the first lesson?</summary>

The page says when lessons come, asks you to set up your profile if you haven't, and gives the command
that checks your setup, with a **Copy** button.

</details>

## Lesson detail {/* #lesson-detail-lessonsid */}

Address: `/lessons/<id>`

<ThemedShot
  alt="A lesson's page: title row, metadata, TL;DR, the lesson with its code, context, where it happened, the feedback buttons and the ID"
  light={require("../screenshots/lesson-docker-layer-cache-light.png").default}
  dark={require("../screenshots/lesson-docker-layer-cache-dark.png").default}
/>

From top to bottom:

1. **Title row:** star, title, level pill, **⋯** and **↗ Share**. Click the pill to list that level;
   🗑 Delete lesson… is under **⋯**. `← Back to lessons` is above the card.
2. **Metadata:** date, topic, categories and, once you answer, your answer with **Clear**. Point at
   the date for the exact time and its UTC offset. A shared lesson adds `🤝 shared by <name>`; one that
   became a course adds a `🎓 Course · N/M` link.
3. **TL;DR:** the lesson in one sentence.
4. **The lesson.** Code is coloured when its block names a language devcoach's highlighter knows; a
   block with no language stays plain.
5. **Context:** the task you were doing, when it was recorded.
6. **Where it happened:** project, repo, branch, commit, folder. The repository and the commit open
   on GitHub, GitLab or Bitbucket; the folder and a local repository open in VS Code.
7. **Feedback buttons,** gone once you answer. **✓ I knew this** raises your confidence in the topic by
   one point, always, and **Clear** takes it back ([the three answers](./coaching.md#the-feedback-loop)).
8. **ID,** for `devcoach lesson <id>` and the other commands that take one.

## Courses {/* #courses-courses */}

Address: `/courses`

<ThemedShot
  alt="The Courses list: an active course at 2/5 with the lesson it grew from, and a completed one"
  light={require("../screenshots/courses-light.png").default}
  dark={require("../screenshots/courses-dark.png").default}
/>

Every step-by-step [course](./courses.md) with its progress, its status and the lesson it grew from. A
course your agent is still writing shows as *being written*, one it left unfinished as *not finished*.
Click a course to follow it one step at a time, and mark each step done:
[a course on the dashboard](./courses.md#the-dashboard).

## Sharing a lesson

**↗ Share**, on a lesson's page or at the end of its row, hands a lesson to someone. **＋ Import**, on the
Lessons page, adds one you were given. [Sharing lessons](./sharing.md#from-the-dashboard) shows both, and
what travels with a lesson.

A course's page has **↗ Share** too. It sends an
[invitation](./sharing.md#sharing-a-course) (the title, the goal and the starting lesson), never the
course.

## Settings {/* #settings-settings */}

Address: `/settings`

<Peek show={0.37} label="Show the coaching notebook">
  <ThemedShot
    alt="Settings: the four groups of the form and Save settings, then Backup & Restore and the coaching notebook"
    light={require("../screenshots/settings-light.png").default}
    dark={require("../screenshots/settings-dark.png").default}
  />
</Peek>

⚙️ **Settings** is at the top right of every page. The theme button beside it switches the theme in this
browser only, until you save a theme here.

The form holds the ten settings. One *Save settings*, under them, applies all:

| Group | On the form | Setting |
|---|---|---|
| Pacing | Max lessons per day | `max_per_day` |
| Pacing | Minimum gap between lessons | `min_gap_minutes` |
| Pacing | Interactions between lessons (0 turns lesson cues off) | `nudge_every` |
| Pacing | Count interactions | `nudge_scope` |
| Pacing | While a course is in progress | `nudge_in_course` |
| Lesson card | Lesson card in the chat | `lesson_format` |
| Lesson card | Language of lessons and courses | `language` |
| Dashboard | UI theme | `ui_theme` |
| Dashboard | Home page | `ui_home` |
| Sharing | Your name (for sharing) | `share_name` |

What each one does, its range and its default: [Configuration](../reference/configuration.md#settings).

- *Lesson card in the chat* shows a sample in the format you pick, before you save.
- *Language of lessons and courses* lists languages by name. One that is not in the list can be set with
  `devcoach set language`, and the list then shows it.
- *Minimum gap between lessons* is a list too. A gap set elsewhere, say 100 minutes, is added to it.

**Backup & Restore** moves your data to another computer, or keeps a copy
([the same from a terminal](./cli.md#backup-export--import)):

- **Download backup:** a zip with your settings, knowledge map, lessons, notebook and courses. It
  is not encrypted.
- **Restore backup:** adds what you are missing from a backup zip, and never removes a lesson, a topic
  or a course. Your settings, your notebook and your confidence in the topics it holds take the backup's
  values ([details](../reference/data.md#backup-strategy)).
- **Download lessons** and **Import lessons:** your lessons alone, as JSON, and back. An import skips
  the lessons you already have.

**Coaching Notebook** shows your [coaching notebook](./coaching.md#the-coaching-notebook). It is read-only
here: **↓ Download** saves a copy, and *Open in VS Code* opens the file to edit it.
