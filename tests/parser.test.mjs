import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { __internals } from "../plugin/main.js";

const NifeCore = __internals.NifeCore;

function diagSummary(diagnostics) {
  return diagnostics.map((d) => `${d.line}:${d.col} error[${d.code}]: ${d.message}`);
}

function lexOk(source) {
  const out = NifeCore.lex(source);
  assert.equal(out.diagnostics.length, 0, diagSummary(out.diagnostics).join("\n"));
  return out.tokens;
}

function parseOk(source, filePath = "/workspace/test.nife") {
  const program = NifeCore.parse(source, filePath);
  assert.equal(program.diagnostics.length, 0, diagSummary(program.diagnostics).join("\n"));
  return program;
}

function exprOk(text) {
  const out = NifeCore.parseExpression(text);
  assert.equal(out.diagnostics.length, 0, diagSummary(out.diagnostics).join("\n"));
  return out.expr;
}

function codes(diagnostics) {
  return diagnostics.map((d) => d.code);
}

test("tokenizes keywords, operators, punctuation and skips comments", () => {
  const keywords = [
    "namespace", "using", "public", "export", "private", "static", "extern", "unsafe",
    "struct", "enum", "interface", "impl", "in", "ref", "mut", "this", "as", "match",
    "if", "else", "while", "break", "continue", "return", "true", "false",
  ];
  const operators = [
    "&&", "||", "==", "!=", "<=", ">=", "<<", ">>", "=>",
    "+=", "-=", "*=", "/=", "%=",
    "+", "-", "*", "/", "%", "&", "|", "^", "~", "!", "=", "<", ">", "?",
    ":", ".", ",", ";", "(", ")", "{", "}", "[", "]",
  ];
  const src = [
    "// line comment",
    "namespace /* block",
    "comment */ using " + keywords.slice(2).join(" "),
    operators.join(" "),
  ].join("\n");

  const tokens = lexOk(src);
  assert.deepEqual(tokens.map((t) => t.kind), [...keywords, ...operators, "eof"]);
  assert.deepEqual(
    Object.keys(tokens[0]).sort(),
    ["col", "end", "kind", "line", "start", "text", "value"],
  );

  const firstStart = src.indexOf("namespace");
  assert.deepEqual(tokens[0], {
    kind: "namespace",
    text: "namespace",
    value: null,
    start: firstStart,
    end: firstStart + "namespace".length,
    line: 2,
    col: 1,
  });

  const usingStart = src.indexOf("using");
  const beforeUsing = src.slice(0, usingStart);
  const usingLine = beforeUsing.split("\n").length;
  const usingCol = beforeUsing.length - beforeUsing.lastIndexOf("\n");
  assert.equal(tokens[1].line, 3);
  assert.equal(tokens[1].line, usingLine);
  assert.equal(tokens[1].col, usingCol);
  assert.equal(tokens[1].start, usingStart);
  assert.equal(tokens[1].text, "using");

  for (const token of tokens.slice(2)) {
    if (token.kind === "eof") continue;
    assert.equal(token.text, src.slice(token.start, token.end));
    assert.equal(token.line, src.slice(0, token.start).split("\n").length);
  }
  const eof = tokens.at(-1);
  assert.equal(eof.kind, "eof");
  assert.equal(eof.text, "");
  assert.equal(eof.value, null);
  assert.equal(eof.start, src.length);
  assert.equal(eof.end, src.length);

  const idTokens = lexOk("Foo _bar\n  Baz");
  assert.deepEqual(idTokens.map((t) => t.kind), ["ident", "ident", "ident", "eof"]);
  assert.equal(idTokens[2].line, 2);
  assert.equal(idTokens[2].col, 3);
  assert.equal(idTokens[2].text, "Baz");
  assert.equal(idTokens[2].value, null);
});

test("tokenizes numbers and strings with escapes", () => {
  const tokens = lexOk("Foo _x 0xFF 0b1010_0101 1_000 1.5e-2 1_000.25_0");
  assert.deepEqual(tokens.map((t) => t.kind), [
    "ident", "ident", "int", "int", "int", "float", "float", "eof",
  ]);
  assert.equal(tokens[0].text, "Foo");
  assert.equal(tokens[1].text, "_x");
  assert.equal(tokens[2].text, "0xFF");
  assert.equal(tokens[2].value, 255n);
  assert.equal(tokens[3].text, "0b1010_0101");
  assert.equal(tokens[3].value, 165n);
  assert.equal(tokens[4].text, "1_000");
  assert.equal(tokens[4].value, 1000n);
  assert.equal(tokens[5].text, "1.5e-2");
  assert.equal(tokens[5].value, 0.015);
  assert.equal(tokens[6].text, "1_000.25_0");
  assert.equal(tokens[6].value, 1000.25);
  assert.equal(typeof tokens[2].value, "bigint");
  assert.equal(typeof tokens[5].value, "number");

  const stringSource = String.raw`"line\nnext\t\r\\\"end"`;
  const st = lexOk(stringSource);
  assert.equal(st[0].kind, "string");
  assert.equal(st[0].text, stringSource);
  assert.equal(st[0].value, ["line", "\n", "next", "\t", "\r", "\\", "\"", "end"].join(""));
  assert.equal(st[0].start, 0);
  assert.equal(st[0].end, stringSource.length);
});

