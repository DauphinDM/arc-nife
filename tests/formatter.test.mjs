import test from "node:test";
import assert from "node:assert/strict";
import { __internals } from "../plugin/main.js";

const { NifeFormatter } = __internals;

const FIXTURE = String.raw`#include "nife.h"
#define WRAP(x) \
    do { x; } while (0)
namespace Fixture;
using std;
using Math;
#[derive(Eq)]
@inline
public struct Box<T: Named + Other> { public T Value; public Option<Result<i32, str>> Nested; public T Get() => Value; public mut void Set(T next) { Value = next; } }
public enum Color { Red, Green, Blue }
public enum Payload<T> { Some(Box<T>), None, }
public enum Result<T, E> { Ok(T), Err(E), }
public interface Named { str Name(); i32 Score() => 0; }
public interface Ranked : Named { i32 Rank(); i32 Weighted() => this.Rank() * 2; }
impl Named for Box<i32> { str Name() => "box"; i32 Score() => this.Value; }
public delegate i32 Bin(i32 x, i32 y);
public const i32 LIMIT = 16;
extern("lib", "dll") void Native(i32 x);
public V operator +(V a, V b) => V(a.N + b.N, a.Y + b.Y);
public i32 Twice(i32 n) => n * 2;
public i32 Add(i32 a, i32 b) => a + b;
private i32 Score(Result<i32, str> r, Row row) {
    // score comment
    mut i32 total = 0;
    /* block comment */
    /* multi
       line */
    str s = "quote:\" slash:\\ tab:\t";
    i32 escaped = 'a' as i32;
    Option::<i32>.Some(1);
    Twice::<i32>(1);
    Box<Box<i32>> deep = Box(Box(1));
    [i32; 2] pair = [1, 2];
    i32 first = pair[0];
    total = total + first;
    if (total < 10 && first > 0) { total += 1; } else if (total == 10) { total = 0; } else { total -= 1; }
    while (total < LIMIT) { total += 1; }
    if (total > 0) { unsafe { Native(total); } }
    Bin f = (i32 x, i32 y) => x * y;
    Row r = Row { First: Item.Empty };
    match (r) {
        Row { First: Item.Empty } if total > 0 => { total = 1; }
        Row { First: Item.Value(n) } => total = n,
        else => total = 0,
    }
    i32 picked = match (Color.Red) {
        Color.Red => match (r) { Row { First: Item.Empty } => 1, else => 2 },
        Color.Green => 3,
        else => 0,
    };
    return match (r) {
        Row { First: Item.Empty } => 0,
        Row { First: Item.Value(n) } => n,
        else => 0,
    };
}`;

const EXPECTED_FIXTURE = String.raw`#include "nife.h"
#define WRAP(x) \
    do { x; } while (0)
namespace Fixture;
using std;
using Math;

#[derive(Eq)]
@inline
public struct Box<T: Named + Other> {
    public T Value;
    public Option<Result<i32, str>> Nested;
    public T Get() => Value;
    public mut void Set(T next) {
        Value = next;
    }
}
public enum Color {
    Red,
    Green,
    Blue
}
public enum Payload<T> {
    Some(Box<T>),
    None,
}
public enum Result<T, E> {
    Ok(T),
    Err(E),
}
public interface Named {
    str Name();
    i32 Score() => 0;
}
public interface Ranked : Named {
    i32 Rank();
    i32 Weighted() => this.Rank() * 2;
}
impl Named for Box<i32> {
    str Name() => "box";
    i32 Score() => this.Value;
}
public delegate i32 Bin(i32 x, i32 y);
public const i32 LIMIT = 16;
extern("lib", "dll") void Native(i32 x);
public V operator +(V a, V b) => V(a.N + b.N, a.Y + b.Y);
public i32 Twice(i32 n) => n * 2;
public i32 Add(i32 a, i32 b) => a + b;
private i32 Score(Result<i32, str> r, Row row) {
    // score comment
    mut i32 total = 0;
    /* block comment */
    /* multi
       line */
    str s = "quote:\" slash:\\ tab:\t";
    i32 escaped = 'a' as i32;
    Option::<i32>.Some(1);
    Twice::<i32>(1);
    Box<Box<i32>> deep = Box(Box(1));
    [i32; 2] pair = [1, 2];
    i32 first = pair[0];
    total = total + first;
    if (total < 10 && first > 0) {
        total += 1;
    } else if (total == 10) {
        total = 0;
    } else {
        total -= 1;
    }
    while (total < LIMIT) {
        total += 1;
    }
    if (total > 0) {
        unsafe {
            Native(total);
        }
    }
    Bin f = (i32 x, i32 y) => x * y;
    Row r = Row { First: Item.Empty };
    match (r) {
        Row { First: Item.Empty } if total > 0 => {
            total = 1;
        }
        Row { First: Item.Value(n) } => total = n,
        else => total = 0,
    }
    i32 picked = match (Color.Red) {
        Color.Red => match (r) {
            Row { First: Item.Empty } => 1,
            else => 2
        },
        Color.Green => 3,
        else => 0,
    };
    return match (r) {
        Row { First: Item.Empty } => 0,
        Row { First: Item.Value(n) } => n,
        else => 0,
    };
}
`;

