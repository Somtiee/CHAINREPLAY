#!/usr/bin/env node
// Creates this install's Ed25519 capsule/report signing key if it does not exist yet. It is NOT a wallet key.
// Used by the Docker image at container start, so no key is ever baked into an image.
// Path: CAPSULE_SIGNING_KEY_PATH, or .secrets/capsule-ed25519.pem under the current directory.
import { generateKeyPairSync } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

const path = resolve(process.env.CAPSULE_SIGNING_KEY_PATH?.trim() || ".secrets/capsule-ed25519.pem");
if (existsSync(path)) {
  console.log("signing key: present");
} else {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const { privateKey } = generateKeyPairSync("ed25519");
  writeFileSync(path, privateKey.export({ type: "pkcs8", format: "pem" }), { mode: 0o600, flag: "wx" });
  console.log("signing key: generated a new local Ed25519 key (not a wallet key)");
}