test("lexer reports diagnostics for bad literals and characters", () => {
  assert.deepEqual(codes(NifeCore.lex("0x").diagnostics), ["E0102"]);
  assert.deepEqual(codes(NifeCore.lex("123abc").diagnostics), ["E0103"]);
  assert.deepEqual(codes(NifeCore.lex("1.5f").diagnostics), ["E0103"]);
  assert.deepEqual(codes(NifeCore.lex("1._5").diagnostics), ["E0107"]);
  assert.deepEqual(codes(NifeCore.lex("1.5_").diagnostics), ["E0107"]);
  assert.ok(codes(NifeCore.lex("1e").diagnostics).includes("E0107"));
  assert.deepEqual(codes(NifeCore.lex("1.").diagnostics), ["E0107"]);
  assert.deepEqual(codes(NifeCore.lex("@").diagnostics), ["E0100"]);

  const overflow = NifeCore.lex("18446744073709551616");
  assert.deepEqual(codes(overflow.diagnostics), ["E0301"]);
  assert.equal(overflow.tokens[0].value, 0n);

  const maxU64 = lexOk("0xFFFFFFFFFFFFFFFF");
  assert.equal(maxU64[0].value, 18446744073709551615n);

  assert.deepEqual(codes(NifeCore.lex("1e400").diagnostics), ["E0308"]);
  assert.deepEqual(codes(NifeCore.lex("/* never closed").diagnostics), ["E0101"]);

  const nulLiteral = NifeCore.lex('"a\0b"');
  assert.deepEqual(codes(nulLiteral.diagnostics), ["E0105"]);
  assert.equal(nulLiteral.tokens[0].value, "ab");

  assert.deepEqual(codes(NifeCore.lex(String.raw`"\0"`).diagnostics), ["E0105"]);
  const badEscape = NifeCore.lex(String.raw`"\q"`);
  assert.deepEqual(codes(badEscape.diagnostics), ["E0106"]);
  assert.equal(badEscape.tokens[0].value, "");

  assert.deepEqual(codes(NifeCore.lex('"unterminated').diagnostics), ["E0104"]);
  assert.ok(codes(NifeCore.lex('"line\nbreak"').diagnostics).includes("E0104"));
});

