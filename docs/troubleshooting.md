---
title: Troubleshooting
description: Find the message on your screen and its fix. What devcoach doctor prints and how to read it, why a lesson did not come, and the errors people hit with Node, the plugin, Claude Desktop, the database, a shared lesson and uninstalling.
keywords: [devcoach troubleshooting, devcoach doctor, needs Node 24 or newer, plugin:devcoach:devcoach failed to connect, devcoach is not running, devcoach registered TWICE, Stop hook error occurred, attempt to write a readonly database, devcoach limitations]
---

# Troubleshooting

import Link from "@docusaurus/Link";
import Message from "@site/src/components/Message";
import Tabs from "@theme/Tabs";
import TabItem from "@theme/TabItem";
import Terminal from "@site/src/components/Terminal";
import cli from "@site/src/data/cli-output.json";


Find the message on your screen in this table and follow its link; with no message at all, start
with [`devcoach doctor`](#doctor).

## If you see this {/* #symptoms */}

| You see | Go to |
|---|---|
| `devcoach <version> needs Node 24 or newer` | [Node too old](#node-version-error) |
| `plugin:devcoach:devcoach` failed to connect | [Can't start](#mcp-server-not-connecting) |
| `🎓 devcoach is not running. …`, then a hook error on every turn | [Can't start](#mcp-server-not-connecting) |
| `Failed to spawn process: No such file or directory` in Claude Desktop's log | [Can't start](#mcp-server-not-connecting) |
| `Node.js server requires a resolvable entry point` or `Couldn't start for Cowork and Code sessions` in Claude Desktop's log | [Twice in Claude Desktop](#desktop-twice) |
| `Stop hook error occurred` or `stop hook problem` next to a lesson | [Harmless](#stop-hook-error) |
| `Failed with non-blocking status code:` on every turn, with `…/bin/devcoach: not found` | [After uninstall](#uninstalling) |
| `The coaching database was upgraded by devcoach …` and `Reads work; writes need devcoach ≥ …` | [Newer database](#database-newer) |
| `attempt to write a readonly database`, `unable to open database file` or `EACCES: permission denied` | [Can't write](#sqlite-permission-error) |
| `devcoach is registered TWICE as an MCP server` | [There twice](#hooks-twice) |
| `devcoach hooks are registered TWICE`, `2 devcoach plugins enabled` or `2 devcoach Stop entries` | [There twice](#hooks-twice) |
| Claude Code asks about each `devcoach api …` command, or refuses it | [The permission rule](./install/no-server.md#permission) |
| `Failed to install plugin devcoach@ultimaphoenix: … invalid manifest` | [Old manifest](#invalid-manifest) |
| `This lesson code is damaged or incomplete`, `too large to be a lesson`, `shared by a newer devcoach` or `Only public http(s) URLs can be imported` | [Sharing](#sharing) |
| A share link's page says no dashboard answered, cannot check it, or hides the Import button | [Sharing](#sharing) |
| No message, and no lesson | [No lesson](#no-lessons) |
| The lesson card is a grey quote in italics, not teal | [Card not in teal](#card-not-teal) |
| A `✗` or `→` line in `devcoach doctor` | [Reading doctor](#doctor) |

## Reading `devcoach doctor` {/* #doctor */}

`devcoach doctor` checks your whole setup, changes nothing, and ends with a **Verdict**: would the next
reply bring a lesson, and why. Before your profile is set up it says *no database yet* or *onboarding not complete*:
say *set up devcoach*. With the Claude Code plugin, type **`/devcoach:doctor`**: it shows the
same report. Without the `devcoach` command, run `npx -y devcoach doctor`.

<Tabs>
<TabItem value="wired" label="Wired" default>

<Terminal
  command="devcoach doctor"
  output={cli.doctor}
  maxLines={16}
  caption="An npm global install under nvm, after devcoach install, with lessons. Every check passes; the → lines are notes."
/>

</TabItem>
<TabItem value="not-wired" label="Not wired yet">

<Terminal
  command="devcoach doctor"
  output={cli.doctorNotInstalled}
  caption="The same install before devcoach install and before the first task. The ✗ line names the command that fixes it; no skill and no database yet are normal at this point."
/>

</TabItem>
<TabItem value="plugin" label="With the plugin">

<Terminal
  command="node …/dist/bin.js doctor"
  output={cli.doctorPlugin}
  maxLines={11}
  caption="The Claude Code plugin's own devcoach, the report /devcoach:doctor shows. The hooks and the skill come from the plugin, and its server needs no entry of its own."
/>

</TabItem>
</Tabs>

| Mark | What it means |
|:---:|---|
| **✓** | The check passed |
| **→** | Worth reading. Either a note about your setup (`bound to Node …`, `no database yet`), or a missing part with the command that adds it (`— run devcoach install`) |
| **✗** | Broken: that part cannot work. The line says what to run |

- **`bound to Node v24.22.3 (nvm)`**: devcoach lives inside that one Node version. After removing or
  switching it, install devcoach again on the Node you use, then run `devcoach install --force`, adding
  `--gemini` or `--codex` for those agents.
- **Verdict** (the last lines): `→ the next eligible stop would NOT cue a lesson` with
  `· pacing: next stop would be 1/10` is normal between lessons.

<details id="what-doctor-checks">
<summary>What each section of <code>doctor</code> checks</summary>

| Section | What it checks |
|---|---|
| **Environment** | The Node version and its manager (`via nvm`, `via homebrew`), and which devcoach install is running (`npm-global`, `homebrew`, `claude-plugin`…) with its path |
| **Copies of devcoach on this computer** | Shown when there is more than one: each copy with its version, what starts it (the `devcoach` command, a Claude Code plugin, an entry or the extension in Claude Desktop) and where it is. Several copies are normal, and they share your data. A `→` means they are not one version, and says which one `devcoach` in a terminal is. `devcoach install` ends with the same list |
| **Claude Code wiring** | The hook entries in `~/.claude/settings.json` (or the plugin's hooks), the MCP registration in `~/.claude.json`, and the command it starts: found, on which Node, which devcoach version. A plugin enabled for one project only is named with its project; a `✗` names a project where it runs beside your own hooks or another devcoach plugin, which counts every reply twice there |
| **Claude Desktop** | When it is installed: the command Claude Desktop starts, checked the same way ([more](#mcp-server-not-connecting)). Beside a Claude Code plugin, a line says that Code sessions opened in the app list devcoach's tools twice: that is how the app works, and nothing is counted twice |
| **Gemini CLI wiring**, **Codex CLI wiring** | When present: the hook entries in `~/.gemini/settings.json` and `~/.codex/hooks.json`, the MCP entry |
| **Skills** | Each copy of the devcoach skill that `install` writes (`~/.claude/skills/devcoach`, `~/.agents/skills/devcoach`), compared file by file with this version: up to date, or what differs and the command that updates it. A copy next to the Claude Code plugin is flagged as a second skill. The plugin's and the Gemini extension's own skills are listed for information: they update with the plugin and the extension |
| **Database & pacing** | The database and its schema, onboarding, your settings, the pacing counters, a pending cue, the rate limit |
| **Verdict** | Why the next stop would or wouldn't cue a lesson |

</details>

## Node is too old {/* #node-version-error */}

<Message
  where="A devcoach command, /devcoach:doctor with the Claude Code plugin, or Claude Desktop's log"
  text="devcoach 2.7.1 needs Node 24 or newer (it uses the built-in node:sqlite); this is Node 22.22.0 at /opt/node22/bin/node. Upgrade Node, then restart."
/>

devcoach requires Node.js ≥ 24: it uses the SQLite built into Node (`node:sqlite`). Your agent starts
the `node` on its own PATH, not the one your shell picked: with nvm, make 24 the default. Then
restart the agent.

```bash
node --version        # below 24? upgrade:
brew upgrade node     # Homebrew
nvm install 24        # nvm
nvm alias default 24
```

On an older Node the hooks stay silent, so this can also look like [no lesson](#no-lessons); the
Claude Code plugin says instead that [devcoach is not running](#mcp-server-not-connecting). Then,
depending on how you installed devcoach:

| Installed with | After upgrading Node |
|---|---|
| `npm install -g` under nvm | Install devcoach again on Node 24, then run `devcoach install --force` (add `--gemini` or `--codex` for those agents) |
| Homebrew, Scoop, the Windows installer | Not affected: they bring their own Node |
| The Claude Desktop extension | It runs on Claude Desktop's built-in Node: update Claude Desktop |

## The agent cannot start devcoach {/* #mcp-server-not-connecting */}

<Tabs>
<TabItem value="plugin" label="Claude Code plugin" default>

Claude Code shows `plugin:devcoach:devcoach` failed to connect. The plugin says so once, when the
session starts, and Claude Code shows a hook error of its own on each turn until the server runs:

<Message
  where="Claude Code, when a session starts. The dots stand for the reason Claude Code gives"
  text="🎓 devcoach is not running. … Run /devcoach:doctor."
/>

1. Type **`/devcoach:doctor`**. With no server to ask, Claude runs devcoach's own check in the shell, and
   Claude Code may ask you first. The usual reasons:
   - no `node` on the PATH Claude Code was started with
   - Node older than 24
2. Apply the fix, then reconnect from `/mcp`.

Each reason and its fix: [plugin troubleshooting](./install/claude-code-plugin.md#troubleshooting).

</TabItem>
<TabItem value="no-plugin" label="npm, Homebrew, Claude Desktop">

Claude Desktop's log shows `Failed to spawn process: No such file or directory` with no devcoach line
after it: devcoach never ran. The log is `~/Library/Logs/Claude/mcp-server-devcoach.log` on macOS and
`%APPDATA%\Claude\logs\mcp-server-devcoach.log` on Windows.

1. Run **`devcoach doctor`**. Under each agent, a `✗` line says what fails: the command is not
   found, the Node behind it is missing or older than 24, or it runs another devcoach version.
2. Run **`devcoach install --force`** with the flag of that agent (`--claude-code`, `--claude-desktop`,
   `--gemini` or `--codex`): it registers the full path of the `devcoach` on your PATH.
3. Restart the agent.

Claude Desktop step by step, with its log: [When devcoach does not start](./install/claude-desktop.md#when-devcoach-does-not-start).

</TabItem>
</Tabs>

## devcoach is in Claude Desktop twice {/* #desktop-twice */}

Claude Desktop's log for devcoach says *Node.js server requires a resolvable entry point (command
'node' with a script in args, or a .js/.mjs/.cjs command)*, often followed by *Couldn't start for
Cowork and Code sessions*, and devcoach's tools are missing in the app.

devcoach is there as the **extension** and as the **entry** that `devcoach install` writes, and Claude
Desktop mixes up the two. Keep the extension and drop the entry:

```bash
devcoach uninstall --claude-desktop
```

Or keep the entry and remove the extension in Claude Desktop's settings. Then restart Claude Desktop.

## "Stop hook error occurred" next to a lesson {/* #stop-hook-error */}

**It is harmless, and it comes from an older devcoach.** Claude Code shows this notice (*"stop hook
problem"* in later versions) when a hook holds back the end of a turn, which is how devcoach used to ask
for a lesson. [Update devcoach](./install/upgrade.md) and the notice is gone. This line is not an error: it
shows when devcoach asks for a lesson at the end of a turn.

<Message where="Claude Code" text="🎓 devcoach: checking whether a lesson is due…" />

Claude Code older than 2.1.163 does not pass that request on. There a lesson comes only when devcoach can
ask for it as the turn starts.

{/* The heading's id before the second pass; the FAQ links to it. */}
<Link id="coaching-isnt-firing--no-lessons-appear" style={{ display: "block", scrollMarginTop: "calc(var(--ifm-navbar-height) + 0.5rem)" }} />

## No lesson appears {/* #no-lessons */}

Most replies end without a lesson, on purpose. By default one can come about every 10 replies in a chat,
at most 2 a day and at least 4 hours apart. When a task ends, the hooks run the seven checks of
[How it works](./how-it-works.md#why-no-lesson-this-time), once the first two lines here are right, and
stop at the first one that fails:

<div className="row">
<div className="col col--2">

```mermaid
%%{init: {"flowchart": {"nodeSpacing": 10, "rankSpacing": 14, "padding": 6}}}%%
flowchart TD
    T(["Task ends"]) --> W("First · Wired") --> S("1 · Set up") --> F("2–4 · Free")
    F --> N("5 · Your turn") --> A("6–7 · Allowed") --> L(["Lesson"]):::primary
```

</div>
<div className="col col--10">

| Check | Where it stops: what you see → what to do |
|---|---|
| First · Hooks wired | doctor: `✗ no devcoach hooks` → run `devcoach install` |
| First · Database not from a newer devcoach | `error: SchemaTooNewError` → [update this install](#database-newer) |
| 1 · Profile set up | `onboarding cue` → answer the setup question |
| 2 · Not in plan mode | `plan mode` → leave plan mode |
| 3 · Lesson cues on | `lesson cues are off` → `devcoach set nudge on` |
| 4 · Cues not set to wait for a course | `course in progress` → finish or abandon the course, or `devcoach set nudge_in_course continue` |
| 5 · 10th counted reply (3rd after an unanswered cue) | `paced (4/10)` → keep working, or lower `nudge_every`. Many short chats never reach 10: `devcoach set nudge_scope global` counts them together |
| 6 · Under 2 lessons in 24 hours | `rate limited: Daily limit reached` → wait, or raise `max_per_day` |
| 7 · 4 hours since the last one | `rate limited: Too soon` → wait, or lower `min_gap_minutes` |
| All passed | `cue (10/10)` → a lesson, or nothing when the task had nothing to teach |

</div>
</div>

`devcoach doctor` shows the hooks and ends with the answer for your next reply. The other messages are in the
[hook log](#hook-trace). What each check is for: [How it works](./how-it-works.md). To change the pace:
[How often lessons come](./usage/coaching.md#staying-unobtrusive).

**In Codex CLI** the hooks run only after you [trust them](./install/codex.md#first-run). **Claude Desktop
and other MCP agents** have no hooks: you [ask for a lesson](./usage/coaching.md#your-first-lesson).

### Trace every hook run {/* #hook-trace */}

Start your agent with `DEVCOACH_HOOK_DEBUG=1` and watch `~/.devcoach/hook.log`: every hook run
appends one line with its decision.

```bash
DEVCOACH_HOOK_DEBUG=1 claude     # or gemini, codex
tail -f ~/.devcoach/hook.log     # in a second terminal
```

One session on the demo data, with a lesson in the tenth reply:

```text title="~/.devcoach/hook.log"
2026-12-16T01:04:21+01:00 prompt-hook 0bfef42a no prime
2026-12-16T01:04:21+01:00 stop-hook 0bfef42a paced (1/10)
…
2026-12-16T01:04:22+01:00 stop-hook 0bfef42a paced (9/10)
2026-12-16T01:04:22+01:00 prompt-hook 0bfef42a priming
2026-12-16T01:04:23+01:00 stop-hook 0bfef42a paced (0/10)
…
2026-12-16T01:04:24+01:00 prompt-hook 0bfef42a no prime
2026-12-16T01:04:25+01:00 stop-hook 0bfef42a rate limited: Too soon: last lesson 0m ago, minimum interval is 4h 0m (3h 59m remaining)
```

<details>
<summary>What does each decision mean?</summary>

| Decision | What it means |
|---|---|
| `lesson cues are off — lessons only on request` | You ran `devcoach set nudge off` (`nudge_every` is 0). Nothing is counted; ask for a lesson, or `devcoach set nudge on` |
| `course in progress — cues paused` | A [course](./usage/courses.md#what-happens-next) is active and you set `nudge_in_course` to `pause`. Cues wait, without counting, until it is completed or abandoned. With the default (`continue`) this line never appears |
| `paced (3/10)` | This reply counted: 3 of the `nudge_every` before the next cue |
| `paced (0/10)` | The reply that answered a cue, with a lesson or without one. It is not counted |
| `priming` · `no prime` | Checked when you send a message: will a lesson be due at the end of this turn? With `priming` your agent is told at once, so the lesson comes inside the reply |
| `cue (10/10)` | The stop hook asks for the lesson, because the turn ended without one |
| `hook-forced continuation` | The extra turn a cue starts. It is never counted |
| `rate limited: …` | The threshold is reached, but `max_per_day` or `min_gap_minutes` says not yet. Stops keep counting, so the lesson comes at the first allowed stop |

</details>

## A newer devcoach upgraded the database {/* #database-newer */}

<Message
  where="Every devcoach surface. The dots stand for the two versions and their schema numbers"
  text="The coaching database was upgraded by devcoach … (schema v…); this is devcoach … (schema v…). Reads work; writes need devcoach ≥ … — update this install, or use the newer channel."
/>

Every devcoach on your computer shares `~/.devcoach`: the Claude Code plugin, the `devcoach` command, the
beta plugin. When a newer one upgrades the database, an older one can only read it: it saves nothing, and
its hooks bring no lesson ([what still works](./reference/data.md#two-versions)).

Update the older one, so that both run the same version: `brew upgrade devcoach`,
`npm install -g devcoach`, or [the plugin](./install/upgrade.md#plugin). With the beta plugin, keep the
command on the same channel (`npm install -g devcoach@next`).

## devcoach cannot write its folder {/* #sqlite-permission-error */}

devcoach keeps your data in `~/.devcoach/`, so the folder must exist and be writable by you. When it
is not, you get one of these errors:

| The error | What it means |
|---|---|
| `Error: attempt to write a readonly database` | `~/.devcoach` belongs to another user, for example root, after a devcoach command run with `sudo`. Commands that write fail; reads work, and `devcoach doctor` still says `✓ database opens` |
| `Error: unable to open database file` | The folder exists without a database, and you cannot write in it. Every command fails, reads too, and doctor says `→ no database yet` |
| `Error: EACCES: permission denied, mkdir '…/.devcoach'` | devcoach cannot create the folder in your home. Every command fails, reads too, and doctor says `→ no database yet` |

```bash
# the owner should be you
ls -ld ~/.devcoach ~/.devcoach/coaching.db
# owned by root? make it yours
sudo chown -R "$USER" ~/.devcoach
# no folder yet? this creates it
devcoach stats
```

## devcoach is there twice {/* #hooks-twice */}

With two sets of hooks every turn counts twice; with two servers your agent sees every tool twice.
`devcoach doctor` names each case:

| `devcoach doctor` says | Fix |
|---|---|
| `devcoach is registered TWICE as an MCP server` | An older `devcoach install` is still there beside the plugin. `npx -y devcoach uninstall --claude-code` takes it out and leaves the plugin alone ([more](./install/upgrade.md#twice)) |
| `devcoach hooks are registered TWICE (plugin + settings.json)`, or `two devcoach skills in Claude Code` | The same command |
| `2 devcoach plugins enabled` | Two devcoach plugins are on, for example the release and the beta. Keep one, in `/plugin` |
| `2 devcoach Stop entries` | Run `devcoach install`: it keeps only the current entry |
| `devcoach hooks are registered TWICE (extension + settings.json)`, under Gemini CLI | `npx -y devcoach uninstall --gemini` takes the entries out and leaves the extension alone |

## An error on every turn after uninstalling {/* #uninstalling */}

Claude Code shows `Failed with non-blocking status code:` and your shell's message, such as
`/bin/sh: 1: …/bin/devcoach: not found` on Linux. The program was removed before
`devcoach uninstall` ran, so the hooks in `~/.claude/settings.json` still call it.

With Node.js 24 or newer, this takes them out. Your lessons stay in `~/.devcoach/`:

```bash
npx -y devcoach uninstall
```

No Node.js left? Put devcoach back (`brew install UltimaPhoenix/tap/devcoach`), run `devcoach uninstall`,
then remove it again.

:::tip[Next time, `devcoach uninstall` first]
Homebrew, npm and Scoop cannot undo what devcoach wrote into your agents. The Windows installer's own
uninstaller does, and so does `/plugin uninstall` for the plugin. The steps of each:
[Homebrew](./install/homebrew.md#remove), [npm](./install/npx.md#remove),
[Windows](./install/windows.md#uninstall), [plugin](./install/claude-code-plugin.md#remove),
[Claude Desktop](./install/claude-desktop.md#remove), [Gemini CLI](./install/gemini-cli.md#remove),
[Codex CLI](./install/codex.md#remove), [no MCP server](./install/no-server.md#remove).
:::

## "Failed to install plugin devcoach@ultimaphoenix: … invalid manifest" {/* #invalid-manifest */}

Your copy of the marketplace still points at a very old release, whose manifest Claude Code rejects
(`repository: expected string`). Refresh it, then install again:

```text title="Type in Claude Code"
/plugin marketplace update ultimaphoenix
/plugin install devcoach@ultimaphoenix
```

## Sharing or importing a lesson {/* #sharing */}

The rows up to `Only public http(s) URLs` come up when you import or share, the last four on the share
link's page.
How sharing works is in [Sharing lessons](./usage/sharing.md).

| You see | Cause | Fix |
|---|---|---|
| `This lesson code is damaged or incomplete` | A character of the code was changed: an email client wrapped it, a chat trimmed it, a model retyped it | Copy the whole text again; devcoach re-joins wrapped lines, but not edited characters |
| `too large to be a lesson` | The code is bigger than a real lesson (64,000 characters / 256 KB decoded) | Ask the sender for the `.devcoach.md` file instead |
| `shared by a newer devcoach` | The sender runs a newer share format | [Update devcoach](./install/upgrade.md) |
| `This course has no goal to share yet`, or **↗ Share** is turned off on a course | The course has no goal and no lesson to send, so an invitation would not say what it is for | Tell your coach *"write a goal for my course … and share it"* ([Sharing a course](./usage/sharing.md#sharing-a-course)) |
| `Only public http(s) URLs can be imported` | The URL points at localhost, a private network or a link-local address | Copy the lesson text instead of the URL |
| The link page says no dashboard answered | The dashboard is not running, or runs on another port | Start it (`devcoach ui`, `/devcoach:ui`) or set the port in the panel, then *retry the check*; the Import button works either way |
| Safari says it can't check my dashboard | Safari (WebKit) blocks the background request an https page would make to `http://127.0.0.1`, so the page skips the check. Nothing is wrong | If the dashboard is running, **Import** works as usual: it opens your dashboard as a normal link. Otherwise use **Copy code** or **Download .devcoach.md** |
| Chrome asked to allow local network access, or the page says the browser blocks it | Chrome 142+ asks once before a website may reach `127.0.0.1` | Allow it (icon left of the address bar → *Local network access*), then *retry*; **Import** works whatever the answer |
| The link page hides the Import button | The code is longer than a URL Node's dashboard accepts (~12,000 characters) | Use **Copy code** or **Download .devcoach.md** and import that |

## The lesson card is not in teal {/* #card-not-teal */}

devcoach paints the teal rail, the label and the frame of `boxed` itself, where it can draw. Everywhere
else the same lesson is a plain quote. Check, in this order:

| Check | What to know |
|---|---|
| The agent | In Claude Code the plugin paints the card. In Claude Desktop the lesson comes as devcoach's own card, under the tool call. Gemini CLI and Codex CLI show the plain quote. |
| The plugin (Claude Code) | With `devcoach install` in place of the [plugin](./install/claude-code-plugin.md), the card is the plain quote. |
| The format | `devcoach settings` must say `lesson_format` is `quote-color` or `boxed`. `quote` and `bands` are never painted. |
| `disableAllHooks` | With `"disableAllHooks": true` in Claude Code's settings the plugin cannot draw either. |
| Claude Code's version | Painting needs a recent Claude Code (2.1.287 or later). |
| The reply is still being written | While a reply streams the card is the plain quote. It takes its colour when the reply is complete. |

After `devcoach set lesson_format …`, the new look applies from the next lesson.

## Known limitations

| Where | What happens |
|---|---|
| **claude.ai web** | Not supported: it cannot reach devcoach on your computer. Use Claude Desktop or Claude Code ([more](./install/index.md#claude-ai-web)) |
| **A container rebuilt for each session** | In a CI runner or a rebuilt dev container, `~/.devcoach` starts empty, so lessons don't carry over. Set `DEVCOACH_DIR` to a folder that persists, in the environment your agent starts in ([Environment variables](./reference/configuration.md#environment-variables)) |
| **Windows** | Beta. Gemini CLI and Codex CLI hooks on Windows are untested ([Windows](./install/windows.md)) |
| **Multi-user machines** | devcoach writes to `~/.devcoach/`, so each user gets their own coaching database. Profiles are not shared, and there is nothing to set up |
