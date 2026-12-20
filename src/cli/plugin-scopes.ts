// The devcoach plugins Claude Code has on for ONE project. A plugin can be enabled for the user
// (`~/.claude/settings.json`: every project), for a project (`<project>/.claude/settings.json`,
// shared with the team) or for one person in one project (`.claude/settings.local.json`).
// `devcoach install` and `devcoach doctor` read the user's file, so a plugin enabled for a project
// only was invisible to them: install wired the user's Claude Code beside it, and in that project
// both sets of hooks then fired; doctor said nothing was set up and advised that same install.
//
// No folder is searched: Claude Code records every install in `installed_plugins.json` with its
// scope and, for the two project scopes, the project's folder. Those folders are the only ones
// looked at, and in each only the two settings files that say whether the plugin is on.
import { readFileSync } from "node:fs";
import { join } from "node:path";

/** A plugin a project turns on by its own settings. */
export interface ProjectPlugin {
  /** The plugin, as `enabledPlugins` names it: `devcoach@ultimaphoenix`. */
  id: string;
  /** The project's folder, as Claude Code recorded it. */
  folder: string;
  /** Where Claude Code put the plugin for that project, and the version it recorded. */
  installPath: string | null;
  version: string | null;
}

interface InstallRecord {
  scope?: unknown;
  projectPath?: unknown;
  installPath?: unknown;
  version?: unknown;
}

type Enabled = Record<string, unknown>;

/** `enabledPlugins` of one settings file; nothing for a file that is missing or not JSON. */
function enabledIn(path: string): Enabled {
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as { enabledPlugins?: unknown } | null;
    const enabled = parsed?.enabledPlugins;
    return enabled && typeof enabled === "object" ? (enabled as Enabled) : {};
  } catch {
    return {};
  }
}

const text = (value: unknown): string | null => (typeof value === "string" ? value : null);

/**
 * The plugins among `installed` (the parsed `installed_plugins.json`) that `wanted` names and
 * that a project's own settings enable. The local file is read last and wins, as in Claude Code:
 * a project that enables a plugin and a person who turns it off there have it off. `enabled`
 * reads one settings file (the tests give their own).
 */
export function projectPlugins(
  installed: unknown,
  wanted: (id: string) => boolean,
  enabled: (path: string) => Enabled = enabledIn,
): ProjectPlugin[] {
  const plugins = (installed as { plugins?: unknown } | null)?.plugins;
  if (!plugins || typeof plugins !== "object") return [];
  const found: ProjectPlugin[] = [];
  for (const [id, value] of Object.entries(plugins as Record<string, unknown>)) {
    if (!wanted(id)) continue;
    const records = (Array.isArray(value) ? value : [value]) as (InstallRecord | null)[];
    const byFolder = new Map<string, InstallRecord[]>();
    for (const record of records) {
      const folder = text(record?.projectPath);
      if (!record || !folder || (record.scope !== "project" && record.scope !== "local")) continue;
      byFolder.set(folder, [...(byFolder.get(folder) ?? []), record]);
    }
    for (const [folder, inFolder] of byFolder) {
      const settings = join(folder, ".claude");
      const merged = {
        ...enabled(join(settings, "settings.json")),
        ...enabled(join(settings, "settings.local.json")),
      };
      if (merged[id] !== true) continue;
      // the person's own install in that project is the closer one
      const record = inFolder.find((one) => one.scope === "local") ?? inFolder[0];
      found.push({
        id,
        folder,
        installPath: text(record?.installPath),
        version: text(record?.version),
      });
    }
  }
  return found.sort((a, b) => a.folder.localeCompare(b.folder) || a.id.localeCompare(b.id));
}