test("parses expression precedence, assignment, ternary and postfix forms", () => {
  const sum = exprOk("1 + 2 * 3");
  assert.equal(sum.kind, "binary");
  assert.equal(sum.op, "+");
  assert.equal(sum.start, 0);
  assert.equal(sum.end, 9);
  assert.deepEqual(sum.loc, { line: 1, col: 3, offset: 2 });
  assert.equal(sum.a.kind, "int");
  assert.equal(sum.a.value, 1n);
  assert.equal(sum.b.kind, "binary");
  assert.equal(sum.b.op, "*");
  assert.equal(sum.b.a.value, 2n);
  assert.equal(sum.b.b.value, 3n);

  const logic = exprOk("a || b && c == d");
  assert.equal(logic.op, "||");
  assert.equal(logic.a.name, "a");
  assert.equal(logic.b.op, "&&");
  assert.equal(logic.b.a.name, "b");
  assert.equal(logic.b.b.op, "==");
  assert.equal(logic.b.b.a.name, "c");
  assert.equal(logic.b.b.b.name, "d");

  const bits = exprOk("a | b ^ c & d << e + f * g");
  assert.equal(bits.op, "|");
  assert.equal(bits.b.op, "^");
  assert.equal(bits.b.b.op, "&");
  assert.equal(bits.b.b.b.op, "<<");
  assert.equal(bits.b.b.b.b.op, "+");
  assert.equal(bits.b.b.b.b.b.op, "*");

  const assign = exprOk("a = b += 1 + 2");
  assert.equal(assign.kind, "assign");
  assert.equal(assign.op, "=");
  assert.equal(assign.a.name, "a");
  assert.equal(assign.b.kind, "assign");
  assert.equal(assign.b.op, "+=");
  assert.equal(assign.b.a.name, "b");
  assert.equal(assign.b.b.op, "+");

  const ternary = exprOk("a ? b : c ? d : e");
  assert.equal(ternary.kind, "ternary");
  assert.equal(ternary.cond.name, "a");
  assert.equal(ternary.then.name, "b");
  assert.equal(ternary.else.kind, "ternary");
  assert.equal(ternary.else.cond.name, "c");
  assert.equal(ternary.else.then.name, "d");
  assert.equal(ternary.else.else.name, "e");

  const unaryCast = exprOk("-x as i64");
  assert.equal(unaryCast.kind, "unary");
  assert.equal(unaryCast.op, "-");
  assert.equal(unaryCast.a.kind, "cast");
  assert.equal(unaryCast.a.targetType, "i64");
  assert.equal(unaryCast.a.a.name, "x");

  const index = exprOk("data[i][j]");
  assert.equal(index.kind, "index");
  assert.equal(index.a.kind, "index");
  assert.equal(index.a.a.name, "data");
  assert.equal(index.a.b.name, "i");
  assert.equal(index.b.name, "j");
  assert.equal(index.a.loc.offset, "data[i]".indexOf("["));
  assert.equal(index.loc.offset, "data[i][j]".lastIndexOf("["));

  const indexedAssign = exprOk("buf[0] = value as u32");
  assert.equal(indexedAssign.kind, "assign");
  assert.equal(indexedAssign.a.kind, "index");
  assert.equal(indexedAssign.a.a.name, "buf");
  assert.equal(indexedAssign.a.b.value, 0n);
  assert.equal(indexedAssign.b.kind, "cast");
  assert.equal(indexedAssign.b.targetType, "u32");

  const call = exprOk("Console.WriteLine(1, in data, ref out)");
  assert.equal(call.kind, "call");
  assert.equal(call.name, "Console.WriteLine");
  assert.equal(call.nameStart, 0);
  assert.equal(call.nameEnd, "Console.WriteLine".length);
  assert.deepEqual(call.args.map((a) => a.mode), ["value", "in", "ref"]);
  assert.equal(call.args[0].value, 1n);
  assert.equal(call.args[1].name, "data");
  assert.equal(call.args[2].name, "out");
  assert.equal(call.start, 0);
  assert.equal(call.end, "Console.WriteLine(1, in data, ref out)".length);

  assert.equal(exprOk("1 + 2;").kind, "binary");
  assert.equal(exprOk("(1 + 2) * 3").op, "*");

  const qualifiedVar = NifeCore.parseExpression("Foo.Bar");
  assert.deepEqual(codes(qualifiedVar.diagnostics), ["E0200"]);
  const trailing = NifeCore.parseExpression("1 2");
  assert.deepEqual(codes(trailing.diagnostics), ["E0206"]);
  assert.equal(trailing.expr.value, 1n);
  const empty = NifeCore.parseExpression("");
  assert.deepEqual(codes(empty.diagnostics), ["E0201"]);
  assert.equal(empty.expr.kind, "int");
  const missingOperand = NifeCore.parseExpression("1 +");
  assert.deepEqual(codes(missingOperand.diagnostics), ["E0201"]);
  assert.equal(missingOperand.expr.kind, "binary");
  const twoExprs = NifeCore.parseExpression("1; 2");
  assert.deepEqual(codes(twoExprs.diagnostics), ["E0206"]);
});

