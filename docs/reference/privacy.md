---
title: Privacy & security
sidebar_label: Privacy & security
description: What devcoach reads, keeps and sends. Where your data lives, its one kind of network request, what a shared lesson carries, what the dashboard accepts.
---

import { Cards, Card } from "@site/src/components/Cards";
import { Chat, Say, Choices } from "@site/src/components/Chat";
import { StackTable } from "@site/src/components/StackTable";
import Tabs from "@theme/Tabs";
import TabItem from "@theme/TabItem";

# Privacy & security

devcoach is **local-first and single-user by design**. Everything it does happens on the machine where your
agent runs.

<Cards columns={3}>
  <Card label="Stays local" title="No account, no telemetry" to="#where-your-data-lives">
    Your coaching data lives in `~/.devcoach/` on your computer. devcoach sends nothing home and never checks for updates.
  </Card>
  <Card label="What is read" title="Metadata and short notes" to="#what-devcoach-reads">
    Setup reads project paths, file names, dependency lists, activity counts and up to 1200 characters of each `MEMORY.md`, and never keeps your prompts. Conversation text only with Automatic (Deep), read by your agent.
  </Card>
  <Card label="What leaves" title="What you hand over" to="#sharing-is-explicit">
    A lesson you share, a course you publish, what your agent sends its model, and what you ask Claude inside your own app. devcoach's one download: a lesson URL you paste.
  </Card>
</Cards>

## Where your data lives

- **Your coaching data lives in `~/.devcoach/`**: the database `coaching.db`, the coaching notebook
  `learning-state.md`, your [courses](../usage/courses.md) under `courses/`, and `hook.log` if you turn
  on hook tracing.
- **devcoach writes elsewhere only when you ask:** its entries and the devcoach skill in your agents'
  folders (`devcoach install`; `devcoach uninstall` removes them), a backup you ask for in a terminal or
  in the chat, a shared `.devcoach.md` file.
- **No account, no telemetry, no update check.** Installing or updating devcoach uses the network like
  any install, and where an agent starts devcoach through `npx`, npx asks npm at each start. The Claude
  Code plugin downloads nothing when it runs.
- **Nothing listens on the network.** devcoach talks to your agent over stdio. The optional dashboard
  listens on `127.0.0.1` only. Set up without an MCP server, devcoach runs as a command in your agent's
  shell: the data is the same, in the same place.

```mermaid
---
config:
  flowchart:
    nodeSpacing: 12
    rankSpacing: 26
    padding: 8
---
flowchart LR
    accTitle: Where devcoach data goes
    accDescr: On your machine, your AI agent talks to devcoach over stdio, devcoach uses the ~/.devcoach folder, and the dashboard on 127.0.0.1 reads it. Four dashed arrows cross the machine's edge. In both directions, the one page devcoach downloads when you import a lesson from a URL. Out, a lesson you share and a course you publish. In both directions, your agent's conversation with its model, and the same goes for a question asked inside your own app.
    subgraph machine["Your machine"]
        direction TB
        agent["Your AI agent"]
        dc["<b>devcoach</b><br/>stdio, no telemetry"]
        store[("<b>~/.devcoach</b><br/>database, notebook,<br/>courses")]
        ui["<b>Dashboard</b><br/>127.0.0.1 only"]
        agent <--> dc
        dc <--> store
        store <--> ui
    end
    url["<b>A lesson URL you paste</b><br/>the one page devcoach<br/>downloads, on import"]
    lesson["<b>A lesson you share</b><br/>as a link, text or file"]
    art["<b>A course you publish</b><br/>uploaded by your agent<br/>after your yes"]
    model["<b>Your agent's model</b><br/>everything your agent<br/>reads, as in any session"]
    machine <-.-> url
    machine -.-> lesson
    machine -.-> art
    machine <-.-> model
    linkStyle 3,4,5,6 stroke-width:2px
```

