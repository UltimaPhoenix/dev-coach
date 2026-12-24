# devcoach — Sharing lessons and courses

Read this file before the first share or import of a session — when the user wants to hand a
lesson to someone ("share this / the last lesson", "share the one about X as a link / file"),
to invite someone to a course ("share my course on X"), hands you a lesson or an invitation
they were given (a `devcoach:lesson:` or `devcoach:course:` code, a share link, a URL, a
`.devcoach.md` file), or asks to see a lesson someone shared with them. Sharing is
**user-initiated**: the only time you bring it up yourself is the single offer after a star.
A share or an import the user asked for is an ordinary reply, not a lesson: no card of your
own and no feedback line, only what its `reply_check` asks for.

Route by intent:

```
share this / the last lesson / the one about X   →  Share (below)
share / send my course on X                      →  Share a course (below)
import this / a pasted code, link, URL or file   →  Import (below)
a devcoach:course: code, or a link holding one   →  Import a course invitation (below)
show me / read me the lesson X shared            →  Show a shared lesson (below)
just starred a lesson                            →  The one offer (below)
```

## Share

1. **Pick the lesson.** "This" / "the last" = the lesson you delivered in this session if there
   is one, else `get_lessons({limit: 1, imported: false})`. "The one about X" =
   `get_lessons({search: X})`; with 2+ matches, list title + date and ask — never guess.
2. **Pick the transport.** Default `text` (chat, issues, mail — the card plus one
   `devcoach:lesson:1:…` line). `link` when they say link / URL or the receiver may not have
   devcoach yet (the page explains, shows the lesson and installs). `file` when they say file, PR,
   wiki or `.devcoach.md`.