test("parses namespaces, usings, functions, modifiers, modes and statements", () => {
  const filePath = "/workspace/demo.nife";
  const externDecl = 'public static extern("libSDL2-2.0.so.0", "SDL2.dll") i32 SDL_Init(u32 flags);';
  const sumDecl = [
    "private unsafe i32 Sum(i32 a, in buffer b, ref i64 total, isize extra, usize count) {",
    "    mut i64 acc = total;",
    "    acc += a as i64;",
    "    i32 local = 1;",
    "    if (a > 0) {",
    "        while (local < 3) {",
    "            local += 1;",
    "            if (local == 2) { continue; }",
    "            break;",
    "        }",
    "    } else if (a == 0) {",
    "        local = 0;",
    "    } else {",
    "        return -1;",
    "    }",
    "    unsafe {",
    "        SDL_Init(0);",
    "    }",
    "    return local;",
    "}",
  ].join("\n");
  const twiceDecl = "export i32 Twice(i32 value) => value * 2;";
  const mainDecl = [
    "public void Main() {",
    "    i32 local = 0;",
    "    buffer buf = Buffer.New(4);",
    "    i64 total = 0;",
    "    i32 r = Sum(1, in buf, ref total, 2, 3);",
    "    buf[0] = r as i32;",
    "    return;",
    "}",
  ].join("\n");
  const source = [
    "namespace Demo;",
    "using Base64;",
    "using std;",
    "",
    externDecl,
    "",
    sumDecl,
    "",
    twiceDecl,
    "",
    mainDecl,
    "",
  ].join("\n");

  const program = parseOk(source, filePath);
  assert.equal(program.kind, "program");
  assert.equal(program.path, filePath);
  assert.equal(program.start, 0);
  assert.equal(program.end, source.length);
  assert.deepEqual(program.loc, { line: 1, col: 1, offset: 0 });
  assert.equal(program.namespaceName, "Demo");
  assert.deepEqual(program.namespaceLoc, { line: 1, col: 1, offset: 0 });
  assert.deepEqual(program.usings.map((u) => u.name), ["Base64", "std"]);
  assert.equal(source.slice(program.usings[0].start, program.usings[0].end), "using Base64;");
  assert.deepEqual(program.usings[0].loc, { line: 2, col: 1, offset: source.indexOf("using Base64;") });
  assert.equal(source.slice(program.usings[1].start, program.usings[1].end), "using std;");
  assert.equal(program.functions.length, 4);

  const [externFn, sumFn, twiceFn, mainFn] = program.functions;
  for (const fn of program.functions) {
    assert.equal(fn.kind, "function");
    assert.equal(fn.namespaceName, "Demo");
    assert.deepEqual(fn.usings, ["Base64", "std"]);
    assert.equal(fn.filePath, filePath);
    assert.equal(fn.openPath, filePath);
    assert.equal(source.slice(fn.nameStart, fn.nameEnd), fn.name);
    assert.equal(fn.loc.offset, fn.start);
  }

  assert.equal(source.slice(externFn.start, externFn.end), externDecl);
  assert.equal(externFn.name, "SDL_Init");
  assert.equal(externFn.isPublic, true);
  assert.equal(externFn.isExport, false);
  assert.equal(externFn.isUnsafe, false);
  assert.equal(externFn.isExternal, true);
  assert.deepEqual(externFn.externalLibs, { linux: "libSDL2-2.0.so.0", windows: "SDL2.dll" });
  assert.equal(externFn.returnType, "i32");
  assert.equal(externFn.body, null);
  assert.equal(externFn.params.length, 1);
  assert.deepEqual(
    { name: externFn.params[0].name, type: externFn.params[0].type, mode: externFn.params[0].mode },
    { name: "flags", type: "u32", mode: "value" },
  );

  assert.equal(source.slice(sumFn.start, sumFn.end), sumDecl);
  assert.equal(sumFn.name, "Sum");
  assert.equal(sumFn.isPublic, false);
  assert.equal(sumFn.isExport, false);
  assert.equal(sumFn.isUnsafe, true);
  assert.equal(sumFn.isExternal, false);
  assert.deepEqual(sumFn.externalLibs, { linux: null, windows: null });
  assert.equal(sumFn.returnType, "i32");
  assert.deepEqual(
    sumFn.params.map((p) => [p.name, p.type, p.mode]),
    [
      ["a", "i32", "value"],
      ["b", "buffer", "in"],
      ["total", "i64", "ref"],
      ["extra", "i64", "value"],
      ["count", "u64", "value"],
    ],
  );
  assert.equal(sumFn.params[0].loc.line, sumFn.loc.line);
  assert.equal(source.slice(sumFn.params[0].start, sumFn.params[0].end), "i32 a");
  assert.equal(sumFn.body.kind, "block");
  assert.equal(sumFn.body.unsafeBlock, false);
  assert.equal(sumFn.body.stmts.length, 6);

  const accDecl = sumFn.body.stmts[0];
  assert.equal(accDecl.kind, "var");
  assert.equal(accDecl.name, "acc");
  assert.equal(accDecl.declaredType, "i64");
  assert.equal(accDecl.isMut, true);
  assert.equal(source.slice(accDecl.nameStart, accDecl.nameEnd), "acc");
  assert.ok(source.slice(accDecl.start, accDecl.end).startsWith("mut i64 acc = total;"));
  assert.equal(accDecl.expr.kind, "var");
  assert.equal(accDecl.expr.name, "total");

  const compound = sumFn.body.stmts[1];
  assert.equal(compound.kind, "expr");
  assert.equal(compound.expr.kind, "assign");
  assert.equal(compound.expr.op, "+=");
  assert.equal(compound.expr.a.name, "acc");
  assert.equal(compound.expr.b.kind, "cast");
  assert.equal(compound.expr.b.a.name, "a");
  assert.equal(compound.expr.b.targetType, "i64");

  const localDecl = sumFn.body.stmts[2];
  assert.equal(localDecl.kind, "var");
  assert.equal(localDecl.name, "local");
  assert.equal(localDecl.isMut, false);

  const ifStmt = sumFn.body.stmts[3];
  assert.equal(ifStmt.kind, "if");
  assert.equal(ifStmt.cond.kind, "binary");
  assert.equal(ifStmt.cond.op, ">");
  assert.equal(ifStmt.cond.a.name, "a");
  assert.equal(ifStmt.cond.b.value, 0n);
  assert.equal(ifStmt.thenBranch.kind, "block");
  assert.equal(ifStmt.thenBranch.stmts[0].kind, "while");
  assert.equal(ifStmt.thenBranch.stmts[0].cond.op, "<");
  assert.equal(ifStmt.thenBranch.stmts[0].body.kind, "block");
  assert.deepEqual(
    ifStmt.thenBranch.stmts[0].body.stmts.map((s) => s.kind),
    ["expr", "if", "break"],
  );
  const loopIf = ifStmt.thenBranch.stmts[0].body.stmts[1];
  assert.equal(loopIf.thenBranch.stmts[0].kind, "continue");
  assert.equal(loopIf.elseBranch, null);
  assert.equal(ifStmt.elseBranch.kind, "if");
  assert.equal(ifStmt.elseBranch.cond.op, "==");
  assert.equal(ifStmt.elseBranch.thenBranch.stmts[0].expr.a.name, "local");
  assert.equal(ifStmt.elseBranch.elseBranch.kind, "block");
  const returnNeg = ifStmt.elseBranch.elseBranch.stmts[0];
  assert.equal(returnNeg.kind, "return");
  assert.equal(returnNeg.expr.kind, "unary");
  assert.equal(returnNeg.expr.op, "-");
  assert.equal(returnNeg.expr.a.value, 1n);

  const unsafeBlock = sumFn.body.stmts[4];
  assert.equal(unsafeBlock.kind, "block");
  assert.equal(unsafeBlock.unsafeBlock, true);
  assert.ok(source.slice(unsafeBlock.start, unsafeBlock.end).startsWith("unsafe {"));
  assert.equal(unsafeBlock.stmts.length, 1);
  assert.equal(unsafeBlock.stmts[0].kind, "expr");
  const sdlCall = unsafeBlock.stmts[0].expr;
  assert.equal(sdlCall.kind, "call");
  assert.equal(sdlCall.name, "SDL_Init");
  assert.equal(sdlCall.args[0].kind, "int");
  assert.equal(sdlCall.args[0].value, 0n);
  assert.equal(sdlCall.args[0].mode, "value");

  const returnLocal = sumFn.body.stmts[5];
  assert.equal(returnLocal.kind, "return");
  assert.equal(returnLocal.expr.name, "local");

  assert.equal(source.slice(twiceFn.start, twiceFn.end), twiceDecl);
  assert.equal(twiceFn.name, "Twice");
  assert.equal(twiceFn.isPublic, false);
  assert.equal(twiceFn.isExport, true);
  assert.equal(twiceFn.returnType, "i32");
  assert.equal(twiceFn.body.kind, "block");
  assert.equal(twiceFn.body.stmts.length, 1);
  assert.equal(twiceFn.body.start, twiceFn.start);
  assert.equal(twiceFn.body.end, twiceFn.end);
  const exprReturn = twiceFn.body.stmts[0];
  assert.equal(exprReturn.kind, "return");
  assert.equal(exprReturn.expr.kind, "binary");
  assert.equal(exprReturn.expr.op, "*");
  assert.equal(exprReturn.expr.a.name, "value");
  assert.equal(exprReturn.expr.b.value, 2n);

  assert.equal(source.slice(mainFn.start, mainFn.end), mainDecl);
  assert.equal(mainFn.name, "Main");
  assert.equal(mainFn.isPublic, true);
  assert.equal(mainFn.returnType, "void");
  assert.equal(mainFn.body.stmts.length, 6);
  assert.equal(mainFn.body.stmts[1].declaredType, "buffer");
  const callStmt = mainFn.body.stmts[3];
  assert.equal(callStmt.kind, "var");
  assert.equal(callStmt.name, "r");
  assert.equal(callStmt.expr.kind, "call");
  assert.equal(callStmt.expr.name, "Sum");
  assert.deepEqual(callStmt.expr.args.map((a) => a.mode), ["value", "in", "ref", "value", "value"]);
  const indexAssign = mainFn.body.stmts[4].expr;
  assert.equal(indexAssign.kind, "assign");
  assert.equal(indexAssign.a.kind, "index");
  assert.equal(indexAssign.a.a.name, "buf");
  assert.equal(indexAssign.b.kind, "cast");
  assert.equal(indexAssign.b.targetType, "i32");
  const bareReturn = mainFn.body.stmts[5];
  assert.equal(bareReturn.kind, "return");
  assert.equal(bareReturn.expr, null);
  assert.equal(source.slice(bareReturn.start, bareReturn.end), "return;");

  assert.equal(NifeCore.qualifiedFunctionName(sumFn), "Demo.Sum");
  assert.equal(NifeCore.functionKey(sumFn), "Demo.Sum");
  assert.equal(
    NifeCore.formatFunctionSignature(sumFn),
    "i32 Sum(i32 a, in buffer b, ref i64 total, i64 extra, u64 count)",
  );
});

