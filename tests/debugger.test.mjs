import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { __internals } from "../plugin/main.js";

const { NifeCore, NifeRuntime, NifeDebugger } = __internals;
const {
  NifeDebugSession,
  createController,
  normalizeBreakpointLine,
  getDecorationClass,
  formatFrame,
  splitArgs,
  lineStartOffset,
  lineEndOffset,
} = NifeDebugger;

function parseSource(source, filePath) {
  const parsed = NifeCore.parse(source, filePath);
  const errors = (parsed.diagnostics || []).filter((diag) => diag.severity !== "warning");
  if (errors.length) {
    const first = errors[0];
    throw new Error(`${filePath}:${first.line}:${first.col}: ${first.code} ${first.message}`);
  }
  return parsed;
}

function makeProgram(source, options = {}) {
  const filePath = options.path || "main.nife";
  const parsed = parseSource(source, filePath);
  for (const fn of parsed.functions) {
    fn.filePath = options.displayPath || filePath;
    fn.openPath = options.openPath !== undefined
      ? options.openPath
      : options.displayPath
        ? null
        : filePath;
  }
  const functionsByKey = new Map();
  for (const fn of parsed.functions) {
    const key = fn.namespaceName ? `${fn.namespaceName}.${fn.name}` : fn.name;
    functionsByKey.set(key, fn);
  }
  const main = parsed.functions.find((fn) => fn.name === "Main") || null;
  return { functions: parsed.functions, functionsByKey, main };
}

function lineOf(source, needle) {
  const index = source.split("\n").findIndex((line) => line.includes(needle));
  if (index < 0) throw new Error(`line not found: ${needle}`);
  return index + 1;
}

