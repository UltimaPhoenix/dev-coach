# Changelog

Notable changes to devcoach. Versions follow [Semantic Versioning](https://semver.org/).

---

## [Unreleased]

### Added
- **Invite someone to a course.** A course is written for one person, so sharing one hands over what
  it is about, never the course: its title, topic and goal, and the lesson it started from, when it
  has one (you can leave it out). The course page, its steps, your progress and your answers to the coach's
  questions stay with you. Share from the course's page in the dashboard (**↗ Share**: copy text or
  link), with `devcoach share --course <id>`, or by asking your agent (*"share my course on
  caching"*). The other person takes the invitation in the same way as a lesson: the lesson it starts
  from joins their log, no course is created, and their own coach offers to start the course, asks
  what they already know, and writes it for them. The share link's page shows the invitation. Two new
  tools for your agent: `share_course` and `import_course`.
- **A course says what it is for.** An invitation needs the course's goal or its lesson, so a course
  that starts from a concept now always gets a goal when it is created. For a course that has
  neither, **↗ Share** is turned off and the terminal says why: tell your coach *"write a goal for my
  course … and share it"*, confirm its sentence, and the course can be shared from everywhere.
- **An abandoned course can be resumed.** A course you set aside keeps its steps, and now comes
  back where you left it: say *resume my course*, press **Resume course** on its dashboard page,
  press **Resume** in your devcoach app, or run `devcoach course <id> --resume`. It opens on the
  first step you have not done; one whose steps are all done or skipped comes back completed. With
  no course in progress, *continue the course* offers the ones you set aside and resumes only the
  one you pick. On the dashboard an abandoned course can still be read, and its steps are ticked
  off again once it is resumed.

### Changed
- **Saving a lesson costs fewer tokens.** When your agent saved a lesson, devcoach answered with
  the whole lesson the agent had just written: about 600 tokens that the agent read at once and
  that every later reply of the session read again. `log_lesson` now answers with what was saved
  by name (`id`, `topic_id`, `timestamp`), the card's format and the reminder to show the card,
  which now also says to copy the saved lesson as it is. Nothing changes in what is saved or
  shown. Where devcoach draws the card itself (Claude Desktop), the answer still holds the whole
  lesson, which the card's page needs. If you built something on `log_lesson`'s answer: every other
  field of the lesson is gone from it, and `get_lessons` with the lesson's `lesson_id` returns them.
- **The coaching instructions your agent loads are almost a third shorter.** The first lesson of a
  session loads devcoach's instructions into the conversation, and every later reply of that
  session reads them again. They held everything devcoach can do. What a lesson does not need
  now waits in files the agent opens only when you ask for it: questions about your lessons and
  your level, reviewing your profile, courses, sharing, your own app, and what may follow your
  feedback on a lesson (a star, a new topic to track). The rules of a lesson are the same ones,
  each written once, in the order a lesson happens. Nothing changes in what you can ask.
  With the change above, the first lesson of a session takes about 2,500 fewer tokens on average
  (8,500 instead of 11,000, −23%) and about 3,000 fewer at most (−25%), and every later reply of
  that session reads that much less again. Measured on 172 lessons in test sessions of Claude Code
  on Haiku 5.5; 98 more on Sonnet 5.6 saved as much (−24% on average).
  After an update, `devcoach install` offers to update the copy of the instructions it wrote;
  the plugin brings its own.

### Fixed
- **The coaching notebook is kept up to date.** The coach's notes on how you learn were due for an
  update at every tenth lesson, but only one of the ways a lesson starts said so. A tenth lesson
  that came another way skipped the update, nothing asked for it again, and the notes could stand
  still for weeks. The coach now updates them with a lesson, however that lesson was asked for:
  after ten lessons, or after two weeks when there were fewer, and never twice in the same week. An
  update that does not go through is tried again another day. Say *update my devcoach notebook* to
  have it done now. The file is outside your project, so your agent may ask you before it writes
  there.
- **A topic you gave no answer on keeps its confidence.** With its notes the coach also reviews your
  profile, and the instructions left it open whether lessons without an answer counted as understood.
  They do not.

## [3.0.1] — 2026-12-21

### Security
- **A lesson's text can no longer act on the dashboard.** The markup of a lesson, one somebody
  shared with you included, could make the dashboard act or load another site's page into itself
  when the lesson, or the preview of its import, was opened. Lessons, previews and the notebook now
  keep only inert markup, inside their own box; the share page on the docs site does the same.
  Pictures in a lesson still load from where they are. Update before opening lessons from people
  you do not know.

### Fixed
- **The Claude Desktop extension installs again.** The release's `.mcpb` was self-signed, and the
  signature tool appends its block after the zip without declaring it, so Claude Desktop refused
  the file before showing it: *"Invalid comment length. Expected: 2264. Found: 0"*. The `.mcpb` is
  no longer signed (Claude Desktop never showed the signature as valid anyway), and every build
  now opens the file with the same strict zip reader before it is published.
- **The devcoach app uses the devcoach you already have.** When Claude Desktop had no devcoach,
  the coach and the app's own page sent you to download the `.mcpb`, whatever you had installed.
  Now the step follows your install. With the Claude Code plugin, say yes (or run `/devcoach:app
  connect`) and Claude Desktop starts the plugin's own copy: nothing is downloaded, and it follows
  the plugin's updates. With the `devcoach` command, it is `devcoach install --claude-desktop`.
  `devcoach doctor` says the same, and says when that plugin is no longer installed.

### Documentation
- **The home page says what you build up.** Two cards after the screens: a profile that follows
  your answers, and one profile for all the agents on your computer, which you can back up and
  restore.

## [3.0.0] — 2026-12-20

### Added
- **In Claude Desktop the lesson comes as devcoach's own card.** The chat shows the card under
  the lesson's tool call, in your lesson format: a teal rail (`quote-color`), a closed teal
  frame (`boxed`), a plain rail (`quote`) or the dash bands (`bands`), following the app's light
  or dark theme. It is an MCP App: `log_lesson` names a page (`ui://devcoach/lesson-card.html`)
  that the client frames; the page is one self-contained file and loads nothing from the
  network. Where the card is displayed the agent no longer writes it, so the lesson is not
  shown twice. Clients that do not draw MCP Apps are unchanged.
- **Code is coloured in the Claude Desktop card, and a Dockerfile is coloured everywhere.**
  The card carries the highlighter the dashboard and the courses use, with its licence text and
  devcoach's own code colours, light and dark. A block that names its language takes its
  colours when the lesson is complete; a block with no language stays plain, because a guess
  would colour program output. A code block has a background of its own, so the colours read
  the same on any chat theme. The page is still one file that loads nothing from the network,
  now about 223 KB. The highlighter also learns `dockerfile` and `powershell`, from the
  library's own files of the same version: in the dashboard, in the card, in your own app and
  in the courses written from now on. A course already written keeps the highlighter it
  carries.
- **Your own devcoach app.** Experimental. Say *make me a devcoach app* (`/devcoach:app` with the
  plugin) and the coach publishes a page to your Claude account that you install from the Claude
  desktop app: your lessons, your knowledge and your courses in a window of their own. It needs
  devcoach installed in Claude Desktop, as its MCP server: the plugin in Claude Code alone is not
  enough. You read a
  lesson, star it, answer it and change the coach's settings there, and Claude is inside: a panel to
  ask about what you learned, and a form that has a new course planned, written and stored. The app
  is built from a page devcoach ships, tested against its own tools, and it is yours: ask your agent
  to change it. Before building, the coach says what is uploaded (the page's code, never your
  lessons) and waits for a yes. The app reads devcoach through the Claude desktop app, keeps nothing
  itself, asks for no access to your files, and cannot deliver a lesson or delete anything. Courses
  still open in the dashboard. Its icon is the new logo, drawn for the Mac and for Windows, and it
  follows the system's light or dark theme. The coach looks at Claude Desktop before it builds: when
  devcoach is missing there, registered twice or too old for the app, it says so and how to fix it,
  instead of leaving you with an app that opens to *devcoach is not connected*. Ask for something the
  ready app is not and the coach asks one question: start from the ready app and change it, or a
  page of your own design, within the same rules.
- **Seven new tools for your agent.** Ask in words for what only the command line could do: *back up
  devcoach to ~/devcoach-backup.zip*. `export_backup` never overwrites a file. `restore_backup`
  replaces your settings, your topics' confidence and your notebook with the backup's, adds its
  lessons and courses, and deletes nothing. `get_diagnostics` is the doctor's report, and
  `get_stats` and `get_settings` are two reads that were resources only. `get_skill` returns a
  file of the devcoach skill (the instructions, a reference, the app's page) to a client with no
  skill folder. `save_course_document` stores the document of a course just created, once, for a
  caller with no file tools. `get_lessons` also finds one lesson by its id. The MCP reference
  lists which tools an app may call and which it never does.
- **A course being written says so.** A course exists before its page does, and writing the page
  takes a few minutes. The dashboard now shows *being written* and looks again by itself until it
  is there, or *not finished* when it was left half way; `get_courses` answers the same to your
  agent (`document`: ready, writing or missing). In the app a line follows the course on every
  tab: the step being written, the time, and *Stop*.
- **The Claude Code plugin is the whole install.** One `/plugin install` brings the server, the
  skill, the hooks that pace lessons, the dashboard and the diagnosis. There is no `devcoach`
  command to put on your PATH and no `devcoach install` to run: the plugin holds devcoach itself
  and starts it directly.
- **`/devcoach:doctor`.** It shows why a lesson does or does not arrive: the server, Node, how
  the plugin is wired, the database, the pacing. It works when the server is what failed.
- **devcoach says when its server did not start.** With the plugin, Claude Code shows one line as
  the session starts: *"🎓 devcoach is not running."*, the reason, and `/devcoach:doctor`.
- **`devcoach doctor` knows the plugin.** It says how each enabled plugin is wired and names
  what an earlier `devcoach install` left beside it: hooks in `settings.json`, a second server
  in `~/.claude.json`, a second copy of the skill. Each comes with how to remove it.
- **A setup with no MCP server: your agent runs devcoach in its shell.**
  `devcoach install --transport cli` connects Claude Code, Gemini CLI (`--gemini`) or Codex CLI
  (`--codex`) with hooks and the devcoach skill only. The hooks pace the lessons as before, and
  the agent runs each coaching operation as a command, `devcoach api <operation>`, which prints
  one JSON object. Nothing has to start or stay connected, and Codex CLI needs no
  `[mcp_servers.devcoach]` block. In Claude Code the same setup is also a plugin of its own,
  `devcoach-cli`, in the same marketplace: it brings its own command, and you enable one devcoach
  plugin at a time. `install` needs the `devcoach` command on your `PATH`; Claude Desktop's
  chat and agents that only speak MCP keep the setup with the server. An agent has one setup at a
  time: `install` removes what the other one left, keeps the setup an agent already has when you
  run it again, and `--transport mcp` goes back. In Claude Code, `install` offers the one
  permission rule that lets the agent run `devcoach api` without asking,
  `Bash(devcoach api *)`; it adds it only when you type `y` (Enter leaves it out) or pass
  `--allow-api`, and `uninstall` removes it. The plugin with no server offers the same rule in
  `/devcoach-cli:setup` (`devcoach-cli allow-api`, `--remove` to take it back). `devcoach doctor`
  says which setup each agent has, checks that the agent's shell finds a `devcoach` with the `api`
  command, and names the case where both setups are wired at once.
- **`devcoach api`: every coaching operation as a command.** `devcoach api` lists the operations,
  `devcoach api --json` prints the schema of what each one takes, and
  `devcoach api <operation> '<json>'` runs one (`-` reads the JSON from stdin). The answer is one
  JSON object on stdout, `{"ok":true,"result":…}` or `{"ok":false,"error":"…"}`, and the exit
  status says the same to a script: 0 done, 1 failed, 2 a wrong call, 3 a database that a newer
  devcoach upgraded.

### Changed
- **`devcoach doctor` lists the copies of devcoach on your computer.** devcoach can be installed
  several ways at once: the command from Homebrew, a plugin in Claude Code, an entry or the
  extension in Claude Desktop. Each is its own copy, and all of them use the same data. doctor
  described only the copy that ran it. With more than one, it now lists them: version, what starts
  it, where it is. When they are not one version it says so, and which one `devcoach` in a
  terminal is. Copies of one version are listed and nothing more: that is a normal setup.
- **`devcoach install` ends with the same list.** It writes the `devcoach` of your terminal into
  the agents it sets up, and beside the Claude Code plugin it sets up Claude Desktop only. When
  that command and the plugin are not one version, the two agents run different versions of
  devcoach on the same data, and install did not say so. With more than one copy it now ends with
  the list as the install leaves it, and with the same note when they are not one version.
- **`devcoach doctor` and `devcoach install` see a plugin enabled for one project only.** Claude
  Code can enable a plugin for one project. doctor and install read your own settings and did not
  see it: doctor said nothing was set up and advised `devcoach install`, and that install wired
  your Claude Code beside the plugin, so that project counted every reply twice. doctor now says
  where the plugin is on, and names the project when it runs there beside your hooks or another
  devcoach plugin. install still sets up your Claude Code, and says which project now has both
  and what to do about it. The list of copies shows such a plugin with its project.
- **`devcoach doctor` says when Code sessions in the Claude desktop app get devcoach twice.** The
  app hands the servers of its own settings to the Code sessions opened in it, beside Claude
  Code's. With devcoach registered in Claude Desktop and the plugin in Claude Code, those
  sessions list every devcoach tool twice. Replies are still counted once, and the chat needs
  the entry: doctor says it as a fact under *Claude Desktop*, and how to remove the entry if you
  only open Code sessions there.
- **`devcoach doctor` writes your home folder short, on every line.** Some lines of its report
  held a full path, and with it your user name: the settings file with no hooks, the database,
  Claude Desktop's log, a command or an error it quotes. Every line now has `~` in its place
  (`%USERPROFILE%` on Windows), so a report you paste into an issue, or one your agent makes and
  hands to its model, does not carry the name.
- **devcoach has its own logo: a graduation cap on a terminal.** The dashboard, the
  app, the Claude Desktop extension, the lesson card there and the docs site used the 🎓 emoji,
  which every system draws its own way. The terminal and the cards written as text keep it.
- **The plugin no longer downloads devcoach when it first starts.** It used to install devcoach
  from npm into its data folder on first use, which needed npm and the network, could take a
  minute, and was behind most "failed to connect" reports. The plugin now ships devcoach in one
  file and starts in about a tenth of a second. It still needs Node 24 or newer on the PATH
  Claude Code was started with.
- **The plugin's hooks no longer start a process on every turn.** They are two calls on
  devcoach's own server, which is already running. If the server is down, Claude Code shows a
  hook error on each turn until it is fixed; if it is slow to answer, your prompt waits for it for
  5 seconds at most, and the end of a turn for 10.
- **The Gemini CLI extension holds devcoach too.** It starts devcoach directly and its hooks run
  the same file, with nothing installed at run time.
- **Both plugin marketplaces install the release's zip, checked against its SHA-256.** The
  stable one used to install the `plugin/` folder at the release's git tag. The commands you
  type are the same.
- **A lesson cue in Claude Code no longer comes with "Stop hook error occurred".** When devcoach
  asks for a lesson as a turn ends, it used to block the stop, and Claude Code labels every
  blocked stop as a hook failure (*"Stop hook error occurred"*, in later versions *"stop hook
  problem"*). The cue now reaches your agent as context for the turn: the turn goes on in the
  same way, with only the line *"🎓 devcoach: checking whether a lesson is due…"* beside it. This
  needs Claude Code 2.1.163 or newer: an older Claude Code ignores the new form, so there the
  cue at the end of a turn is lost and a lesson arrives only when devcoach can ask for it as the
  turn starts. Codex CLI and Gemini CLI are unchanged.
- **Code in a lesson names its language, so it gets its colours.** A code block is coloured only
  where it says what it is written in, and nothing told the coach to say it: a YAML block could
  come out plain. The coach now names the language on every code block of a lesson (a Compose
  file is `yaml`) and leaves bare only what is not code, such as a program's output. In a course
  it names a language the highlighter knows; the course rules list them and say that any other
  stays plain. Lessons already saved are not changed.
- Dependencies: MCP TypeScript SDK 2.5.0 (server and the test client), hono 5.0.3,
  @hono/node-server 2.1.12, fflate 0.8.4; tooling: Biome 2.6.11, tsx 4.23.16, and two new ones
  for the builds, esbuild 0.28.2 and the MCP Apps SDK 2.1.0; docs site: marked 18.4.1.

### Removed
- **The plugin's and the extension's launcher**, and everything it brought: the download on
  first use, the `runtime` folder in the plugin's data folder and in `~/.devcoach/gemini-ext/`,
  the notice shown once a day when the download failed, the `Runtime:` line of `devcoach
  doctor`, and the `DEVCOACH_RUNTIME_DIR` and `DEVCOACH_RUNTIME_SPEC` variables. You can delete
  those two folders after updating.
- **Installing the plugin straight from this repository.** `/plugin marketplace add
  UltimaPhoenix/dev-coach` no longer gives a plugin that runs: the repository does not hold the
  built file. Use `UltimaPhoenix/claude-plugins-marketplace`, as the install page says, or the
  offline zip of a release.

### Fixed
- **The unreleased version, run through npx, sets up the unreleased version.**
  `npx devcoach@next install` wrote `npx -y devcoach` into your agents and their hooks: they ran
  the newest release, beside the skill the unreleased version had copied. It now writes
  `npx -y devcoach@next`, for the server and for the hooks. `devcoach doctor` names the package
  such an entry asks npm for, and its list of copies no longer takes the copy npx fetched for
  the `devcoach` of your terminal.
- **`devcoach doctor` dates Claude Desktop's last error.** It quoted the last error in Claude
  Desktop's log with no date: one from two weeks before read as today's failure, even after many
  good starts. It now gives the day and time on your clock, and says so when devcoach has started
  since.
- **The dashboard serves its static files from their folder only.** The check let through a folder
  beside it whose name started the same way. devcoach ships no such folder, so nothing could be
  read; the check is now exact.
- **A declined lesson is not asked for twice in the same reply.** When devcoach asked for a lesson
  at the start of a reply and your agent decided there was nothing to teach, the end of that reply
  still counted as a new one. With `nudge_every` at 1 that was enough to ask again at once. The
  answer now holds for the whole reply, and with a longer pace the next cue comes after the full
  `nudge_every` replies instead of one less.
- **`devcoach set` refuses a number out of its range.** `set max_per_day abc` was stored and took
  the daily limit away; `0`, `21` or a negative gap were stored too. `max_per_day`,
  `min_gap_minutes` and `nudge_every` now take a whole number within the range the docs give,
  from the command line, your agent and the dashboard alike, and `2.5` is no longer read as 2. The
  dashboard says which number it did not change. A value that is not a number already in your
  database reads as the default.
- **`devcoach install` beside a plugin adds no second server.** It skipped the hooks and the skill
  and still registered the server, which the doctor then reported as registered twice. It now
  leaves the server to the Claude Code plugin, or to the Gemini extension, and offers to remove
  the one an earlier install left.
- **devcoach names the command that works where you are.** The dashboard sent plugin users to the
  setup instead of `/devcoach:doctor`, and people on Scoop or the Windows installer to `npx`. The
  doctor no longer marks Claude Code in red when devcoach is set up in another agent only. An
  install from the MCP Registry starts the server instead of printing the help.
- **The dashboard opens from the Claude Desktop extension.** *Open the devcoach dashboard* said it was
  starting and nothing came: the extension runs on the Node.js inside Claude Desktop, which does not
  start other programs the way devcoach asked. devcoach now serves the dashboard itself there, for as
  long as Claude Desktop keeps it running.
- **`devcoach setup`, run again, keeps your pace and your card when you press Enter.** It offered
  2 lessons a day, 240 minutes and the teal card each time, so Enter put your own values back to
  those.
- **The dashboard keeps a gap that is not on its list.** With `min_gap_minutes` set to 45 from the
  command line, the Settings page showed *No cooldown*, and saving any other setting stored that.
- **Stopping the dashboard leaves other programs alone.** `devcoach ui --stop` and `stop_ui` sent a
  shutdown request to whatever listened on the port and could say *stopped* when nothing was. They
  now ask only a devcoach dashboard, and say *stopped* once the port is free.
- **The devcoach skill's description fits the 1,024 characters a skill is allowed.** It was 1,323
  long. An agent that holds a skill to the limit lost its end: cut at 1,024, the description
  stopped in the middle of the last case (being taught something step by step, courses) and
  never reached the rule that keeps the skill out of ordinary work on code that merely contains
  words like profile, lessons or notebook. It now says the same six cases and that rule in 1,009.

### Documentation
- **Install starts from the agent you use.** The Install page asks where you work with your agent and
  gives one way for each, then how to get the `devcoach` command on your system. npx is no longer
  listed as a way to install: it runs one command once, and it stays the entry for Cursor and the
  other MCP agents. What to use in place of claude.ai in the browser is now on that page too, and
  the old page's address leads there.
- **Two new pages.** *devcoach with no MCP server*, for an agent that runs commands where a server is
  not allowed or not wanted, and *Upgrade from devcoach 2 to 3*: what changed, your case, and how to go back.
- **The MCP reference's lists keep their address.** The links to the tools and to the resources no
  longer change when one is added, and the old ones still work.
- **Your own app, when Claude Code has no MCP server.** The page for that setup and the app's guide
  say how: Claude Desktop gets its own devcoach, with one command or the extension, and Claude Code
  stays as it is.
- **`llms-full.txt` holds every page whole.** The questions of the FAQ and the Claude Desktop page were
  missing from the file AI tools read. A test now fails when a page comes out empty.
- **The theme no longer flickers with several tabs open.** With three or more tabs of the docs site,
  changing the theme could leave the pages switching between light and dark without end. A tab now
  follows the theme picked in another one, and does not store it again.
- **Code on the docs site is coloured everywhere, in light and in dark.** In dark, a YAML or JSON
  block showed only its quoted strings in colour: keys, numbers and booleans were plain text. Both
  code themes now have a colour for every kind of token, at the contrast the rest of the site keeps.
  The one TOML block was plain in both themes, because the site had not loaded that language: a test
  now reads the language of every code block in the docs and fails for one that would not be
  coloured. A lesson opened from a share link has its code coloured too, with the same colours, where
  the block names its language. The page still shows someone else's lesson only after cleaning it,
  and the colours are added afterwards, from the code's text.
- **The privacy page says what `devcoach doctor` and `devcoach install` read.** It described the
  setup scan, the hooks and the lessons, and said nothing of the two commands that look at your
  agents' settings. One paragraph now says it: they read those settings and logs for what is
  devcoach's own, keep nothing, and a diagnosis your agent makes goes to your agent and its model.

## [2.13.0] — 2026-12-12

### Changed
- **A course opens where it is read.** Once the coach had written a course it went straight on in
  the chat: a few lines on step 1 and that step's check question, about a page you had not opened
  yet. The dashboard was not running, and nothing took you to the course. Now the coach stops
  when the document is written and asks one thing: **open it now?** On a yes it starts the
  dashboard, opens the course in your browser on its first step and gives you the link; you tick
  each step off there. On a no it opens nothing and says the course is saved. After either
  answer it tells you how to open the course from then on: what to say (*open my course*), what
  to type (`/devcoach:course continue` with the plugin; in a terminal, the command that starts
  the dashboard for your installation, `devcoach ui --open` or `npx -y devcoach ui --open`) and
  the file, given as a link. Say what you want when you ask for the course and it does that
  without asking. The coach still teaches a course in the chat, one step per message, when you
  ask for that. It tells you so when it hands the course over, and that it does not recommend
  it: the examples you can run are only in the page. It stays your tutor wherever you read: say
  which step you are stuck on and it explains it another way. *Continue the course* now opens
  the course on its next step. The offer to publish a copy as a Claude artifact comes after the
  question, with the same notice that it is an upload. A course you finish in the dashboard
  gets its closing offer (mark the lesson as understood) the next time you bring the course up.
- **`open_ui` can lead to a course, and open the browser.** The tool takes `course_id`, and answers
  with that course's page; with `open: true` it also opens the page in your default browser, once
  a devcoach dashboard answers on the port. It returns `url`, `dashboard` and `opened` as data.
  Without the new arguments it does what it did. `create_course` returns `how_to_open`: the ways
  into the course, as data.

### Documentation
- **The FAQ said lesson cues pause during a course.** They have kept coming since 2.9.0, unless
  you set `nudge_in_course` to `pause`.

## [2.12.2] — 2026-12-09

### Documentation
- **The install pages show today's `devcoach doctor`.** The output on the Homebrew, npx, Codex
  CLI, Gemini CLI, plugin and Claude Desktop pages was captured with 2.7.1 and had no *Skills*
  section. The script that takes the rest of the CLI output now takes these too, each in a test
  home laid out the way that install method lays devcoach out, so they follow every release.

## [2.12.1] — 2026-12-08

### Fixed
- **Ctrl+C at a question stops the command, without a stack trace.** `setup`, `install` and
  `uninstall --data` printed Node's `AbortError` and its stack when you left one of their
  questions with Ctrl+C or Ctrl+D, and an input that ended early (`devcoach setup < /dev/null`)
  ended in a Node warning with a piece of devcoach's code. The command now stops there and says
  what it left behind: `setup` saves nothing, `install` keeps the steps already done and can be
  run again, `uninstall --data` deletes nothing. The exit status is 130, as for any command
  stopped with Ctrl+C.
- **A pipe closed early is not an error.** `devcoach lessons | head`, or a pager closed before
  the end, could finish with `Error: write EPIPE` and a stack. It now ends quietly.

## [2.12.0] — 2026-12-08

### Added
- **Choose the language of lessons and courses: `language`.** `auto`, the default, keeps
  lessons and courses in the language you write to your agent in. A language tag (`it`, `en`,
  `pt-BR`, …) puts every lesson in that language whatever the conversation is in: the title, the
  text and the tip, in the chat and in your log; code and the card's labels stay as they are. A
  new course follows it too: its questions, its title and goal, its document and its teaching in
  the chat; a course keeps the language it was written in. Set it with
  `devcoach set language <tag|auto>`, from the list of languages under *Language of
  lessons and courses* on the dashboard's Settings page, or ask your agent. A tag that is not a language is refused, and
  `devcoach settings` shows the language's name.
- **`devcoach doctor` checks every copy of the devcoach skill.** A new *Skills* section compares
  each copy that `devcoach install` writes (`~/.claude/skills/devcoach`, and
  `~/.agents/skills/devcoach` for Gemini CLI and Codex CLI) with this version, file by file: up
  to date, or which files changed, are missing or are no longer shipped, with the command that
  updates it. The version that wrote a copy is shown for information; it no longer decides
  whether the copy is current. A missing copy is reported only for an agent whose hooks are
  wired, the shared `~/.agents` copy only once, and a copy that is a symbolic link is shown and
  left alone. The skills of the Claude Code plugin and of the Gemini extension are listed with
  their version: they update with the plugin and the extension. `devcoach stats` and the welcome
  screen use the same comparison.
- **`devcoach install` says what differs before it updates the skill.** For a copy that differs
  from this version it lists what changed (counts and up to five file names) and asks *Update
  it? [Y/n]*; Enter updates. Without a terminal, or with `--force`, it updates without asking
  and still lists the changes. A copy that is already current is left as it is, and a folder that
  is a symbolic link is never written into.
- **Your agent knows your local time.** A model has no clock: `get_briefing` and
  `get_onboarding` now carry `time`, your local time in ISO 8601 with its offset from UTC and
  your timezone's name, so the date the agent writes in the coaching notebook and the day it
  calls "today" are yours. The times it reads are yours too: a lesson's `timestamp` and a
  course's dates come back on your clock with their offset (`2026-12-06T00:30:00+01:00`), so the
  agent no longer tells you a lesson of the 6th was on the 5th.

### Changed
- **The Settings page is grouped, and the lesson preview has its own column.** The dashboard's
  settings are now in four titled groups: *Pacing*, *Lesson card*, *Dashboard* and *Sharing*. On
  a wide screen *Lesson card* (the format, the language and the sample lesson) and *Sharing* sit
  beside the other two, and a line under the sample names the language lessons are written in.
  One *Save settings* under the groups applies them all, as before. *Backup & Restore* is a
  single row of four actions under the form, and the coaching notebook stays last.
- Dependencies: tooling: Biome 2.6.10; docs site: DOMPurify 3.5.1, marked 18.4.0.

### Fixed
- **The saved lesson is the one you read.** The card in the chat and the lesson devcoach saves
  could differ: a 💡 tip only in the card, or the saved text in another language. The agent's
  instructions named the tip apart from the lesson's body; they now say that the body is the
  lesson as the card shows it, its tip included when it has one, and that the card shows that
  body word for word, in the same language.
- **Updating the skill removes the files a new version no longer ships.** `devcoach install` used
  to write the new files over the old folder, so a reference or a format that a release renamed
  or removed stayed behind for good. An update now leaves exactly this version's files, and
  builds the new folder next to the old one before it swaps them, so an interrupted install
  never leaves half an old skill and half a new one.
- **No second devcoach skill next to the Claude Code plugin.** With the plugin enabled,
  `devcoach install` wrote `~/.claude/skills/devcoach` all the same, and Claude Code loaded two
  devcoach skills (`devcoach` and the plugin's `devcoach:devcoach`), possibly of two versions,
  while `devcoach doctor` called the copy installed. Install now skips the skill next to the
  plugin and, on a terminal, offers to remove a copy already there; `devcoach doctor` and
  `devcoach stats` flag the second skill and how to remove it.
- **"Today" starts at your midnight.** `--period today`, the dashboard's *Today* and
  `get_lessons` cut the day at midnight UTC: in Italy a lesson at 00:30 was not today's, in New
  York yesterday evening's lessons were. Date ranges (`--date-from` / `--date-to`, the
  dashboard's custom range, `get_lessons`' `date_from` / `date_to`) are your local days too, a
  time without an offset is your local time, and a date that does not exist (`2026-02-30`) is
  refused instead of matched as text.
- **Dates and times are shown in your timezone.** The CLI's `lessons`, `lesson` and `courses`,
  the dashboard's dates and the exact time when you point at one, and the import preview showed
  UTC without saying so. They are local now, and a time carries its offset
  (`2026-12-06 00:30 +01:00`). devcoach follows your system's timezone; `TZ` overrides it.
- **The last 7 days, 30 days and year are whole days on your calendar.** `week`, `month` and
  `year` cut at the current time of day, 7, 30 or 365 times 24 hours back, so of two lessons
  dated the same day one could be in and one out. They now start at your midnight and count
  today: the last 7 days are today and the six days before it.
- **"Yesterday" on the dashboard means yesterday.** The relative dates counted 24-hour blocks, so
  a lesson at 23:00 read at 08:00 the next morning said *today*. They now count calendar days in
  your browser's timezone; minutes stay minutes. A lesson from late last month no longer reads
  *1 month ago* after two weeks: weeks are counted up to four.
- **"Today" in the stats is today.** *Lessons today* and *this week* counted the last 24 and
  168 hours. They now count your calendar days, like the periods above, in the CLI, on the
  dashboard and in `devcoach://stats` (`lessons_today`, `lessons_this_week`). The count the daily
  limit uses is still the last 24 hours, and it is shown as that: *Daily limit (last 24h)*,
  `lessons_last_24h`.
- `devcoach doctor` shows the time of a pending cue, and the hook debug log its lines, in your
  local time.
- The share page on the docs site shows the day a lesson was shared on the reader's calendar.

### Documentation
- The roadmap has a stop for the language of lessons and courses, and the screenshots show the
  grouped Settings page and the new line of counts on the Profile page.

## [2.11.1] — 2026-12-06

### Fixed
- **devcoach registered twice in Claude Desktop is named, and no longer created.** With both the
  extension (the `.mcpb`) and the entry that `devcoach install` writes, Claude Desktop starts
  neither and logs *Node.js server requires a resolvable entry point*. `devcoach doctor` now says
  that devcoach is there twice and how to keep one (`devcoach uninstall --claude-desktop`, or
  remove the extension), and it recognises the extension instead of suggesting `devcoach
  install`. `devcoach install` skips Claude Desktop while the extension is installed.

### Documentation
- **The docs have a What's new page.** The latest minor and major releases, each with its date
  and the title of every change, read from this changelog at build time. It leaves out patch
  releases and the Documentation and Security groups, and sends the reader here for those.
- **The roadmap caught up.** A stop for the lesson card formats, cues you can turn off in
  *Unobtrusive by default*, and a third idea under *Exploring*: a setup that is CLI only or MCP
  only.
- The Codex and Gemini install pages no longer say that lesson cues stop during a course.

## [2.11.0] — 2026-12-05

### Added
- **The lesson card comes in devcoach's teal in Claude Code.** With the devcoach plugin, the
  card's rail and its `🎓 devcoach` label are drawn in the brand teal and the lesson reads
  upright instead of in italics; code keeps its colours. While the reply is still being written
  the card shows as a plain quote, and takes its colour when the reply is complete. Everywhere
  else (Gemini CLI, Codex CLI, the Claude Desktop chat, devcoach installed without the plugin,
  a session with `disableAllHooks`) the card stays the quote. Needs a Claude Code with mods
  (2.1.287 or later; checked on 2.1.337).
- **Choose the lesson card's format: `lesson_format`.** `quote-color` (the default: the quote
  in devcoach's teal), `boxed` (the same lesson in a closed teal frame), `quote` (the plain
  quote, never painted) or `bands` (the two dash bands of earlier versions). Set it with
  `devcoach set lesson_format <name>`, on the dashboard's Settings page, in `devcoach setup`, or
  ask your agent. A new format applies from the next lesson.
- **See a format before you choose it.** `devcoach set lesson_format` with no value opens a
  picker in the terminal: ↑/↓ move through the four formats and a sample lesson below is
  redrawn in the highlighted one, Enter saves, Esc cancels. Setting a format directly prints
  the same preview. On the dashboard, the preview under *Lesson card in the chat* changes as
  you pick.
- **The formats are files of the skill.** `formats/<name>.md` in the skill folder holds how each
  card is written; `SKILL.md` points at them and the briefing hands the active one to the
  agent (`lesson_format`: its name and its instructions), so a format changes in one file.
  `devcoach install` and the plugin carry the folder.

### Changed
- **The lesson card is one quote.** A rail runs down the whole lesson — the `🎓 devcoach` label
  with the topic and the level, the title, the text, the tip — so it stands apart from the
  agent's reply in Claude Code (where the lesson reads in italics) and in Claude Desktop. Code
  blocks, colours, lists and links work inside it. The feedback line stays under the card. The
  `###` dash bands are gone. What is saved is the lesson alone: if a model hands the whole card to
  `log_lesson`, the quote markers, the header, the title and the feedback line are removed before
  it is stored, so the dashboard and shared lessons never show them.

## [2.10.0] — 2026-12-05

### Added
- **Lesson cues can be turned off.** Set `nudge_every` to 0: `devcoach set nudge off` is the short
  form, *Interactions between lessons* on the dashboard's Settings page takes a 0, and your agent
  can do it too. No reply is counted and no lesson comes on its own. Asking for one (*teach me
  something*) still works, and `devcoach set nudge on` goes back to the default pace.
  `devcoach doctor` and the hook trace say when cues are off, and the dashboard's empty Lessons
  page no longer promises lessons that will not come.

### Changed
- **`nudge_every` 0 now means off.** It used to mean a cue on every reply, exactly like 1, while
  `devcoach settings` labelled it `0 (off)`. If you had 0 it becomes 1, once, so nothing changes
  for you. For a cue on every reply, use 1.
- **Database schema v8** (the new meaning of 0). A devcoach older than this release that shares
  the same `~/.devcoach` (another channel, a Homebrew CLI not yet upgraded) opens it read-only
  until it is updated, and says so.
- Dependencies, lockfiles only: `cross-spawn` 7.1.2 (the test client's); docs site: `cross-spawn` 7.1.2,
  `http-proxy-middleware` 2.0.12, `webpack-dev-server` 5.2.7, `webpack-dev-middleware` 7.4.6, `ws`
  7.5.14 and 8.23.1, `terser` 5.51.4.

### Documentation
- Docs: the configuration reference still said a cue, a lesson or a skip restart every session's
  counter, and that `doctor`'s verdict ignores courses; the dashboard guide and the MCP reference
  did not list `nudge_in_course`.

## [2.9.0] — 2026-12-05

### Fixed
- **A lesson or a skipped cue in one chat no longer restarts every other chat's count.** With the
  default `nudge_scope=session`, each chat is meant to count its own replies — but every cue,
  `log_lesson` and `skip_lesson` wiped the counters of all sessions. One long non-technical chat
  (primed every 10 replies, skipped every time) was enough to keep the working sessions next to it
  from ever reaching their own cue. Now the hooks mark the session they ask, and its answer
  restarts that session alone; the 3-reply retry after an unanswered cue belongs to that session
  too. `nudge_scope=global` is unchanged, and so are the daily cap and the gap. A lesson you ask
  for outside a cue restarts no counter.

### Changed
- **A course in progress no longer silences the coach.** Lesson cues used to pause for as long as
  any course was active — in every chat, for the weeks a course can last. They now keep coming;
  a cue that lands on a course turn is declined by the coach, so the course is never interrupted.
  To get the old behaviour back: `devcoach set nudge_in_course pause` (also on the dashboard's
  Settings page, and through your agent). `devcoach doctor` now names a pause in its verdict.
- **Database schema v7** (`nudge_state.asked`). A devcoach older than this release that shares the
  same `~/.devcoach` (another channel, a Homebrew CLI not yet upgraded) opens it read-only until
  it is updated, and says so.
- Dependencies: hono 4.13.23, @hono/node-server 2.1.11; tooling: Biome 2.6.9, Vitest 5.1.2,
  @types/node 26.6.11; docs site: marked 18.3.0, @types/react 19.3.3, `launch-editor` 2.14.2
  (lockfile only).

## [2.8.0] — 2026-11-23

### Added
- **Windows, in one line.** `irm https://ultimaphoenix.github.io/dev-coach/install.ps1 | iex`
  installs a private Node.js LTS (from nodejs.org, checksum-verified, Authenticode-signed) and the
  devcoach bundle under `%LOCALAPPDATA%\devcoach`, puts `devcoach` on the user PATH, registers an
  Apps & Features entry with an offline uninstaller, then runs `devcoach install`. Re-run to update;
  `-Version`, `-Channel next`, `-UseSystemNode`, `-Archive` and more as parameters or
  `DEVCOACH_*` variables. Your data in `~\.devcoach` is never touched.
- **Scoop.** `scoop bucket add ultimaphoenix https://github.com/UltimaPhoenix/scoop-bucket` then
  `scoop install devcoach` — the Windows twin of the Homebrew tap; CI pins the bucket at every
  release and Scoop installs its `nodejs-lts` as the dependency.
- Every release now ships `devcoach-<version>-standalone.zip`: the self-contained bundle (the one
  inside the `.mcpb`) plus `devcoach.cmd` / `devcoach` launchers — what the installer and the Scoop
  bucket download, and a plain unzip anywhere a Node ≥ 24 is.
- CI runs the installer end to end on Windows (install, connect, run a hook, uninstall) and the
  unit suite there.
- **The dashboard says what to do before the first lesson.** With no profile, the knowledge map
  shows how to set up devcoach (say *"set up devcoach"* to your agent) and the diagnostic command
  for your install, with Copy; `/lessons` with no lesson says when lessons come (the pacing from
  Settings) instead of "No lessons match the current filters"; a list emptied by filters names
  them and offers *Search all time* · *Clear every filter*.

### Fixed
- On Windows, `devcoach install` now registers the Claude Code hooks in the exec form Claude Code
  recommends there — `node.exe` + devcoach's script, no shell — instead of a shell string that Git
  Bash mangled (backslashes) and PowerShell refused (`npx.ps1` vs the execution policy).
  `devcoach doctor` flags a shell-form hook on Windows. Scoop installs are registered through
  Scoop's `current` junction, so `scoop update` keeps them valid.
- No stray console windows on Windows: the dashboard started by `open_ui`, the browser opener and
  the plugin launcher's background install are spawned hidden.
- The test suite sandboxes `USERPROFILE` as well as `HOME`, so it never touches the real
  `~/.devcoach` on Windows.

### Changed
- **One tagline everywhere.** devcoach introduced itself five different ways ("Progressive
  technical coaching, right inside your AI agent", "Progressive in-context technical
  coaching…", "Progressive technical coach for Claude Code…", …). Every surface now uses the same
  two lines: *Learn from the code your AI writes* and *one short lesson on what you don't know
  yet, drawn from a task your agent just finished*. This covers the npm, Claude Code plugin (+ self-marketplace), Gemini
  extension, `.mcpb`, MCP Registry and Homebrew descriptions, `devcoach --help`, the docs site
  tagline and description, `llms.txt`, and the social card.
- **A shared lesson introduces devcoach to people who don't have it.** The share page names the
  sender ("Alex shared a devcoach lesson with you"), and when no dashboard answers a *New to
  devcoach?* panel follows the import panel: what devcoach does in one sentence, **Install
  devcoach**, **See how it works**, and a reminder that the link keeps the lesson for later. With a
  running dashboard the page is unchanged.

### Security
- **A web page can no longer change your dashboard.** While `devcoach ui` was running, any website
  could submit a form to several dashboard actions — save the settings, the coaching notebook,
  restore a backup, edit the knowledge map and its groups, star or answer a lesson — with no click
  on the dashboard. A page could, for example, rewrite the notebook your agent reads before every
  lesson, or change the lesson pacing. Every action that writes now refuses a request another site
  starts (*403*). The docs site's share page keeps working: it only checks that your dashboard is
  running and opens the import preview, and the lesson is saved by your click on the dashboard.
- The dashboard answers only requests addressed to `127.0.0.1` or `localhost`: a page served under
  another name that resolves to your machine (DNS rebinding) can no longer read or change it.

### Documentation
- **The docs site wears the product's colours**: teal links, buttons and highlights instead of
  indigo, and in dark mode the dashboard's grey canvas and panels (`#1e1f22` / `#2b2d30`) instead
  of Docusaurus' defaults. The footer and the share page's TL;DR box follow. Both themes keep WCAG
  AA contrast for links and button text.
- **The docs home is a landing page.** It opens with what devcoach does in two lines, the install
  command for your agent (Claude Code, Homebrew, npx, Gemini CLI, Codex CLI, Claude Desktop) with
  a copy button, and a terminal that plays the coaching loop: a task, the agent's reply, the
  lesson card, a one-key answer. Three steps follow (you work, a lesson lands, you answer). The
  page drops the sidebar and breadcrumbs; the navbar gains **Docs**, **Install** and **Why
  devcoach**. The demo shows its last frame at rest (no JS, or reduced motion) and has a Pause
  button.
- **The docs home is two and a half screens, and shows the product.** Everything under the install
  picker is now one section, **See it**: four tabs with one real screen and one sentence each —
  the lesson card in your agent (in the terminal and in the desktop app), the lessons log, the
  knowledge map, and a course. The Courses tab runs the real demo course in place: its steps, its
  charts and its checks, in a sandboxed frame that follows the site's theme. *Private by design*
  now comes before *Why it exists*, each in two sentences, and the footer lists every guide in four
  columns. Nothing left the docs: the notebook paragraph moved to *Coaching in your agent*, and
  the rest was already in the guides.
- **The README fits on a few screens** (615 → 127 lines): what devcoach does, the coaching loop as
  a GIF, install per agent, what happens next, screenshots, and links into the docs. Nothing was
  dropped: troubleshooting, known limitations and uninstalling moved to a new
  [Troubleshooting](docs/troubleshooting.md) page, "what to expect" to the coaching guide, branches
  & releases to `CONTRIBUTING.md`. The GIF is recorded from the docs home's demo by
  `scripts/demo-gif.mjs`, and the screenshots workflow refreshes it.

## [2.7.1] — 2026-10-08

### Fixed
- The startup line devcoach writes to the agent's log describes the devcoach that runs: under the
  Claude Code plugin and the Gemini extension it named the launcher script instead
  (`unknown (…/scripts/launch.mjs)`).

## [2.7.0] — 2026-10-06

### Added
- **`/devcoach:setup`** (Claude Code plugin): checks the runtime, then the server, then builds
  your profile — the explicit way in, and the first thing to run when coaching never starts.
  `/devcoach:setup redo` rebuilds the profile. The plugin guide gained a Troubleshooting section.
- `devcoach doctor` shows which launcher started it and where its runtime lives.
- **devcoach says who it is in the agent's log.** The MCP server writes one line to stderr when it
  starts — devcoach version, Node version and which manager provides it (Homebrew, nvm, fnm, volta,
  asdf, mise, n, system), how devcoach was installed (Homebrew, npm, npx, plugin, extension), the
  data directory and its schema — and one more with the client once connected. Claude Desktop and
  Claude Code copy it into their MCP logs, which no longer show the version on their own. The home
  directory is written as `~` / `%USERPROFILE%`.
- **`devcoach doctor` checks Claude Desktop**, and the command Claude Code starts: that it exists on
  the PATH that agent uses (for Claude Desktop, read from its own log), that the Node in its first
  line exists and is ≥ 24, where it lives (a temporary npx path, a Node-version directory under
  nvm & co.), and which devcoach version it runs; it shows Claude Desktop's last error. This tells
  apart the two causes of `Failed to spawn process: No such file or directory`.

### Fixed
- **The plugin no longer fails silently** ("`plugin:devcoach:devcoach` failed to connect to MCP
  server" with no reason). The launcher behind the Claude Code plugin and the Gemini extension
  was rewritten around the cases that produced it: Node older than 24 is named as such; an
  install interrupted halfway can no longer look installed (npm runs in a temporary directory
  that is renamed into place); the server and the first prompt's hook no longer race on a fresh
  machine; a hook never makes a prompt wait for npm (it installs in the background); npm's output
  is kept in `install.log`; the server exits with the reason instead of code 0; and the hooks
  show one "devcoach is not running: …" notice a day instead of nothing. Works on Windows' npm.
- **Onboarding no longer stalls on a new machine.** With no Claude Code history to scan, choosing
  *Automatic* after devcoach's first offer ended in a loop of questions instead of a profile.
  `get_onboarding` now says what to do with its own answer (`next_step`): an empty scan starts
  from devcoach's general topic map, saved in the same turn. The hooks are unchanged.
- **`devcoach install` writes an absolute command** for Claude Desktop and Claude Code instead of a
  bare `devcoach`, which the agent resolved on its own, shorter PATH. Run from `npx -y devcoach`, it
  no longer writes npx's temporary directory. On Windows it finds `devcoach`, `claude`, `gemini`
  and `codex` on PATH at all (it split PATH on `:` and ignored `.cmd`), and registers
  `node.exe` + devcoach's script.
- Under Node < 24 the CLI and the server say which Node they found and exit, instead of a stack
  trace from `node:sqlite`; hooks stay silent.

### Changed
- Dependencies: MCP TypeScript SDK 2.2.0 (server and the test client), hono 4.13.12,
  @hono/node-server 2.1.3; tooling: Biome 2.5.15, Vitest 5.0.3, @types/node 26.6.4; docs site: qs.
- **Docs say what devcoach is for**: the README, the docs site, the npm, plugin, Gemini and `.mcpb`
  descriptions now say that a lesson teaches something you don't know yet — the knowledge map is
  there to skip what you already know, not to repeat it. The docs home page shows the three-answer
  feedback line (`y` · `u` · `n`) instead of the old two-answer one.

### Documentation
- **Docs show courses**: the screenshot fixture carries two demo courses (a cache stampede read off
  the origin's load curve; retry backoff and jitter), each with charts the document draws from
  its own functions, so the Courses list and two course pages appear in the user guide and the
  README.
- **Docs show sharing end to end**: the fixture also carries a lesson shared by a teammate, and the
  guide shows what the sender gets, the share link's page, the preview, the moment after the
  import and how a shared lesson looks in the log — plus the terminal output of `share`, `import`
  and `lessons --imported`.

## [2.6.3] — 2026-09-30

### Documentation
- Documentation screenshots regenerated: they show the IDE-style dark theme, the teal accent and
  the theme toggle of 2.6.2. No change to the package itself.

## [2.6.2] — 2026-09-30

### Added
- **Course code is syntax-highlighted**: documents carry highlight.js (BSD-3-Clause) inside the
  file, inlined by devcoach with its licence text, so highlighting works in the dashboard, from
  disk and in an artifact. 36 languages, colours from palette tokens (`--syn-*`), light and dark.
  Older courses are highlighted by the dashboard on the way out. A course without code carries
  nothing, and backups store a placeholder instead of one copy of the library per course.
- `THIRD_PARTY_NOTICES.md` lists every vendored library and its licence; it ships in the npm
  package and the Claude Desktop extension.

### Changed
- **Dark theme, IDE style**: the dashboard's dark mode uses neutral greys layered like an editor
  (page, panel, raised, border — the JetBrains New UI ramp) and the **brand teal** as accent in
  both modes, replacing indigo. Every colour is a token in one place, held to a contrast floor by
  the test suite.
- **Courses follow the dashboard**: an embedded course switches with the dashboard's light/dark
  toggle and takes its neutrals, so it sits on the page without a seam. New course documents
  conform to the palette without copying it (the accent is the course's own), use tokens only,
  and carry their own theme switch for when they are opened on their own or as an artifact.
- **The artifact offer says what it does**: publishing a course as a Claude artifact uploads a
  copy to claude.ai — the one case where course content leaves your machine. The coach now says
  so when it asks, names what the document contains from your own work, and asks again before
  every republish. The privacy page and the courses guide no longer claim otherwise.

### Fixed
- **Theme toggle**: the button now shows the current theme, from the first paint; the choice
  survives navigation when the saved setting is Dark or Light (it was dropped on every page);
  saving Settings, *System* included, clears it; *System* follows an OS change without a reload.

### Documentation
- Docs site dependencies: `qs` 6.15.3 and `image-size` 2.0.4 (lockfile only).

## [2.6.1] — 2026-09-28

### Changed
- Dependencies: MCP TypeScript SDK 2.1.0 (server and the test client), hono 4.13.9, zod 4.6.5;
  tooling: Biome 2.5.14, Vitest 5.0.2, tsx 4.23.15, @types/node 26.6.2; docs site: DOMPurify and
  marked.

## [2.6.0] — 2026-09-28

### Added
- **Older devcoach, newer database: read-only, never destructive.** When the shared database was
  upgraded by a newer devcoach (another channel), this build opens it read-only: reads and the
  dashboard keep working, writes fail with a message naming both versions (CLI exit 3, a 503 page,
  `isError` in MCP, a banner in the dashboard), hooks stay silent, `doctor` explains — and the
  file is never migrated or re-stamped. The database records which devcoach upgraded it and the
  oldest one allowed to write it, and one-shot data migrations are tracked by name so a stamp
  downgraded by an old build never repeats them. **Schema v6** (additive, automatic).

## [2.5.0] — 2026-09-28

### Added
- **Courses** — a step-by-step path out of a lesson you couldn't follow (or into any concept). The
  coach first asks what you already know, one question at a time, down the prerequisite chain; then
  it writes ONE rich, self-contained HTML document (live examples, check questions) at
  `~/.devcoach/courses/<id>/index.html` and teaches it one step per message. Start it with `n` under a
  card + yes, `/devcoach:course`, or "teach me X from the basics". Four MCP tools (`create_course`,
  `add_course_step`, `update_course_progress`, `get_courses`; 21 → 25), a **Courses** page in the
  dashboard with the document in a sandboxed frame, `devcoach courses` / `course <id>`, backups carry
  courses, and lesson cues pause while a course is active. **Schema v5** (additive, automatic).
  A course starts from a few words of a lesson's title (no id needed; several matches become a
  pick), the yes / no / roughly questions and the pick-type checks arrive as selectable choices in
  Claude Code, the document shows one step at a time with a side step menu and *Previous / Next*,
  the dashboard frame grows to the step so the page scrolls, editable JavaScript examples really
  run (the document CSP allows `eval` inside its sandbox) while other languages get simulations,
  predict-the-output, fill-the-blank or spot-the-bug, and the coach offers once to publish the
  document as a private Claude artifact (nothing stored). Starting a course on a lesson that
  already has one asks first (continue / redo / keep both); a step can be inserted mid-course
  (`add_course_step` `after`) when one gets split; `get_lessons` `search` matches every word,
  in any order, instead of the literal phrase.

- **Beta channel**: `/plugin marketplace add UltimaPhoenix/claude-plugins-marketplace-beta` +
  `/plugin install devcoach@ultimaphoenix-beta` runs the latest canary from `develop` as a plugin,
  same name, tools and commands as the release (enable one channel at a time — `devcoach doctor`
  warns when both are on). CI pins the beta marketplace on every green push to `develop` — to a
  dedicated plugin-root zip (`devcoach-plugin-archive-<version>.zip`); the marketplace-layout
  zip keeps serving offline installs.

### Changed
- **Three answers under a lesson card**: `✅ knew it (y)` · `💡 understood (u)` · `❌ couldn't follow
  (n)`. Only *knew it* moves confidence (+1, undone if you change your answer); *understood* means the
  level was right; *couldn't follow* keeps the lesson as a seed for a step-by-step course. **Schema v4**
  (automatic, one-shot): existing `dont_know` answers — recorded when "no" mostly meant "new to me" —
  become `understood`; the couldn't-follow list starts empty.

## [2.4.0] — 2026-09-19

### Added
- **Delete lessons from the dashboard**, kept out of the way until you ask: the **⋯ More** button
  (the same on the Lessons toolbar and on a lesson page) holds the rare actions — *Delete lessons…*
  turns the star column into checkboxes with a *Delete selected* bar (one confirmation, one request
  for all of them); on a lesson page it holds *Delete lesson…*. Same-origin only, like share/import.
  A lesson someone shared with you deletes the same way, and the same share is accepted again
  afterwards.
- **Lessons table**: the title gets the width and categories wrap instead of squeezing it; columns are
  **resizable** by dragging a header edge (remembered in the browser, double-click or *⋯ → Reset
  column widths* to reset); the share arrow appears on hover and opens the Share panel in a popover
  next to the row, right there in the list.
- **Filter lessons by sender**: the dashboard's new **🤝 Shared** dropdown (All / My own / Shared with
  me / from `<name>`), a `🤝 <sender>` badge under the topic, `devcoach lessons --from <name>`,
  `get_lessons({shared_by})`, and the skill answers "what did Ada send me". The free-text search now
  matches the sender too.
- **Settings moved top-right** as a ⚙️ Settings button next to the theme toggle; the nav keeps Profile and
  Lessons.
- **Home page setting** (`ui_home`, Settings → Home page): where the dashboard's `/` lands. **Auto**
  (default) opens Lessons once you have at least one lesson and the knowledge map before that;
  **Lessons** / **Knowledge map** pin one. The knowledge map now lives at `/knowledge`; launch URLs are
  unchanged.

## [2.3.1] — 2026-09-15

### Fixed
- **`devcoach ui` on a busy port** prints a one-line explanation instead of Node's `EADDRINUSE` stack
  trace: a dashboard already running there (its link, `v<version>`, and the `--stop` hint; `--open`
  opens that one) vs another process holding the port (suggests `--port`). The `open_ui` MCP tool
  reports an already-running dashboard instead of spawning a child that died unseen.

## [2.3.0] — 2026-09-15

### Added
- **`devcoach ui`**: the dashboard URL is printed as a clickable terminal link (OSC 8, in terminals
  that render it), `--open` launches your default browser, and **Ctrl+C now stops the server
  gracefully** (in-flight requests finish; a second Ctrl+C exits at once). `devcoach ui --stop` and the
  new **`stop_ui`** MCP tool (20 → 21 tools; `/devcoach:ui stop` in the plugin) stop a dashboard that
  runs detached — the one your agent started with `open_ui` — through a same-origin `POST /shutdown`.

### Changed
- Dependencies: hono 4.13.7, zod 4.6.2; docs site marked 18, DOMPurify 3.4.15, React 19.3.

## [2.2.1] — 2026-09-15

### Fixed
- **Share page — dashboard check tells the truth.** Safari (WebKit) blocks every request from an
  https page to `http://127.0.0.1`, so the page used to report a running dashboard as "no dashboard
  answered"; the check is now skipped there with an explanation. Chrome 142+'s *Local network
  access* permission (asked, refused) is told apart from a dashboard that is really down, and a
  *retry the check* link replaces reloading. The Import button was never affected.

### Documentation
- Docs: Homebrew page explains that `brew upgrade` updates only the binary (re-run `devcoach install`
  for hooks and skill) and recommends **plugin + Homebrew** for Claude Code users — the plugin keeps the
  coaching wiring current automatically, Homebrew adds the CLI.
- Docs: one install path for the Claude Code plugin — the UltimaPhoenix marketplace (pinned to each
  release by CI); the repo's own marketplace is a maintainer path now. The CLI is documented as a
  companion to the plugin (`devcoach ui`, `stats`, `share` / `import`, `backup` without going
  through Claude — never `devcoach install` next to the plugin).

## [2.2.0] — 2026-09-14

### Added
- **`devcoach uninstall`** — the inverse of `install`: removes the MCP registration, devcoach's hook
  entries and the skill directories for Claude Code / Claude Desktop (default), Gemini CLI and Codex
  CLI (`--gemini`, `--codex`, `--all`). Coaching data is never deleted unless `--data` is given (asks
  first). The Homebrew formula's caveats now point to it, since `brew uninstall` cannot run it.
- **Sharing in the skill and the plugin**: `assets/references/sharing.md` (transport choice, privacy,
  verbatim codes, import outcomes, showing a shared lesson as a card, the single share offer right
  after a star); plugin slash commands `/devcoach:share` and `/devcoach:import`; a *Sharing lessons*
  guide in the docs (`usage/sharing`), with FAQ, homepage and README entries.
- **Share page**: two-column layout with a sticky action panel and a **Download .devcoach.md** button;
  the dashboard's import preview is wider and shows the full lesson.

### Changed
- CI: the Homebrew job polls npm for the release tarball for up to 15 minutes (2.1.0 needed a re-run).

### Documentation
- Docs: the Claude Code plugin is no longer marked Beta; the `.mcpb` extension is marked Beta in the
  sidebar as well.

## [2.1.0] — 2026-09-14

### Added
- **Lesson sharing.** Hand a lesson to another person and import theirs — from the dashboard, the CLI
  and the agent — over one portable payload with three transports the receiver never has to tell
  apart: **copyable text** (the card plus one `devcoach:lesson:1:…` line), a **server-less link**
  (`https://ultimaphoenix.github.io/dev-coach/lesson#…` — the lesson lives in the URL fragment, decoded
  in the browser, never sent to a server) and a **`.devcoach.md` file** (YAML front matter + markdown,
  renders on GitHub).
  - Dashboard: **↗ Share** popover on a lesson (name, *Include where it happened*, Copy text / Copy
    link / Download .md), **＋ Import** box on the Lessons page (paste anything, pick a file, or drop a
    `.devcoach.md` anywhere), a read-only preview page (`/lessons/import?code=…`) with one *Add to
    my lessons* button, `GET /ping` for the docs page's best-effort "your dashboard is running"
    check, and *Your name (for sharing)* in Settings.
  - CLI: `devcoach share [id|--last] [--link] [--file] [--with-context] [--by|--anonymous]` and
    `devcoach import [source]` (code, card, link, URL, file, `-`; no argument reads the clipboard);
    `devcoach lessons --imported`; `devcoach set share_name`.
  - MCP: `share_lesson` and `import_lesson` tools (18 → 20); `get_lessons` gains an `imported`
    filter, `update_settings` accepts `share_name`; the skill handles "share the last lesson" /
    "import this devcoach lesson".
  - Docs site: `/lesson` share page (decodes the fragment locally, sanitized rendering, one-click
    import into the local dashboard, `noindex`).
- **Privacy defaults for sharing.** Only the lesson travels unless context is explicitly included; a
  local folder path is never exported and a repository name only for remote hosts; the sender name
  comes from `share_name` → git `user.name` and can be anonymous; nothing is saved on the receiving
  side until confirmed.

### Changed
- **Schema v3** (additive, automatic): `lessons` gains `imported INTEGER NOT NULL DEFAULT 0` and
  `shared_by TEXT`. An imported lesson is stored like your own — its topic counts as taught and
  feedback calibrates the profile — but it is **excluded from `max_per_day` and `min_gap_minutes`**
  and never resets the pacing counters. Backups round-trip the new fields; older backups restore
  with `imported = 0`.

## [2.0.2] — 2026-09-11

### Fixed
- **Coaching flow no longer depends on the MCP server's name.** The skill used to read
  `devcoach://briefing` / `devcoach://onboarding` / `devcoach://profile` as resources, and a resource
  read needs the client-specific server name (`plugin:devcoach:devcoach` under the Claude Code plugin,
  `devcoach` as a plain MCP entry) — a model guessing `devcoach` under the plugin failed the read.
  The same data is now exposed by three read-only tools, `get_briefing`, `get_onboarding` and
  `get_profile`, which every client resolves by name; the skill, its references and the hook cues
  call the tools (with a fallback to the resources for an older server). The resources stay for
  clients that browse them. Tool count 15 → 18.

## [2.0.1] — 2026-09-06

### Fixed
- **Claude Desktop extension manifest**: declares the Node runtime floor (`runtimes.node ">=24"`, for
  `node:sqlite`), mirrored from `package.json` `engines` and pinned by the packaging test, so Claude
  Desktop can refuse an older bundled runtime up front instead of failing at startup.

## [2.0.0] — 2026-09-06

### Changed
- **MCP SDK v2**: the server now runs on `@modelcontextprotocol/server` 2.0 (the monolithic
  `@modelcontextprotocol/sdk` 1.x is retired upstream); `@modelcontextprotocol/client` is used only by
  the in-memory tests. Tool schemas are `z.object()` Standard Schema objects. The wire contract is
  unchanged: the same 15 tools, 11 resources and prompt, with the same descriptions, defaults,
  `structuredContent` and `isError` shapes, and the same protocol negotiation with Claude Code and
  other 2024–2025-era clients (verified with the `claude -p` e2e suite). No user-facing API change;
  the major bump marks the dependency swap.
- **Runtime dependency tree: 95 packages → 7.** Ninety of them existed only because the v1 SDK pulled
  in express, ajv, jose, eventsource, cors and friends — the source of most Dependabot security PRs on
  the lockfile and of the plugin launcher's slow first install.

### Fixed
- **Claude Desktop extension (.mcpb)**: the bundle shipped the code-split npm `dist/`, whose chunks
  import the SDK, Hono, Commander, Zod and fflate from `node_modules` that the extension never
  contained, so the server could not start. The `.mcpb` is now a single self-contained `dist/bin.js`
  (`tsup.mcpb.config.ts`, every dependency inlined); the build refuses to pack unless the bundle has no
  bare-specifier imports and, run from a temp directory outside the repo, starts the CLI and answers an
  MCP `initialize`. CI runs that build on every push.
- **Release pipeline**: the bump commit now also pins the self-marketplace entry
  (`.claude-plugin/marketplace.json`) and the synced LICENSE mirrors; 1.0.3 had left the marketplace
  pin at 1.0.2.

## [1.0.0] – [1.0.3] — 2026-08-27 → 2026-09-03

Release notes for the 1.0 line live in the
[GitHub Releases](https://github.com/UltimaPhoenix/dev-coach/releases): 1.0 GA, AGPL dual license,
Claude Code plugin marketplace with `/devcoach:ui`, Gemini CLI and Codex CLI (beta) integrations,
MCP Registry publishing, Dependabot grouping.

## [0.7.0] — 2026-06-25

No functional changes. A re-release published while hardening the release pipeline; identical in
content to 0.6.0. Use **0.7.0** (the current `latest` on npm).

## [0.6.0] — 2026-06-25

### Changed
- **License**: relicensed from **Apache-2.0** to **AGPL-3.0-only** (`LICENSE`). devcoach stays free and
  open source; a separate commercial license is available for proprietary/closed use. Versions
  published before this change remain under Apache-2.0.
- **CI**: the release pipeline pushes the release commit to the protected `main` branch via a scoped
  admin token (`RELEASE_TOKEN`), marked `[skip ci]` to avoid a double publish.

### Added
- **Contributor License Agreement** (`CLA.md`) enforced by a CLA Assistant workflow, enabling the
  AGPL + commercial dual-licensing model
- **Community health files**: `CODE_OF_CONDUCT.md`, `SECURITY.md`, issue & pull-request templates,
  `CODEOWNERS`, and a **License & commercial use** docs page

---

## [0.3.66] — unreleased

### Changed
- **Plugin**: launcher now installs a pinned `devcoach` from npm once and runs it via `node` directly, removing the runtime `npx` dependency

---

## [0.3.65] — 2026-06-19

### Documentation
- **Docs**: restructured into chaptered categories (Installation / Using / Reference)
- **Docs**: installation guidance now recommends method by audience — Homebrew for developers, Claude Code plugin or `.mcpb` for non-experts

---

## [0.3.64] — 2026-06-19

### Documentation
- **Docs**: split install instructions by method into dedicated pages (plugin, npx, Homebrew, `.mcpb`, claude.ai web)

---

## [0.3.63] — 2026-06-19

### Added
- **Plugin**: devcoach is now distributable as a Claude Code plugin (MCP server + Stop hooks + skill in one bundle)

### Documentation
- **Docs**: deepened the Why manifesto — how learning itself changes in the AI era

---

## [0.3.62] — 2026-06-18

### Added
- **CI**: CycloneDX SBOM and SHA256 checksums attached to every GitHub release

### Documentation
- **Docs**: `docs/why.md` — the full rationale for why devcoach exists
- **Docs**: refreshed install methods; corrected MCP `remove` scope

---

## [0.3.61] — 2026-06-18

### Fixed
- **CI**: Sonar coverage reporting; raised coverage baseline and restored badges

### Documentation
- **Docs**: Homebrew install method documented

---

## [0.3.60] — 2026-06-18

### Fixed
- **CI**: cache SonarQube scanner; clear S8707 false positive findings

### Changed
- **Tests**: raised line coverage from 89% to 95%; deduplicated profile table tests

---

## [0.3.59] — 2026-06-18

### Changed
- **CI**: bumped `sonarqube-scan-action` v5 → v8

---

## [0.3.56–0.3.58] — 2026-06-17–18

### Changed
- **CI**: miscellaneous pipeline maintenance (artifact actions, provenance configuration)

---

## [0.3.54–0.3.55] — 2026-06-15–17

### Changed
- **CI**: Homebrew tap bump automation

---

_For older versions, see the [GitHub releases page](https://github.com/UltimaPhoenix/dev-coach/releases)._
