- **Each operation is a devcoach tool of the same name.** To call
  `get_lessons({search: "sqlite"})`, call the `get_lessons` tool with those arguments. Where
  this skill names an operation without spelling its arguments out, the tool's schema has them.
- **Its answer is the tool's result.** The fields this skill reads (`reply_check`, `compat`,
  `lesson_format`, …) are fields of that result. A call that fails comes back as an error
  (`isError`) whose message says what to do next.
- **Read state through the tools, never through `devcoach://` resources**: tool names resolve
  in every client, a resource read needs the server's client-specific name. Only on an older
  server that lacks a `get_…` tool, read the resource of the same name instead (`get_briefing`
  → `devcoach://briefing`, `get_onboarding` → `devcoach://onboarding`, `get_profile` →
  `devcoach://profile`).