test("formats the realistic fixture deterministically and idempotently", () => {
  const detailed = NifeFormatter.formatDetailed(FIXTURE);
  assert.deepEqual({ ok: detailed.ok, error: detailed.error }, { ok: true, error: null });
  assert.equal(detailed.text, EXPECTED_FIXTURE);
  assert.equal(NifeFormatter.format(FIXTURE), EXPECTED_FIXTURE);
  assert.equal(NifeFormatter.format(EXPECTED_FIXTURE), EXPECTED_FIXTURE);
  assert.equal(NifeFormatter.format(FIXTURE), NifeFormatter.format(NifeFormatter.format(FIXTURE)));
});

test("preserves comment contents and string/char literals exactly", () => {
  const formatted = NifeFormatter.format(FIXTURE);
  assert.ok(formatted.includes("// score comment"));
  assert.ok(formatted.includes("/* block comment */"));
  assert.ok(formatted.includes(String.raw`/* multi` + "\n" + "       line */"));
  assert.ok(formatted.includes(String.raw`"quote:\" slash:\\ tab:\t"`));
  assert.ok(formatted.includes(String.raw`'a'`));
  assert.ok(formatted.includes("#include \"nife.h\""));
  assert.ok(formatted.includes("#define WRAP(x) \\\n    do { x; } while (0)"));
  assert.ok(formatted.includes("#[derive(Eq)]\n@inline\npublic struct Box<T: Named + Other> {"));
});

test("keeps line comments ending in backslashes safe", () => {
  const source = "// C:\\\npublic void Main(){return;}\n";
  const expected = "// C:\\\npublic void Main() {\n    return;\n}\n";
  assert.equal(NifeFormatter.format(source), expected);
  assert.equal(NifeFormatter.format(expected), expected);
});

test("places standalone, trailing and inline comments safely", () => {
  const source = [
    "private void F() {",
    "  // own line",
    "  i32 x = 1; // trailing",
    "  i32 y = x /* inline */ + 2;",
    "  x = /* before */ y;",
    "  // end",
    "}",
  ].join("\n");
  const expected = [
    "private void F() {",
    "    // own line",
    "    i32 x = 1; // trailing",
    "    i32 y = x /* inline */ + 2;",
    "    x = /* before */ y;",
    "    // end",
    "}",
    "",
  ].join("\n");
  assert.equal(NifeFormatter.format(source), expected);
  assert.equal(NifeFormatter.format(expected), expected);

  const lineComment = NifeFormatter.format("private void F() {\n    x = 1; // c\n    x = 2;\n}\n");
  assert.ok(lineComment.includes("x = 1; // c\n    x = 2;"));
  assert.ok(!lineComment.includes("// c    x = 2;"));
});

test("trims trailing whitespace without touching strings or internal comment spacing", () => {
  const source = [
    "using std;   ",
    "public void F() {  ",
    "    // keep   this",
    "    str s = \"keep   \";   ",
    "    i32 x = 1;  ",
    "}  ",
  ].join("\n");
  const expected = [
    "using std;",
    "",
    "public void F() {",
    "    // keep   this",
    "    str s = \"keep   \";",
    "    i32 x = 1;",
    "}",
    "",
  ].join("\n");
  assert.equal(NifeFormatter.format(source), expected);
  assert.ok(expected.split("\n").every((line) => !/[ \t]+$/.test(line)));
});

