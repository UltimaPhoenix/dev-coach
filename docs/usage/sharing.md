---
title: Sharing lessons
sidebar_label: Sharing lessons
description: Hand a devcoach lesson to a teammate as text, a link or a .devcoach.md file, invite them to a course, import theirs, and see exactly what a share carries and what never travels.
keywords: [devcoach share lesson, share coaching lesson, devcoach import, devcoach.md, team learning, MCP coaching share]
---

import { Card, Cards } from "@site/src/components/Cards";
import Clip from "@site/src/components/Clip";
import ShareCode from "@site/src/components/ShareCode";
import Terminal from "@site/src/components/Terminal";
import ThemedShot from "@site/src/components/ThemedShot";
import Tabs from "@theme/Tabs";
import TabItem from "@theme/TabItem";
import cli from "@site/src/data/cli-output.json";

# Sharing lessons

A lesson that helped you may be just what a teammate is missing. devcoach lets you hand one over without
any account or server: the lesson itself travels, as text, a link or a file. It joins their lesson log
as a lesson shared by you.

```mermaid
---
config:
  flowchart:
    rankSpacing: 24
    padding: 8
---
flowchart TD
    A["You share a lesson:<br/>text, a link or a file"]:::primary
    A -->|"a link"| B["The lesson page<br/>in their browser"]
    A -->|"text or file: they import it<br/>(dashboard, terminal or agent)"| C(["🤝 In their log,<br/>shared by you"])
    B -->|"Import into my devcoach"| C
```

## Three ways to hand a lesson over

All three carry the same lesson, and the receiver never has to know which one you used.

<Cards columns={3}>
  <Card label="Paste" title="Copyable text">

The lesson card as markdown, then one `devcoach:lesson:1:…` line.

**Best for** chat, issues, email: paste the whole thing; devcoach finds the code.

  </Card>
  <Card label="Click" title="Link">

<p><code>https://<wbr />ultimaphoenix.github.io/<wbr />dev-coach/<wbr />lesson#<wbr />devcoach:lesson:1:…</code></p>

**Best for** messaging: the receiver reads the lesson in the browser and imports it with one click.

  </Card>
  <Card label="Drop" title=".devcoach.md file">

`<lesson-id>.devcoach.md`, YAML front matter + the markdown body.

**Best for** pull requests, wikis, repos: renders on GitHub, opens in any editor.

  </Card>
</Cards>

The text and the link carry the lesson as a code; the file spells the same content out. You hand the
share over yourself: nothing is uploaded anywhere.

