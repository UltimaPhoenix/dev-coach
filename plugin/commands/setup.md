---
description: Check that devcoach is running and set up (or redo) your coaching profile
argument-hint: "[redo]"
allowed-tools: Bash(node:*), mcp__plugin_devcoach_devcoach__get_onboarding, mcp__devcoach__get_onboarding, mcp__plugin_devcoach_devcoach__complete_onboarding, mcp__devcoach__complete_onboarding, mcp__plugin_devcoach_devcoach__preview_deep_scan, mcp__devcoach__preview_deep_scan, mcp__plugin_devcoach_devcoach__get_profile, mcp__devcoach__get_profile, mcp__plugin_devcoach_devcoach__get_diagnostics, mcp__devcoach__get_diagnostics
---

Each operation named below is the devcoach tool of the same name: run it by calling that tool with the arguments given.

Set up devcoach, in this order, stopping at the first step that fails:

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
3. **Profile.** Run `get_onboarding`.
   - `knowledge_ready` or `notebook_ready` is false, or $ARGUMENTS is `redo`: follow the devcoach
     skill's `references/onboarding.md` exactly (the choice of mode is the user's — ask, lead
     with Automatic), save with `complete_onboarding`, write the notebook, show the summary.
   - both true and no `redo`: say devcoach is set up (topic count from `get_profile`), that
     lessons arrive on their own as the user works, and that `/devcoach:setup redo` rebuilds the
     profile from scratch. Do not start onboarding again.

Do not deliver a lesson in this turn. Do nothing else.
