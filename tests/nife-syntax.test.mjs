import test from "node:test";
import assert from "node:assert/strict";
import { __internals } from "../plugin/main.js";

const { NifeCore } = __internals;
const codes = (result) => result.diagnostics.map((d) => d.code);

test("parser slice accepts compound bitwise/shift assignments", () => {
  const src = "public i32 Main() { mut i32 a = 7; a &= 3; a |= 8; a ^= 1; a <<= 2; a >>= 1; return a; }";
  const tokens = NifeCore.lex(src);
  assert.deepEqual(tokens.diagnostics, []);
  for (const op of ["&=", "|=", "^=", "<<=", ">>="]) {
    assert.ok(tokens.tokens.some((t) => t.kind === op), `missing token ${op}`);
  }
  const parsed = NifeCore.parse(src, "main.nife");
  assert.deepEqual(parsed.diagnostics.filter((d) => d.severity !== "warning"), []);
  const assigns = parsed.functions[0].body.stmts.filter((s) => s.kind === "expr" && s.expr.kind === "assign");
  assert.deepEqual(assigns.map((s) => s.expr.op), ["&=", "|=", "^=", "<<=", ">>="]);
});

test("parser slice decodes hex and Unicode string escapes", () => {
  const src = String.raw`str a = "\x41\u0042\u{43}\u{1F600}";`;
  const tokens = NifeCore.lex(src);
  assert.deepEqual(tokens.diagnostics, []);
  assert.equal(tokens.tokens.find((t) => t.kind === "string").value, "ABC\u{1F600}");
  assert.deepEqual(codes(NifeCore.lex(String.raw`"\x4"`)), ["E0106"]);
  assert.deepEqual(codes(NifeCore.lex(String.raw`"\u{D800}"`)), ["E0106"]);
  assert.deepEqual(codes(NifeCore.lex(String.raw`"\u{110000}"`)), ["E0106"]);
  assert.deepEqual(codes(NifeCore.lex(String.raw`"\x00"`)), ["E0105"]);
});
