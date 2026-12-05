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
const MIN_FILE_SIZE = 50 * 1024;
const MAX_FILE_SIZE = 10 * 1024 * 1024;
const IEND_CRC = 0xae426082;

function fail(message: string): never {
  throw new Error(`entry check failed: ${message}`);
}

// Standard CRC-32 (IEEE 802.3, polynomial 0xEDB88320), computed inline so
// the program needs no dependency.
const CRC32_TABLE: Uint32Array = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of buf) {
    crc = CRC32_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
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

function verifyIhdr(buf: Buffer): void {
  // IHDR data is 13 bytes: width (4) + height (4) + bit depth (1)
  // + color type (1) + compression (1) + filter (1) + interlace (1).
  // Its stored CRC sits at bytes 29..33 and covers "IHDR" + the 13 data
  // bytes (bytes 12..29). A single flipped bit anywhere in the header
  // must be caught here.
  const storedCrc = buf.readUInt32BE(29);
  const computedCrc = crc32(buf.subarray(12, 29));
  if (storedCrc !== computedCrc) {
    fail(
      `IHDR CRC mismatch: stored 0x${storedCrc.toString(16).padStart(8, "0")}, ` +
        `computed 0x${computedCrc.toString(16).padStart(8, "0")}`,
    );
  }
  const bitDepth = buf[24];
  const colorType = buf[25];
  if (bitDepth !== 8) {
    fail(`unsupported IHDR bit depth ${bitDepth}, expected 8`);
  }
  if (colorType !== 2 && colorType !== 6) {
    fail(`unsupported IHDR color type ${colorType}, expected 2 (truecolor) or 6 (truecolor+alpha)`);
  }
}

function verifyIendTrailer(buf: Buffer): void {
  // A well-formed PNG ends with a 12-byte IEND chunk: length 0, tag
  // "IEND", and the fixed CRC 0xAE426082. A truncated or appended-to
  // file fails this check.
  if (buf.length < 12) {
    fail("file too short to hold a PNG IEND trailer");
  }
  const trailer = buf.subarray(buf.length - 12);
  const length = trailer.readUInt32BE(0);
  const tag = trailer.toString("latin1", 4, 8);
  const crc = trailer.readUInt32BE(8);
  if (length !== 0 || tag !== "IEND") {
    fail(`file does not end with an IEND chunk (length ${length}, tag ${JSON.stringify(tag)})`);
  }
  if (crc !== IEND_CRC) {
    fail(
      `IEND CRC mismatch: stored 0x${crc.toString(16).padStart(8, "0")}, ` +
        `expected 0x${IEND_CRC.toString(16).padStart(8, "0")}`,
    );
  }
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
  if (bytes.length < MIN_FILE_SIZE || bytes.length > MAX_FILE_SIZE) {
    fail(`entry.png is ${bytes.length} bytes, expected between ${MIN_FILE_SIZE} and ${MAX_FILE_SIZE}`);
  }
  const { width, height } = readPngDimensions(bytes);
  if (width !== EXPECTED_SIDE || height !== EXPECTED_SIDE) {
    fail(`entry.png is ${width}x${height}, expected ${EXPECTED_SIDE}x${EXPECTED_SIDE}`);
  }
  verifyIhdr(bytes);
  verifyIendTrailer(bytes);

  const outDir = resolve(process.env.MAKEFUN_OUTPUT_DIR ?? "/output");
  mkdirSync(outDir, { recursive: true });
  const targetPath = join(outDir, "entry.png");
  copyFileSync(sourcePath, targetPath);

  const written = statSync(targetPath).size;
  const digest = createHash("sha256").update(bytes).digest("hex");
  console.log(`wrote ${targetPath} (${written} bytes, sha256 ${digest})`);
}

main();