test("reports tolerant syntax diagnostics and skips unsupported items", () => {
  const duplicate = NifeCore.parse("namespace A;\nnamespace B;\n");
  assert.deepEqual(codes(duplicate.diagnostics), ["E0207"]);

  const missingUsingName = NifeCore.parse("using ;");
  assert.deepEqual(codes(missingUsingName.diagnostics), ["E0202"]);

  const structSource = "public struct Point { i32 x; i32 y; }\npublic i32 Main() { return 0; }";
  const structProgram = NifeCore.parse(structSource);
  assert.deepEqual(codes(structProgram.diagnostics), ["E0210"]);
  assert.match(structProgram.diagnostics[0].message, /'struct' items are not supported/);
  assert.equal(structProgram.functions.length, 1);
  assert.equal(structProgram.functions[0].name, "Main");

  const statementStruct = NifeCore.parse("public void Main() { struct X { i32 a; } return; }");
  assert.ok(codes(statementStruct.diagnostics).includes("E0210"));
  assert.deepEqual(
    statementStruct.functions[0].body.stmts.map((s) => s.kind),
    ["block", "return"],
  );

  const weirdParam = NifeCore.parse("void F(weird x) {}");
  assert.deepEqual(codes(weirdParam.diagnostics), ["E0205"]);
  assert.match(weirdParam.diagnostics[0].message, /unknown type 'weird'/);
  assert.equal(weirdParam.functions[0].params[0].type, "error");

  const stringType = NifeCore.parse("string Bad() { return; }");
  assert.deepEqual(codes(stringType.diagnostics), ["E0204"]);
  assert.match(stringType.diagnostics[0].message, /type 'string' is not supported/);
  assert.equal(stringType.functions[0].returnType, "error");

  const badLibrary = NifeCore.parse('extern(".", "x.dll") void f();');
  assert.deepEqual(codes(badLibrary.diagnostics), ["E0212"]);
  assert.equal(badLibrary.functions[0].isExternal, true);

  const missingSemicolon = NifeCore.parse("public i32 Main() { return 1 }");
  assert.ok(codes(missingSemicolon.diagnostics).includes("E0200"));
  assert.ok(missingSemicolon.diagnostics.some((d) => d.message.includes("expected ';' after return")));

  const missingBrace = NifeCore.parse("public i32 Main() { return 1;");
  assert.ok(codes(missingBrace.diagnostics).includes("E0221"));
  assert.ok(missingBrace.diagnostics.some((d) => d.message.includes("expected '}'")));

  const missingOpenBrace = NifeCore.parse("void f() return;");
  assert.ok(codes(missingOpenBrace.diagnostics).includes("E0220"));

  const badExpr = NifeCore.parse("void f() { i32 x = ; }");
  assert.deepEqual(codes(badExpr.diagnostics), ["E0201"]);
  const diag = badExpr.diagnostics[0];
  assert.deepEqual(
    Object.keys(diag).sort(),
    ["code", "col", "end", "line", "message", "offset", "severity", "start"],
  );
  assert.equal(diag.severity, "error");
  assert.equal(diag.offset, diag.start);
  assert.ok(diag.end >= diag.start);

  const qualifiedVar = NifeCore.parse("void f() { Foo.Bar; }");
  assert.deepEqual(codes(qualifiedVar.diagnostics), ["E0200"]);
  assert.ok(qualifiedVar.diagnostics[0].message.includes("expected '(' after qualified name"));

  const garbage = NifeCore.parse("@@@");
  assert.ok(garbage.diagnostics.length > 0);
  assert.ok(codes(garbage.diagnostics).includes("E0100"));
  assert.equal(garbage.kind, "program");
});

