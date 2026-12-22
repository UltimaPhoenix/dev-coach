// `devcoach api`: the operations registry as a shell command, for an agent with no MCP server.
// What it prints is one JSON envelope and nothing else; how it exits tells a script the same
// thing (0 done, 1 failed, 2 usage, 3 read-only database). The command implements no operation:
// tests/operations.test.ts holds what each one answers, this file holds the command around them
// — and, with a real shell, that a lesson body full of shell syntax arrives untouched the way
// the skill's transport file tells a model to pass it.
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { OPERATIONS } from "../src/api/operations";
import { currentTransport, pinTransport } from "../src/api/transport";
import { API_EXIT, answerApi, runApi } from "../src/cli/api";
import { runCli } from "../src/cli/commands";
import * as db from "../src/core/db";

const noStdin = async (): Promise<string> => {
  throw new Error("stdin was read");
};
const stdin = (text: string) => async (): Promise<string> => text;
/** The one JSON object a call printed: exactly one line, and it parses. */
function envelopeOf(stdout: string): { ok: boolean; result?: any; error?: string } {
  expect(stdout.endsWith("\n")).toBe(true);
  expect(stdout.trimEnd().split("\n")).toHaveLength(1);
  return JSON.parse(stdout);
}

const lesson = (id: string, body = "The body.\n\n💡 **Senior tip:** the tip.") => ({
  id,
  topic_id: "sqlite",
  categories: ["sqlite"],
  title: `Lesson ${id}`,
  level: "mid",
  summary: "s",
  body,
});

afterEach(() => {
  pinTransport(null);
  delete process.env.DEVCOACH_COMMAND;
});

describe("devcoach api: one call, one envelope", () => {
  it("runs an operation with no arguments, with inline JSON and with JSON on stdin", async () => {
    const none = await answerApi(["get_profile"], noStdin);
    expect(none.code).toBe(API_EXIT.done);
    expect(envelopeOf(none.stdout)).toMatchObject({ ok: true, result: { knowledge: [] } });

    const inline = await answerApi(["log_lesson", JSON.stringify(lesson("inline"))], noStdin);
    expect(inline.code).toBe(0);
    // The answer names what was saved and does not send the lesson back.
    const answer = envelopeOf(inline.stdout).result;
    expect(answer).toMatchObject({ id: "inline", topic_id: "sqlite" });
    expect(Object.keys(answer).sort()).toEqual([
      "id",
      "lesson_format",
      "reply_check",
      "timestamp",
      "topic_id",
    ]);

    const piped = await answerApi(["log_lesson", "-"], stdin(JSON.stringify(lesson("piped"))));
    expect(piped.code).toBe(0);
    expect(envelopeOf(piped.stdout).result.id).toBe("piped");
    // a PowerShell pipe may put a byte-order mark before the text
    const bom = await answerApi(["get_lessons", "-"], stdin('\uFEFF{"search":"piped"}'));
    expect(envelopeOf(bom.stdout).result.map((l: { id: string }) => l.id)).toEqual(["piped"]);
  });

  it("runs the operations that used to need the human CLI, the doctor's report among them", async () => {
    const settings = await answerApi(["get_settings"], noStdin);
    expect(envelopeOf(settings.stdout).result).toMatchObject({ max_per_day: 2 });
    const one = await answerApi(["get_lessons", '{"lesson_id":"inline"}'], noStdin);
    expect(envelopeOf(one.stdout).result.map((l: { id: string }) => l.id)).toEqual(["inline"]);
    // get_diagnostics is the doctor itself: the command wires it, as every transport must
    const report = await answerApi(["get_diagnostics"], noStdin);
    expect(report.code).toBe(0);
    const diagnostics = envelopeOf(report.stdout).result;
    expect(diagnostics.text).toContain("devcoach doctor");
    expect(diagnostics.sections.map((s: { title: string }) => s.title)).toContain("Environment");
  });

  it("a call through the command is the CLI setup: its texts name commands, not tools", async () => {
    expect(currentTransport()).toBe("mcp");
    const saved = await answerApi(["log_lesson", JSON.stringify(lesson("worded"))], noStdin);
    expect(currentTransport()).toBe("cli");
    const check = envelopeOf(saved.stdout).result.reply_check as string;
    expect(check).toContain("this command's JSON input");
    expect(check).not.toContain("tool call's ARGUMENTS");
  });

  it("exit 1: the operation failed, and the envelope says why", async () => {
    const refused = await answerApi(["skip_lesson"], noStdin);
    expect(refused.code).toBe(API_EXIT.failed);
    expect(envelopeOf(refused.stdout)).toEqual({
      ok: false,
      error: expect.stringContaining("skip_lesson: invalid input"),
    });
    const missing = await answerApi(["share_lesson", '{"lesson_id":"nope"}'], noStdin);
    expect(missing.code).toBe(1);
    expect(envelopeOf(missing.stdout).error).toContain("lesson 'nope' not found");
    // JSON that is no object is the operation's to refuse: a failure, not a usage error
    expect((await answerApi(["get_lessons", "[1,2]"], noStdin)).code).toBe(1);
  });

  it("exit 2: the call itself is wrong — and stdout still carries one envelope", async () => {
    const calls: [string[], () => Promise<string>, string][] = [
      [["frobnicate"], noStdin, 'no operation is called "frobnicate" — `devcoach api` lists them'],
      [["get_lessons", "{search:"], noStdin, "the arguments are not JSON"],
      [["get_lessons", "-"], stdin("not json"), "the arguments on stdin are not JSON"],
      [["get_lessons", "-"], stdin("  \n"), 'nothing on stdin: "-" reads the JSON arguments'],
      [["get_lessons", "{}", "{}"], noStdin, "too many arguments"],
      [["--json", "frobnicate"], noStdin, 'no operation is called "frobnicate"'],
      [["--json", "get_lessons", "{}"], noStdin, "--json prints schemas and runs nothing"],
    ];
    for (const [argv, input, said] of calls) {
      const answer = await answerApi(argv, input);
      expect(answer.code, argv.join(" ")).toBe(API_EXIT.usage);
      const printed = envelopeOf(answer.stdout);
      expect(printed.ok).toBe(false);
      expect(printed.error, argv.join(" ")).toContain(said);
    }
  });

  it("exit 3: the database was upgraded by a newer devcoach, and this one may only read it", async () => {
    await answerApi(["get_profile"], noStdin); // the database exists, at this build's schema
    const raw = new DatabaseSync(db.DB_PATH);
    raw.exec(`PRAGMA user_version = ${db.SCHEMA_VERSION + 1}`);
    raw.close();
    try {
      const write = await answerApi(["log_lesson", JSON.stringify(lesson("refused"))], noStdin);
      expect(write.code).toBe(API_EXIT.readOnly);
      const printed = envelopeOf(write.stdout);
      expect(printed.ok).toBe(false);
      expect(printed.error).toContain(`schema v${db.SCHEMA_VERSION + 1}`);
      // reads still work, and say so in the data
      const read = await answerApi(["get_briefing"], noStdin);
      expect(read.code).toBe(0);
      expect(envelopeOf(read.stdout).result.compat).toMatchObject({ readOnly: true });
    } finally {
      const back = new DatabaseSync(db.DB_PATH);
      back.exec(`PRAGMA user_version = ${db.SCHEMA_VERSION}`);
      back.close();
    }
  });
});

