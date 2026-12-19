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
npm run battery -- coverage          # write the coverage table again
```

| When | What to run |
|---|---|
| At every change | `all` |
| The skill, a hook or the pacing changed | + `sessions base maps permissions` |
| Courses, card formats or language changed | + `sessions courses config` |
| Before a release | + `sessions all`, then `sessions base courses --model sonnet` |

What it needs: the repository's dependencies (`npm ci`), Claude Code on the PATH, and for the app
check Chrome and Playwright (found in npm's cache, or named by `PLAYWRIGHT_MODULE`).

In `~/devcoach-lab`:

- `COVERAGE.md`: what has been checked, on which system, with which agent and model, and what is
  wrong now.
- `history.jsonl`: one line for each check ever run, with build, versions, model, cost and result.
- `results/<when>/`: the report, the output of each script, and the conversations.

### The files

`run.mjs` is the command. `catalogue.mjs` lists the areas, agents, systems and models: add one there
and the table shows it as "never". `shared.mjs` has the paths and the counting, `history.mjs` the
history and the table; `sandbox.mjs` and `mcp-client.mjs` are helpers for the checks. Every other file
is one check, and runs by itself too.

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
