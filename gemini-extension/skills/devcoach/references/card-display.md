# When devcoach displays the lesson card itself

Some chat clients (Claude Desktop is one) let devcoach draw the lesson card. There, the moment
`log_lesson` returns, the user sees the card under that tool call, in their lesson format: its
label, the title, the body and the tip. The briefing says so with `lesson_format.shown_by` =
`devcoach`, and so does `log_lesson`'s result (`card_shown: true`).

In such a client:

- **Do NOT write the card.** No header, no title, no body, no tip, in any format: the user would
  read the same lesson twice.
- Call `log_lesson` exactly as always: `body` is the clean prose plus the 💡 tip. What you pass
  is what the user reads, so it matters as much as ever. A code block in it is fenced and names
  its language on the opening fence (` ```ts `, ` ```yaml `), as in any lesson.
- After it returns, your whole message about the lesson is the feedback line, alone:
  "Did that land? ✅ knew it (y) · 💡 understood (u) · ❌ couldn't follow (n)"
- Everything else is unchanged: one lesson at a time, feedback through `submit_feedback`, a
  declined cue is a `skip_lesson` call.

If `log_lesson` answers without `card_shown: true`, the card was not displayed: write it
yourself, as the last message, in the lesson format.
