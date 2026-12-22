import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { readStrictly } from "../scripts/lib/strict-zip.mjs";
import { createServer } from "../src/mcp/server";

// Repo root = tests/ → ..  (the manifest is a static repo file, not runtime code).
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const readJson = (...p: string[]) => JSON.parse(readFileSync(join(root, ...p), "utf8"));

describe("Claude Desktop extension manifest (mcpb/manifest.json)", () => {
  const manifest = readJson("mcpb", "manifest.json");
  const pkg = readJson("package.json");

  it("is pinned to the released version and branded consistently", () => {
    expect(manifest.name).toBe("devcoach");
    expect(manifest.display_name).toBe("devcoach");
    expect(manifest.version).toBe(pkg.version);
    expect(manifest.license).toBe(pkg.license);
    // The .mcpb is a self-contained bundle that still needs the host's Node (node:sqlite) — the
    // runtime floor Claude Desktop checks must match the package's engines floor.
    expect(manifest.compatibility.runtimes.node).toBe(pkg.engines.node);
    // biome-ignore lint/suspicious/noTemplateCurlyInString: literal mcpb placeholder, not a template
    expect(manifest.server.mcp_config.args).toEqual(["${__dirname}/dist/bin.js", "mcp"]);
  });

  it("advertises exactly the tools and prompt the MCP server registers", async () => {
    const [ct, st] = InMemoryTransport.createLinkedPair();
    const server = createServer();
    await server.connect(st);
    const client = new Client({ name: "t", version: "1.0.0" });
    await client.connect(ct);
    const live = (await client.listTools()).tools.map((t) => t.name).sort();
    const prompts = (await client.listPrompts()).prompts.map((p) => p.name);
    await client.close();
    await server.close();

    const declared = (manifest.tools as { name: string }[]).map((t) => t.name).sort();
    expect(declared).toEqual(live);
    expect((manifest.prompts as { name: string }[]).map((p) => p.name)).toEqual(prompts);
  });
});

// Claude Desktop reads a .mcpb with a strict zip reader (yauzl): bytes after the end of the archive
// that its comment length does not count are refused. `mcpb sign` writes exactly that, and the
// self-signed 3.0.0 release did not install ("Invalid comment length. Expected: 2264. Found: 0").
// The build opens its own output with the same reader (scripts/build-mcpb.mjs).
describe("the .mcpb opens as Claude Desktop reads it", () => {
  const folder = mkdtempSync(join(tmpdir(), "dc-mcpb-"));
  const archive = zipSync({ "manifest.json": strToU8("{}"), "dist/bin.js": strToU8("// bundle") });
  /** What `mcpb sign` appends: a header, the block's length, the PKCS#7 bytes, a footer. */
  const signature = Buffer.concat([
    Buffer.from("MCPB_SIG_V1"),
    Buffer.from([4, 0, 0, 0]),
    Buffer.from("pkcs"),
    Buffer.from("MCPB_SIG_END"),
  ]);
  const write = (name: string, bytes: Uint8Array) => {
    const file = join(folder, name);
    writeFileSync(file, bytes);
    return file;
  };

  it("a plain archive opens, every entry read through", async () => {
    await expect(readStrictly(write("plain.mcpb", archive))).resolves.toBe(2);
  });

  it("a signature block the archive does not count is refused, as Claude Desktop refuses it", async () => {
    const signed = write("signed.mcpb", Buffer.concat([archive, signature]));
    await expect(readStrictly(signed)).rejects.toThrow(
      `Invalid comment length. Expected: ${signature.length}. Found: 0.`,
    );
    // Counted as the archive's comment, the same bytes are a valid zip.
    const counted = Buffer.concat([archive, signature]);
    counted.writeUInt16LE(signature.length, archive.length - 2);
    await expect(readStrictly(write("counted.mcpb", counted))).resolves.toBe(2);
  });

  it("no build, script or release job signs it", () => {
    const read = (...p: string[]) => readFileSync(join(root, ...p), "utf8");
    expect(Object.keys(readJson("package.json").scripts)).not.toContain("mcpb:sign");
    expect(read("scripts", "build-mcpb.mjs")).not.toContain('"sign"');
    const ci = read(".github", "workflows", "ci.yml");
    expect(ci).not.toMatch(/mcpb:sign|mcpb sign|MCPB_CERT|MCPB_KEY/);
    expect(ci).toContain("run: npm run mcpb");
  });
});
