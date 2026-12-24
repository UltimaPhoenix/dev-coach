---
description: The 35 tools, 12 resources and 1 prompt of devcoach's MCP server, with their arguments, results and errors, and the client entry that starts it.
---

import Link from "@docusaurus/Link";
import { Card, Cards } from "@site/src/components/Cards";
import RefTable, { Tag } from "@site/src/components/RefTable";
import ToolFlow from "@site/src/components/ToolFlow";

# MCP server reference

export const oldAddress = { display: "block", scrollMarginTop: "calc(var(--ifm-navbar-height) + 0.5rem)" };

devcoach's MCP server runs on your machine over **stdio**, starts with `devcoach mcp`
([client configuration](#client-configuration)) and is built on the official
[TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk) of the
[Model Context Protocol](https://modelcontextprotocol.io).

<Cards columns={3}>
  <Card title="35 tools" label="Actions" to="#tools">
    Lessons, feedback and the knowledge map, onboarding, sharing, courses, the dashboard, backups and the diagnosis.
  </Card>
  <Card title="12 resources" label="Read-only data" to="#resources">
    From the pre-lesson briefing to a single lesson. JSON, except the notebook (markdown).
  </Card>
  <Card title="1 prompt" label="Instructions" to="#prompt">
    `devcoach_instructions`: the devcoach skill as one prompt, for clients that cannot load a skill.
  </Card>
</Cards>

{/* The section's older addresses carried the number of tools, and changed with it. */}
<Link id="tools-25" style={oldAddress} />
<Link id="tools-32" style={oldAddress} />

## Tools {/* #tools */}

There are 35. Each one declares a title and MCP annotations, and checks its arguments with a Zod
schema. A result that is an object also comes back as `structuredContent`; `get_lessons` returns its
list as JSON text.

One lesson uses three of them, in this order ([How it works](../how-it-works.md) explains when a
lesson is due):

<ToolFlow
  label="One lesson"
  steps={[
    { tool: "get_briefing", note: "Reads the profile, taught topics, notebook and rate limit in one call" },
    { tool: "log_lesson", note: "Saves the lesson. Nothing is shown yet" },
    { title: "The lesson card", note: "The model writes it as the last text of its reply, with the feedback line under it" },
    { tool: "submit_feedback", when: "Next turn", note: "Records your answer to that line" },
  ]}
  or={{ tool: "skip_lesson", note: "replaces the last three steps when the work just done is not worth a lesson. Nothing is printed." }}
/>

The tag under each tool name below is the annotation the tool declares to your client:

- <Tag kind="calm">read-only</Tag> changes nothing.
- <Tag>write</Tag> changes devcoach's data, or starts or stops the dashboard.
- <Tag kind="warn">destructive</Tag> deletes data; `complete_onboarding` replaces the whole knowledge
  map, and `restore_backup` your settings and your notebook.
- <Tag>· open-world</Tag> reaches outside devcoach's database: a web address for `import_lesson` and `import_course`,
  the dashboard process on `127.0.0.1` for `open_ui` and `stop_ui`.

Each name links to the tool's entry under [Tool details](#tool-details).

### Lessons

<RefTable>

| Tool | Purpose | Annotation |
|---|---|---|
| [`log_lesson`](#log_lesson) | Save a delivered lesson | write |
| [`skip_lesson`](#skip_lesson) | Decline a lesson cue, with a reason | write |
| [`get_lessons`](#get_lessons) | Query lesson history, newest first, with filters, or fetch one lesson by id | *read-only* |
| [`star_lesson`](#star_lesson) | Star or unstar a lesson | write |
| [`delete_lesson`](#delete_lesson) | Permanently delete a lesson | **destructive** |

</RefTable>

### Feedback and knowledge map

<RefTable>

| Tool | Purpose | Annotation |
|---|---|---|
| [`submit_feedback`](#submit_feedback) | Record the answer under a lesson card | write |
| [`update_knowledge`](#update_knowledge) | Move a topic's confidence up or down | write |
| [`add_topic`](#add_topic) | Add a topic, or set the confidence of one that exists | write |
| [`remove_topic`](#remove_topic) | Remove a topic from the knowledge map and from its group | **destructive** |
| [`add_group`](#add_group) | Create an empty knowledge group | write |
| [`remove_group`](#remove_group) | Delete a group; its topics move to Other | **destructive** |

</RefTable>

### Onboarding and state

<RefTable>

| Tool | Purpose | Annotation |
|---|---|---|
| [`get_briefing`](#get_briefing) | Everything the skill reads before a lesson, in one call | *read-only* |
| [`get_onboarding`](#get_onboarding) | What onboarding needs: status, detected stack and next step | *read-only* |
| [`get_profile`](#get_profile) | The knowledge map: topics, confidence and groups | *read-only* |
| [`get_stats`](#get_stats) | Lesson counts, your weakest and strongest topics, and the rate limit | *read-only* |
| [`preview_deep_scan`](#preview_deep_scan) | Metadata-only pre-check for Automatic (Deep) onboarding | *read-only* |
| [`complete_onboarding`](#complete_onboarding) | Replace the whole knowledge map with new topics and groups | **destructive** |

</RefTable>

### Sharing

<RefTable>

| Tool | Purpose | Annotation |
|---|---|---|
| [`share_lesson`](#share_lesson) | Hand a lesson to another person as text, link or file | *read-only* |
| [`import_lesson`](#import_lesson) | Store a lesson someone shared | write · open-world |

</RefTable>

### Courses

<RefTable>

| Tool | Purpose | Annotation |
|---|---|---|
| [`create_course`](#create_course) | Start a course from a seed lesson or from a concept | write |
| [`save_course_document`](#save_course_document) | Store a course's document, for a caller with no file tools | write |
| [`add_course_step`](#add_course_step) | Register a section of the course document as a step | write |
| [`update_course_progress`](#update_course_progress) | Set the status of a step or of the whole course, or save the course's goal | write |
| [`get_courses`](#get_courses) | List courses with their steps | *read-only* |
| [`share_course`](#share_course) | Invite another person to a course | *read-only* |
| [`import_course`](#import_course) | Take in a course invitation someone shared | write · open-world |

</RefTable>

### Dashboard and settings

<RefTable>

| Tool | Purpose | Annotation |
|---|---|---|
| [`open_ui`](#open_ui) | Start the web dashboard in the background | write · open-world |
| [`stop_ui`](#stop_ui) | Stop the dashboard, whoever started it | write · open-world |
| [`get_settings`](#get_settings) | The ten settings as they are now | *read-only* |
| [`update_settings`](#update_settings) | Set one setting by key | write |

</RefTable>

### Backup, diagnosis and the skill

<RefTable>

| Tool | Purpose | Annotation |
|---|---|---|
| [`export_backup`](#export_backup) | Write a backup zip at a path you name | write |
| [`restore_backup`](#restore_backup) | Restore your data from a backup zip | **destructive** |
| [`get_diagnostics`](#get_diagnostics) | The report `devcoach doctor` prints | *read-only* |
| [`get_skill`](#get_skill) | The devcoach skill's files, for a client that cannot load the skill | *read-only* |
| [`create_app`](#create_app) | Prepare [your own app](../usage/app.md)'s page, ready to publish | write |

</RefTable>

With the Claude Code plugin the server lists two more tools, `hook_stop` and `hook_prompt`. Only the
plugin's two hooks call them, never your agent
([How it works](../how-it-works.md#coaching-loop)).

### Tools for an app {/* #tools-for-an-app */}

[Your own app](../usage/app.md) is a page that calls these tools, and the Claude desktop app lets it
call only the ones its declaration lists. The same split holds for any client that is not the coach.

<RefTable>

| | Tools |
|---|---|
| **The app's template calls** | `get_lessons`, `get_profile`, `get_courses`, `get_stats`, `get_settings`, `get_skill`; on a click: `star_lesson`, `submit_feedback`, `open_ui`, `update_settings`, `create_course`, `save_course_document`, `add_course_step`, `update_course_progress` (to resume an abandoned course) |
| **An app may add** | `add_topic` |
| **Never from an app** | `log_lesson`, `skip_lesson`, `complete_onboarding`, `update_knowledge`: they move the lesson pacing or rewrite the profile. `delete_lesson`, `remove_topic`, `remove_group`, `import_lesson`, `import_course`, `stop_ui`, `export_backup`, `restore_backup`, `create_app`: the dashboard and the chat do these. |

</RefTable>

### Tool details

#### `log_lesson` <Tag>write</Tag> {/* #log_lesson */}

Save a lesson. It only saves: it shows nothing and asks nothing. devcoach adds the git context and the
time, and keeps the body without the card around it (quote markers, header, title and feedback line).
A lesson that answers a cue [restarts the count](configuration.md#rate-limits) toward the next one.
Its arguments are under [Data models](#data-models). Returns:

- `id`, `topic_id` and `timestamp`, as saved. The lesson itself is not sent back: the agent has
  just written it, and `get_lessons` with its `lesson_id` reads it
- `lesson_format`, the name of the format in use: the Claude Code plugin reads it to draw the card
- `card_shown: true` where [devcoach displays the card itself](#the-lesson-card-as-an-mcp-app).
  There, and only there, the answer also holds the whole saved [lesson](#data-models): the card's
  page draws it
- `reply_check`, a reminder for the model: the user does not see a tool's arguments, so the card goes
  in the last text of the reply, word for word as it was saved

#### `skip_lesson` <Tag>write</Tag> {/* #skip_lesson */}

Decline a lesson cue with a one-line `reason`, which `devcoach doctor` shows. Like a lesson, it
restarts the count toward the next cue.

#### `get_lessons` <Tag kind="calm">read-only</Tag> {/* #get_lessons */}

Query lesson history, newest first. `lesson_id` fetches one lesson by its id: the list holds it
alone, or nothing, and no other filter applies. Otherwise filters combine:

- `period`: `today`, `week`, `month`, `year` (your last 1, 7, 30, 365 calendar days, today included,
  each from its local midnight), `all`
- `category`, `level`
- `project` / `repository` / `branch` / `commit`: partial match
- `starred`, `imported`, `shared_by`
- `feedback` (or `none`)
- `search`: every word must match the title, topic, summary, body or sender
- `date_from` / `date_to`: a date (`2026-12-06`, the whole local day) or an ISO 8601 date-time, local
  unless it ends in `Z` or an offset; anything else is refused

`limit` defaults to 10; `0` returns all. Returns a JSON list of [lessons](#data-models).

#### `star_lesson` <Tag>write</Tag> {/* #star_lesson */}

Star or unstar a lesson. Returns `false` when the id does not exist.

#### `delete_lesson` <Tag kind="warn">destructive</Tag> {/* #delete_lesson */}

Permanently delete a lesson. Returns `false` when the id does not exist.

#### `submit_feedback` <Tag>write</Tag> {/* #submit_feedback */}

Record the answer under a lesson card: `know`, `understood`, `dont_know`, or `clear` to remove it.
Only `know` moves confidence: +1 when it is set, −1 when it is changed or cleared. Repeating the
stored answer changes nothing. Returns `false` when the lesson does not exist.

#### `update_knowledge` <Tag>write</Tag> {/* #update_knowledge */}

Add a signed `delta` to a topic's confidence, clamped 0–10. A topic that does not exist starts from 5.
Returns the new confidence.

#### `add_topic` <Tag>write</Tag> {/* #add_topic */}

Add a topic, or set the confidence of one that exists (`confidence` 0–10, default 5). An optional
`group` puts it in that group, created if needed.

#### `remove_topic` <Tag kind="warn">destructive</Tag> {/* #remove_topic */}

Remove a topic from the knowledge map and from its group. Returns `false` when it did not exist.

#### `add_group` <Tag>write</Tag> {/* #add_group */}

Create an empty knowledge group. Returns `true`, also when the group already exists.

#### `remove_group` <Tag kind="warn">destructive</Tag> {/* #remove_group */}

Delete a group; its topics move to Other. Returns `false` when it did not exist.

#### `get_briefing` <Tag kind="calm">read-only</Tag> {/* #get_briefing */}

Everything the skill reads before a lesson, in one call:

- `onboarding`: `knowledge_ready`, `notebook_ready`, `needs_onboarding`
- `rate_limit`: `allowed`, `total_lessons`, and `reason` when a lesson is not allowed now
- `nudge`: `off` when you turned lesson cues off (`nudge_every` is 0), else `on`
- `lesson_format`: the `name` of your [lesson format](../usage/coaching.md#choosing-how-the-card-looks)
  and the `instructions` the model follows to write the card
- `language`: `null` when the [language of lessons and courses](../usage/coaching.md#choosing-the-language-of-lessons-and-courses)
  is `auto`; otherwise its `tag`, its English `name` and the `instructions` the model follows
- `taught_topics`, `profile`, `compat`
- `notebook`, the text, and `notebook_path`, the file the model edits directly
- `time`: your clock, `now` (local time with its offset from UTC) and `zone` (`null` when the system
  has none). A model has no clock: this is the date it writes in the notebook and calls "today"
- `notebook_update`: `null`, or what the model needs to update the notebook when
  [it is due](../usage/coaching.md#the-coaching-notebook): `last_update`, `lessons_since` (how many),
  the `lessons` (date, topic, title, level and your answer, not the text; the latest 30 at most), the
  `instructions` to follow and the `next_step`. Pass `notebook_update: true` to have it whenever you
  ask for an update

Same payload as `devcoach://briefing`.

<details>
<summary>A real `get_briefing` result (demo data)</summary>

```json
{
  "onboarding": {
    "knowledge_ready": true,
    "notebook_ready": true,
    "needs_onboarding": false
  },
  "rate_limit": { "allowed": true, "total_lessons": 6 },
  "nudge": "on",
  "lesson_format": { "name": "quote-color", "instructions": "# Lesson format: quote\n\nThe card is ONE markdown blockquote, …" },
  "language": null,
  "taught_topics": [
    "ci_cd_pipeline_design",
    "docker_layer_caching"
    // … 4 more
  ],
  "profile": {
    "knowledge": [
      { "topic": "ci_cd", "confidence": 6 },
      { "topic": "ci_cd_pipeline_design", "confidence": 6 }
      // … 27 more
    ],
    "groups": [
      { "name": "Backend", "topics": ["django", "fastapi", "node_js"] }
      // … 8 more
    ]
  },
  "compat": null,
  "notebook": "# devcoach — Coaching Notebook\n_Last updated: 2026-04-28T12:00:00Z_\n\n## Observations\n…",
  "notebook_path": "~/.devcoach/learning-state.md",
  "time": { "now": "2026-04-28T14:05:12+02:00", "zone": "Europe/Rome" },
  "notebook_update": null
}
```

</details>

#### `get_onboarding` <Tag kind="calm">read-only</Tag> {/* #get_onboarding */}

What onboarding needs:

- the three flags of `get_briefing`: `knowledge_ready`, `notebook_ready`, `needs_onboarding`
- `detected_stack`: `{topic: suggested confidence}`, from the current folder and the 15 most recently
  active projects in your Claude Code history
- `detected_projects`, per project: `name`, `path`, `topics`, `prompt_count`, `last_activity`, and
  `memory`, an excerpt of its Claude Code memory file
- `scanned_projects` and `default_topics`
- `context_ready`: a git branch was found
- `notebook_path`, `time` (as in `get_briefing`) and `compat`
- `next_step`: what the model should do with this payload, `null` once onboarding is done

Same payload as `devcoach://onboarding`.

<details>
<summary>A real `get_onboarding` result on a computer with no Claude Code history</summary>

```json
{
  "compat": null,
  "knowledge_ready": false,
  "notebook_ready": false,
  "needs_onboarding": true,
  "detected_stack": {},
  "detected_projects": [],
  "scanned_projects": 0,
  "default_topics": {
    "engineering": 8,
    "architecture": 8,
    "patterns": 7
    // … 21 more
  },
  "context_ready": false,
  "notebook_path": "~/.devcoach/learning-state.md",
  "next_step": "Let the user choose how to set up (lead with Automatic, never pick for them). No Claude Code history was found on this machine (detected_stack is empty). That does NOT block Automatic: use default_topics exactly as returned as the starting map — it is devcoach's general developer baseline, not a guess of yours — and tell the user it is a starting point that corrects itself as they work. Do not stop, do not ask again, do not switch to Guided unless they ask. Then save with complete_onboarding and write the notebook to notebook_path, in the same turn. The devcoach skill's references/onboarding.md has the full flow when the skill is available."
}
```

</details>

#### `get_profile` <Tag kind="calm">read-only</Tag> {/* #get_profile */}

The knowledge map: `knowledge` (`topic`, `confidence`), `groups` (`name`, `topics`) and `compat`. Same
payload as `devcoach://profile`.

:::note[When `compat` is not `null`]

`compat` is `null` normally. When another devcoach install upgraded the database past what this one
knows, it is an object (`readOnly`, `dbSchema`, `appSchema`, `upgradedBy`, `minApp`): reads still work,
and every tool that writes fails until you update ([two versions](data.md#two-versions)).

:::

#### `get_stats` <Tag kind="calm">read-only</Tag> {/* #get_stats */}

Everything in `devcoach://stats` ([Resources](#resources)): the lesson counts, and the five
`weakest_topics` and `strongest_topics` with their `confidence`. It adds `rate_limit`: `allowed`, and
`reason`, which is `null` when a lesson is allowed now.

#### `preview_deep_scan` <Tag kind="calm">read-only</Tag> {/* #preview_deep_scan */}

Metadata-only pre-check for Automatic (Deep) onboarding. `months` (1–24, default 3) sets a rolling
window. Returns:

- `window_months`, `cutoff`, `candidate_count`
- `over_soft_limit`: more than 8 candidates; the skill then asks you to narrow the window, go on, or
  pick projects
- up to 50 `candidates`: `name`, `path`, `last_activity`, `prompt_count`

Uses only project paths and activity timestamps, and returns no prompt text.

#### `complete_onboarding` <Tag kind="warn">destructive</Tag> {/* #complete_onboarding */}

Replace the whole knowledge map with `topics` (`{topic: 0–10}`) and optional `groups`
(`{group: [topics]}`; ungrouped topics go to Other). Every existing topic and group is deleted first.

Creates a placeholder notebook if there is none; the model then writes the real one to `notebook_path`.
Returns the new profile.

#### `share_lesson` <Tag kind="calm">read-only</Tag> {/* #share_lesson */}

Hand a [lesson to another person](../usage/sharing.md). `transport` is one of:

- `text` (default): the card plus one `devcoach:lesson:1:…` line
- `link`: a server-less URL on the docs site
- `file`: `.devcoach.md` contents and a `filename`

`include_context: true` adds project, branch, commit and task, and the repository when it is on
GitHub, GitLab or Bitbucket; a local folder path never travels.

The sender name is `shared_by` when it is passed (an empty string shares anonymously), else the
`share_name` setting, else your git `user.name`. Returns the `code`, the chosen form, and a
`reply_check` that says how the model must reply.

#### `import_lesson` <Tag>write · open-world</Tag> {/* #import_lesson */}

Store a lesson someone shared. `payload` is what you were handed, verbatim:

- the code
- the whole card
- a share link (decoded on your machine)
- a web address (downloaded: public hosts only, 5 s, 256 KB, at most 3 redirects)
- `.devcoach.md` text
- a lessons JSON export

Returns `kind`, `inserted`, `duplicated`, `invalid`, `lesson`, `topic_tracked` and a `reply_check`. A
duplicate is not an error.

#### `create_course` <Tag>write</Tag> {/* #create_course */}

Start a [course](../usage/courses.md) from a seed lesson (`lesson_id`) or from a concept, with the
prerequisite chain explored with you (`[{concept, known}]`). The id is a slug of the title (`-2`, `-3`
on a clash); an unknown `lesson_id` fails. `goal` is one sentence, what you will be able to do: a course
with no `lesson_id` is refused without it. Returns:

- the course and `course_dir`
- `document_path`: where the model writes the single HTML document itself
- `seed_context`: the seed lesson's task, project, repository and branch
- `language`: as in [`get_briefing`](#get_briefing), the language the course is written in
- `how_to_open`: the ways into the course, which the model tells you: `prompt` is what to say,
  `slash_command` the plugin's command (`null` elsewhere), `terminal` the command that opens the
  dashboard, `page` the course's address there and `file` the document as a `file://` link
- `reply_check`: what the model does next

#### `save_course_document` <Tag>write</Tag> {/* #save_course_document */}

Store the HTML document of a course just created (`course_id`, `html`), for a caller that has no
file tools, such as [an app](../usage/app.md). An agent with file tools writes `document_path`
itself.

- The document is written once: a course that already has one is refused.
- It needs at least one `<section id="…">` and stays within the 2 MB limit of a course document.
- Returns `document_path`, `bytes` and `sections`: the section ids found, to register with
  [`add_course_step`](#add_course_step).

#### `add_course_step` <Tag>write</Tag> {/* #add_course_step */}

Register a section of the course document as a step:

- `anchor` is the section's `id` and must already be in the document.
- `kind` is `concept`, `example`, `practice` or `check`.
- The step is appended, or inserted with `after` (`0` = first; the following steps are renumbered).

Registering a step, or changing its status, also fills the document's code-highlighter placeholder
when the document has code.

#### `update_course_progress` <Tag>write</Tag> {/* #update_course_progress */}

- With `position`: set that step to `todo`, `done` or `skipped`. The course completes itself once
  every step is done or skipped.
- Without it: set the course to `active`, `completed` or `abandoned`. `active` is also how an
  abandoned course is resumed: its steps keep their status, so it opens on the first `todo` step,
  and a course with no `todo` step left becomes `completed` instead. The skill resumes a course only
  when you ask for it.
- With `goal`: save on the course the sentence that says what it is for, alone or beside a `status`. It
  replaces the goal the course has.

Returns the course with its steps.

#### `get_courses` <Tag kind="calm">read-only</Tag> {/* #get_courses */}

Courses with their steps and `course_dir`, filtered by `course_id`, seed `lesson_id` or `status`.
`document` says where the course's page stands: `ready`, `writing` (created in the last half hour,
its page not there yet) or `missing` (left unfinished).

#### `share_course` <Tag kind="calm">read-only</Tag> {/* #share_course */}

[Invite another person to a course](../usage/sharing.md#sharing-a-course) (`course_id`). What travels is
the title, the topic, the goal and the lesson the course started from, without its context;
`include_lesson: false` leaves the lesson out. The course page, its steps, the progress and the answers
to the prerequisite questions never travel. With no goal and no lesson to send it fails, and says how to
save a goal with [`update_course_progress`](#update_course_progress). `transport` is `text` (default: the invitation plus one
`devcoach:course:1:…` line) or `link` (the same page a lesson link opens). `shared_by` works as in
[`share_lesson`](#share_lesson). Returns the `code`, the chosen form, `goal`, `lesson_included`
and a `reply_check`.

#### `import_course` <Tag>write · open-world</Tag> {/* #import_course */}

Take in a course invitation: `payload` is the code, the whole text, the share link or a web address
(the same limits as [`import_lesson`](#import_lesson)), verbatim. No course is created. The lesson it
starts from, if it has one, is stored like any shared lesson. Returns the invitation's `course` (`title`, `topic_id`,
`goal`), `shared_by`, the stored `lesson` or null, `lesson_outcome` (`imported`, `already_in_log`,
`invalid`, `none`) and a `reply_check` that has the coach ask whether to start the course.
`import_lesson` refuses an invitation and names this tool.

#### `open_ui` <Tag>write · open-world</Tag> {/* #open_ui */}

Start the [web dashboard](../usage/web-ui.md) in the background on `port` (1024–65535, default 7860).
It listens on `127.0.0.1` only. Returns the address as `url` and whether a dashboard already ran on
that port (`dashboard`: `running` or `started`).

- `course_id`: the address is that [course](../usage/courses.md)'s page, which shows the first step
  still to do. A course that does not exist is an error, and nothing is started.
- `open` (default `false`): also open the page in your browser, once a devcoach dashboard answers on
  the port. When none answers within five seconds it opens nothing and says so (`opened: false`,
  `dashboard: not answering` and a `note`): another program may use the port.

#### `stop_ui` <Tag>write · open-world</Tag> {/* #stop_ui */}

Stop the dashboard on `port` (default 7860), whoever started it. Requests in flight finish first.
Returns `stopped: false` when nothing runs there.

#### `get_settings` <Tag kind="calm">read-only</Tag> {/* #get_settings */}

All ten settings as they are now, `ui_theme` and `ui_home` included. Same payload as
`devcoach://settings`.

#### `update_settings` <Tag>write</Tag> {/* #update_settings */}

Set one setting: `key` and `value`, always a string. It takes the eight settings the terminal takes,
with the ranges on [Configuration](configuration.md#settings), and refuses any other value. An empty
`share_name` clears the name. Returns all ten settings; `ui_theme` and `ui_home` are set on the
dashboard only.

#### `export_backup` <Tag>write</Tag> {/* #export_backup */}

Write a [backup](data.md#backup-strategy) of your settings, knowledge map, lessons, notebook and
courses as one zip at `path`: an absolute path that ends in `.zip`, in a folder that exists. It never
overwrites: a path that is taken is refused. Returns the `path`, its size in `bytes`, the counts of
`lessons` and `topics`, and whether there was a `notebook`.

#### `restore_backup` <Tag kind="warn">destructive</Tag> {/* #restore_backup */}

Restore from the backup zip at `path` (absolute, at most 256 MB). The backup's settings, topic
confidences and notebook replace yours; its lessons and courses are added, and those you already have
are skipped. Nothing is deleted ([what a restore does](data.md#backup-strategy)). Returns the counts:
`settings`, `topics`, `groups`, `lessons`, `skipped`, `invalid`, `learning_state` and `courses`.

#### `get_diagnostics` <Tag kind="calm">read-only</Tag> {/* #get_diagnostics */}

The report [`devcoach doctor`](../troubleshooting.md#doctor) prints, made by the running server.
Returns it as `text`, its `sections` (each a `title` and `lines`, a line being a `level` of `ok`,
`warn`, `bad` or `info` and its `text`), and the counts of `problems` and `warnings`. With the Claude
Code plugin, `/devcoach:doctor` shows it.

#### `get_skill` <Tag kind="calm">read-only</Tag> {/* #get_skill */}

One file of the devcoach skill, for a client that has devcoach's tools and cannot load the skill
(Claude Desktop, Cursor, [an app](../usage/app.md)). An agent that has the skill never needs it.

With no argument it answers with the main instructions, `SKILL.md`. With `file`, one of the files they
name, such as `references/course.md` or `formats/quote.md`; any other path is refused. Returns:

- `file` and its `content`
- `files`: every file it can return
- `path`: where the file is on this computer, for `app/index.html` (the app's template), so that a
  caller with file tools copies it; `null` for the others
- `how_to_read`: what to do with the content

#### `create_app` <Tag>write</Tag> {/* #create_app */}

Writes the page of [your own app](../usage/app.md) to `~/.devcoach/app/index.html`, with your choices in
it, so that your agent publishes devcoach's page and writes none itself. All its arguments are optional:
`views`, `ask`, `courses`, `menu_bar`, `icon` (`auto`, `black`, `white`), `server`, and `custom`: `true`
when you asked for [a page of your own design](../usage/app.md#make-it-yours), which makes the file a
reference to read and not the page to publish. Returns:

- `path`, `bytes` and `sha256` of the file
- `title`, and `declaration`: what the page may use
- `desktop_app`: what Claude Desktop on this computer has. `devcoach` is `extension`, `entry`, `both`,
  `missing` or `no_claude_desktop`; `version` is that devcoach's, where a file says it; `ready` says
  whether the app would work; `tell_the_user` is what to do when it would not
- `reply_check`: the steps that follow, starting with `desktop_app` and your yes

### When a call fails

- A tool that fails, or gets a wrong argument, returns `isError: true` with the reason.
- `get_lessons` and `get_courses` return an empty list when the database cannot be read.
- `open_ui` and `stop_ui` answer a port outside 1024–65535 with a plain `error: …` text, without
  `isError`.
- An id that does not exist is not an error for `star_lesson`, `delete_lesson`, `submit_feedback`,
  `remove_topic` and `remove_group`: they return `false`.

## The lesson card as an MCP App {/* #the-lesson-card-as-an-mcp-app */}

In Claude Desktop the lesson comes as devcoach's own card, under the tool call. The same happens in any
client that draws [MCP Apps](https://github.com/modelcontextprotocol/ext-apps):

- `log_lesson` names a page in its `_meta.ui.resourceUri`: `ui://devcoach/lesson-card.html`.
- The client reads that resource (`text/html;profile=mcp-app`), puts it in a frame and hands it the
  tool's arguments and result. The page draws the card in your lesson format. It is one file: it loads
  nothing from the network and calls no tool.
- The model must not write the card again. When the client says at `initialize` that it draws MCP Apps,
  `get_briefing` answers with `lesson_format.shown_by: "devcoach"` and the instructions for that case,
  and `log_lesson` with `card_shown: true`. The model writes only the feedback line.

A client that does not draw MCP Apps ignores the page: there the model writes the card.

{/* The section's older addresses carried the number of resources, and changed with it. */}
<Link id="resources-11" style={oldAddress} />
<Link id="resources-12" style={oldAddress} />

## Resources {/* #resources */}

There are 12. Every one is JSON except `notebook`, which is markdown, and the card's page, which is
HTML.

:::note[Why the skill reads state through tools]

The devcoach skill calls `get_briefing`, `get_onboarding` and `get_profile` instead of reading the
resources that return the same data. A tool's name works in every client; reading a resource needs the
name the client gave the server (`plugin:devcoach:devcoach` with the Claude Code plugin, `devcoach`
with a plain MCP entry). The resources are there for clients and people that browse them.

:::

<RefTable wideName>

| Resource | Returns |
|---|---|
| `devcoach://briefing` | The pre-lesson read. Same payload as [`get_briefing`](#get_briefing) |
| `devcoach://onboarding` | Same payload as [`get_onboarding`](#get_onboarding) |
| `devcoach://profile` | Same payload as [`get_profile`](#get_profile) |
| `devcoach://notebook` | The coaching notebook, `learning-state.md`, as markdown. Empty when there is none yet |
| `devcoach://settings` | All ten settings (see [Configuration](configuration.md#settings)). Same payload as [`get_settings`](#get_settings) |
| `devcoach://rate-limit` | `allowed`, `total_lessons` (shared lessons included) and `reason` when a lesson is not allowed now (see [How pacing works](configuration.md#rate-limits)) |
| `devcoach://stats` | `total_lessons`; `lessons_today` and `lessons_this_week` (your calendar days, as the `today` and `week` periods cut them) and `lessons_last_24h` (what the daily limit counts), all three counting your own lessons only; `imported_lessons`; and the five `weakest_topics` and five `strongest_topics` (`topic`, `confidence`) |
| `devcoach://taught-topics` | Every `topic_id` that has a lesson, shared lessons included |
| `devcoach://lessons/recent` | Up to 10 lessons from the last 7 days, newest first, shaped like [`get_lessons`](#data-models) |
| `devcoach://lessons/{lesson_id}` | One lesson by id (a URI template) |
| `devcoach://context` | `git`: the project, repository, branch, commit, folder and platform of the server's working directory. `usage_defaults`: your most used project, repository, branch and platform, which `log_lesson` falls back to |
| `ui://devcoach/lesson-card.html` | The page a client frames to show the lesson card ([MCP App](#the-lesson-card-as-an-mcp-app)). It holds none of your data |

</RefTable>

### When a read fails

No read of a `devcoach://` resource throws. It returns `{ "error": "…" }`, inside a list for
`lessons/recent`. Three answer in their own way: `taught-topics` with an empty list, `notebook` with an
empty text, and `rate-limit` with `{ "allowed": false, "reason": "Rate limit check unavailable: …" }`.

## Prompt

`devcoach_instructions` returns the devcoach skill as one user message, with its reference files
included, for clients that cannot load the skill from a folder. You pick it from your client's prompt
list (Claude Code lists it as a slash command); clients do not load it on their own. The
[`get_skill`](#get_skill) tool hands your agent the same files one at a time, with no prompt to pick.

Automatic lessons do not use this prompt: there the hooks ask the model to load the devcoach skill
([what each agent gets](../install/index.md#what-each-agent-gets)).

## Data models

The database tables are on [Your data](data.md#database-schema-reference). `log_lesson` takes these
arguments:

```json title="log_lesson arguments"
{
  "id": "promise-allsettled-vs-all",  // unique; the skill uses a slug of the title
  // no "timestamp" argument: log_lesson stamps the real current time
  "topic_id": "typescript",
  "categories": ["typescript", "performance"],
  "title": "Promise.allSettled vs Promise.all",
  "level": "mid",                      // junior | mid | senior
  "summary": "…",                      // 1–3 sentences: the dashboard and the CLI show them, the card does not
  "body": "…",                         // required: the lesson as the card shows it (its 💡 tip last, if any), clean markdown
  "task_context": "…",                 // optional
  // optional, detected when omitted:
  "project": null, "repository": null, "branch": null,
  "commit_hash": null, "folder": null,
  "repository_platform": null          // github | gitlab | bitbucket | local
}
```

- An `id` that already exists replaces that lesson, its star and feedback included.
- Omitted git fields come from the server's working directory (`folder` is that directory, `project`
  its repository's or folder's name). Where git gives none, `repository`, `branch` and
  `repository_platform` fall back to your most used values.

Lessons returned by `get_lessons`, `import_lesson` and the lesson resources add five fields:

<RefTable>

| Field | Meaning |
|---|---|
| `timestamp` | When the lesson was saved or imported, on your clock with its offset from UTC (`2026-12-06T15:45:32+01:00`). Stored in UTC; a course's `created_at`, `updated_at`, `completed_at` and a step's `done_at` are returned the same way |
| `starred` | `true` once you star it |
| `feedback` | Your answer under the card: `know`, `understood`, `dont_know`, or `null` |
| `imported` | `true` for a lesson someone shared with you; it never counts against the rate limit |
| `shared_by` | The sender's name; `null` when anonymous or your own |

</RefTable>

<details>
<summary>A real `get_lessons` result for `{"category": "git", "limit": 1}` (demo data)</summary>

```json
[
  {
    "id": "lesson-git-interactive-rebase-001",
    "timestamp": "2026-03-05T12:00:00+01:00",
    "topic_id": "git_interactive_rebase",
    "categories": ["git"],
    "title": "Interactive rebase — rewriting history before it becomes permanent",
    "level": "mid",
    "summary": "git rebase -i lets you squash, reorder, split, and reword commits before pushing; fixup commits keep the log clean without losing granular checkpoints during development.",
    "body": "`git rebase -i HEAD~N` opens an editor listing the last N commits, each prefixed with an instruction word. …",
    "task_context": "Cleaning up a feature branch before opening a pull request",
    "project": "dev-coach",
    "repository": "developer/dev-coach",
    "branch": "main",
    "commit_hash": "c9068af37dfbc688a9a5fa00209a44f241393f5b",
    "folder": "/home/user/development/claude-projects/dev-coach",
    "repository_platform": "github",
    "starred": true,
    "feedback": null,
    "imported": false,
    "shared_by": null
  }
]
```

</details>

## Client configuration

An MCP client starts devcoach with this entry. [Install](../install/index.md) has the steps and the
config file for each agent.

```json
{
  "mcpServers": {
    "devcoach": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "devcoach", "mcp"]
    }
  }
}
```

To try the tools and resources by hand, open the server in the MCP Inspector:

```bash
npx @modelcontextprotocol/inspector npx -y devcoach mcp
```

### MCP Registry

devcoach is listed in the official [MCP Registry](https://registry.modelcontextprotocol.io) as
**`io.github.UltimaPhoenix/devcoach`**: the npm package `devcoach`, run over stdio with the `mcp`
argument, as in the entry above ([Other MCP agents](../install/other-agents.md#mcp-registry)).
