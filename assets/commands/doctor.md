---
description: Check why devcoach is not coaching (the server, Node, the wiring, the database, the pacing)
<!-- devcoach:only mcp -->
tools: Bash(node:*)
<!-- devcoach:end -->
operations: get_diagnostics
---

<!-- devcoach:transport -->

Diagnose devcoach, and do nothing else.

<!-- devcoach:only mcp -->
1. If the devcoach `get_diagnostics` tool is available in this session, call it and show its
   `text` to the user as it is, in a code block. Then name, in one line each, the lines whose
   level is `bad` and what each one says to do.
2. If no devcoach tool is available, the server is what failed, and it cannot answer. Run
   `node "${CLAUDE_PLUGIN_ROOT}/dist/bin.js" doctor` with the Bash tool and show its output as it
   is, in a code block: it is the same report, made without the server.
   - If that command does not start (`node` not found), say exactly that: devcoach needs Node 24
     or newer on the PATH Claude Code was started with, and nothing else can work until then.
   - If it prints one sentence about the Node version, show that sentence: it names the Node
     that is too old and where it is.
   - Otherwise tell the user to run `/mcp`, reconnect `plugin:devcoach:devcoach` and read the
     error it shows there, or to restart Claude Code.
<!-- devcoach:end -->
<!-- devcoach:only cli -->
Run `get_diagnostics` and show its `text` to the user as it is, in a code block. Then name, in
one line each, the lines whose level is `bad` and what each one says to do. If the command does
not start (`node` not found), or prints one sentence about the Node version, show that sentence:
devcoach needs Node 24 or newer on the PATH Claude Code was started with, and nothing else can
work until then.
<!-- devcoach:end -->

Do not run any other devcoach operation and do not deliver a lesson in this turn.