Solid arrows stay on your machine; dashed arrows cross its edge. Your agent's conversation with its model
includes whatever it reads from devcoach, as in any session.

**One network request, only when you ask.** Importing a lesson from a web address, from the CLI, the
`import_lesson` tool or the dashboard, downloads that one page: public hosts only, at most 256 KB,
5 seconds and 3 redirects. The request names itself `devcoach/<version>` and carries nothing from your
coaching data. Through the tool it is your agent that passes the URL; the devcoach skill tells it to
use only one you pasted.

<details>
<summary>The other programs devcoach starts</summary>

devcoach passes none of them your coaching data:

- `git`, to read a lesson's project, branch and commit, and your git `user.name` for sharing.
- Your clipboard tool, when you run `devcoach import` with nothing after it.
- Your agents' own CLIs (`claude mcp add`, `gemini mcp add`, `codex mcp add`, and `remove`), during
  `devcoach install` and `devcoach uninstall`.
- Your browser, for `devcoach ui --open` and when your agent calls `open_ui` with `open` (you asked
  to see the dashboard, or said yes to opening a course); and the dashboard itself, when your
  agent calls `open_ui`.
- The server command your agent is configured with, and its Node, which `devcoach doctor` runs with
  `--version`.
- In the setup with no server, `devcoach api --help`, to check that your agent's shell finds it.

</details>

## What devcoach reads

Reading changes none of these sources. Only `devcoach install` and `devcoach uninstall` touch one of
them: they add and remove devcoach's server entry in `~/.claude.json`.

The setup scan suggests your first topics: it runs when onboarding starts, before you pick a mode, and
when you ask the coach to review or rebuild your profile or notebook. Nothing from it is stored. Your agent
gets the result and saves only the topics and notebook it builds.

