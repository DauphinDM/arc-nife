import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { __internals } from "../plugin/main.js";

const { NifeCore, NifeRuntime, NifeDocs } = __internals;
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const NIFE_ROOT = process.env.NIFE_REPO || path.join(ROOT, "..", "nife");
const NIFEC = path.join(NIFE_ROOT, "build", "nifec");
const NIFE_LIB = path.join(NIFE_ROOT, "lib");

function parseSource(text, filePath) {
  const parsed = NifeCore.parse(text, filePath);
  const errors = (parsed.diagnostics || []).filter((diag) => diag.severity !== "warning");
  if (errors.length) {
    const first = errors[0];
    throw new Error(`${filePath}:${first.line}:${first.col}: ${first.code} ${first.message}`);
  }
  return parsed;
}

function attachPaths(parsed, filePath, openPath) {
  for (const fn of parsed.functions) {
    fn.filePath = filePath;
    fn.openPath = openPath;
  }
}

function makeProgram(source, options = {}) {
  const filePath = options.path || "test.nife";
  const parsed = parseSource(source, filePath);
  attachPaths(parsed, filePath, filePath);
  const functionsByKey = new Map();
  for (const fn of parsed.functions) {
    const key = fn.namespaceName ? `${fn.namespaceName}.${fn.name}` : fn.name;
    functionsByKey.set(key, fn);
  }
  const main = parsed.functions.find((fn) => fn.name === "Main") || null;
  return { functions: parsed.functions, functionsByKey, main };
}

function makeMergedProgram(activeSource, activePath, libDir) {
  const functions = [];
  const functionsByKey = new Map();
  const provided = new Set(["std"]);
  let activeParsed = null;

  const load = (text, filePath, openPath) => {
    const parsed = parseSource(text, filePath);
    attachPaths(parsed, filePath, openPath);
    if (!activeParsed) activeParsed = parsed;
    if (parsed.namespaceName) provided.add(parsed.namespaceName);
    for (const fn of parsed.functions) {
      const key = fn.namespaceName ? `${fn.namespaceName}.${fn.name}` : fn.name;
      if (functionsByKey.has(key)) throw new Error(`Duplicate function '${key}'`);
      functionsByKey.set(key, fn);
      functions.push(fn);
    }
    for (const entry of parsed.usings) {
      const name = entry.name;
      if (!name || provided.has(name)) continue;
      provided.add(name);
      const libPath = path.join(libDir, `${name}.nife`);
      if (!fs.existsSync(libPath)) throw new Error(`Missing library '${name}' at ${libPath}`);
      load(fs.readFileSync(libPath, "utf8"), `lib/${name}.nife`, null);
    }
  };

  load(activeSource, activePath, activePath);
  const main = activeParsed && activeParsed.functions.find((fn) => fn.name === "Main");
  return { functions, functionsByKey, main: main || null };
}

async function runSource(source, options = {}) {
  const program = options.libDir
    ? makeMergedProgram(source, options.path || "test.nife", options.libDir)
    : makeProgram(source, options);
  const interp = new NifeRuntime.Interpreter(program, options);
  const exitCode = await interp.run();
  return { interp, program, exitCode };
}

function lines(text) {
  return String(text).replace(/\r\n/g, "\n").split("\n");
}

function expectsRuntimeError(interp, check) {
  return assert.rejects(
    () => interp.run(),
    (error) => {
      assert.ok(error instanceof NifeRuntime.NifeRuntimeError, `expected NifeRuntimeError, got ${error}`);
      if (check) check(error);
      return true;
    },
  );
}

// ---------------------------------------------------------------------------
// Basic API and helpers
// ---------------------------------------------------------------------------

test("NifeRuntime exports API and formatting helpers", () => {
  assert.equal(typeof NifeRuntime.Interpreter, "function");
  assert.equal(typeof NifeRuntime.NifeRuntimeError, "function");
  assert.equal(typeof NifeRuntime.StopSignal, "function");
  assert.equal(typeof NifeRuntime.collectLocals, "function");
  assert.equal(typeof NifeRuntime.formatValue, "function");
  assert.equal(typeof NifeRuntime.formatCell, "function");
  assert.ok(new NifeRuntime.StopSignal() instanceof Error);
  const err = new NifeRuntime.NifeRuntimeError("boom", { code: 101, line: 2, col: 3, offset: 4, path: "x.nife" });
  assert.equal(err.name, "NifeRuntimeError");
  assert.equal(err.message, "boom");
  assert.equal(err.code, 101);
  assert.equal(err.line, 2);
  assert.equal(err.col, 3);
  assert.equal(err.offset, 4);
  assert.equal(err.path, "x.nife");

  assert.equal(NifeRuntime.formatValue({ type: "i32", value: -7n }), "-7");
  assert.equal(NifeRuntime.formatValue({ type: "u64", value: 18446744073709551615n }), "18446744073709551615");
  assert.equal(NifeRuntime.formatValue({ type: "f64", value: 1.5 }), "1.5");
  assert.equal(NifeRuntime.formatValue({ type: "f64", value: Number.NaN }), "NaN");
  assert.equal(NifeRuntime.formatValue({ type: "bool", value: true }), "true");
  assert.equal(NifeRuntime.formatValue({ type: "str", value: "hi\n" }), JSON.stringify("hi\n"));
  const longString = NifeRuntime.formatValue({ type: "str", value: "x".repeat(200) });
  assert.ok(longString.startsWith('"') && longString.endsWith('"'));
  assert.ok(longString.includes("…"));
  assert.ok(longString.length < 120);
  assert.equal(NifeRuntime.formatValue({ type: "buffer", value: Uint8Array.from([0x01, 0x0a, 0xff]) }), "buffer[3] 01 0a ff");
  assert.equal(NifeRuntime.formatValue({ type: "buffer", value: new Uint8Array(0) }), "buffer[0]");
  assert.equal(NifeRuntime.formatValue({ type: "void", value: undefined }), "void");
  assert.equal(NifeRuntime.formatCell({ name: "x", type: "i32", value: 5n, mutable: true }), "5");
});