test("preserves bracket attribute lines on their own lines", () => {
  const source = "[Serializable]\npublic struct Point { public i32 X; }\n";
  const expected = "[Serializable]\npublic struct Point {\n    public i32 X;\n}\n";
  assert.equal(NifeFormatter.format(source), expected);
  assert.equal(NifeFormatter.format(expected), expected);
});

test("normalizes line endings, BOM and final newline", () => {
  const crlf = "namespace A;\r\npublic void F() {\r\n    return;\r\n}\r\n";
  const formatted = NifeFormatter.format(crlf);
  assert.equal(formatted, "namespace A;\n\npublic void F() {\n    return;\n}\n");
  assert.ok(!formatted.includes("\r"));
  const cr = "namespace A;\rpublic void F() {\r    return;\r}\r";
  assert.equal(NifeFormatter.format(cr), formatted);
  assert.equal(NifeFormatter.format(crlf, { eol: "\r\n" }), "namespace A;\r\n\r\npublic void F() {\r\n    return;\r\n}\r\n");
  const bom = NifeFormatter.format("\uFEFFnamespace A;\npublic void F() {}\n");
  assert.ok(bom.startsWith("\uFEFFnamespace A;\n"));
  assert.ok(bom.endsWith("\n"));
  assert.equal(NifeFormatter.format("\uFEFFnamespace A;\r\npublic void F() {}\r\n"), "\uFEFFnamespace A;\n\npublic void F() {}\n");
  assert.equal(NifeFormatter.format("public void F() { return; }", { indentSize: 2 }), "public void F() {\n  return;\n}\n");
});

test("handles empty and whitespace-only input", () => {
  assert.equal(NifeFormatter.format(""), "");
  assert.equal(NifeFormatter.format("   \n\t\r\n  "), "");
  assert.deepEqual(NifeFormatter.formatDetailed(" \n "), { ok: true, text: "", error: null });
});

test("collapses blank lines and inserts a blank line after the preamble", () => {
  const source = "\n\nnamespace A;\n\n\nusing std;\npublic void Main() {\n\n\n    i32 x = 1;\n\n\n    x = 2;\n\n\n}\n\n";
  const expected = "namespace A;\n\nusing std;\n\npublic void Main() {\n    i32 x = 1;\n\n    x = 2;\n}\n";
  assert.equal(NifeFormatter.format(source), expected);
  assert.equal(NifeFormatter.format(expected), expected);
});

test("keeps one-line empty blocks and expands non-empty blocks", () => {
  const source = "public void Empty() { }\npublic void Main() { for (i32 i = 0; i < 2; i += 1) { arr[i] = -i; } }\n";
  const expected = "public void Empty() {}\npublic void Main() {\n    for (i32 i = 0; i < 2; i += 1) {\n        arr[i] = -i;\n    }\n}\n";
  assert.equal(NifeFormatter.format(source), expected);
  assert.equal(NifeFormatter.format(expected), expected);
});

test("distinguishes generic angle brackets from comparisons and shifts", () => {
  const source = [
    "public struct Box < i32 > { public i32 Value; }",
    "private i32 F<T: Named + Other>(Box < Box < T > > deep, Option<Result<i32, str>> o) {",
    "    if (a < b && c > d) { return 1; }",
    "    while (i < 96) { i += 1; }",
    "    if (a >= b) { y = a >> 2; z = a << 3; }",
    "    Option<i32> x = Option::<i32>.Some(Twice::<i32>(1));",
    "    return x.Get() as i32;",
    "}",
  ].join("\n");
  const expected = [
    "public struct Box<i32> {",
    "    public i32 Value;",
    "}",
    "private i32 F<T: Named + Other>(Box<Box<T>> deep, Option<Result<i32, str>> o) {",
    "    if (a < b && c > d) {",
    "        return 1;",
    "    }",
    "    while (i < 96) {",
    "        i += 1;",
    "    }",
    "    if (a >= b) {",
    "        y = a >> 2;",
    "        z = a << 3;",
    "    }",
    "    Option<i32> x = Option::<i32>.Some(Twice::<i32>(1));",
    "    return x.Get() as i32;",
    "}",
    "",
  ].join("\n");
  assert.equal(NifeFormatter.format(source), expected);
  assert.equal(NifeFormatter.format(expected), expected);
});