Your name goes with it unless you remove it. Your answer, the star and the local folder path never do:
[What travels](#what-travels--and-what-never-does) lists every field.

<ShareCode />

## From the dashboard

<Clip
  alt="The Lessons page: hovering a row shows ↗ at its end; a click opens the share panel next to the row, with the name Alex, an Include where it happened checkbox, Copy text, Copy link and Download .md; Copy link turns into Copied"
  mp4={require("../clips/share-lesson.mp4").default}
  webm={require("../clips/share-lesson.webm").default}
  poster={require("../clips/share-lesson.png").default}
  width={1640}
  height={922}
/>

Open a lesson and click **↗ Share**, or point at a row on the Lessons page and click the `↗` that
appears at its end. The panel shows your
name, an *Include where it happened* checkbox (off by default) and three actions: **Copy text**,
**Copy link**, **Download .md**.

## From the terminal

```bash
devcoach share --last                 # card + code line → paste anywhere
devcoach share <id> --link            # the share link
devcoach share <id> --file            # writes <id>.devcoach.md
devcoach share <id> --with-context    # also project / branch / commit / task
devcoach share <id> --by "Ada"        # sender name (remembered as share_name if none is set)
devcoach share <id> --anonymous       # no sender name
```

What **Copy text** and `devcoach share` produce: the card people can read, then the one line
devcoach reads. The code is shortened here; a real one is one line of about 1,500 to 2,500 characters.

```text
> `🎓 devcoach` · docker_layer_caching · junior
>
> **Docker layer caching — why COPY order decides your build speed**
>
> Every `RUN`, `COPY`, and `ADD` instruction in a Dockerfile creates a new layer. Docker caches each
> layer by its content hash; if the hash matches what's already on disk, it reuses the cached result…

Shared by Ada with devcoach — paste it to your agent or run: devcoach import
devcoach:lesson:1:dVZdbhs3EL7KYAskgKBd_RhNEeXJqBugaBsXtougqQsvtaQk2rvkluRKWQQBeoai70Wv1hP0CPmGS…
```

Paste the whole thing. The receiver never has to find the code in it: devcoach does.

## From your agent

Ask in plain words: *"share the last lesson"*, *"share the lesson about WAL mode as a link"*, *"share it
as a file, anonymously"*. It replies with the card and the code, or with the link, or it writes the
file. With the Claude Code plugin,
`/devcoach:share` does the same: `/devcoach:share last as link`,
`/devcoach:share about docker with context`.

The coach offers to share only once, right after you **star** a lesson.

## Sharing a course

A course is written for one person: it starts from what *you* already know. So you don't hand over the
course. You **invite** someone to it, and their own coach writes theirs.

| | |
|---|---|
| **What travels** | The course's title, topic and goal, and the lesson it started from, if it has one (the lesson alone, without project or branch). Your name, unless you remove it. The date you shared it and your devcoach version. |
| **What never does** | The course page, its steps and your progress. Your answers to *"do you know…?"*: they say what you did not know. Your answer under the lesson, and every local path. |

- **On the dashboard:** open the course and click **↗ Share**, then **Copy text** or **Copy link**.
  Untick *Include the lesson it started from* to send the goal alone.
- **In a terminal:** `devcoach share --course <id>`, with `--link` for the link and `--without-lesson`
  for the goal alone (`devcoach courses` lists the IDs).
- **In your agent:** *"share my course on caching as a link"*, or `/devcoach:share course caching`
  with the Claude Code plugin.

The title and the goal travel as they are written: read them first, in case they name your project.

**No goal, no lesson?** An invitation must say what the course is for: by its goal, or by the lesson it
started from. A course may have neither: it began with a concept and nobody wrote its goal, or its lesson
was deleted. Then **↗ Share** is turned off, and the terminal says why. Tell your coach *"write a goal
for my course … and share it"*: it writes one sentence from the course and asks you to confirm it. The
goal stays on the course, so you can share it from anywhere after that.

**Receiving an invitation** works like receiving a lesson: hand it to your agent, paste it in
**＋ Import**, run `devcoach import`, or open the link. The lesson it starts from, if there is one, joins your log, and no
course is created yet. In your agent, the coach then asks one question: *start this course now?* Say
yes and it goes on as for [any course](./courses.md): it asks what you already know, then writes the
course for you. The dashboard and the terminal cannot write a course, so they tell you to paste the
invitation to your agent.

## Receiving a lesson

Every way in leads to the same place: the lesson joins your log, with the sender's name.

### In the dashboard

<Clip
  alt="Importing in the dashboard: ＋ Import opens a box, a code is pasted and imported; the lesson page shows Imported, shared by Sam, and the list now has the new lesson on top with the sender's name"
  mp4={require("../clips/import-lesson.mp4").default}
  webm={require("../clips/import-lesson.webm").default}
  poster={require("../clips/import-lesson.png").default}
  width={1640}
  height={922}
/>

On the Lessons page, **＋ Import** takes a shared lesson in three ways:

- **Paste** the code, the link or the whole copied card. A URL works too when its body is a shared
  lesson (a raw gist, a file in a repo).
- **Pick** a `.devcoach.md`.
- **Drop the file anywhere** on the page.

For a URL, devcoach downloads that one page (public hosts only, at most 256 KB).

### From a link

The share page shows the lesson. When your dashboard is running, **Import into my devcoach** opens
a preview on `127.0.0.1` with a single **Add to my lessons** button. Nothing is saved until you click
it. The page also offers **Copy code** and **Download .devcoach.md**.

<Tabs>
  <TabItem value="link" label="1 · The link opens" default>
    <ThemedShot
      alt="The share link's page on the docs site: the lesson rendered, and Import into my devcoach when a dashboard is running"
      light={require("../screenshots/lesson-link-page-light.png").default}
      dark={require("../screenshots/lesson-link-page-dark.png").default}
    />
  </TabItem>
  <TabItem value="preview" label="2 · Preview in the dashboard">
    <ThemedShot
      alt="Shared lesson preview in the dashboard, with a single Add to my lessons button"
      light={require("../screenshots/lesson-import-preview-light.png").default}
      dark={require("../screenshots/lesson-import-preview-dark.png").default}
    />
  </TabItem>
  <TabItem value="imported" label="3 · Imported">
    <ThemedShot
      alt="The lesson page right after the import, with the confirmation banner and the shared-by line"
      light={require("../screenshots/lesson-imported-light.png").default}
      dark={require("../screenshots/lesson-imported-dark.png").default}
    />

*This capture shows another shared lesson, WAL mode from Ada: the banner and the shared-by line are the same for every import.*

  </TabItem>
</Tabs>

### In the terminal

`devcoach import` with no argument reads your clipboard; otherwise pass the code, the link, a URL, a
file path, or `-` for stdin. The same import from the terminal, twice. The second time, devcoach
recognises the share:

```text
$ devcoach import ~/Downloads/lesson-docker-layer-cache-001.devcoach.md
✓ Imported "Docker layer caching — why COPY order decides your build speed" (shared by Ada) as lesson-docker-layer-cache-001 — topic docker_layer_caching
Topic 'docker_layer_caching' is not in your knowledge map — track it with: devcoach knowledge-add docker_layer_caching

$ devcoach import ~/Downloads/lesson-docker-layer-cache-001.devcoach.md
Already in your log as lesson-docker-layer-cache-001 (shared by Ada)
Topic 'docker_layer_caching' is not in your knowledge map — track it with: devcoach knowledge-add docker_layer_caching
```

### In your agent

Hand it whatever you were given and say *"import this devcoach lesson"*, or type
`/devcoach:import <code or link>` with the Claude Code plugin. Then *"show me the lesson Ada shared"*
shows it as a card.

## What travels — and what never does

Whichever way you choose, a share is one small JSON document. Here is a real one: `devcoach share --last`
on the demo data, with the name *Alex*, decoded by devcoach's own decoder. The highlighted lines are
the ones beyond the lesson itself.

```json title="A share, decoded (the TL;DR and the body shortened here)" {12-18}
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
  "shared_by": "Alex",
  "shared_at": "2026-11-22T04:19:33Z",
  "app_version": "2.7.1"
}
```

| When | What travels |
|---|---|
| **Always** | The lesson: title, TL;DR (`summary`), body, topic, categories, level. Its id and the date you got it (`origin`). The date you shared it (`shared_at`) and your devcoach version (`app_version`). |
| **By default** | Your name (`shared_by`), unless you remove it: see [Your name](#your-name) below. |
| **On request** | Where it happened: the task, project, branch and commit, plus the repository and its host when it is on GitHub, GitLab or Bitbucket. You ask with *Include where it happened* (dashboard), `--with-context` (terminal) or *with context* (your agent). |
| **Never** | The local folder path, with or without context. Your answer under the lesson (✓ 💡 ✗) and its star. |

<details>
<summary>What context adds: the same lesson, shared with context</summary>

```json title="devcoach share --last --with-context: the lesson part (unchanged keys left out)"
"lesson": {
  "title": "Cache stampede — when every server hits the DB at the same moment",
  "level": "senior",
  "task_context": "Debugging a production incident where Redis cache expiry caused database overload spikes",
  "project": "dev-coach",
  "repository": "developer/dev-coach",
  "branch": "main",
  "commit_hash": "d3ae15d8041a1c0f421834ef8cb5b83f10d7d851",
  "repository_platform": "github"
}
```

This lesson is stored with the folder it was taught in, `~/development/claude-projects/dev-coach`.
That path is not in the share. The repository travels only when its remote is on github.com,
gitlab.com or bitbucket.org; a remote anywhere else (a company Git server, a path on your disk) stays
out, even with context.

</details>

### Your name

A share carries your name unless you remove it. devcoach takes it from the `share_name` setting, else
from your git `user.name`; with neither, the share goes without a name. The receiver sees *shared by*
that name. The dashboard shows it in an editable field before you copy anything; the terminal and your
agent use it without asking.

| Where | To send no name, or another one |
|---|---|
| Dashboard | Clear the *Your name* field, or type another name. What you type becomes your `share_name`. |
| Terminal | Add `--anonymous`, or `--by "<name>"` (it becomes your `share_name` if none is set). |
| Your agent | Say *anonymously*, or say the name to use. The agent offers once to remember a new name, never silently. |

There is no setting that makes every share anonymous: an empty `share_name` means "use git
`user.name`". The terminal says *Shared anonymously* when a share goes without a name.

:::info[The link is server-less]

The lesson sits in the URL fragment (after `#`), which browsers never send to the site. The page
decodes it locally; the only request it makes is a best-effort `GET /ping` to your own dashboard on
`127.0.0.1` to say whether it is running. That check needs a one-time *Local network access*
permission in Chrome 142+ and is not possible at all in Safari (see [Troubleshooting](../troubleshooting.md#sharing)).
**Import** works whenever your dashboard is running, whatever the check says.

:::

See [Privacy & security](../reference/privacy.md#sharing-is-explicit) for the full statement.

## How an imported lesson behaves

<Tabs>
  <TabItem value="list" label="In the list" default>
    <ThemedShot
      alt="The Lessons page filtered to shared lessons: the sender's name under the topic"
      light={require("../screenshots/lessons-shared-light.png").default}
      dark={require("../screenshots/lessons-shared-dark.png").default}
    />
  </TabItem>
  <TabItem value="lesson" label="The lesson">
    <ThemedShot
      alt="A shared lesson: the card with a shared-by line, feedback buttons, no local context"
      light={require("../screenshots/lesson-shared-light.png").default}
      dark={require("../screenshots/lesson-shared-dark.png").default}
    />
  </TabItem>
</Tabs>

It appears in your log with a **🤝 shared by** line. To list shared lessons only, use the dashboard's
**🤝 Shared** filter, or ask your agent *what did Ada send me*. In a terminal, it is
`devcoach lessons --imported` or `--from <name>`:

<Terminal command="devcoach lessons --imported" output={cli.lessonsImported} />

- Its **topic counts as taught**, so the coach will not teach it again, and **✓ / 💡 / ✗ feedback
  works** as for your own lessons. If the topic is not in your knowledge map yet, you are offered to track it.
- It **never counts against your daily limit** or the gap, and never restarts the count of replies.
- Importing the same share twice reports *already in your log*; the same lesson from a different
  sender is stored as a separate lesson.

:::note[Someone else's text is stored inert]

Terminal escape sequences and control characters (a screen clear, a hidden link, a clipboard write, a
right-to-left override) are removed on import. The `devcoach` command removes them again before it
prints any lesson.

:::

## The `.devcoach.md` format

<details>
<summary>What is inside a <code>.devcoach.md</code> file, and can other tools write one?</summary>

```markdown title="wal-mode-readers.devcoach.md"
---
format: devcoach.lesson
version: 1
title: "WAL mode: readers never block writers"
topic_id: sqlite
level: mid
categories: [sqlite, node]
summary: "In WAL mode SQLite appends changes to a write-ahead log, so readers keep reading the last committed snapshot."
origin_id: wal-mode-readers
origin_timestamp: 2026-09-10T10:00:00Z
shared_by: "Ada"
shared_at: 2026-09-14T09:30:00Z
app_version: 2.1.0
---

SQLite's default rollback journal locks the whole database for a write…

💡 *Senior tip:* enable WAL once per database file — it persists.
```

A `.devcoach.md` is a markdown file with YAML front matter: readable by people, renderable on GitHub,
and importable by any devcoach. Other tools can write it too; the parser accepts JSON-quoted strings,
flow lists (`[a, b]`) and `null`.

Optional keys, present only when context was included: `task_context`, `project`, `repository`,
`branch`, `commit_hash`, `repository_platform`. `folder` is never written.

</details>

## Troubleshooting

A code that will not import, or a share link's page that cannot see your dashboard? Each cause and its
fix is in [Troubleshooting](../troubleshooting.md#sharing).
