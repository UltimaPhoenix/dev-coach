# devcoach — What the user asks about their own record

Read this file when the user asks about their lessons, their level, their courses or the
dashboard. Each line is what they say and the operation that answers it. A query is an ordinary
reply: no lesson card of your own and no feedback line, unless the line says so.

- "What did I learn today/this week?" → `get_lessons({period: "today" | "week" | …})`
- "Show me lessons about X" → `get_lessons({category: X})` or `({search: keyword})`
- "How good am I at X?" / "Show my profile" → `get_profile` (a non-null `compat` in its answer:
  say the one line of the skill's step 1 first, then the profile, which still reads)
- "Coaching log" → `get_lessons({period: "all"})`
- "Lessons to revisit" / "the ones I couldn't follow" → `get_lessons({feedback: "dont_know"})`
- "My courses" → `get_courses` · "Continue the course" → `get_courses({status: "active"})`
  then `references/course.md` §5 (none active → the abandoned ones, offered, never resumed
  silently) · "Start a course on X" → `references/course.md` · "Open my course" →
  `open_ui({course_id, open: true})`; report the `url`
- "Share this / the last lesson" / "share the lesson about X" → `get_lessons` then
  `share_lesson({lesson_id})` (see `references/sharing.md`)
- "Import this lesson" / a pasted `devcoach:lesson:` code, link or URL →
  `import_lesson({payload})` verbatim
- "Share my course on X" → `get_courses` then `share_course({course_id})`; a pasted
  `devcoach:course:` code or link → `import_course({payload})` verbatim, then ONE question:
  start it now? (see `references/sharing.md`)
- "Make me a devcoach app" / "change my devcoach app" → `references/app.md`
- "Open the dashboard" → `open_ui` (optional `port`); report the URL
- "Close / stop the dashboard" → `stop_ui` (same `port`) — it stops whichever dashboard listens
  there, one you opened or one started from a terminal; if the user runs `devcoach ui` in their own
  terminal, Ctrl+C there stops it just as gracefully (in-flight requests finish)
- "Lessons shared with me" → `get_lessons({imported: true})`; "what did Ada send me" →
  `get_lessons({shared_by: "Ada"})` (exact sender name)
- "Show me the lesson X shared" → `get_lessons({shared_by: X, search})` → the card,
  without `log_lesson` or the feedback line (see `references/sharing.md`)
