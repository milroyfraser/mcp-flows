import assert from "node:assert/strict";
import { test } from "node:test";
import { cleaned, fits, shapeProblems, valueProblems } from "../src/shape.js";

test("a shape with an odd field or type is refused", () => {
  assert.deepEqual(shapeProblems({ a: "string", b: "money?", c: ["x", "y"] }, "It"), []);
  for (const bad of [null, [], { A: "string" }, { a: "strin" }, { a: [] }, { a: ["x", "x"] }, { a: "constructor" }, { a: 3 }]) assert.notEqual(shapeProblems(bad, "It").length, 0, JSON.stringify(bad));
});

test("a value must have each field, in its type, and no others", () => {
  const ok = [["string", "a"], ["text", "a\nb"], ["integer", 3], ["number", 1.5], ["boolean", false], ["url", "https://example.com"], ["date", "2026-12-31"], ["money", { cents: -5, currency: "EUR" }], [["a", "b"], "a"]];
  for (const [type, value] of ok) assert.deepEqual(valueProblems({ it: type }, { it: value }), [], JSON.stringify(type));
  const bad = [["string", "a\nb"], ["string", "a".repeat(501)], ["string", 3], ["text", null], ["integer", 1.5], ["number", NaN], ["boolean", "true"], ["url", "javascript:alert(1)"], ["url", "example"], ["date", "2026-02-30"], ["money", { cents: 1.5, currency: "EUR" }], ["money", { cents: 1, currency: "eur" }], ["money", { cents: 1, currency: ["EUR"] }], ["money", 5], [["a", "b"], "c"]];
  for (const [type, value] of bad) assert.equal(valueProblems({ it: type }, { it: value }).length, 1, JSON.stringify([type, value]));
  assert.deepEqual(valueProblems({ it: "string?" }, {}), []);
  assert.equal(valueProblems({ it: "string" }, {}).length, 1);
  assert.equal(valueProblems({}, { extra: 1 }).length, 1);
  assert.equal(valueProblems({ it: "string" }, "it").length, 1);
});

test("characters a person can't see are taken out", () => {
  assert.deepEqual(cleaned({ a: "pay\u{E0041} ‮now", n: 3 }), { a: "pay now", n: 3 });
});

test("only a type that always fits can be passed on", () => {
  assert.ok(fits("string?", "text") && fits(["a"], ["a", "b"]) && fits(["a"], "string") && fits("integer", "number"));
  assert.ok(!fits("text", "string") && !fits(["a", "c"], ["a", "b"]) && !fits("string", ["a"]) && !fits("number", "money"));
});