async function waitFor(predicate, label = "condition", timeoutMs = 4000) {
  const start = Date.now();
  for (;;) {
    const value = await predicate();
    if (value) return value;
    if (Date.now() - start > timeoutMs) throw new Error(`Timed out waiting for ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
}

function waitForState(session, predicate, label) {
  return waitFor(() => {
    const state = session.getState();
    return predicate(state) ? state : null;
  }, label || "debug state");
}

function pauseStates(states, reason) {
  return states.filter((state) => state.status === "paused" && (!reason || state.reason === reason));
}

function createSession(source, options = {}) {
  const program = makeProgram(source, options);
  const breakpoints = new Map();
  for (const [path, lines] of options.breakpoints || []) {
    breakpoints.set(path, new Set(lines));
  }
  return new NifeDebugSession({
    program,
    args: options.args || [],
    breakpoints: options.breakpointsMap || breakpoints,
    stopOnEntry: Boolean(options.stopOnEntry),
    host: options.host || {},
    maxSteps: options.maxSteps ?? null,
    onOutput: options.onOutput || null,
  });
}

test("session pauses at entry, inspects locals/frames, evaluates and continues to breakpoint", async () => {
  const source = `namespace Demo;

public i32 Main() {
    i32 a = 1;
    i32 b = Add(a, 2);
    return b;
}

private i32 Add(i32 x, i32 y) {
    return x + y;
}
`;
  const path = "src/main.nife";
  const addDecl = lineOf(source, "private i32 Add");
  const addReturn = lineOf(source, "return x + y");
  const mainCall = lineOf(source, "i32 b = Add");
  const session = createSession(source, {
    path,
    stopOnEntry: true,
    breakpoints: new Map([[path, new Set([addDecl])]]),
  });
  const states = [];
  const unsubscribe = session.on("state", (state) => states.push(state));
  let output = "";
  const session2 = createSession(source, {
    path,
    stopOnEntry: false,
    breakpoints: new Map([[path, new Set([addReturn])]]),
    onOutput: (text, stream) => {
      output += text;
      assert.equal(stream, "stdout");
    },
  });

  const run = session.start();
  const entry = await waitForState(session, (state) => state.status === "paused" && state.reason === "entry", "entry pause");
  assert.equal(entry.frames.length, 1);
  assert.deepEqual(
    {
      index: entry.frames[0].index,
      name: entry.frames[0].name,
      path: entry.frames[0].path,
      openPath: entry.frames[0].openPath,
      line: entry.frames[0].line,
      depth: entry.frames[0].depth,
    },
    {
      index: 0,
      name: "Demo.Main",
      path,
      openPath: path,
      line: lineOf(source, "public i32 Main"),
      depth: 0,
    },
  );
  assert.equal(entry.selectedFrame, 0);
  assert.deepEqual(entry.locals, []);
  assert.equal(formatFrame(entry.frames[0]), `Demo.Main (${path}:3:1)`);

  const evalEntry = await session.evaluate("1 + 2");
  assert.equal(evalEntry.ok, true);
  assert.equal(evalEntry.type, "i32");
  assert.equal(evalEntry.value, 3n);
  assert.equal(evalEntry.text, "3");

  session.continue();
  const atCall = await waitForState(
    session,
    (state) => state.status === "paused" && state.reason === "breakpoint" && state.frames[0].name === "Demo.Add",
    "breakpoint at Add entry",
  );
  assert.equal(atCall.frames.length, 2);
  assert.equal(atCall.frames[0].line, addDecl);
  assert.equal(atCall.frames[0].depth, 1);
  assert.equal(atCall.frames[1].name, "Demo.Main");
  assert.equal(atCall.frames[1].line, mainCall);
  assert.equal(atCall.frames[1].depth, 0);

  const localsTop = session.getLocals();
  assert.deepEqual(
    localsTop.map((local) => ({ name: local.name, type: local.type, value: local.value, mutable: local.mutable })),
    [
      { name: "x", type: "i32", value: 1n, mutable: false },
      { name: "y", type: "i32", value: 2n, mutable: false },
    ],
  );

  const evalSum = await session.evaluate("x + y");
  assert.equal(evalSum.ok, true);
  assert.equal(evalSum.text, "3");

  assert.equal(session.selectFrame(1), true);
  const callerState = session.getState();
  assert.equal(callerState.selectedFrame, 1);
  assert.deepEqual(callerState.locals.map((local) => [local.name, local.value]), [["a", 1n]]);
  const evalCaller = await session.evaluate("a + 1");
  assert.equal(evalCaller.ok, true);
  assert.equal(evalCaller.text, "2");
  assert.equal(session.selectFrame(99), false);

  session.continue();
  const finalState = await run;
  assert.equal(finalState.status, "exited");
  assert.equal(finalState.exitCode, 3);
  assert.deepEqual(finalState.frames, []);
  assert.deepEqual(finalState.locals, []);
  unsubscribe();

  // Second session: continue from breakpoint declaration line and verify output forwarding.
  const run2 = session2.start();
  await waitForState(session2, (state) => state.status === "paused" && state.reason === "breakpoint" && state.frames[0].line === addReturn);
  const localState = session2.getState();
  assert.equal(localState.locals.some((local) => local.name === "x" && local.value === 1n), true);
  session2.continue();
  const done2 = await run2;
  assert.equal(done2.status, "exited");
  assert.equal(done2.exitCode, 3);
  assert.equal(output, "");
  assert.equal(pauseStates(states, "entry").length, 1);
});

test("breakpoint on one-line function skips immediate duplicate but loops hit again", async () => {
  const oneLine = `public i32 Main() {
    return Add(1, 2);
}
private i32 Add(i32 x, i32 y) { return x + y; }
`;
  const line = lineOf(oneLine, "private i32 Add");
  const session = createSession(oneLine, { path: "one.nife", breakpoints: new Map([["one.nife", new Set([line])]]) });
  const states = [];
  session.on("state", (state) => states.push(state));
  const run = session.start();
  const paused = await waitForState(session, (state) => state.status === "paused" && state.reason === "breakpoint", "one-line breakpoint");
  assert.equal(paused.frames[0].name, "Add");
  assert.equal(paused.frames[0].line, line);
  session.continue();
  const final = await run;
  assert.equal(final.status, "exited");
  assert.equal(final.exitCode, 3);
  assert.equal(pauseStates(states, "breakpoint").length, 1);

  const loopSource = `public i32 Main() {
    mut i32 i = 0;
    while (i < 2) { i += 1; }
    return i;
}
`;
  const loopLine = lineOf(loopSource, "while (i < 2)");
  const loopSession = createSession(loopSource, {
    path: "loop.nife",
    breakpoints: new Map([["loop.nife", new Set([loopLine])]]),
  });
  const loopStates = [];
  loopSession.on("state", (state) => loopStates.push(state));
  const loopRun = loopSession.start();
  await waitForState(loopSession, (state) => state.status === "paused" && state.reason === "breakpoint", "first loop hit");
  loopSession.continue();
  await waitForState(
    loopSession,
    (state) => state.status === "paused" && state.reason === "breakpoint" && pauseStates(loopStates, "breakpoint").length >= 2,
    "second loop hit",
  );
  assert.equal(loopSession.getState().frames[0].line, loopLine);
  let loopSettled = false;
  loopRun.then(() => {
    loopSettled = true;
  });
  while (!loopSettled && pauseStates(loopStates, "breakpoint").length < 6) {
    if (loopSession.getState().status === "paused") loopSession.continue();
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
  const loopFinal = await loopRun;
  assert.equal(loopFinal.status, "exited");
  assert.equal(loopFinal.exitCode, 2);
  assert.ok(pauseStates(loopStates, "breakpoint").length >= 2);
});

test("step over, step into, and step out follow call depth and update locals", async () => {
  const source = `private i32 Double(i32 v) {
    return v * 2;
}

public i32 Main() {
    i32 x = 2;
    i32 y = Double(x);
    return y;
}
`;
  const path = "steps.nife";
  const session = createSession(source, { path, stopOnEntry: true });
  const run = session.start();
  const entry = await waitForState(session, (state) => state.status === "paused" && state.reason === "entry", "entry");
  assert.equal(entry.frames[0].line, lineOf(source, "public i32 Main"));

  session.stepOver();
  const atX = await waitForState(session, (state) => state.status === "paused" && state.reason === "step" && state.frames[0].line === lineOf(source, "i32 x = 2"), "step to x");
  assert.equal(atX.frames[0].depth, 0);
  assert.deepEqual(atX.locals, []);

  session.stepOver();
  const atY = await waitForState(session, (state) => state.status === "paused" && state.reason === "step" && state.frames[0].line === lineOf(source, "i32 y = Double"), "step to y");
  assert.deepEqual(
    atY.locals.map((local) => ({ name: local.name, value: local.value, type: local.type })),
    [{ name: "x", value: 2n, type: "i32" }],
  );

  session.stepInto();
  const inDouble = await waitForState(
    session,
    (state) => state.status === "paused" && state.reason === "step" && state.frames[0].name === "Double",
    "step into Double",
  );
  assert.equal(inDouble.frames[0].line, lineOf(source, "private i32 Double"));
  assert.equal(inDouble.frames[0].depth, 1);
  assert.equal(inDouble.frames.length, 2);
  assert.equal(inDouble.frames[1].name, "Main");
  const inDoubleLocal = await session.evaluate("v");
  assert.equal(inDoubleLocal.ok, true);
  assert.equal(inDoubleLocal.text, "2");

  session.stepOut();
  const backMain = await waitForState(
    session,
    (state) => state.status === "paused" && state.reason === "step" && state.frames.length === 1 && state.frames[0].line === lineOf(source, "return y"),
    "step out to Main",
  );
  assert.equal(backMain.frames[0].name, "Main");
  assert.deepEqual(
    backMain.locals.map((local) => [local.name, local.value]).sort(),
    [["x", 2n], ["y", 4n]],
  );

  session.stepInto();
  const final = await run;
  assert.equal(final.status, "exited");
  assert.equal(final.exitCode, 4);
});

test("pause interrupts a tight loop and stop resolves stopped state from paused and running", async () => {
  const source = `public i32 Main() {
    mut i32 i = 0;
    while (true) {
        i += 1;
    }
    return i;
}
`;
  const session = createSession(source, { path: "tight.nife" });
  const run = session.start();
  session.pause();
  const paused = await waitForState(session, (state) => state.status === "paused" && state.reason === "pause", "pause request");
  assert.equal(paused.frames[0].name, "Main");
  assert.equal(paused.locals.some((local) => local.name === "i" && local.mutable === true), true);
  session.continue();
  const stopped = await session.stop();
  assert.equal(stopped.status, "stopped");
  assert.equal(stopped.reason, "stopped");
  const final = await run;
  assert.equal(final.status, "stopped");

  const pausedSession = createSession(source, { path: "tight.nife", stopOnEntry: true });
  const pausedRun = pausedSession.start();
  await waitForState(pausedSession, (state) => state.status === "paused" && state.reason === "entry", "entry pause");
  const stoppedPaused = await pausedSession.stop();
  assert.equal(stoppedPaused.status, "stopped");
  assert.equal(stoppedPaused.reason, "stopped");
  const pausedFinal = await pausedRun;
  assert.equal(pausedFinal.status, "stopped");
});

test("recursion exposes caller frames, selected-frame locals and evaluate frameIndex", async () => {
  const source = `namespace Rec;

private i32 Fact(i32 n) {
    if (n <= 1) {
        return 1;
    }
    return n * Fact(n - 1);
}

public i32 Main() {
    return Fact(3);
}
`;
  const path = "rec.nife";
  const line = lineOf(source, "return n * Fact");
  const session = createSession(source, { path, breakpoints: new Map([[path, new Set([line])]]) });
  const run = session.start();
  const first = await waitForState(
    session,
    (state) => state.status === "paused" && state.reason === "breakpoint" && state.frames.length === 2,
    "recursion first hit",
  );
  assert.deepEqual(first.frames.map((frame) => frame.name), ["Rec.Fact", "Rec.Main"]);
  assert.deepEqual(first.frames.map((frame) => frame.depth), [1, 0]);
  assert.deepEqual(first.locals.map((local) => [local.name, local.value]), [["n", 3n]]);

  session.continue();
  const second = await waitForState(
    session,
    (state) => state.status === "paused" && state.reason === "breakpoint" && state.frames.length === 3,
    "recursion second hit",
  );
  assert.deepEqual(second.frames.map((frame) => frame.name), ["Rec.Fact", "Rec.Fact", "Rec.Main"]);
  assert.deepEqual(second.frames.map((frame) => frame.depth), [2, 1, 0]);
  assert.deepEqual(second.locals.map((local) => [local.name, local.value]), [["n", 2n]]);

  const callerEval = await session.evaluate("n", { frameIndex: 1 });
  assert.equal(callerEval.ok, true);
  assert.equal(callerEval.text, "3");
  assert.equal(session.selectFrame(1), true);
  assert.deepEqual(session.getLocals().map((local) => [local.name, local.value]), [["n", 3n]]);
  const selectedEval = await session.evaluate("n + 1");
  assert.equal(selectedEval.ok, true);
  assert.equal(selectedEval.text, "4");
  assert.equal(session.getLocals(2).length, 0);

  session.continue();
  const final = await run;
  assert.equal(final.status, "exited");
  assert.equal(final.exitCode, 6);
});

test("evaluate is read-only, supports buffers, and reports errors without throwing", async () => {
  const source = `using std;

public i32 Main() {
    mut i32 i = 1;
    mut buffer data = Buffer.New(4);
    data[0] = 65;
    return i;
}
`;
  const path = "eval.nife";
  const session = createSession(source, { path, stopOnEntry: true });
  const beforeStart = await session.evaluate("1 + 1");
  assert.equal(beforeStart.ok, false);

  session.start();
  await waitForState(session, (state) => state.status === "paused" && state.reason === "entry", "entry");
  for (const marker of ["i32 i = 1", "mut buffer data", "data[0] = 65", "return i"]) {
    session.stepOver();
    await waitForState(session, (state) => state.status === "paused" && state.frames[0].line === lineOf(source, marker), `pause at ${marker}`);
  }
  const state = session.getState();
  const locals = state.locals;
  assert.equal(locals.length, 2);
  assert.deepEqual(
    locals.map((local) => ({ name: local.name, type: local.type, mutable: local.mutable })),
    [
      { name: "i", type: "i32", mutable: true },
      { name: "data", type: "buffer", mutable: true },
    ],
  );

  const sum = await session.evaluate("i + 1");
  assert.equal(sum.ok, true);
  assert.equal(sum.type, "i32");
  assert.equal(sum.text, "2");

  const length = await session.evaluate("Buffer.Length(in data)");
  assert.equal(length.ok, true);
  assert.equal(length.text, "4");

  const indexed = await session.evaluate("data[0]");
  assert.equal(indexed.ok, true);
  assert.equal(indexed.text, "65");

  const assign = await session.evaluate("i = 5");
  assert.equal(assign.ok, false);
  assert.match(assign.error, /read-only|assignment/i);
  const missing = await session.evaluate("missing + 1");
  assert.equal(missing.ok, false);
  assert.match(missing.error, /undeclared/i);
  const empty = await session.evaluate("   ");
  assert.equal(empty.ok, false);

  session.continue();
  const final = await session.start();
  // start() is idempotent and resolves to the final state once the run finishes.
  const settled = await Promise.race([
    final,
    new Promise((resolve) => {
      const check = () => {
        const current = session.getState();
        if (current.status === "exited") resolve(current);
        else setTimeout(check, 1);
      };
      check();
    }),
  ]);
  assert.equal(settled.status, "exited");
  const afterExit = await session.evaluate("1");
  assert.equal(afterExit.ok, false);
});

test("runtime bounds errors and native extern calls surface message, frames and exit status", async () => {
  const boundsSource = `namespace Bounds;
using std;

public i32 Main() {
    buffer data = Buffer.New(2);
    i32 value = Buffer.ReadByte(in data, 5);
    return value;
}
`;
  const boundsPath = "bounds.nife";
  const boundsSession = createSession(boundsSource, { path: boundsPath });
  const boundsFinal = await boundsSession.start();
  assert.equal(boundsFinal.status, "error");
  assert.equal(boundsFinal.reason, "exception");
  assert.equal(boundsFinal.exitCode, 101);
  assert.match(boundsFinal.error.message, /bounds|status 101/i);
  assert.equal(boundsFinal.error.path, boundsPath);
  assert.equal(boundsFinal.error.line, lineOf(boundsSource, "Buffer.ReadByte"));
  assert.equal(boundsFinal.frames[0].name, "Bounds.Main");
  assert.equal(boundsFinal.frames[0].openPath, boundsPath);
  assert.equal(boundsFinal.locals.some((local) => local.name === "data" && local.type === "buffer"), true);
  const evalOnError = await boundsSession.evaluate("1 + 2");
  assert.equal(evalOnError.ok, true);
  assert.equal(evalOnError.text, "3");
  const evalLength = await boundsSession.evaluate("Buffer.Length(in data)");
  assert.equal(evalLength.ok, true);
  assert.equal(evalLength.text, "2");

  const externSource = `extern("libm.so", "msvcrt.dll") i32 NativeThing(i32 x);

public void Main() {
    unsafe {
        NativeThing(1);
    }
}
`;
  const externSession = createSession(externSource, { path: "extern.nife" });
  const externFinal = await externSession.start();
  assert.equal(externFinal.status, "error");
  assert.equal(externFinal.reason, "exception");
  assert.match(externFinal.error.message, /Native extern function 'NativeThing'/);
  assert.match(externFinal.error.message, /debugger|Run/i);
  assert.equal(externFinal.error.path, "extern.nife");
  assert.equal(externFinal.frames[0].name, "Main");
});

test("session restart reruns with same breakpoints and listeners", async () => {
  const source = `public i32 Main() {
    i32 x = 1;
    return x + 1;
}
`;
  const path = "restart.nife";
  const line = lineOf(source, "return x + 1");
  const session = createSession(source, { path, breakpoints: new Map([[path, new Set([line])]]) });
  let pauses = 0;
  session.on("state", (state) => {
    if (state.status === "paused" && state.reason === "breakpoint") pauses += 1;
  });
  const firstRun = session.start();
  await waitForState(session, (state) => state.status === "paused" && state.reason === "breakpoint");
  session.continue();
  const firstFinal = await firstRun;
  assert.equal(firstFinal.status, "exited");
  assert.equal(pauses, 1);

  const restartRun = session.restart();
  await waitForState(session, (state) => state.status === "paused" && state.reason === "breakpoint" && pauses === 2);
  assert.equal(session.getState().frames[0].line, line);
  session.continue();
  const secondFinal = await restartRun;
  assert.equal(secondFinal.status, "exited");
  assert.equal(secondFinal.exitCode, 2);
});

test("console output chunks forward through onOutput and state.output", async () => {
  const source = `using std;

public void Main() {
    Console.Write("a");
    Console.WriteLine("b");
    Console.Error("e");
}
`;
  const chunks = [];
  const session = createSession(source, {
    path: "out.nife",
    onOutput: (text, stream) => chunks.push([stream, text]),
  });
  const final = await session.start();
  assert.equal(final.status, "exited");
  assert.equal(final.exitCode, 0);
  assert.equal(final.output, "ab\ne");
  assert.deepEqual(chunks, [
    ["stdout", "a"],
    ["stdout", "b\n"],
    ["stderr", "e"],
  ]);
});

test("controller starts state lines on a new line after partial program output", async () => {
  const source = `using std;

public i32 Main() {
    Console.Write("partial");
    return 0;
}
`;
  const path = "src/main.nife";
  const { api } = createMockApi({
    activeContext: { path, cursor: { line: 1, column: 1 } },
    editorTexts: { [path]: source },
  });
  const chunks = [];
  const channel = {
    append(text) {
      chunks.push(String(text));
    },
    appendLine(text) {
      chunks.push(`${text}\n`);
    },
  };
  const controller = createController(api, {
    output: channel,
    loadProgram: async () => ({ program: makeProgram(source, { path }), args: [], activePath: path }),
  });
  const session = await controller.start();
  assert.ok(session);
  await waitForState(session, (sessionState) => sessionState.status === "exited", "run exit");
  const text = chunks.join("");
  assert.match(text, /partial\nProgram exited with code 0\n/);
  assert.doesNotMatch(text, /partialProgram exited/);
  controller.dispose();
});

test("pure helpers normalize lines, decoration classes, offsets and args", () => {
  assert.equal(normalizeBreakpointLine(4), 4);
  assert.equal(normalizeBreakpointLine(0), 1);
  assert.equal(normalizeBreakpointLine([1, 5, 9], 4), 5);
  assert.equal(normalizeBreakpointLine([1, 5, 9], 5), 5);
  assert.equal(normalizeBreakpointLine([1, 5, 9], 7), 9);
  assert.equal(normalizeBreakpointLine([1, 5, 9], 10), 9);
  assert.equal(normalizeBreakpointLine([1, 5, 9], 20), 9);
  assert.equal(normalizeBreakpointLine([], 7), 7);
  const parsed = NifeCore.parse("public void Main() {\n\n    i32 x = 1;\n}\n", "a.nife");
  assert.equal(normalizeBreakpointLine(parsed, 2), 3);
  assert.equal(normalizeBreakpointLine("public void Main() {\n\n    i32 x = 1;\n}\n", 2), 3);
  assert.equal(normalizeBreakpointLine(2, NifeCore.collectExecutableLines(parsed)), 3);

  assert.equal(getDecorationClass("arc-nife:decoration-1"), "arc-plugin-decoration-arc-nife-decoration-1");
  assert.equal(getDecorationClass("arc-nife:decoration-1", "gutter"), "arc-plugin-decoration-arc-nife-decoration-1-gutter");
  assert.equal(getDecorationClass("a b/c"), "arc-plugin-decoration-a-b-c");

  const text = "abc\ndef\n\nghi";
  assert.equal(lineStartOffset(text, 1), 0);
  assert.equal(lineStartOffset(text, 2), 4);
  assert.equal(lineStartOffset(text, 3), 8);
  assert.equal(lineEndOffset(text, 1), 3);
  assert.equal(lineEndOffset(text, 2), 7);
  assert.equal(lineEndOffset(text, 3), 9);
  assert.ok(lineEndOffset(text, 3) > lineStartOffset(text, 3));
  assert.equal(lineEndOffset("a\n\nb", 2), 3);
  assert.equal(lineStartOffset(text, 99), text.length);
  assert.equal(lineEndOffset(text, 99), text.length);
  assert.equal(lineStartOffset("", 1), 0);
  assert.equal(lineEndOffset("", 1), 0);

  assert.deepEqual(splitArgs('one "two three" \'four five\' six\\ seven'), ["one", "two three", "four five", "six seven"]);
  assert.deepEqual(splitArgs(""), []);
});

// -------------------------------------------------------------------------
// Controller + panel with a tiny fake DOM
// -------------------------------------------------------------------------

class FakeNode {
  constructor(tagName, ownerDocument) {
    this.tagName = String(tagName).toUpperCase();
    this.ownerDocument = ownerDocument;
    this.children = [];
    this.parentNode = null;
    this.attributes = new Map();
    this.listeners = new Map();
    this.className = "";
    this._text = "";
    this.value = "";
    this.disabled = false;
    this.checked = false;
    this.type = "";
    this.title = "";
    this.placeholder = "";
  }

  get textContent() {
    if (this.children.length) return this.children.map((child) => child.textContent).join("");
    return this._text;
  }

  set textContent(value) {
    this._text = String(value == null ? "" : value);
    this.children = [];
  }

  get firstChild() {
    return this.children[0] || null;
  }

  appendChild(child) {
    child.parentNode = this;
    this.children.push(child);
    return child;
  }

  removeChild(child) {
    const index = this.children.indexOf(child);
    if (index >= 0) {
      this.children.splice(index, 1);
      child.parentNode = null;
    }
    return child;
  }

  replaceChildren(...nodes) {
    this.children = [];
    this._text = "";
    for (const node of nodes) this.appendChild(node);
  }

  setAttribute(name, value) {
    this.attributes.set(name, String(value));
  }

  getAttribute(name) {
    return this.attributes.has(name) ? this.attributes.get(name) : null;
  }

  addEventListener(type, handler) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(handler);
  }

  dispatchEvent(type, event = {}) {
    event.type = type;
    event.target = event.target || this;
    if (typeof event.preventDefault !== "function") event.preventDefault = () => {};
    for (const handler of this.listeners.get(type) || []) handler(event);
  }

  focus() {
    if (this.ownerDocument) this.ownerDocument.activeElement = this;
  }

  contains(child) {
    return !!findNode(this, (node) => child === node);
  }

  setSelectionRange(start, end, direction) {
    this.selectionStart = start;
    this.selectionEnd = end;
    this.selectionDirection = direction;
  }

  querySelectorAll(selector) {
    const match = /^\[data-role="(.+)"\]$/.exec(selector);
    return match ? findAll(this, (node) => node.getAttribute("data-role") === match[1]) : [];
  }

  querySelector(selector) {
    const match = /^\[data-role="(.+)"\]$/.exec(selector);
    if (!match) return null;
    return findNode(this, (node) => node.getAttribute("data-role") === match[1]);
  }
}

class FakeDocument {
  constructor() {
    this.activeElement = null;
  }

  createElement(tagName) {
    return new FakeNode(tagName, this);
  }

  createElementNS(namespace, tagName) {
    return this.createElement(tagName);
  }
}

function findNode(root, predicate) {
  if (predicate(root)) return root;
  for (const child of root.children || []) {
    const found = findNode(child, predicate);
    if (found) return found;
  }
  return null;
}

function findAll(root, predicate, results = []) {
  if (predicate(root)) results.push(root);
  for (const child of root.children || []) findAll(child, predicate, results);
  return results;
}

function attr(node, name) {
  return node.getAttribute(name);
}

function createMockApi(options = {}) {
  const workspaceStorage = new Map();
  const state = {
    panels: new Map(),
    openedPanels: [],
    notifications: [],
    styles: [],
    styleRemovals: 0,
    decorationTypes: [],
    decorations: [],
    openedAt: [],
    workspaceListeners: [],
    editorUnsubscribers: [],
    activeContext: options.activeContext || null,
    cursors: options.cursors || {},
    editorTexts: options.editorTexts || {},
    writtenFiles: new Map(),
    readFiles: options.readFiles || new Map(),
  };
  if (options.storage) {
    for (const [key, value] of Object.entries(options.storage)) workspaceStorage.set(key, value);
  }
  const api = {
    workspace: "/workspace",
    files: {
      async readBytes(path) {
        if (state.readFiles.has(path)) return state.readFiles.get(path);
        throw new Error(`missing ${path}`);
      },
      async writeBytes(path, bytes) {
        state.writtenFiles.set(path, bytes);
      },
    },
    storage: {
      workspace: {
        get(key, fallback) {
          if (!workspaceStorage.has(key)) return fallback;
          return JSON.parse(JSON.stringify(workspaceStorage.get(key)));
        },
        set(key, value) {
          workspaceStorage.set(key, JSON.parse(JSON.stringify(value)));
        },
        remove(key) {
          workspaceStorage.delete(key);
        },
      },
    },
    editor: {
      getText(path) {
        return Object.prototype.hasOwnProperty.call(state.editorTexts, path) ? state.editorTexts[path] : null;
      },
      getActive() {
        const context = state.activeContext;
        if (!context) return null;
        return { path: context.path, text: state.editorTexts[context.path] ?? "" };
      },
      getContext() {
        return state.activeContext;
      },
      getLastActive() {
        return state.activeContext;
      },
      getCursor(path) {
        return state.cursors[path] || null;
      },
      openAt(path, line, col) {
        state.openedAt.push({ path, line, col });
        return Promise.resolve();
      },
      registerDecorationType(decorationOptions) {
        state.decorationTypes.push(decorationOptions);
        return `arc-nife:decoration-${state.decorationTypes.length}`;
      },
      setDecorations(type, ranges, path) {
        state.decorations.push({ type, ranges, path });
      },
      onDocumentOpened(handler) {
        state.editorUnsubscribers.push({ event: "open", handler });
        return () => {};
      },
      onDocumentSaved(handler) {
        state.editorUnsubscribers.push({ event: "save", handler });
        return () => {};
      },
      onActiveChanged(handler) {
        state.editorUnsubscribers.push({ event: "active", handler });
        return () => {};
      },
      onSelectionChanged(handler) {
        state.editorUnsubscribers.push({ event: "selection", handler });
        return () => {};
      },
    },
    ui: {
      registerPanel(panel) {
        state.panels.set(panel.id, panel);
      },
      addStyles(css) {
        state.styles.push(css);
        return () => {
          state.styleRemovals += 1;
        };
      },
      notify(message) {
        state.notifications.push(message);
      },
    },
    app: {
      openPanel(id) {
        state.openedPanels.push(id);
      },
    },
    events: {
      on(event, handler) {
        if (event === "workspace:changed") {
          state.workspaceListeners.push(handler);
          return () => {
            state.workspaceListeners = state.workspaceListeners.filter((entry) => entry !== handler);
          };
        }
        return () => {};
      },
    },
  };
  return { api, state, workspaceStorage };
}

test("controller registers panel/styles and toggles normalized persisted breakpoints", () => {
  const source = `public void Main() {

    i32 x = 1;
}
`;
  const { api, state, workspaceStorage } = createMockApi({
    activeContext: { path: "src/main.nife", cursor: { line: 2, column: 1, offset: 20 } },
    editorTexts: { "src/main.nife": source },
  });
  const controller = createController(api, {
    loadProgram: async () => ({ program: makeProgram(source, { path: "src/main.nife" }), args: [], activePath: "src/main.nife" }),
  });
  const panel = state.panels.get("debugger");
  assert.ok(panel);
  assert.equal(panel.title, "Nife Debugger");
  assert.deepEqual(state.decorationTypes[0], { gutter: true });
  const staticCss = readFileSync(new URL("../plugin/debugger.css", import.meta.url), "utf8");
  assert.match(staticCss, /--app-surface/);
  assert.match(staticCss, /--app-error/);
  assert.match(staticCss, /--font-code/);
  assert.match(staticCss, /var\(--radius-sm\)/);
  assert.doesNotMatch(staticCss, /#[0-9a-fA-F]{3,8}\b/);
  assert.equal(state.styles.length, 1);
  const css = state.styles[0];
  assert.match(css, /\.arc-plugin-decoration-arc-nife-decoration-1-gutter/);
  assert.match(css, /\.arc-plugin-decoration-arc-nife-decoration-2/);

  const toggled = controller.toggleBreakpoint();
  assert.deepEqual(toggled, { path: "src/main.nife", line: 3, enabled: true });
  assert.deepEqual(workspaceStorage.get("breakpoints"), { "src/main.nife": [3] });
  assert.equal(controller.getBreakpoints().get("src/main.nife").has(3), true);
  const breakpointDecorations = state.decorations.filter((entry) => entry.type === "arc-nife:decoration-1");
  assert.ok(breakpointDecorations.some((entry) => entry.path === "src/main.nife" && entry.ranges.length === 1));
  const range = breakpointDecorations.at(-1).ranges[0];
  assert.equal(source.slice(range.from, range.to), "    i32 x = 1;");

  controller.openPanel();
  assert.deepEqual(state.openedPanels, ["debugger"]);

  // Second toggle removes it.
  assert.deepEqual(controller.toggleBreakpoint("src/main.nife", 3), { path: "src/main.nife", line: 3, enabled: false });
  assert.deepEqual(workspaceStorage.get("breakpoints"), {});
  assert.equal(controller.getBreakpoints().size, 0);

  // Non-nife files are ignored.
  assert.equal(controller.toggleBreakpoint("src/main.js", 1), null);

  controller.setBreakpoint("lib/util.nife", 7, true);
  controller.setBreakpoint("lib/util.nife", 2, true);
  controller.setBreakpoint("lib/util.nife", 2, false);
  assert.deepEqual(workspaceStorage.get("breakpoints"), { "lib/util.nife": [7] });
  assert.equal(controller.removeBreakpoint("lib/util.nife", 7), true);
  assert.equal(controller.getBreakpoints().size, 0);

  controller.setBreakpoint("src/main.nife", 1, true);
  const decorationCallsBeforeDispose = state.decorations.length;
  controller.dispose();
  assert.equal(state.styleRemovals, 1);
  assert.ok(state.decorations.length > decorationCallsBeforeDispose);
  assert.deepEqual(state.decorations.at(-1).ranges, []);
});

test("controller panel renders sections, actions, frames, locals, watches, console and breakpoints", async () => {
  const source = `public i32 Main() {
    mut i32 x = 2;
    i32 y = x + 3;
    return y;
}
`;
  const path = "src/main.nife";
  const { api, state, workspaceStorage } = createMockApi({
    activeContext: { path, cursor: { line: 2, column: 1 } },
    editorTexts: { [path]: source },
    storage: { watches: ["x + 1", "nope"] },
  });
  const program = makeProgram(source, { path });
  const controller = createController(api, {
    loadProgram: async () => ({ program, args: ["alpha"], activePath: path }),
  });
  const panel = state.panels.get("debugger");
  const documentRef = new FakeDocument();
  const container = documentRef.createElement("div");
  const cleanup = panel.mount(container);
  assert.equal(typeof cleanup, "function");
  assert.match(container.textContent, /Call Stack/);
  assert.match(container.textContent, /Locals/);
  assert.match(container.textContent, /Watch/);
  assert.match(container.textContent, /Breakpoints/);
  assert.match(container.textContent, /Console/);
  assert.match(container.textContent, /Not paused/);
  assert.deepEqual(findAll(container, (node) => attr(node, "data-action")).map((node) => node.textContent),
    ["Start Debugging", "Pause", "Step Over", "Step Into", "Step Out", "Restart", "Stop"]);
  assert.equal(container.querySelector('[data-role="primary"]').disabled, false);

  controller.setBreakpoint(path, lineOf(source, "i32 y = x + 3"), true);
  assert.match(container.textContent, /src\/main\.nife:3/);

  const session = await controller.start({ pauseAtEntry: true });
  assert.ok(session);
  assert.ok(state.openedPanels.includes("debugger"));
  await waitForState(session, (sessionState) => sessionState.status === "paused" && sessionState.reason === "entry", "controller entry pause");

  // Panel shows the paused frame and status.
  await waitFor(() => container.textContent.includes("Paused (entry)"), "paused panel status");
  assert.equal(container.querySelector('[data-role="primary"]').textContent, "Continue");
  assert.equal(container.querySelector('[data-role="primary"]').disabled, false);
  assert.match(container.textContent, /Main/);
  assert.match(container.textContent, /Not paused|No locals/);

  // Continue should hit breakpoint on line 3.
  const continued = controller.continue();
  assert.ok(continued instanceof Promise);
  await waitForState(session, (sessionState) => sessionState.status === "paused" && sessionState.reason === "breakpoint", "controller breakpoint");
  await waitFor(() => container.textContent.includes("Paused (breakpoint)"), "breakpoint panel status");
  const location = findNode(container, (node) => node.className.includes("nife-debugger-location"));
  assert.ok(location);
  assert.equal(location.title, location.textContent);
  assert.match(location.title, /^Main \(src\/main\.nife:3:\d+\)$/);
  await waitFor(() => container.textContent.includes("x + 1"), "watch row");
  await waitFor(() => container.textContent.includes("3"), "watch value x + 1");
  assert.match(container.textContent, /nope|undeclared|not/i);

  // Locals table: x is defined, y is not yet declared.
  assert.match(container.textContent, /Name/);
  assert.match(container.textContent, /Value/);
  assert.match(container.textContent, /Type/);
  const localNames = findAll(container, (node) => node.className.includes("nife-debugger-local-name")).map((node) => node.textContent);
  assert.deepEqual(localNames, ["x"]);

  // Selecting a stack frame call invokes selectFrame (single frame here) and clicking a breakpoint opens the file.
  const lineButton = findNode(container, (node) => node.className.includes("nife-debugger-breakpoint-open"));
  lineButton.dispatchEvent("click");
  assert.deepEqual(state.openedAt.at(-1), { path, line: 3, col: 1 });

  // Console expression evaluation through the form.
  const consoleInput = findNode(container, (node) => attr(node, "data-role") === "console-input");
  assert.ok(consoleInput);
  consoleInput.value = "x * 10";
  consoleInput.dispatchEvent("input");
  consoleInput.parentNode.dispatchEvent("submit");
  await waitFor(() => container.textContent.includes("> x * 10") && container.textContent.includes("20"), "console eval result");
  const output = findNode(container, (node) => attr(node, "data-role") === "console-output");
  assert.match(output.textContent, /Paused \(breakpoint\)/);
  assert.match(output.textContent, /Running/);

  // Add a watch through the panel.
  const watchInput = findNode(container, (node) => attr(node, "data-role") === "watch-input");
  watchInput.value = "x * 2";
  watchInput.dispatchEvent("input");
  watchInput.parentNode.dispatchEvent("submit");
  await waitFor(() => container.textContent.includes("x * 2") && container.textContent.includes("4"), "added watch");
  assert.ok(workspaceStorage.get("watches").includes("x * 2"));

  // Remove the added watch.
  const watchRows = findAll(container, (node) => node.className.includes("nife-debugger-watch-row"));
  const addedRow = watchRows.find((row) => attr(row, "data-watch") === "x * 2");
  const removeWatch = findNode(addedRow, (node) => attr(node, "data-role") === "remove-watch");
  removeWatch.dispatchEvent("click");
  assert.equal(workspaceStorage.get("watches").includes("x * 2"), false);

  // Step over updates locals in the panel and moves to the return statement.
  await controller.stepOver();
  await waitForState(session, (sessionState) => sessionState.status === "paused" && sessionState.frames[0].line === lineOf(source, "return y"), "step to return");
  await waitFor(() => {
    const names = findAll(container, (node) => node.className.includes("nife-debugger-local-name")).map((node) => node.textContent);
    return names.sort().join(",") === "x,y";
  }, "locals updated after step");

  // Disable breakpoint via checkbox.
  const checkbox = findNode(container, (node) => node.className.includes("nife-debugger-checkbox"));
  assert.equal(checkbox.checked, true);
  checkbox.checked = false;
  checkbox.dispatchEvent("change");
  assert.equal(controller.getBreakpoints().size, 0);

  const finished = await controller.continue();
  assert.ok(finished);
  await waitForState(session, (sessionState) => sessionState.status === "exited", "run exit");
  await controller.stop();
  await waitFor(() => container.textContent.includes("Exited with code 5"), "final panel status");

  cleanup();
  assert.equal(container.textContent, "");
  controller.dispose();
  assert.equal(state.editorUnsubscribers.length, 4);
});

test("panel switches snapshots with nested frames and preserves input selection on refresh", async () => {
  const path = "src/main.nife";
  const source = "using Helper;\npublic i32 Main() {\n    return Helper.Twice(2);\n}\n";
  const helper = "namespace Helper;\npublic i32 Twice(i32 n) {\n    return n * 2;\n}\n";
  const { api, state } = createMockApi({
    editorTexts: { [path]: source, "src/helper.nife": helper },
    storage: { breakpoints: { "src/helper.nife": [3] } },
  });
  const index = { ready: true, getNamespaceFiles: () => [{ path: "src/helper.nife", text: helper }] };
  const controller = createController(api, {
    loadProgram: () => __internals.NifeWorkspace.loadDebugProgram(api, {
      activePath: path, compilerPath: "/opt/nifec", libraryDirs: [], index,
    }),
  });
  const doc = new FakeDocument();
  const container = doc.createElement("div");
  state.panels.get("debugger").mount(container);
  const current = () => findNode(container, (node) => attr(node, "aria-current") === "location");
  const primary = () => container.querySelector('[data-role="primary"]');
  primary().dispatchEvent("click");
  await waitFor(() => current(), "helper pause");
  assert.equal(current().textContent, "3    return n * 2;");
  assert.match(container.textContent, /public i32 Twice/);
  assert.doesNotMatch(container.textContent, /return Helper/);
  state.editorTexts[path] = "edited after launch";
  const caller = container.querySelectorAll('[data-role="frame"]')[1];
  caller.focus();
  caller.dispatchEvent("click");
  assert.equal(doc.activeElement, container.querySelectorAll('[data-role="frame"]')[1]);
  assert.equal(current().textContent, "3    return Helper.Twice(2);");
  assert.doesNotMatch(container.textContent, /edited after launch/);
  assert.deepEqual(state.openedAt.at(-1), { path, line: 3, col: 12 });
  for (const role of ["watch-input", "console-input"]) {
    const input = container.querySelector(`[data-role="${role}"]`);
    input.focus();
    input.value = "1 + 2";
    input.dispatchEvent("input");
    input.setSelectionRange(1, 3, "backward");
    controller.selectFrame(0);
    const next = container.querySelector(`[data-role="${role}"]`);
    assert.equal(doc.activeElement, next);
    assert.equal(next.value, "1 + 2");
    assert.deepEqual([next.selectionStart, next.selectionEnd, next.selectionDirection], [1, 3, "backward"]);
  }
  primary().dispatchEvent("click");
  await waitFor(() => controller.getState().status === "exited", "continue to exit");
  assert.equal(current(), null);
  assert.equal(primary().textContent, "Start Debugging");
  controller.dispose();
});

test("panel start and restart use the live stop-on-entry setting", async () => {
  const path = "src/main.nife";
  const source = `using std;\npublic i32 Main() {\n    return 0;\n}\n`;
  const { api, state } = createMockApi({
    activeContext: { path, cursor: { line: 2, column: 1 } },
    editorTexts: { [path]: source },
  });
  let stopOnEntry = false;
  const program = makeProgram(source, { path });
  const controller = createController(api, {
    stopOnEntry: () => stopOnEntry,
    loadProgram: async () => ({ program, args: [], activePath: path }),
  });
  const doc = new FakeDocument();
  const container = doc.createElement("div");
  state.panels.get("debugger").mount(container);
  const primary = () => container.querySelector('[data-role="primary"]');
  const restart = () => findNode(container, (node) => node.getAttribute("data-action") === "restart");

  primary().dispatchEvent("click");
  const first = await waitFor(() => {
    const current = controller.getSession();
    return current && current.getState().status === "exited" ? current : null;
  }, "first run without entry pause");

  stopOnEntry = true;
  primary().dispatchEvent("click");
  const paused = await waitFor(() => {
    const current = controller.getSession();
    return current && current !== first && current.getState().status === "paused" && current.getState().reason === "entry"
      ? current : null;
  }, "toolbar start honors stopOnEntry");

  restart().dispatchEvent("click");
  const restarted = await waitFor(() => {
    const current = controller.getSession();
    return current && current !== paused && current.getState().status === "paused" && current.getState().reason === "entry"
      ? current : null;
  }, "toolbar restart honors stopOnEntry");
  assert.notEqual(restarted, paused);
  controller.dispose();
});

test("panel preserves section scroll positions when selecting a scrolled stack frame", async () => {
  const path = "src/main.nife";
  let source = "using std;\n";
  for (let index = 1; index <= 12; index += 1) {
    const next = index === 12 ? "Leaf" : `Call${index + 1}`;
    source += `\nprivate i32 Call${index}(i32 v) {\n    return ${next}(v + 1);\n}\n`;
  }
  source += "\nprivate i32 Leaf(i32 v) {\n    return v;\n}\n\npublic i32 Main() {\n    return Call1(0);\n}\n";
  const leafLine = lineOf(source, "return v;");
  const { api, state } = createMockApi({
    activeContext: { path, cursor: { line: leafLine, column: 1 } },
    editorTexts: { [path]: source },
    storage: { breakpoints: { [path]: [leafLine] } },
  });
  const controller = createController(api, {
    loadProgram: async () => ({ program: makeProgram(source, { path }), args: [], activePath: path }),
  });
  const doc = new FakeDocument();
  const container = doc.createElement("div");
  state.panels.get("debugger").mount(container);
  const session = await controller.start({ pauseAtEntry: false });
  await waitForState(
    session,
    (current) => current.status === "paused" && current.reason === "breakpoint" && current.frames.length >= 12,
    "deep stack pause",
  );
  const body = (key) => findNode(
    container,
    (node) => node.getAttribute("data-scroll-key") === key && String(node.className).includes("nife-debugger-section-body"),
  );
  body("stack").scrollTop = 220;
  body("stack").scrollLeft = 18;
  body("source").scrollTop = 36;
  const rows = findAll(container, (node) => node.getAttribute("data-role") === "frame");
  assert.ok(rows.length >= 12);
  rows[6].focus();
  rows[6].dispatchEvent("click");
  assert.equal(controller.getState().selectedFrame, 6);
  assert.equal(body("stack").scrollTop, 220);
  assert.equal(body("stack").scrollLeft, 18);
  assert.equal(body("source").scrollTop, 36);
  assert.equal(doc.activeElement.getAttribute("data-role"), "frame");
  assert.ok(doc.activeElement.textContent.includes(controller.getState().frames[6].name));
  controller.dispose();
});

test("panel never borrows active source for a nonmatching frame", async () => {
  const { api, state } = createMockApi();
  const program = makeProgram("public void Main() {}", { displayPath: "lib/main.nife" });
  program.sourceText = "unrelated source";
  program.activePath = "lib/main.nife";
  const controller = createController(api, { loadProgram: async () => ({ program }) });
  const container = new FakeDocument().createElement("div");
  state.panels.get("debugger").mount(container);
  const session = await controller.start({ pauseAtEntry: true });
  await waitForState(session, (current) => current.status === "paused");
  assert.match(container.textContent, /No source snapshot/);
  assert.doesNotMatch(container.textContent, /unrelated source/);
  controller.dispose();
});

test("controller watches evaluate selected frame and workspace changes reload state", async () => {
  const source = `public i32 Main() {
    mut i32 x = 1;
    return x;
}
`;
  const path = "src/main.nife";
  const { api, state, workspaceStorage } = createMockApi({
    activeContext: { path, cursor: { line: 2, column: 1 } },
    editorTexts: { [path]: source },
    storage: { watches: ["x + 1"], breakpoints: { [path]: [3] } },
  });
  const controller = createController(api, {
    loadProgram: async () => ({ program: makeProgram(source, { path }), args: [], activePath: path }),
  });
  assert.deepEqual(controller.getWatches(), ["x + 1"]);
  assert.equal(controller.getBreakpoints().get(path).has(3), true);

  const session = await controller.start({ pauseAtEntry: true });
  await waitForState(session, (sessionState) => sessionState.status === "paused" && sessionState.reason === "entry", "entry pause");
  await controller.stepOver();
  await waitForState(session, (sessionState) => sessionState.status === "paused" && sessionState.frames[0].line === 2, "at x declaration");
  await controller.stepOver();
  await waitForState(session, (sessionState) => sessionState.status === "paused" && sessionState.frames[0].line === 3, "at return x");
  assert.equal(controller.getState().status, "paused");

  // Watch values are computed asynchronously; the console surfaces state transitions.
  const evalResult = await controller.evaluate("x + 2");
  assert.equal(evalResult.ok, true);
  assert.equal(evalResult.text, "3");
  assert.equal(controller.getLocals().some((local) => local.name === "x"), true);
  assert.equal(controller.getSession(), session);
  assert.equal(state.workspaceListeners.length, 1);

  // Simulate workspace change: session stops, storage reloads, decorations clear.
  workspaceStorage.set("breakpoints", { "src/other.nife": [9] });
  workspaceStorage.set("watches", ["y"]);
  for (const listener of [...state.workspaceListeners]) listener({ path: "/other" });
  await waitFor(() => controller.getState().status === "idle" || controller.getState().status === "stopped", "workspace reset");
  assert.equal(controller.getSession(), null);
  assert.deepEqual(controller.getWatches(), ["y"]);
  assert.equal(controller.getBreakpoints().get("src/other.nife").has(9), true);
  assert.equal(controller.getBreakpoints().has(path), false);
  assert.match(controller.getConsoleText(), /Workspace changed/);

  controller.dispose();
  assert.equal(state.workspaceListeners.length, 0);
});

test("controller start failure notifies and renders error; step commands and F5/restart semantics", async () => {
  const source = `public i32 Main() {
    mut i32 x = 1;
    return x;
}
`;
  const path = "src/main.nife";
  const { api, state } = createMockApi({
    activeContext: { path, cursor: { line: 2, column: 1 } },
    editorTexts: { [path]: source },
  });
  let failure = true;
  let loads = 0;
  const controller = createController(api, {
    loadProgram: async () => {
      loads += 1;
      if (failure) {
        const error = new Error("main.nife:1:1: no Main function");
        error.path = path;
        error.line = 1;
        throw error;
      }
      return { program: makeProgram(source, { path }), args: [], activePath: path };
    },
  });
  const panel = state.panels.get("debugger");
  const documentRef = new FakeDocument();
  const container = documentRef.createElement("div");
  panel.mount(container);

  const failed = await controller.start();
  assert.equal(failed, null);
  assert.equal(state.notifications.length, 1);
  assert.match(state.notifications[0], /^Nife debugger: main\.nife:1:1: no Main function/);
  assert.equal(controller.getState().status, "error");
  assert.match(controller.getState().error.message, /no Main function/);
  assert.match(container.textContent, /Error: main\.nife:1:1: no Main function/);
  assert.ok(state.openedPanels.includes("debugger"));

  // Step over from idle is a no-op; step into from idle starts and pauses at entry.
  assert.equal((await controller.stepOver()).status, "error");
  failure = false;
  const steppedInto = await controller.stepInto();
  assert.ok(steppedInto);
  const session = controller.getSession();
  assert.ok(session);
  const entry = await waitForState(session, (sessionState) => sessionState.status === "paused" && sessionState.reason === "entry", "stepInto idle entry");
  assert.equal(entry.reason, "entry");

  // F5/start while paused resumes; start while running is a no-op; stepInto when paused steps.
  await controller.start();
  await waitForState(session, (sessionState) => sessionState.status === "exited", "completed after start continue");
  const firstFinal = controller.getState();
  assert.equal(firstFinal.status, "exited");
  const firstSession = controller.getSession();
  assert.equal(firstSession, session);

  // start() after exit creates a fresh session.
  failure = false;
  const secondSession = await controller.start({ pauseAtEntry: false });
  assert.ok(secondSession);
  assert.notEqual(secondSession, firstSession);
  await waitForState(secondSession, (sessionState) => sessionState.status === "exited", "second run");
  assert.equal(loads, 3);

  // F5 semantics for existing paused session: start calls continue and does not reload.
  const thirdSession = await controller.start({ pauseAtEntry: true });
  await waitForState(thirdSession, (sessionState) => sessionState.status === "paused" && sessionState.reason === "entry", "third entry");
  const loadsBefore = loads;
  const returned = await controller.start();
  assert.equal(returned, thirdSession);
  assert.equal(loads, loadsBefore);
  await waitForState(thirdSession, (sessionState) => sessionState.status === "exited", "third exit");

  // restart creates a new session with pauseAtEntry false.
  const restarted = await controller.restart();
  assert.ok(restarted);
  assert.notEqual(restarted, thirdSession);
  await waitForState(restarted, (sessionState) => sessionState.status === "exited", "restarted exit");
  assert.equal(loads, loadsBefore + 1);

  // Stop on a paused session keeps the panel in stopped state.
  const fourth = await controller.start({ pauseAtEntry: true });
  await waitForState(fourth, (sessionState) => sessionState.status === "paused" && sessionState.reason === "entry", "fourth entry");
  const stopped = await controller.stop();
  assert.equal(stopped.status, "stopped");
  assert.equal(controller.getState().reason, "stopped");
  assert.equal(controller.getSession(), fourth);

  controller.dispose();
});

test("splitArgs preserves Windows backslashes and handles quoted escapes", () => {
  assert.deepEqual(
    splitArgs('C:\\work\\file.nife "C:\\Program Files\\x"', "windows"),
    ["C:\\work\\file.nife", "C:\\Program Files\\x"],
  );
  assert.deepEqual(
    splitArgs('a\\ b "c\\"d" \'e\\f\'', "linux"),
    ["a b", 'c"d', "e\\f"],
  );
  assert.deepEqual(
    splitArgs('"$HOME" a;b #tag', "linux"),
    ["$HOME", "a;b", "#tag"],
  );
});

test("controller start generation guard discards concurrent, stopped, and disposed loads", async () => {
  const sourceA = `using std;\npublic void Main() {\n    Console.WriteLine("A");\n}\n`;
  const sourceB = `using std;\npublic void Main() {\n    Console.WriteLine("B");\n}\n`;
  const programA = makeProgram(sourceA, { path: "a.nife" });
  const programB = makeProgram(sourceB, { path: "b.nife" });
  const { api } = createMockApi({});
  const resolvers = new Map();
  let loadCalls = 0;
  const controller = createController(api, {
    loadProgram: () => {
      loadCalls += 1;
      const call = loadCalls;
      return new Promise((resolve) => resolvers.set(call, resolve));
    },
  });

  const first = controller.start();
  const second = controller.start();
  assert.equal(loadCalls, 2, "both starts requested a load");
  resolvers.get(2)({ program: programB, args: [], activePath: "b.nife" });
  const sessionB = await second;
  assert.ok(sessionB);
  resolvers.get(1)({ program: programA, args: [], activePath: "a.nife" });
  assert.equal(await first, null, "older start is discarded");
  assert.equal(controller.getSession(), sessionB);
  await waitForState(sessionB, (state) => state.status === "exited", "second start completion");
  assert.match(sessionB.getState().output ?? "", /B/);
  controller.dispose();

  let resolveDisposed;
  let disposedController;
  disposedController = createController(createMockApi({}).api, {
    loadProgram: () => new Promise((resolve) => {
      resolveDisposed = resolve;
    }),
  });
  const pendingDisposed = disposedController.start();
  disposedController.dispose();
  resolveDisposed({ program: programA, args: [], activePath: "a.nife" });
  assert.equal(await pendingDisposed, null);
  assert.equal(disposedController.getSession(), null);

  let resolveStopped;
  const stoppedController = createController(createMockApi({}).api, {
    loadProgram: () => new Promise((resolve) => {
      resolveStopped = resolve;
    }),
  });
  const pendingStopped = stoppedController.start();
  await stoppedController.stop();
  resolveStopped({ program: programA, args: [], activePath: "a.nife" });
  assert.equal(await pendingStopped, null);
  assert.equal(stoppedController.getSession(), null);
  stoppedController.dispose();
});

test("debugger output updates the mounted console without replacing panel structure", async () => {
  const source = `using std;\npublic void Main() {\n    Console.WriteLine("first");\n    Console.WriteLine("second");\n}\n`;
  const path = "src/main.nife";
  const { api, state } = createMockApi({
    activeContext: { path, cursor: { line: 1, column: 1 } },
    editorTexts: { [path]: source },
  });
  const controller = createController(api, {
    loadProgram: async () => ({ program: makeProgram(source, { path }), args: [], activePath: path }),
  });
  const panel = state.panels.get("debugger");
  const documentRef = new FakeDocument();
  const container = documentRef.createElement("div");
  panel.mount(container);
  const session = await controller.start();
  await waitForState(session, (sessionState) => sessionState.status === "exited", "output run exit");
  const pre = findNode(container, (node) => attr(node, "data-role") === "console-output");
  assert.ok(pre);
  assert.match(pre.textContent, /first/);
  assert.match(pre.textContent, /second/);
  controller.dispose();
});