test("hello world, namespaces, private helpers and exit codes", async () => {
  const hello = await runSource(`using std;
public void Main() {
    Console.WriteLine("Hello from Nife");
}
`);
  assert.equal(hello.exitCode, 0);
  assert.equal(hello.interp.output, "Hello from Nife\n");

  const demo = await runSource(`namespace Demo;
using std;
private i32 Double(i32 n) => n * 2;
public i32 Main() {
    mut buffer data = Buffer.New(4);
    Buffer.Write32(ref data, 0, Double(21));
    Console.WriteLine(Buffer.Read32(in data, 0));
    return 7;
}
`);
  assert.equal(demo.exitCode, 7);
  assert.equal(demo.interp.output, "42\n");

  const voidDefault = await runSource(`public void Main() {
}
`);
  assert.equal(voidDefault.exitCode, 0);
  assert.equal(voidDefault.interp.output, "");
});

// ---------------------------------------------------------------------------
// Integers, casts and floats
// ---------------------------------------------------------------------------

test("integer wrapping, division, remainder, bitwise and shift semantics", async () => {
  const { interp, exitCode } = await runSource(`using std;
public i32 Main() {
    mut i32 a = 2147483647;
    a += 1;
    Console.WriteLine(a);
    mut u32 b = 4294967295;
    b += 1;
    Console.WriteLine(b);
    mut i64 c = 9223372036854775807;
    c += 1;
    Console.WriteLine(c);
    mut u64 d = 18446744073709551615;
    d += 1;
    Console.WriteLine(d);
    Console.WriteLine(-7 / 2);
    Console.WriteLine(-7 % 2);
    Console.WriteLine(7 / -2);
    Console.WriteLine(7 % -2);
    u32 big = 4000000000;
    Console.WriteLine(big / 3);
    i32 neg = -16;
    Console.WriteLine(neg >> 2);
    u32 high = 2147483648;
    Console.WriteLine(high >> 31);
    i32 one = 1;
    Console.WriteLine(one << 32);
    u32 shift = 1;
    Console.WriteLine(shift << 33);
    Console.WriteLine((12 & 10) + (12 | 10) + (12 ^ 10));
    Console.WriteLine(~0);
    Console.WriteLine((1 << 31) == (2147483647 + 1));
    return 0;
}
`);
  assert.equal(exitCode, 0);
  assert.deepEqual(lines(interp.output), [
    "-2147483648",
    "0",
    "-9223372036854775808",
    "0",
    "-3",
    "-1",
    "-3",
    "1",
    "1333333333",
    "-4",
    "1",
    "1",
    "2",
    "28",
    "-1",
    "true",
    "",
  ]);
});

test("numeric casts, float rounding and comparisons", async () => {
  const { interp, exitCode } = await runSource(`using std;
public i32 Main() {
    Console.WriteLine(-1 as u32);
    Console.WriteLine((4294967295 as u32) as i32);
    Console.WriteLine(3.9 as i32);
    Console.WriteLine(-3.9 as i32);
    Console.WriteLine((1.0e30 as i32) == 2147483647);
    Console.WriteLine(((-1.0e30) as i32) == (-2147483647 - 1));
    f64 nan = 0.0 / 0.0;
    Console.WriteLine(nan as i32);
    Console.WriteLine((16777217 as f32) == (16777216.0 as f32));
    Console.WriteLine(F32.Bits(1.5 as f32));
    Console.WriteLine(F32.FromBits(1069547520) == 1.5);
    Console.WriteLine(F64.Bits(1.5));
    Console.WriteLine(F64.FromBits(4609434218613702656) == 1.5);
    f64 zero = 0.0;
    Console.WriteLine(nan == nan);
    Console.WriteLine(nan != nan);
    Console.WriteLine(nan < 1.0);
    Console.WriteLine(nan >= 1.0);
    Console.WriteLine(1.0 / zero > 0.0);
    Console.WriteLine(-0.0 == 0.0);
    f32 tiny = 0.1 as f32;
    f32 sum = tiny + (0.2 as f32);
    Console.WriteLine(F32.Bits(sum));
    return 0;
}
`);
  assert.equal(exitCode, 0);
  assert.deepEqual(lines(interp.output), [
    "4294967295",
    "-1",
    "3",
    "-3",
    "true",
    "true",
    "0",
    "true",
    "1069547520",
    "true",
    "4609434218613702656",
    "true",
    "false",
    "true",
    "false",
    "false",
    "true",
    "true",
    "1050253722",
    "",
  ]);
});

// ---------------------------------------------------------------------------
// Strings and UTF-8 bytes
// ---------------------------------------------------------------------------

test("UTF-8 string lengths, byte access and comparisons", async () => {
  const { interp, exitCode } = await runSource(`using std;
public i32 Main() {
    str s = "héllo";
    Console.WriteLine(Str.Length(s));
    Console.WriteLine(s[1]);
    Console.WriteLine(s[2]);
    Console.WriteLine(Str.ByteAt(s, 0));
    Console.WriteLine(s == "héllo");
    Console.WriteLine(s != "hello");
    Console.WriteLine(Str.StartsWith(s, "hé"));
    Console.WriteLine(Str.EndsWith(s, "llo"));
    Console.WriteLine(Str.StartsWith(s, "x"));
    Console.WriteLine(Str.EndsWith(s, "x"));
    Console.WriteLine(Str.Find(s, "l", 0));
    Console.WriteLine(Str.Find(s, "l", 4));
    Console.WriteLine(Str.Find(s, "é", 0));
    Console.WriteLine(Str.Find(s, "", 6));
    Console.WriteLine(Str.Find(s, "zz", 0));
    Console.WriteLine(Str.Find(s, "h", 7));
    Console.WriteLine(Str.EqualIgnoreCase("AbC", "aBc"));
    Console.WriteLine(Str.EqualIgnoreCase("é", "É"));
    buffer b = Str.ToBuffer(s);
    Console.WriteLine(Buffer.Length(in b));
    Console.WriteLine(b[0]);
    Console.WriteLine(b[1]);
    mut i64 v = 0;
    Console.WriteLine(Str.ParseI64(" 12", ref v));
    Console.WriteLine(v);
    Console.WriteLine(Str.ParseI64("-42", ref v));
    Console.WriteLine(v);
    Console.WriteLine(Str.ParseI64("+9223372036854775807", ref v));
    Console.WriteLine(v);
    Console.WriteLine(Str.ParseI64("-9223372036854775808", ref v));
    Console.WriteLine(v);
    Console.WriteLine(Str.ParseI64("9223372036854775808", ref v));
    Console.WriteLine(Str.ParseI64("+", ref v));
    Console.WriteLine(v);
    return 0;
}
`);
  assert.equal(exitCode, 0);
  assert.deepEqual(lines(interp.output), [
    "6",
    "195",
    "169",
    "104",
    "true",
    "true",
    "true",
    "true",
    "false",
    "false",
    "3",
    "4",
    "1",
    "6",
    "-1",
    "-1",
    "true",
    "false",
    "6",
    "104",
    "195",
    "false",
    "0",
    "true",
    "-42",
    "true",
    "9223372036854775807",
    "true",
    "-9223372036854775808",
    "false",
    "false",
    "-9223372036854775808",
    "",
  ]);
});