describe("devcoach api documents itself", () => {
  it("alone, lists every operation with its title", async () => {
    const listed = await answerApi([], noStdin);
    expect(listed.code).toBe(0);
    const lines = listed.stdout.split("\n");
    expect(OPERATIONS).toHaveLength(35);
    expect(lines.slice(0, OPERATIONS.length).map((line) => line.split(/\s+/)[0])).toEqual(
      OPERATIONS.map((operation) => operation.name),
    );
    expect(listed.stdout).toMatch(/^get_briefing\s+Lesson Briefing$/m);
    expect(listed.stdout).toContain("devcoach api <operation> [<json-arguments> | -]");
    expect(listed.stdout).toContain("devcoach api --json [<operation>]");
  });

  it("--json prints the catalogue: each operation with the schema of what it takes", async () => {
    const all = await answerApi(["--json"], noStdin);
    expect(all.code).toBe(0);
    const catalogue = envelopeOf(all.stdout).result as any[];
    expect(catalogue.map((entry) => entry.name)).toEqual(OPERATIONS.map((op) => op.name));
    for (const entry of catalogue) {
      expect(Object.keys(entry)).toEqual([
        "name",
        "title",
        "description",
        "readOnly",
        "destructive",
        "input",
      ]);
      expect(entry.input.type, entry.name).toBe("object");
      expect(entry.input.$schema, entry.name).toBeUndefined();
    }
    const destructive = catalogue.filter((entry) => entry.destructive).map((entry) => entry.name);
    expect(destructive).toContain("delete_lesson");
    expect(catalogue.find((entry) => entry.name === "get_briefing").readOnly).toBe(true);

    // one operation: what a model reads before a call whose arguments the skill does not spell
    const one = envelopeOf((await answerApi(["--json", "log_lesson"], noStdin)).stdout).result;
    expect(one.name).toBe("log_lesson");
    expect(one.input.required).toEqual(
      expect.arrayContaining(["id", "topic_id", "categories", "title", "level", "summary", "body"]),
    );
    expect(one.input.properties.body.description).toContain("no '>' quote markers");
    expect(one.input.properties.body.description).toContain(
      "Every fenced code block names its language on the opening fence",
    );
    expect(one.input.properties.level.enum).toEqual(["junior", "mid", "senior"]);
    // worded for the setup the command is: no "server-side", no devcoach:// resource
    expect(one.description).toContain("stamped by devcoach");
    expect(JSON.stringify(catalogue)).not.toMatch(/devcoach:\/\/|server-side/);
  });

  it("--help says the contract, under the name the command goes by", async () => {
    const help = await answerApi(["--help"], noStdin);
    expect(help.code).toBe(0);
    expect(help.stdout).toContain("Usage: devcoach api <operation> [<json-arguments> | -]");
    expect(help.stdout).toContain('{"ok":true,"result":…}   or   {"ok":false,"error":"…"}');
    expect(help.stdout).toContain("Exit status: 0 done · 1 the operation failed · 2 usage");
    expect((await answerApi(["log_lesson", "-h"], noStdin)).stdout).toBe(help.stdout);

    process.env.DEVCOACH_COMMAND = "devcoach-cli";
    expect((await answerApi(["--help"], noStdin)).stdout).toContain("Usage: devcoach-cli api");
    expect((await answerApi([], noStdin)).stdout).toContain("devcoach-cli api --json");
    expect(envelopeOf((await answerApi(["nope"], noStdin)).stdout).error).toContain(
      "`devcoach-cli api` lists them",
    );
  });
});

