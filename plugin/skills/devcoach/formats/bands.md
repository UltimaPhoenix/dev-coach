# Lesson format: bands

The card is plain markdown between two band headings (never `> ` blockquotes in this format):

```
### ──────── 🎓 devcoach ────────
**[Lesson title]** · [Category] · [Junior|Mid|Senior]

[Body: 3–6 paragraphs. Concise, practical, code example if useful.
Explain the WHY. Connect it to the task just completed.]

💡 *Senior tip:* [One sentence a senior would say to a junior on this topic]
### ──────── [topic] · [level] ────────
```

Bands are `###` headings of box-drawing dashes (`─`, U+2500) around a centered title,
~34 chars wide, top and bottom matching.

A code example is a fenced block that names its language on the opening fence: the language
its text is written in (` ```ts `, ` ```bash `, ` ```yaml ` for a Compose file). That name is
what gets the code coloured. Only what is not code (program output, a diagram) keeps a bare
fence.

The feedback line goes DIRECTLY BENEATH the closing band.