// ---------------------------------------------------------------------------
// Buffers and builtins
// ---------------------------------------------------------------------------

test("buffer builtins: bytes, words, find, alphabets, compare, copy, move and checksums", async () => {
  const { interp, exitCode } = await runSource(`using std;
public i32 Main() {
    mut buffer b = Buffer.New(8);
    Console.WriteLine(Buffer.Length(in b));
    Console.WriteLine(Buffer.Pointer(in b) != 0 && Buffer.Pointer(in b) == Buffer.Pointer(in b));
    Buffer.WriteByte(ref b, 0, 257);
    Console.WriteLine(Buffer.ReadByte(in b, 0));
    b[1] = -1;
    Console.WriteLine(b[1]);
    Buffer.Write32(ref b, 2, 305419896);
    Console.WriteLine(Buffer.Read32(in b, 2));
    Console.WriteLine(b[2]);
    Console.WriteLine(b[5]);
    mut buffer words = Buffer.New(12);
    Buffer.Write32(ref words, 0, 72);
    Buffer.Write32(ref words, 4, 105);
    Buffer.Write32(ref words, 8, 33);
    Console.WriteLine(Buffer.Find(in words, "i", 0));
    Console.WriteLine(Buffer.Find(in words, "", 12));
    Console.WriteLine(Buffer.Find(in words, "i", 5));
    Console.WriteLine(Buffer.Find(in words, "z", 0));
    Console.WriteLine(Buffer.Find(in words, "H", 1));
    mut buffer high = Buffer.New(4);
    high[0] = 65; high[1] = 66; high[2] = 200; high[3] = 67;
    Console.WriteLine(Buffer.AsciiEnd(in high, 0));
    Console.WriteLine(Buffer.AsciiEnd(in high, 3));
    Console.WriteLine(Buffer.AsciiEnd(in high, -1));
    Console.WriteLine(Buffer.AsciiEnd(in high, 5));
    mut buffer hex = Buffer.New(4);
    hex[0] = 48; hex[1] = 65; hex[2] = 102; hex[3] = 71;
    Console.WriteLine(Buffer.IsHex(in hex, 3));
    Console.WriteLine(Buffer.IsHex(in hex, 4));
    Console.WriteLine(Buffer.IsHex(in hex, 0));
    Console.WriteLine(Buffer.IsHex(in hex, -1));
    Console.WriteLine(Buffer.IsHex(in hex, 9));
    mut buffer b64 = Buffer.New(3);
    b64[0] = 43; b64[1] = 47; b64[2] = 61;
    Console.WriteLine(Buffer.IsBase64(in b64, 2));
    Console.WriteLine(Buffer.IsBase64(in b64, 3));
    mut buffer x = Buffer.New(2);
    mut buffer y = Buffer.New(2);
    x[0] = 1; x[1] = 200;
    y[0] = 1; y[1] = 201;
    Console.WriteLine(Buffer.Compare(in x, in y));
    Console.WriteLine(Buffer.Compare(in y, in x));
    Console.WriteLine(Buffer.Compare(in x, in x));
    mut buffer dest = Buffer.New(5);
    Console.WriteLine(Buffer.Copy(in x, 0, ref dest, 1, 2));
    Console.WriteLine(dest[1] * 1000 + dest[2]);
    Console.WriteLine(Buffer.Copy(in x, 2, ref dest, 0, 1));
    Console.WriteLine(Buffer.Copy(in x, 0, ref dest, 4, 2));
    mut buffer m = Buffer.New(6);
    m[0] = 1; m[1] = 2; m[2] = 3; m[3] = 4; m[4] = 5; m[5] = 6;
    Console.WriteLine(Buffer.Move(ref m, 0, 2, 4));
    Console.WriteLine(m[0] * 100000 + m[1] * 10000 + m[2] * 1000 + m[3] * 100 + m[4] * 10 + m[5]);
    Console.WriteLine(Buffer.Move(ref m, 0, 0, 4));
    Console.WriteLine(Buffer.Move(ref m, 4, 0, 3));
    Console.WriteLine(Buffer.Adler32(in x));
    buffer empty = Buffer.New(0);
    Console.WriteLine(Buffer.Adler32(in empty));
    return 0;
}
`);
  assert.equal(exitCode, 0);
  assert.deepEqual(lines(interp.output), [
    "8",
    "true",
    "1",
    "255",
    "305419896",
    "120",
    "18",
    "4",
    "12",
    "-1",
    "-1",
    "-1",
    "2",
    "4",
    "-1",
    "-1",
    "true",
    "false",
    "true",
    "false",
    "false",
    "true",
    "false",
    "-1",
    "1",
    "0",
    "true",
    "1200",
    "false",
    "false",
    "true",
    "121234",
    "true",
    "false",
    "13369546",
    "1",
    "",
  ]);
});

