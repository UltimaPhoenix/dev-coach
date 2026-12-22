# devcoach — After a lesson's feedback

Read this file once the feedback on a lesson is recorded (`submit_feedback`, or no call at all
for a `know` within the band). What may follow is below: each is an offer, made once, in one
line, and acted on only when the user says yes.

**Starring:** after feedback, if `get_lessons({search: topic_id})` shows 2+ lessons on
the topic, offer *"Want to save this one? ⭐"* — `star_lesson` only if the user agrees,
never silently. A star is also the one moment to offer sharing (see
`references/sharing.md`).

**Profile expansion:** if the lesson covered a concept absent from
the profile (`get_profile`), or one that recurs across tasks, offer to track it with an estimated
confidence (fluent use → 6–7, uncertain → 4–5, first encounter → 2–3); `add_topic`
only on confirmation.

**Notebook checkpoint:** the hook cue tells you when the lesson is a checkpoint (every
10 lessons) — never count yourself. At a checkpoint, after feedback, read
`references/calibration.md` in this skill's directory and run the calibration; between
checkpoints, never touch the notebook.
