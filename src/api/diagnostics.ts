// The diagnosis of devcoach's wiring and pacing, as data. The diagnosis itself is the doctor's
// (src/cli/install.ts): it reads the clients' own config files and knows every install shape,
// none of which belongs to an operation. This file is the port between the two: a transport
// that offers operations says who makes the report (`provideDiagnostics`), and the
// get_diagnostics operation asks for it — so there is one doctor, whoever asks.

/** `ok` is fine, `warn` deserves a look, `bad` stops devcoach from coaching, `info` is detail. */
export type DiagnosticLevel = "ok" | "warn" | "bad" | "info";

export interface DiagnosticLine {
  level: DiagnosticLevel;
  text: string;
}

export interface DiagnosticSection {
  title: string;
  lines: DiagnosticLine[];
}

export interface Diagnostics {
  /** The report as the `doctor` command prints it, without colours: show it as it is. */
  text: string;
  sections: DiagnosticSection[];
  /** How many lines are `bad`, and how many `warn`. */
  problems: number;
  warnings: number;
}

type Provider = () => Diagnostics | Promise<Diagnostics>;

let provider: Provider | null = null;

/** Say who makes the report (null: nobody). A transport calls it once, before it offers the operations. */
export function provideDiagnostics(make: Provider | null): void {
  provider = make;
}

/** The report, or null where no transport said who makes it. */
export async function collectDiagnostics(): Promise<Diagnostics | null> {
  return provider ? await provider() : null;
}