<StackTable>
  <table>
    <thead>
      <tr>
        <th style={{ width: "28%" }}>Source</th>
        <th style={{ width: "40%" }}>What devcoach reads</th>
        <th style={{ width: "32%" }}>What it keeps or passes on</th>
      </tr>
    </thead>
    <tbody>
      <tr>
        <th colSpan={3} scope="rowgroup">The setup scan, over the folder your agent runs in and your 15 most recently active projects</th>
      </tr>
      <tr>
        <th scope="row">`~/.claude.json`</th>
        <td data-label="What devcoach reads">Parsed in full. devcoach uses the **project paths** and each project's **`exampleFiles` list**, of which only the file extensions count (`.ts` → typescript)</td>
        <td data-label="Keeps or passes on">Your agent gets each scanned project's name and **full path**</td>
      </tr>
      <tr>
        <th scope="row">Each project's folder</th>
        <td data-label="What devcoach reads">**File names**, two levels deep (at most 40 folders per project, 400 in all), and the **dependency lists** in `package.json`, `requirements*.txt` and `pyproject.toml`</td>
        <td data-label="Keeps or passes on">Your agent gets the topics found</td>
      </tr>
      <tr>
        <th scope="row">`~/.claude/`<wbr/>`history.jsonl`</th>
        <td data-label="What devcoach reads">Each line is parsed and **only `project` and `timestamp` are kept**. The prompt text is dropped at once</td>
        <td data-label="Keeps or passes on">Your agent gets a prompt count and the last activity date per project. **Never the text**</td>
      </tr>
      <tr>
        <th scope="row">Each project's auto-memory `MEMORY.md`</th>
        <td data-label="What devcoach reads">Notes Claude Code wrote about the project: **the first 1200 characters**</td>
        <td data-label="Keeps or passes on">Your agent gets those 1200 characters</td>
      </tr>
    </tbody>
    <tbody>
      <tr>
        <th colSpan={3} scope="rowgroup">Every prompt and every finished task</th>
      </tr>
      <tr>
        <th scope="row">Your agent's hook events</th>
        <td data-label="What devcoach reads">The JSON your agent sends, which can include your prompt. **Only the session id, the permission mode and one flag are kept**; the rest is dropped</td>
        <td data-label="Keeps or passes on">A counter per chat session, in your local database</td>
      </tr>
    </tbody>
    <tbody>
      <tr>
        <th colSpan={3} scope="rowgroup">Each lesson</th>
      </tr>
      <tr>
        <th scope="row">Your working folder</th>
        <td data-label="What devcoach reads">Project, repository, branch and commit through `git`, plus the **folder path**</td>
        <td data-label="Keeps or passes on">Stored with the lesson; your agent sees it when it reads your lessons. Shared only in a [lesson you share](#sharing-is-explicit) with *Include where it happened* (never the folder path) or a [course you publish](#publishing-a-course-as-an-artifact) that names it</td>
      </tr>
    </tbody>
    <tbody>
      <tr>
        <th colSpan={3} scope="rowgroup">Only with Automatic (Deep), and read by your agent, not devcoach</th>
      </tr>
      <tr>
        <th scope="row">Your Claude Code sessions, `~/.claude/projects/`<wbr/>`<project>/*.jsonl`</th>
        <td data-label="What your agent reads">**Real conversation text**, read by a subagent your agent starts (see below)</td>
        <td data-label="Keeps or passes on">devcoach stores the topics, groups and notebook your agent saves. What the subagent reads goes to your agent's model</td>
      </tr>
    </tbody>
  </table>
</StackTable>

**`devcoach doctor` and `devcoach install` look at how devcoach is set up.** They read your agents'
settings and logs, and use only what is devcoach's own: its hooks, its server, its plugins. Nothing is
stored. `devcoach doctor` prints its report in your terminal; when your agent makes the diagnosis
(`/devcoach:doctor`), the report goes to your agent and its model, folder paths included, with your
home folder written as `~`.

<details>
<summary>One project, exactly as your agent receives it</summary>

The real scan, run on a sample project: a git repository with `package.json` (express in its
dependencies), `tsconfig.json` and a `Dockerfile`, three lines in `history.jsonl` and a short
`MEMORY.md`. This is its entry in `detected_projects`, the list `get_onboarding` returns (`path` is
absolute: the sandbox home is shown as `~`, and the list is on one line):

```json
{
  "name": "shop-api",
  "path": "~/code/shop-api",
  "topics": ["docker", "express", "git", "javascript", "sql", "typescript"],
  "prompt_count": 3,
  "last_activity": "2026-11-21T22:29:40.000Z",
  "memory": "# shop-api memory\n- Payments go through the /webhooks/stripe handler; retries must be idempotent.\n- Postgres migrations live in migrations/, run with npm run migrate."
}
```

The three history lines held the prompt *"make the webhook retry idempotent"*; only their count is here.
`sql` comes from the `exampleFiles` list in `~/.claude.json`.

</details>

:::info[Automatic (Deep): your agent reads your conversations]

devcoach's own code never opens your session transcripts. If you choose Deep:

1. The skill calls `preview_deep_scan`, which keeps only project paths, activity dates and prompt
   counts (each `history.jsonl` line is parsed and its prompt text dropped). It finds the projects you
   worked on in the last 3 months; when there are more than 8, you can narrow the list.
2. Your agent starts a subagent that reads conversation text from `~/.claude/projects/<project>/*.jsonl`,
   and each project's `MEMORY.md`. The skill tells it to read at most 25 projects and the 5 most recent
   sessions of each, to prefer observations over quotes, and to answer with only topics, groups, a short
   evidence phrase per topic, and a notebook.

These are instructions to a model, which devcoach cannot enforce, and what the subagent reads goes to
your agent's model. Automatic and Guided do not ask your agent to read your conversations.

:::

## Sharing is explicit

Your data leaves your machine when you hand it over: a [lesson you share](../usage/sharing.md), a course
you publish (next section), or a question you ask Claude inside [your own app](#your-own-app). A shared lesson carries the lesson (title, summary, body, topic, categories
and level), and:

- **Your name goes with the lesson unless you remove it.** It comes from the `share_name` setting,
  else your git `user.name`. The dashboard shows it in an editable field first; in a terminal use
  `--anonymous` (or `--by <name>`); in chat, say *anonymously*.
- **Always included:** the lesson's id and the date you learned it (`origin`), the date you shared it
  and your devcoach version.
- **Where it happened, only on request** (*Include where it happened*, `--with-context`): task,
  project, branch and commit, plus the repository when it is on GitHub, GitLab or Bitbucket.
  **Never a local folder path.**
- **The share link is server-less.** The lesson rides in the URL fragment, which browsers never send to
  the site; the docs page decodes it in your browser.

A [course you share](../usage/sharing.md#sharing-a-course) is an invitation: its title, topic and goal,
and the lesson it started from, if it has one, shared as above but never with where it happened. The course page, its
steps, your progress and your answers to the coach's questions stay on your machine.

<details>
<summary>What a real share carries, decoded</summary>

`devcoach share --last` on the demo data, with the git name *Sam Rivera*. The highlighted lines describe
you and your copy of the lesson, or, in the second tab, where it happened.

<Tabs>
<TabItem value="default" label="Default">

```json title="devcoach share --last (long strings shortened)" {13-14,16-18}
{
  "format": "devcoach.lesson",
  "version": 1,
  "lesson": {
    "title": "Cache stampede — when every server hits the DB at the same moment",
    "summary": "A cache stampede happens when a popular key expires and…",
    "body": "Imagine a cache key that covers your most-viewed product page…",
    "topic_id": "redis_cache_stampede",
    "categories": ["redis", "performance_optimization", "software_architecture"],
    "level": "senior"
  },
  "origin": {
    "id": "lesson-redis-cache-stampede-001",
    "timestamp": "2026-04-28T10:00:00Z"
  },
  "shared_by": "Sam Rivera",
  "shared_at": "2026-11-22T01:03:02Z",
  "app_version": "2.7.1"
}
```

</TabItem>
<TabItem value="context" label="With “Include where it happened”">

```json title="devcoach share --last --with-context (long strings shortened)" {11-16}
{
  "format": "devcoach.lesson",
  "version": 1,
  "lesson": {
    "title": "Cache stampede — when every server hits the DB at the same moment",
    "summary": "A cache stampede happens when a popular key expires and…",
    "body": "Imagine a cache key that covers your most-viewed product page…",
    "topic_id": "redis_cache_stampede",
    "categories": ["redis", "performance_optimization", "software_architecture"],
    "level": "senior",
    "task_context": "Debugging a production incident where Redis cache expiry caused database overload spikes",
    "project": "dev-coach",
    "repository": "developer/dev-coach",
    "branch": "main",
    "commit_hash": "d3ae15d8041a1c0f421834ef8cb5b83f10d7d851",
    "repository_platform": "github"
  },
  "origin": {
    "id": "lesson-redis-cache-stampede-001",
    "timestamp": "2026-04-28T10:00:00Z"
  },
  "shared_by": "Sam Rivera",
  "shared_at": "2026-11-22T01:03:02Z",
  "app_version": "2.7.1"
}
```

</TabItem>
</Tabs>

</details>

[Sharing lessons](../usage/sharing.md#what-travels--and-what-never-does) describes every field.

## Publishing a course as an artifact

A [course](../usage/courses.md) is a file on your disk. When your agent has Claude's Artifact tool, the
devcoach skill has the coach offer to publish it, once per course:

<Chat label="The offer, in the devcoach skill's words">
  <Say who="coach">*Publish this course as a Claude artifact too? That **uploads a copy to claude.ai** — it leaves this machine. Only you can open it until you share the link.* *It mentions lolcoach and the hang you debugged.*</Say>
  <Choices options={["Yes", "No"]} />
</Chat>

- **It is an upload.** The copy is stored on Anthropic's servers under your account; "private" means
  only you can open the link until you share it.
- **Look before you say yes.** Courses take their examples from your work: project and repository
  names, file paths, snippets, the bug you were chasing.
- **These are instructions to the coach:** ask before every publish and republish, name what the course
  mentions, never publish without a yes. devcoach cannot enforce them; your agent's Artifact tool does
  the upload.
- **devcoach keeps no record of it**: no link, no flag in the database. Manage or delete published
  artifacts on claude.ai.

## Your own app {/* #your-own-app */}

[Your own app](../usage/app.md) is an artifact in your Claude account that you install from the
Claude desktop app. Building it is an upload, like publishing a course, and the coach says so
before it builds anything.

- **What is uploaded:** the app's page, which is code. It is private to you. It holds none of
  your lessons, topics or courses.
- **What stays on your computer:** your data. The app asks devcoach for it each time it opens,
  through the Claude desktop app, and stores nothing itself. The Claude desktop app lets it call
  only the tools its declaration lists, and those cannot delete anything.
- **What goes to Claude:** when you ask the coach inside the app, or have it write a course,
  your question and the lessons it looks at are sent to Claude, on your account. That happens
  only when you press a button.
- **What it downloads:** three small libraries from `cdn.jsdelivr.net`, which turn a lesson's text into
  formatted text and colour its code. The request carries none of your data.
- **What it cannot reach:** your files and your programs. The app asks for no such permission.

## A lesson someone shares with you

A shared lesson is text someone else wrote, and devcoach treats it that way:

- **Nothing is saved until you say so:** *Add to my lessons* on the dashboard, or an import you run.
- **Escape sequences and control characters are stripped**, with invisible characters that reorder
  text, when the lesson is imported and again before the CLI prints it.
- **Its markdown is sanitised** before the dashboard or the docs page shows it.
- **A code is size-checked:** at most 64,000 characters, checked before it is unpacked, and unpacking
  stops as soon as the lesson passes 256 KB.
- **A URL import reaches public addresses only**, checked after DNS resolution and on every redirect;
  devcoach connects to exactly the address it checked.

Your agent still reads it as someone else's text; devcoach does not filter what it says.

## What the dashboard accepts

`devcoach ui` listens on `127.0.0.1`, so no other machine can reach it. On your own machine, every
request passes two checks before the dashboard acts on it:

- **Only its own address.** A request must be addressed to `127.0.0.1`, `localhost` or `[::1]`. A page
  served under another name that resolves to your machine (DNS rebinding) is refused, reads included.
- **In a browser, a change must come from one of its own pages.** Your browser tells the dashboard
  whether a request comes from one of its pages or from another site. A request that would change
  something (any method except GET, HEAD and OPTIONS) from another site is refused with
  *403 Forbidden*: another website, the docs site's share page included, or another server on your
  machine. Programs that are not a browser, such as `curl`, do not say where a request comes from, and
  the dashboard lets them through.

Your browser does not let another site read the dashboard's pages. The one exception is `/ping`, which
answers the docs site only, so that its share page can tell whether a dashboard is running: the answer
is its status and version (and, on a database a newer devcoach upgraded, the versions involved). The
share page can also link to the import preview; only your click on *Add to my lessons* saves the lesson.

## Backups are plain files

`devcoach backup` (or *Download backup* in the dashboard's settings) produces an **unencrypted** zip:
settings, knowledge map, lessons, courses and the notebook. Unlike a shared lesson, it holds everything,
task context and local folder paths included, and so does *Download lessons* (the lessons as JSON).
Lessons can include snippets of your project context, so store these files somewhere you trust. What a
backup holds and what a restore does: [Your data](data.md#backup-strategy).

## Why it can't be a hosted / remote connector

claude.ai web connects only to remote MCP servers that it reaches over the internet. devcoach keeps
your data in your home directory, so it has to run on your computer: that local-only constraint is the
whole point. claude.ai web is therefore not supported:
[use Claude Desktop or Claude Code instead](../install/index.md#claude-ai-web).