test("formats enum discriminants and enum methods", () => {
  const source = "public enum Code { Ok, Fail = -1, Skip = -10 }\npublic enum Wrap<T: Named> { Empty, Full(T), public i32 ScoreBoth<U: Named>(in U extra) => match (this) { Wrap.Full(v) => v.Score() + extra.Score(), Wrap.Empty => extra.Score(), }; }\n";
  const expected = [
    "public enum Code {",
    "    Ok,",
    "    Fail = -1,",
    "    Skip = -10",
    "}",
    "public enum Wrap<T: Named> {",
    "    Empty,",
    "    Full(T),",
    "    public i32 ScoreBoth<U: Named>(in U extra) => match (this) {",
    "        Wrap.Full(v) => v.Score() + extra.Score(),",
    "        Wrap.Empty => extra.Score(),",
    "    };",
    "}",
    "",
  ].join("\n");
  assert.equal(NifeFormatter.format(source), expected);
  assert.equal(NifeFormatter.format(expected), expected);
});

test("formats ternary, unary and binary operators and array types", () => {
  const source = "private i32 F(i32 a, i32 b) { i32 v = a < b ? -a : (b >= 0 ? !flag : ~a); i32 z = -arr[0] * arr[1] + (a >> 1); [i32; 2] pair = [a, b]; return v & 255; }\n";
  const expected = [
    "private i32 F(i32 a, i32 b) {",
    "    i32 v = a < b ? -a : (b >= 0 ? !flag : ~a);",
    "    i32 z = -arr[0] * arr[1] + (a >> 1);",
    "    [i32; 2] pair = [a, b];",
    "    return v & 255;",
    "}",
    "",
  ].join("\n");
  assert.equal(NifeFormatter.format(source), expected);
  assert.equal(NifeFormatter.format(expected), expected);
});

test("formats struct literals in match scrutinees without expanding them", () => {
  const source = "private i32 F() { return match (Row { First: Item.Empty }) { Row { First: Item.Empty } => 1, else => 0 }; }\n";
  const expected = [
    "private i32 F() {",
    "    return match (Row { First: Item.Empty }) {",
    "        Row { First: Item.Empty } => 1,",
    "        else => 0",
    "    };",
    "}",
    "",
  ].join("\n");
  assert.equal(NifeFormatter.format(source), expected);
  assert.equal(NifeFormatter.format(expected), expected);
});

test("formatDetailed returns the documented success shape", () => {
  assert.deepEqual(NifeFormatter.formatDetailed("x=1;"), { ok: true, text: "x = 1;\n", error: null });
});

test("preserves attributes and preprocessor or continuation lines verbatim", () => {
  const source = [
    "#if 0",
    "#define MAC(x) \\",
    "    do { x; } while (0)",
    "@tag",
    "#[attr(1, 2, {not):parsed})]",
    "public struct Row {",
    "    @field",
    "    #[inline]",
    "    public i32 X;",
    "}",
  ].join("\n");
  const expected = [
    "#if 0",
    "#define MAC(x) \\",
    "    do { x; } while (0)",
    "@tag",
    "#[attr(1, 2, {not):parsed})]",
    "public struct Row {",
    "    @field",
    "    #[inline]",
    "    public i32 X;",
    "}",
    "",
  ].join("\n");
  const formatted = NifeFormatter.format(source);
  assert.equal(formatted, expected);
  assert.equal(NifeFormatter.format(expected), expected);
});

test("fails safely on invalid input and reports detailed errors", () => {
  const cases = [
    "public void F() { return 1;",
    "public void F() { string x = \"abc; }",
    "public void F() { /* unterminated",
    "public void F() { return 1; } }",
    "public void F() { x = [1, 2); }",
    "public void F() { x = 'a; }",
    "public void F() { $ }",
  ];
  for (const bad of cases) {
    assert.equal(NifeFormatter.format(bad), bad);
    const result = NifeFormatter.formatDetailed(bad);
    assert.equal(result.ok, false);
    assert.equal(result.text, bad);
    assert.equal(typeof result.error, "string");
    assert.ok(result.error.length > 0);
  }
  const crlfBad = "public void F() {\r\n    return;\r\n";
  assert.equal(NifeFormatter.format(crlfBad), crlfBad);
  const detail = NifeFormatter.formatDetailed(crlfBad);
  assert.equal(detail.ok, false);
  assert.equal(detail.text, crlfBad);
});