test("adler32, variance32, minmax32, mean32 and SkipJsonSpace", async () => {
  const { interp, exitCode } = await runSource(`using std;
public i32 Main() {
    buffer wiki = Str.ToBuffer("Wikipedia");
    Console.WriteLine(Buffer.Adler32(in wiki));
    mut buffer data = Buffer.New(32);
    Buffer.Write32(ref data, 0, 2);
    Buffer.Write32(ref data, 4, 4);
    Buffer.Write32(ref data, 8, 4);
    Buffer.Write32(ref data, 12, 4);
    Buffer.Write32(ref data, 16, 5);
    Buffer.Write32(ref data, 20, 5);
    Buffer.Write32(ref data, 24, 7);
    Buffer.Write32(ref data, 28, 9);
    mut f64 variance = 123.0;
    Console.WriteLine(Buffer.Variance32(in data, ref variance));
    Console.WriteLine(variance == 4.0);
    mut f64 mean = 0.0;
    Console.WriteLine(Buffer.Mean32(in data, ref mean));
    Console.WriteLine(mean == 5.0);
    mut i32 mn = 99;
    mut i32 mx = 99;
    Console.WriteLine(Buffer.MinMax32(in data, ref mn, ref mx));
    Console.WriteLine(mn);
    Console.WriteLine(mx);
    buffer odd = Buffer.New(6);
    mut f64 keep = 7.0;
    Console.WriteLine(Buffer.Variance32(in odd, ref keep));
    Console.WriteLine(keep == 7.0);
    Console.WriteLine(Buffer.Mean32(in odd, ref keep));
    Console.WriteLine(keep == 7.0);
    mut i32 kmn = 11;
    mut i32 kmx = 22;
    Console.WriteLine(Buffer.MinMax32(in odd, ref kmn, ref kmx));
    Console.WriteLine(kmn);
    Console.WriteLine(kmx);
    buffer empty = Buffer.New(0);
    Console.WriteLine(Buffer.Variance32(in empty, ref keep));
    mut buffer ws = Buffer.New(10);
    ws[0] = 32; ws[1] = 9; ws[2] = 10; ws[3] = 13; ws[4] = 32; ws[5] = 65; ws[6] = 32;
    Console.WriteLine(Buffer.SkipJsonSpace(in ws, 0, 10));
    Console.WriteLine(Buffer.SkipJsonSpace(in ws, 0, 4));
    Console.WriteLine(Buffer.SkipJsonSpace(in ws, 0, 3));
    Console.WriteLine(Buffer.SkipJsonSpace(in ws, -1, 4));
    Console.WriteLine(Buffer.SkipJsonSpace(in ws, 5, 4));
    Console.WriteLine(Buffer.SkipJsonSpace(in ws, 0, 11));
    return 0;
}
`);
  assert.equal(exitCode, 0);
  assert.deepEqual(lines(interp.output), [
    "300286872",
    "true",
    "true",
    "true",
    "true",
    "true",
    "2",
    "9",
    "false",
    "true",
    "false",
    "true",
    "false",
    "11",
    "22",
    "false",
    "5",
    "4",
    "3",
    "-1",
    "-1",
    "-1",
    "",
  ]);
});

test("buffer and string bounds failures raise exit-101 errors", async () => {
  const cases = [
    [`using std;
public void Main() { mut buffer b = Buffer.New(2); Console.WriteLine(b[2]); }`, "buffer index out of bounds"],
    [`using std;
public void Main() { mut buffer b = Buffer.New(2); Console.WriteLine(b[-1]); }`, "buffer index out of bounds"],
    [`using std;
public void Main() { mut buffer b = Buffer.New(2); b[2] = 1; }`, "buffer index out of bounds"],
    [`using std;
public void Main() { mut buffer b = Buffer.New(2); Buffer.WriteByte(ref b, 2, 1); }`, "buffer index out of bounds"],
    [`using std;
public void Main() { mut buffer b = Buffer.New(4); Console.WriteLine(Buffer.Read32(in b, 1)); }`, "buffer index out of bounds"],
    [`using std;
public void Main() { mut buffer b = Buffer.New(4); Buffer.Write32(ref b, 1, 7); }`, "buffer index out of bounds"],
    [`using std;
public void Main() { str s = "abc"; Console.WriteLine(s[3]); }`, "string index out of bounds"],
    [`using std;
public void Main() { Console.WriteLine(Str.ByteAt("abc", -1)); }`, "string index out of bounds"],
    [`using std;
public void Main() { mut buffer b = Buffer.New(-1); }`, "negative buffer length"],
  ];
  for (const [source, wording] of cases) {
    const interp = new NifeRuntime.Interpreter(makeProgram(source));
    await expectsRuntimeError(interp, (error) => {
      assert.equal(error.code, 101);
      assert.equal(error.exitCode, 101);
      assert.match(error.message, new RegExp(wording));
      assert.match(error.message, /exit status 101/);
      assert.ok(Number.isFinite(error.line) && Number.isFinite(error.col));
      assert.equal(error.path, "test.nife");
    });
  }
});

test("control flow, scopes, ref parameters, ref buffers and recursion", async () => {
  const source = `using std;
private void AddInto(ref i32 target, i32 amount) {
    target += amount;
}
private void Fill(ref buffer data) {
    mut i32 i = 0;
    while (i < Buffer.Length(in data)) {
        data[i] = 65 + i;
        i += 1;
    }
}
private i32 Copy(i32 value) => value + 1;
private i32 Fact(i32 n) {
    if (n <= 1) { return 1; }
    return n * Fact(n - 1);
}
private i32 Loop(i32 limit) {
    mut i32 sum = 0;
    mut i32 i = 0;
    while (i < limit) {
        i += 1;
        if (i % 2 == 0) { continue; }
        if (i > 7) { break; }
        sum += i;
    }
    return sum;
}
public i32 Main() {
    mut i32 x = 5;
    AddInto(ref x, 3);
    Console.WriteLine(x);
    i32 y = Copy(x);
    Console.WriteLine(y);
    Console.WriteLine(x);
    mut buffer b = Buffer.New(3);
    Fill(ref b);
    Console.WriteLine(Buffer.ReadByte(in b, 0));
    Console.WriteLine(Buffer.ReadByte(in b, 2));
    Console.WriteLine(Fact(6));
    Console.WriteLine(Loop(20));
    mut i32 branch = 1;
    if (x == 8) {
        i32 branch = 99;
        Console.WriteLine(branch);
    } else {
        Console.WriteLine(-1);
    }
    Console.WriteLine(branch);
    mut i32 sibling = 0;
    {
        i32 local = 4;
        sibling += local;
    }
    {
        i32 local = 6;
        sibling += local;
    }
    Console.WriteLine(sibling);
    return 0;
}
`;
  // Note: the inner "i32 branch = 99" shadows an outer binding, which Nife
  // rejects. Test scope/ref behavior without the intentional shadow first.
  const valid = source.replace("        i32 branch = 99;\n", "");
  const { interp, exitCode } = await runSource(valid);
  assert.equal(exitCode, 0);
  assert.deepEqual(lines(interp.output), ["8", "9", "8", "65", "67", "720", "16", "1", "1", "10", ""]);

  const shadow = new NifeRuntime.Interpreter(makeProgram(source));
  await expectsRuntimeError(shadow, (error) => {
    assert.match(error.message, /redefinition of 'branch'/);
    assert.equal(error.code, "E0304");
  });
});