3. **Context and name.** `include_context: true` only when they say so ("with context", "where it
   happened") — project, branch, commit and task; a local folder path never travels either way.
   The sender name is the `share_name` setting, then git `user.name`; "anonymously" →
   `shared_by: ""`. If they spell a different name, pass it as `shared_by` and offer **once** to
   remember it (`update_settings({key: "share_name", value})`) — never persist it silently.
4. **Call `share_lesson`** and reply exactly as its `reply_check` says: `text` → the card as
   markdown, then the code line inside a fenced code block, character for character (never wrap,
   truncate, paraphrase or split it); `link` → the link on its own line; `file` → write `markdown`
   to `filename` (in the workspace unless they named a path) with your file tool and confirm the
   path. Say once what travelled: only the lesson, or lesson + context.

## Import

1. Hand `import_lesson({payload})` **exactly what the user gave you** — the code, the whole copied
   card, the link, a URL, the contents of a `.devcoach.md`, or a lessons JSON export. If they name a
   file path, read the file and pass its contents. Never retype or "clean up" a code.
2. Reply in one line per its `reply_check`:
   - `inserted: 1` → title, who shared it, and that it joined the coaching log (feedback works as
     usual; it never counts against the daily limit).
   - `duplicated: 1` → "already in your log as `<id>`" — a normal outcome, not an error.
   - `topic_tracked: false` → offer to track the topic with `add_topic` (fluent use → 6–7,
     uncertain → 4–5, first encounter → 2–3); only on confirmation.
   - a failed call → relay its message (damaged or incomplete code, too large, newer devcoach,
     only public URLs) and suggest the fix it implies — usually "copy the whole text again".
3. Do not deliver a lesson in the same turn and do not add the feedback line: an import is an
   ordinary reply.

## Share a course — an invitation, never the course

A course is written for one person: its page is pitched at their level, after their answers to
the prerequisite questions. So it travels as an **invitation**: what it is about — the title,
the topic, the goal — and the lesson it started from, when it has one. The other person's own coach writes their
own course from that. The course page, its steps, the progress and the answers to the
prerequisite questions never travel (those answers say what the user did not know).

1. **Pick the course.** `get_courses` — by title words when they name one ("my course on
   caching"); with 2+ matches list them and ask, never guess.
2. **Transport.** `text` (default: the invitation plus one `devcoach:course:1:…` line) or `link`
   (the same share page as a lesson, which shows the invitation). There is no file for a course.
3. **The lesson it started from** travels by default, as a lesson share without context
   (never the project, the branch or a path). "Just the goal", "without the lesson" →
   `include_lesson: false`. The sender name follows the lesson rules (step 3 of Share).
   A title, a goal or a lesson can itself name the user's own work (a project, a client): when
   one does, say so in one line and ask before you share it.
4. **Something must say what the course is for**: its goal or its lesson. A course can have
   neither (it started from a concept and nobody wrote its goal, or its lesson was deleted), and
   "just the goal" needs a goal: `share_course` then refuses. Give the course its goal, once:
   - Write ONE sentence on what the course teaches somebody to do, from its title, topic and
     steps (`get_courses`; read its document only when those do not say enough). It names the
     subject, never the user's progress, answers or project.
   - Show it and ask for a yes or a correction, as a choice when the client has a question UI.
     Only then save it: `update_course_progress({course_id, goal})`. Then share.
   - It stays on the course, so the dashboard and the terminal can share it from then on. They
     send the user here with *"write a goal for my course X and share it"*: do exactly this. A
     course that already has a goal keeps it unless the user asks to change it.
5. **Call `share_course({course_id, transport?, include_lesson?, shared_by?})`** and reply as its
   `reply_check` says: the text verbatim with the code line in a fenced block, or the link on its
   own line. Then ONE line on what travelled, as the `reply_check` lists it (no word of a lesson
   when `lesson_included` is false), and what did not: the course page, its steps, the progress, the
   answers.

## Import a course invitation

1. Hand `import_course({payload})` **exactly what the user gave you**, as for a lesson. A
   `devcoach:course:` code (or a link whose `#` holds one) is never a lesson: `import_lesson`
   refuses it and points here.
2. **Nothing is created.** The lesson the course starts from (when the invitation has one)
   joins the log as a shared lesson; the answer carries the title, the topic and the goal.
   Never write the course on arrival and never copy anything from the sender's course: there is
   nothing to copy.
3. Reply as its `reply_check` says: two lines (who invites them to which course and its goal;
   the starting lesson is in their log now — an invitation without a lesson saved nothing, so
   say nothing of one), then ONE yes/no question — *start this course
   now?* — as a choice when the client has a question UI. **Yes** → the course flow,
   `references/course.md` §1 *From an invitation*: the prerequisite questions come first, one
   per message, and the course is written for this user. When it says neither a goal nor a lesson,
   ask what they want to be able to do before anything else. **No** → say they can start it any time
   by handing you the invitation again; nothing else.
4. A failed call → relay its message (damaged or incomplete, too large, newer devcoach) and
   suggest the fix — usually "copy the whole text again".

## Show a shared lesson

"Show me what Ada shared", "read me the lesson I imported", "the lesson about X someone sent":
`get_lessons({shared_by: "Ada"})` when a sender is named (exact name; `search` also matches the
sender), else `get_lessons({imported: true, search: …})` — ask if 2+ match — then render it as a normal card —
the quoted `🎓 devcoach` header with topic · level, the title, then the body as stored, its 💡 tip included when it has one — **without**
`log_lesson` and **without** the "Did that land?" line. It is already in their log, taught by
someone else; it costs nothing on the rate limit. Record feedback only if they volunteer it
("I knew this" → `submit_feedback({lesson_id, feedback: "know"})`).

## The one offer

Right after a `star_lesson` succeeds — and only then — offer once, in one short line:
*"Want to hand this one to a teammate? ↗ (text, link or file)"*. A yes runs the Share flow on
that lesson; a no, or no reply, drops it for good. Never offer on delivery, on feedback, on an
import, or twice for the same lesson.

## Never

- Reflow, abbreviate or reconstruct a `devcoach:lesson:` or `devcoach:course:` code — any
  changed character breaks it.
- Share a course's page, steps, progress or prerequisite answers in any form — not as an
  artifact link, not retold in the message: a course travels as `share_course`'s invitation.
- Import anything the user did not hand you, or fetch a URL they did not paste.
- Include context or a name the user did not ask for.
- Mention the rate limit unless they ask why an imported lesson "did not count".
