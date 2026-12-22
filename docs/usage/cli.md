---
title: Command line (CLI)
sidebar_label: Command line (CLI)
description: Every devcoach command, with its real output in colour. Look up your lessons and knowledge map, record answers, change settings, back up and restore, share lessons, and check your setup.
---

import { Cards, Card } from "@site/src/components/Cards";
import RefTable from "@site/src/components/RefTable";
import Terminal from "@site/src/components/Terminal";
import cli from "@site/src/data/cli-output.json";

export const feedbackOutput =
  "Lesson \u001b[36mlesson-git-interactive-rebase-001\u001b[39m → \u001b[32m✓ I knew this\u001b[39m  (\u001b[36mgit_interactive_rebase\u001b[39m confidence: 5 → \u001b[1m6\u001b[22m)";

# Command line (CLI)

Your lessons, knowledge map, settings and backups, from a terminal. Lessons come in your agent; the
`devcoach` command is for looking things up, scripts and moving your data.

<Cards columns={3}>
  <Card title="How am I doing?" to="#stats--settings">`devcoach stats`</Card>
  <Card title="What did I learn?" to="#lessons">`devcoach lessons`</Card>
  <Card title="Why no lesson?" to="/troubleshooting#no-lessons">`devcoach doctor`</Card>
  <Card title="Open the dashboard" to="/usage/web-ui#launch">`devcoach ui`</Card>
  <Card title="Hand a lesson over" to="#sharing-a-lesson">`devcoach share`<br />`devcoach import`</Card>
  <Card title="Move to another computer" to="#backup-export--import">`devcoach backup`<br />`devcoach restore`</Card>
</Cards>

## Run it

Every command is `devcoach <command>`. `devcoach --help` lists them, and `devcoach <command> --help`
shows one command's options.

