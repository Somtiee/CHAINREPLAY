// One-off helper: generate the local non-wallet Ed25519 attestation key if absent.
import { generateKeyPairSync } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const dir = join(process.cwd(), ".secrets");
mkdirSync(dir, { recursive: true, mode: 0o700 });
const file = join(dir, "capsule-ed25519.pem");
if (existsSync(file)) {
  console.log("attestation key already exists");
} else {
  const { privateKey } = generateKeyPairSync("ed25519");
  writeFileSync(file, privateKey.export({ type: "pkcs8", format: "pem" }), { mode: 0o600, flag: "wx" });
  console.log("generated non-wallet Ed25519 attestation key at .secrets/capsule-ed25519.pem");
}
