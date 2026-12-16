---
allowed-tools: Bash(devcoach api *)
---
- **Each operation is the shell command `devcoach api <operation>`**, run on its own (no `&&`,
  no pipe, no path in front: the permission covers this name). Its arguments are ONE JSON object in single quotes: to call
  `get_lessons({search: "sqlite"})`, run `devcoach api get_lessons '{"search": "sqlite"}'`;
  with no arguments, just `devcoach api get_briefing`.
- **Between the single quotes the shell touches nothing**: backticks, `$`, `"`, fenced code and
  line breaks stay as JSON writes them (`\n`, `\"`, `\\`). **Only an apostrophe ends them, so
  the JSON holds no bare `'`.** In prose write the typographic one (`it’s`, `the query’s
  shape`), which the shell ignores; one that code needs is written `'\''` (`'x'` →
  `'\''x'\''`). No heredoc and no `echo |`: a brace beside a quote outside single quotes gets
  the command refused.
- **A command refused or broken before `devcoach` answers** (no JSON came back) had a bare
  apostrophe: fix that character and send the same JSON again. Never reword a lesson, or drop
  its code, to get it through.
- **Its answer is the one JSON object it prints.** `{"ok":true,"result":…}`: the fields this
  skill reads (`reply_check`, `compat`, `lesson_format`, …) are fields of `result`.
  `{"ok":false,"error":"…"}`: the call failed, and `error` says what to do next.
- **Where this skill names an operation without spelling its arguments out**,
  `devcoach api --json <operation>` prints its schema: read it before the call, not after a
  failed one.
- **A call is silent, like the rest of the flow**: never tell the user about a command, its
  JSON or its outcome.
