# devcoach — Dynamic calibration

The instructions of the briefing's `notebook_update`: devcoach decides when an update is due
(never count yourself). Run the five steps below once, in silence, then go back to what you
were doing.

## Step 1 — The window

`notebook_update.lessons` is the window: the user's lessons since the last update, newest first,
without their text. The same briefing has the knowledge map (`profile`), the notebook as it is
(`notebook`), its `notebook_path` and the clock (`time`). Fetch nothing else.

## Step 2 — Per-topic signal analysis

Group the lessons of the window by `topic_id`. For each topic that appeared, decide:

| Signal | Condition | Action |
|---|---|---|
| New topic | `topic_id` absent from `profile`, whatever the answers | `add_topic` — see Step 3 |
| Consistent mastery | At least one answer, all `know` or `understood`, no `dont_know` | `update_knowledge({topic, delta: +1})` if confidence < 9 |
| Persistent gap | 2+ lessons on same topic, any `dont_know` | `update_knowledge({topic, delta: -1})` if confidence > 1 |
| Recurring topic | 3+ lessons on same topic, mixed or no feedback | no confidence change — note in notebook |

Apply at most **one** `update_knowledge` call per topic per calibration run.
Never call `update_knowledge` on a topic with confidence 10 (already mastered).

## Step 3 — New topic discovery

For each lesson whose `topic_id` is not in `profile`:
- 2+ lessons share this `topic_id` in the window → `add_topic({topic: topic_id, confidence: 5})`,
  or `4` when Step 2 finds a persistent gap;
  assign it to the same group as the closest related existing topic, or `"Other"` if unclear.
- Only 1 lesson on this `topic_id` → note under **Open hypotheses** in the notebook; do not add yet.

## Step 4 — Update the coaching notebook

Merge findings into the relevant sections and write the complete
revised markdown directly to `notebook_path` (your own Write/Edit tool), overwriting the
file in one go:

- **Recurring patterns** — append any `topic_id` that appeared 3+ times, with its count
  and whether feedback was positive, negative, or absent.
- **Recommended focus** — replace or append topics that had 2+ `dont_know` in the window.
- **Open hypotheses** — add single-occurrence new topics not yet in the profile;
  remove hypotheses confirmed (topic added) or disproved (not seen in 20+ subsequent lessons).

Always update `_Last updated` to the briefing's `time.now`, the user's local time (you have
no clock of your own).
Never delete prior entries — integrate new observations alongside existing ones. The file is
read before every lesson: when it is longer than about 60 lines, shorten it by merging entries
that say the same thing.

## Step 5 — Change the profile

Only now, with the write's answer in hand: never send these calls together with the write. A
saved file is how devcoach knows that these lessons have been counted.

- Saved → make the `update_knowledge` and `add_topic` calls you decided on in Steps 2 and 3.
- Refused or failed → make none of them and go on without a word: devcoach hands you the same
  lessons another day.

---

Notebook observations can **raise or lower** the effective teaching angle
independently of the numeric score:

- "User absorbs theory but struggles to apply it" → favour worked examples over concepts
- "User tends to over-engineer" → anchor the lesson to concrete failure modes
- "Hypothesis: low confidence stems from bad early habits, not ignorance" → teach correction, not introduction