test("type helpers and numeric casts match Nife rules", () => {
  assert.deepEqual([...NifeCore.INTEGER_TYPES], ["i32", "i64", "u32", "u64"]);
  assert.deepEqual([...NifeCore.FLOAT_TYPES], ["f32", "f64"]);
  assert.deepEqual([...NifeCore.NUMERIC_TYPES], ["i32", "i64", "u32", "u64", "f32", "f64"]);
  assert.deepEqual([...NifeCore.SIGNED_TYPES], ["i32", "i64"]);

  assert.equal(NifeCore.normalizeType("isize"), "i64");
  assert.equal(NifeCore.normalizeType("usize"), "u64");
  assert.equal(NifeCore.normalizeType("i32"), "i32");
  assert.equal(NifeCore.parseTypeName("isize"), "i64");
  assert.equal(NifeCore.parseTypeName("usize"), "u64");
  assert.equal(NifeCore.parseTypeName("buffer"), "buffer");
  assert.equal(NifeCore.parseTypeName("string"), "error");
  assert.equal(NifeCore.parseTypeName("nope"), "error");
  assert.equal(NifeCore.parseTypeName("error"), "error");
  assert.equal(NifeCore.typeName("isize"), "i64");
  assert.equal(NifeCore.typeName("weird"), "error");

  for (const type of ["i32", "i64", "u32", "u64", "isize", "usize"]) {
    assert.equal(NifeCore.isInteger(type), true, type);
    assert.equal(NifeCore.isFloat(type), false, type);
    assert.equal(NifeCore.isNumeric(type), true, type);
  }
  for (const type of ["f32", "f64"]) {
    assert.equal(NifeCore.isInteger(type), false, type);
    assert.equal(NifeCore.isFloat(type), true, type);
    assert.equal(NifeCore.isNumeric(type), true, type);
    assert.equal(NifeCore.isSigned(type), false, type);
  }
  assert.equal(NifeCore.isSigned("i32"), true);
  assert.equal(NifeCore.isSigned("i64"), true);
  assert.equal(NifeCore.isSigned("isize"), true);
  assert.equal(NifeCore.isSigned("u32"), false);
  assert.equal(NifeCore.isSigned("u64"), false);
  assert.equal(NifeCore.isSigned("usize"), false);
  assert.equal(NifeCore.isNumeric("bool"), false);

  assert.equal(NifeCore.typeBits("i32"), 32);
  assert.equal(NifeCore.typeBits("u32"), 32);
  assert.equal(NifeCore.typeBits("f32"), 32);
  assert.equal(NifeCore.typeBits("i64"), 64);
  assert.equal(NifeCore.typeBits("u64"), 64);
  assert.equal(NifeCore.typeBits("f64"), 64);
  assert.equal(NifeCore.typeBits("isize"), 64);
  assert.equal(NifeCore.typeBits("str"), 64);
  assert.equal(NifeCore.typeBits("buffer"), 64);

  assert.equal(NifeCore.wrapInt("i32", 2147483648n), -2147483648n);
  assert.equal(NifeCore.wrapInt("i32", -2147483649n), 2147483647n);
  assert.equal(NifeCore.wrapInt("u32", -1n), 4294967295n);
  assert.equal(NifeCore.wrapInt("i64", 9223372036854775808n), -9223372036854775808n);
  assert.equal(NifeCore.wrapInt("u64", -1n), 18446744073709551615n);
  assert.equal(NifeCore.wrapInt("isize", 9223372036854775808n), -9223372036854775808n);
  assert.equal(NifeCore.wrapInt("usize", -1n), 18446744073709551615n);

  // integer casts: truncate, sign-extend signed sources, zero-extend unsigned sources
  assert.equal(NifeCore.castValue(-1n, "i32", "u64"), 18446744073709551615n);
  assert.equal(NifeCore.castValue(4294967295n, "u32", "i64"), 4294967295n);
  assert.equal(NifeCore.castValue(-1n, "i32", "u32"), 4294967295n);
  assert.equal(NifeCore.castValue(-1n, "i64", "i32"), -1n);
  assert.equal(NifeCore.castValue(4294967301n, "i64", "u32"), 5n);
  assert.equal(NifeCore.castValue(-2n, "i64", "u32"), 4294967294n);
  assert.equal(NifeCore.castValue(2147483648n, "u32", "i32"), -2147483648n);
  assert.equal(NifeCore.castValue(2147483648n, "u32", "i64"), 2147483648n);
  assert.equal(NifeCore.castValue(2147483648n, "i32", "i64"), -2147483648n);
  assert.equal(NifeCore.castValue(-1n, "isize", "usize"), 18446744073709551615n);

  // int -> float and f32 rounding
  assert.equal(NifeCore.castValue(4294967295n, "u32", "f32"), 4294967296);
  assert.equal(NifeCore.castValue(18446744073709551615n, "u64", "f64"), 18446744073709551616);
  assert.equal(NifeCore.castValue(-17n, "i32", "f32"), -17);
  assert.equal(NifeCore.castValue(-5000000000n, "i64", "f64"), -5e9);
  assert.equal(NifeCore.castValue(16777217n, "i32", "f32"), 16777216);

  // float -> int: truncate toward zero, clamp, NaN -> 0
  assert.equal(NifeCore.castValue(NaN, "f64", "i32"), 0n);
  assert.equal(NifeCore.castValue(NaN, "f32", "u64"), 0n);
  assert.equal(NifeCore.castValue(-3.75, "f32", "i32"), -3n);
  assert.equal(NifeCore.castValue(-3.75, "f32", "u32"), 0n);
  assert.equal(NifeCore.castValue(3.75, "f64", "i64"), 3n);
  assert.equal(NifeCore.castValue(1e30, "f32", "i32"), 2147483647n);
  assert.equal(NifeCore.castValue(-1e30, "f32", "i32"), -2147483648n);
  assert.equal(NifeCore.castValue(1e30, "f64", "u32"), 4294967295n);
  assert.equal(NifeCore.castValue(-1e30, "f64", "u32"), 0n);
  assert.equal(NifeCore.castValue(9223372036854777856, "f64", "u64"), 9223372036854777856n);
  assert.equal(NifeCore.castValue(9223372036854777856, "f64", "i64"), 9223372036854775807n);
  assert.equal(NifeCore.castValue(-9223372036854777856, "f64", "i64"), -9223372036854775808n);
  assert.equal(NifeCore.castValue(1e100, "f64", "u64"), 18446744073709551615n);
  assert.equal(NifeCore.castValue(Infinity, "f64", "i64"), 9223372036854775807n);
  assert.equal(NifeCore.castValue(-Infinity, "f64", "u64"), 0n);

  // float -> float
  assert.equal(NifeCore.castValue(16777217, "f64", "f32"), 16777216);
  assert.equal(NifeCore.castValue(0.1, "f64", "f64"), 0.1);
  assert.equal(NifeCore.castValue(0.1, "f64", "f32"), Math.fround(0.1));
  assert.equal(NifeCore.castValue(0.1, "f32", "f64"), Math.fround(0.1));

  assert.throws(() => NifeCore.castValue(1n, "i32", "str"), TypeError);
  assert.throws(() => NifeCore.wrapInt("f64", 1n), TypeError);

  assert.equal(NifeCore.isUntypedNumericExpr(exprOk("1 + 2")), true);
  assert.equal(NifeCore.isUntypedNumericExpr(exprOk("-1")), true);
  assert.equal(NifeCore.isUntypedNumericExpr(exprOk("true ? 1 : 2.0")), true);
  assert.equal(NifeCore.isUntypedNumericExpr(exprOk("x")), false);
  assert.equal(NifeCore.isUntypedNumericExpr(exprOk("x + 1")), false);
  assert.equal(NifeCore.isUntypedNumericExpr(exprOk("!1")), false);
  assert.equal(NifeCore.isUntypedNumericExpr(exprOk("1 < 2")), false);
  assert.equal(NifeCore.isUntypedNumericExpr(exprOk("true ? 1 : x")), false);
  assert.equal(NifeCore.isUntypedNumericExpr(exprOk("Foo(1)")), false);
  assert.equal(NifeCore.isUntypedNumericExpr(exprOk("1 as i64")), false);

  assert.equal(NifeCore.formatSourceLoc({ line: 3, col: 4, offset: 0 }), "3:4");
  assert.equal(NifeCore.formatSourceLoc({ line: 3, col: 4, offset: 0 }, "a.nife"), "a.nife:3:4");
});