test("short-circuit booleans and ref arguments evaluate once in order", async () => {
  const { interp, exitCode } = await runSource(`using std;
private bool Bump(ref i32 x) {
    x += 1;
    return true;
}
public i32 Main() {
    mut i32 x = 0;
    bool a = false && Bump(ref x);
    bool b = true || Bump(ref x);
    Console.WriteLine(a);
    Console.WriteLine(b);
    Console.WriteLine(x);
    bool c = true && Bump(ref x);
    bool d = false || Bump(ref x);
    Console.WriteLine(c);
    Console.WriteLine(d);
    Console.WriteLine(x);
    return 0;
}
`);
  assert.equal(exitCode, 0);
  assert.deepEqual(lines(interp.output), ["false", "true", "0", "true", "true", "2", ""]);
});

// ---------------------------------------------------------------------------
// Console, args, file host
// ---------------------------------------------------------------------------

test("console formats, args, streaming callbacks and stdin EOF", async () => {
  const chunks = [];
  const interp = new NifeRuntime.Interpreter(
    makeProgram(`using std;
public i32 Main() {
    Console.Write("a");
    Console.Write(true);
    Console.Write(42);
    Console.WriteLine();
    Console.WriteLine();
    Console.WriteLine(-7);
    Console.WriteLine(false);
    Console.WriteLine("done");
    Console.Error("oops\\n");
    Console.WriteLine(Args.Count());
    Console.WriteLine(Args.Get(0));
    Console.WriteLine(Args.Get(1));
    Console.WriteLine(Args.Get(2));
    Console.WriteLine(Args.Get(-1));
    mut buffer out = Buffer.New(3);
    out[0] = 120; out[1] = 121; out[2] = 122;
    Console.WriteLine(Console.WriteBytes(in out, 3));
    Console.WriteLine(Console.WriteBytes(in out, 4));
    mut buffer inbuf = Buffer.New(2);
    inbuf[0] = 9;
    Console.WriteLine(Console.Read(ref inbuf));
    Console.WriteLine(inbuf[0]);
    return 0;
}
`),
    {
      args: ["first", "second"],
      onOutput(text, stream) {
        chunks.push({ text, stream });
      },
    },
  );
  const code = await interp.run();
  assert.equal(code, 0);
  assert.equal(
    interp.output,
    "atrue42\n\n-7\nfalse\ndone\n2\nfirst\nsecond\n\n\nxyztrue\nfalse\n0\n9\n",
  );
  assert.equal(interp.errorOutput, "oops\n");
  assert.equal(chunks.filter((c) => c.stream === "stdout").map((c) => c.text).join(""), interp.output);
  assert.equal(chunks.filter((c) => c.stream === "stderr").map((c) => c.text).join(""), interp.errorOutput);
  assert.ok(chunks.some((c) => c.text.includes("xyz")));
});

test("File.Read and File.Write use the workspace-relative async host only", async () => {
  const files = new Map([
    ["input.txt", new TextEncoder().encode("hello world")],
    ["small.txt", new TextEncoder().encode("ab")],
  ]);
  const hostCalls = [];
  const host = {
    async readFile(rel) {
      hostCalls.push(["read", rel]);
      if (rel === "reject.txt") throw new Error("host read failed");
      return files.has(rel) ? new Uint8Array(files.get(rel)) : null;
    },
    async writeFile(rel, bytes) {
      hostCalls.push(["write", rel]);
      if (rel === "reject.txt") throw new Error("host write failed");
      files.set(rel, new Uint8Array(bytes));
      return true;
    },
  };
  const interp = new NifeRuntime.Interpreter(
    makeProgram(`using std;
public i32 Main() {
    mut buffer b = Buffer.New(5);
    Console.WriteLine(File.Read("input.txt", ref b));
    Console.WriteLine(b[0]);
    Console.WriteLine(b[4]);
    mut buffer small = Buffer.New(8);
    small[5] = 77;
    i32 n = File.Read("small.txt", ref small);
    Console.WriteLine(n);
    Console.WriteLine(small[0]);
    Console.WriteLine(small[1]);
    Console.WriteLine(small[5]);
    mut buffer untouched = Buffer.New(2);
    untouched[0] = 33;
    Console.WriteLine(File.Read("missing.txt", ref untouched));
    Console.WriteLine(untouched[0]);
    Console.WriteLine(File.Read("reject.txt", ref untouched));
    Console.WriteLine(untouched[0]);
    Console.WriteLine(File.Read("/etc/passwd", ref untouched));
    Console.WriteLine(File.Read("../outside.txt", ref untouched));
    mut buffer out = Buffer.New(3);
    out[0] = 111; out[1] = 107; out[2] = 33;
    Console.WriteLine(File.Write("dir/out.txt", in out, 3));
    Console.WriteLine(File.Write("dir/out.txt", in out, 4));
    Console.WriteLine(File.Write("dir/out.txt", in out, -1));
    Console.WriteLine(File.Write("C:\\\\abs.txt", in out, 3));
    Console.WriteLine(File.Write("reject.txt", in out, 3));
    return 0;
}
`),
    { host },
  );
  const code = await interp.run();
  assert.equal(code, 0);
  assert.deepEqual(lines(interp.output), [
    "5",
    "104",
    "111",
    "2",
    "97",
    "98",
    "77",
    "-1",
    "33",
    "-1",
    "33",
    "-1",
    "-1",
    "true",
    "false",
    "false",
    "false",
    "false",
    "",
  ]);
  assert.deepEqual([...files.get("dir/out.txt")], [111, 107, 33]);
  assert.ok(hostCalls.some(([op, rel]) => op === "write" && rel === "dir/out.txt"));
  assert.ok(!hostCalls.some(([, rel]) => rel.startsWith("/") || rel.includes("..") || rel.includes("C:")));
});

test("File I/O returns -1/false when the host is missing", async () => {
  const interp = new NifeRuntime.Interpreter(
    makeProgram(`using std;
public i32 Main() {
    mut buffer b = Buffer.New(4);
    Console.WriteLine(File.Read("a.txt", ref b));
    Console.WriteLine(File.Write("a.txt", in b, 4));
    return 0;
}
`),
  );
  const code = await interp.run();
  assert.equal(code, 0);
  assert.equal(interp.output, "-1\nfalse\n");
});

