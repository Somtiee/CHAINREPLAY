import { describe, expect, it } from "vitest";
import { canonicalize, JcsError } from "./jcs.js";

function doubleFromBits(hex: string): number {
  const buffer = new ArrayBuffer(8);
  const view = new DataView(buffer);
  view.setBigUint64(0, BigInt("0x" + hex), false);
  return view.getFloat64(0, false);
}

describe("RFC 8785 JCS golden vectors", () => {
  it("Section 3.2.2/3.2.3 worked example produces the canonical string and UTF-8 bytes", () => {
    const input = {
      numbers: [333333333.33333329, 1e30, 4.5, 2e-3, 1e-27],
      string: "€$\u000f\u000aA'B\u0022\u005c\\\"\/",
      literals: [null, true, false]
    };
    const expected = '{"literals":[null,true,false],"numbers":[333333333.3333333,1e+30,4.5,0.002,1e-27],"string":"€$\\u000f\\nA\'B\\"\\\\\\\\\\"/"}';
    expect(canonicalize(input)).toBe(expected);
    expect(Buffer.from(canonicalize(input), "utf8")).toEqual(
      Buffer.from(
        "7b226c69746572616c73223a5b6e756c6c2c747275652c66616c73655d2c226e756d62657273223a5b3333333333333333332e333333333333332c31652b33302c342e352c302e3030322c31652d32375d2c22737472696e67223a22e282ac245c75303030665c6e4127425c225c5c5c5c5c222f227d",
        "hex"
      )
    );
  });

  it("Section 3.2.3 sorts property names by UTF-16 code units", () => {
    const input = {
      "€": "Euro Sign",
      "\r": "Carriage Return",
      "דּ": "Hebrew Letter Dalet With Dagesh",
      "1": "One",
      "😀": "Emoji: Grinning Face",
      "\u0080": "Control",
      "ö": "Latin Small Letter O With Diaeresis"
    };
    const canonical = canonicalize(input);
    // Exact canonical text: object keys follow UTF-16 code-unit order.
    const expected = '{\"\\r\":\"Carriage Return\",\"1\":\"One\",\"\u0080\":\"Control\",' +
      '\"\u00f6\":\"Latin Small Letter O With Diaeresis\",\"\u20ac\":\"Euro Sign\",' +
      '\"\ud83d\ude00\":\"Emoji: Grinning Face\",\"\ufb33\":\"Hebrew Letter Dalet With Dagesh\"}';
    expect(canonical).toBe(expected);
    expect(canonical.indexOf('"Carriage Return"')).toBeLessThan(canonical.indexOf('"One"'));
    expect(canonical.indexOf('"One"')).toBeLessThan(canonical.indexOf('"Control"'));
    expect(canonical.indexOf('"Control"')).toBeLessThan(canonical.indexOf('"Latin Small Letter O With Diaeresis"'));
    expect(canonical.indexOf('"Latin Small Letter O With Diaeresis"')).toBeLessThan(canonical.indexOf('"Euro Sign"'));
    expect(canonical.indexOf('"Euro Sign"')).toBeLessThan(canonical.indexOf('"Emoji: Grinning Face"'));
    expect(canonical.indexOf('"Emoji: Grinning Face"')).toBeLessThan(canonical.indexOf('"Hebrew Letter Dalet With Dagesh"'));
  });

  it("Section 3.2.3 plain English ordering: empty string, a, aa, ab", () => {
    const canonical = canonicalize({ ab: 1, a: 2, "": 3, aa: 4, b: 5 });
    expect(canonical).toBe('{"":3,"a":2,"aa":4,"ab":1,"b":5}');
  });

  it("Appendix B ECMAScript number serialization samples", () => {
    const samples: readonly [string, string][] = [
      ["0000000000000000", "0"],
      ["8000000000000000", "0"],
      ["0000000000000001", "5e-324"],
      ["8000000000000001", "-5e-324"],
      ["7fefffffffffffff", "1.7976931348623157e+308"],
      ["ffefffffffffffff", "-1.7976931348623157e+308"],
      ["4340000000000000", "9007199254740992"],
      ["c340000000000000", "-9007199254740992"],
      ["4430000000000000", "295147905179352830000"],
      ["44b52d02c7e14af5", "9.999999999999997e+22"],
      ["44b52d02c7e14af6", "1e+23"],
      ["44b52d02c7e14af7", "1.0000000000000001e+23"],
      ["444b1ae4d6e2ef4e", "999999999999999700000"],
      ["444b1ae4d6e2ef4f", "999999999999999900000"],
      ["444b1ae4d6e2ef50", "1e+21"],
      ["3eb0c6f7a0b5ed8c", "9.999999999999997e-7"],
      ["3eb0c6f7a0b5ed8d", "0.000001"],
      ["41b3de4355555553", "333333333.3333332"],
      ["41b3de4355555554", "333333333.33333325"],
      ["41b3de4355555555", "333333333.3333333"],
      ["41b3de4355555556", "333333333.3333334"],
      ["41b3de4355555557", "333333333.33333343"],
      ["becbf647612f3696", "-0.0000033333333333333333"],
      ["43143ff3c1cb0959", "1424953923781206.2"]
    ];
    for (const [bits, expected] of samples) {
      expect(canonicalize(doubleFromBits(bits))).toBe(expected);
    }
  });

  it("rejects NaN and Infinity", () => {
    expect(() => canonicalize(Number.NaN)).toThrow(JcsError);
    expect(() => canonicalize(Number.POSITIVE_INFINITY)).toThrow(JcsError);
    expect(() => canonicalize({ a: Number.NEGATIVE_INFINITY })).toThrow(JcsError);
  });

  it("rejects lone surrogates", () => {
    expect(() => canonicalize("\ud800")).toThrow(JcsError);
    expect(() => canonicalize({ "\udead": 1 })).toThrow(JcsError);
    expect(() => canonicalize("ok😀")).not.toThrow();
  });

  it("does not normalize Unicode or reorder arrays", () => {
    const nfc = "café";
    const nfd = "café";
    expect(canonicalize({ nfd, nfc, arr: [3, 1, 2] })).toBe('{"arr":[3,1,2],"nfc":"café","nfd":"café"}');
    expect(canonicalize([{ b: 1, a: 2 }, 1, null, false])).toBe('[{"a":2,"b":1},1,null,false]');
  });

  it("handles nesting and escapes control characters", () => {
    const input = { z: [{ y: { x: "\u0000\u0008\u0009\u000a\u000c\u000d\u001f" } }], a: "tab\there" };
    expect(canonicalize(input)).toBe('{"a":"tab\\there","z":[{"y":{"x":"\\u0000\\b\\t\\n\\f\\r\\u001f"}}]}');
  });

  it("emits no whitespace and is deterministic across key insertion orders", () => {
    const first = canonicalize({ b: { d: 1, c: [1, 2] }, a: "x" });
    const second = canonicalize({ a: "x", b: { c: [1, 2], d: 1 } });
    expect(first).toBe(second);
    expect(first).not.toMatch(/\s/);
  });

  it("rejects non-JSON values and prototype-pollution keys", () => {
    expect(() => canonicalize(undefined)).toThrow(JcsError);
    expect(() => canonicalize({ a: 1n })).toThrow(JcsError);
    expect(() => canonicalize({ a: undefined })).toThrow(JcsError);
    expect(() => canonicalize({ a: () => 1 })).toThrow(JcsError);
    expect(() => canonicalize([1, , 3])).toThrow(JcsError);
    const cyclic: Record<string, unknown> = {};
    cyclic["self"] = cyclic;
    expect(() => canonicalize(cyclic)).toThrow(JcsError);
    const polluted = JSON.parse('{"__proto__":{"admin":true},"a":1}') as Record<string, unknown>;
    expect(() => canonicalize(polluted)).toThrow(JcsError);
    expect(() => canonicalize(JSON.parse('{"constructor":1}'))).toThrow(JcsError);
  });
});