test("AST utilities collect executable lines and walk statements/functions/expressions", () => {
  const source = [
    "namespace T;",
    "public i32 Main(i32 n) {",
    "    i32 total = 0;",
    "    if (n > 0) {",
    "        while (n > 0) {",
    "            total += n;",
    "            n -= 1;",
    "        }",
    "    } else {",
    "        return 1;",
    "    }",
    "    return total;",
    "}",
    "private i32 Twice(i32 x) => x * 2;",
  ].join("\n");
  const program = parseOk(source);
  assert.deepEqual(NifeCore.collectExecutableLines(program), [2, 3, 4, 5, 6, 7, 10, 12, 14]);

  const functionNames = [];
  NifeCore.walkFunctions(program, (fn) => functionNames.push(fn.name));
  assert.deepEqual(functionNames, ["Main", "Twice"]);

  const stmtKinds = [];
  NifeCore.walkStatements(program, (stmt) => stmtKinds.push(stmt.kind));
  assert.deepEqual(stmtKinds, [
    "block", "var", "if", "block", "while", "block",
    "expr", "expr", "block", "return", "return", "block", "return",
  ]);

  const exprKinds = [];
  NifeCore.walkExpr(exprOk("1 + Foo(a, b) * 2"), (expr) => exprKinds.push(expr.kind));
  assert.deepEqual(exprKinds, ["binary", "int", "binary", "call", "var", "var", "int"]);

  const [mainFn, twiceFn] = program.functions;
  assert.equal(NifeCore.qualifiedFunctionName(mainFn), "T.Main");
  assert.equal(NifeCore.formatFunctionSignature(mainFn), "i32 Main(i32 n)");
  assert.equal(NifeCore.qualifiedFunctionName(twiceFn), "T.Twice");
  assert.equal(NifeCore.formatFunctionSignature(twiceFn), "i32 Twice(i32 x)");
});