// ---------------------------------------------------------------------------
// Hooks, frames, locals, stop and step limit
// ---------------------------------------------------------------------------

test("hooks report calls and statements, caller location while in callee, and expression-body returns", async () => {
  const callEvents = [];
  const statementEvents = [];
  let interp;
  let pausedCaller = null;
  const program = makeProgram(`using std;
namespace HookTest;
private i32 Double(i32 n) => n * 2;
public i32 Main() {
    mut i32 x = 3;
    i32 y = Double(x);
    return y;
}
`);
  interp = new NifeRuntime.Interpreter(program, {
    hooks: {
      async beforeCall(frame) {
        await Promise.resolve();
        callEvents.push({
          name: frame.fn.name,
          depth: frame.depth,
          line: frame.line,
          col: frame.col,
          stackLength: interp.callStack.length,
          path: frame.path,
          locals: NifeRuntime.collectLocals(frame).map((cell) => `${cell.name}:${cell.type}:${String(cell.value)}:${cell.mutable}`),
        });
        if (frame.fn.name === "Double") {
          const caller = interp.callStack[interp.callStack.length - 2];
          pausedCaller = { line: caller.line, col: caller.col, offset: caller.offset, name: caller.fn.name };
        }
      },
      async beforeStatement(frame) {
        statementEvents.push({ name: frame.fn.name, depth: frame.depth, line: frame.line, col: frame.col });
      },
    },
  });
  const code = await interp.run();
  assert.equal(code, 6);
  assert.equal(interp.callStack.length, 0);
  assert.deepEqual(callEvents.map((event) => [event.name, event.depth, event.stackLength]), [
    ["Main", 0, 1],
    ["Double", 1, 2],
  ]);
  assert.equal(callEvents[0].path, "test.nife");
  assert.ok(callEvents[1].locals.includes("n:i32:3:false"));
  assert.deepEqual(pausedCaller, { line: 6, col: 13, offset: pausedCaller.offset, name: "Main" });
  // Statements: Main var x, Main var y, Double synthetic return, Main return.
  assert.deepEqual(statementEvents.map((event) => [event.name, event.depth, event.line]), [
    ["Main", 0, 5],
    ["Main", 0, 6],
    ["Double", 1, 3],
    ["Main", 0, 7],
  ]);
});

test("collectLocals orders params then outer-to-inner scopes and resolves ref cells", async () => {
  let savedFrame = null;
  let savedCaller = null;
  let savedLocals = null;
  let interp;
  interp = new NifeRuntime.Interpreter(
    makeProgram(`using std;
private void Touch(ref i32 value, i32 copy) {
    mut i32 inner = copy;
    value += 1;
    if (true) {
        i32 deepest = 9;
        Console.WriteLine(deepest);
    }
}
public i32 Main() {
    mut i32 x = 4;
    {
        i32 outer = 5;
        Touch(ref x, outer);
    }
    return x;
}
`),
    {
      hooks: {
        beforeStatement(frame) {
          if (frame.fn.name === "Touch" && frame.line === 7) {
            savedFrame = frame;
            const caller = interp.callStack[interp.callStack.length - 2];
            savedCaller = { name: caller.fn.name, line: caller.line, col: caller.col, offset: caller.offset };
            savedLocals = NifeRuntime.collectLocals(frame);
          }
        },
      },
    },
  );
  const code = await interp.run();
  assert.equal(code, 5);
  assert.ok(savedFrame);
  const names = savedLocals.map((cell) => cell.name);
  assert.deepEqual(names, ["value", "copy", "inner", "deepest"]);
  const byName = Object.fromEntries(savedLocals.map((cell) => [cell.name, cell]));
  assert.equal(byName.value.type, "i32");
  assert.equal(byName.value.value, 5n);
  assert.equal(byName.value.mutable, true);
  assert.equal(byName.copy.value, 5n);
  assert.equal(byName.copy.mutable, false);
  assert.equal(byName.inner.mutable, true);
  assert.equal(byName.deepest.value, 9n);
  assert.equal(NifeRuntime.formatCell(byName.value), "5");
  // Caller frame was at the call site while the callee was paused.
  assert.equal(savedCaller.name, "Main");
  assert.equal(savedCaller.line, 14);
  assert.equal(savedCaller.col, 9);
});

test("StopSignal aborts run cleanly and maxSteps stops infinite loops", async () => {
  let interp;
  let statements = 0;
  interp = new NifeRuntime.Interpreter(
    makeProgram(`using std;
public i32 Main() {
    mut i32 i = 0;
    while (true) {
        i += 1;
    }
    return i;
}
`),
    {
      hooks: {
        async beforeStatement() {
          statements += 1;
          await Promise.resolve();
          if (statements >= 3) throw new NifeRuntime.StopSignal("stop now");
        },
      },
    },
  );
  await assert.rejects(() => interp.run(), (error) => error instanceof NifeRuntime.StopSignal && error.message === "stop now");
  assert.equal(interp.callStack.length, 0);

  const limited = new NifeRuntime.Interpreter(
    makeProgram(`using std;
public i32 Main() {
    mut i32 i = 0;
    while (true) { i += 1; }
    return i;
}
`),
    { maxSteps: 50 },
  );
  await expectsRuntimeError(limited, (error) => {
    assert.match(error.message, /step limit/i);
    assert.equal(error.code, "MAX_STEPS");
  });
});

// ---------------------------------------------------------------------------
// evaluateInFrame
// ---------------------------------------------------------------------------

