/**
 * CHAINREPLAY core package.
 *
 * Feature code lives in:
 *   - me-adapter: read-only ME network access, TraceTx, cache, tier-A inspection
 *   - decoder: validated ABI registry and plain-text calldata/event/revert decoding
 * Later tasks add replay, capsule and releaseguard.
 */
export const CORE_PACKAGE_NAME = "@chainreplay/core" as const;
export const CORE_PACKAGE_VERSION = "0.0.0" as const;

export * from "./me-adapter/index.js";
export * from "./decoder/index.js";
export * from "./replay/index.js";
export * from "./capsule/index.js";
export * from "./releaseguard/index.js";
