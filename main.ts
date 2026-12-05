// The World — Saturday 5 December 2026.
// A self-check for the entry image, then the hand-over: it must be a
// complete PNG, exactly 1024 by 1024 pixels, and fit inside one mebibyte.
// It walks every chunk, re-computes every CRC, and inflates the pixel
// data to prove the image is intact, not just well labelled — and then it
// drops a copy into the folder named by MAKEFUN_OUTPUT_DIR (or /output
// when that variable is absent), because the grade run looks for
// entry.png there. Run: node main.ts

import { inflateSync } from "node:zlib";
import { copyFileSync, mkdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const SIGNATURE = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
]);
const BYTE_CEILING = 1024 * 1024;
const EXPECTED_W = 1024;
const EXPECTED_H = 1024;

const folder = dirname(fileURLToPath(import.meta.url));
const imagePath = resolve(folder, "entry.png");

const issues: string[] = [];
const findings: string[] = [];

function makeCrc(): (data: Buffer) => number {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let value = n;
    for (let bit = 0; bit < 8; bit += 1) {
      value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    }
    table[n] = value;
  }
  return (data: Buffer) => {
    let crc = 0xffffffff;
    for (const byte of data) {
      crc = table[(crc ^ byte) & 0xff] ^ (crc >>> 8);
    }
    return (crc ^ 0xffffffff) >>> 0;
  };
}

const crcOf = makeCrc();

type Chunk = { kind: string; payload: Buffer };

function readChunks(image: Buffer): Chunk[] {
  const out: Chunk[] = [];
  let cursor = SIGNATURE.length;
  while (cursor + 8 <= image.length) {
    const size = image.readUInt32BE(cursor);
    const kind = image.toString("latin1", cursor + 4, cursor + 8);
    const start = cursor + 8;
    const end = start + size;
    if (end + 4 > image.length) {
      issues.push(`chunk ${kind} runs past the end of the file`);
      break;
    }
    const payload = image.subarray(start, end);
    const want = image.readUInt32BE(end);
    const got = crcOf(Buffer.concat([Buffer.from(kind, "latin1"), payload]));
    if (want !== got) {
      issues.push(`chunk ${kind} fails its CRC check`);
    }
    out.push({ kind, payload: Buffer.from(payload) });
    cursor = end + 4;
    if (kind === "IEND") {
      if (cursor !== image.length) {
        issues.push("bytes remain after the IEND chunk");
      }
      break;
    }
  }
  return out;
}

function verifyImage(): void {
  const image = readFileSync(imagePath);
  findings.push(`entry.png is ${image.length} bytes`);
  if (image.length > BYTE_CEILING) {
    issues.push("file exceeds the 1 MiB ceiling");
  }
  if (!image.subarray(0, SIGNATURE.length).equals(SIGNATURE)) {
    issues.push("file does not start with the PNG signature");
    return;
  }

  const chunks = readChunks(image);
  const head = chunks[0];
  if (!head || head.kind !== "IHDR" || head.payload.length !== 13) {
    issues.push("first chunk is not a 13-byte IHDR");
    return;
  }
  const width = head.payload.readUInt32BE(0);
  const height = head.payload.readUInt32BE(4);
  const depth = head.payload[8];
  const colour = head.payload[9];
  findings.push(
    `IHDR ${width}x${height}, depth ${depth}, colour ${colour}`,
  );
  if (width !== EXPECTED_W || height !== EXPECTED_H) {
    issues.push(`size is ${width}x${height}, expected 1024x1024`);
  }
  if (depth !== 8) {
    issues.push(`bit depth is ${depth}, expected 8`);
  }
  if (colour !== 2 && colour !== 6) {
    issues.push(`colour type is ${colour}, expected 2 or 6`);
  }
  if (head.payload[10] !== 0 || head.payload[11] !== 0) {
    issues.push("IHDR compression or filter method is not zero");
  }

  const idat = chunks.filter((chunk) => chunk.kind === "IDAT");
  // IDAT chunks must sit together: any other chunk wedged between two
  // IDAT chunks breaks the image stream, even with correct CRCs.
  const firstIdat = chunks.findIndex((chunk) => chunk.kind === "IDAT");
  const lastIdat = chunks.length - 1 - [...chunks].reverse().findIndex(
    (chunk) => chunk.kind === "IDAT",
  );
  if (firstIdat >= 0 && chunks.slice(firstIdat, lastIdat + 1)
      .some((chunk) => chunk.kind !== "IDAT")) {
    issues.push("IDAT chunks are not contiguous");
  }
  if (idat.length === 0) {
    issues.push("no IDAT chunk present");
  } else {
    const payloadBytes = idat.reduce((sum, c) => sum + c.payload.length, 0);
    findings.push(`${idat.length} IDAT chunk(s), ${payloadBytes} bytes`);
    const channels = colour === 6 ? 4 : 3;
    const expectedRaw = height * (1 + width * channels);
    try {
      const raw = inflateSync(Buffer.concat(idat.map((c) => c.payload)));
      findings.push(`pixel data inflates to ${raw.length} bytes`);
      if (raw.length !== expectedRaw) {
        issues.push(
          `pixel data inflates to ${raw.length} bytes, expected ${expectedRaw}`,
        );
      }
    } catch (error) {
      issues.push(`IDAT payload will not inflate: ${(error as Error).message}`);
    }
  }

  const tail = chunks[chunks.length - 1];
  if (!tail || tail.kind !== "IEND") {
    issues.push("file does not end with an IEND chunk");
  }
}

// Validation alone is not enough: the grade run executes this script and
// then looks for the picture in the output folder, so the entry has to be
// placed there as well.
function placeInOutputFolder(): void {
  const outFolder = resolve(process.env.MAKEFUN_OUTPUT_DIR ?? "/output");
  mkdirSync(outFolder, { recursive: true });
  const target = resolve(outFolder, "entry.png");
  copyFileSync(imagePath, target);
  // Prove the hand-over is exact: read the copy back and compare it
  // byte for byte with the original before calling the run a success.
  const master = readFileSync(imagePath);
  const placed = readFileSync(target);
  if (!placed.equals(master)) {
    issues.push("placed copy differs from entry.png");
    return;
  }
  if (placed.length > BYTE_CEILING) {
    issues.push("placed copy exceeds the 1 MiB ceiling");
  }
  findings.push(`placed ${target} (${placed.length} bytes, byte-identical)`);
}

verifyImage();
if (issues.length === 0) {
  placeInOutputFolder();
}
for (const finding of findings) {
  console.log("check: " + finding);
}
if (issues.length > 0) {
  for (const issue of issues) {
    console.error("FAIL: " + issue);
  }
  process.exit(1);
}
console.log("entry.png is valid");
