---
description: Build your own devcoach desktop app (experimental), or change the one you have
argument-hint: "[what you want in it | what to change]"
allowed-tools: mcp__plugin_devcoach_devcoach__get_skill, mcp__devcoach__get_skill, mcp__plugin_devcoach_devcoach__get_settings, mcp__devcoach__get_settings
---

Each operation named below is the devcoach tool of the same name: run it by calling that tool with the arguments given.

Build the user's own devcoach app, or change the one they have, following the devcoach skill's
`references/app.md` exactly ($ARGUMENTS says what they want in it, or what to change). The app is
an artifact in their Claude account that they install from the Claude desktop app; it reads
devcoach through its tools. If this session has no tool to publish an artifact, say so in one line
and stop, unless they ask you to prepare the page for them to publish elsewhere: then prepare
`index.html` in their folder as below and give them the declaration. Before building, say what it is and wait for a yes: the page's code is uploaded to
claude.ai, private to them; their lessons are not, the app reads them from devcoach on this
machine; what they ask the coach inside the app goes to Claude on their account. In
the same message ask, on a Mac, whether they want its Dock icon black or white. Then copy the
template as it is: `app/index.html` in the skill's directory, or the `path` that `get_skill` with
`file: "app/index.html"` returns. Never retype it. Change only its `devcoach-app-config` block
(`server` is `host:devcoach` unless devcoach has another name in the Claude desktop app; `views`,
`ask`, `courses`, `menuBar`, `icon` as they asked). Publish it with the title `devcoach`, then declare what
the page may use with the declaration in `references/app.md`, adding no tool to its list: never
`log_lesson`, `skip_lesson` or `complete_onboarding`, and no `full-access` permission. Hand it over
in a few lines: the link, *open it in the Claude desktop app and choose Install as app*, and that
the app asks for its permissions the first time each is used. To change an existing app, find it
among their artifacts and edit that page within the same rules. Do nothing else.
