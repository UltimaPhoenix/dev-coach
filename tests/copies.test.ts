// The copies of devcoach on one computer, as `devcoach doctor` lists them: which package a file
// belongs to, what a server entry starts, places of one package as one copy, and what is said.
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { copiesOf, copiesReport, entryTarget, packageOf } from "../src/cli/copies";

/** A devcoach package on disk, as npm lays one out: package.json and dist/bin.js. */
function packageAt(root: string, version: string, name = "devcoach"): string {
  mkdirSync(join(root, "dist"), { recursive: true });
  writeFileSync(join(root, "package.json"), JSON.stringify({ name, version }));
  writeFileSync(join(root, "dist", "bin.js"), "");
  return join(root, "dist", "bin.js");
}

describe("the package a file belongs to", () => {
  const base = mkdtempSync(join(tmpdir(), "dc-copies-"));

  it("is the nearest folder above it whose package.json is devcoach's", () => {
    const root = join(base, "lib", "node_modules", "devcoach");
    const bin = packageAt(root, "2.13.0");
    expect(packageOf(bin)).toEqual({ root: expect.stringMatching(/devcoach$/), version: "2.13.0" });
  });

  it.skipIf(process.platform === "win32")(
    "follows the link a package manager puts on the PATH",
    () => {
      const root = join(base, "Cellar", "devcoach", "2.12.0", "libexec", "devcoach");
      const bin = packageAt(root, "2.12.0");
      mkdirSync(join(base, "bin"), { recursive: true });
      symlinkSync(bin, join(base, "bin", "devcoach"));
      expect(packageOf(join(base, "bin", "devcoach"))?.version).toBe("2.12.0");
    },
  );

  it("is none for a file of another package, or of no package", () => {
    const other = packageAt(join(base, "other", "node_modules", "left-pad"), "1.0.0", "left-pad");
    expect(packageOf(other)).toBeNull();
    expect(packageOf(join(base, "nowhere", "bin.js"))).toBeNull();
  });
});

describe("what a server entry starts", () => {
  const onPath = (name: string) => (name === "devcoach" ? "/opt/tools/bin/devcoach" : null);

  it("npx: the package npm is asked for, the newest release when no tag is given", () => {
    expect(entryTarget({ command: "npx", args: ["-y", "devcoach", "mcp"] }, onPath)).toEqual({
      npm: "devcoach@latest",
    });
    expect(entryTarget({ command: "npx", args: ["-y", "devcoach@next", "mcp"] }, onPath)).toEqual({
      npm: "devcoach@next",
    });
    expect(
      entryTarget({ command: "/opt/homebrew/bin/npx", args: ["devcoach@2.13.0", "mcp"] }, onPath),
    ).toEqual({ npm: "devcoach@2.13.0" });
    expect(entryTarget({ command: "npx.cmd", args: ["-y", "devcoach", "mcp"] }, onPath)).toEqual({
      npm: "devcoach@latest",
    });
    // npx on something else is not devcoach's business
    expect(entryTarget({ command: "npx", args: ["-y", "other-server"] }, onPath)).toBeNull();
  });

  it("node with a script, a command on the PATH, a path: the file it runs", () => {
    expect(
      entryTarget({ command: "node.exe", args: ["C:\\app\\dist\\bin.js", "mcp"] }, onPath),
    ).toEqual({ file: "C:\\app\\dist\\bin.js" });
    expect(entryTarget({ command: "devcoach", args: ["mcp"] }, onPath)).toEqual({
      file: "/opt/tools/bin/devcoach",
    });
    expect(entryTarget({ command: "gone", args: ["mcp"] }, onPath)).toBeNull();
    expect(entryTarget({ command: "node", args: ["--version"] }, onPath)).toBeNull();
  });
});

