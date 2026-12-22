---
description: Start (or continue) a step-by-step course from a lesson you couldn't follow, or on any concept
argument-hint: "[last | a few words of the lesson's title | a concept] [continue]"
allowed-tools: mcp__plugin_devcoach_devcoach__create_course, mcp__devcoach__create_course, mcp__plugin_devcoach_devcoach__add_course_step, mcp__devcoach__add_course_step, mcp__plugin_devcoach_devcoach__update_course_progress, mcp__devcoach__update_course_progress, mcp__plugin_devcoach_devcoach__get_courses, mcp__devcoach__get_courses, mcp__plugin_devcoach_devcoach__get_lessons, mcp__devcoach__get_lessons, mcp__plugin_devcoach_devcoach__get_briefing, mcp__devcoach__get_briefing, mcp__plugin_devcoach_devcoach__submit_feedback, mcp__devcoach__submit_feedback, mcp__plugin_devcoach_devcoach__open_ui, mcp__devcoach__open_ui
---

Each operation named below is the devcoach tool of the same name: run it by calling that tool with the arguments given.

Run a devcoach course, following the devcoach skill's `references/course.md` exactly. Resolve the
seed from $ARGUMENTS: `continue` → `get_courses` with `status: "active"`, say where it stands and
open it (`open_ui` with `course_id` and `open: true`, then the link) — none active but some
`abandoned` → offer those as choices (title · progress) plus "No", and resume only the one
picked (`update_course_progress` with `course_id` and `status: "active"`), then open it the same
way; empty or `last` → the newest lesson marked couldn't-follow (`get_lessons` with `feedback: "dont_know"`, `limit: 1`), else the
newest lesson; anything else → first look for a lesson it describes (`get_lessons` with `search` on its 2–3 most
specific words, `limit: 5`): one match is the seed, several are offered as choices plus "none — a
free concept", none means a free concept with no seed lesson; if a course already exists for that
seed (`get_courses`), ask first whether to continue (resume, when it is abandoned), redo or keep
both. Read `get_briefing` once, then explore the prerequisites ONE question per message — offered as Yes / Roughly / No choices
when the client has a question UI — until you reach something the user knows, run `create_course`
with the chain, write the single HTML document at the returned `document_path` with your file
tools (self-contained, one step shown at a time with a side step menu, code in the seed's
language, no external URLs, no fetch, no forms) and register each section with `add_course_step`.
Then hand the course over. If the user already said what they want next, do that at once without
asking (open it: `open_ui` with `course_id` and `open: true`, then the link it returns; here in the
chat: teach step 1 now — their choice stands, do not ask them to open it instead). If they did
not, do NOT start teaching it on your own: ask ONE Yes / No question, whether to open the course
now. Yes → `open_ui` with `course_id` and `open: true`, then the link. No → open nothing and say it is saved. After either answer tell them how to open it from
now on, with `how_to_open` from `create_course` exactly as returned. After a no, one way per line:
what to say (`prompt`), what to type (`slash_command`; `terminal`, in a terminal), the links
(`page`, live once the dashboard runs; `file`). After a yes the link is already there, so ONE
line: `prompt` and `terminal`. Then say in ONE line that the course can also be taken here in the
chat if they ask for it ("teach it here"), and that you do not recommend it: the live examples and
the checks only run in the page. Keep that closing to a few lines: no recap of the steps or the
prerequisites, never the answer to a check. Only if this session has an Artifact tool you can
call, offer once to publish a copy as a Claude artifact, saying it uploads to claude.ai.
Teach one step per message only when the user asks for the chat, marking progress with
`update_course_progress`; a check whose answer is a pick is asked as choices, one whose answer must
be typed as text. When the course is completed, if it grew from a lesson, offer once (Yes / No) to
mark it understood with `submit_feedback`. Do nothing else.
