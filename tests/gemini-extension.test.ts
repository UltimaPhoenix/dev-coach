import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { readSkill } from "../src/skill";

// Repo root = tests/ → ..  (these are static repo files, not runtime code).
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (...p: string[]) => readFileSync(join(root, ...p), "utf8");
const readJson = (...p: string[]) => JSON.parse(read(...p));

describe("gemini cli extension packaging (beta)", () => {
  it("extension manifest version matches package.json (run `npm run plugin:sync`)", () => {
    const pkg = readJson("package.json");
    const manifest = readJson("gemini-extension", "gemini-extension.json");
    expect(manifest.name).toBe("devcoach");
    expect(manifest.version).toBe(pkg.version);
  });

  it("bundled skill dir is the skill of assets/, written for the MCP transport (single source of truth)", () => {
    // SKILL.md carries assets/transports/mcp.md in its slot (see tests/skill.test.ts).
    expect(read("gemini-extension", "skills", "devcoach", "SKILL.md")).toBe(readSkill("mcp"));
    for (const ref of readdirSync(join(root, "assets", "references"))) {
      expect(read("gemini-extension", "skills", "devcoach", "references", ref)).toBe(
        read("assets", "references", ref),
      );
    }
  });

  it("starts the devcoach MCP server straight from the extension's own bundle", () => {
    const manifest = readJson("gemini-extension", "gemini-extension.json");
    const server = manifest.mcpServers.devcoach;
    expect(server.command).toBe("node");
    // biome-ignore lint/suspicious/noTemplateCurlyInString: literal Gemini placeholder, not a template
    expect(server.args).toEqual(["${extensionPath}/dist/bin.js", "mcp"]);
  });

  it("ships the AfterAgent + BeforeAgent hooks with Gemini's millisecond timeouts", () => {
    const { hooks } = readJson("gemini-extension", "hooks", "hooks.json");
    type Entry = { hooks: { command: string; timeout?: number }[] };
    const stop = (hooks.AfterAgent as Entry[]).flatMap((e) => e.hooks);
    expect(stop).toHaveLength(1);
    expect(stop[0].command).toContain("gemini-stop-hook");
    expect(stop[0].timeout).toBe(60000);
    const prime = (hooks.BeforeAgent as Entry[]).flatMap((e) => e.hooks);
    expect(prime).toHaveLength(1);
    expect(prime[0].command).toContain("gemini-prompt-hook");
    expect(prime[0].timeout).toBe(30000);
  });

  // Gemini CLI has command hooks only, so its hooks are the bundle's own hook subcommands:
  // the same file the server runs from, with no launcher and nothing installed at run time.
  it("runs its hooks on the bundle, and holds no launcher and no package to install", () => {
    const { hooks } = readJson("gemini-extension", "hooks", "hooks.json");
    for (const event of ["AfterAgent", "BeforeAgent"]) {
      const [hook] = hooks[event][0].hooks;
      expect(hook.type).toBe("command");
      expect(hook.command).toMatch(
        /^node "\$\{extensionPath\}\/dist\/bin\.js" gemini-(stop|prompt)-hook$/,
      );
    }
    expect(existsSync(join(root, "gemini-extension", "scripts"))).toBe(false);
    expect(existsSync(join(root, "gemini-extension", "package.json"))).toBe(false);
  });

  it("build-gemini-extension.mjs packs the bundle with the manifest at the root of the zip", () => {
    const dist = mkdtempSync(join(tmpdir(), "devcoach-gemini-"));
    execFileSync(process.execPath, [join(root, "scripts", "build-gemini-extension.mjs")], {
      env: { ...process.env, DEVCOACH_DIST_GEMINI: dist },
      stdio: "pipe",
    });
    const version = readJson("package.json").version;
    const entries = Object.keys(
      unzipSync(readFileSync(join(dist, `devcoach-gemini-extension-${version}.zip`))),
    );
    for (const path of [
      "gemini-extension.json",
      "hooks/hooks.json",
      "dist/bin.js",
      "assets/SKILL.md",
      "assets/static/style.css",
      "skills/devcoach/SKILL.md",
      "LICENSE",
    ]) {
      expect(entries, path).toContain(path);
    }
    expect(entries.filter((p) => /launch|package\.json$|node_modules/.test(p))).toEqual([]);
    rmSync(dist, { recursive: true, force: true });
  });

  it("ships the AGPL license text with the extension (synced from LICENSE)", () => {
    expect(read("gemini-extension", "LICENSE")).toBe(read("LICENSE"));
  });
});
