---
description: Import a lesson someone shared (code, link, URL or .devcoach.md text), or a course invitation
argument-hint: <devcoach:lesson or devcoach:course code | share link | URL | pasted card | path to .devcoach.md>
allowed-tools: mcp__plugin_devcoach_devcoach__import_lesson, mcp__devcoach__import_lesson, mcp__plugin_devcoach_devcoach__add_topic, mcp__devcoach__add_topic, mcp__plugin_devcoach_devcoach__import_course, mcp__devcoach__import_course
---

Each operation named below is the devcoach tool of the same name: run it by calling that tool with the arguments given.

Import a shared devcoach lesson. Run `import_lesson` with `payload` set to $ARGUMENTS
**verbatim** — a `devcoach:lesson:1:…` code, a share link, a URL, or the whole pasted card. If
$ARGUMENTS is a path to a `.devcoach.md` file, read the file and pass its contents instead. Reply
in one line as its `reply_check` says: the title, who shared it, and that it joined the coaching
log without counting against the daily limit; "already in your log" for a duplicate. If
`topic_tracked` is false, offer to track the topic with `add_topic` — only on confirmation. Relay
errors as they are (damaged code, too large, only public URLs). A course invitation — a
`devcoach:course:1:…` code, or a link holding one — goes to `import_course` with the same
verbatim `payload` instead: it creates no course; reply as its `reply_check` says (who invites
them to which course, the starting lesson now in their log) and ask ONE yes/no question, start
it now? A yes continues with the devcoach skill's `references/course.md`, from an invitation:
the prerequisite questions first, one per message. Do nothing else.
