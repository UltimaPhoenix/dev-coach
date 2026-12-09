---
description: Open the devcoach web dashboard (or stop it: /devcoach:ui stop)
argument-hint: [port] | stop [port]
allowed-tools: mcp__plugin_devcoach_devcoach__open_ui, mcp__devcoach__open_ui, mcp__plugin_devcoach_devcoach__stop_ui, mcp__devcoach__stop_ui
---

Each operation named below is the devcoach tool of the same name: run it by calling that tool with the arguments given.

If $ARGUMENTS starts with `stop`: run `stop_ui` (pass `port` when one follows `stop`, otherwise no
arguments → 7860) and relay its one-line result; if nothing was running, say so.
Otherwise run `open_ui` to start the web dashboard: pass `port` $ARGUMENTS if the user gave one
(must be 1024-65535), otherwise no arguments (default 7860). Then tell the user the dashboard URL
it reports and that `/devcoach:ui stop` shuts it down. If it fails, relay the error and suggest
`/devcoach:doctor`. Do nothing else.