No `devcoach` command on your computer, or only the Claude Code plugin?
[Install the command](../install/index.md#want-the-devcoach-command-too), or run one command as
`npx -y devcoach <command>`, with Node.js 24 or newer. npx runs the newest release, so keep the plugin
[up to date](../install/claude-code-plugin.md#updating): a newer devcoach can change the database, and an
older plugin then only reads your data.

## Lessons

<RefTable>

| Command | What it does |
|---|---|
| `lessons` | List your lessons, newest first, with the [filters](#lesson-filters) below. |
| `lesson <id>` | One lesson: its details, where it happened and its summary. The full text is on its [page on the dashboard](./web-ui.md#lesson-detail-lessonsid). |
| `star <id>` `unstar <id>` | Star a lesson, or remove the star. |
| `feedback <id> <answer>` | Record your answer: `know`, `understood`, `dont_know`, or `clear` to remove it. `know` raises the topic's confidence by one point; changing it to anything else takes the point back. |
| `delete <id>` | Delete a lesson for good. |
| `courses` | Your step-by-step [courses](./courses.md), with their IDs and progress. |
| `course <id>` | One course: its goal, the lesson it grew from, its steps and where its document is. `--resume` takes up a course you abandoned, where you left it. |

</RefTable>

The output on this page is real: devcoach installed with npm, on the documentation's demo data,
in the terminal's colours.

<Terminal
  command="devcoach lessons"
  output={cli.lessons}
  caption="★ starred. Dates are your local ones. After a title, your answer: ✓ knew it, 💡 understood, ✗ couldn't follow. Lessons from a git repository add Project, Branch and Commit; shared ones add Shared by. Scroll sideways for more."
/>

### Where a lesson's ID comes from {/* #lesson-ids */}

`lesson`, `star`, `unstar`, `feedback`, `delete` and `share <id>` need a lesson's whole ID, such as
`lesson-redis-cache-stampede-001`, and `devcoach lessons` does not show it. (`share --last` needs none.)

<Terminal
  command="devcoach lesson lesson-redis-cache-stampede-001"
  output={cli.lesson}
  caption="Date is your local time, with its offset from UTC."
/>

Get it from one of these:

<Cards columns={3}>
  <Card label="Dashboard" title="On the lesson's page" to="/usage/web-ui#lesson-detail-lessonsid">
    The last line of the page, and the end of its address: `/lessons/<id>`.
  </Card>
  <Card label="Agent" title="Ask for it">
    *"What is the ID of my lesson on rebase?"*
  </Card>
  <Card label="Terminal" title="Printed along the way">
    `import` prints the ID it adds; `course <id>`, the lesson the course grew from.
  </Card>
</Cards>

<Terminal
  command="devcoach feedback lesson-git-interactive-rebase-001 know"
  output={feedbackOutput}
  caption="With the ID, the other commands work. Here know raises the topic's confidence by one point."
/>

### Filters for `lessons` {/* #lesson-filters */}

They combine: `devcoach lessons --period week --level senior --starred`.

<RefTable>

| Option | Values |
|---|---|
| `--period` | `today`, `week`, `month`, `year` (your last 1, 7, 30, 365 calendar days, today included), `all` (default) |
| `--level` | `junior`, `mid`, `senior` |
| `--feedback` | `know`, `understood`, `dont_know`, `none` (no answer yet) |
| `--starred` `--imported` `--from <name>` | Only starred lessons; only lessons shared with you; only those one person shared. |
| `--category` `--project` `--repository` `--branch` `--commit` | One category, such as `docker`; part of a name or of a commit hash. |
| `--date-from` `--date-to` | `YYYY-MM-DD` or `YYYY-MM-DDTHH:MM`, in your local time: a date covers your whole day. Either one replaces `--period`. |
| `--sort` `--order` | `timestamp` (default), `level`, `topic_id`, `title`, `feedback`; then `desc` (default) or `asc`. |

</RefTable>

### Courses

`devcoach courses` lists them with their IDs; `devcoach course <id>` shows one. A course you abandoned
says so, and `devcoach course <id> --resume` makes it active again with its steps as you left them;
one whose steps are all done or skipped comes back completed.

<Terminal
  command="devcoach course from-a-cache-miss-to-a-stampede"
  output={cli.course}
  caption="Chain is what the course asked you before it started: ✓ you knew it, ✗ you didn't. ● is a step you have done, ○ one still to do."
/>

## Knowledge map

<RefTable>

| Command | What it does |
|---|---|
| `profile` | Every topic in your knowledge map, strongest first, with its group and confidence. |
| `knowledge-add <topic>` `--confidence <0-10>` `--group <name>` | Add a topic, or set one you have. Without `--confidence` it sets 5, also on a topic you already have; `--confidence 0` is stored as 5 too. |
| `knowledge-remove <topic>` | Remove a topic. |
| `group-add <name>` `group-remove <name>` | Create or delete a group. A deleted group's topics move to Other. |
| `group-assign` `<topic> <group>` | Move a topic to a group; `Other` takes it out of its group. |

</RefTable>

<Terminal
  command="devcoach profile"
  output={cli.profile}
  maxLines={10}
  caption="The demo profile has 29 topics. Green is 7 and up, yellow 4 to 6, red below 4."
/>

## Stats & settings

<RefTable>

| Command | What it does |
|---|---|
| `stats` | Lesson counts, whether a lesson can come now, and your five weakest and five strongest topics. |
| `settings` | The eight settings below. The other two, theme and home page, are on the [dashboard](./web-ui.md#settings-settings). |
| `set max_per_day <n>` | 1 to 20; default 2. |
| `set min_gap_minutes <n>` | 0 to 1440; default 240. |
| `set nudge_every <n>` | 0 to 1000; default 10. 0 turns lesson cues off: lessons only when you ask. |
| `set nudge <on\|off>` | Words for `nudge_every`: `off` sets it to 0, `on` sets it back to 10 when it was 0. |
| `set nudge_scope <scope>` | `session` (default) counts replies per chat; `global` counts all your chats together. |
| `set nudge_in_course <value>` | `continue` (default) or `pause`: no lesson cue while a course is in progress. |
| `set lesson_format [format]` | `quote-color` (default), `boxed`, `quote` or `bands`. With no value, a picker shows [each format](./coaching.md#choosing-how-the-card-looks). |
| `set language <tag>` | A language tag such as `it`, `en` or `pt-BR`: every lesson and course in that language. `auto` (default): the language you write in. |
| `set share_name <name>` | Up to 80 characters. `""` clears it, and your git `user.name` is used again. |

</RefTable>

A value that is not allowed is refused, and the message says what is. What each setting does:
[Configuration](../reference/configuration.md#settings).

<Terminal
  command="devcoach stats"
  output={cli.stats}
  caption="Total lessons counts the lessons shared with you too; the other counts are your own lessons only. Today and the last 7 days are days on your calendar. The daily limit counts the last 24 hours, not the calendar day."
/>

## Backup, export & import

A backup is one zip with your settings, knowledge map, lessons, notebook and courses. It is not
encrypted.

<RefTable>

| Command | What it does |
|---|---|
| `backup [file.zip]` | Export everything to a zip; by default `devcoach-backup.zip` in the current folder. |
| `restore <file.zip>` | Import a backup: settings and the notebook are replaced, topics added or updated, lessons you already have skipped. Courses come back too, and an existing one is never overwritten. |

</RefTable>

<Terminal command="devcoach backup devcoach-backup.zip" output={cli.backup} />

<Terminal
  command="devcoach restore ~/Downloads/devcoach-backup.zip"
  output={cli.restore}
  caption="The courses travel in the zip and come back with it, though neither command counts them."
/>

Your agent and the [dashboard's Settings page](./web-ui.md#settings-settings) can back up and restore
too. What is inside the zip, and a dated daily backup:
[Your data](../reference/data.md#backup-strategy).

## Sharing a lesson

A [course](./sharing.md#sharing-a-course) is shared from here too, as an invitation.

<RefTable>

| Command | What it does |
|---|---|
| `share [id]` `--last` `--link` `--file [path]` `--with-context` `--by <name>` `--anonymous` | Share a lesson (`--last`: your newest) as text to paste, or as a link, or as a `.devcoach.md` file. Your name goes with it unless you remove it: `--by <name>`, else the `share_name` setting, else your git `user.name`; `--anonymous` drops it. `--by` also saves the name as `share_name` when that is empty. `--with-context` adds the project, branch, commit and task; a local folder path never travels. |
| `share --course <id>` `--link` `--without-lesson` `--by <name>` `--anonymous` | Invite someone to a course: its title, topic and goal, and the lesson it started from unless `--without-lesson`. A course with neither a goal nor a lesson to send [is refused](./sharing.md#sharing-a-course). Never the course page, its steps, your progress or your answers. |
| `import [source]` | Add a lesson someone shared with you: the code, the whole copied text, a link, a URL, a `.devcoach.md` or lessons `.json` file, or `-` for stdin. With no argument it reads the clipboard. A course invitation adds the lesson it starts from, if it has one; your agent writes the course. |

</RefTable>

Examples, what the receiver sees and how an imported lesson behaves:
[Sharing lessons](./sharing.md#from-the-terminal).

## Setup & integration

`doctor` and `ui` also work from the chat: ask your agent, or type `/devcoach:doctor` and `/devcoach:ui`
with the Claude Code plugin.

<RefTable>

| Command | What it does |
|---|---|
| `install` `--claude-code` `--claude-desktop` `--gemini` `--codex` `--force` `--skip-hook` | Connect devcoach to your agents: the server, the hooks and the devcoach skill. With no flag: Claude Code and Claude Desktop. The agent flags combine; Gemini CLI and Codex CLI are beta. Run it again after an upgrade: it repairs older hooks and asks before it updates a skill that differs. Beside the Claude Code plugin it leaves Claude Code alone. `--force` rewrites an existing entry and updates without asking; `--skip-hook` leaves out the hooks, so lessons come only when you ask. |
| `install` `--transport cli` `--allow-api` `--no-allow-api` | The same [with no server](#full-cli-setup): the agent runs `devcoach api` in its shell. `--transport mcp` goes back. Without `--transport`, each agent keeps the setup it has. |
| `allow-api` `--remove` | For the setup with no server in Claude Code: add [the permission rule](../install/no-server.md#permission) that lets it run `devcoach api` without asking, or take it back. |
| `uninstall` `--all` `--data` `--yes` | Undo `install`; your own hooks stay. It takes the same agent flags, or `--all` for every agent. Your data stays unless you add `--data`, which asks first unless you add `--yes`. Run it before `brew uninstall` or `npm uninstall -g`. |
| `doctor` | Check the setup of each agent, the devcoach skill, the database and the pace, and say why the next reply would or would not bring a lesson. It changes nothing. |
| `setup` | The onboarding in your terminal: a backup to restore, or your topics (detected or typed), their groups, the two limits and the lesson card. Without a backup, it replaces your knowledge map and groups. |
| `ui` `--port <n>` `-o, --open` `--stop` | Start the [dashboard](./web-ui.md#launch) on `127.0.0.1:7860`, open it in your browser, or stop the one on that port. |
| `api <operation>` `[<json> \| -]` `--json` | Run one coaching operation and print its answer as one JSON object: what an agent calls in the setup with no server. `devcoach api` lists the operations. |
| `mcp` | Start the MCP server (stdio). Your agent runs it from its own settings. |

</RefTable>

What each line of `doctor` means, and the fix for a `→` or a `✗`, is on
[Troubleshooting](../troubleshooting.md).

<Terminal command="devcoach doctor" output={cli.doctor} maxLines={11} />

**Ctrl+C at a question** stops the command there, and it says what it left: `setup` saves nothing,
`install` keeps the steps already done (run it again for the rest), `uninstall --data` deletes nothing.

### With no server {/* #full-cli-setup */}

`devcoach install --transport cli` sets up Claude Code with no MCP server: your agent runs
`devcoach api <operation>` in its shell instead, on the same data. When to choose it, what it does not
have and how to go back are in [devcoach with no MCP server](../install/no-server.md).

## Environment variables

Another data folder, colours, a trace of the hooks: every variable devcoach reads is on
[Configuration](../reference/configuration.md#environment-variables).
