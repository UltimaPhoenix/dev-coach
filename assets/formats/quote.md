# Lesson format: quote

The card is ONE markdown blockquote, so a rail runs down the whole lesson and sets it apart
from your reply. **Every line of the card starts with `>`** — blank lines (a bare `>`) and the
lines of a code block included; a line without it breaks the rail in two.

````
> `🎓 devcoach` · [topic] · [junior|mid|senior]
>
> **[Lesson title]**
>
> [Body: 3–6 paragraphs. Concise, practical, a code example if useful.
> Explain the WHY. Connect it to the task just completed.]
>
> ```ts
> // a code block lives inside the quote too: every line behind "> "
> ```
>
> 💡 **Senior tip:** [One sentence a senior would say to a junior on this topic]
````

The header is the label `` `🎓 devcoach` `` (in backticks), the topic id and the level,
lowercase. Bold, inline code, links, lists and fenced code all work inside the quote.

A code block names its language on the opening fence, as `ts` does above: the language its
text is written in (` ```bash `, ` ```sql `, ` ```yaml ` for a Compose file). That name is
what gets the code coloured. Only what is not code (program output, a diagram) keeps a bare
fence.

The feedback line goes after one blank line, OUTSIDE the quote.