test("evaluateInFrame evaluates read-only expressions, guards mutations and suppresses hooks", async () => {
  let captured = null;
  let hookCount = 0;
  const program = makeProgram(`using std;
namespace Eval;
private i32 Helper(i32 n) {
    mut i32 local = n;
    local += 1;
    return local * 2;
}
private i32 Bump(ref i32 n) {
    n += 1;
    return n;
}
public i32 Main() {
    mut i32 x = 4;
    str name = "nife";
    mut buffer data = Buffer.New(3);
    data[0] = 7;
    i32 result = Helper(x);
    Console.WriteLine(result);
    return 0;
}
`);
  const interp = new NifeRuntime.Interpreter(program, {
    hooks: {
      beforeStatement(frame) {
        hookCount += 1;
        if (frame.fn.name === "Main" && frame.line === 18) captured = frame;
      },
    },
  });
  const code = await interp.run();
  assert.equal(code, 0);
  assert.equal(interp.output, "10\n");
  assert.ok(captured);
  const hooksBefore = hookCount;
  const stackBefore = interp.callStack.length;
  assert.equal(stackBefore, 0);

  const syncValue = interp.evaluateInFrame("x + 1", captured);
  assert.equal(typeof syncValue.then, "undefined");
  assert.deepEqual(syncValue, { type: "i32", value: 5n });

  assert.deepEqual(interp.evaluateInFrame("name == \"nife\"", captured), { type: "bool", value: true });
  assert.deepEqual(interp.evaluateInFrame("Buffer.Length(in data)", captured), { type: "i32", value: 3n });
  assert.deepEqual(interp.evaluateInFrame("Buffer.ReadByte(in data, 0)", captured), { type: "i32", value: 7n });
  assert.deepEqual(interp.evaluateInFrame("Helper(x)", captured), { type: "i32", value: 10n });
  assert.deepEqual(interp.evaluateInFrame("x + Helper(2)", captured), { type: "i32", value: 10n });

  const parsed = NifeCore.parseExpression("x * 3");
  assert.equal(parsed.diagnostics.length, 0);
  assert.deepEqual(interp.evaluateInFrame(parsed.expr, captured), { type: "i32", value: 12n });
  assert.deepEqual(interp.evaluateInFrame(parsed, captured), { type: "i32", value: 12n });

  // Read-only assignment / ref builtins are rejected and do not mutate.
  assert.throws(() => interp.evaluateInFrame("x = 99", captured), (error) => {
    assert.ok(error instanceof NifeRuntime.NifeRuntimeError);
    assert.equal(error.code, "READ_ONLY");
    return true;
  });
  assert.throws(() => interp.evaluateInFrame("false && (x = 1)", captured), (error) => {
    assert.equal(error.code, "READ_ONLY");
    return true;
  });
  assert.throws(() => interp.evaluateInFrame("Buffer.WriteByte(ref data, 0, 9)", captured), (error) => {
    assert.equal(error.code, "READ_ONLY");
    return true;
  });
  assert.throws(() => interp.evaluateInFrame("Bump(ref x)", captured), (error) => {
    assert.equal(error.code, "READ_ONLY");
    return true;
  });
  assert.equal(interp.evaluateInFrame("x", captured).value, 4n);
  assert.equal(interp.evaluateInFrame("data[0]", captured).value, 7n);

  // Parse diagnostics are rejected.
  assert.throws(() => interp.evaluateInFrame("x +", captured), (error) => {
    assert.ok(error instanceof NifeRuntime.NifeRuntimeError);
    assert.ok(error.code);
    assert.ok(error.line >= 1 && error.col >= 1);
    return true;
  });

  // Explicit non-read-only evaluation can mutate mutable locals.
  assert.deepEqual(interp.evaluateInFrame("x = 10", captured, { readOnly: false }), { type: "i32", value: 10n });
  assert.equal(interp.evaluateInFrame("x", captured).value, 10n);

  assert.equal(hookCount, hooksBefore);
  assert.equal(interp.callStack.length, stackBefore);
});

test("evaluateInFrame can await host I/O when readOnly is disabled", async () => {
  let captured = null;
  const interp = new NifeRuntime.Interpreter(
    makeProgram(`using std;
public i32 Main() {
    mut buffer b = Buffer.New(4);
    i32 x = 1;
    Console.WriteLine(x);
    return 0;
}
`),
    {
      host: {
        async readFile(rel) {
          return rel === "f.txt" ? new TextEncoder().encode("hey") : null;
        },
      },
      hooks: {
        beforeStatement(frame) {
          if (frame.fn.name === "Main" && frame.line === 5) captured = frame;
        },
      },
    },
  );
  assert.equal(await interp.run(), 0);
  const result = interp.evaluateInFrame("File.Read(\"f.txt\", ref b)", captured, { readOnly: false });
  assert.equal(typeof result.then, "function");
  assert.deepEqual(await result, { type: "i32", value: 3n });
  assert.deepEqual(interp.evaluateInFrame("Buffer.ReadByte(in b, 1)", captured), { type: "i32", value: 101n });
});

// ---------------------------------------------------------------------------
// Unsupported native calls
// ---------------------------------------------------------------------------

test("extern native calls fail with a debugger limitation directing users to Run", async () => {
  const interp = new NifeRuntime.Interpreter(
    makeProgram(`using std;
extern("libc.so.6", "msvcrt.dll") i32 puts(str s);
public i32 Main() {
    unsafe {
        puts("hello");
    }
    return 0;
}
`),
  );
  await expectsRuntimeError(interp, (error) => {
    assert.equal(error.code, "NATIVE_UNSUPPORTED");
    assert.match(error.message, /native|extern/i);
    assert.match(error.message, /debugger/i);
    assert.match(error.message, /Run/);
    assert.equal(error.path, "test.nife");
    assert.ok(Array.isArray(error.frames) && error.frames.length >= 1);
  });
});

// ---------------------------------------------------------------------------
// Native nifec parity tests (skipped cleanly when the compiler is unavailable)
// ---------------------------------------------------------------------------

function nativeAvailable() {
  return process.platform === "linux" && fs.existsSync(NIFEC) && fs.existsSync(NIFE_LIB);
}

