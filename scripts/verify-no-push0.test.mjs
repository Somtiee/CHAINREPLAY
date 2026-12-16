// Self-test for scripts/verify-no-push0.mjs: proves the decoder detects real executable PUSH0 and ignores
// 0x5F bytes that appear only inside PUSH immediate data. Run with: node scripts\verify-no-push0.test.mjs
import assert from "node:assert/strict";
import { decode } from "./verify-no-push0.mjs";

function offsets(hex) {
  return decode(hex).push0Offsets;
}

// 1. Executable PUSH0 is detected (0x5f then STOP).
assert.deepEqual(offsets("0x5f00"), [0], "bare PUSH0 must be detected");

// 2. PUSH0 after a PUSH1: 0x60 0x5f 0x00 -> PUSH1 0x5f, STOP. The 0x5f is immediate data, not an opcode.
assert.deepEqual(offsets("0x605f00"), [], "0x5f inside PUSH1 data must be ignored");

// 3. PUSH2 containing 0x5f5f: 0x61 0x5f 0x5f 0x00.
assert.deepEqual(offsets("0x615f5f00"), [], "0x5f inside PUSH2 data must be ignored");

// 4. PUSH32 with 0x5f bytes in data, followed by a real PUSH0.
// PUSH32 occupies 1 + 32 = 33 bytes (offsets 0..32); the next opcode is at offset 33.
const push32 = "0x7f" + "5f".repeat(32) + "5f00";
assert.deepEqual(offsets(push32), [33], "only the trailing real PUSH0 is detected");

// 5. Multiple real PUSH0: 0x5f 0x5f.
assert.deepEqual(offsets("0x5f5f"), [0, 1], "two consecutive PUSH0 detected");

// 6. 0x5f after an INVALID-adjacent byte is still decoded as PUSH0 (decoder must not stop early).
assert.deepEqual(offsets("0xfe5f"), [1], "PUSH0 after INVALID is still decoded");

// 7. Truncated PUSH32 at end of bytecode does not crash.
assert.deepEqual(offsets("0x7f5f"), [], "truncated PUSH32 must not crash or misreport");

console.log("verify-no-push0 decoder self-test: 7/7 passed");
