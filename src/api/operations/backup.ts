// Backup and restore: the whole of the user's coaching data as one zip on their own disk.
// The transport carries a path, never the bytes: devcoach runs on the user's machine.
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute } from "node:path";
import { z } from "zod";
import * as db from "../../core/db";
import { defineOperation, fail, ok } from "../operation";

/** A backup far beyond any real one is not read into memory. */
const MAX_BACKUP_BYTES = 256 * 1024 * 1024;

const zipPath = (what: string) =>
  z
    .string()
    .min(1)
    .refine(isAbsolute, "Give an absolute path")
    .refine((path) => path.toLowerCase().endsWith(".zip"), "The file name must end in .zip")
    .describe(what);

const isFile = (path: string): boolean => {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
};

export const exportBackup = defineOperation({
  name: "export_backup",
  title: "Export Backup",
  description:
    "Write a full backup of the user's coaching data (settings, knowledge map, lessons, " +
    "notebook, courses) as one zip at `path`. Never overwrites: a path that already exists is " +
    "refused. Only when the user asks for a backup; tell them the path it reports.",
  input: z.object({
    path: zipPath(
      "Absolute path of the zip to write, in a folder that exists, e.g. " +
        "/Users/me/devcoach-backup.zip",
    ),
  }),
  output: z.object({
    path: z.string(),
    bytes: z.number().int(),
    lessons: z.number().int(),
    topics: z.number().int(),
    notebook: z.boolean(),
  }),
  annotations: { readOnly: false, destructive: false, idempotent: false, openWorld: false },
  run(args) {
    if (existsSync(args.path)) {
      return fail(
        `export_backup: ${args.path} already exists and was left as it is. Choose a name that ` +
          "is not taken (add today's date to it).",
      );
    }
    if (!existsSync(dirname(args.path))) {
      return fail(
        `export_backup: the folder ${dirname(args.path)} does not exist. Choose a folder that ` +
          "exists; devcoach does not create one.",
      );
    }
    try {
      const backup = db.withConnection((conn) => ({
        data: db.createBackupZip(conn),
        lessons: db.exportLessons(conn).length,
        topics: db.getKnowledgeEntries(conn).length,
      }));
      writeFileSync(args.path, backup.data, { flag: "wx" });
      return ok({
        path: args.path,
        bytes: backup.data.byteLength,
        lessons: backup.lessons,
        topics: backup.topics,
        notebook: existsSync(db.LEARNING_STATE_PATH),
      });
    } catch (err) {
      return fail(`export_backup failed: ${err instanceof Error ? err.message : err}`, err);
    }
  },
});

export const restoreBackup = defineOperation({
  name: "restore_backup",
  title: "Restore Backup",
  description:
    "Restore the user's coaching data from a devcoach backup zip at `path`. The backup's " +
    "settings, topic confidences and notebook REPLACE the current ones; its lessons and " +
    "courses are added, and those already present are skipped. Nothing is deleted. Only when " +
    "the user asks to restore, with the file they named.",
  input: z.object({ path: zipPath("Absolute path of the backup zip to read") }),
  output: z.object({
    settings: z.number().int(),
    topics: z.number().int(),
    groups: z.number().int(),
    lessons: z.number().int(),
    skipped: z.number().int(),
    invalid: z.number().int(),
    learning_state: z.number().int(),
    courses: z.number().int(),
  }),
  annotations: { readOnly: false, destructive: true, idempotent: true, openWorld: false },
  run(args) {
    if (!isFile(args.path)) {
      return fail(`restore_backup: no file at ${args.path}. Ask the user where the backup is.`);
    }
    if (statSync(args.path).size > MAX_BACKUP_BYTES) {
      return fail(`restore_backup: ${args.path} is too large to be a devcoach backup.`);
    }
    try {
      const data = readFileSync(args.path);
      return ok({ ...db.withConnection((conn) => db.restoreBackupZip(conn, data)) });
    } catch (err) {
      return fail(
        `restore_backup failed: ${err instanceof Error ? err.message : err}. The file must ` +
          "be a zip that devcoach's backup wrote.",
        err,
      );
    }
  },
});