function compileNative(source, args, options = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arc-nife-interp-"));
  try {
    const sourcePath = path.join(dir, options.name || "main.nife");
    fs.writeFileSync(sourcePath, source);
    const binary = path.join(dir, "program");
    const compile = spawnSync(
      NIFEC,
      ["--target", "linux-x64", "--lib-dir", NIFE_LIB, "-o", binary, sourcePath],
      { encoding: "utf8" },
    );
    assert.equal(compile.status, 0, `nifec failed: ${compile.stderr || compile.stdout}`);
    return spawnSync(binary, args, { encoding: "utf8" });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test("native parity: hello, loop, recursion, casts and prints", async (t) => {
  if (!nativeAvailable()) {
    t.skip(`native nifec not available at ${NIFEC}`);
    return;
  }
  const source = `using std;
private i32 Fib(i32 n) {
    if (n < 2) { return n; }
    return Fib(n - 1) + Fib(n - 2);
}
public i32 Main() {
    Console.WriteLine("hello");
    mut i32 sum = 0;
    mut i32 i = 0;
    while (i < 10) {
        i += 1;
        if (i % 2 == 0) { continue; }
        sum += i;
    }
    Console.WriteLine(sum);
    Console.WriteLine(Fib(10));
    Console.WriteLine((-7 / 2) * 10 + (-7 % 2));
    Console.WriteLine(3.9 as i32);
    Console.WriteLine(F32.Bits(1.5 as f32));
    Console.WriteLine(F64.Bits(1.0 / 3.0));
    Console.WriteLine(true && !false);
    return 3;
}
`;
  const native = compileNative(source, []);
  assert.equal(native.status, 3, native.stderr);
  const { interp, exitCode } = await runSource(source, { libDir: NIFE_LIB });
  assert.equal(exitCode, native.status);
  assert.equal(interp.output, native.stdout);
});

test("native parity: lib examples stats and codec", async (t) => {
  if (!nativeAvailable()) {
    t.skip(`native nifec not available at ${NIFEC}`);
    return;
  }
  const statsPath = path.join(NIFE_ROOT, "examples", "stats.nife");
  const codecPath = path.join(NIFE_ROOT, "examples", "codec.nife");
  if (!fs.existsSync(statsPath) || !fs.existsSync(codecPath)) {
    t.skip("nife examples not present");
    return;
  }
  const cases = [
    { name: "stats", source: fs.readFileSync(statsPath, "utf8"), args: ["3", "1", "2", "10"] },
    { name: "stats-bad", source: fs.readFileSync(statsPath, "utf8"), args: ["x"] },
    { name: "codec-base64", source: fs.readFileSync(codecPath, "utf8"), args: ["base64", "Nife"] },
    { name: "codec-hex", source: fs.readFileSync(codecPath, "utf8"), args: ["hex", "Nife"] },
    { name: "codec-unbase64", source: fs.readFileSync(codecPath, "utf8"), args: ["unbase64", "TmlmZQ=="] },
    { name: "codec-crc32", source: fs.readFileSync(codecPath, "utf8"), args: ["crc32", "Wikipedia"] },
  ];
  for (const item of cases) {
    const native = compileNative(item.source, item.args, { name: `${item.name}.nife` });
    const { interp, exitCode } = await runSource(item.source, { libDir: NIFE_LIB, args: item.args, path: `${item.name}.nife` });
    assert.equal(exitCode, native.status, `${item.name}: exit code mismatch`);
    assert.equal(interp.output, native.stdout, `${item.name}: stdout mismatch`);
    assert.equal(interp.errorOutput, native.stderr, `${item.name}: stderr mismatch`);
  }
});

test("CSV and reverse-scan builtins are documented and match native semantics", async () => {
  for (const name of ["Buffer.CsvCount", "Buffer.CsvField", "Str.LastByte", "Str.LastNotByte"]) {
    assert.ok(NifeDocs.BUILTINS[name], `${name} in docs`);
  }
  const { interp, exitCode } = await runSource(`using std;
public i32 Main() {
    buffer row = Str.ToBuffer("a,\\"b,c\\",d");
    Console.WriteLine(Buffer.CsvCount(in row));
    mut buffer dest = Buffer.New(8);
    Console.WriteLine(Buffer.CsvField(in row, 0, ref dest));
    Console.WriteLine(Buffer.CsvField(in row, 1, ref dest));
    Console.WriteLine(dest[0]);
    Console.WriteLine(dest[2]);
    Console.WriteLine(Buffer.CsvField(in row, 2, ref dest));
    Console.WriteLine(Buffer.CsvField(in row, 3, ref dest));
    Console.WriteLine(Buffer.CsvField(in row, -1, ref dest));
    mut buffer tiny = Buffer.New(1);
    tiny[0] = 120;
    Console.WriteLine(Buffer.CsvField(in row, 1, ref tiny));
    Console.WriteLine(tiny[0]);
    buffer bad = Str.ToBuffer("a,\\"unclosed");
    Console.WriteLine(Buffer.CsvCount(in bad));
    Console.WriteLine(Buffer.CsvField(in bad, 0, ref tiny));
    buffer empty = Str.ToBuffer("");
    Console.WriteLine(Buffer.CsvCount(in empty));
    Console.WriteLine(Buffer.CsvField(in empty, 0, ref tiny));
    str utf = "a雪b";
    Console.WriteLine(Str.LastByte(utf, 0, Str.Length(utf), 98, 98));
    Console.WriteLine(Str.LastNotByte(utf, 0, Str.Length(utf), 97, 98));
    Console.WriteLine(Str.LastByte(utf, 2, 1, 0, 0));
    return 0;
}
`);
  assert.equal(exitCode, 0);
  assert.deepEqual(lines(interp.output), [
    "3",
    "1", "3", "98", "99", "1", "-1", "-1",
    "-1", "98",
    "-1", "-1",
    "1", "0",
    "4", "3", "-1",
    "",
  ]);
});

test("evaluateInFrame enforces a step/time budget for runaway watch expressions", () => {
  let captured = null;
  const program = makeProgram(`using std;
private i32 Spin() {
    while (true) {
    }
    return 0;
}
public i32 Main() {
    mut i32 x = 1;
    Console.WriteLine(x);
    return 0;
}
`);
  const interp = new NifeRuntime.Interpreter(program, {
    hooks: {
      beforeStatement(frame) {
        if (!captured && frame && frame.fn && frame.fn.name === "Main") captured = frame;
      },
    },
  });
  return (async () => {
    assert.equal(await interp.run(), 0);
    assert.ok(captured);
    const started = Date.now();
    assert.throws(
      () => interp.evaluateInFrame("Spin()", captured),
      (error) => {
        assert.ok(error instanceof NifeRuntime.NifeRuntimeError);
        assert.equal(error.code, "EVAL_TIMEOUT");
        assert.match(error.message, /step\/time limit/);
        return true;
      },
    );
    assert.ok(Date.now() - started < 2000, "runaway evaluation is bounded");
    assert.deepEqual(interp.evaluateInFrame("x + 1", captured), { type: "i32", value: 2n });
  })();
});
