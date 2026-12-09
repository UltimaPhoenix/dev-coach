# devcoach — Claude Code plugin

Install: `/plugin marketplace add UltimaPhoenix/claude-plugins-marketplace`, then `/plugin install devcoach@ultimaphoenix`.
Open the web dashboard any time with `/devcoach:ui`; `/devcoach:course` starts a step-by-step course;
`/devcoach:doctor` says why a lesson does or does not arrive.
Docs: https://ultimaphoenix.github.io/dev-coach/install/claude-code-plugin

**Maintainers:** this folder holds the plugin's tracked files and is not a whole plugin by
itself: `npm run plugin:build` adds the self-contained bundle (`dist/bin.js` + `assets/`) and
writes the plugin to `dist-plugin/devcoach/`, which `claude --plugin-dir` loads and the repo's
own `.claude-plugin/marketplace.json` points at (`/plugin marketplace add <this checkout>` →
`devcoach@devcoach`, the local-testing path, not the one users are pointed at).
`skills/devcoach/` and the version stamp in this folder are **synced mirrors** — the source of
truth is `assets/` and the root `package.json`. Never edit them here; run `npm run plugin:sync`
instead. `tests/plugin.test.ts` fails CI on any drift.
