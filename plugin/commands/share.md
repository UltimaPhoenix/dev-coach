---
description: Share a lesson as copyable text, a link or a .devcoach.md file, or invite someone to a course
argument-hint: [last | <lesson id> | about <topic> | course <id or title words>] [as link|file] [with context] [without lesson] [anonymously]
allowed-tools: mcp__plugin_devcoach_devcoach__share_lesson, mcp__devcoach__share_lesson, mcp__plugin_devcoach_devcoach__get_lessons, mcp__devcoach__get_lessons, mcp__plugin_devcoach_devcoach__share_course, mcp__devcoach__share_course, mcp__plugin_devcoach_devcoach__get_courses, mcp__devcoach__get_courses, mcp__plugin_devcoach_devcoach__update_course_progress, mcp__devcoach__update_course_progress
---

Each operation named below is the devcoach tool of the same name: run it by calling that tool with the arguments given.

Share one devcoach lesson. Resolve it from $ARGUMENTS: empty or `last` → the newest own lesson
(`get_lessons` with `limit: 1`, `imported: false`); a lesson id → that id; `about <topic>` →
`get_lessons` with `search` — if more than one matches, list title + date and ask which one.
Then run `share_lesson` with `lesson_id` and: `transport` = `link` for "as link", `file` for
"as file", otherwise `text`; `include_context: true` only for "with context"; `shared_by: ""` for
"anonymously". Reply exactly as its `reply_check` says (text: the card, then the
`devcoach:lesson:1:…` line in a fenced code block, verbatim; link: on its own line; file: write
`markdown` to `filename` and confirm the path). If $ARGUMENTS starts with `course`, it is a
course instead: find it with `get_courses` (an id, or title words — ask when several match),
then run `share_course` with `course_id`, `transport` = `link` for "as link" else `text`,
`include_lesson: false` for "without lesson", `shared_by: ""` for "anonymously" ("as file" and
"with context" do not apply to a course: say so). Refused because nothing says what the course is
for → write its goal in one sentence from its title, topic and steps, show it for a yes or a
correction, save it with `update_course_progress` (`course_id`, `goal`), then share. Reply as its `reply_check` says, then one line
on what travelled, as the `reply_check` lists it, never the
course page, its steps, the progress or the answers. Do nothing else.
