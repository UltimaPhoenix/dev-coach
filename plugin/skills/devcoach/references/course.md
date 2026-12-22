# Courses — a step-by-step path from what the user knows to what they couldn't follow

A course is the answer to ❌ *couldn't follow*: instead of another lesson at the same
height, a path that starts where the user actually stands. It is **user-initiated**
("explain this properly", "teach me X step by step", "start a course", `/devcoach:course`,
or a *yes* to the one offer you make after a ❌). The course itself is ONE rich,
self-contained HTML document that **you write with your file tools** at the path
`create_course` returns — never pasted into the chat.

**The document is where the course is read.** You prepare it in chat (the seed, the
prerequisite questions), write it, and then **hand it over** (§5): the user follows it there,
at their own pace — in the dashboard, which keeps the progress — and you teach it in chat
only when they ask for that (§6) or ask for help with a step. Finishing the document is never
the cue to start teaching it.

Never start a course inside a cued turn: resolve the cue first (`log_lesson` or
`skip_lesson`, the hard rules), then begin on the user's next message. Lesson cues keep
coming while a course is active — a course lasts days, and the user works on other things
meanwhile — so one can land on a course turn (a prerequisite question, the hand-over, a step
taught in chat).
There the course is the teaching: answer that cue with `skip_lesson` (reason: a course turn)
and go on with the course, never a lesson card in the middle of it. A user who wants no cue
at all until the course is over sets `nudge_in_course` to `pause` (`update_settings`). Finish
a course, or set it `abandoned`, rather than leaving it hanging. Abandoned is set aside, not
lost: its steps are kept, and it comes back when the user asks (§5, *Coming back*). When you
set one `abandoned` at the user's word, say so in the same line (*"say **resume my course**
to take it up again"*).

**Ask with choices when the answer is a pick; ask in text when the answer must be typed.**
In a client with a question UI (AskUserQuestion in Claude Code) every yes / no / roughly
question, every "which of these" and every offer is presented as selectable options — the
user should never have to type *yes*. A question whose answer is a snippet's output, a value
or an explanation stays free text. Without a question UI (Gemini CLI, Codex CLI) use the
text form with the options in parentheses.

**The course's language.** Before the first question, read `get_briefing` once (reuse it if
this context already has it). Its `language` set → the whole course in that language, as its
`instructions` say: the questions, the `title` and `goal` of `create_course`, the document
(`<html lang>` = its tag) and what you say about it in chat. `null` → the language the user
writes in.

## 1. Seed

- From a lesson: the one the user points at — by id, or **by description**: run
  `get_lessons({search, limit: 5})` with the 2–3 most specific words of what they said
  (`search` covers title, topic, summary and body). One match → it is the seed; say so in
  one line (*"Seed: **HTMX and redirects** · Sep 19"*). Several → offer them as choices
  (title · date · feedback icon) plus a last *"None of these — a free concept"*. None → a
  free concept. No argument at all → the newest `get_lessons({feedback: "dont_know", limit: 1})`,
  else the newest lesson.
- **A course may already exist for that seed**: check `get_courses({lesson_id})` (or, for a
  free concept, a course with the same title in `get_courses()`, active or abandoned). If one
  does, ask before anything else, as choices: **Continue it** (an active one — resume at its
  first `todo` step; an `abandoned` one is offered as **Resume it**: set it `active` again, then
  as in §5, *Coming back*), **Redo it** (set it `abandoned` if it is not, then create a fresh
  one), **Keep both** (a second course, the id gets a `-2` suffix), **Cancel**. Never
  overwrite a course document without this question.
- Keep the lesson's `topic_id`; its `task_context` and git metadata come back from
  `create_course` as `seed_context` — draw examples from that work.
- From a free concept ("teach me logarithms"): pick a `topic_id` as for a lesson.
- **From an invitation** (someone shared a course: `import_course` answered, and the user said
  *yes* to starting it): the seed is the invitation's `lesson.id` when it has one, else a free
  concept on its `course.topic_id`. Its `course.title` and `course.goal` are the target — the
  question the course answers — not a plan: the chain, the steps and the depth come from THIS
  user's answers and profile, exactly as for any course, and `create_course` takes the title
  and the goal in the course's language. Nothing of the sender's course came with it, so there
  is nothing to reuse; mention the sender once, when you reflect the chain back. With no lesson
  there is no `lesson_id` and nothing to say of one. With neither a goal nor a lesson, first
  ask, alone in its message, what the user wants to be able to do at the end: that is the goal.
