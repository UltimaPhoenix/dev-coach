// Per-test-file isolation: redirect HOME to a unique temp dir so withConnection() (which reads
// ~/.devcoach from homedir at import) never touches the real database. Runs before each test file.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = mkdtempSync(join(tmpdir(), "dc-test-"));
process.env.HOME = home;
process.env.USERPROFILE = home; // os.homedir() reads USERPROFILE on Windows, HOME elsewhere
// Claude Desktop's config lives under %APPDATA% on Windows: never the real one from a test.
process.env.APPDATA = join(home, "AppData", "Roaming");
process.env.LOCALAPPDATA = join(home, "AppData", "Local");
// On Linux it lives under XDG_CONFIG_HOME, which CI runners and many desktops set.
process.env.XDG_CONFIG_HOME = join(home, ".config");
process.env.NO_COLOR = "1";
// Dates are shown, and days cut, on the local clock: one zone for every machine the suite runs
// on. tests/local-time.test.ts sets its own zones, and each test file runs in its own process.
process.env.TZ = "UTC";
// The transport is read from the environment (src/api/transport.ts): the suite runs as today's
// setup unless a test says otherwise, whatever this shell exports.
delete process.env.DEVCOACH_TRANSPORT;
delete process.env.DEVCOACH_COMMAND;