describe("places as copies", () => {
  const base = mkdtempSync(join(tmpdir(), "dc-copies-"));
  const brew = packageAt(join(base, "brew", "devcoach"), "2.13.0");
  const plugin = join(base, "plugins", "devcoach", "2.14.0");
  mkdirSync(plugin, { recursive: true });

  it("places of one package are one copy with several uses", () => {
    const copies = copiesOf([
      { use: "the `devcoach` command", file: brew },
      { use: "Claude Code server entry", file: brew },
      { use: "Claude Code plugin devcoach@beta", file: plugin, version: "2.14.0" },
      { use: "Claude Desktop entry", npm: "devcoach@next" },
    ]);
    expect(copies).toHaveLength(3);
    const command = copies.find((copy) => copy.version === "2.13.0");
    expect(command?.uses).toEqual(["the `devcoach` command", "Claude Code server entry"]);
    expect(copies.find((copy) => copy.version === "2.14.0")?.uses).toEqual([
      "Claude Code plugin devcoach@beta",
    ]);
    const fetched = copies.find((copy) => copy.key === "npm:devcoach@next");
    expect(fetched).toMatchObject({
      version: null,
      at: "npm's devcoach@next, fetched when it starts",
      uses: ["Claude Desktop entry"],
    });
  });

  it("the copy that writes the report is first, and joins what starts it", () => {
    const copies = copiesOf([
      { use: "Claude Code plugin devcoach@beta", file: plugin, version: "2.14.0" },
      { use: "", file: join(base, "brew", "devcoach"), version: "2.13.0", current: true },
      { use: "the `devcoach` command", file: brew },
    ]);
    expect(copies.map((copy) => [copy.version, copy.current, copy.uses])).toEqual([
      ["2.13.0", true, ["the `devcoach` command"]],
      ["2.14.0", false, ["Claude Code plugin devcoach@beta"]],
    ]);
  });

  it("a running copy that is no installed one is listed only if something starts it", () => {
    const checkout = join(base, "checkout");
    mkdirSync(checkout, { recursive: true });
    const run = { use: "", file: checkout, version: "2.99.0", current: true, installed: false };
    expect(copiesOf([run, { use: "the `devcoach` command", file: brew }])).toHaveLength(1);
    // hooks that point at the checkout make it a copy this computer starts
    const used = copiesOf([
      run,
      { use: "Claude Code server entry", file: checkout, version: "2.99.0" },
    ]);
    expect(used).toHaveLength(1);
    expect(used[0]).toMatchObject({ current: true, uses: ["Claude Code server entry"] });
    // an installed one that nothing else starts is still a copy on this computer
    expect(copiesOf([{ ...run, installed: true }])[0]?.uses).toEqual([]);
  });

  it("a version read from a file is made safe to print", () => {
    const [copy] = copiesOf([
      { use: "Claude Desktop extension", file: plugin, version: "2.1\u001b[31m.0" },
    ]);
    expect(copy?.version).not.toContain("\u001b");
  });
});

describe("what doctor says about the copies", () => {
  const copy = (version: string | null, use: string, current = false) => ({
    key: `${use}-${version}`,
    version,
    at: `/opt/${use.replace(/\W+/g, "-")}`,
    uses: use ? [use] : [],
    current,
  });
  const DATA = "/data/.devcoach";

  it("nothing for one copy: the Environment line already names it", () => {
    expect(copiesReport([copy("2.13.0", "the `devcoach` command", true)], DATA)).toEqual({
      rows: [],
      findings: [],
    });
    expect(copiesReport([], DATA).rows).toEqual([]);
  });

  it("several copies of one version are listed, with no note: a normal setup", () => {
    const report = copiesReport(
      [copy("2.13.0", "the `devcoach` command", true), copy("2.13.0", "Claude Desktop extension")],
      DATA,
    );
    expect(report.rows).toEqual([
      "2.13.0 · the `devcoach` command · /opt/the-devcoach-command · writes this report",
      "2.13.0 · Claude Desktop extension · /opt/Claude-Desktop-extension",
    ]);
    expect(report.findings).toEqual([]);
  });

  it("different versions get one note: which, the shared data, and what a terminal runs", () => {
    const report = copiesReport(
      [
        copy("2.14.0", "Claude Code plugin devcoach@beta", true),
        copy("2.13.0", "the `devcoach` command"),
      ],
      DATA,
    );
    expect(report.findings).toHaveLength(1);
    expect(report.findings[0]?.level).toBe("warn");
    expect(report.findings[0]?.text).toContain("these copies are 2 versions (2.14.0, 2.13.0)");
    expect(report.findings[0]?.text).toContain(`share ${DATA}.`);
    expect(report.findings[0]?.text).toContain("`devcoach` typed in a terminal is 2.13.0.");
    expect(report.findings[0]?.text).toContain("one version everywhere avoids that");
  });

  it("says nothing about the terminal when the command is the copy that writes the report", () => {
    const report = copiesReport(
      [copy("2.13.0", "the `devcoach` command", true), copy("2.14.0", "Claude Code plugin x")],
      DATA,
    );
    expect(report.findings[0]?.text).not.toContain("typed in a terminal");
  });

  it("a version that could not be read is said so, and is not counted as a different one", () => {
    const report = copiesReport(
      [
        copy("2.13.0", "the `devcoach` command", true),
        copy(null, "Claude Desktop entry"),
        copy("2.13.0", "", false),
      ],
      DATA,
    );
    expect(report.rows[1]).toBe(
      "version not read · Claude Desktop entry · /opt/Claude-Desktop-entry",
    );
    expect(report.rows[2]).toContain("2.13.0 · run for this report · ");
    expect(report.findings).toEqual([]);
  });

  it("install says the same of them, and names itself as what runs the install", () => {
    const copies = [
      copy("2.13.0", "the `devcoach` command", true),
      copy("2.14.0", "Claude Code plugin x"),
      copy("2.13.0", "", false),
    ];
    const told = copiesReport(copies, DATA, "install");
    expect(told.rows[0]).toBe(
      "2.13.0 · the `devcoach` command · /opt/the-devcoach-command · runs this install",
    );
    expect(told.rows[2]).toContain("2.13.0 · run for this install · ");
    expect(told.findings).toEqual(copiesReport(copies, DATA).findings);
  });
});
