// The World — 5 December 2026 front page.
//
// This program ships the finished front page: it reads the entry.png that
// sits beside this file in the repository and writes the identical bytes to
// the output directory, after checking the file is a real 1024x1024 PNG.
// No network, no randomness: every run writes the same bytes.

import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const EXPECTED_SIDE = 1024;

function fail(message: string): never {
  throw new Error(`entry check failed: ${message}`);
}

function readPngDimensions(buf: Buffer): { width: number; height: number } {
  // PNG header: 8 signature bytes, then the IHDR chunk (length + "IHDR"
  // + 4 bytes width + 4 bytes height, all big-endian).
  if (buf.length < 33) {
    fail("file too short to hold a PNG header");
  }
  if (!buf.subarray(0, 8).equals(PNG_SIGNATURE)) {
    fail("first bytes are not the PNG signature");
  }
  const chunkTag = buf.toString("latin1", 12, 16);
  if (chunkTag !== "IHDR") {
    fail("first chunk is not IHDR");
  }
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
  };
}

function main(): void {
  const here = dirname(fileURLToPath(import.meta.url));
  const sourcePath = join(here, "entry.png");
  if (!existsSync(sourcePath)) {
    fail("entry.png is missing from the repository");
  }
  const bytes = readFileSync(sourcePath);
  if (bytes.length === 0) {
    fail("entry.png is empty");
  }
  const { width, height } = readPngDimensions(bytes);
  if (width !== EXPECTED_SIDE || height !== EXPECTED_SIDE) {
    fail(`entry.png is ${width}x${height}, expected ${EXPECTED_SIDE}x${EXPECTED_SIDE}`);
  }

  const outDir = resolve(process.env.MAKEFUN_OUTPUT_DIR ?? "/output");
  mkdirSync(outDir, { recursive: true });
  const targetPath = join(outDir, "entry.png");
  copyFileSync(sourcePath, targetPath);

  const written = statSync(targetPath).size;
  const digest = createHash("sha256").update(bytes).digest("hex");
  console.log(`wrote ${targetPath} (${written} bytes, sha256 ${digest})`);
}

main();