- From that briefing, the profile's confidence on the topic sets the depth of every step, and
  a tracked topic at confidence ≥ 6 is a floor the exploration never digs below.

## 2. Explore the prerequisites — one question per message

Build the chain **top-down**, from the target concept toward the ground the user stands
on, asking ONE question per message and waiting for the answer:

> To explain **logarithms** I first need **powers**. Do you know what 2³ means?

Offer the three answers as choices — **Yes** ("I can explain it") · **Roughly** ("seen it,
a refresher would help") · **No** ("new to me") — or, without a question UI, end the line
with *(yes / no / roughly)*.

- *yes* → stop: that concept is the floor. *roughly* → treat as known but plan a short
  refresher as step 1. *no* → go one level down ("to explain powers I need multiplication…").
- Stop at the first *yes*, at a profile topic with confidence ≥ 6, or at depth 5 — a
  chain longer than that is two courses; say so and start with the lower one.
- Keep it to one question per message, no lecturing between questions, no "great!".
- Record the chain as `[{concept, known}]` top-down, then reflect it back in one line:
  *"So: sums ✓ → multiplication ✗ → powers ✗ → logarithms ✗. I'll start from multiplication."*

## 3. Plan and create

- 3–7 steps, **bottom-up** from the first known concept to the target; each step = one idea
  that fits in working memory — a step the reader finishes in a few minutes beats a
  complete one. Kinds: `concept` (the idea), `example` (worked, from the user's own work
  when `seed_context` allows), `practice` (try it), `check` (a question with a reveal).
- **Always give the `goal`**: one sentence, what the user will be able to do at the end. You know
  it best now, and it stays on the course: it is what the course is shared by, so it names the
  subject, never the user's project. A course with no `lesson_id` is refused without one.
- `create_course({title, topic_id, goal, lesson_id?, prerequisites})`. Its result carries
  `course_dir`, `document_path` and `seed_context`.

## 4. Write the document

ONE file at `document_path`, then `add_course_step` per section in order
(`anchor` = the section id). The viewer serves the file inside a sandboxed frame with a
strict CSP, and the same file must read well opened on its own — so the contract:

**Self-contained.** Inline `<style>` and inline `<script>` only. **No external URLs** (no CDN,
fonts, images from the web), **no `fetch`/XHR**, **no `<form>`** (buttons with click handlers
instead), **no `alert`/`confirm`/`prompt`**, no `target="_blank"` links out. Anything outside
this fails silently in the viewer.

**One step at a time.** A left **step menu** (`<nav class="steps">`: numbered entries, the
current one highlighted) and a content pane that shows **exactly one `<section id="step-N">`**;
under 900 px the menu becomes a strip above the content. Routing by `location.hash`
(`#step-N`, no hash → step 1): on `hashchange` show that section, scroll to the top. Every
section ends with *← Previous · Next →* buttons and the line *"Stuck on this step? Ask your
agent — it can explain it another way."* Mark `:root[data-embedded] nav.steps { display: none }`:
the dashboard injects `data-embedded`, has its own step list, makes the canvas transparent,
lifts the `max-width` of `.course`, `section` and `header.intro` to use the width it has, and
sets `data-theme` from its own light/dark toggle — so keep those class names and the
`data-theme` selectors.

**Each section**, in order: **Goal** (one line) → **The idea** (short, one concept, an analogy
where it helps) → **Worked example** → **Try it** (see the ladder below) → **Check yourself**
(one question, a *Reveal* button; the reveal says what each wrong answer usually means). Depth
from the user's confidence band on the topic; vocabulary introduced before use. Quiz options
have the same length and no formatting hint — the wording carries no clue.

**Try it — a ladder by language.** The code is in the **seed's language** (the lesson's
`categories` / `seed_context`: Java, C#, Rust, Go, Python, Swift, Kotlin, SQL…) and is never
translated into JS just to make it runnable:

1. JS, TS-as-JS, HTML, CSS, regex, SQL-in-JS → an **editable box that really runs**:
   `new Function(code)` inside `try/catch` (the viewer's CSP allows eval), errors rendered
   into the page, output captured through a local `log()` — never `console` alone.
2. Any other language → the snippet stays read-only, highlighted when the highlighter knows
   the language (the list is below), and the interaction is one of: a **JS simulation of the
   concept** (toggles and buttons driving a model of the semantics — labelled *simulation*,
   never a fake "Run"), **predict the output** (typed or picked, then Reveal), **fill the
   blank**, or **spot the bug** (3–4 candidates). No button may pretend to execute Java, Rust
   or Go.

**Code and highlighting.** Every snippet is a `<pre><code class="language-…">`: the `<code>`
inside the `<pre>`, the class on the `<code>`, and `&`, `<`, `>` escaped in its text. The class
names the language the text is written in, not the tool or the file: a Compose file or a CI
workflow is `language-yaml`. The highlighter knows `bash c cpp csharp css diff dockerfile go
graphql ini java javascript json kotlin less lua makefile markdown objectivec perl php
powershell python r ruby rust scss shell sql swift typescript vbnet wasm xml yaml` and the usual
short forms (`js ts py sh yml html toml kt cs rb rs md docker pwsh`). A language outside that list stays plain: keep its own name on
the class (`language-hcl`) and never borrow another language's name to get colours. Never
leave a snippet without a class: its language is then guessed, and the guess can be wrong
(output and transcripts take `nohighlight`, below). The document carries ONE placeholder,
before your own script:

```html
<script data-devcoach="highlighter"></script>
```

devcoach fills it when you register steps, in a document that shows code (a course without
code never carries the library; leave the placeholder in anyway) — with highlight.js (BSD-3-Clause, the licence text
travels in the block), the stylesheet that colours it, and the call that highlights every
`pre code`. The library then lives inside the file, so the course is highlighted opened from
disk and as an artifact, not only in the dashboard.

- **Never write, paste or load a highlighter yourself**, and never colour code by hand with
  `<span>`s: write plain escaped text and the language class.
- Colours are tokens with defaults matched to the palette: `--syn-keyword --syn-string
  --syn-comment --syn-number --syn-title --syn-type --syn-attr --syn-meta`. Define them in your
  token blocks only to retune them, each at 4.5:1 or better on `--code-bg`.
- `class="nohighlight"` on a `<code>` keeps it plain: terminal transcripts, program output. An
  editable `<textarea>` is never highlighted.
- Once filled, the file holds the library (about 120 KB on a few very long lines). Change the
  document with **targeted edits**; do not rewrite it whole and do not quote the block. If a
  rewrite is unavoidable, write the empty placeholder again: it is refilled on the next
  `add_course_step` or `update_course_progress`.

**Design — conform to the dashboard, do not copy it.** One measure (~68ch), generous spacing,
quiet Tufte-like typography, light + dark. Every colour is a **token** on `:root`; nothing is
hard-coded further down (no stray `#fff` on a button, no grey typed by hand in a rule):

- **Neutrals are the dashboard's** — `--bg --panel --text --muted --line --code-bg`, with the
  values of the skeleton. They are what makes an embedded course sit on the dashboard's canvas
  without a seam (embedded, the viewer sets these six itself, so keep the names).
- **The accent is yours** — the brand teal of the skeleton by default, or ONE accent that suits
  the subject (Rust's orange, Swift's orange-red, a database blue…), as long as `--accent` reads
  at 4.5:1 or better on `--panel` in both modes and `--on-accent` reads on `--accent`.
- `--ok` / `--warn` keep their meaning (right / wrong, safe / dangerous). Colours inside a
  diagram or an illustration are free.

It must also pass as a Claude artifact page: `<title>` is a 2–4 word name (the long title is
the `<h1>`), dark tokens are set under `@media (prefers-color-scheme: dark)` guarded by
`:root:not([data-theme="light"])` and again under `:root[data-theme="dark"]`, `body` has an
explicit background, 16 px side gutters at phone width, no horizontal page scroll.

**Theme switch.** Opened on its own (the file, the artifact) the document follows the OS until
the reader uses its switch: a `<button class="theme-switch">` in the step menu that sets
`data-theme` on the root to `dark` or `light`, shows the **current** scheme, carries an
`aria-label` saying what a click does, and remembers the choice with `localStorage` inside
`try/catch` (storage is unavailable in a sandboxed open — the switch must still work for the
visit). Embedded in the dashboard the switch is hidden and the stored choice is NOT applied:
the dashboard's own toggle drives `data-theme` there.

Skeleton (adapt, keep the ids, the class names and the token names):

```html
<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Node error events</title>
<style>
  :root { --bg:#f9fafb; --panel:#ffffff; --text:#111827; --muted:#6b7280; --line:#e5e7eb; --code-bg:#f3f4f6; --accent:#0f766e; --accent-soft:#f0fdfa; --on-accent:#ffffff; --ok:#047857; --ok-soft:#d1fae5; --warn:#be123c; --warn-soft:#ffe4e6; --log-bg:#1e1f22; --log-text:#dfe1e5; }
  @media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) { --bg:#1e1f22; --panel:#2b2d30; --text:#dfe1e5; --muted:#9da0a8; --line:#43454a; --code-bg:#1e1f22; --accent:#5eead4; --accent-soft:#134e4a; --on-accent:#0b2b28; --ok:#5fad65; --ok-soft:#1f3a24; --warn:#f97583; --warn-soft:#4a1f26; --log-bg:#18191b; --log-text:#dfe1e5; } }
  :root[data-theme="dark"] { --bg:#1e1f22; --panel:#2b2d30; --text:#dfe1e5; --muted:#9da0a8; --line:#43454a; --code-bg:#1e1f22; --accent:#5eead4; --accent-soft:#134e4a; --on-accent:#0b2b28; --ok:#5fad65; --ok-soft:#1f3a24; --warn:#f97583; --warn-soft:#4a1f26; --log-bg:#18191b; --log-text:#dfe1e5; }
  body { margin:0; background:var(--bg); color:var(--text); font:16px/1.6 system-ui, sans-serif; }
  .course { display:grid; grid-template-columns:16rem minmax(0,1fr); gap:24px; max-width:1100px; margin:0 auto; padding:24px 16px; }
  nav.steps { position:sticky; top:16px; align-self:start; } nav.steps a { display:block; padding:6px 10px; border-radius:8px; color:var(--muted); text-decoration:none; }
  nav.steps a.current { background:var(--accent-soft); color:var(--accent); }
  .theme-switch { margin-top:12px; background:transparent; color:var(--muted); border:1px solid var(--line); border-radius:8px; padding:4px 10px; cursor:pointer; }
  :root[data-embedded] nav.steps, :root[data-embedded] .theme-switch { display:none } :root[data-embedded] .course { grid-template-columns:minmax(0,1fr); }
  section { display:none; max-width:68ch; background:var(--panel); border:1px solid var(--line); border-radius:12px; padding:22px 24px; } section.current { display:block; }
  button.primary { background:var(--accent); color:var(--on-accent); border:1px solid var(--accent); }
  @media (max-width: 900px) { .course { grid-template-columns:minmax(0,1fr); } nav.steps { position:static; display:flex; flex-wrap:wrap; gap:4px; } }
  /* .goal, .try, .check, .pager … — tokens only */
</style></head><body>
<div class="course">
  <nav class="steps"><a href="#step-1">1 · Sums</a><a href="#step-2">2 · Powers</a>
    <button class="theme-switch" type="button"></button></nav>
  <main>
    <section id="step-1"><h2>1 · Sums</h2><p class="goal">…</p> …
      <pre><code class="language-js">const total = [1, 2, 3].reduce((a, b) =&gt; a + b, 0);</code></pre>
      <div class="check">…<button>Reveal</button></div>
      <div class="pager"><a href="#step-1">← Previous</a><a href="#step-2">Next →</a></div>
      <p class="ask">Stuck on this step? Ask your agent — it can explain it another way.</p></section>
    <section id="step-2">…</section>
  </main>
</div>
<script data-devcoach="highlighter"></script>
<script>
  // show one section: on load + hashchange, toggle .current on the section and its nav link, scrollTo(0,0)
  // reveal buttons; the live examples (new Function inside try/catch) or the simulations
  // theme switch — standalone only; embedded, the dashboard sets data-theme:
  (function () {
    var root = document.documentElement, btn = document.querySelector(".theme-switch"), KEY = "course-theme";
    var isDark = function () {
      var t = root.getAttribute("data-theme");
      return t ? t === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
    };
    var paint = function () {
      btn.textContent = isDark() ? "🌙 Dark" : "☀️ Light";
      btn.setAttribute("aria-label", isDark() ? "Dark theme — switch to light" : "Light theme — switch to dark");
    };
    if (window.parent === window) {
      try { var saved = localStorage.getItem(KEY); if (saved === "dark" || saved === "light") root.setAttribute("data-theme", saved); } catch (e) {}
    }
    btn.addEventListener("click", function () {
      var next = isDark() ? "light" : "dark";
      root.setAttribute("data-theme", next);
      try { localStorage.setItem(KEY, next); } catch (e) {}
      paint();
    });
    matchMedia("(prefers-color-scheme: dark)").addEventListener("change", paint);
    paint();
  })();
</script></body></html>
```

## 5. Hand over — open it now, or not

When the last `add_course_step` returns, the course is ready and the user has not seen a line
of it. **Do not start teaching on your own**: no summary of step 1, no check question, no
"let's begin". The document already holds every step in full — the idea, the worked example,
the live *Try it*, the check with its reveal — and a question asked in chat at this point is
about a page nobody has opened.

**The user already said what they want** — in the request that started the course, or since
("…and open it when it is ready", "not now, I'll read it tonight", "then take me through it
here") → no question: do that at once (open it → *Yes* below; not now → *No* below; the chat →
step 1 now, as in §6).

**Otherwise ask ONE question**, as a Yes / No choice (the text form without a question UI):
*"**<title>** is ready — N steps. Open it now?"*

- **Yes** → `open_ui({course_id, open: true})`: it starts the dashboard when none is running,
  opens the course's page in the browser on the first step still to do, and returns its `url`
  (no `url` in the answer = an older devcoach: the link is `<its address>/courses/<course id>`).
  Reply with that link — always: the browser may not have come up — and say that a step is
  ticked off there with *✓ Mark done*.
- **No** → open nothing and start nothing. Say the course is saved.

**After either answer, the tip: how to open the course from now on.** `create_course` returned
it as `how_to_open` — relay the commands and the links exactly as they are there, since they
depend on how devcoach is installed (no `how_to_open` = an older devcoach: give the prompt and
the file, `file://` + `document_path`):

- **what to say** — `prompt`, *open my course*, in the user's language: you open it;
- **what to type** — `slash_command` when it is not null, and `terminal` in a terminal: it
  starts the dashboard, and the course is then at `page`, under **Courses**;
- **the file** — `file`, as a link: it opens on its own in any browser, and keeps no progress.

After a *No* that is the whole answer, one way per line. After a *Yes* the link is already
there, so one line is enough: *"Next time: say **open my course**, or run `<terminal>` in a
terminal."*

**Then say that the chat is possible, and that you do not recommend it** — one line, in both
answers: *"You can also take it here in the chat, one step per message — say **teach it
here** — but I don't recommend it: the live examples and the checks only run in the page."*
The user must know the option exists; it is never offered as an equal choice and never started
unasked. That line is for a user who has not chosen: one who asked for the chat gets the chat
(§6), and is not asked to open the course instead.

Give a link wherever one exists. End with *"Stuck on a step? Tell me which one."* and stop
there. The whole closing is a few lines — the title, how many steps, the link or the ways in,
the line about the chat: no recap of the prerequisites or of what each step holds, **never the
answer to a check**, no step, no lesson.

**Coming back** ("continue the course", "open my course", `/devcoach:course continue`):
`get_courses({status: "active"})`, say where it stands in one line (*"**<title>** · 2 of 5
done · next: 3 · Powers"*) and open it as in *Yes* — they asked for it. "Continue here", "in
the chat" → §6.

**None active, one set aside**: `get_courses({status: "abandoned"})`. The user set it aside, so
never resume it silently: say there is no course in progress and offer the abandoned ones as
choices — title · progress (*"Powers · 2 of 5 done"*), newest first, at most three — and a last
**No**. A pick → `update_course_progress({course_id, status: "active"})` (resume): its steps
are as the user left them, so go on as above, from its first `todo` step; one that comes back
`completed` (no `todo` step left) is closed as in §7. **No** → nothing changes. The user
already named it ("resume the logarithms course", "take up the course I dropped") → that is
the yes: resume it and open it, without the question.

### 5b. A copy as an artifact — an offer, with the disclosure

Publishing is the one moment course content **leaves the machine**: the Artifact tool uploads
a copy of the document to claude.ai, under the user's account. The offer must say so — a
"private" link describes who can open it, not where the file lives.

**Only when this session has an Artifact tool you can call** (not sure → it has none, and you
say nothing about artifacts), offer ONCE, as the last line of the hand-over's closing message,
in these terms:

> *Publish this course as a Claude artifact too? That **uploads a copy to claude.ai** — it
> leaves this machine. Only you can open it until you share the link.*

- A course usually carries the user's own work (examples come from `seed_context`: project and
  repository names, file paths, snippets, the bug that started it). When this one does, name
  what it contains **in the same line** — *"It mentions lolcoach and the hang you
  debugged."* — so the yes is an informed one. Never publish without that yes.
- **Yes** → publish `document_path` as it is (`icon: "course"`, `description` = the goal) and
  reply with the link in one line. An artifact keeps no progress. **No**, no answer, or no
  Artifact tool → nothing, and do not ask again.
- The local file stays the course; the artifact is a copy for sharing. The user can ask for it
  any time ("publish the course as an artifact") — the same disclosure applies each time, and
  to every republish after an edit. devcoach stores nothing about the artifact, so it cannot
  delete it either: if asked to take it down, use the Artifact tool or point the user to their
  artifacts on claude.ai.

## 6. In the chat — one step per message, when the user asks for it

Teach in chat only when the user asks for it: before the course was written ("…then take me
through it here") or later ("take me through it here", "teach me step 3"). It is the second
choice — the chat carries the idea and the check, the live examples run only in the page — so
the first step you teach here opens with one line saying so and how to switch: *"The page is
the better place for this — say **open my course** whenever you want it."* Once, not at every
step. Before each step read the progress (`get_courses({course_id})`): steps may have been
ticked off in the dashboard since your last message. Teach the first `todo` one.

For each step: 4–8 lines of the idea in your own words, the pointer *"The whole step, with its
live example, is step N of the document"*, then the step's check question. Then wait. A course
stays in the language it was written in: if the `language` setting changed since, teach the
remaining steps in the document's language.

Classify the check before asking: a **pick** (the order of N lines, yes/no, which of 3–4
candidates, spot the bug) is offered as choices with a last *"Not sure"*; a **typed** answer
(write the output, name the value, explain why) is asked as text. The re-check after a miss
follows the same rule.

- Correct → `update_course_progress({course_id, position, status: "done"})` and the next
  step in the next message.
- Wrong or unsure → re-explain from a different angle (a new example, a smaller piece);
  never advance silently. Two misses → offer to split the step: add the new `<section>` to
  the document right after the current one (update the nav and the pagers) and register it
  with `add_course_step({…, after: <current position>})` so the order matches.
- "skip" → `status: "skipped"` and move on. "stop" / "later" → leave it `active`; it
  resumes as in §5, *Coming back*.

**A question about a step** — the user follows the course in the document and gets stuck ("I
don't get step 3", a pasted output, "why does the example print that?"): answer that question,
from another angle or with a smaller example, and stop there; they go back to the document. It
does not switch the course to the chat, and it marks nothing: a step is done when the user
says so or ticks it off. A second question on the same step → offer to split it, as above.

**In a new session you no longer hold the document.** Read only the section you need: search
the file for `<section id="<anchor>"` and read from that line. Never the whole file — the
filled highlighter block is about 120 KB on a few lines.

## 7. Finish

A course completes itself when its last step is done or skipped — marked by you in chat, or by
the user in the dashboard, where you are not there to see it. Close it when you do see it: at
once in the chat, otherwise the next time the course comes up and `get_courses` shows it
`completed`. Two lines: what the user can now do, and where the document lives. If the course
grew from a ❌ lesson that is still marked couldn't-follow, offer ONCE, as a **Yes / No**
choice: *"Want me to mark that lesson as understood now?"* → `submit_feedback({lesson_id, feedback:
"understood"})` only on a yes. Offer nothing else — no star, no share, no new lesson.