test("parses every Nife repository source without diagnostics", () => {
  const nifeRoot = path.join(os.homedir(), "src", "nife");
  const roots = [
    path.join(nifeRoot, "lib"),
    path.join(nifeRoot, "examples"),
    path.join(nifeRoot, "tests", "libraries"),
  ];
  const files = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith(".nife")) files.push(full);
    }
  };
  for (const root of roots) {
    assert.ok(fs.existsSync(root), `missing Nife directory: ${root}`);
    walk(root);
  }
  files.sort();

  const failures = [];
  let totalFunctions = 0;
  for (const file of files) {
    const source = fs.readFileSync(file, "utf8");
    const program = NifeCore.parse(source, file);
    if (program.kind !== "program") failures.push({ file, diagnostics: ["program kind mismatch"] });
    if (program.path !== file) failures.push({ file, diagnostics: ["program.path mismatch"] });
    if (program.diagnostics.length > 0) {
      failures.push({ file, diagnostics: diagSummary(program.diagnostics) });
    }
    if (program.functions.length === 0) {
      failures.push({ file, diagnostics: ["no functions parsed"] });
    }
    for (const fn of program.functions) {
      if (fn.filePath !== file || fn.openPath !== file) {
        failures.push({ file, diagnostics: [`function ${fn.name} missing filePath/openPath`] });
        break;
      }
    }
    totalFunctions += program.functions.length;
  }

  assert.deepEqual(
    failures,
    [],
    `Nife sources failed to parse:\n${JSON.stringify(failures.slice(0, 10), null, 2)}`,
  );
  assert.ok(files.length >= 50, `expected Nife repository sources, found ${files.length}`);
  assert.ok(totalFunctions >= 500, `expected many parsed functions, found ${totalFunctions}`);
});
