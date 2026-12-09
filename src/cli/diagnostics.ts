// The doctor's report as data, for the get_diagnostics operation (src/api/diagnostics.ts is the
// port, this file the adapter). There is one doctor, `cmdDoctor`: its lines are kept instead of
// printed, and read back by the three forms it writes them in — a section title at the margin,
// a finding behind its mark (✓ → ✗), and detail indented under either.
import { stripVTControlCharacters } from "node:util";
import {
  type DiagnosticLevel,
  type DiagnosticSection,
  type Diagnostics,
  provideDiagnostics,
} from "../api/diagnostics";

const MARKS: Record<string, DiagnosticLevel> = { "✓": "ok", "→": "warn", "✗": "bad" };
const FINDING = /^ {2}([✓→✗]) (.*)$/u;

/** The doctor's printed lines as sections of findings. The first title is the report's own. */
export function toDiagnostics(printed: string[]): Diagnostics {
  const lines = printed.map((line) => stripVTControlCharacters(line));
  const sections: DiagnosticSection[] = [];
  for (const line of lines) {
    if (line.trim() === "") continue;
    const finding = FINDING.exec(line);
    if (!line.startsWith(" ")) sections.push({ title: line.trim(), lines: [] });
    else if (finding)
      sections
        .at(-1)
        ?.lines.push({ level: MARKS[finding[1] ?? ""] ?? "info", text: finding[2] ?? "" });
    else sections.at(-1)?.lines.push({ level: "info", text: line.trim() });
  }
  const count = (level: DiagnosticLevel): number =>
    sections.reduce((sum, s) => sum + s.lines.filter((l) => l.level === level).length, 0);
  return {
    text: lines.join("\n").trim(),
    sections: sections.filter((section) => section.lines.length > 0),
    problems: count("bad"),
    warnings: count("warn"),
  };
}

/**
 * Let the diagnostics operation ask the doctor. A transport calls this once before it offers the
 * operations; the doctor (and all it imports) loads only when a report is asked for.
 */
export function wireDiagnostics(): void {
  provideDiagnostics(async () => {
    const { doctorLines } = await import("./install");
    return toDiagnostics(doctorLines());
  });
}
