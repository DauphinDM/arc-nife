const NifeRuntime = (() => {
  "use strict";

  // ---------------------------------------------------------------------------
  // Errors / control flow signals
  // ---------------------------------------------------------------------------

  class NifeRuntimeError extends Error {
    constructor(message, fields = {}) {
      super(String(message));
      this.name = "NifeRuntimeError";
      this.code = fields.code;
      this.line = Number.isFinite(fields.line) ? fields.line : 1;
      this.col = Number.isFinite(fields.col) ? fields.col : 1;
      this.offset = Number.isFinite(fields.offset) ? fields.offset : 0;
      this.path = fields.path == null ? null : fields.path;
      if (fields.frames !== undefined) this.frames = fields.frames;
      if (fields.exitCode !== undefined) this.exitCode = fields.exitCode;
      if (fields.diagnostics !== undefined) this.diagnostics = fields.diagnostics;
    }
  }

  class StopSignal extends Error {
    constructor(message = "Execution stopped") {
      super(String(message));
      this.name = "StopSignal";
    }
  }

  class ReturnSignal {
    constructor(value) {
      this.value = value;
    }
  }
  class BreakSignal {}
  class ContinueSignal {}

  // ---------------------------------------------------------------------------
  // Small shared utilities
  // ---------------------------------------------------------------------------

  const textEncoder = typeof TextEncoder !== "undefined" ? new TextEncoder() : null;
  const textDecoder = typeof TextDecoder !== "undefined" ? new TextDecoder("utf-8", { fatal: false }) : null;

  function encodeUtf8(text) {
    const value = String(text == null ? "" : text);
    if (textEncoder) return textEncoder.encode(value);
    const bytes = [];
    for (const ch of value) {
      const cp = ch.codePointAt(0);
      if (cp < 0x80) {
        bytes.push(cp);
      } else if (cp < 0x800) {
        bytes.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f));
      } else if (cp < 0x10000) {
        bytes.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
      } else {
        bytes.push(
          0xf0 | (cp >> 18),
          0x80 | ((cp >> 12) & 0x3f),
          0x80 | ((cp >> 6) & 0x3f),
          0x80 | (cp & 0x3f),
        );
      }
    }
    return Uint8Array.from(bytes);
  }

  function decodeUtf8(bytes) {
    const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || 0);
    if (textDecoder) return textDecoder.decode(view);
    let result = "";
    let i = 0;
    while (i < view.length) {
      const b0 = view[i++];
      if (b0 < 0x80) {
        result += String.fromCharCode(b0);
      } else if (b0 >= 0xc2 && b0 < 0xe0 && i < view.length) {
        const b1 = view[i++];
        result += String.fromCharCode(((b0 & 0x1f) << 6) | (b1 & 0x3f));
      } else if (b0 >= 0xe0 && b0 < 0xf0 && i + 1 < view.length) {
        const b1 = view[i++];
        const b2 = view[i++];
        result += String.fromCharCode(((b0 & 0x0f) << 12) | ((b1 & 0x3f) << 6) | (b2 & 0x3f));
      } else if (b0 >= 0xf0 && i + 2 < view.length) {
        const b1 = view[i++];
        const b2 = view[i++];
        const b3 = view[i++];
        let cp = ((b0 & 0x07) << 18) | ((b1 & 0x3f) << 12) | ((b2 & 0x3f) << 6) | (b3 & 0x3f);
        cp -= 0x10000;
        result += String.fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 0x3ff));
      } else {
        result += "\ufffd";
      }
    }
    return result;
  }

  function isThenable(value) {
    return !!value && (typeof value === "object" || typeof value === "function") && typeof value.then === "function";
  }

  function normalizeType(type) {
    return NifeCore.normalizeType(type);
  }

  function normalizeExpected(expected) {
    if (!expected || expected === "error" || expected === "any") return undefined;
    const t = NifeCore.normalizeType(expected);
    return t === "error" ? undefined : t;
  }

  function normTyped(type, value) {
    const t = NifeCore.normalizeType(type);
    switch (t) {
      case "i32":
      case "i64":
      case "u32":
      case "u64":
        return { type: t, value: NifeCore.wrapInt(t, value) };
      case "f32":
        return { type: "f32", value: Math.fround(Number(value)) };
      case "f64":
        return { type: "f64", value: Number(value) };
      case "bool":
        return { type: "bool", value: !!value };
      case "str":
        return { type: "str", value: String(value) };
      case "buffer":
        return { type: "buffer", value };
      case "void":
        return { type: "void", value: undefined };
      default:
        return { type: t, value };
    }
  }

  function typedInt(type, value) {
    const t = NifeCore.normalizeType(type);
    return { type: t, value: NifeCore.wrapInt(t, value) };
  }

  function typedBool(value) {
    return { type: "bool", value: !!value };
  }

  function voidValue() {
    return { type: "void", value: undefined };
  }

  function toBigIntValue(value) {
    if (typeof value === "bigint") return value;
    if (typeof value === "number") return BigInt(Math.trunc(value));
    return BigInt(value);
  }

  function readI32LE(bytes, index) {
    return (
      bytes[index] |
      (bytes[index + 1] << 8) |
      (bytes[index + 2] << 16) |
      (bytes[index + 3] << 24)
    );
  }

  function writeU32LE(bytes, index, value) {
    const v = Number(BigInt.asUintN(32, toBigIntValue(value)));
    bytes[index] = v & 0xff;
    bytes[index + 1] = (v >>> 8) & 0xff;
    bytes[index + 2] = (v >>> 16) & 0xff;
    bytes[index + 3] = (v >>> 24) & 0xff;
  }

  function bytesEqualFoldAscii(a, b) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) {
      let x = a[i];
      let y = b[i];
      if (x >= 65 && x <= 90) x += 32;
      if (y >= 65 && y <= 90) y += 32;
      if (x !== y) return false;
    }
    return true;
  }

  function bytesStartsWith(haystack, needle) {
    if (needle.length > haystack.length) return false;
    for (let i = 0; i < needle.length; i += 1) {
      if (haystack[i] !== needle[i]) return false;
    }
    return true;
  }

  function bytesEndsWith(haystack, needle) {
    if (needle.length > haystack.length) return false;
    const offset = haystack.length - needle.length;
    for (let i = 0; i < needle.length; i += 1) {
      if (haystack[offset + i] !== needle[i]) return false;
    }
    return true;
  }

  function bytesIndexOf(haystack, needle, from) {
    if (needle.length === 0) return from;
    if (needle.length > haystack.length - from) return -1;
    const first = needle[0];
    const limit = haystack.length - needle.length;
    outer: for (let i = from; i <= limit; i += 1) {
      if (haystack[i] !== first) continue;
      for (let j = 1; j < needle.length; j += 1) {
        if (haystack[i + j] !== needle[j]) continue outer;
      }
      return i;
    }
    return -1;
  }

  function isAsciiHexDigit(byte) {
    return (
      (byte >= 48 && byte <= 57) ||
      (byte >= 65 && byte <= 70) ||
      (byte >= 97 && byte <= 102)
    );
  }

  function isBase64AlphabetByte(byte) {
    return (
      (byte >= 65 && byte <= 90) ||
      (byte >= 97 && byte <= 122) ||
      (byte >= 48 && byte <= 57) ||
      byte === 43 ||
      byte === 47
    );
  }

  function isJsonSpace(byte) {
    return byte === 0x20 || byte === 0x09 || byte === 0x0a || byte === 0x0d;
  }

  function safeRelativePath(raw) {
    if (typeof raw !== "string" || raw.length === 0 || raw.includes("\0")) return null;
    const normalized = raw.replace(/\\/g, "/");
    if (normalized.startsWith("/") || /^[A-Za-z]:/.test(normalized) || normalized.startsWith("//")) {
      return null;
    }
    const parts = [];
    for (const part of normalized.split("/")) {
      if (!part || part === ".") continue;
      if (part === "..") {
        if (!parts.length) return null;
        parts.pop();
        continue;
      }
      parts.push(part);
    }
    if (!parts.length) return null;
    return parts.join("/");
  }

  function asByteArray(data) {
    if (data == null) return null;
    if (data instanceof Uint8Array) return data;
    if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    if (data instanceof ArrayBuffer) return new Uint8Array(data);
    if (typeof data === "string") return encodeUtf8(data);
    if (Array.isArray(data)) return Uint8Array.from(data);
    return null;
  }

  function parseStrictI64(text) {
    const s = String(text == null ? "" : text);
    if (s.length === 0) return null;
    let index = 0;
    let negative = false;
    const first = s.charCodeAt(0);
    if (first === 45) {
      negative = true;
      index = 1;
    } else if (first === 43) {
      index = 1;
    }
    if (index >= s.length) return null;
    for (let i = index; i < s.length; i += 1) {
      const c = s.charCodeAt(i);
      if (c < 48 || c > 57) return null;
    }
    let value;
    try {
      value = BigInt(s.slice(index));
    } catch {
      return null;
    }
    if (negative) value = -value;
    if (value < -9223372036854775808n || value > 9223372036854775807n) return null;
    return value;
  }

  // ---------------------------------------------------------------------------
  // Environment and cells
  // ---------------------------------------------------------------------------

  class Env {
    constructor(parent = null) {
      this.parent = parent;
      this.cells = new Map();
      this.order = [];
    }

    define(cell) {
      if (!this.cells.has(cell.name)) this.order.push(cell);
      this.cells.set(cell.name, cell);
    }

    findLocal(name) {
      return this.cells.get(name) || null;
    }

    find(name) {
      for (let scope = this; scope; scope = scope.parent) {
        if (scope.cells.has(name)) return scope.cells.get(name);
      }
      return null;
    }
  }

  function makeCell(name, type, value, mutable, alias = null) {
    return { name, type, value, mutable: !!mutable, alias };
  }

  function resolveCell(cell) {
    let current = cell;
    let guard = 0;
    while (current && current.alias && guard < 100) {
      current = current.alias;
      guard += 1;
    }
    return current || cell;
  }

  function readCell(cell) {
    const resolved = resolveCell(cell);
    return resolved ? resolved.value : undefined;
  }

  function writeCell(cell, value) {
    const resolved = resolveCell(cell);
    if (resolved) resolved.value = value;
  }

  function snapshotFrame(frame) {
    if (!frame) return null;
    return {
      fn: frame.fn,
      name: frame.fn && frame.fn.name ? frame.fn.name : "",
      namespaceName: frame.fn && frame.fn.namespaceName ? frame.fn.namespaceName : "",
      env: frame.env,
      rootEnv: frame.rootEnv,
      depth: frame.depth,
      line: frame.line,
      col: frame.col,
      offset: frame.offset,
      path: frame.path,
    };
  }

  function functionPath(fn, program) {
    if (!fn) return (program && program.path) || null;
    return fn.openPath || fn.filePath || (program && program.path) || null;
  }

  function functionDisplayName(fn, fallbackKey) {
    if (fallbackKey) return fallbackKey;
    if (!fn) return "<function>";
    return fn.namespaceName ? `${fn.namespaceName}.${fn.name}` : fn.name;
  }

  // ---------------------------------------------------------------------------
  // Builtins metadata (driven by NifeDocs)
  // ---------------------------------------------------------------------------

  const BUILTIN_DEFS = (() => {
    const defs = {};
    const docs = (NifeDocs && NifeDocs.BUILTINS) || {};
    for (const [name, def] of Object.entries(docs)) defs[name] = def;
    if (!defs["Console.Write"]) {
      defs["Console.Write"] = {
        params: [{ type: "any", name: "value", mode: "value" }],
        returns: "bool",
        doc: "Write a string, integer, or boolean to stdout.",
      };
    }
    if (!defs["Console.WriteLine"]) {
      defs["Console.WriteLine"] = {
        params: [{ type: "any", name: "value", mode: "value" }],
        returns: "bool",
        doc: "Write a string, integer, or boolean to stdout followed by a newline.",
      };
    }
    return defs;
  })();

  const SIDE_EFFECT_BUILTINS = new Set([
    "Console.Write",
    "Console.WriteLine",
    "Console.WriteBytes",
    "Console.Error",
    "File.Write",
  ]);
  const bufferPointerIds = new WeakMap();
  let nextBufferPointerId = 1n;

  function builtinReturnType(name) {
    const def = BUILTIN_DEFS[name];
    if (!def) return "error";
    return NifeCore.normalizeType(def.returns);
  }

  // ---------------------------------------------------------------------------
  // Display helpers
  // ---------------------------------------------------------------------------

  function formatValue(typedValue) {
    if (typedValue == null) return "void";
    let type = typedValue.type;
    let value = typedValue.value;
    if (!type || typeof type !== "string") {
      if (typeof value === "bigint") type = "i64";
      else if (typeof value === "boolean") type = "bool";
      else if (typeof value === "string") type = "str";
      else if (typeof value === "number") type = "f64";
      else if (value instanceof Uint8Array) type = "buffer";
      else return String(value);
    }
    const normalized = NifeCore.normalizeType(type);
    if (NifeCore.isInteger(normalized)) {
      if (typeof value === "bigint") return value.toString();
      if (typeof value === "number") return Number.isFinite(value) ? String(Math.trunc(value)) : String(value);
      return String(value);
    }
    if (NifeCore.isFloat(normalized)) {
      const num = Number(value);
      if (Number.isNaN(num)) return "NaN";
      if (num === Infinity) return "Infinity";
      if (num === -Infinity) return "-Infinity";
      if (Object.is(num, -0)) return "-0";
      return String(num);
    }
    switch (normalized) {
      case "bool":
        return value ? "true" : "false";
      case "str": {
        const raw = String(value == null ? "" : value);
        const max = 80;
        const shown = raw.length > max ? raw.slice(0, max) + "…" : raw;
        return JSON.stringify(shown);
      }
      case "buffer": {
        const bytes = asByteArray(value);
        if (!bytes) return "buffer";
        const length = bytes.length;
        if (length === 0) return "buffer[0]";
        const previewLength = Math.min(length, 16);
        const hex = [];
        for (let i = 0; i < previewLength; i += 1) hex.push(bytes[i].toString(16).padStart(2, "0"));
        return `buffer[${length}] ${hex.join(" ")}${length > previewLength ? " …" : ""}`;
      }
      case "void":
        return "void";
      default:
        return String(value);
    }
  }

  function formatCell(cell) {
    if (cell == null) return "";
    if (
      typeof cell === "object" &&
      cell.type === undefined &&
      cell.value &&
      typeof cell.value === "object" &&
      typeof cell.value.type === "string" &&
      "value" in cell.value
    ) {
      return formatValue(cell.value);
    }
    const resolved = typeof cell === "object" && cell.alias ? resolveCell(cell) : cell;
    return formatValue({ type: cell.type, value: resolved ? resolved.value : undefined });
  }

  function collectLocals(frame) {
    if (!frame) return [];
    const current = frame.env || frame.rootEnv || null;
    if (!current) return [];
    const scopes = [];
    for (let scope = current; scope; scope = scope.parent) scopes.push(scope);
    scopes.reverse();
    const result = [];
    for (const scope of scopes) {
      const order = Array.isArray(scope.order) ? scope.order : [];
      for (const cell of order) {
        if (!cell || typeof cell.name !== "string" || !cell.name) continue;
        if (!cell.type || cell.type === "error" || cell.type === "void") continue;
        result.push({
          name: cell.name,
          type: cell.type,
          value: readCell(cell),
          mutable: !!cell.mutable,
        });
      }
    }
    return result;
  }

  // ---------------------------------------------------------------------------
  // Generator drivers (run() is async; evaluateInFrame can finish synchronously)
  // ---------------------------------------------------------------------------

  async function continueGeneratorAsync(generator, firstStep) {
    let step = firstStep;
    while (!step.done) {
      let input;
      try {
        input = await step.value;
      } catch (err) {
        step = generator.throw(err);
        continue;
      }
      step = generator.next(input);
    }
    return step.value;
  }

  async function driveGeneratorAsync(generator) {
    const first = generator.next();
    if (first.done) return first.value;
    return continueGeneratorAsync(generator, first);
  }

  function driveGeneratorHybrid(generator) {
    const first = generator.next();
    if (first.done) return first.value;
    return continueGeneratorAsync(generator, first);
  }

  // ---------------------------------------------------------------------------
  // Interpreter
  // ---------------------------------------------------------------------------

  class Interpreter {
    constructor(program, options = {}) {
      this.program = program || { functions: [], functionsByKey: new Map(), main: null };
      const opts = options || {};
      this.options = opts;
      this.args = Array.isArray(opts.args) ? opts.args.map((value) => String(value)) : [];
      this.host = opts.host || {};
      this.hooks = opts.hooks || {};
      this.maxSteps = Number.isFinite(opts.maxSteps) ? opts.maxSteps : null;
      this.output = "";
      this.errorOutput = "";
      this.callStack = [];
      this.exitCode = 0;
      this.steps = 0;
      this._running = false;
    }

    lookupFunction(key) {
      const map = this.program && this.program.functionsByKey;
      if (map && typeof map.get === "function") {
        if (!map.has(key)) return null;
        const value = map.get(key);
        if (typeof value === "number") return (this.program.functions || [])[value] || null;
        return value || null;
      }
      for (const fn of (this.program && this.program.functions) || []) {
        const fnKey = fn.namespaceName ? `${fn.namespaceName}.${fn.name}` : fn.name;
        if (fnKey === key) return fn;
      }
      return null;
    }

    makeError(ctx, loc, message, fields = {}) {
      const frame = (ctx && ctx.frame) || this.callStack[this.callStack.length - 1] || null;
      const source = loc || (frame ? { line: frame.line, col: frame.col, offset: frame.offset } : {});
      let frames;
      if (ctx && Array.isArray(ctx.stack)) frames = ctx.stack.map(snapshotFrame);
      else if (this.callStack.length) frames = this.callStack.map(snapshotFrame);
      const error = new NifeRuntimeError(message, {
        code: fields.code,
        line: Number.isFinite(source.line) ? source.line : 1,
        col: Number.isFinite(source.col) ? source.col : 1,
        offset: Number.isFinite(source.offset) ? source.offset : 0,
        path: frame && frame.path ? frame.path : fields.path == null ? null : fields.path,
        frames,
        exitCode: fields.exitCode,
      });
      if (fields.diagnostics !== undefined) error.diagnostics = fields.diagnostics;
      return error;
    }

    fail(ctx, loc, message, fields = {}) {
      throw this.makeError(ctx, loc, message, fields);
    }

    typeMismatch(ctx, loc, expected, actual) {
      this.fail(ctx, loc, `type mismatch: expected '${expected}', found '${actual}'`, { code: "E0310" });
    }

    resolveCallTarget(name, caller, ctx, loc) {
      let match = null;
      const keys = new Set();
      let inaccessible = false;

      const consider = (key) => {
        if (!key) return;
        const fn = this.lookupFunction(key);
        if (fn) {
          if (!fn.isPublic && (fn.namespaceName || "") !== ((caller && caller.namespaceName) || "")) {
            inaccessible = true;
            return;
          }
          if (keys.size === 0) match = { kind: "user", key, fn };
          keys.add(key);
          return;
        }
        if (key.startsWith("std.")) {
          const builtinName = key.slice(4);
          if (BUILTIN_DEFS[builtinName]) {
            if (keys.size === 0) match = { kind: "builtin", key, name: builtinName };
            keys.add(key);
          }
        }
      };

      const callerFn = caller || (ctx && ctx.frame && ctx.frame.fn) || null;
      const namespaceName = (callerFn && callerFn.namespaceName) || "";
      if (name.includes(".")) consider(name);
      else consider(namespaceName ? `${namespaceName}.${name}` : name);

      if (keys.size === 0) {
        for (const ns of (callerFn && callerFn.usings) || []) {
          consider(`${ns}.${name}`);
        }
      }

      if (keys.size > 1) {
        this.fail(ctx, loc, `ambiguous call to '${name}'`, { code: "E0332" });
      }
      if (match) {
        if (keys.has(match.key)) return match;
      }
      if (inaccessible) {
        this.fail(ctx, loc, `function '${name}' is private`, { code: "E0333" });
      }
      this.fail(ctx, loc, `call to unknown function '${name}'`, { code: "E0330" });
      return null;
    }

    // ---- static-ish type inference for expected type propagation -----------

    inferPairType(aExpr, bExpr, expected, env, ctx) {
      const expectedType = normalizeExpected(expected);
      if (expectedType) return expectedType;
      if (NifeCore.isUntypedNumericExpr(aExpr)) {
        return this.inferExprType(bExpr, env, undefined, ctx);
      }
      return this.inferExprType(aExpr, env, undefined, ctx);
    }

    inferExprType(expr, env, expected, ctx) {
      if (!expr) return "error";
      const expectedType = normalizeExpected(expected);
      switch (expr.kind) {
        case "int":
          return NifeCore.isInteger(expectedType) ? expectedType : "i32";
        case "float":
          return NifeCore.isFloat(expectedType) ? expectedType : "f64";
        case "bool":
          return "bool";
        case "string":
          return "str";
        case "var": {
          const cell = env ? env.find(expr.name) : null;
          if (!cell) {
            this.fail(ctx, expr.loc, `use of undeclared identifier '${expr.name}'`, { code: "E0321" });
          }
          return cell.type;
        }
        case "unary": {
          if (expr.op === "!") {
            this.inferExprType(expr.a, env, "bool", ctx);
            return "bool";
          }
          if (expr.op === "-" && expr.a && expr.a.kind === "int") {
            return NifeCore.isInteger(expectedType) ? expectedType : "i32";
          }
          const innerExpected = NifeCore.isNumeric(expectedType) ? expectedType : undefined;
          const t = this.inferExprType(expr.a, env, innerExpected, ctx);
          if (expr.op === "~") {
            if (t !== "error" && !NifeCore.isInteger(t)) {
              this.fail(ctx, expr.loc, "operator '~' requires integer operands", { code: "E0311" });
            }
          } else if (expr.op === "-" || expr.op === "+") {
            if (t !== "error" && !NifeCore.isNumeric(t)) {
              this.fail(ctx, expr.loc, `operator '${expr.op}' requires numeric operands`, { code: "E0311" });
            }
          }
          return t;
        }
        case "binary": {
          const op = expr.op;
          if (op === "&&" || op === "||") {
            this.inferExprType(expr.a, env, "bool", ctx);
            this.inferExprType(expr.b, env, "bool", ctx);
            return "bool";
          }
          const equality = op === "==" || op === "!=";
          const comparison = op === "<" || op === "<=" || op === ">" || op === ">=";
          if (equality) {
            this.inferPairType(expr.a, expr.b, undefined, env, ctx);
            return "bool";
          }
          const exp = !comparison && NifeCore.isNumeric(expectedType) ? expectedType : undefined;
          const t = this.inferPairType(expr.a, expr.b, exp, env, ctx);
          if (comparison) {
            if (t !== "error" && !NifeCore.isNumeric(t)) {
              this.fail(ctx, expr.loc, `operator '${op}' requires numeric operands`, { code: "E0311" });
            }
            return "bool";
          }
          const integerOnly = op === "%" || op === "&" || op === "|" || op === "^" || op === "<<" || op === ">>";
          if (t !== "error") {
            if (integerOnly && !NifeCore.isInteger(t)) {
              this.fail(ctx, expr.loc, `operator '${op}' requires integer operands`, { code: "E0311" });
            }
            if (!integerOnly && !NifeCore.isNumeric(t)) {
              this.fail(ctx, expr.loc, `operator '${op}' requires numeric operands`, { code: "E0311" });
            }
          }
          return t;
        }
        case "ternary": {
          this.inferExprType(expr.cond, env, "bool", ctx);
          const t = this.inferPairType(expr.then, expr.else, expectedType, env, ctx);
          if (t === "buffer") {
            this.fail(ctx, expr.loc, "conditional expressions cannot produce a buffer", { code: "E0375" });
          }
          if (t === "void") {
            this.fail(ctx, expr.loc, "conditional expression branches must produce a value", { code: "E0314" });
          }
          return t;
        }
        case "cast": {
          const sourceType = this.inferExprType(expr.a, env, undefined, ctx);
          const targetType = NifeCore.normalizeType(expr.targetType);
          if (!NifeCore.isNumeric(sourceType) || !NifeCore.isNumeric(targetType)) {
            this.fail(ctx, expr.loc, "casts require numeric source and target types", { code: "E0315" });
          }
          return targetType;
        }
        case "index": {
          const baseType = this.inferExprType(expr.a, env, undefined, ctx);
          if (baseType !== "buffer" && baseType !== "str") {
            this.fail(ctx, expr.loc, "indexing requires a buffer or str", { code: "E0324" });
          }
          this.inferExprType(expr.b, env, "i32", ctx);
          return "i32";
        }
        case "call": {
          const caller = ctx && ctx.frame ? ctx.frame.fn : null;
          const target = this.resolveCallTarget(expr.name, caller, ctx, expr.loc);
          if (target.kind === "user") return NifeCore.normalizeType(target.fn.returnType);
          return builtinReturnType(target.name);
        }
        case "assign": {
          if (expr.a && expr.a.kind === "index") {
            const baseType = this.inferExprType(expr.a.a, env, undefined, ctx);
            if (baseType !== "buffer") {
              this.fail(ctx, expr.loc, "indexed assignment requires a mutable buffer", { code: "E0324" });
            }
            this.inferExprType(expr.a.b, env, "i32", ctx);
            this.inferExprType(expr.b, env, "i32", ctx);
            return "void";
          }
          if (expr.a && expr.a.kind === "var") {
            const cell = env ? env.find(expr.a.name) : null;
            if (!cell) {
              this.fail(ctx, expr.a.loc, `use of undeclared identifier '${expr.a.name}'`, { code: "E0321" });
            }
            return cell.type;
          }
          return "error";
        }
        default:
          return "error";
      }
    }

    // ---- operators ----------------------------------------------------------

    applyBinaryValues(op, left, right, type, ctx, loc) {
      const kind = NifeCore.normalizeType(type);
      if (left.type !== right.type) {
        this.typeMismatch(ctx, loc, left.type, right.type);
      }
      if (op === "==" || op === "!=") {
        let equal;
        if (kind === "str") {
          const a = encodeUtf8(left.value);
          const b = encodeUtf8(right.value);
          equal = a.length === b.length;
          if (equal) {
            for (let i = 0; i < a.length; i += 1) {
              if (a[i] !== b[i]) {
                equal = false;
                break;
              }
            }
          }
        } else if (kind === "bool") {
          equal = left.value === right.value;
        } else if (NifeCore.isNumeric(kind)) {
          equal = left.value === right.value;
        } else {
          this.fail(ctx, loc, "equality operators require numeric, bool or str operands of the same type", {
            code: "E0313",
          });
        }
        return typedBool(op === "==" ? equal : !equal);
      }
      if (op === "<" || op === "<=" || op === ">" || op === ">=") {
        if (!NifeCore.isNumeric(kind)) {
          this.fail(ctx, loc, `operator '${op}' requires numeric operands`, { code: "E0311" });
        }
        let result;
        if (op === "<") result = left.value < right.value;
        else if (op === "<=") result = left.value <= right.value;
        else if (op === ">") result = left.value > right.value;
        else result = left.value >= right.value;
        return typedBool(result);
      }

      if (NifeCore.isFloat(kind)) {
        if (op !== "+" && op !== "-" && op !== "*" && op !== "/") {
          this.fail(ctx, loc, `operator '${op}' requires integer operands`, { code: "E0311" });
        }
        const a = left.value;
        const b = right.value;
        let result;
        if (op === "+") result = a + b;
        else if (op === "-") result = a - b;
        else if (op === "*") result = a * b;
        else result = a / b;
        if (kind === "f32") result = Math.fround(result);
        return { type: kind, value: result };
      }

      if (!NifeCore.isInteger(kind)) {
        this.fail(ctx, loc, `operator '${op}' requires numeric operands`, { code: "E0311" });
      }
      const a = left.value;
      const b = right.value;
      const bits = NifeCore.typeBits(kind);
      const mask = BigInt(bits - 1);
      switch (op) {
        case "+":
          return typedInt(kind, a + b);
        case "-":
          return typedInt(kind, a - b);
        case "*":
          return typedInt(kind, a * b);
        case "/": {
          if (b === 0n) this.fail(ctx, loc, "integer division by zero", { code: "DIV_ZERO" });
          return typedInt(kind, a / b);
        }
        case "%": {
          if (b === 0n) this.fail(ctx, loc, "integer division by zero", { code: "DIV_ZERO" });
          return typedInt(kind, a % b);
        }
        case "&":
          return typedInt(kind, a & b);
        case "|":
          return typedInt(kind, a | b);
        case "^":
          return typedInt(kind, a ^ b);
        case "<<": {
          const count = Number(BigInt.asUintN(bits, b) & mask);
          const value = BigInt.asUintN(bits, a) << BigInt(count);
          return typedInt(kind, value);
        }
        case ">>": {
          const count = Number(BigInt.asUintN(bits, b) & mask);
          let value;
          if (NifeCore.isSigned(kind)) value = a >> BigInt(count);
          else value = BigInt.asUintN(bits, a) >> BigInt(count);
          return typedInt(kind, value);
        }
        default:
          this.fail(ctx, loc, `unsupported operator '${op}'`, { code: "E0311" });
      }
      return voidValue();
    }

    // ---- statement execution ------------------------------------------------

    tick(ctx, loc) {
      if (ctx && ctx.useCallStack) {
        this.steps += 1;
        if (this.maxSteps !== null && this.steps > this.maxSteps) {
          this.fail(ctx, loc, `execution exceeded maximum step limit (${this.maxSteps})`, {
            code: "MAX_STEPS",
            exitCode: 101,
          });
        }
      }
      if (ctx && ctx.evalBudget) {
        const budget = ctx.evalBudget;
        budget.steps += 1;
        if (
          budget.steps > budget.maxSteps ||
          ((budget.steps & 255) === 0 && budget.deadline > 0 && Date.now() > budget.deadline)
        ) {
          this.fail(ctx, loc, "expression evaluation exceeded its step/time limit", { code: "EVAL_TIMEOUT" });
        }
      }
    }

    *statementHook(stmt, env, ctx) {
      const frame = ctx.frame;
      if (frame) {
        frame.env = env;
        const loc = (stmt && stmt.loc) || {};
        if (Number.isFinite(loc.line)) frame.line = loc.line;
        if (Number.isFinite(loc.col)) frame.col = loc.col;
        if (Number.isFinite(loc.offset)) frame.offset = loc.offset;
      }
      this.tick(ctx, stmt && stmt.loc);
      if (ctx.hooks && typeof ctx.hooks.beforeStatement === "function") {
        const result = ctx.hooks.beforeStatement(frame);
        if (isThenable(result)) yield result;
      }
    }

    *execStmt(stmt, env, ctx) {
      if (!stmt) return;
      if (stmt.kind === "block") {
        yield* this.execBlock(stmt, env, ctx);
        return;
      }
      if (stmt.kind === "while") {
        yield* this.execWhile(stmt, env, ctx);
        return;
      }
      yield* this.statementHook(stmt, env, ctx);
      switch (stmt.kind) {
        case "var": {
          const declaredType = NifeCore.normalizeType(stmt.declaredType);
          if (declaredType === "error" || declaredType === "void") {
            this.fail(ctx, stmt.loc, `invalid variable type for '${stmt.name}'`, { code: "E0303" });
          }
          if (env.find(stmt.name)) {
            this.fail(ctx, stmt.loc, `redefinition of '${stmt.name}'`, { code: "E0304" });
          }
          const value = yield* this.evalExpr(stmt.expr, env, declaredType, ctx);
          if (value.type !== declaredType) {
            this.typeMismatch(ctx, stmt.expr && stmt.expr.loc ? stmt.expr.loc : stmt.loc, declaredType, value.type);
          }
          env.define(makeCell(stmt.name, declaredType, value.value, !!stmt.isMut));
          return;
        }
        case "expr": {
          yield* this.evalExpr(stmt.expr, env, undefined, ctx);
          return;
        }
        case "return": {
          const fn = ctx.frame && ctx.frame.fn;
          const returnType = fn ? NifeCore.normalizeType(fn.returnType) : "void";
          let value;
          if (returnType === "void") {
            if (stmt.expr) {
              yield* this.evalExpr(stmt.expr, env, undefined, ctx);
              this.fail(ctx, stmt.loc, "void function cannot return a value", { code: "E0341" });
            }
            value = voidValue();
          } else {
            if (!stmt.expr) {
              this.fail(ctx, stmt.loc, "function must return a value", { code: "E0342" });
            }
            value = yield* this.evalExpr(stmt.expr, env, returnType, ctx);
            if (value.type !== returnType) {
              this.typeMismatch(ctx, stmt.expr.loc || stmt.loc, returnType, value.type);
            }
          }
          throw new ReturnSignal(value);
        }
        case "if": {
          const condition = yield* this.evalExpr(stmt.cond, env, "bool", ctx);
          if (condition.type !== "bool") {
            this.typeMismatch(ctx, stmt.cond.loc || stmt.loc, "bool", condition.type);
          }
          const branch = condition.value ? stmt.thenBranch : stmt.elseBranch;
          if (!branch) return;
          const frame = ctx.frame;
          const branchEnv = new Env(env);
          if (frame) frame.env = branchEnv;
          yield* this.execStmt(branch, branchEnv, ctx);
          return;
        }
        case "break":
          throw new BreakSignal();
        case "continue":
          throw new ContinueSignal();
        default:
          this.fail(ctx, stmt.loc, `unsupported statement '${stmt.kind}'`, { code: "E0200" });
      }
    }

    *execBlock(stmt, env, ctx) {
      const frame = ctx.frame;
      const blockEnv = new Env(env);
      if (frame) frame.env = blockEnv;
      for (const inner of stmt.stmts || []) {
        yield* this.execStmt(inner, blockEnv, ctx);
      }
    }

    *execWhile(stmt, env, ctx) {
      const frame = ctx.frame;
      for (;;) {
        yield* this.statementHook(stmt, env, ctx);
        const condition = yield* this.evalExpr(stmt.cond, env, "bool", ctx);
        if (condition.type !== "bool") {
          this.typeMismatch(ctx, stmt.cond.loc || stmt.loc, "bool", condition.type);
        }
        if (!condition.value) break;
        const iterationEnv = new Env(env);
        if (frame) frame.env = iterationEnv;
        try {
          yield* this.execStmt(stmt.body, iterationEnv, ctx);
        } catch (err) {
          if (err instanceof BreakSignal) break;
          if (err instanceof ContinueSignal) continue;
          throw err;
        }
      }
    }

    // ---- expression evaluation ---------------------------------------------

    *evalExpr(expr, env, expected, ctx) {
      if (!expr) this.fail(ctx, null, "expected expression", { code: "E0201" });
      const expectedType = normalizeExpected(expected);
      switch (expr.kind) {
        case "int": {
          const target = NifeCore.isInteger(expectedType) ? expectedType : "i32";
          return typedInt(target, expr.value);
        }
        case "float": {
          const target = NifeCore.isFloat(expectedType) ? expectedType : "f64";
          const num = Number(expr.value);
          return { type: target, value: target === "f32" ? Math.fround(num) : num };
        }
        case "bool":
          return typedBool(expr.value);
        case "string":
          return { type: "str", value: String(expr.value == null ? "" : expr.value) };
        case "var": {
          const cell = env.find(expr.name);
          if (!cell) {
            this.fail(ctx, expr.loc, `use of undeclared identifier '${expr.name}'`, { code: "E0321" });
          }
          return { type: cell.type, value: readCell(cell) };
        }
        case "unary": {
          if (expr.op === "-" && expr.a && expr.a.kind === "int") {
            const target = NifeCore.isInteger(expectedType) ? expectedType : "i32";
            return typedInt(target, -toBigIntValue(expr.a.value));
          }
          if (expr.op === "!") {
            const value = yield* this.evalExpr(expr.a, env, "bool", ctx);
            if (value.type !== "bool") this.typeMismatch(ctx, expr.loc, "bool", value.type);
            return typedBool(!value.value);
          }
          const innerExpected = NifeCore.isNumeric(expectedType) ? expectedType : undefined;
          const value = yield* this.evalExpr(expr.a, env, innerExpected, ctx);
          if (expr.op === "~") {
            if (!NifeCore.isInteger(value.type)) {
              this.fail(ctx, expr.loc, "operator '~' requires integer operands", { code: "E0311" });
            }
            return typedInt(value.type, ~value.value);
          }
          if (expr.op === "-" || expr.op === "+") {
            if (!NifeCore.isNumeric(value.type)) {
              this.fail(ctx, expr.loc, `operator '${expr.op}' requires numeric operands`, { code: "E0311" });
            }
            if (NifeCore.isInteger(value.type)) {
              return typedInt(value.type, expr.op === "-" ? -value.value : value.value);
            }
            const out = expr.op === "-" ? -value.value : value.value;
            return { type: value.type, value: value.type === "f32" ? Math.fround(out) : out };
          }
          this.fail(ctx, expr.loc, `unsupported unary operator '${expr.op}'`, { code: "E0312" });
          break;
        }
        case "cast": {
          const value = yield* this.evalExpr(expr.a, env, undefined, ctx);
          const target = NifeCore.normalizeType(expr.targetType);
          if (!NifeCore.isNumeric(value.type) || !NifeCore.isNumeric(target)) {
            this.fail(ctx, expr.loc, "casts require numeric source and target types", { code: "E0315" });
          }
          const converted = NifeCore.castValue(value.value, value.type, target);
          return normTyped(target, converted);
        }
        case "index": {
          const base = yield* this.evalExpr(expr.a, env, undefined, ctx);
          const indexValue = yield* this.evalExpr(expr.b, env, "i32", ctx);
          if (!NifeCore.isInteger(indexValue.type)) {
            this.typeMismatch(ctx, expr.b.loc || expr.loc, "i32", indexValue.type);
          }
          const indexBig = toBigIntValue(indexValue.value);
          if (base.type === "buffer") {
            const bytes = asByteArray(base.value);
            if (!bytes) this.fail(ctx, expr.loc, "indexed value is not a buffer", { code: "E0324" });
            if (indexBig < 0n || indexBig >= BigInt(bytes.length)) {
              this.fail(ctx, expr.loc, "buffer index out of bounds (exit status 101)", { code: 101, exitCode: 101 });
            }
            return typedInt("i32", BigInt(bytes[Number(indexBig)]));
          }
          if (base.type === "str") {
            const bytes = encodeUtf8(base.value);
            if (indexBig < 0n || indexBig >= BigInt(bytes.length)) {
              this.fail(ctx, expr.loc, "string index out of bounds (exit status 101)", { code: 101, exitCode: 101 });
            }
            return typedInt("i32", BigInt(bytes[Number(indexBig)]));
          }
          this.fail(ctx, expr.loc, "indexing requires a buffer or str", { code: "E0324" });
          break;
        }
        case "binary": {
          const op = expr.op;
          if (op === "&&" || op === "||") {
            const left = yield* this.evalExpr(expr.a, env, "bool", ctx);
            if (left.type !== "bool") {
              this.fail(ctx, expr.loc, `operator '${op}' requires bool operands`, { code: "E0311" });
            }
            if (op === "&&" && !left.value) return typedBool(false);
            if (op === "||" && left.value) return typedBool(true);
            const right = yield* this.evalExpr(expr.b, env, "bool", ctx);
            if (right.type !== "bool") {
              this.fail(ctx, expr.loc, `operator '${op}' requires bool operands`, { code: "E0311" });
            }
            return typedBool(!!right.value);
          }
          const equality = op === "==" || op === "!=";
          const comparison = op === "<" || op === "<=" || op === ">" || op === ">=";
          let operandType;
          if (equality || comparison) {
            operandType = this.inferPairType(expr.a, expr.b, undefined, env, ctx);
          } else {
            const exp = NifeCore.isNumeric(expectedType) ? expectedType : undefined;
            operandType = this.inferPairType(expr.a, expr.b, exp, env, ctx);
          }
          const expectedOperand =
            operandType && operandType !== "error"
              ? operandType
              : NifeCore.isNumeric(expectedType)
                ? expectedType
                : undefined;
          const left = yield* this.evalExpr(expr.a, env, expectedOperand, ctx);
          const right = yield* this.evalExpr(expr.b, env, expectedOperand, ctx);
          if (left.type !== right.type) {
            const loc = expr.b.loc || expr.loc;
            this.typeMismatch(ctx, loc, left.type, right.type);
          }
          if (expectedOperand && !equality && left.type !== expectedOperand) {
            this.typeMismatch(ctx, expr.loc, expectedOperand, left.type);
          }
          return this.applyBinaryValues(op, left, right, left.type, ctx, expr.loc);
        }
        case "ternary": {
          const condition = yield* this.evalExpr(expr.cond, env, "bool", ctx);
          if (condition.type !== "bool") {
            this.typeMismatch(ctx, expr.cond.loc || expr.loc, "bool", condition.type);
          }
          const branchType = this.inferPairType(expr.then, expr.else, expectedType, env, ctx);
          const chosen = condition.value ? expr.then : expr.else;
          const branchExpected = branchType && branchType !== "error" ? branchType : expectedType;
          const value = yield* this.evalExpr(chosen, env, branchExpected, ctx);
          if (branchType && branchType !== "error" && value.type !== branchType) {
            this.typeMismatch(ctx, chosen.loc || expr.loc, branchType, value.type);
          }
          return value;
        }
        case "assign":
          return yield* this.evalAssign(expr, env, ctx);
        case "call":
          return yield* this.evalCall(expr, env, ctx);
        default:
          this.fail(ctx, expr.loc, `unsupported expression '${expr.kind}'`, { code: "E0201" });
      }
      return voidValue();
    }

    *evalAssign(expr, env, ctx) {
      if (ctx.readOnly) {
        this.fail(ctx, expr.loc, "assignment is not allowed in a read-only expression", { code: "READ_ONLY" });
      }
      const target = expr.a;
      if (!target) this.fail(ctx, expr.loc, "invalid assignment target", { code: "E0322" });

      if (target.kind === "index") {
        if (expr.op !== "=") {
          this.fail(ctx, expr.loc, "compound indexed assignment is not supported", { code: "E0325" });
        }
        let baseBuffer;
        if (target.a && target.a.kind === "var") {
          const cell = env.find(target.a.name);
          if (!cell) {
            this.fail(ctx, target.a.loc || expr.loc, `use of undeclared identifier '${target.a.name}'`, {
              code: "E0321",
            });
          }
          if (cell.type !== "buffer") {
            this.typeMismatch(ctx, target.a.loc || expr.loc, "buffer", cell.type);
          }
          if (!cell.mutable) {
            this.fail(ctx, target.a.loc || expr.loc, `cannot borrow immutable variable '${target.a.name}' as 'ref'`, {
              code: "E0362",
            });
          }
          baseBuffer = asByteArray(readCell(cell));
        } else {
          const base = yield* this.evalExpr(target.a, env, undefined, ctx);
          if (base.type !== "buffer") {
            this.typeMismatch(ctx, target.a.loc || expr.loc, "buffer", base.type);
          }
          baseBuffer = asByteArray(base.value);
        }
        if (!baseBuffer) {
          this.fail(ctx, expr.loc, "indexed assignment requires a mutable buffer", { code: "E0324" });
        }
        const indexValue = yield* this.evalExpr(target.b, env, "i32", ctx);
        if (!NifeCore.isInteger(indexValue.type)) {
          this.typeMismatch(ctx, target.b.loc || expr.loc, "i32", indexValue.type);
        }
        const indexBig = toBigIntValue(indexValue.value);
        const value = yield* this.evalExpr(expr.b, env, "i32", ctx);
        if (!NifeCore.isInteger(value.type)) {
          this.typeMismatch(ctx, expr.b.loc || expr.loc, "i32", value.type);
        }
        if (indexBig < 0n || indexBig >= BigInt(baseBuffer.length)) {
          this.fail(ctx, expr.loc, "buffer index out of bounds (exit status 101)", { code: 101, exitCode: 101 });
        }
        baseBuffer[Number(indexBig)] = Number(BigInt.asUintN(8, toBigIntValue(value.value)));
        return voidValue();
      }

      if (target.kind !== "var") {
        this.fail(ctx, expr.loc, "left side of assignment must be a variable", { code: "E0322" });
      }
      const cell = env.find(target.name);
      if (!cell) {
        this.fail(ctx, target.loc || expr.loc, `use of undeclared identifier '${target.name}'`, { code: "E0321" });
      }
      if (!cell.mutable) {
        this.fail(ctx, expr.loc, `cannot assign to immutable variable '${target.name}'; declare it 'mut'`, {
          code: "E0320",
        });
      }
      const root = resolveCell(cell);
      if (root && root !== cell && !root.mutable) {
        this.fail(ctx, expr.loc, `cannot assign to immutable variable '${target.name}'; declare it 'mut'`, {
          code: "E0320",
        });
      }
      const targetType = NifeCore.normalizeType(cell.type);
      if (targetType === "buffer") {
        this.fail(ctx, expr.loc, "cannot reassign a buffer", { code: "E0374" });
      }
      if (expr.op === "=") {
        const value = yield* this.evalExpr(expr.b, env, targetType, ctx);
        if (value.type !== targetType) {
          this.typeMismatch(ctx, expr.b.loc || expr.loc, targetType, value.type);
        }
        writeCell(cell, value.value);
        return { type: targetType, value: value.value };
      }
      const op = expr.op.endsWith("=") ? expr.op.slice(0, -1) : expr.op;
      if (!["+", "-", "*", "/", "%"].includes(op)) {
        this.fail(ctx, expr.loc, `unsupported assignment operator '${expr.op}'`, { code: "E0323" });
      }
      if (op === "%" && !NifeCore.isInteger(targetType)) {
        this.fail(ctx, expr.loc, "'%=' requires an integer variable", { code: "E0323" });
      }
      if (!NifeCore.isNumeric(targetType)) {
        this.fail(ctx, expr.loc, "compound assignment requires a numeric variable", { code: "E0323" });
      }
      const oldValue = { type: targetType, value: readCell(cell) };
      const rhs = yield* this.evalExpr(expr.b, env, targetType, ctx);
      if (rhs.type !== targetType) {
        this.typeMismatch(ctx, expr.b.loc || expr.loc, targetType, rhs.type);
      }
      const result = this.applyBinaryValues(op, oldValue, rhs, targetType, ctx, expr.loc);
      writeCell(cell, result.value);
      return result;
    }

    *evalCall(call, env, ctx) {
      const frame = ctx.frame;
      const caller = frame ? frame.fn : null;
      const target = this.resolveCallTarget(call.name, caller, ctx, call.loc);
      if (target.kind === "user") {
        const fn = target.fn;
        if (fn.isExternal || !fn.body) {
          const display = functionDisplayName(fn, target.key);
          this.fail(
            ctx,
            call.loc,
            `Native extern function '${display}' is unavailable in the debugger interpreter. Use Run to compile and run with nifec.`,
            { code: "NATIVE_UNSUPPORTED" },
          );
        }
        const params = fn.params || [];
        const argExprs = call.args || [];
        if (argExprs.length !== params.length) {
          this.fail(
            ctx,
            call.loc,
            `function '${call.name}' expects ${params.length} argument(s), got ${argExprs.length}`,
            { code: "E0331" },
          );
        }
        const prepared = [];
        for (let i = 0; i < params.length; i += 1) {
          prepared.push(yield* this.prepareUserArg(params[i], argExprs[i], env, ctx, call.loc));
        }
        return yield* this.callUserWithLocation(fn, prepared, call, ctx);
      }

      const builtinName = target.name;
      if (ctx.noEffects && SIDE_EFFECT_BUILTINS.has(builtinName)) {
        this.fail(ctx, call.loc, `'${builtinName}' is not allowed in a read-only expression`, { code: "READ_ONLY" });
      }
      const def = BUILTIN_DEFS[builtinName];
      const prepared = yield* this.prepareBuiltinArgs(builtinName, def, call, env, ctx);
      const savedLoc = frame ? { line: frame.line, col: frame.col, offset: frame.offset } : null;
      if (frame && call.loc) {
        if (Number.isFinite(call.loc.line)) frame.line = call.loc.line;
        if (Number.isFinite(call.loc.col)) frame.col = call.loc.col;
        if (Number.isFinite(call.loc.offset)) frame.offset = call.loc.offset;
      }
      try {
        return yield* this.callBuiltin(builtinName, prepared, ctx, call);
      } finally {
        if (frame && savedLoc) {
          frame.line = savedLoc.line;
          frame.col = savedLoc.col;
          frame.offset = savedLoc.offset;
        }
      }
    }

    *callUserWithLocation(fn, prepared, call, ctx) {
      const frame = ctx.frame;
      const savedLoc = frame ? { line: frame.line, col: frame.col, offset: frame.offset } : null;
      if (frame && call.loc) {
        if (Number.isFinite(call.loc.line)) frame.line = call.loc.line;
        if (Number.isFinite(call.loc.col)) frame.col = call.loc.col;
        if (Number.isFinite(call.loc.offset)) frame.offset = call.loc.offset;
      }
      try {
        return yield* this.invokeUserFunction(fn, prepared, ctx);
      } finally {
        if (frame && savedLoc) {
          frame.line = savedLoc.line;
          frame.col = savedLoc.col;
          frame.offset = savedLoc.offset;
        }
      }
    }

    *prepareUserArg(param, argExpr, env, ctx, callLoc) {
      const mode = param.mode || "value";
      const paramType = NifeCore.normalizeType(param.type);
      const loc = (argExpr && argExpr.loc) || callLoc;
      if (mode === "ref") {
        if (ctx.readOnly) {
          this.fail(ctx, loc, "ref arguments are not allowed in a read-only expression", { code: "READ_ONLY" });
        }
        return yield* this.prepareRefArg(paramType, argExpr, env, ctx, loc);
      }
      if (mode === "in") {
        if (paramType === "buffer") {
          const value = yield* this.evalExpr(argExpr, env, "buffer", ctx);
          if (value.type !== "buffer") this.typeMismatch(ctx, loc, "buffer", value.type);
          return { mode: "in", type: "buffer", value: value.value };
        }
        const value = yield* this.evalExpr(argExpr, env, paramType, ctx);
        if (paramType !== "error" && value.type !== paramType) {
          this.typeMismatch(ctx, loc, paramType, value.type);
        }
        return { mode: "in", type: value.type, value: value.value };
      }
      if (paramType === "buffer") {
        const value = yield* this.evalExpr(argExpr, env, "buffer", ctx);
        if (value.type !== "buffer") this.typeMismatch(ctx, loc, "buffer", value.type);
        return { mode: "value", type: "buffer", value: value.value };
      }
      const value = yield* this.evalExpr(argExpr, env, paramType, ctx);
      if (paramType !== "error" && value.type !== paramType) {
        this.typeMismatch(ctx, loc, paramType, value.type);
      }
      return { mode: "value", type: value.type, value: value.value };
    }

    *prepareRefArg(paramType, argExpr, env, ctx, loc) {
      if (!argExpr || argExpr.kind !== "var") {
        this.fail(ctx, loc, "borrow requires a variable", { code: "E0361" });
      }
      const cell = env.find(argExpr.name);
      if (!cell) {
        this.fail(ctx, loc, `use of undeclared identifier '${argExpr.name}'`, { code: "E0321" });
      }
      if (!cell.mutable) {
        this.fail(ctx, loc, `cannot borrow immutable variable '${argExpr.name}' as 'ref'`, { code: "E0362" });
      }
      if (paramType === "buffer") {
        if (cell.type !== "buffer") this.typeMismatch(ctx, loc, "buffer", cell.type);
        const buffer = asByteArray(readCell(cell));
        if (!buffer) this.fail(ctx, loc, "borrowed value is not a buffer", { code: "E0324" });
        return { mode: "ref", type: "buffer", value: buffer, buffer, cell };
      }
      if (cell.type !== paramType) this.typeMismatch(ctx, loc, paramType, cell.type);
      return { mode: "ref", type: paramType, cell };
    }

    *invokeUserFunction(fn, prepared, ctx) {
      const parentFrame = ctx.frame;
      const fnEnv = new Env(null);
      const params = fn.params || [];
      for (let i = 0; i < params.length; i += 1) {
        const param = params[i];
        const paramType = NifeCore.normalizeType(param.type);
        const prep = prepared[i];
        let cell;
        if (prep && prep.mode === "ref" && paramType === "buffer") {
          cell = makeCell(param.name, "buffer", prep.buffer, true);
        } else if (prep && prep.mode === "ref") {
          cell = makeCell(param.name, prep.type || paramType, undefined, true, prep.cell);
        } else {
          cell = makeCell(param.name, paramType, prep ? prep.value : undefined, false);
        }
        fnEnv.define(cell);
      }

      const depth = parentFrame ? parentFrame.depth + 1 : 0;
      const fnLoc = fn.loc || {};
      const frame = {
        fn,
        env: fnEnv,
        rootEnv: fnEnv,
        depth,
        line: Number.isFinite(fnLoc.line) ? fnLoc.line : 1,
        col: Number.isFinite(fnLoc.col) ? fnLoc.col : 1,
        offset: Number.isFinite(fnLoc.offset) ? fnLoc.offset : 0,
        path: functionPath(fn, this.program),
      };

      const stack = ctx.stack;
      stack.push(frame);
      const childCtx = {
        frame,
        stack,
        hooks: ctx.hooks || null,
        useCallStack: !!ctx.useCallStack,
        // Calls made from evaluateInFrame may use ephemeral locals, but the top
        // expression itself remains guarded by readOnly and caller refs are blocked.
        readOnly: ctx.useCallStack ? !!ctx.readOnly : false,
        noEffects: !!ctx.noEffects,
        evalBudget: ctx.evalBudget || null,
      };

      try {
        if (childCtx.hooks && typeof childCtx.hooks.beforeCall === "function") {
          const result = childCtx.hooks.beforeCall(frame);
          if (isThenable(result)) yield result;
        }
        let returnValue;
        try {
          yield* this.execStmt(fn.body, fnEnv, childCtx);
        } catch (err) {
          if (err instanceof ReturnSignal) returnValue = err.value;
          else throw err;
        }
        if (returnValue === undefined) {
          if (NifeCore.normalizeType(fn.returnType) === "void") returnValue = voidValue();
          else {
            this.fail(childCtx, fn.loc, `function '${fn.name}' did not return a value`, { code: "E0340" });
          }
        }
        return returnValue;
      } finally {
        const index = stack.lastIndexOf(frame);
        if (index >= 0) stack.splice(index, 1);
        else stack.pop();
      }
    }

    *prepareBuiltinArgs(builtinName, def, call, env, ctx) {
      const params = (def && def.params) || [];
      const argExprs = call.args || [];
      if (builtinName === "Console.WriteLine" && argExprs.length === 0) return [];
      if (argExprs.length !== params.length) {
        this.fail(
          ctx,
          call.loc,
          `function '${builtinName}' expects ${params.length} argument(s), got ${argExprs.length}`,
          { code: "E0331" },
        );
      }
      const prepared = [];
      for (let i = 0; i < params.length; i += 1) {
        const param = params[i];
        const argExpr = argExprs[i];
        const mode = param.mode || "value";
        const rawType = param.type;
        const loc = (argExpr && argExpr.loc) || call.loc;
        if (mode === "ref") {
          if (ctx.readOnly) {
            this.fail(ctx, loc, "ref arguments are not allowed in a read-only expression", { code: "READ_ONLY" });
          }
          const paramType = NifeCore.normalizeType(rawType);
          if (!argExpr || argExpr.kind !== "var") {
            this.fail(ctx, loc, "borrow requires a variable", { code: "E0361" });
          }
          const cell = env.find(argExpr.name);
          if (!cell) {
            this.fail(ctx, loc, `use of undeclared identifier '${argExpr.name}'`, { code: "E0321" });
          }
          if (!cell.mutable) {
            this.fail(ctx, loc, `cannot borrow immutable variable '${argExpr.name}' as 'ref'`, { code: "E0362" });
          }
          if (paramType === "buffer") {
            if (cell.type !== "buffer") this.typeMismatch(ctx, loc, "buffer", cell.type);
            const buffer = asByteArray(readCell(cell));
            if (!buffer) this.fail(ctx, loc, "borrowed value is not a buffer", { code: "E0324" });
            prepared.push({ mode: "ref", type: "buffer", value: buffer, buffer, cell });
          } else {
            if (cell.type !== paramType) this.typeMismatch(ctx, loc, paramType, cell.type);
            prepared.push({ mode: "ref", type: paramType, cell });
          }
          continue;
        }
        if (rawType === "any") {
          const value = yield* this.evalExpr(argExpr, env, undefined, ctx);
          if (!(NifeCore.isInteger(value.type) || value.type === "bool" || value.type === "str")) {
            this.fail(ctx, loc, "console output requires an integer, bool or str", { code: "E0334" });
          }
          prepared.push({ mode: "value", type: value.type, value: value.value });
          continue;
        }
        const paramType = NifeCore.normalizeType(rawType);
        if (paramType === "buffer") {
          const value = yield* this.evalExpr(argExpr, env, "buffer", ctx);
          if (value.type !== "buffer") this.typeMismatch(ctx, loc, "buffer", value.type);
          prepared.push({ mode, type: "buffer", value: value.value });
          continue;
        }
        const value = yield* this.evalExpr(argExpr, env, paramType, ctx);
        if (paramType !== "error" && value.type !== paramType) {
          this.typeMismatch(ctx, loc, paramType, value.type);
        }
        prepared.push({ mode, type: value.type, value: value.value });
      }
      return prepared;
    }

    *appendOutput(ctx, text, stream) {
      if (!text) return;
      if (stream === "stderr") this.errorOutput += text;
      else this.output += text;
      const callback = this.options && this.options.onOutput;
      if (typeof callback === "function") {
        const result = callback(text, stream);
        if (isThenable(result)) yield result;
      }
    }

    *callBuiltin(name, args, ctx, call) {
      const loc = call.loc;
      const valueOf = (index) => (args[index] ? args[index].value : undefined);
      const big = (index) => toBigIntValue(valueOf(index));
      const num = (index) => Number(big(index));
      const str = (index) => String(valueOf(index) == null ? "" : valueOf(index));
      const bufferOf = (index) => asByteArray(args[index] ? args[index].value : null);
      const cellOf = (index) => args[index] && args[index].cell;
      const i32 = (value) => typedInt("i32", BigInt(value));
      const bool = (value) => typedBool(value);
      const writeCellValue = (cell, type, value) => {
        const normalized = normTyped(type, value);
        writeCell(cell, normalized.value);
      };
      const boundsFail = (message) => {
        this.fail(ctx, loc, `${message || "buffer index out of bounds"} (exit status 101)`, {
          code: 101,
          exitCode: 101,
        });
      };

      switch (name) {
        // ---- Buffer ---------------------------------------------------------
        case "Buffer.New": {
          const sizeBig = big(0);
          if (sizeBig < 0n) boundsFail("negative buffer length");
          const size = Number(sizeBig);
          if (!Number.isSafeInteger(size) || size > 0x7fffffff) boundsFail("buffer allocation failed");
          try {
            return { type: "buffer", value: new Uint8Array(size) };
          } catch {
            boundsFail("buffer allocation failed");
          }
          break;
        }
        case "Buffer.Length": {
          const bytes = bufferOf(0);
          return i32(bytes ? bytes.length : 0);
        }
        case "Buffer.Pointer": {
          const bytes = asByteArray(args[0] ? args[0].value : null);
          if (!bytes) boundsFail("Buffer.Pointer requires a buffer");
          let id = bufferPointerIds.get(bytes);
          if (!id) {
            id = nextBufferPointerId;
            nextBufferPointerId += 1n;
            bufferPointerIds.set(bytes, id);
          }
          return { type: "u64", value: id };
        }
        case "Buffer.ReadByte": {
          const bytes = bufferOf(0);
          const index = num(1);
          if (!bytes || index < 0 || index >= bytes.length) boundsFail();
          return i32(bytes[index]);
        }
        case "Buffer.WriteByte": {
          const bytes = bufferOf(0);
          const index = num(1);
          if (!bytes || index < 0 || index >= bytes.length) boundsFail();
          bytes[index] = Number(BigInt.asUintN(8, big(2)));
          return voidValue();
        }
        case "Buffer.Read32": {
          const bytes = bufferOf(0);
          const index = num(1);
          if (!bytes || index < 0 || index + 4 > bytes.length) boundsFail();
          return typedInt("i32", BigInt(readI32LE(bytes, index)));
        }
        case "Buffer.Write32": {
          const bytes = bufferOf(0);
          const index = num(1);
          if (!bytes || index < 0 || index + 4 > bytes.length) boundsFail();
          writeU32LE(bytes, index, big(2));
          return voidValue();
        }
        case "Buffer.Find": {
          const bytes = bufferOf(0);
          const part = encodeUtf8(str(1));
          const offset = num(2);
          const length = bytes ? bytes.length : 0;
          if (!bytes || offset < 0 || offset > length) return i32(-1);
          if (part.length === 0) return i32(offset);
          if (part.length > length - offset) return i32(-1);
          return i32(bytesIndexOf(bytes, part, offset));
        }
        case "Buffer.AsciiEnd": {
          const bytes = bufferOf(0);
          const offset = num(1);
          const length = bytes ? bytes.length : 0;
          if (!bytes || offset < 0 || offset > length) return i32(-1);
          for (let i = offset; i < length; i += 1) {
            if (bytes[i] >= 128) return i32(i);
          }
          return i32(length);
        }
        case "Buffer.IsHex": {
          const bytes = bufferOf(0);
          const requested = num(1);
          if (!bytes || requested < 0 || requested > bytes.length) return bool(false);
          for (let i = 0; i < requested; i += 1) {
            if (!isAsciiHexDigit(bytes[i])) return bool(false);
          }
          return bool(true);
        }
        case "Buffer.IsBase64": {
          const bytes = bufferOf(0);
          const requested = num(1);
          if (!bytes || requested < 0 || requested > bytes.length) return bool(false);
          for (let i = 0; i < requested; i += 1) {
            if (!isBase64AlphabetByte(bytes[i])) return bool(false);
          }
          return bool(true);
        }
        case "Buffer.Compare": {
          const a = bufferOf(0);
          const b = bufferOf(1);
          if (!a || !b) this.fail(ctx, loc, "Buffer.Compare requires two buffers", { code: "E0310" });
          const common = Math.min(a.length, b.length);
          for (let i = 0; i < common; i += 1) {
            if (a[i] < b[i]) return i32(-1);
            if (a[i] > b[i]) return i32(1);
          }
          if (a.length < b.length) return i32(-1);
          if (a.length > b.length) return i32(1);
          return i32(0);
        }
        case "Buffer.Copy": {
          const source = bufferOf(0);
          const start = num(1);
          const dest = bufferOf(2);
          const offset = num(3);
          const count = num(4);
          if (
            !source ||
            !dest ||
            start < 0 ||
            offset < 0 ||
            count < 0 ||
            start + count > source.length ||
            offset + count > dest.length
          ) {
            return bool(false);
          }
          if (count > 0) dest.set(source.subarray(start, start + count), offset);
          return bool(true);
        }
        case "Buffer.Move": {
          const bytes = bufferOf(0);
          const start = num(1);
          const offset = num(2);
          const count = num(3);
          if (
            !bytes ||
            start < 0 ||
            offset < 0 ||
            count < 0 ||
            start + count > bytes.length ||
            offset + count > bytes.length
          ) {
            return bool(false);
          }
          if (count > 0 && start !== offset) bytes.copyWithin(offset, start, start + count);
          return bool(true);
        }
        case "Buffer.Adler32": {
          const bytes = bufferOf(0);
          if (!bytes) this.fail(ctx, loc, "Buffer.Adler32 requires a buffer", { code: "E0310" });
          let a = 1;
          let b = 0;
          for (let i = 0; i < bytes.length; i += 1) {
            a = (a + bytes[i]) % 65521;
            b = (b + a) % 65521;
          }
          return { type: "u32", value: (BigInt(b) << 16n) | BigInt(a) };
        }
        case "Buffer.Variance32": {
          const bytes = bufferOf(0);
          const cell = cellOf(1);
          if (!bytes || bytes.length === 0 || bytes.length % 4 !== 0) return bool(false);
          let sum = 0n;
          const samples = bytes.length >> 2;
          for (let i = 0; i < bytes.length; i += 4) sum += BigInt(readI32LE(bytes, i));
          const count = samples;
          const mean = Number(sum) / count;
          let total = 0;
          let correction = 0;
          for (let i = 0; i < bytes.length; i += 4) {
            const sample = readI32LE(bytes, i);
            let term = sample - mean;
            term = term * term;
            term = term - correction;
            const previous = total;
            total = total + term;
            correction = total - previous;
            correction = correction - term;
          }
          writeCellValue(cell, "f64", total / count);
          return bool(true);
        }
        case "Buffer.MinMax32": {
          const bytes = bufferOf(0);
          const minCell = cellOf(1);
          const maxCell = cellOf(2);
          if (!bytes || bytes.length === 0 || bytes.length % 4 !== 0) return bool(false);
          let minimum = readI32LE(bytes, 0);
          let maximum = minimum;
          for (let i = 4; i < bytes.length; i += 4) {
            const sample = readI32LE(bytes, i);
            if (sample < minimum) minimum = sample;
            if (sample > maximum) maximum = sample;
          }
          writeCellValue(minCell, "i32", BigInt(minimum));
          writeCellValue(maxCell, "i32", BigInt(maximum));
          return bool(true);
        }
        case "Buffer.Mean32": {
          const bytes = bufferOf(0);
          const cell = cellOf(1);
          if (!bytes || bytes.length === 0 || bytes.length % 4 !== 0) return bool(false);
          let sum = 0n;
          for (let i = 0; i < bytes.length; i += 4) sum += BigInt(readI32LE(bytes, i));
          const count = bytes.length >> 2;
          writeCellValue(cell, "f64", Number(sum) / count);
          return bool(true);
        }
        case "Buffer.SkipJsonSpace": {
          const bytes = bufferOf(0);
          const startBig = big(1);
          const endBig = big(2);
          const length = bytes ? bytes.length : 0;
          if (!bytes || startBig < 0n || endBig < startBig || endBig > BigInt(length)) return i32(-1);
          const start = Number(startBig);
          const end = Number(endBig);
          for (let i = start; i < end; i += 1) {
            if (!isJsonSpace(bytes[i])) return i32(i);
          }
          return i32(end);
        }
        case "Buffer.CsvCount": {
          const row = bufferOf(0);
          if (!row) this.fail(ctx, loc, "Buffer.CsvCount requires a buffer", { code: "E0310" });
          const n = row.length;
          const max = 2147483647;
          let i = 0;
          let field = 0;
          for (;;) {
            if (i === n) {
              if (field === max) return i32(-1);
              field += 1;
              break;
            }
            let c = row[i];
            if (c === 34) {
              i += 1;
              for (;;) {
                if (i === n) return i32(-1);
                c = row[i];
                if (c === 34) {
                  i += 1;
                  if (i === n || row[i] !== 34) break;
                }
                i += 1;
              }
              if (i !== n && row[i] !== 44) return i32(-1);
            } else {
              for (;;) {
                if (c === 44) break;
                if (c === 34 || c === 10 || c === 13) return i32(-1);
                i += 1;
                if (i === n) break;
                c = row[i];
              }
            }
            if (field === max) return i32(-1);
            field += 1;
            if (i === n) break;
            i += 1;
          }
          return i32(field);
        }
        case "Buffer.CsvField": {
          const row = bufferOf(0);
          const index = num(1);
          const dest = bufferOf(2);
          if (!row || !dest) this.fail(ctx, loc, "Buffer.CsvField requires buffers", { code: "E0310" });
          if (index < 0) return i32(-1);
          const n = row.length;
          const capacity = dest.length;
          const max = 2147483647;
          let i = 0;
          let field = 0;
          let written = 0;
          for (;;) {
            if (i === n) {
              if (field === max) return i32(-1);
              field += 1;
              break;
            }
            let c = row[i];
            if (c === 34) {
              i += 1;
              for (;;) {
                if (i === n) return i32(-1);
                c = row[i];
                if (c === 34) {
                  i += 1;
                  if (i === n || row[i] !== 34) break;
                }
                if (field === index) {
                  if (written === capacity) return i32(-1);
                  dest[written] = c & 255;
                  written += 1;
                }
                i += 1;
              }
              if (i !== n && row[i] !== 44) return i32(-1);
            } else {
              for (;;) {
                if (c === 44) break;
                if (c === 34 || c === 10 || c === 13) return i32(-1);
                if (field === index) {
                  if (written === capacity) return i32(-1);
                  dest[written] = c & 255;
                  written += 1;
                }
                i += 1;
                if (i === n) break;
                c = row[i];
              }
            }
            if (field === max) return i32(-1);
            field += 1;
            if (i === n) break;
            i += 1;
          }
          return i32(index < field ? written : -1);
        }

        // ---- Strings --------------------------------------------------------
        case "Str.Length":
          return i32(encodeUtf8(str(0)).length);
        case "Str.ByteAt": {
          const bytes = encodeUtf8(str(0));
          const index = num(1);
          if (index < 0 || index >= bytes.length) boundsFail("string index out of bounds");
          return i32(bytes[index]);
        }
        case "Str.ToBuffer":
          return { type: "buffer", value: new Uint8Array(encodeUtf8(str(0))) };
        case "Str.StartsWith":
          return bool(bytesStartsWith(encodeUtf8(str(0)), encodeUtf8(str(1))));
        case "Str.EndsWith":
          return bool(bytesEndsWith(encodeUtf8(str(0)), encodeUtf8(str(1))));
        case "Str.EqualIgnoreCase":
          return bool(bytesEqualFoldAscii(encodeUtf8(str(0)), encodeUtf8(str(1))));
        case "Str.Find": {
          const haystack = encodeUtf8(str(0));
          const needle = encodeUtf8(str(1));
          const offsetBig = big(2);
          if (offsetBig < 0n || offsetBig > BigInt(haystack.length)) return i32(-1);
          const offset = Number(offsetBig);
          if (needle.length === 0) return i32(offset);
          return i32(bytesIndexOf(haystack, needle, offset));
        }
        case "Str.ParseI64": {
          const parsed = parseStrictI64(str(0));
          if (parsed === null) return bool(false);
          writeCellValue(cellOf(1), "i64", parsed);
          return bool(true);
        }
        case "Str.LastByte":
        case "Str.LastNotByte": {
          const bytes = encodeUtf8(str(0));
          const startBig = big(1);
          const endBig = big(2);
          const first = Number(BigInt.asUintN(8, big(3)));
          const second = Number(BigInt.asUintN(8, big(4)));
          if (
            startBig < 0n ||
            endBig < startBig ||
            endBig > BigInt(bytes.length) ||
            startBig === endBig
          ) {
            return i32(-1);
          }
          const start = Number(startBig);
          const end = Number(endBig);
          const wantEqual = name === "Str.LastByte";
          for (let i = end - 1; i >= start; i -= 1) {
            const byte = bytes[i];
            const matches = byte === first || byte === second;
            if (wantEqual ? matches : !matches) return i32(i);
          }
          return i32(-1);
        }

        // ---- Console --------------------------------------------------------
        case "Console.Write":
        case "Console.WriteLine": {
          let text;
          if (args.length === 0) {
            text = "\n";
          } else {
            const arg = args[0];
            if (arg.type === "str") text = String(arg.value);
            else if (arg.type === "bool") text = arg.value ? "true" : "false";
            else if (NifeCore.isInteger(arg.type)) text = String(arg.value);
            else this.fail(ctx, loc, "console output requires an integer, bool or str", { code: "E0334" });
            if (name === "Console.WriteLine") text += "\n";
          }
          yield* this.appendOutput(ctx, text, "stdout");
          return bool(true);
        }
        case "Console.WriteBytes": {
          const bytes = bufferOf(0);
          const count = num(1);
          if (!bytes || count < 0 || count > bytes.length) return bool(false);
          const text = decodeUtf8(bytes.subarray(0, count));
          yield* this.appendOutput(ctx, text, "stdout");
          return bool(true);
        }
        case "Console.Error": {
          const text = str(0);
          yield* this.appendOutput(ctx, text, "stderr");
          return voidValue();
        }
        case "Console.Read":
          return i32(0);

        // ---- Float bit reinterpretation ------------------------------------
        case "F32.Bits":
        case "F32.FromBits":
        case "F64.Bits":
        case "F64.FromBits": {
          const buffer = new ArrayBuffer(8);
          const view = new DataView(buffer);
          if (name === "F32.Bits") {
            view.setFloat32(0, Math.fround(Number(valueOf(0))), true);
            return { type: "u32", value: BigInt(view.getUint32(0, true)) };
          }
          if (name === "F32.FromBits") {
            view.setUint32(0, Number(BigInt.asUintN(32, big(0))), true);
            return { type: "f32", value: Math.fround(view.getFloat32(0, true)) };
          }
          if (name === "F64.Bits") {
            view.setFloat64(0, Number(valueOf(0)), true);
            const low = BigInt(view.getUint32(0, true));
            const high = BigInt(view.getUint32(4, true));
            return { type: "u64", value: low | (high << 32n) };
          }
          const bits = BigInt.asUintN(64, big(0));
          view.setUint32(0, Number(bits & 0xffffffffn), true);
          view.setUint32(4, Number((bits >> 32n) & 0xffffffffn), true);
          return { type: "f64", value: view.getFloat64(0, true) };
        }

        // ---- File I/O via host ---------------------------------------------
        case "File.Read": {
          const relative = safeRelativePath(str(0));
          const buffer = bufferOf(1);
          if (!relative || !buffer || !this.host || typeof this.host.readFile !== "function") {
            return i32(-1);
          }
          let raw;
          try {
            const maybe = this.host.readFile(relative);
            raw = isThenable(maybe) ? yield maybe : maybe;
          } catch (err) {
            if (err instanceof StopSignal) throw err;
            raw = null;
          }
          if (raw === null || raw === undefined) return i32(-1);
          const bytes = asByteArray(raw);
          if (!bytes) return i32(-1);
          const count = Math.min(buffer.length, bytes.length);
          if (count > 0) buffer.set(bytes.subarray(0, count), 0);
          return i32(count);
        }
        case "File.Write": {
          const relative = safeRelativePath(str(0));
          const bytes = bufferOf(1);
          const count = num(2);
          if (!relative || !bytes || count < 0 || count > bytes.length) return bool(false);
          if (!this.host || typeof this.host.writeFile !== "function") return bool(false);
          let result;
          try {
            const copy = new Uint8Array(bytes.subarray(0, count));
            const maybe = this.host.writeFile(relative, copy);
            result = isThenable(maybe) ? yield maybe : maybe;
          } catch (err) {
            if (err instanceof StopSignal) throw err;
            result = false;
          }
          return bool(!!result);
        }

        // ---- Args -----------------------------------------------------------
        case "Args.Count":
          return i32(this.args.length);
        case "Args.Get": {
          const index = num(0);
          if (index >= 0 && index < this.args.length) return { type: "str", value: this.args[index] };
          return { type: "str", value: "" };
        }

        default:
          this.fail(ctx, loc, `builtin '${name}' is not implemented`, { code: "E0330" });
      }
      return voidValue();
    }

    // ---- public API ---------------------------------------------------------

    async run() {
      this.callStack.length = 0;
      this.steps = 0;
      this._running = true;
      const main =
        this.program && this.program.main
          ? this.program.main
          : ((this.program && this.program.functions) || []).find((fn) => fn && fn.name === "Main") || null;
      if (!main) {
        this._running = false;
        throw new NifeRuntimeError("program has no Main entry point", {
          line: 1,
          col: 1,
          offset: 0,
          path: this.program && this.program.path ? this.program.path : null,
          frames: [],
        });
      }
      if (main.params && main.params.length) {
        this._running = false;
        throw new NifeRuntimeError("entry point 'Main' must not take parameters", {
          line: main.loc && Number.isFinite(main.loc.line) ? main.loc.line : 1,
          col: main.loc && Number.isFinite(main.loc.col) ? main.loc.col : 1,
          offset: main.loc && Number.isFinite(main.loc.offset) ? main.loc.offset : 0,
          path: functionPath(main, this.program),
          frames: [],
        });
      }
      const stack = this.callStack;
      const ctx = {
        frame: null,
        stack,
        hooks: this.hooks || null,
        useCallStack: true,
        readOnly: false,
        noEffects: false,
      };
      try {
        const generator = this.invokeUserFunction(main, [], ctx);
        const result = await driveGeneratorAsync(generator);
        let exitCode = 0;
        if (result && result.type !== "void") {
          if (NifeCore.isInteger(result.type)) exitCode = Number(result.value);
          else if (result.type === "bool") exitCode = result.value ? 0 : 1;
          else exitCode = 0;
        }
        this.exitCode = exitCode;
        return exitCode;
      } finally {
        this.callStack.length = 0;
        this._running = false;
      }
    }

    evaluateInFrame(textOrExpr, frame, options = {}) {
      let expr;
      let parseDiagnostics = null;
      const fallbackPath =
        frame && frame.path
          ? frame.path
          : frame && frame.fn
            ? functionPath(frame.fn, this.program)
            : null;
      if (typeof textOrExpr === "string") {
        const parsed = NifeCore.parseExpression(textOrExpr);
        parseDiagnostics = parsed.diagnostics || [];
        if (parseDiagnostics.length) {
          const first = parseDiagnostics[0];
          const error = new NifeRuntimeError(first.message, {
            code: first.code,
            line: first.line,
            col: first.col,
            offset: first.offset,
            path: fallbackPath,
            frames: undefined,
            diagnostics: parseDiagnostics,
          });
          throw error;
        }
        expr = parsed.expr;
      } else if (textOrExpr && typeof textOrExpr === "object") {
        if (textOrExpr.kind) expr = textOrExpr;
        else if (textOrExpr.expr && textOrExpr.expr.kind) {
          parseDiagnostics = textOrExpr.diagnostics || [];
          if (parseDiagnostics.length) {
            const first = parseDiagnostics[0];
            const error = new NifeRuntimeError(first.message, {
              code: first.code,
              line: first.line,
              col: first.col,
              offset: first.offset,
              path: fallbackPath,
              diagnostics: parseDiagnostics,
            });
            throw error;
          }
          expr = textOrExpr.expr;
        }
      }
      if (!expr) {
        throw new NifeRuntimeError("evaluateInFrame requires an expression", {
          line: frame && Number.isFinite(frame.line) ? frame.line : 1,
          col: frame && Number.isFinite(frame.col) ? frame.col : 1,
          offset: frame && Number.isFinite(frame.offset) ? frame.offset : 0,
          path: fallbackPath,
        });
      }
      const targetFrame = frame || this.callStack[this.callStack.length - 1] || null;
      const env = targetFrame ? targetFrame.env || targetFrame.rootEnv : null;
      if (!targetFrame || !env) {
        throw new NifeRuntimeError("evaluateInFrame requires a paused frame", {
          line: 1,
          col: 1,
          offset: 0,
          path: targetFrame && targetFrame.path ? targetFrame.path : null,
        });
      }
      const readOnly = !options || options.readOnly !== false;
      const evalFrame = {
        fn: targetFrame.fn || null,
        env,
        rootEnv: targetFrame.rootEnv || env,
        depth: Number.isFinite(targetFrame.depth) ? targetFrame.depth : 0,
        line: Number.isFinite(targetFrame.line) ? targetFrame.line : 1,
        col: Number.isFinite(targetFrame.col) ? targetFrame.col : 1,
        offset: Number.isFinite(targetFrame.offset) ? targetFrame.offset : 0,
        path: targetFrame.path || (targetFrame.fn ? functionPath(targetFrame.fn, this.program) : null),
      };
      const ctx = {
        frame: evalFrame,
        stack: [evalFrame],
        hooks: null,
        useCallStack: false,
        readOnly,
        noEffects: readOnly,
        evalBudget: { steps: 0, maxSteps: 50000, deadline: Date.now() + 250 },
      };
      if (readOnly) {
        NifeCore.walkExpr(expr, (node) => {
          if (node && node.kind === "assign") {
            this.fail(ctx, node.loc, "assignment is not allowed in a read-only expression", { code: "READ_ONLY" });
          }
        });
      }
      return driveGeneratorHybrid(this.evalExpr(expr, env, undefined, ctx));
    }
  }

  return {
    Interpreter,
    NifeRuntimeError,
    StopSignal,
    collectLocals,
    formatValue,
    formatCell,
  };
})();
