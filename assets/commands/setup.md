---
description: Check that devcoach is running and set up (or redo) your coaching profile
argument-hint: "[redo]"
<!-- devcoach:only mcp -->
tools: Bash(node:*)
<!-- devcoach:end -->
operations: get_onboarding, complete_onboarding, preview_deep_scan, get_profile, get_diagnostics
---

<!-- devcoach:transport -->

Set up devcoach, in this order, stopping at the first step that fails:

<!-- devcoach:only mcp -->
1. **Server.** If no devcoach tool (`get_onboarding`, …) is available in this session, the
   MCP server is not connected, and nothing else can work until it is. Run
   `node "${CLAUDE_PLUGIN_ROOT}/dist/bin.js" doctor` with the Bash tool (if that path does not
   exist because the variable was left unexpanded, use the newest
   `~/.claude/plugins/cache/*/devcoach/*/dist/bin.js` instead) and read its first lines.
   - `node` not found, or one sentence saying this Node is older than 24: show the user that
     reason, verbatim, and say devcoach needs Node 24 or newer on the PATH Claude Code was
     started with. Stop.
   - Otherwise the runtime is fine: tell the user to run `/mcp`, reconnect
     `plugin:devcoach:devcoach` (or restart Claude Code), then run `/devcoach:setup` again;
     `/devcoach:doctor` shows the whole diagnosis. Stop.
<!-- devcoach:end -->
<!-- devcoach:only cli -->
1. **Command.** Step 2 is the first devcoach command of this session. If the shell cannot start
   it (`node` not found), or it prints one sentence saying this Node is older than 24, show the
   user that reason, verbatim: devcoach needs Node 24 or newer on the PATH Claude Code was
   started with. Stop. `/devcoach:doctor` shows the whole diagnosis.
2. **Permission.** Run `get_diagnostics`. A line saying `permission rule` is there already: go on.
   `no permission rule` means that outside a lesson Claude Code stops each devcoach command to ask.
   Ask ONE yes/no question: *"Let Claude Code run `devcoach api` without asking? It covers every
   coaching operation, deleting a lesson included, and no other command."*
   - yes → run `devcoach allow-api` and show the line it prints. Claude Code asks the user to
     confirm that command: it is their approval, so never work around a refusal.
   - no → go on; `/devcoach:setup` offers it again.
<!-- devcoach:end -->
3. **Profile.** Run `get_onboarding`.
   - `knowledge_ready` or `notebook_ready` is false, or $ARGUMENTS is `redo`: follow the devcoach
     skill's `references/onboarding.md` exactly (the choice of mode is the user's — ask, lead
     with Automatic), save with `complete_onboarding`, write the notebook, show the summary.
   - both true and no `redo`: say devcoach is set up (topic count from `get_profile`), that
     lessons arrive on their own as the user works, and that `/devcoach:setup redo` rebuilds the
     profile from scratch. Do not start onboarding again.

Do not deliver a lesson in this turn. Do nothing else.