describe("devcoach api as a process", () => {
  /** What the command writes and how it leaves, with the process's own stdout and exit. */
  async function asProcess(call: () => Promise<unknown>): Promise<{ out: string; code: number }> {
    const written: string[] = [];
    const out = vi.spyOn(process.stdout, "write").mockImplementation(((chunk: any, done?: any) => {
      written.push(String(chunk));
      if (typeof done === "function") done();
      return true;
    }) as never);
    let code = -1;
    const leave = vi.spyOn(process, "exit").mockImplementation(((c?: number) => {
      code = c ?? 0;
      throw new Error("__exit__");
    }) as never);
    try {
      await call();
    } catch (err) {
      if ((err as Error).message !== "__exit__") throw err;
    } finally {
      out.mockRestore();
      leave.mockRestore();
    }
    return { out: written.join(""), code };
  }

  it("prints the envelope, waits for it to be written, and exits with its code", async () => {
    const done = await asProcess(() => runApi(["get_profile"]));
    expect(done.code).toBe(0);
    expect(envelopeOf(done.out).ok).toBe(true);
    const wrong = await asProcess(() => runApi(["frobnicate"]));
    expect(wrong.code).toBe(2);
    expect(envelopeOf(wrong.out).ok).toBe(false);
  });

  it("`devcoach --help` lists it, and the dispatcher hands every word through", async () => {
    const argv = process.argv;
    try {
      process.argv = ["node", "bin", "api", "--json", "skip_lesson"];
      const viaCommander = await asProcess(() => runCli());
      expect(viaCommander.code).toBe(0);
      expect(envelopeOf(viaCommander.out).result.input.required).toEqual(["reason"]);
      process.argv = ["node", "bin", "api", "skip_lesson", "-"];
      // "-" reaches the command as it is (it would read stdin: this process's is not JSON)
      process.argv = ["node", "bin", "--help"];
      const help = await asProcess(() => runCli());
      expect(help.out).toMatch(/^ {2}api \[arguments\.\.\.\]/m);
    } finally {
      process.argv = argv;
    }
  });

  it("src/bin.ts hands `api` to its own file, before the human CLI ever loads", () => {
    const root = join(dirname(fileURLToPath(import.meta.url)), "..");
    const bin = readFileSync(join(root, "src", "bin.ts"), "utf8");
    const api = bin.indexOf('cmd === "api"');
    expect(api).toBeGreaterThan(0);
    expect(bin.indexOf('import("./cli/api")')).toBeGreaterThan(api);
    expect(bin.indexOf('import("./cli/api")')).toBeLessThan(
      bin.indexOf('import("./cli/commands")'),
    );
    // …and the command loads the registry, never Commander, the installer or the dashboard
    const source = readFileSync(join(root, "src", "cli", "api.ts"), "utf8");
    const imported = [...source.matchAll(/from "([^"]+)"/g)].map((match) => match[1]);
    expect(imported.sort()).toEqual([
      "../api/operation",
      "../api/operations",
      "../api/transport",
      "../core/db",
      "./diagnostics",
      "node:stream/consumers",
      "zod",
    ]);
    // the doctor behind get_diagnostics is loaded on demand, never with the command
    const diagnostics = readFileSync(join(root, "src", "cli", "diagnostics.ts"), "utf8");
    expect(diagnostics).toContain('await import("./install")');
    expect(diagnostics).not.toMatch(/^import .* from "\.\/install"/m);
  });
});

