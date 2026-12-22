---
description: Build your own devcoach desktop app (experimental; it needs devcoach connected to Claude Desktop), or change the one you have
argument-hint: "[what you want in it | what to change | connect]"
allowed-tools: mcp__plugin_devcoach_devcoach__create_app, mcp__devcoach__create_app, mcp__plugin_devcoach_devcoach__get_settings, mcp__devcoach__get_settings
---

Each operation named below is the devcoach tool of the same name: run it by calling that tool with the arguments given.

If $ARGUMENTS is `connect`, they only want devcoach connected to the Claude desktop app: call
`create_app`, and when `desktop_app.ready` is true say it is connected already. When it is false, say
what `tell_the_user` says; typing this command is their yes, so run `desktop_app.connect` in the shell
exactly as it is (null: the step is theirs), tell them to restart the Claude desktop app, and stop.

Build the user's own devcoach app, or change the one they have, following the devcoach skill's
`references/app.md` exactly ($ARGUMENTS says what they want in it, or what to change). The app is an
artifact in their Claude account that they install from the Claude desktop app; it reads devcoach
through its tools. devcoach ships a ready app: when they asked for nothing of their own, build that
one and ask nothing about it. When they asked for something it is not (another layout, a widget, a
view it does not have), ask one question first: start from the ready app and change it
(recommended), or a page of their own from scratch (`create_app` with `custom: true`, then §6 of
`references/app.md`). If this session has no tool to publish an artifact, say so in one line and
stop, unless they ask you to prepare the page for them to publish elsewhere: then copy the file
`create_app` returns into their folder as `index.html` and give them the declaration. Then call
`create_app` with what they asked for (`views`, `ask`, `courses`, `menu_bar`, `icon`; `server` only
if devcoach has another name in the Claude desktop app): it uploads nothing, writes the page, ready,
and returns its `path` and `desktop_app`. When `desktop_app.ready` is false, tell them what
`tell_the_user` says before anything is published, and on their yes run `desktop_app.connect` as it
is: it connects the devcoach they already have, because the app needs it inside the Claude desktop
app and devcoach in Claude Code does not count. Never offer another way to install devcoach. Before publishing, say what it is and wait for a
yes: the page's code is uploaded to claude.ai, private to them; their lessons are not, the app
reads them from devcoach on this machine; what they ask the coach inside the app goes to Claude on
their account. Publish that file as it is, never retyped and never restyled, with the title
`devcoach`, then declare what the page may use with the declaration in `references/app.md`, adding
no tool to its list: never `log_lesson`, `skip_lesson` or `complete_onboarding`, and no
`full-access` permission. Hand it over in a few lines: the link, *open it in the Claude desktop app
and choose Install as app*, and that the app asks for its permissions the first time each is used.
To change an existing app, find it among their artifacts and edit that page within the same rules.
Do nothing else.
