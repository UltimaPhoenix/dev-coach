# devcoach — Review & rebuild flows

Read this file when the user asks to review or rebuild their coaching setup:
"review my notebook", "review my profile", "rebuild my notebook", "refresh my
profile from my projects", "any new tech I should track?". These flows are
**incremental and non-destructive** — the only destructive path is a full redo,
which lives in `references/onboarding.md`.

Route by intent:

```
review my profile / notebook      →  Review (below)
update my notebook                →  Update (below)
rebuild / refresh my notebook     →  Rebuild notebook (below)
new tech to track?                →  New tech check (below)
redo onboarding / reset topics    →  references/onboarding.md, Steps 1–4 (confirm first — it wipes)
```

## Review

1. Call `get_briefing` — one silent call returns the profile, the taught
   topics, the notebook, and its `notebook_path`.
2. Walk the user through the profile **grouped, not topic-by-topic**: show each
   group with its topics and confidences, and ask what looks wrong. Apply
   changes as they come: `update_knowledge` (confidence), `add_topic` /
   `remove_topic` (membership).
3. Then show the notebook section by section (Observations, Recurring patterns,
   Recommended focus, Open hypotheses). Ask what is stale or wrong. Fold the
   edits into a revised full markdown and save it with ONE direct Write to
   `notebook_path` (from step 1) at the end — never one write per edit.
4. Close with the New tech check below.

## Update

Call `get_briefing({notebook_update: true})`: its `notebook_update` then has the lessons since the
last update, and in `instructions` how to do it (the text of `references/calibration.md`), even
when no update is due. Follow them, then tell the user in a few lines what changed in the notebook
and in the profile, or that the file could not be saved. No lessons since → say so, with the date
in `last_update`. Null → there is no notebook yet: the notebook-composition part of Step 4 in
`references/onboarding.md`.

## Rebuild notebook

Re-derive the notebook from real data; the knowledge map is untouched.

1. Call `get_onboarding` — `detected_projects` carries the history-wide
   evidence: per-project stacks, activity volume and recency, and auto-memory
   excerpts (and its `notebook_path`). Call `get_briefing` for the
   current notebook and profile, and `get_lessons({period: "all"})` for
   feedback history (`dont_know` lessons are open gaps).
2. Compose a fresh notebook (structure in `references/onboarding.md`'s notebook
   composition section): cite real cross-project observations — project
   names, stacks, what recurs, what the memories reveal about how the user
   works. Preserve prior notes that are still true; drop the stale ones. Never
   quote prompt text — it is not in the data, by design.
3. Show the draft, adjust to taste, save with a direct Write to `notebook_path`.

## New tech check (keep the profile curated)

Compare `detected_stack` + `detected_projects` (from `get_onboarding`)
against the current profile:

- Candidate = a detected topic **absent from the profile** that appears in **2+
  scanned projects** or in the current project.
- Propose **at most 5** candidates, each with its evidence ("seen in discordbot
  and over-night-runner") and a suggested starting confidence (the detected
  value). Use the client's question UI; `add_topic` ONLY for the ones the user
  confirms — never add silently.
- Also surface retirement candidates: profile topics at confidence ≤ 3 that
  appear in **no** scanned project. Offer `remove_topic`; keeping them is fine.
- Nothing qualifies → say so in one line and stop. An overcrowded topic list
  dilutes lesson choice — fewer, real topics beat completeness.
- `get_onboarding` failing, or `detected_projects` empty → derive
  candidates from lesson history instead (`get_lessons`: recurring stacks in
  `task_context` that lack a matching topic), tell the user the evidence is
  history-only, and defer the retirement pass — never guess retirements
  without profile access.
