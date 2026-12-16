// What there is to cover: which area, with which agent, on which system, with which models.
// Add an agent, a system or an area here and COVERAGE.md shows it as "never".

/** The systems, by their process.platform name. */
export const SYSTEMS = { darwin: "macOS", win32: "Windows", linux: "Linux" };

const CODE_ONLY = ["code", "package", "limits", "install"];

/** The agents, and what cannot exist in each: the table shows "–" there, not a hole. */
export const AGENTS = {
  "code-only": { name: "Code only", only: CODE_ONLY },
  "claude-code": { name: "Claude Code", without: [...CODE_ONLY, "card", "dashboard"] },
  "claude-desktop": {
    name: "Claude Desktop",
    without: [...CODE_ONLY, "hooks", "lesson", "decline", "off", "maps"],
  },
  "gemini-cli": { name: "Gemini CLI", without: [...CODE_ONLY, "card", "app", "dashboard"] },
  "codex-cli": { name: "Codex CLI", without: [...CODE_ONLY, "card", "app", "dashboard"] },
};

/** The areas: one row of the table each. */
export const AREAS = {
  code: "Lint, types, tests, code coverage",
  package: "The package installed from scratch",
  limits: "Edge cases and configuration changes",
  install: "Install, switch variant, restore",
  server: "The server starts and answers",
  hooks: "Hooks: when they ask and when they stay silent",
  lesson: "A cued lesson: saved, and shown as saved",
  decline: "Nothing to teach: declined, and not asked again",
  request: "A lesson the user asks for",
  off: "Cues off: silence",
  maps: "A map all at 10, a map all at 1",
  formats: "Card formats and language",
  "first-run": "First run: profile and notebook",
  course: "A course: created, and opened or not",
  doctor: "Diagnosis",
  permissions: "Without permission rules",
  card: "The card drawn by the client",
  app: "The user's own desktop app",
  dashboard: "The dashboard, opened by the client",
};

/**
 * The models, and what each is for. Start from the smallest: a skill that is clear to it is clear
 * to all, and it costs less. A larger one is for a release, or to judge the quality of a lesson
 * and not only whether the steps are right.
 */
export const MODELS = {
  haiku: "every round",
  sonnet: "before a release: the base and courses groups",
  opus: "when the text of the skill changes",
};
