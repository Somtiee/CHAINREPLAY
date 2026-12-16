import { describe, expect, it } from "vitest";
import { CORE_PACKAGE_NAME, CORE_PACKAGE_VERSION } from "./index.js";

describe("@chainreplay/core scaffold", () => {
  it("exports its package identity", () => {
    expect(CORE_PACKAGE_NAME).toBe("@chainreplay/core");
    expect(CORE_PACKAGE_VERSION).toBe("0.0.0");
  });
});
