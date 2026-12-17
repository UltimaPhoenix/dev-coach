import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import {
  commandOperations,
  composeCommand,
  readCommandSources,
} from "../scripts/lib/plugin-commands.mjs";
import { FLAVOURS, flavourNamed } from "../scripts/lib/plugin-flavours.mjs";
import { OPERATIONS } from "../src/api/operations";
import { HOOK_TOOLS } from "../src/mcp/hook-tools";
import { readSkill } from "../src/skill";

// Repo root = tests/ → ..  (these are static repo files, not runtime code).
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (...p: string[]) => readFileSync(join(root, ...p), "utf8");
const readJson = (...p: string[]) => JSON.parse(read(...p));

describe("claude code plugin packaging", () => {
  it("plugin manifest version matches package.json (run `npm run plugin:sync`)", () => {
    const pkg = readJson("package.json");
    const manifest = readJson("plugin", ".claude-plugin", "plugin.json");
    expect(manifest.name).toBe("devcoach");
    expect(manifest.version).toBe(pkg.version);
  });

  it("plugin manifest satisfies Claude Code's schema (`claude plugin validate`)", () => {
    const manifest = readJson("plugin", ".claude-plugin", "plugin.json");
    // `repository` must be a plain URL string. Up to v1.0.1 it was the npm-style {type, url}
    // object, which Claude Code's validator rejects — so every marketplace install failed with
    // "repository: Invalid input: expected string, received object". CI also runs the real
    // validator (--strict) so the next schema drift fails the build, not the install.
    expect(manifest.repository).toBe("https://github.com/UltimaPhoenix/dev-coach");
    expect(manifest.description).toEqual(expect.any(String));
    expect(manifest.author).toEqual({ name: "UltimaPhoenix", url: expect.any(String) });
    expect(manifest.homepage).toMatch(/^https:\/\//);
    expect(manifest.license).toEqual(expect.any(String));
    expect(manifest.keywords).toEqual(expect.arrayContaining(["mcp"]));
  });

  it("bundled skill dir is the skill of assets/, written for the MCP transport (single source of truth)", () => {
    // SKILL.md carries assets/transports/mcp.md in its slot (see tests/skill.test.ts).
    expect(read("plugin", "skills", "devcoach", "SKILL.md")).toBe(readSkill("mcp"));
    for (const ref of readdirSync(join(root, "assets", "references"))) {
      expect(read("plugin", "skills", "devcoach", "references", ref)).toBe(
        read("assets", "references", ref),
      );
    }
  });

  // The tracked plugin/ is not a whole plugin (the bundle is a build product), so the
  // self-marketplace points at the built one: it serves a checkout after `npm run plugin:build`.
  it("self-marketplace points at the built plugin", () => {
    const market = readJson(".claude-plugin", "marketplace.json");
    expect(market.name).toBe("devcoach");
    const entry = market.plugins.find((p: { name: string }) => p.name === "devcoach");
    expect(entry).toBeDefined();
    expect(entry.source).toBe("./dist-plugin/devcoach");
    // `claude plugin validate --strict` (run in CI) warns on a marketplace without one.
    expect(market.description).toEqual(expect.any(String));
  });

  it("self-marketplace entry mirrors plugin.json metadata + the marketplace-only fields", () => {
    const pkg = readJson("package.json");
    const manifest = readJson("plugin", ".claude-plugin", "plugin.json");
    const market = readJson(".claude-plugin", "marketplace.json");
    const entry = market.plugins.find((p: { name: string }) => p.name === "devcoach");
    expect(market.owner).toEqual({ name: "UltimaPhoenix", url: expect.stringMatching(/^https/) });
    // Pinned by `npm run plugin:sync` like every other manifest.
    expect(entry.version).toBe(pkg.version);
    // What Claude Code shows in the plugin browser comes from plugin.json — never diverge.
    for (const key of ["description", "author", "homepage", "repository", "license", "keywords"]) {
      expect(entry[key], key).toEqual(manifest[key]);
    }
    // category/tags belong to the marketplace entry only (plugin.json rejects them in strict mode).
    expect(entry.category).toBe("learning");
    expect(entry.tags).toEqual(expect.arrayContaining(["coaching", "mcp"]));
  });

  it("build-plugin-zip.mjs packs the offline-marketplace zip AND a plugin-root zip for archive sources", () => {
    const dist = mkdtempSync(join(tmpdir(), "devcoach-zip-"));
    execFileSync(process.execPath, [join(root, "scripts", "build-plugin-zip.mjs")], {
      env: { ...process.env, DEVCOACH_DIST_PLUGIN: dist },
      stdio: "pipe",
    });
    const version = readJson("package.json").version;
    const unzip = (name: string) => unzipSync(readFileSync(join(dist, name)));
    const offline = Object.keys(unzip(`devcoach-plugin-${version}.zip`));
    expect(offline).toContain(".claude-plugin/marketplace.json");
    expect(offline).toContain("plugin/.claude-plugin/plugin.json");
    expect(offline).toContain("plugin/hooks/hooks.json");
    // The archive layout: the plugin root at the top, no marketplace manifest, no plugin/ prefix.
    const files = unzip(`devcoach-plugin-archive-${version}.zip`);
    const archive = Object.keys(files);
    for (const path of [
      ".claude-plugin/plugin.json",
      ".mcp.json",
      "hooks/hooks.json",
      "dist/bin.js",
      "assets/SKILL.md",
      "assets/formats/quote.md",
      "assets/static/style.css",
      "skills/devcoach/SKILL.md",
      "skills/devcoach/hooks/register.tsx",
      "skills/devcoach/hooks/card.ts",
      "commands/course.md",
      "commands/doctor.md",
      "commands/setup.md",
      "LICENSE",
      "THIRD_PARTY_NOTICES.md",
    ]) {
      expect(archive, path).toContain(path);
    }
    // No launcher, and nothing for a package manager to install: the bundle is the runtime.
    expect(archive.filter((p) => /launch|package\.json$|node_modules/.test(p))).toEqual([]);
    expect(archive.some((p) => p.startsWith("plugin/"))).toBe(false);
    expect(archive.some((p) => p.endsWith("marketplace.json"))).toBe(false);
    expect(archive).toHaveLength(offline.length - 1);
    // The built plugin is itself a plugin folder, with the same files as the archive.
    expect(readdirSync(join(dist, "devcoach")).sort()).toEqual(
      [...new Set(archive.map((p) => p.split("/")[0]))].sort(),
    );
    // The offline zip's marketplace installs the plugin beside it.
    const market = JSON.parse(
      new TextDecoder().decode(
        unzip(`devcoach-plugin-${version}.zip`)[".claude-plugin/marketplace.json"],
      ),
    );
    expect(market.plugins).toHaveLength(1);
    expect(market.plugins[0]).toMatchObject({ name: "devcoach", version, source: "./plugin" });
    rmSync(dist, { recursive: true, force: true });
  });

  // The cli flavour brings a command the model types by name, so its zips must give it back
  // executable: fflate writes no Unix mode unless told the entry comes from Unix.
  it("the cli flavour's zips keep its command executable, in both layouts", () => {
    const dist = mkdtempSync(join(tmpdir(), "devcoach-cli-zip-"));
    execFileSync(
      process.execPath,
      [join(root, "scripts", "build-plugin-zip.mjs"), "--flavour", "cli"],
      { env: { ...process.env, DEVCOACH_DIST_PLUGIN: dist }, stdio: "pipe" },
    );
    const version = readJson("package.json").version;
    /** The Unix mode each entry of a zip carries in its central directory (0 when it has none). */
    const modes = (name: string): Map<string, number> => {
      const zip = readFileSync(join(dist, name));
      const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
      let at = zip.readUInt32LE(end + 16);
      const found = new Map<string, number>();
      for (let i = 0; i < zip.readUInt16LE(end + 10); i++) {
        const nameLength = zip.readUInt16LE(at + 28);
        const madeOnUnix = zip.readUInt16LE(at + 4) >> 8 === 3;
        found.set(
          zip.toString("utf8", at + 46, at + 46 + nameLength),
          madeOnUnix ? zip.readUInt32LE(at + 38) >>> 16 : 0,
        );
        at += 46 + nameLength + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
      }
      return found;
    };
    const archive = modes(`devcoach-cli-plugin-archive-${version}.zip`);
    expect((archive.get("bin/devcoach-cli") ?? 0) & 0o111).toBe(0o111);
    expect((archive.get("hooks/hooks.json") ?? 0) & 0o111).toBe(0); // a file is not a command
    expect(archive.has(".mcp.json")).toBe(false);
    const offline = modes(`devcoach-cli-plugin-${version}.zip`);
    expect((offline.get("plugin/bin/devcoach-cli") ?? 0) & 0o111).toBe(0o111);
    // …and a real `unzip` gives the command back runnable
    if (process.platform !== "win32") {
      const out = join(dist, "unzipped");
      const zip = join(dist, `devcoach-cli-plugin-archive-${version}.zip`);
      execFileSync("unzip", ["-q", zip, "-d", out], { stdio: "pipe" });
      expect(statSync(join(out, "bin", "devcoach-cli")).mode & 0o111).not.toBe(0);
      const listed = execFileSync(join(out, "bin", "devcoach-cli"), ["api"], {
        env: { ...process.env, DEVCOACH_DIR: join(dist, "data") },
        encoding: "utf8",
      });
      expect(listed).toContain("devcoach-cli api --json [<operation>]");
    }
    rmSync(dist, { recursive: true, force: true });
  });

  // One bundle, several wirings (scripts/lib/plugin-flavours.mjs). `mcp` is plugin/ as it is;
  // `codex` lays command hooks over it; `cli` has no server at all.
  it("build-plugin.mjs builds a flavour per --flavour, and refuses one whose files are missing", () => {
    const dist = mkdtempSync(join(tmpdir(), "devcoach-flavours-"));
    const build = (...flavours: string[]) =>
      execFileSync(
        process.execPath,
        [join(root, "scripts", "build-plugin.mjs"), ...flavours.flatMap((f) => ["--flavour", f])],
        { env: { ...process.env, DEVCOACH_DIST_PLUGIN: dist }, stdio: "pipe", encoding: "utf8" },
      );
    build("mcp", "codex");
    const json = (...p: string[]) => JSON.parse(readFileSync(join(dist, ...p), "utf8"));
    const version = readJson("package.json").version;
    expect(json("devcoach", ".claude-plugin", "plugin.json")).toMatchObject({
      name: "devcoach",
      version,
    });
    expect(json("devcoach", "hooks", "hooks.json")).toEqual(
      readJson("plugin", "hooks", "hooks.json"),
    );
    expect(readFileSync(join(dist, "devcoach", "skills", "devcoach", "SKILL.md"), "utf8")).toBe(
      readSkill("mcp"),
    );
    // Codex reads the same folder, but a hook there does not start a server: command hooks.
    expect(json("devcoach-codex", ".claude-plugin", "plugin.json").name).toBe("devcoach");
    const codex = json("devcoach-codex", "hooks", "hooks.json");
    expect(codex.modules).toBeUndefined();
    expect(codex.hooks.Stop[0].hooks[0]).toMatchObject({ type: "command", timeout: 60 });
    expect(codex.hooks.Stop[0].hooks[0].command).toContain('dist/bin.js" codex-stop-hook');
    expect(codex.hooks.UserPromptSubmit[0].hooks[0].command).toContain("codex-prompt-hook");
    // …and Codex names the plugin's folder its own way, with no hook tools for the model to see.
    expect(json("devcoach-codex", ".mcp.json").mcpServers.devcoach).toEqual({
      type: "stdio",
      command: "node",
      // biome-ignore lint/suspicious/noTemplateCurlyInString: Codex's plugin-root placeholder
      args: ["${PLUGIN_ROOT}/dist/bin.js", "mcp"],
    });

    // The flavour with no server: nothing that needs one is in it, and what it has instead is.
    build("cli");
    const cli = (...p: string[]) => join(dist, "devcoach-cli", ...p);
    const cliManifest = json("devcoach-cli", ".claude-plugin", "plugin.json");
    expect(cliManifest).toMatchObject({ name: "devcoach-cli", version });
    // it describes itself, not the plugin it is built from: no server, and its own command
    expect(cliManifest.description).toContain("No MCP server");
    expect(cliManifest.description).not.toContain("Bundles the devcoach MCP server");
    expect(cliManifest.keywords).not.toContain("mcp");
    expect(cliManifest.author).toEqual(readJson("plugin", ".claude-plugin", "plugin.json").author);
    const readme = readFileSync(join(dist, "devcoach-cli", "README.md"), "utf8");
    expect(readme).toContain("`devcoach-cli api <operation>`");
    expect(readme).toContain("`/devcoach-cli:setup`");
    expect(readme).not.toMatch(/\/devcoach:|devcoach@ultimaphoenix/);
    for (const gone of [".mcp.json", "skills/devcoach/hooks/register.tsx"])
      expect(existsSync(cli(gone)), gone).toBe(false);
    expect(json("devcoach-cli", "hooks", "hooks.json")).toEqual(
      readJson("plugin-flavours", "cli", "hooks", "hooks.json"),
    );
    // its command, executable, and the hooks module that reads that command's answers
    if (process.platform !== "win32")
      expect(statSync(cli("bin", "devcoach-cli")).mode & 0o111).not.toBe(0);
    for (const file of ["register-cli.tsx", "paint.tsx", "card.ts"])
      expect(existsSync(cli("skills", "devcoach", "hooks", file)), file).toBe(true);
    // the skill and every slash command name that one command, and pre-approve it alone
    expect(readFileSync(cli("skills", "devcoach", "SKILL.md"), "utf8")).toBe(
      readSkill("cli", "devcoach-cli"),
    );
    for (const file of readdirSync(cli("commands"))) {
      const command = readFileSync(cli("commands", file), "utf8");
      expect(command, file).toMatch(/^allowed-tools: Bash\(devcoach-cli api \*\)$/m);
      expect(command, file).toContain("the shell command `devcoach-cli api <operation>`");
      expect(command, file).not.toMatch(/mcp__|\bMCP\b|\/devcoach:|Bash\(node/);
    }
    // the bundle answers under that name: the command, and a hook that is told the setup
    const env = { ...process.env, DEVCOACH_DIR: join(dist, "data"), NO_COLOR: "1" };
    if (process.platform !== "win32") {
      const listed = execFileSync(cli("bin", "devcoach-cli"), ["api"], { env, encoding: "utf8" });
      expect(listed).toContain("devcoach-cli api <operation> [<json-arguments> | -]");
    }
    const stop = json("devcoach-cli", "hooks", "hooks.json").hooks.Stop[0].hooks[0];
    const cue = execFileSync(
      process.execPath,
      // biome-ignore lint/suspicious/noTemplateCurlyInString: Claude Code's plugin-root placeholder
      stop.args.map((arg: string) => arg.replace("${CLAUDE_PLUGIN_ROOT}", cli())),
      {
        env,
        encoding: "utf8",
        input: JSON.stringify({ session_id: "s", permission_mode: "default" }),
      },
    );
    expect(JSON.parse(cue).hookSpecificOutput.additionalContext).toContain(
      "run `devcoach-cli api get_onboarding`",
    );

    // A flavour whose files are not all there says which, and builds nothing.
    const flavours = FLAVOURS as Record<string, { needs: string[] }>;
    const needs = flavours.cli?.needs ?? [];
    expect(needs).toEqual([
      "plugin-flavours/cli/hooks/hooks.json",
      "plugin-flavours/cli/bin/devcoach-cli",
      "plugin-flavours/cli/skills/devcoach/hooks/register-cli.tsx",
      "assets/transports/cli.md",
    ]);
    for (const path of needs) expect(existsSync(join(root, path)), path).toBe(true);
    expect(() => flavourNamed("cli")).not.toThrow();
    rmSync(dist, { recursive: true, force: true });
  });

  it("update-beta-marketplace.mjs pins the canary zip (archive + sha256) in the beta catalog", () => {
    const manifest = readJson("plugin", ".claude-plugin", "plugin.json");
    const dir = mkdtempSync(join(tmpdir(), "devcoach-beta-mkt-"));
    const file = join(dir, ".claude-plugin", "marketplace.json");
    const sha = "a".repeat(64);
    const url =
      "https://github.com/UltimaPhoenix/dev-coach/releases/download/next/devcoach-plugin-archive-9.9.0-next.1.gabc1234.zip";
    const args = [
      join(root, "scripts", "update-beta-marketplace.mjs"),
      "9.9.0-next.1.gabc1234",
      url,
      sha,
      file,
    ];
    execFileSync(process.execPath, args); // scaffolds the catalog on first run
    execFileSync(process.execPath, args); // idempotent
    const market = JSON.parse(readFileSync(file, "utf8"));
    expect(market.name).toBe("ultimaphoenix-beta");
    expect(market.description).toContain("canaries");
    expect(market.owner.name).toBe("UltimaPhoenix");
    expect(market.plugins).toHaveLength(1);
    expect(market.plugins[0]).toMatchObject({
      name: "devcoach", // same plugin name: installs as devcoach@ultimaphoenix-beta
      version: "9.9.0-next.1.gabc1234",
      description: manifest.description,
      tags: expect.arrayContaining(["beta"]),
      source: { source: "archive", url, sha256: sha },
    });
    expect(() =>
      execFileSync(process.execPath, [args[0], "1.0.0", "http://insecure", sha, file], {
        stdio: "pipe",
      }),
    ).toThrow();
  });

  it("update-marketplace.mjs enriches only the devcoach entry of the shared tap catalog", () => {
    const manifest = readJson("plugin", ".claude-plugin", "plugin.json");
    const dir = mkdtempSync(join(tmpdir(), "devcoach-mkt-"));
    const file = join(dir, ".claude-plugin", "marketplace.json");
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(
      file,
      JSON.stringify({
        name: "ultimaphoenix",
        owner: { name: "UltimaPhoenix" },
        plugins: [
          { name: "other", description: "untouched", source: "./other" },
          { name: "devcoach", version: "0.3.63", description: "old", source: { source: "git" } },
        ],
      }),
    );
    const url =
      "https://github.com/UltimaPhoenix/dev-coach/releases/download/v9.9.9/devcoach-plugin-archive-9.9.9.zip";
    const sha256 = "AB".repeat(32);
    const update = (...args: string[]) =>
      execFileSync(process.execPath, [join(root, "scripts", "update-marketplace.mjs"), ...args], {
        stdio: "pipe",
      });
    update("9.9.9", url, sha256, file);
    const market = JSON.parse(readFileSync(file, "utf8"));
    expect(market.plugins[0]).toEqual({
      name: "other",
      description: "untouched",
      source: "./other",
    });
    expect(market.plugins[1]).toEqual({
      name: "devcoach",
      version: "9.9.9",
      description: manifest.description,
      author: manifest.author,
      homepage: manifest.homepage,
      repository: manifest.repository,
      license: manifest.license,
      category: "learning",
      keywords: manifest.keywords,
      tags: expect.arrayContaining(["coaching"]),
      // The release's plugin zip, pinned: no git ref holds the built bundle.
      source: { source: "archive", url, sha256: sha256.toLowerCase() },
    });
    // Another flavour of the plugin is an entry of its own, beside this one.
    update(
      "9.9.9",
      url.replaceAll("devcoach-plugin", "devcoach-cli-plugin"),
      sha256,
      file,
      "devcoach-cli",
    );
    const flavours = JSON.parse(readFileSync(file, "utf8")).plugins;
    expect(flavours.map((p: { name: string }) => p.name)).toEqual([
      "other",
      "devcoach",
      "devcoach-cli",
    ]);
    expect(flavours[1]).toEqual(market.plugins[1]);
    expect(flavours[2].source.url).toContain("devcoach-cli-plugin-archive-9.9.9.zip");
    // A pin that is no pin is refused, and the catalog is left as it was.
    const before = readFileSync(file, "utf8");
    expect(() => update("9.9.9", "http://example.com/x.zip", sha256, file)).toThrow();
    expect(() => update("9.9.9", url, "v9.9.9", file)).toThrow();
    expect(readFileSync(file, "utf8")).toBe(before);
    // Marketplace-level metadata is filled in when missing, never overwritten.
    expect(market.description).toEqual(expect.any(String));
    expect(market.owner).toEqual({
      name: "UltimaPhoenix",
      url: "https://github.com/UltimaPhoenix",
    });
    rmSync(dir, { recursive: true, force: true });
  });

  it("ships the AGPL license text with the plugin (synced from LICENSE)", () => {
    expect(read("plugin", "LICENSE")).toBe(read("LICENSE"));
  });

  // No launcher and no install at run time: the server is the bundle the build puts beside
  // this file, started as it is. The variable lists the two hook tools the hooks below call.
  it("starts the devcoach MCP server straight from the plugin's own bundle", () => {
    const mcp = readJson("plugin", ".mcp.json");
    const server = mcp.mcpServers.devcoach;
    expect(server.type).toBe("stdio");
    expect(server.command).toBe("node");
    // biome-ignore lint/suspicious/noTemplateCurlyInString: literal plugin-root placeholder, not a template
    expect(server.args).toEqual(["${CLAUDE_PLUGIN_ROOT}/dist/bin.js", "mcp"]);
    expect(server.env).toEqual({ DEVCOACH_HOOK_TOOLS: "1" });
  });

  // Plugin MCP tools are namespaced mcp__plugin_<plugin>_<server>__<tool>; the bare
  // mcp__devcoach__ name only exists when devcoach is wired as a plain MCP server — every
  // command allows both spellings of the tools it needs.
  it.each([
    ["ui", ["open_ui", "stop_ui"]],
    ["share", ["share_lesson", "get_lessons"]],
    ["import", ["import_lesson", "add_topic"]],
    [
      "course",
      ["create_course", "add_course_step", "update_course_progress", "get_courses", "open_ui"],
    ],
    ["setup", ["get_onboarding", "complete_onboarding", "get_profile"]],
    ["app", ["create_app"]],
  ])("ships the /devcoach:%s command wired to its tools", (name, tools) => {
    const cmd = read("plugin", "commands", `${name}.md`);
    expect(cmd).toMatch(/^---\r?\ndescription: .+/);
    const allowed = cmd.match(/^allowed-tools: (.+)$/m)?.[1] ?? "";
    for (const tool of tools) {
      expect(allowed).toContain(`mcp__plugin_devcoach_devcoach__${tool}`);
      expect(allowed).toContain(`mcp__devcoach__${tool}`);
      expect(cmd.split("---")[2]).toContain(tool);
    }
  });

  // The slash commands have ONE source each (assets/commands): it names operations and never a
  // transport, and each flavour gets its own writing of it. plugin/commands is the mcp one.
  it("plugin/commands is assets/commands written for the mcp flavour (run `npm run plugin:sync`)", () => {
    const sources = readCommandSources(join(root, "assets", "commands"));
    expect(sources.map((s: { file: string }) => s.file)).toEqual(
      readdirSync(join(root, "plugin", "commands")).sort(),
    );
    const operations = OPERATIONS.map((operation) => operation.name);
    for (const { file, source } of sources) {
      expect(read("plugin", "commands", file), file).toBe(composeCommand(source, FLAVOURS.mcp));
      const named = commandOperations(source);
      expect(named.length, file).toBeGreaterThan(0);
      for (const operation of named)
        expect(operations, `${file}: ${operation}`).toContain(operation);
      // Outside the lines kept for one transport, a source says nothing of how a call travels.
      const shared = source.replace(
        /<!-- devcoach:only [a-z]+ -->[\s\S]*?<!-- devcoach:end -->/g,
        "",
      );
      expect(shared, file).toContain("<!-- devcoach:transport -->");
      expect(shared, file).not.toMatch(
        /\bMCP\b|mcp__|allowed-tools|devcoach api|the devcoach `\w+` tool/,
      );
    }
  });

  it("a command is written for its flavour: the tools that run its operations, its transport's lines, its plugin's name", () => {
    const source = read("assets", "commands", "setup.md");
    const shell = {
      name: "devcoach-cli",
      transport: "cli",
      commands: { tools: (operation: string) => [`Bash(devcoach api ${operation}:*)`], how: "HOW" },
    };
    const written = composeCommand(source, shell);
    // `node` is pre-approved only where a command runs it: the mcp writing's fallback
    expect(written).toContain(
      "allowed-tools: Bash(devcoach api get_onboarding:*), Bash(devcoach api complete_onboarding:*)",
    );
    expect(written).not.toContain("Bash(node");
    expect(written).toContain("**Command.**");
    expect(written).toContain("\nHOW\n");
    expect(written).toContain("`/devcoach-cli:setup redo`");
    // nothing of another transport, and nothing of the source's own marks
    expect(written).not.toMatch(
      /mcp|MCP|devcoach:only|devcoach:end|devcoach:transport|^operations:|^tools:/m,
    );
    expect(written).toContain("**Profile.**");
    expect(written).not.toContain("**Server.**");
    // the mcp writing keeps its own lines, and both spellings of each tool
    const mcp = composeCommand(source, FLAVOURS.mcp);
    expect(mcp).toContain("**Server.**");
    expect(mcp).toContain(
      "mcp__plugin_devcoach_devcoach__get_onboarding, mcp__devcoach__get_onboarding",
    );
  });

  // /devcoach:setup is the explicit way in when coaching never started: the server first (a
  // server that is not connected is diagnosed with the bundle's own doctor, which needs only
  // Node), and only then onboarding — from the skill's one flow, not a copy.
  it("/devcoach:setup checks server → profile, in that order", () => {
    const cmd = read("plugin", "commands", "setup.md");
    // biome-ignore lint/suspicious/noTemplateCurlyInString: literal plugin-root placeholder, not a template
    expect(cmd).toContain('node "${CLAUDE_PLUGIN_ROOT}/dist/bin.js" doctor');
    expect(cmd).not.toContain("launch.mjs");
    const order = ["**Server.**", "**Profile.**"].map((s) => cmd.indexOf(s));
    expect(order.every((i) => i > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(cmd).toContain("references/onboarding.md");
    expect(cmd).toContain("/mcp");
  });

  // /devcoach:doctor must work when the server is what failed: the tool when there is one, the
  // bundle run by path when there is none.
  it("/devcoach:doctor asks the server, and runs the bundle's own doctor when there is no server", () => {
    const cmd = read("plugin", "commands", "doctor.md");
    const allowed = cmd.match(/^allowed-tools: (.+)$/m)?.[1] ?? "";
    expect(allowed).toContain("mcp__plugin_devcoach_devcoach__get_diagnostics");
    expect(allowed).toContain("mcp__devcoach__get_diagnostics");
    // biome-ignore lint/suspicious/noTemplateCurlyInString: literal plugin-root placeholder, not a template
    expect(cmd).toContain('node "${CLAUDE_PLUGIN_ROOT}/dist/bin.js" doctor');
    expect(cmd.indexOf("get_diagnostics")).toBeLessThan(cmd.indexOf("dist/bin.js"));
  });

  // `Bash(node:*)` is any program at all. The one command that runs the bundle by path, when the
  // server is down, is rare: the user is asked for it.
  it("no slash command allows itself a shell", () => {
    for (const file of readdirSync(join(root, "plugin", "commands"))) {
      const allowed = read("plugin", "commands", file).match(/^allowed-tools: (.+)$/m)?.[1] ?? "";
      expect(allowed, file).not.toMatch(/\bBash\b/);
    }
  });

  // The pacing hooks are calls on the plugin's own server, by the name Claude Code gives it.
  // Short timeouts on purpose: while the server is still connecting the hook holds the turn.
  it("ships the Stop and UserPromptSubmit hooks as mcp_tool calls on its own server", () => {
    const { hooks } = readJson("plugin", "hooks", "hooks.json");
    type Hook = { type: string; server: string; tool: string; input: object; timeout?: number };
    type Entry = { hooks: Hook[] };
    const stop = (hooks.Stop as Entry[]).flatMap((e) => e.hooks);
    expect(stop).toEqual([
      {
        type: "mcp_tool",
        server: "plugin:devcoach:devcoach",
        tool: "hook_stop",
        // biome-ignore-start lint/suspicious/noTemplateCurlyInString: the hook entry's placeholders
        input: {
          session_id: "${session_id}",
          stop_hook_active: "${stop_hook_active}",
          permission_mode: "${permission_mode}",
        },
        // biome-ignore-end lint/suspicious/noTemplateCurlyInString: the hook entry's placeholders
        timeout: 10,
      },
    ]);
    const prompt = (hooks.UserPromptSubmit as Entry[]).flatMap((e) => e.hooks);
    expect(prompt).toHaveLength(1);
    expect(prompt[0]).toMatchObject({ type: "mcp_tool", tool: "hook_prompt", timeout: 5 });
    // Only what the event carries: a prompt has no stop_hook_active.
    expect(Object.keys(prompt[0].input)).toEqual(["session_id", "permission_mode"]);
    // The tools the entries name are the ones the server registers for them.
    expect([stop[0].tool, prompt[0].tool]).toEqual(HOOK_TOOLS.map((tool) => tool.name));
  });
});
