# The test battery and the lab

Two tools for trying devcoach on your own computer before it is published. Neither is part of the CI,
and neither publishes anything.

| | What it does | Does it change this computer? |
|---|---|---|
| `npm run battery` | Checks a build: the package, the hooks, edge cases, real sessions | No: everything runs in work folders |
| `npm run lab` | Installs a build in Claude Code or Claude Desktop, one way at a time, and puts everything back | Yes, after a backup and a yes at each step (macOS only) |

Builds, results, backups and the history live outside the repository, in `~/devcoach-lab`
(`DEVCOACH_LAB` names another folder). The code under test is this checkout (`DEVCOACH_REPO` names
another).

## The battery

```sh
npm run battery                      # what it can do
npm run battery -- build             # build every format from the code: always the first step
npm run battery -- all               # every check that spends no tokens
npm run battery -- hooks             # one check alone
npm run battery -- sessions base     # real Claude Code sessions (SPENDS TOKENS)
npm run battery -- cost              # what the lessons of the last sessions cost (no tokens)
npm run battery -- coverage          # write the coverage table again
```

| When | What to run |
|---|---|
| At every change | `all` |
| The skill, a hook or the pacing changed | + `sessions base paths uses maps permissions` |
| Courses, card formats or language changed | + `sessions courses config` |
| Before a release | + `sessions all`, then `sessions base courses --model sonnet` |