// A real shell, a real child process: what the skill's transport file promises a model. The
// arguments go in single quotes, where a shell expands nothing, and an apostrophe is written
// '\'' — the form Claude Code's own shell guard lets through (it refuses a heredoc whose body
// holds a brace beside a quote, quoted delimiter or not: seen on 2.1.340).
describe.skipIf(process.platform === "win32")("single quotes hand the JSON over untouched", () => {
  const root = join(dirname(fileURLToPath(import.meta.url)), "..");
  const BIN = `"${process.execPath}" "${join(root, "node_modules", "tsx", "dist", "cli.mjs")}" "${join(root, "src", "bin.ts")}"`;
  // Everything a shell would expand, run or strip: $VAR, $(…), backticks, both quotes, a
  // backslash before a newline, a nested heredoc with the delimiter word, history, redirections.
  const hostile = [
    "The shell expands `$HOME`, runs `$(date)` and `` `whoami` `` unless the delimiter is quoted.",
    "",
    "```sh",
    "echo \"it's $USER's turn\" | sed 's/\\$/dollar/g'",
    "cat <<JSON",
    "nested $heredoc",
    "JSON",
    "printf '%s\\n' \"back\\\\slash\" \\",
    "  && echo done > /dev/null 2>&1",
    "```",
    "",
    "A Windows path `C:\\Users\\me\\file.txt`, a regex `/^\\d+\\s*$/`, a tab\there, 🎓, `!history`.",
    "",
    "💡 **Senior tip:** quote the delimiter (`<<'JSON'`) and nothing inside is expanded.",
  ].join("\n");

  /** The JSON as the skill has a model write it: in single quotes, each apostrophe as '\''. */
  const singleQuoted = (json: string): string => `'${json.replaceAll("'", "'\\''")}'`;

  for (const shell of ["sh", "bash", "zsh"]) {
    const found = spawnSync(shell, ["-c", "exit 0"]).status === 0;
    it.skipIf(!found)(`${shell}: body, title and summary arrive byte for byte`, () => {
      const args = {
        ...lesson("quoting-probe", hostile),
        title: 'It\'s "quoted": $HOME, `backticks` & $(subshells)',
        summary: "Untouched: $PATH, `cmd`, 'single', \"double\", \\n.",
      };
      const json = JSON.stringify(args);
      expect(json).toContain("'");
      // the same lesson twice: as the one argument, and on stdin through a quoted heredoc
      const scripts = [
        `${BIN} api log_lesson ${singleQuoted(json)}`,
        `${BIN} api log_lesson - <<'JSON'\n${json}\nJSON\n`,
      ];
      for (const script of scripts) {
        const home = mkdtempSync(join(tmpdir(), "dc-api-"));
        const out = execFileSync(shell, ["-c", script], {
          cwd: root,
          encoding: "utf8",
          env: { ...process.env, HOME: home, USERPROFILE: home, NO_COLOR: "1" },
        });
        const env = { ...process.env, HOME: home, USERPROFILE: home, NO_COLOR: "1" };
        expect(JSON.parse(out)).toMatchObject({ ok: true, result: { id: "quoting-probe" } });
        // log_lesson does not send the lesson back: what it stored is read from the log.
        const read = `${BIN} api get_lessons '{"lesson_id":"quoting-probe"}'`;
        const [saved] = JSON.parse(
          execFileSync(shell, ["-c", read], { cwd: root, encoding: "utf8", env }),
        ).result;
        expect(saved.body).toBe(hostile);
        expect(saved.title).toBe(args.title);
        expect(saved.summary).toBe(args.summary);
      }
    });
  }

  it("the exit status of the real process: 0, 1, 2", () => {
    const home = mkdtempSync(join(tmpdir(), "dc-api-"));
    const run = (rest: string) =>
      spawnSync("sh", ["-c", `${BIN} api ${rest}`], {
        cwd: root,
        encoding: "utf8",
        env: { ...process.env, HOME: home, USERPROFILE: home, NO_COLOR: "1" },
      });
    const done = run("get_profile");
    expect([done.status, JSON.parse(done.stdout).ok]).toEqual([0, true]);
    const failed = run("skip_lesson");
    expect([failed.status, JSON.parse(failed.stdout).ok]).toEqual([1, false]);
    const usage = run("frobnicate");
    expect([usage.status, JSON.parse(usage.stdout).ok]).toEqual([2, false]);
    // a bare apostrophe ends the quotes — the shell never starts the command: why the skill
    // has every one written as '\''
    const apostrophe = run(`skip_lesson '{"reason":"the user's question"}'`);
    expect(apostrophe.status).not.toBe(0);
    expect(apostrophe.stdout).toBe("");
    const escaped = run(`skip_lesson '{"reason":"the user'\\''s question"}'`);
    expect([escaped.status, JSON.parse(escaped.stdout).ok]).toEqual([0, true]);
  });
});
