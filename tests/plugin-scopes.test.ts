import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { projectPlugins } from "../src/cli/plugin-scopes";

const BETA = "devcoach@ultimaphoenix-beta";
const devcoach = (id: string): boolean => id.startsWith("devcoach");

/** What `installed_plugins.json` holds for one plugin id. */
const installedAs = (id: string, ...records: object[]) => ({
  version: 2,
  plugins: { [id]: records },
});

/** A reader of settings files held in memory: path → its `enabledPlugins`. */
const settingsOf = (files: Record<string, Record<string, unknown>>) => (path: string) =>
  files[path] ?? {};

describe("the plugins a project turns on by its own settings", () => {
  const api = "/work/api";
  const shared = join(api, ".claude", "settings.json");
  const own = join(api, ".claude", "settings.local.json");
  const record = (scope: string, version = "2.14.0") => ({
    scope,
    projectPath: api,
    installPath: `/cache/${scope}/${version}`,
    version,
  });

  it("a plugin installed for the project and enabled in its shared settings", () => {
    expect(
      projectPlugins(
        installedAs(BETA, record("project")),
        devcoach,
        settingsOf({ [shared]: { [BETA]: true } }),
      ),
    ).toEqual([{ id: BETA, folder: api, installPath: "/cache/project/2.14.0", version: "2.14.0" }]);
  });

  it("a plugin one person installed in the project, enabled in its local settings", () => {
    const found = projectPlugins(
      installedAs(BETA, record("local", "2.13.0")),
      devcoach,
      settingsOf({ [own]: { [BETA]: true } }),
    );
    expect(found).toEqual([
      { id: BETA, folder: api, installPath: "/cache/local/2.13.0", version: "2.13.0" },
    ]);
  });

  it("the local file wins: a person who turned it off there has it off", () => {
    expect(
      projectPlugins(
        installedAs(BETA, record("project")),
        devcoach,
        settingsOf({ [shared]: { [BETA]: true }, [own]: { [BETA]: false } }),
      ),
    ).toEqual([]);
  });

  it("installed for both scopes of one project: one plugin there, the person's own install", () => {
    const found = projectPlugins(
      installedAs(BETA, record("project", "2.13.0"), record("local", "2.14.0")),
      devcoach,
      settingsOf({ [shared]: { [BETA]: true } }),
    );
    expect(found).toHaveLength(1);
    expect(found[0]?.installPath).toBe("/cache/local/2.14.0");
  });

  it("installed and not enabled, or enabled by a value that is not true: not on", () => {
    const installed = installedAs(BETA, record("project"));
    expect(projectPlugins(installed, devcoach, settingsOf({}))).toEqual([]);
    expect(
      projectPlugins(installed, devcoach, settingsOf({ [shared]: { [BETA]: "yes" } })),
    ).toEqual([]);
  });

  it("the user's install is no project's, and another plugin is not asked about", () => {
    const user = installedAs(BETA, {
      scope: "user",
      installPath: "/cache/user",
      version: "2.14.0",
    });
    expect(projectPlugins(user, devcoach, settingsOf({ [shared]: { [BETA]: true } }))).toEqual([]);
    const other = installedAs("linter@tools", record("project"));
    expect(
      projectPlugins(other, devcoach, settingsOf({ [shared]: { "linter@tools": true } })),
    ).toEqual([]);
  });

  it("several projects come sorted by folder, each read from its own files", () => {
    const web = "/work/web";
    const found = projectPlugins(
      installedAs(BETA, { ...record("local"), projectPath: web }, record("project")),
      devcoach,
      settingsOf({
        [shared]: { [BETA]: true },
        [join(web, ".claude", "settings.local.json")]: { [BETA]: true },
      }),
    );
    expect(found.map((plugin) => plugin.folder)).toEqual([api, web]);
  });

  it("an older record shape (one object, no array) and records with holes are read as they are", () => {
    const one = { version: 1, plugins: { [BETA]: record("project") } };
    expect(projectPlugins(one, devcoach, settingsOf({ [shared]: { [BETA]: true } }))).toHaveLength(
      1,
    );
    const holes = installedAs(
      BETA,
      null as unknown as object,
      { scope: "project" },
      {
        scope: "project",
        projectPath: api,
      },
    );
    expect(projectPlugins(holes, devcoach, settingsOf({ [shared]: { [BETA]: true } }))).toEqual([
      { id: BETA, folder: api, installPath: null, version: null },
    ]);
  });

  it("a file that is not what it should be finds nothing, and never throws", () => {
    for (const bad of [null, undefined, "text", 3, {}, { plugins: null }, { plugins: "x" }])
      expect(projectPlugins(bad, devcoach, settingsOf({}))).toEqual([]);
  });

  it("reads the real files: a missing folder, a file that is not JSON, enabledPlugins that is no object", () => {
    const folder = mkdtempSync(join(tmpdir(), "dc-scopes-"));
    const installed = installedAs(BETA, { scope: "project", projectPath: folder });
    // no .claude folder at all
    expect(projectPlugins(installed, devcoach)).toEqual([]);
    mkdirSync(join(folder, ".claude"));
    writeFileSync(join(folder, ".claude", "settings.json"), "{ not json");
    expect(projectPlugins(installed, devcoach)).toEqual([]);
    writeFileSync(join(folder, ".claude", "settings.json"), JSON.stringify({ enabledPlugins: 7 }));
    expect(projectPlugins(installed, devcoach)).toEqual([]);
    writeFileSync(
      join(folder, ".claude", "settings.json"),
      JSON.stringify({ enabledPlugins: { [BETA]: true } }),
    );
    expect(projectPlugins(installed, devcoach).map((plugin) => plugin.folder)).toEqual([folder]);
    // the person's own file turns it off again
    writeFileSync(
      join(folder, ".claude", "settings.local.json"),
      JSON.stringify({ enabledPlugins: { [BETA]: false } }),
    );
    expect(projectPlugins(installed, devcoach)).toEqual([]);
  });
});