What it needs: the repository's dependencies (`npm ci`), Claude Code on the PATH, and for the app
check Chrome and Playwright (found in npm's cache, or named by `PLAYWRIGHT_MODULE`).

In `~/devcoach-lab`:

- `COVERAGE.md`: what has been checked, on which system, with which agent and model, and what is
  wrong now.
- `history.jsonl`: one line for each check ever run, with build, versions, model, cost and result.
- `results/<when>/`: the report, the output of each script, and the conversations.

### What a lesson costs

`npm run battery -- cost` reads the conversations of the last round of sessions (or the files and
folders you name) and counts what each lesson and each decline cost. It spends no tokens, and it
prints numbers and names of operations only: never a word of a conversation.

```sh
npm run battery -- cost                                   # the last round
npm run battery -- cost <results>/conversations --context 25000,400000
npm run battery -- cost ~/.claude/projects/<project>      # Claude Code's own transcripts
npm run battery -- cost --json <folder> > before.json     # one record for each lesson or decline
```

| It prints | What it is |
|---|---|
| extra model calls | The calls that exist only because of the lesson: the ones after the first that touches devcoach, and that one too when a stop hook made a finished turn go on. |
| read again | What those calls read from the cache: each reads the whole conversation (`context`), plus what the lesson added before it (`of its own`). |
| new | What those calls found new: the skill's text, devcoach's answers, what the model wrote the call before. A prime sits in a call that would exist anyway, so its text is counted from its characters. |
| written by the model | The output of those calls, and the lesson's share of a call that wrote other things too. |
| stays in the conversation | What the lesson leaves behind: every later call of the session reads it again (`--later-calls N` prices that). |
| what devcoach put there | Characters of the skill's text, the briefing, the answer to `log_lesson`, the card, the hook's text. |
| priced at a context of | The same lesson in a conversation of that size, for each model's prices. |

Why a context size: the extra calls cost the context once each, so the same lesson costs more in a
long session, and a battery session is a short one (about 25,000 tokens). Compare two flows at the
same size, a small one and a large one: a flow with fewer calls gains the most where the context
is large, a flow with a shorter text where it is small.

A turn counts as a **lesson** (`log_lesson` was called), a **decline** (`skip_lesson`), a **card**
(a lesson card in the reply and no devcoach call at all) or **asked, and nothing done** (a hook
asked and the turn shows nothing of it). Where a kind came both ways, it is shown apart for each:
the lessons a hook asked for (the prompt hook's prime, or the stop hook's cue) and the ones nobody
asked for but the user, in words. A lesson mixed with other work in the same calls is
counted apart and kept out of the means. A session kept by an older battery has no output for each
call: the turn's output is then shared among its calls by their characters, and the line says so.
The prices are a table in `cost.mjs`, with the day they were read.

### The files

`run.mjs` is the command. `catalogue.mjs` lists the areas, agents, systems and models: add one there
and the table shows it as "never". `shared.mjs` has the paths and the counting, `history.mjs` the
history and the table; `sandbox.mjs` and `mcp-client.mjs` are helpers for the checks; `cost.mjs`
counts what a lesson costs. Every other file is one check, and runs by itself too.

A check prints its count as a last line, `@result {json}`; a script that covers several cases prints
one `@check {json}` for each. That is all `run.mjs` reads.

## For an agent that runs the battery

The scripts judge what can be measured. You judge the rest, and record everything.

1. Read `COVERAGE.md` first: what is checked, what is broken, what nobody has checked yet.
2. Build if the code changed (`build`; `build --bump` raises the number of a test version).
3. Run what the table above says. Sessions spend the user's tokens: say so before starting them.
4. A session is made by a model, so repeat a lone ✗ with `--repeat 3` before calling it a defect. One
   failure in three is an unclear skill; three in three is a defect.
5. Read the lessons in `results/<when>/conversations/` and judge each: is it true, is it at the right
   level for the map, does it come from the work just done, does the reason of a `skip_lesson` hold?
   Where the output says "reworded", the card changed a sentence of the saved lesson: that is fine as
   long as it means the same. Where it says "a fence with no language", read the block: program
   output or a diagram may stay bare, code may not.
6. Record your judgement, naming the model that judged:

```sh
npm run battery -- record maps --agent claude-code --outcome ok --how llm --model <yours> \
  --note "at 1 four correct junior lessons, at 10 motivated refusals"
```

Rules: never invent a result, what you did not see stays "never". A known defect is recorded `failed`
for as long as it is there. A defect the scripts missed becomes a new check, not only a note. Never
change the real installs (the lab's menu) without a yes for that time.

### What a person has to look at

Claude Desktop, Gemini, Codex and Windows have no automatic check with the real agent yet. Guide the
user one step at a time, ask what they see (a screenshot is better), and record it:

```sh
npm run battery -- record card --agent claude-desktop --outcome ok --note "light and dark"
npm run battery -- record lesson --agent gemini-cli --outcome failed --note "what happened"
npm run battery -- record hooks --agent claude-code --system win32 --install install.ps1 --outcome ok
```

## The lab

```sh
npm run lab                  # the menu
npm run lab -- --status      # what is installed here: changes nothing
npm run lab -- --dry-run     # the menu, but commands are only shown
```

| | What it does |
|---|---|
| **1** | Backs up `~/.devcoach` and the three configuration files. The first backup is the starting point. |
| **2** | Removes every devcoach: command, plugin, servers. Your data stays. |
| **3** | Installs the test plugin with its server in Claude Code. |
| **4** | Installs the test plugin without a server: Claude uses devcoach from the shell. |
| **5** | Installs the test command and registers it in Claude Code and Claude Desktop. |
| **6** | Puts everything back as it was in the first backup. |
| **7** | Changes only Claude Desktop's devcoach entry, on a copy of your data. Close Claude Desktop first. |
| **8** | Puts Claude Desktop's entry back. |
| **9** | Runs `npm run battery -- all`. |

3, 4 and 5 make the backup and the cleaning by themselves. Each step shows its commands and asks.
Every command, its output and the state of the computer before and after go to `logs/lab.log`.

- With 3 to 6 the sessions use your real data: lessons given during a trial stay in your log, unless
  you also restore the data at 6. Data is never deleted: what is there is moved aside first.
- Restoring installs the latest published versions, which may be newer than the ones you had.
- The user's own desktop app is a page in a Claude account, so it is not part of the lab: see
  `assets/references/app.md`.

## Others in the repository

- `npm run test:e2e` (`scripts/e2e-claude.mjs`): the same idea for plugin releases, install methods by
  kinds of session.
- `npm run logo:sheet`: every drawing of the logo where it is seen, light and dark.
- `npm run check:addresses --prefix website`: no address of the released docs site is lost.
