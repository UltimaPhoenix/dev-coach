// A zip read the way Claude Desktop reads a .mcpb: with yauzl, a strict reader. Its words are the
// ones Claude Desktop showed for the 3.0.0 release ("Invalid comment length. Expected: 2264.
// Found: 0"), where unzip, Python's zipfile and fflate all read the same file without a word: they
// find the end of the archive by searching for it, and ignore what follows. So the build opens its
// own output with this reader, every entry to its last byte, and stops on any refusal.
import yauzl from "yauzl";

/**
 * Resolves with the number of entries, or rejects with yauzl's own message. Reading each entry
 * through checks its sizes against the directory too.
 */
export function readStrictly(file) {
  return new Promise((resolve, reject) => {
    yauzl.open(file, { lazyEntries: true }, (opened, zip) => {
      if (opened) return reject(opened);
      let entries = 0;
      zip.on("error", reject);
      zip.on("end", () => resolve(entries));
      zip.on("entry", (entry) => {
        entries += 1;
        if (entry.fileName.endsWith("/")) return zip.readEntry();
        zip.openReadStream(entry, (failed, stream) => {
          if (failed) return reject(failed);
          stream.on("error", reject);
          stream.on("end", () => zip.readEntry());
          stream.resume();
        });
      });
      zip.readEntry();
    });
  });
}
