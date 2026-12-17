# devcoach — Gemini CLI extension

Install: unzip the `devcoach-gemini-extension-<version>.zip` release asset, then
`gemini extensions install <folder>`. Docs: https://ultimaphoenix.github.io/dev-coach/install/gemini-cli

**Maintainers:** this folder holds the extension's tracked files and is not a whole extension by
itself: `npm run gemini:zip` adds the self-contained bundle (`dist/bin.js` + `assets/`) and
writes the extension to `dist-gemini/devcoach/`. `skills/devcoach/` and the version stamp in
this folder are **synced mirrors** — the source of truth is `assets/` and the root
`package.json`. Never edit them here; run `npm run plugin:sync` instead.
`tests/gemini-extension.test.ts` fails CI on any drift.
