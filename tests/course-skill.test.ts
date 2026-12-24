import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { strFromU8, unzipSync } from "fflate";
import { describe, expect, it } from "vitest";

// A course is read in its document. When the last step is registered the user has not opened
// it, so a check asked in chat at that moment is a question about a page nobody has seen: the
// skill hands the course over with one yes/no question (open it now?) and teaches in chat only
// on request. The rule is repeated where the skill may not be in view (the /devcoach:course
// command here; create_course's reply_check in mcp.test.ts), and a copy that drifts back to
// "teach one step per message" brings the old behaviour with it.
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (...parts: string[]) => readFileSync(join(root, ...parts), "utf8");
const flat = (text: string) => text.replace(/\s+/g, " ");

const course = read("assets", "references", "course.md");
const command = read("plugin", "commands", "course.md");
const skill = read("assets", "SKILL.md");

/** The text of `## <n>. …` up to the next numbered section. */
function section(n: number): string {
  const start = course.indexOf(`\n## ${n}. `);
  const end = course.indexOf(`\n## ${n + 1}. `);
  expect(start, `section ${n}`).toBeGreaterThan(-1);
  return flat(course.slice(start, end > -1 ? end : undefined));
}

describe("course skill: where a written course is followed", () => {
  it("hands the course over when the document is written: open it now, or not", () => {
    const handOver = section(5);
    expect(handOver).toContain("## 5. Hand over");
    expect(handOver).toContain("**Do not start teaching on your own**");
    // what the user already asked for is not asked again
    expect(handOver).toContain("no question: do that at once");
    expect(handOver).toContain("**Otherwise ask ONE question**, as a Yes / No choice");
    expect(handOver).toContain("Open it now?");
    // yes: the tool takes the user to the course itself, and the link is always given
    expect(handOver).toContain("**Yes** → `open_ui({course_id, open: true})`");
    expect(handOver).toContain("Reply with that link — always");
    // no: nothing opens and nothing starts
    expect(handOver).toContain("**No** → open nothing and start nothing");
    // either answer ends with how to open it from now on: the prompt, the commands, the links —
    // taken from create_course's data, because the command depends on the install
    expect(handOver).toContain("**After either answer, the tip: how to open the course from now");
    expect(handOver).toContain("`how_to_open`");
    for (const way of ["`prompt`", "`slash_command`", "`terminal`", "`page`", "`file`"]) {
      expect(handOver, way).toContain(way);
    }
    expect(handOver).toContain("`file://` + `document_path`");
    expect(handOver).toContain("Give a link wherever one exists");
    // the chat is named, as the second choice
    expect(handOver).toContain("**Then say that the chat is possible, and that you do not");
    expect(handOver).toContain("but I don't recommend it");
    expect(handOver).toContain("never offered as an equal choice and never started unasked");
    // the closing is short, and a check's answer never leaks into it
    expect(handOver).toContain("**never the answer to a check**");
    // no artifact talk in a session that cannot publish one
    expect(handOver).toContain("**Only when this session has an Artifact tool you can call**");
  });

  it("teaches in chat only when the user asks for it", () => {
    const chat = section(6);
    expect(chat).toContain("## 6. In the chat — one step per message, when the user asks for it");
    // asked for, it still says once that the page is the better place
    expect(chat).toContain("It is the second choice");
    expect(chat).toContain("Once, not at every step");
    // the dashboard may have moved the progress since the last message
    expect(chat).toContain("`get_courses({course_id})`");
    // a question about a step is answered, and does not turn the course into a chat course
    expect(chat).toContain("It does not switch the course to the chat");
    expect(section(4)).not.toMatch(/teach one step per message/i);
  });

  it("no copy of the rule teaches by default", () => {
    // The skill's body holds no copy of the rule: it sends to the reference, which has it once.
    expect(flat(skill)).toContain("`references/course.md`");
    expect(flat(skill)).not.toMatch(/step per message|teach (it|a step|one step) in (the )?chat/i);
    expect(flat(course)).toContain("you teach it in chat only when they ask for that");
    const body = flat(command);
    expect(body).toContain("do NOT start teaching it on your own");
    expect(body).toContain("If the user already said what they want next, do that at once");
    expect(body).toContain("ask ONE Yes / No question, whether to open the course now");
    expect(body).toContain("Teach one step per message only when the user asks for the chat");
    // the closing tip and the line about the chat travel with the command too
    expect(body).toContain("with `how_to_open` from `create_course` exactly as returned");
    expect(body).toContain("can also be taken here in the chat if they ask for it");
    expect(body).toContain("you do not recommend it");
    expect(body).not.toMatch(/and teach one step per message, marking progress/);
  });

  it("keeps the upload disclosure on the artifact offer", () => {
    expect(section(5)).toContain("**uploads a copy to claude.ai**");
    expect(section(5)).toContain("Never publish without that yes");
    expect(flat(command)).toContain("saying it uploads to claude.ai");
  });

  it("the document's help line points at the agent: contract, skeleton and demo courses", () => {
    const line = "Stuck on this step? Ask your agent — it can explain it another way.";
    const taughtInChat = "that's where the course is being taught";
    expect(flat(course).split(line)).toHaveLength(3); // the contract's prose and its skeleton
    expect(flat(course)).not.toContain(taughtInChat);
    const fixture = unzipSync(readFileSync(join(root, "scripts", "screenshots", "fixture.zip")));
    const documents = Object.entries(fixture).filter(([name]) => name.endsWith("/index.html"));
    expect(documents).toHaveLength(2);
    for (const [name, bytes] of documents) {
      const html = strFromU8(bytes);
      expect(html, name).toContain(line);
      expect(html, name).not.toContain(taughtInChat);
    }
  });
});
