# devcoach — Claude Code plugin, the flavour with no MCP server

The same coaching as the devcoach plugin, wired another way: no MCP server starts. The hooks
pace the lessons, and Claude Code runs devcoach's operations as shell commands,
`devcoach-cli api <operation>`: the command in this plugin's `bin/`, which Claude Code puts on
its shell tool's PATH. `/devcoach-cli:setup` builds your profile, `/devcoach-cli:ui` opens the
web dashboard, `/devcoach-cli:course` starts a step-by-step course, and `/devcoach-cli:doctor`
says why a lesson does or does not arrive.

Claude Code asks before it runs a shell command no rule allows. The devcoach skill pre-approves
`devcoach-cli api` for the turn that loads it. For the other calls (the first setup, a lesson
declined at once, your answer under a lesson, opening a course) `/devcoach-cli:setup` offers one
rule, `Bash(devcoach-cli api *)`, for `permissions.allow` in `~/.claude/settings.json`. It covers
every coaching operation, deleting a lesson included, and no other command. Say yes and confirm
the command it runs; `devcoach-cli allow-api --remove` takes the rule back.

Enable one devcoach plugin at a time: with `devcoach` on as well, every turn is counted twice
and the agent is told two ways to reach devcoach.

**Maintainers:** this folder is built, never edited: `node scripts/build-plugin.mjs --flavour
cli` lays `plugin-flavours/cli/` over `plugin/`, adds the self-contained bundle and writes the
skill and the slash commands for this flavour (`scripts/lib/plugin-flavours.mjs`).
