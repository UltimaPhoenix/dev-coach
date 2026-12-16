---
description: Build your own devcoach desktop app (experimental), or change the one you have
argument-hint: "[what you want in it | what to change]"
allowed-tools: mcp__plugin_devcoach_devcoach__create_app, mcp__devcoach__create_app, mcp__plugin_devcoach_devcoach__get_settings, mcp__devcoach__get_settings
---

Each operation named below is the devcoach tool of the same name: run it by calling that tool with the arguments given.

Build the user's own devcoach app, or change the one they have, following the devcoach skill's
`references/app.md` exactly ($ARGUMENTS says what they want in it, or what to change). The app is an
artifact in their Claude account that they install from the Claude desktop app; it reads devcoach
through its tools. If this session has no tool to publish an artifact, say so in one line and stop,
unless they ask you to prepare the page for them to publish elsewhere: then copy the file
`create_app` returns into their folder as `index.html` and give them the declaration. Before
building, say what it is and wait for a yes: the page's code is uploaded to claude.ai, private to
them; their lessons are not, the app reads them from devcoach on this machine; what they ask the
coach inside the app goes to Claude on their account. Then call `create_app` with what they asked
for (`views`, `ask`, `courses`, `menu_bar`, `icon`; `server` only if devcoach has another name in
the Claude desktop app): it writes the page, ready, and returns its `path`. Publish that file as it
is, never retyped and never restyled, with the title `devcoach`, then declare what the page may use
with the declaration in `references/app.md`, adding no tool to its list: never `log_lesson`,
`skip_lesson` or `complete_onboarding`, and no `full-access` permission. Hand it over in a few
lines: the link, *open it in the Claude desktop app and choose Install as app*, and that the app
asks for its permissions the first time each is used. To change an existing app, find it among their
artifacts and edit that page within the same rules. Do nothing else.
