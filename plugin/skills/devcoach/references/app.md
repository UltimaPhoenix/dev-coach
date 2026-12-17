# Your own devcoach app

Read this when the user asks for a devcoach app ("make me a devcoach app", "I want devcoach on
my desktop", "put my lessons in the menu bar", `/devcoach:app`) or asks to change the one they
have. **Experimental**: it depends on the Claude desktop app and on a platform contract that is
still moving.

The app is the user's own: an artifact in their Claude account that they install as a desktop
app from the Claude desktop app. It shows their lessons, their knowledge and their courses,
lets them star a lesson and say whether it landed, and has Claude inside: a panel to ask about
their lessons, and a form that has a new course written. It is a client of this devcoach: it
reads and writes through devcoach's tools, and keeps nothing itself.

It is user-initiated. Never offer it unprompted, and never build it inside a cued turn.

## 1. What it needs

Check these first, and stop with one line when one is missing:

- **The Claude desktop app, with devcoach connected in it** as a local MCP server (the
  devcoach extension, or the entry `devcoach install` writes). A page reaches a local server
  only inside that app, and only for the artifact's owner. That is why each user builds their
  own app, and why one cannot be handed to somebody else. You cannot see that app from a
  terminal session: say that it is needed, and that `devcoach doctor` has a *Claude Desktop*
  section.
- **A way to publish an artifact from this session** and to declare what its page may use. If
  you have none, say so: *"I can't publish an artifact from here. Ask me in the Claude desktop
  app."* The one exception: the user asks you to prepare the page for them to publish
  elsewhere. Then call `create_app`, copy its file into their folder as `index.html`, and give them
  the declaration of step 3 and the hand-over of step 4.

## 2. Say what it is, then wait for a yes

Publishing is an upload, and the app asks Claude on the user's account. One message, in these
terms, before anything is built:

> *I'll publish the app's page to your Claude account, private to you. **The page's code is
> uploaded to claude.ai; your lessons are not**: the app reads them from devcoach on this
> machine each time it opens. When you ask the coach inside the app, your question and the
> lessons it looks at go to Claude, on your account. Build it?*

No yes, no app.

## 3. Build it

1. **Call `create_app`** with what the user asked for, and nothing where they did not say: `views`
   (`today`, `lessons`, `knowledge`, `courses`), `ask` (the chat panel), `courses` (the new-course
   form), `menu_bar`, `icon`, `server`. Fewer tabs does not mean no Claude: `ask` and `courses` stay
   on unless the user says to leave Claude out. It writes the page, configured, on this machine and
   returns its `path`.
   - `server` is the name devcoach has **in the Claude desktop app**: `devcoach`, unless the user
     gave it another there (the devcoach extension and `devcoach install` both call it `devcoach`; a
     character outside `A-Za-z0-9_-` becomes `_`). The plugin's own server name in Claude Code is
     not it.
   - `icon` is `auto`: it follows the system's theme. An installed app has one picture, which the page
     changes while it runs; after a change of theme the Mac's Dock shows the new one the next time the
     app opens. `black` or `white` when
     the user wants the same one always.
2. **Publish that file as it is**, title `devcoach`. Do not retype it, shorten it or improve it: its
   design, its icons and its calls are devcoach's, tested together. Give the path to a tool that
   publishes from disk, or copy the file where you publish from; in a chat with a sandbox, bring it
   over with the tool that copies files from the user's device, and check its size against `bytes`.
   If nothing can reach it, say so and stop: **a page written by hand is not this app.**
3. **Declare what the page may use.** The whole declaration is the one `create_app` returns, this one:

   ```json
   {
     "desktop": {},
     "sample": {},
     "ui": { "claims": "all" },
     "mcp": {
       "servers": [
         {
           "server": "host:devcoach",
           "tools": [
             "get_lessons",
             "get_profile",
             "get_courses",
             "get_stats",
             "get_settings",
             "get_skill",
             "star_lesson",
             "submit_feedback",
             "open_ui",
             "update_settings",
             "create_course",
             "save_course_document",
             "add_course_step"
           ]
         }
       ]
     }
   }
   ```

   `sample` is left out when both `ask` and `courses` are off. Add no tool to the list (§5).
   Before you publish and declare, read what the platform says today about pages and about
   `desktop`, `mcp` and `sample`: its rules are its own, and newer than this file.
4. **Hand it over** in a few lines: the link; *open it in the Claude desktop app and choose
   **Install as app*** (the artifact's menu, or the button in the page); the app asks once to
   use devcoach, and asks again when they press *Show in the menu bar* and the first time
   it asks Claude; a click that changes something (a star, an answer to a lesson, a new
   course) may ask for a confirmation in the app.

## 4. Changing it later

"Add a streak to my devcoach app", "show only this project's lessons", "make it Italian": find
their app among their artifacts, read it, and edit that page. It is theirs to reshape, within
these rules:

- Keep the config block, the manifest tag and the comment that states the contract.
- A new view reads through the tools of §5. What they do not return, the app cannot show: say
  so instead of inventing it.
- Everything that comes from devcoach or from Claude goes into the page as text. Lesson
  markdown goes through the sanitizer the template already has: an imported lesson is someone
  else's words.
- Words on screen live in the template's `T` object: translate there.
- No `full-access` permission, unless the user asks for it by name and you have told them it
  lets the app run programs and change files on their computer. Nothing devcoach offers
  needs it.
- Every new published version asks the user for its permissions again: say so.
- A tool added to the page is added to the declaration too, and only from the second row of §5.

## 5. The contract: what an app may call

| | Tools |
|---|---|
| **The template uses** | reads: `get_lessons`, `get_profile`, `get_courses`, `get_stats`, `get_settings`, `get_skill` · on a click: `star_lesson`, `submit_feedback`, `open_ui`, `update_settings` (its settings page), `create_course`, `save_course_document`, `add_course_step` |
| **May be added when the user asks** | `update_course_progress` (tick a step off), `add_topic` |
| **Never from an app** | `log_lesson`, `skip_lesson`, `complete_onboarding`, `update_knowledge`: they are the coach's own, they move the lesson pacing or rewrite the profile · `delete_lesson`, `remove_topic`, `remove_group`, `import_lesson`, `stop_ui`: the dashboard and the chat do these |

What the reads answer:

- `get_lessons({limit: 0})`: a JSON array, newest first. Each lesson has `id`, `timestamp` (on
  the user's clock: its date is the user's date, never convert it), `topic_id`, `level`,
  `title`, `summary`, `body` (markdown), `starred`, `feedback` (`know`, `understood`,
  `dont_know` or null), `imported`, `shared_by`. Filters: `search`, `starred`, `feedback`,
  `imported`, `period`.
- `get_profile`: `knowledge` (`topic`, `confidence` 0–10) and `groups` (`name`, `topics`).
- `get_courses`: `courses`, each with `id`, `title`, `goal`, `status` and `steps` (`position`,
  `title`, `kind`, `status`).
- `get_stats`: `total_lessons`, `lessons_today`, `lessons_this_week`, `imported_lessons`,
  `weakest_topics`, `strongest_topics`.
- `get_settings`: `language`, `lesson_format`, the pacing settings.

Three rules that hold whatever the app becomes:

- **A course is read in the dashboard.** Its document is HTML a model wrote; devcoach serves
  it in a sandboxed frame. An app never renders it: it calls `open_ui` with `course_id` and
  `open: true`.
- **Claude is asked on a click, and changes nothing by itself.** The chat's tools read. A new
  course goes through the form: Claude plans it and writes its document (the document
  contract is §4 of `references/course.md`, which the app gets from `get_skill`), the page
  stores it with `create_course`, `save_course_document` and `add_course_step`, then asks
  whether to open it.
- **No reminder the user did not ask for.** The menu bar item shows what is there. An app
  that nags is the opposite of the coach.
