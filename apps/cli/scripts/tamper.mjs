// Demo helper: flip one bit in a capsule's compressed bytes to show tamper detection.
import { readFileSync, writeFileSync } from "node:fs";

const [input, output] = process.argv.slice(2);
if (!input || !output) {
  console.error("usage: node apps/cli/scripts/tamper.mjs <in.rcap.json.gz> <out.rcap.json.gz>");
  process.exit(2);
}
const bytes = readFileSync(input);
const tampered = Buffer.from(bytes);
tampered[tampered.length - 9] = (tampered[tampered.length - 9] ?? 0) ^ 0x01;
writeFileSync(output, tampered);
console.log(`wrote tampered copy (${tampered.length} bytes) to ${output}`);
