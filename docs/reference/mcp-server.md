---
description: The 32 tools, 12 resources and 1 prompt of devcoach's MCP server, with their arguments, results and errors, and the client entry that starts it.
---

import { Card, Cards } from "@site/src/components/Cards";
import RefTable, { Tag } from "@site/src/components/RefTable";
import ToolFlow from "@site/src/components/ToolFlow";

# MCP server reference

devcoach's MCP server runs on your machine over **stdio**, starts with `devcoach mcp`
([client configuration](#client-configuration)) and is built on the official
[TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk) of the
[Model Context Protocol](https://modelcontextprotocol.io).

<Cards columns={3}>
  <Card title="32 tools" label="Actions" to="#tools-32">
    Lessons, feedback and the knowledge map, onboarding, sharing, courses, the dashboard, backups and the diagnosis.
  </Card>
  <Card title="12 resources" label="Read-only data" to="#resources-12">
    From the pre-lesson briefing to a single lesson. JSON, except the notebook (markdown).
  </Card>
  <Card title="1 prompt" label="Instructions" to="#prompt">
    `devcoach_instructions`: the devcoach skill as one prompt, for clients without skills.
  </Card>
</Cards>

## Tools (32)

Each tool declares a title and MCP annotations and checks its arguments with a Zod schema. A result
that is an object also comes back as `structuredContent`; `get_lessons` returns its list as JSON text.
One lesson uses three of the tools, in this order, as the devcoach skill runs it
([How it works](../how-it-works.md) explains when a lesson is due):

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
- <Tag>· open-world</Tag> reaches outside devcoach's database: a web address for `import_lesson`,
  the dashboard process on `127.0.0.1` for `open_ui` and `stop_ui`.

Each name links to the tool's entry under [Tool details](#tool-details): its arguments, its defaults
and what it returns.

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
| [`get_stats`](#get_stats) | Lesson counts, the weakest and strongest topics, the rate limit | *read-only* |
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
| [`update_course_progress`](#update_course_progress) | Set the status of a step, or of the whole course | write |
| [`get_courses`](#get_courses) | List courses with their steps | *read-only* |

</RefTable>

### Dashboard and settings

<RefTable>

| Tool | Purpose | Annotation |
|---|---|---|
| [`open_ui`](#open_ui) | Start the web dashboard in the background | write · open-world |
| [`stop_ui`](#stop_ui) | Stop the dashboard, whoever started it | write · open-world |
| [`get_settings`](#get_settings) | The settings as they are now | *read-only* |
| [`update_settings`](#update_settings) | Set one setting by key | write |
| [`get_settings`](#get_settings) | The ten settings as they are now | *read-only* |

</RefTable>

### Backup, diagnosis and the skill

<RefTable>

| Tool | Purpose | Annotation |
|---|---|---|
| [`export_backup`](#export_backup) | Write a backup zip at a path you name | write |
| [`restore_backup`](#restore_backup) | Restore your data from a backup zip | **destructive** |
| [`get_diagnostics`](#get_diagnostics) | The report `devcoach doctor` prints | *read-only* |
| [`get_skill`](#get_skill) | The devcoach skill, for a client with no skill folder | *read-only* |

</RefTable>

With the Claude Code plugin the server lists two more tools, `hook_stop` and `hook_prompt`. They
are not for your agent: the plugin's two hooks call them
([How it works](../how-it-works.md#coaching-loop)), and the server offers them only when it is
started with `DEVCOACH_HOOK_TOOLS=1`, which the plugin sets.

### Tools for an app {/* #tools-for-an-app */}

[Your own app](../usage/app.md) is a page that calls these tools, and the Claude desktop app lets
it call only the ones its declaration lists. The split below is the contract for any client that is
not the coach itself.

<RefTable>

| | Tools |
|---|---|
| **The app's template calls** | `get_lessons`, `get_profile`, `get_courses`, `get_stats`, `get_settings`, `get_skill`; on a click: `star_lesson`, `submit_feedback`, `open_ui`, `create_course`, `save_course_document`, `add_course_step` |
| **An app may add** | `update_course_progress`, `update_settings`, `add_topic` |
| **Never from an app** | `log_lesson`, `skip_lesson`, `complete_onboarding`, `update_knowledge`: they move the lesson pacing or rewrite the profile. `delete_lesson`, `remove_topic`, `remove_group`, `import_lesson`, `stop_ui`, `export_backup`, `restore_backup`: the dashboard and the chat do these. |

</RefTable>

Every read is annotated read-only. A client that is not a model can then keep it current without
asking the user to confirm each call.

### Tool details

One entry per tool, in the order of the tables above.

#### `log_lesson` <Tag>write</Tag> {/* #log_lesson */}

Save a delivered lesson — a **pure save** that never elicits feedback. The body is stored without the chat card: quote markers, the `🎓 devcoach` header, the title line and the feedback line come off. Auto-fills git context, stamps the timestamp server-side, resets the pacing counters, and returns the saved lesson, the `lesson_format` in use (the devcoach plugin reads it to paint the card in Claude Code) and a `reply_check` self-check reminding the model that tool arguments are invisible to the user, that the card must be written as the final text of the turn, and that it shows the saved body word for word, in the same language (named when the `language` setting sets one).

Its arguments are under [Data models](#data-models).

#### `skip_lesson` <Tag>write</Tag> {/* #skip_lesson */}

Decline a lesson cue with a one-line `reason`, which `devcoach doctor` shows. Re-arms the pacing
counter.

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

`limit` defaults to 10, `0` = all. Returns a JSON list of [lessons](#data-models).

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
- `taught_topics`, `profile`, `compat`
- `lesson_format`: the `name` of the user's [lesson format](../usage/coaching.md#choosing-how-the-card-looks) and its `instructions`, the text of that format's file in the skill, which the model follows to write the card
- `language`: `null` when the [language of lessons and courses](../usage/coaching.md#choosing-the-language-of-lessons-and-courses) is `auto`; otherwise its `tag`, its English `name` and the `instructions` the model follows: the whole lesson in that language, in what it saves and in the card, and a course too
- the `notebook` text
- `notebook_path`, the file the model edits directly
- `time`: the user's clock, `now` (local ISO 8601 with its UTC offset) and `zone` (the IANA name,
  `null` when the system has none). A model has no clock: this is the date it writes in the notebook
  and calls "today"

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
  "time": { "now": "2026-04-28T14:05:12+02:00", "zone": "Europe/Rome" }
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

#### `get_stats` <Tag kind="calm">read-only</Tag> {/* #get_stats */}

Counts of lessons (`total_lessons`, `lessons_today`, `lessons_this_week`, `lessons_last_24h`,
`imported_lessons`) and the five `weakest_topics` and `strongest_topics`, each with its
`confidence`. Same payload as `devcoach://stats`.

#### `get_profile` <Tag kind="calm">read-only</Tag> {/* #get_profile */}

The knowledge map: `knowledge` (`topic`, `confidence`), `groups` (`name`, `topics`) and `compat`. Same
payload as `devcoach://profile`.

:::note[When `compat` is not `null`]

`get_briefing`, `get_onboarding` and `get_profile` carry `compat`. It is `null` normally. When another
devcoach install upgraded the database past what this one knows, it is an object (`readOnly`,
`dbSchema`, `appSchema`, `upgradedBy`, `minApp`): devcoach opens the database read-only, reads still
work, and every tool that writes to it fails until you update.

:::

#### `get_stats` <Tag kind="calm">read-only</Tag> {/* #get_stats */}

The payload of `devcoach://stats` (see [Resources](#resources-12)), plus `rate_limit`: `allowed`
and `reason`, which is `null` when a lesson is allowed now.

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

Creates a placeholder notebook if there is none; the model then writes the real one to
`notebook_path`. Returns the new profile.

#### `share_lesson` <Tag kind="calm">read-only</Tag> {/* #share_lesson */}

Hand a lesson to another person. `transport` is one of:

- `text` (default): the card plus one `devcoach:lesson:1:…` line
- `link`: a server-less URL on the docs site
- `file`: `.devcoach.md` contents and a `filename`

`include_context: true` adds project, branch, commit and task, and the repository when it is on
GitHub, GitLab or Bitbucket; a local folder path never travels.

The sender name is `shared_by` when you pass it (an empty string shares anonymously), else the
`share_name` setting, else your git `user.name`.

Returns the `code`, the chosen form, and a `reply_check` that says how the model must reply for that
transport.

#### `import_lesson` <Tag>write · open-world</Tag> {/* #import_lesson */}

Store a lesson someone shared. `payload` is what you were handed, verbatim:

- the code
- the whole card
- a share link (decoded on your machine)
- a web address (downloaded: public hosts only, 5 s, 256 KB, at most 3 redirects)
- `.devcoach.md` text
- a lessons JSON export

Returns `kind`, `inserted`, `duplicated`, `invalid`, `lesson`, `topic_tracked` and a `reply_check`; a
duplicate is a normal outcome, not an error. Imported lessons never count against the daily limit.

#### `create_course` <Tag>write</Tag> {/* #create_course */}

Start a [course](../usage/courses.md) from a seed lesson (`lesson_id`) or from a concept, with the
prerequisite chain explored with you (`[{concept, known}]`). The id is a slug of the title (`-2`, `-3`
on a clash); an unknown `lesson_id` fails. Returns:

- the course and `course_dir`
- `document_path`: where the model writes the single HTML document itself
- `seed_context`: the seed lesson's task, project, repository and branch
- `language`: as in [`get_briefing`](#get_briefing), the language the course is written in
- `how_to_open`: how you open the course from then on, which the model relays when it hands the
  course over. `prompt` is what to say, `slash_command` the plugin's command (`null` elsewhere),
  `terminal` the command that starts the dashboard for this installation, `page` the course's
  address in the dashboard and `file` the document as a `file://` link
- a `reply_check`, which names that language when one is set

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
- Without it: set the course to `active`, `completed` or `abandoned`.

Returns the course with its steps.

#### `save_course_document` <Tag>write</Tag> {/* #save_course_document */}

Store the HTML document of a course just created (`course_id`, `html`), for a caller that has no
file tools, such as [an app](../usage/app.md). An agent with file tools writes `document_path`
itself.

- The document is written once. A course that already has a file at its document path is refused,
  whatever that file is: nothing is replaced from here.
- It needs at least one `<section id="…">` and stays within the 2 MB limit of a course document.
- Returns `document_path`, `bytes` and `sections`: the section ids found, to register with
  [`add_course_step`](#add_course_step).

#### `get_courses` <Tag kind="calm">read-only</Tag> {/* #get_courses */}

Courses with their steps and `course_dir`, filtered by `course_id`, seed `lesson_id` or `status`.
`document` says where the course's page stands: `ready`, `writing` (created in the last half hour,
its page not there yet) or `missing` (left unfinished).

#### `open_ui` <Tag>write · open-world</Tag> {/* #open_ui */}

Start the [web dashboard](../usage/web-ui.md) in the background on `port` (1024–65535, default 7860).
It listens on `127.0.0.1` only. Returns the address as `url` and whether a dashboard already ran on
that port (`dashboard`: `running` or `started`).

- `course_id`: the address is that [course](../usage/courses.md)'s page, which shows the first step
  still to do. A course that does not exist is an error, and nothing is started.
- `open` (default `false`): also open the page in your default browser. The tool first waits, up to
  five seconds, for a devcoach dashboard to answer on the port. When none does it opens nothing and
  says so (`opened: false`, `dashboard: not answering` and a `note`): the port may belong to another
  program.

#### `stop_ui` <Tag>write · open-world</Tag> {/* #stop_ui */}

Stop the dashboard on `port` (default 7860), whoever started it. Requests in flight finish first.
Returns `stopped: false` when nothing runs there.

#### `get_settings` <Tag kind="calm">read-only</Tag> {/* #get_settings */}

All ten settings as they are now. Same payload as `devcoach://settings`.

#### `get_skill` <Tag kind="calm">read-only</Tag> {/* #get_skill */}

A file of the devcoach skill, for a caller that has no skill folder to read: an agent in a chat
client, or [an app](../usage/app.md). With no argument, the main instructions; with `file`, a file
they name: `references/course.md`, `references/app.md`, `formats/quote.md`, `app/index.html` (the
app's template). Any other path is refused.

Returns `file`, `content`, `files` (every path it serves) and `path`: where the file is on this
computer, so that a caller with file tools copies it instead of retyping its content.

#### `update_settings` <Tag>write</Tag> {/* #update_settings */}

Set one setting by key:

- `max_per_day`: 1–20
- `min_gap_minutes`: 0–1440
- `nudge_every`: 0–1000 (1: a cue on every reply; 0: lesson cues off, no lesson the user did not ask for)
- `nudge_scope`: `session` or `global`
- `nudge_in_course`: `continue` or `pause`
- `lesson_format`: `quote-color`, `boxed`, `quote` or `bands`
- `language`: `auto` or a language tag (`it`, `en`, `pt-BR`), stored in canonical form; a tag that is not a language is refused
- `share_name`: ≤ 80 chars, empty clears

`value` is always passed as a string. Returns all ten settings. `ui_theme` and `ui_home` are set on
the dashboard.

#### `get_settings` <Tag kind="calm">read-only</Tag> {/* #get_settings */}

All ten settings as they are now, `ui_theme` and `ui_home` included. Same payload as
`devcoach://settings`.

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

The report [`devcoach doctor`](../troubleshooting.md#doctor) prints, made by the running server: the
runtime, how each agent is wired, the database, the pacing counters and the verdict on the next stop.
Returns the report as `text`, its `sections` (each a `title` and `lines`, a line being a `level`
of `ok`, `warn`, `bad` or `info` and its `text`), and the counts of `problems` and `warnings`. With
the Claude Code plugin, `/devcoach:doctor` shows it.

#### `get_skill` <Tag kind="calm">read-only</Tag> {/* #get_skill */}

The devcoach skill, for a client that has devcoach's tools and no skill folder to load (Claude
Desktop, Cursor). With no argument it returns `SKILL.md`; with `file`, one of the files the skill
names (`references/onboarding.md`, `formats/quote.md`). Returns the `file`, its `content`, the list
of `files` and `how_to_read`. An agent that has the skill never needs it.

### When a call fails

- A tool that fails returns `isError: true` with the reason. Invalid arguments come back the same way.
- `get_lessons` and `get_courses` return an empty list when the database cannot be read.
- `open_ui` and `stop_ui` answer a port outside 1024–65535 with a plain `error: …` text, without
  `isError`.
- An id that does not exist is not an error for `star_lesson`, `delete_lesson`, `submit_feedback`,
  `remove_topic` and `remove_group`: they return `false`.

## The lesson card as an MCP App {/* #the-lesson-card-as-an-mcp-app */}

In a chat client that draws [MCP Apps](https://github.com/modelcontextprotocol/ext-apps)
(Claude Desktop is one), devcoach displays the lesson card itself, under the `log_lesson` call:

- `log_lesson` names a page in its `_meta.ui.resourceUri`: `ui://devcoach/lesson-card.html`.
- The client reads that resource (`text/html;profile=mcp-app`), frames it and hands it the tool's
  arguments and result. The page draws the card in the user's lesson format: a teal rail, a teal
  frame, a plain rail or the dash bands. It is one self-contained file: it loads nothing from the
  network and calls no tool.
- Because the card is already on screen, the model must not write it. A client that declared the
  capability at `initialize` gets `lesson_format.shown_by: "devcoach"` in `get_briefing`, with the
  instructions for that case, and `card_shown: true` from `log_lesson`. The model writes only the
  feedback line.

A client that does not draw MCP Apps ignores the page, and nothing changes for it: the model
writes the card, and in Claude Code the plugin paints it.

## Resources (12)

:::note[Why the skill reads state through tools]

The devcoach skill reads state through the `get_briefing` / `get_onboarding` / `get_profile` **tools**, which return the same payloads as the resources below: tool names resolve in every client, whereas reading a resource needs the client-specific server name (`plugin:devcoach:devcoach` under the Claude Code plugin, `devcoach` as a plain MCP entry). The resources stay for clients and users that browse them.

:::

Every resource is JSON except `notebook`, which is markdown.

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
| `ui://devcoach/lesson-card.html` | The page a chat client frames to display the lesson card (an [MCP App](#the-lesson-card-as-an-mcp-app)); not coaching data |
| `devcoach://context` | `git`: the project, repository, branch, commit, folder and platform of the server's working directory. `usage_defaults`: your most used project, repository, branch and platform, which `log_lesson` falls back to |

</RefTable>

### When a read fails

No resource read throws. On a failure:

- `briefing`, `onboarding`, `profile`, `settings`, `stats`, `context` and `lessons/{lesson_id}` return
  `{ "error": "…" }` (for an unknown lesson id: `"Lesson '<id>' not found"`);
- `lessons/recent` returns `[{ "error": "…" }]`;
- `taught-topics` returns an empty list, and `notebook` an empty text;
- `rate-limit` returns `{ "allowed": false, "reason": "Rate limit check unavailable: …" }`.

## Prompt

`devcoach_instructions` returns the devcoach skill as one user message: `assets/SKILL.md` with its five
reference files inlined (`onboarding.md`, `calibration.md`, `review.md`, `sharing.md`, `course.md`),
for clients that cannot load the skill from a folder. You pick it from your client's prompt list
(Claude Code lists it as a slash command); clients do not load it on their own. The
[`get_skill`](#get_skill) tool hands an agent the skill's files one at a time, with no prompt to pick.

:::note[Automatic lessons do not use this prompt]

In Claude Code, Gemini CLI and Codex CLI, two hooks decide when a lesson is due and ask the model to
load the devcoach skill ([How it works](../how-it-works.md)). In other clients you ask for a lesson
yourself ([Install](../install/index.md) shows what each agent gets).

:::

## Data models

The database tables are in [Database schema](data.md#database-schema-reference). `log_lesson`
takes these arguments (snake_case, checked by Zod):

```json title="log_lesson arguments"
{
  "id": "promise-allsettled-vs-all",  // unique; the skill uses a slug of the title
  // no "timestamp" argument: log_lesson stamps the real current time
  "topic_id": "typescript",
  "categories": ["typescript", "performance"],
  "title": "Promise.allSettled vs Promise.all",
  "level": "mid",                      // junior | mid | senior
  "summary": "…",                      // 1–3 sentences, shown in the card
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

Lessons returned by `log_lesson`, `get_lessons`, `import_lesson` and the lesson resources add five fields:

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
    "timestamp": "2026-03-05T11:00:00Z",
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

Claude Desktop reads it from:

- macOS: `~/Library/Application Support/Claude/claude_desktop_config.json`
- Windows: `%APPDATA%\Claude\claude_desktop_config.json`
- Linux: `~/.config/Claude/claude_desktop_config.json`

To try the tools and resources by hand, open the server in the MCP Inspector:

```bash
npx @modelcontextprotocol/inspector npx -y devcoach mcp
```

### MCP Registry

devcoach is listed in the official [MCP Registry](https://registry.modelcontextprotocol.io) as
**`io.github.UltimaPhoenix/devcoach`**: the npm package `devcoach`, run over stdio. If your client
installs servers from the registry, check that the command it writes passes the `mcp` argument, as
the entry above does ([Other MCP agents](../install/other-agents.md#mcp-registry)).
