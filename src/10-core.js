const NifeCore = (() => {
  // ---- types -------------------------------------------------------------

  const TYPE_ALIASES = Object.freeze({ isize: "i64", usize: "u64" });
  const INTEGER_TYPES = Object.freeze(["i32", "i64", "u32", "u64"]);
  const FLOAT_TYPES = Object.freeze(["f32", "f64"]);
  const NUMERIC_TYPES = Object.freeze([...INTEGER_TYPES, ...FLOAT_TYPES]);
  const SIGNED_TYPES = Object.freeze(["i32", "i64"]);
  const VALID_TYPES = new Set([...NUMERIC_TYPES, "bool", "void", "str", "buffer", "error"]);

  const INTEGER_TYPE_SET = new Set(INTEGER_TYPES);
  const FLOAT_TYPE_SET = new Set(FLOAT_TYPES);
  const SIGNED_TYPE_SET = new Set(SIGNED_TYPES);

  function normalizeType(type) {
    if (typeof type !== "string") return "error";
    return TYPE_ALIASES[type] || type;
  }

  function parseTypeName(type) {
    if (typeof type !== "string") return "error";
    const normalized = normalizeType(type);
    return VALID_TYPES.has(normalized) ? normalized : "error";
  }

  function isInteger(type) {
    return INTEGER_TYPE_SET.has(normalizeType(type));
  }

  function isFloat(type) {
    return FLOAT_TYPE_SET.has(normalizeType(type));
  }

  function isNumeric(type) {
    const t = normalizeType(type);
    return INTEGER_TYPE_SET.has(t) || FLOAT_TYPE_SET.has(t);
  }

  function isSigned(type) {
    return SIGNED_TYPE_SET.has(normalizeType(type));
  }

  function typeName(type) {
    const t = normalizeType(type);
    return VALID_TYPES.has(t) ? t : "error";
  }

  // Mirrors ast.h bitWidth(): 64-bit scalars/references are 64, everything else 32.
  function typeBits(type) {
    switch (normalizeType(type)) {
      case "i64":
      case "u64":
      case "f64":
      case "str":
      case "buffer":
        return 64;
      default:
        return 32;
    }
  }

  function intRange(type) {
    const t = normalizeType(type);
    if (!INTEGER_TYPE_SET.has(t)) {
      throw new TypeError(`integer type required, got '${type}'`);
    }
    const bits = BigInt(typeBits(t));
    if (SIGNED_TYPE_SET.has(t)) {
      const half = 1n << (bits - 1n);
      return { min: -half, max: half - 1n };
    }
    return { min: 0n, max: (1n << bits) - 1n };
  }

  function toBigInt(value) {
    if (typeof value === "bigint") return value;
    if (typeof value === "number") {
      if (!Number.isFinite(value) || !Number.isInteger(value)) {
        throw new TypeError(`integer value required, got '${value}'`);
      }
      return BigInt(value);
    }
    return BigInt(value);
  }

  function wrapInt(type, value) {
    const t = normalizeType(type);
    if (!INTEGER_TYPE_SET.has(t)) {
      throw new TypeError(`wrapInt requires an integer type, got '${type}'`);
    }
    const bits = typeBits(t);
    const n = toBigInt(value);
    const u = BigInt.asUintN(bits, n);
    if (SIGNED_TYPE_SET.has(t)) {
      const sign = 1n << BigInt(bits - 1);
      return u >= sign ? u - (1n << BigInt(bits)) : u;
    }
    return u;
  }

  // Numeric cast rules from lib/README.md and codegen/float.cpp:
  // - integer casts truncate to the target width, sign/zero-extending from the source type
  // - int -> float rounds to the target precision (f32 uses Math.fround)
  // - float -> int truncates toward zero, clamps to target range, maps NaN to 0
  function castValue(value, sourceType, targetType) {
    const source = normalizeType(sourceType);
    const target = normalizeType(targetType);
    if (!NUMERIC_TYPES.includes(source) || !NUMERIC_TYPES.includes(target)) {
      throw new TypeError(`cast requires numeric source and target types ('${sourceType}' -> '${targetType}')`);
    }
    const srcInt = isInteger(source);
    const dstInt = isInteger(target);

    if (srcInt && dstInt) {
      return wrapInt(target, wrapInt(source, toBigInt(value)));
    }
    if (srcInt) {
      const n = wrapInt(source, toBigInt(value));
      const num = Number(n);
      return target === "f32" ? Math.fround(num) : num;
    }
    if (dstInt) {
      let num = Number(value);
      if (source === "f32") num = Math.fround(num);
      if (Number.isNaN(num)) return 0n;
      const bits = typeBits(target);
      const signed = isSigned(target);
      const low = signed ? -(2 ** (bits - 1)) : 0;
      const high = signed ? 2 ** (bits - 1) : 2 ** bits;
      const { min, max } = intRange(target);
      if (num <= low) return min;
      if (num >= high) return max;
      return wrapInt(target, BigInt(Math.trunc(num)));
    }
    let num = Number(value);
    if (source === "f32") num = Math.fround(num);
    if (target === "f32") num = Math.fround(num);
    return num;
  }

  function isUntypedNumericExpr(expr) {
    if (!expr || typeof expr !== "object") return false;
    switch (expr.kind) {
      case "int":
      case "float":
        return true;
      case "unary":
        return (expr.op === "-" || expr.op === "+" || expr.op === "~") && isUntypedNumericExpr(expr.a);
      case "ternary":
        return isUntypedNumericExpr(expr.then) && isUntypedNumericExpr(expr.else);
      case "binary":
        switch (expr.op) {
          case "+":
          case "-":
          case "*":
          case "/":
          case "%":
          case "&":
          case "|":
          case "^":
          case "<<":
          case ">>":
            return isUntypedNumericExpr(expr.a) && isUntypedNumericExpr(expr.b);
          default:
            return false;
        }
      default:
        return false;
    }
  }

  function formatSourceLoc(loc, path) {
    const line = loc && Number.isFinite(loc.line) ? loc.line : 1;
    const col = loc && Number.isFinite(loc.col) ? loc.col : 1;
    return path ? `${path}:${line}:${col}` : `${line}:${col}`;
  }

  // ---- diagnostics and lexer --------------------------------------------

  function makeDiag(code, message, loc, end) {
    const offset = loc.offset;
    const start = offset;
    const endOffset = end == null ? start : Math.max(start, end);
    return {
      code,
      message,
      line: loc.line,
      col: loc.col,
      offset,
      start,
      end: endOffset,
      severity: "error",
    };
  }

  function tokenLoc(tok) {
    return { line: tok.line, col: tok.col, offset: tok.start };
  }

  function copyLoc(loc) {
    return { line: loc.line, col: loc.col, offset: loc.offset };
  }

  const KEYWORDS = new Set([
    "namespace", "using", "public", "private", "export", "static", "extern", "unsafe",
    "struct", "enum", "interface", "impl", "in", "ref", "mut", "this", "as", "match",
    "if", "else", "while", "break", "continue", "return", "true", "false",
  ]);

  const THREE_CHAR_OPS = new Map([
    ["<<=", "<<="], [">>=", ">>="],
  ]);
  const TWO_CHAR_OPS = new Map([
    ["&&", "&&"], ["||", "||"], ["==", "=="], ["!=", "!="],
    ["<=", "<="], [">=", ">="], ["<<", "<<"], [">>", ">>"],
    ["=>", "=>"], ["+=", "+="], ["-=", "-="], ["*=", "*="],
    ["/=", "/="], ["%=", "%="], ["&=", "&="], ["|=", "|="], ["^=", "^="],
  ]);
  const ONE_CHAR_OPS = new Set([
    "+", "-", "*", "/", "%", "&", "|", "^", "~", "!", "=",
    "<", ">", "?", ":", ".", ",", ";", "(", ")", "{", "}", "[", "]",
  ]);

  function isDigitChar(c) {
    return c >= "0" && c <= "9";
  }
  function isAlphaChar(c) {
    return (c >= "a" && c <= "z") || (c >= "A" && c <= "Z");
  }
  function isAlnumChar(c) {
    return isAlphaChar(c) || isDigitChar(c);
  }
  function isSpaceChar(c) {
    return c === " " || c === "\t" || c === "\n" || c === "\r" || c === "\v" || c === "\f";
  }

  class Lexer {
    constructor(source) {
      this.source = typeof source === "string" ? source : String(source == null ? "" : source);
      this.pos = 0;
      this.line = 1;
      this.col = 1;
      this.diagnostics = [];
    }

    atEnd() {
      return this.pos >= this.source.length;
    }

    peek(ahead = 0) {
      const i = this.pos + ahead;
      return i >= 0 && i < this.source.length ? this.source[i] : "\0";
    }

    advance() {
      const c = this.source[this.pos++];
      if (c === "\n") {
        this.line += 1;
        this.col = 1;
      } else {
        this.col += 1;
      }
      return c;
    }

    loc() {
      return { line: this.line, col: this.col, offset: this.pos };
    }

    error(startLoc, code, message, end) {
      this.diagnostics.push(makeDiag(code, message, startLoc, end));
    }

    skipSpaceAndComments() {
      for (;;) {
        while (!this.atEnd() && isSpaceChar(this.peek())) this.advance();
        if (this.peek() === "/" && this.peek(1) === "/") {
          while (!this.atEnd() && this.peek() !== "\n") this.advance();
          continue;
        }
        if (this.peek() === "/" && this.peek(1) === "*") {
          const start = this.loc();
          this.advance();
          this.advance();
          let closed = false;
          while (!this.atEnd()) {
            if (this.peek() === "*" && this.peek(1) === "/") {
              this.advance();
              this.advance();
              closed = true;
              break;
            }
            this.advance();
          }
          if (!closed) this.error(start, "E0101", "unterminated block comment", this.pos);
          continue;
        }
        break;
      }
    }

    lexIdentifierOrKeyword() {
      const start = this.loc();
      const startPos = this.pos;
      while (!this.atEnd() && (isAlnumChar(this.peek()) || this.peek() === "_")) this.advance();
      const text = this.source.slice(startPos, this.pos);
      const kind = KEYWORDS.has(text) ? text : "ident";
      return { kind, text, value: null, start: startPos, end: this.pos, line: start.line, col: start.col };
    }

    lexNumber() {
      const start = this.loc();
      const startPos = this.pos;
      let base = 10;
      if (this.peek() === "0" && (this.peek(1) === "x" || this.peek(1) === "X")) {
        base = 16;
        this.advance();
        this.advance();
      } else if (this.peek() === "0" && (this.peek(1) === "b" || this.peek(1) === "B")) {
        base = 2;
        this.advance();
        this.advance();
      }

      const bigBase = BigInt(base);
      let value = 0n;
      let anyDigit = false;
      let overflow = false;
      while (!this.atEnd()) {
        const c = this.peek();
        if (c === "_") {
          this.advance();
          continue;
        }
        let digit = -1;
        if (c >= "0" && c <= "9") digit = c.charCodeAt(0) - 48;
        else if (base === 16 && c >= "a" && c <= "f") digit = 10 + c.charCodeAt(0) - 97;
        else if (base === 16 && c >= "A" && c <= "F") digit = 10 + c.charCodeAt(0) - 65;
        if (digit < 0 || digit >= base) break;
        anyDigit = true;
        this.advance();
        value = value * bigBase + BigInt(digit);
        if (value > 0xffffffffffffffffn) overflow = true;
      }
      if (!anyDigit) {
        this.error(start, "E0102", "integer literal has no digits", this.pos);
      }

      const floating = base === 10 && (this.peek() === "." || this.peek() === "e" || this.peek() === "E");
      let kind;
      let numValue;
      let text;
      let tokenEnd;

      if (floating) {
        const digit = (c) => c >= "0" && c <= "9";
        const digits = () => {
          if (!digit(this.peek()) && this.peek() !== "_") {
            this.error(start, "E0107", "expected digits in floating-point literal", this.pos);
          }
          while (digit(this.peek()) || this.peek() === "_") this.advance();
        };
        if (this.peek() === ".") {
          this.advance();
          digits();
        }
        if (this.peek() === "e" || this.peek() === "E") {
          this.advance();
          if (this.peek() === "+" || this.peek() === "-") this.advance();
          digits();
        }
        tokenEnd = this.pos;
        const raw = this.source.slice(startPos, tokenEnd);
        for (let i = startPos; i < tokenEnd; i++) {
          if (this.source[i] === "_") {
            const prevOk = i > startPos && digit(this.source[i - 1]);
            const nextOk = i + 1 < tokenEnd && digit(this.source[i + 1]);
            if (!prevOk || !nextOk) {
              this.error(start, "E0107", "'_' must separate digits in floating-point literals", tokenEnd);
              break;
            }
          }
        }
        const cleaned = raw.replace(/_/g, "");
        numValue = Number(cleaned);
        if (!Number.isFinite(numValue)) {
          this.error(start, "E0308", "floating-point literal is out of range", tokenEnd);
        }
        kind = "float";
        text = raw;
      } else {
        tokenEnd = this.pos;
        kind = "int";
        text = this.source.slice(startPos, tokenEnd);
        if (overflow) {
          this.error(start, "E0301", "integer literal does not fit in 64 bits", tokenEnd);
          numValue = BigInt.asUintN(64, value);
        } else {
          if (!anyDigit) {
            // 0x / 0b without digits still yields an integer token with value 0.
            numValue = 0n;
          } else {
            numValue = value;
          }
        }
      }

      if (!this.atEnd()) {
        const c = this.peek();
        if (isAlphaChar(c) || c === "_") {
          const bad = this.loc();
          while (!this.atEnd() && (isAlnumChar(this.peek()) || this.peek() === "_")) this.advance();
          this.error(
            bad,
            "E0103",
            floating ? "floating-point literal suffixes are not supported" : "integer literal suffixes are not supported",
            this.pos,
          );
        }
      }

      return { kind, text, value: numValue, start: startPos, end: tokenEnd, line: start.line, col: start.col };
    }

    lexString() {
      const start = this.loc();
      const startPos = this.pos;
      this.advance();
      let value = "";
      let closed = false;
      let reported = false;
      while (!this.atEnd()) {
        const c = this.advance();
        if (c === '"') {
          closed = true;
          break;
        }
        if (c === "\n") {
          this.error(start, "E0104", "unterminated string literal", this.pos);
          reported = true;
          break;
        }
        if (c === "\0") {
          this.error(start, "E0105", "string literal cannot contain NUL", this.pos);
        } else if (c === "\\") {
          if (this.atEnd()) break;
          const e = this.advance();
          switch (e) {
            case "n": value += "\n"; break;
            case "r": value += "\r"; break;
            case "t": value += "\t"; break;
            case "\\": value += "\\"; break;
            case '"': value += '"'; break;
            case "0":
              this.error(start, "E0105", "string literal cannot contain NUL", this.pos);
              break;
            case "x": {
              const readHex = () => {
                const ch = this.peek(0);
                if (ch >= "0" && ch <= "9") return ch.charCodeAt(0) - 48;
                if (ch >= "a" && ch <= "f") return ch.charCodeAt(0) - 87;
                if (ch >= "A" && ch <= "F") return ch.charCodeAt(0) - 55;
                return -1;
              };
              const hi = readHex();
              if (hi < 0) { this.error(start, "E0106", "invalid hex string escape", this.pos); break; }
              this.advance();
              const lo = readHex();
              if (lo < 0) { this.error(start, "E0106", "invalid hex string escape", this.pos); break; }
              this.advance();
              const byte = (hi << 4) | lo;
              if (byte === 0) this.error(start, "E0105", "string literal cannot contain NUL", this.pos);
              else value += String.fromCharCode(byte);
              break;
            }
            case "u": {
              let code = 0;
              let digits = 0;
              const readHex = () => {
                const ch = this.peek(0);
                if (ch >= "0" && ch <= "9") return ch.charCodeAt(0) - 48;
                if (ch >= "a" && ch <= "f") return ch.charCodeAt(0) - 87;
                if (ch >= "A" && ch <= "F") return ch.charCodeAt(0) - 55;
                return -1;
              };
              if (this.peek(0) === "{") {
                this.advance();
                let ok = true;
                while (!this.atEnd() && this.peek(0) !== "}") {
                  const v = readHex();
                  if (v < 0 || ++digits > 6) { ok = false; break; }
                  code = code * 16 + v;
                  this.advance();
                }
                if (!ok || this.atEnd() || this.peek(0) !== "}" || digits === 0) {
                  this.error(start, "E0106", "invalid unicode escape", this.pos);
                  break;
                }
                this.advance();
              } else {
                let ok = true;
                for (let i = 0; i < 4; i += 1) {
                  const v = readHex();
                  if (v < 0) { ok = false; break; }
                  code = code * 16 + v;
                  this.advance();
                }
                if (!ok) { this.error(start, "E0106", "invalid unicode escape", this.pos); break; }
              }
              if (code > 0x10FFFF || (code >= 0xD800 && code <= 0xDFFF)) {
                this.error(start, "E0106", "invalid unicode scalar value", this.pos);
                break;
              }
              if (code === 0) {
                this.error(start, "E0105", "string literal cannot contain NUL", this.pos);
                break;
              }
              value += String.fromCodePoint(code);
              break;
            }
            default:
              this.error(start, "E0106", "invalid string escape", this.pos);
              break;
          }
        } else {
          value += c;
        }
      }
      if (!closed && !reported) {
        this.error(start, "E0104", "unterminated string literal", this.pos);
      }
      return {
        kind: "string",
        text: this.source.slice(startPos, this.pos),
        value,
        start: startPos,
        end: this.pos,
        line: start.line,
        col: start.col,
      };
    }

    lex() {
      const tokens = [];
      for (;;) {
        this.skipSpaceAndComments();
        if (this.atEnd()) {
          tokens.push({
            kind: "eof",
            text: "",
            value: null,
            start: this.pos,
            end: this.pos,
            line: this.line,
            col: this.col,
          });
          break;
        }
        const c = this.peek();
        if (isAlphaChar(c) || c === "_") {
          tokens.push(this.lexIdentifierOrKeyword());
          continue;
        }
        if (isDigitChar(c)) {
          tokens.push(this.lexNumber());
          continue;
        }
        if (c === '"') {
          tokens.push(this.lexString());
          continue;
        }

        const start = this.loc();
        const three = c + this.peek(1) + this.peek(2);
        if (THREE_CHAR_OPS.has(three)) {
          this.advance();
          this.advance();
          this.advance();
          tokens.push({
            kind: three,
            text: three,
            value: null,
            start: start.offset,
            end: this.pos,
            line: start.line,
            col: start.col,
          });
          continue;
        }
        const two = c + this.peek(1);
        if (TWO_CHAR_OPS.has(two)) {
          this.advance();
          this.advance();
          tokens.push({
            kind: two,
            text: two,
            value: null,
            start: start.offset,
            end: this.pos,
            line: start.line,
            col: start.col,
          });
          continue;
        }
        if (ONE_CHAR_OPS.has(c)) {
          this.advance();
          tokens.push({
            kind: c,
            text: c,
            value: null,
            start: start.offset,
            end: this.pos,
            line: start.line,
            col: start.col,
          });
          continue;
        }
        this.error(start, "E0100", `unexpected character '${c}'`, start.offset + 1);
        this.advance();
      }
      return tokens;
    }
  }

  function lex(source) {
    const lexer = new Lexer(source);
    const tokens = lexer.lex();
    return { tokens, diagnostics: lexer.diagnostics };
  }

  // ---- parser ------------------------------------------------------------

  const ASSIGN_OPS = new Set(["=", "+=", "-=", "*=", "/=", "%=", "&=", "|=", "^=", "<<=", ">>="]);
  const BINARY_PRECEDENCE = new Map([
    ["||", 1],
    ["&&", 2],
    ["|", 3],
    ["^", 4],
    ["&", 5],
    ["==", 6], ["!=", 6],
    ["<", 7], ["<=", 7], [">", 7], [">=", 7],
    ["<<", 8], [">>", 8],
    ["+", 9], ["-", 9],
    ["*", 10], ["/", 10], ["%", 10],
  ]);
  const UNSUPPORTED_ITEM_KINDS = new Set(["struct", "enum", "interface", "impl"]);

  class Parser {
    constructor(tokens, diagnostics, options = {}) {
      this.tokens = tokens;
      this.diagnostics = diagnostics || [];
      this.index = 0;
      this.lastToken = null;
      this.path = options.path == null ? null : options.path;
      this.sourceLength = options.sourceLength || 0;
    }

    peek(ahead = 0) {
      const i = this.index + ahead;
      return i < this.tokens.length ? this.tokens[i] : this.tokens[this.tokens.length - 1];
    }

    advance() {
      const tok = this.peek();
      if (this.index + 1 < this.tokens.length) this.index += 1;
      this.lastToken = tok;
      return tok;
    }

    at(kind) {
      return this.peek().kind === kind;
    }

    match(kind) {
      if (!this.at(kind)) return false;
      this.advance();
      return true;
    }

    atEnd() {
      return this.at("eof");
    }

    prevEnd() {
      return this.lastToken ? this.lastToken.end : 0;
    }

    endAtLeast(start) {
      const end = this.prevEnd();
      return end >= start ? end : start;
    }

    errorAt(tok, code, message) {
      this.diagnostics.push(makeDiag(code, message, tokenLoc(tok), tok.end == null ? tok.start : tok.end));
    }

    errorHere(code, message) {
      this.errorAt(this.peek(), code, message);
    }

    expect(kind, what) {
      if (this.at(kind)) return this.advance();
      const tok = this.peek();
      this.errorHere("E0200", "expected " + what);
      return {
        kind,
        text: "",
        value: null,
        start: tok.start,
        end: tok.start,
        line: tok.line,
        col: tok.col,
        synthetic: true,
      };
    }

    parseQualifiedName() {
      if (!this.at("ident")) {
        this.errorHere("E0202", "expected identifier");
        return { name: "", startTok: null, endTok: null };
      }
      let tok = this.advance();
      const startTok = tok;
      let endTok = tok;
      let name = tok.text;
      while (this.match(".")) {
        if (!this.at("ident")) {
          this.errorHere("E0202", "expected identifier after '.'");
          break;
        }
        tok = this.advance();
        name += "." + tok.text;
        endTok = tok;
      }
      return { name, startTok, endTok };
    }

    parseTypeInfo() {
      if (!this.at("ident")) {
        this.errorHere("E0203", "expected type name");
        const tok = this.peek();
        return { type: "error", start: tok.start, end: tok.start };
      }
      const tok = this.advance();
      switch (tok.text) {
        case "i32": return { type: "i32", start: tok.start, end: tok.end };
        case "f32": return { type: "f32", start: tok.start, end: tok.end };
        case "f64": return { type: "f64", start: tok.start, end: tok.end };
        case "i64":
        case "isize": return { type: "i64", start: tok.start, end: tok.end };
        case "u32": return { type: "u32", start: tok.start, end: tok.end };
        case "u64":
        case "usize": return { type: "u64", start: tok.start, end: tok.end };
        case "bool": return { type: "bool", start: tok.start, end: tok.end };
        case "void": return { type: "void", start: tok.start, end: tok.end };
        case "str": return { type: "str", start: tok.start, end: tok.end };
        case "buffer": return { type: "buffer", start: tok.start, end: tok.end };
        case "string":
          this.errorAt(tok, "E0204", "type 'string' is not supported in this compiler slice");
          return { type: "error", start: tok.start, end: tok.end };
        default:
          this.errorAt(tok, "E0205", `unknown type '${tok.text}'`);
          return { type: "error", start: tok.start, end: tok.end };
      }
    }

    parseMode() {
      if (this.match("in")) return "in";
      if (this.match("ref")) return "ref";
      return "value";
    }

    parseLibrary() {
      const tok = this.expect("string", "library filename");
      const name = typeof tok.value === "string" ? tok.value : "";
      const valid = name.length > 0 && name !== "." && name !== ".." && /^[A-Za-z0-9.+_-]+$/.test(name);
      if (!valid) this.errorAt(tok, "E0212", "invalid native library filename");
      return name;
    }

    skipUnsupportedItem() {
      const tok = this.peek();
      this.errorAt(tok, "E0210", `'${tok.text}' items are not supported in this compiler slice`);
      if (!this.atEnd()) this.advance();
      let depth = 0;
      while (!this.atEnd()) {
        const k = this.peek().kind;
        if (depth === 0 && (k === "public" || k === "private" || k === "namespace" ||
            k === "using" || k === "struct" || k === "enum" || k === "interface" || k === "impl")) {
          break;
        }
        if (k === "{") {
          depth += 1;
          this.advance();
          continue;
        }
        if (k === "}") {
          this.advance();
          if (depth > 0) depth -= 1;
          if (depth === 0) break;
          continue;
        }
        if (depth === 0 && k === ";") {
          this.advance();
          break;
        }
        this.advance();
      }
    }

    parseFunction(isPublic, isExport, startTok) {
      const declTok = startTok || this.peek();
      const declLoc = tokenLoc(declTok);
      const fn = {
        kind: "function",
        name: "",
        namespaceName: "",
        usings: [],
        isPublic: !!isPublic,
        isExport: !!isExport,
        isUnsafe: false,
        isExternal: false,
        externalLibs: { linux: null, windows: null },
        returnType: "error",
        params: [],
        body: null,
        loc: declLoc,
        start: declTok.start,
        end: declTok.start,
        nameStart: declTok.start,
        nameEnd: declTok.start,
        filePath: this.path,
        openPath: this.path,
      };

      fn.isUnsafe = this.match("unsafe");
      const external = this.match("extern");
      if (external) {
        fn.isExternal = true;
        this.expect("(", "'(' after 'extern'");
        const linux = this.parseLibrary();
        this.expect(",", "',' between library filenames");
        const windows = this.parseLibrary();
        this.expect(")", "')' after library filenames");
        fn.externalLibs = { linux, windows };
      }

      fn.returnType = this.parseTypeInfo().type;
      const nameTok = this.expect("ident", "function name");
      fn.name = nameTok.text;
      fn.nameStart = nameTok.start;
      fn.nameEnd = nameTok.end;

      this.expect("(", "'(' after function name");
      if (!this.at(")") && !this.atEnd()) {
        for (;;) {
          const paramStartTok = this.peek();
          const mode = this.parseMode();
          const typeInfo = this.parseTypeInfo();
          const pn = this.expect("ident", "parameter name");
          const paramEnd = pn.synthetic ? Math.max(typeInfo.end, this.prevEnd()) : pn.end;
          fn.params.push({
            name: pn.text,
            type: typeInfo.type,
            mode,
            loc: tokenLoc(paramStartTok),
            start: paramStartTok.start,
            end: paramEnd,
          });
          if (this.match(",")) {
            if (this.at(")")) break;
            continue;
          }
          break;
        }
      }
      this.expect(")", "')' after parameter list");

      if (external) {
        this.expect(";", "';' after external declaration");
        fn.body = null;
        fn.end = this.endAtLeast(fn.start);
      } else if (this.match("=>")) {
        const exprStartTok = this.peek();
        const exprStartLoc = tokenLoc(exprStartTok);
        const expr = this.parseExpr();
        const ret = {
          kind: "return",
          loc: exprStartLoc,
          start: exprStartTok.start,
          end: expr.end,
          expr,
        };
        this.expect(";", "';' after expression-bodied function");
        ret.end = this.endAtLeast(ret.start);
        fn.body = {
          kind: "block",
          stmts: [ret],
          unsafeBlock: false,
          loc: copyLoc(fn.loc),
          start: fn.start,
          end: ret.end,
        };
        fn.end = fn.body.end;
      } else {
        fn.body = this.parseBlock();
        fn.end = fn.body.end;
      }
      return fn;
    }

    parseBlock() {
      const openTok = this.peek();
      const block = {
        kind: "block",
        stmts: [],
        unsafeBlock: false,
        loc: tokenLoc(openTok),
        start: openTok.start,
        end: openTok.start,
      };
      if (!this.match("{")) {
        this.errorHere("E0220", "expected '{'");
        block.end = this.endAtLeast(block.start);
        return block;
      }
      while (!this.atEnd() && !this.at("}")) {
        const before = this.index;
        const stmt = this.parseStatement();
        if (stmt) block.stmts.push(stmt);
        if (this.index === before) this.advance();
      }
      if (!this.at("}")) {
        this.errorHere("E0221", "expected '}'");
        block.end = this.endAtLeast(block.start);
      } else {
        const closeTok = this.advance();
        block.end = closeTok.end;
      }
      return block;
    }

    parseVarDecl(isMut, startTok) {
      const declTok = startTok || this.peek();
      const typeInfo = this.parseTypeInfo();
      const nameTok = this.expect("ident", "variable name");
      this.expect("=", "'=' in variable declaration");
      const expr = this.parseExpr();
      this.expect(";", "';' after variable declaration");
      return {
        kind: "var",
        name: nameTok.text,
        declaredType: typeInfo.type,
        isMut: !!isMut,
        expr,
        nameStart: nameTok.start,
        nameEnd: nameTok.end,
        loc: tokenLoc(declTok),
        start: declTok.start,
        end: this.endAtLeast(declTok.start),
      };
    }

    parseStatement() {
      if (this.at("{")) return this.parseBlock();
      if (this.at("unsafe")) {
        const kw = this.advance();
        const block = this.parseBlock();
        block.unsafeBlock = true;
        block.loc = tokenLoc(kw);
        block.start = kw.start;
        return block;
      }
      if (this.at("if")) {
        const kw = this.advance();
        const s = {
          kind: "if",
          cond: null,
          thenBranch: null,
          elseBranch: null,
          loc: tokenLoc(kw),
          start: kw.start,
          end: kw.end,
        };
        this.expect("(", "'(' after 'if'");
        s.cond = this.parseExpr();
        this.expect(")", "')' after if condition");
        s.thenBranch = this.parseStatement();
        if (this.match("else")) s.elseBranch = this.parseStatement();
        s.end = s.elseBranch
          ? s.elseBranch.end
          : s.thenBranch
            ? s.thenBranch.end
            : this.endAtLeast(s.start);
        return s;
      }
      if (this.at("while")) {
        const kw = this.advance();
        const s = {
          kind: "while",
          cond: null,
          body: null,
          loc: tokenLoc(kw),
          start: kw.start,
          end: kw.end,
        };
        this.expect("(", "'(' after 'while'");
        s.cond = this.parseExpr();
        this.expect(")", "')' after while condition");
        s.body = this.parseStatement();
        s.end = s.body ? s.body.end : this.endAtLeast(s.start);
        return s;
      }
      if (this.at("break")) {
        const kw = this.advance();
        this.expect(";", "';' after 'break'");
        return { kind: "break", loc: tokenLoc(kw), start: kw.start, end: this.endAtLeast(kw.start) };
      }
      if (this.at("continue")) {
        const kw = this.advance();
        this.expect(";", "';' after 'continue'");
        return { kind: "continue", loc: tokenLoc(kw), start: kw.start, end: this.endAtLeast(kw.start) };
      }
      if (this.at("return")) {
        const kw = this.advance();
        const s = { kind: "return", loc: tokenLoc(kw), start: kw.start, end: kw.end, expr: null };
        if (!this.match(";")) {
          s.expr = this.parseExpr();
          this.expect(";", "';' after return");
        }
        s.end = this.endAtLeast(kw.start);
        return s;
      }
      if (this.at("mut")) {
        const kw = this.advance();
        return this.parseVarDecl(true, kw);
      }
      if (UNSUPPORTED_ITEM_KINDS.has(this.peek().kind)) {
        const tok = this.peek();
        this.skipUnsupportedItem();
        return {
          kind: "block",
          stmts: [],
          unsafeBlock: false,
          loc: tokenLoc(tok),
          start: tok.start,
          end: this.endAtLeast(tok.start),
        };
      }
      if (this.at("ident") && this.peek(1).kind === "ident") {
        return this.parseVarDecl(false, null);
      }
      const startTok = this.peek();
      const expr = this.parseExpr();
      this.expect(";", "';' after expression");
      return {
        kind: "expr",
        expr,
        loc: tokenLoc(startTok),
        start: startTok.start,
        end: this.endAtLeast(startTok.start),
      };
    }

    parseExpr() {
      return this.parseAssignment();
    }

    parseAssignment() {
      const lhs = this.parseTernary();
      if (ASSIGN_OPS.has(this.peek().kind)) {
        const op = this.advance();
        const rhs = this.parseAssignment();
        return {
          kind: "assign",
          op: op.kind,
          a: lhs,
          b: rhs,
          loc: tokenLoc(op),
          start: lhs.start,
          end: rhs.end,
        };
      }
      return lhs;
    }

    parseTernary() {
      const cond = this.parseBinary(1);
      if (this.match("?")) {
        const thenExpr = this.parseExpr();
        this.expect(":", "':' in conditional expression");
        const elseExpr = this.parseAssignment();
        return {
          kind: "ternary",
          cond,
          then: thenExpr,
          else: elseExpr,
          loc: copyLoc(cond.loc),
          start: cond.start,
          end: elseExpr.end,
        };
      }
      return cond;
    }

    parseBinary(minPrec) {
      let left = this.parseUnary();
      for (;;) {
        const prec = BINARY_PRECEDENCE.get(this.peek().kind) || 0;
        if (prec === 0 || prec < minPrec) break;
        const op = this.advance();
        const right = this.parseBinary(prec + 1);
        left = {
          kind: "binary",
          op: op.kind,
          a: left,
          b: right,
          loc: tokenLoc(op),
          start: left.start,
          end: right.end,
        };
      }
      return left;
    }

    parseUnary() {
      const k = this.peek().kind;
      if (k === "-" || k === "+" || k === "!" || k === "~") {
        const op = this.advance();
        const a = this.parseUnary();
        return {
          kind: "unary",
          op: op.kind,
          a,
          loc: tokenLoc(op),
          start: op.start,
          end: a.end,
        };
      }
      let operand = this.parsePrimary();
      while (this.at("[") || this.at("as")) {
        const op = this.advance();
        if (op.kind === "[") {
          const start = operand.start;
          const b = this.parseExpr();
          this.expect("]", "']' after index");
          operand = {
            kind: "index",
            a: operand,
            b,
            loc: tokenLoc(op),
            start,
            end: this.endAtLeast(start),
          };
        } else {
          const start = operand.start;
          const typeInfo = this.parseTypeInfo();
          operand = {
            kind: "cast",
            a: operand,
            targetType: typeInfo.type,
            loc: tokenLoc(op),
            start,
            end: Math.max(typeInfo.end, operand.end),
          };
        }
      }
      return operand;
    }

    parseCall(name, loc, startTok, endNameTok) {
      this.expect("(", "'('");
      const call = {
        kind: "call",
        name,
        args: [],
        loc,
        start: startTok.start,
        end: 0,
        nameStart: startTok.start,
        nameEnd: endNameTok.end,
      };
      if (!this.at(")") && !this.atEnd()) {
        for (;;) {
          const mode = this.parseMode();
          const arg = this.parseExpr();
          arg.mode = mode;
          call.args.push(arg);
          if (this.match(",")) {
            if (this.at(")")) break;
            continue;
          }
          break;
        }
      }
      this.expect(")", "')' after arguments");
      call.end = this.endAtLeast(call.start);
      return call;
    }

    parsePrimary() {
      if (this.at("float")) {
        const tok = this.advance();
        return {
          kind: "float",
          value: typeof tok.value === "number" ? tok.value : 0,
          loc: tokenLoc(tok),
          start: tok.start,
          end: tok.end,
        };
      }
      if (this.at("int")) {
        const tok = this.advance();
        return {
          kind: "int",
          value: typeof tok.value === "bigint" ? tok.value : 0n,
          loc: tokenLoc(tok),
          start: tok.start,
          end: tok.end,
        };
      }
      if (this.at("true") || this.at("false")) {
        const tok = this.advance();
        return {
          kind: "bool",
          value: tok.kind === "true",
          loc: tokenLoc(tok),
          start: tok.start,
          end: tok.end,
        };
      }
      if (this.at("ident")) {
        const startTok = this.peek();
        const loc = tokenLoc(startTok);
        const qn = this.parseQualifiedName();
        const endNameTok = qn.endTok || startTok;
        if (this.at("(")) return this.parseCall(qn.name, loc, startTok, endNameTok);
        if (qn.name.includes(".")) this.errorHere("E0200", "expected '(' after qualified name");
        return {
          kind: "var",
          name: qn.name,
          nameStart: startTok.start,
          nameEnd: endNameTok.end,
          loc,
          start: startTok.start,
          end: endNameTok.end,
        };
      }
      if (this.at("string")) {
        const tok = this.advance();
        return {
          kind: "string",
          value: typeof tok.value === "string" ? tok.value : "",
          loc: tokenLoc(tok),
          start: tok.start,
          end: tok.end,
        };
      }
      if (this.match("(")) {
        const expr = this.parseExpr();
        this.expect(")", "')'");
        return expr;
      }

      const tok = this.peek();
      const loc = tokenLoc(tok);
      this.errorHere("E0201", "expected expression");
      let end = tok.start;
      if (!this.atEnd() && tok.kind !== ";" && tok.kind !== ")" && tok.kind !== "}" &&
          tok.kind !== "," && tok.kind !== ":") {
        const advanced = this.advance();
        end = advanced.end;
      }
      return { kind: "int", value: 0n, loc, start: tok.start, end };
    }

    parse() {
      const program = {
        kind: "program",
        namespaceName: "",
        namespaceLoc: null,
        usings: [],
        functions: [],
        diagnostics: this.diagnostics,
        path: this.path,
        loc: { line: 1, col: 1, offset: 0 },
        start: 0,
        end: this.sourceLength,
      };

      while (!this.atEnd()) {
        const before = this.index;

        if (this.at("namespace")) {
          const kw = this.advance();
          if (program.namespaceName !== "") this.errorHere("E0207", "duplicate namespace declaration");
          if (!program.namespaceLoc) program.namespaceLoc = tokenLoc(kw);
          const qn = this.parseQualifiedName();
          program.namespaceName = qn.name;
          this.expect(";", "';' after namespace declaration");
          continue;
        }
        if (this.at("using")) {
          const kw = this.advance();
          const qn = this.parseQualifiedName();
          this.expect(";", "';' after using directive");
          program.usings.push({
            name: qn.name,
            loc: tokenLoc(kw),
            start: kw.start,
            end: this.endAtLeast(kw.start),
          });
          continue;
        }

        let isPublic = false;
        let isExport = false;
        let firstModifier = null;
        for (;;) {
          const kind = this.peek().kind;
          if (kind === "public") {
            if (!firstModifier) firstModifier = this.peek();
            this.advance();
            isPublic = true;
          } else if (kind === "private") {
            if (!firstModifier) firstModifier = this.peek();
            this.advance();
            isPublic = false;
          } else if (kind === "export") {
            if (!firstModifier) firstModifier = this.peek();
            this.advance();
            isExport = true;
          } else if (kind === "static") {
            if (!firstModifier) firstModifier = this.peek();
            this.advance();
          } else {
            break;
          }
        }

        if (UNSUPPORTED_ITEM_KINDS.has(this.peek().kind)) {
          this.skipUnsupportedItem();
          continue;
        }

        const fn = this.parseFunction(isPublic, isExport, firstModifier);
        program.functions.push(fn);
        if (this.index === before) this.advance();
      }

      for (const fn of program.functions) {
        fn.namespaceName = program.namespaceName;
        fn.usings = program.usings.map((u) => u.name);
        fn.filePath = this.path;
        fn.openPath = this.path;
      }
      return program;
    }
  }

  function parse(source, path = null) {
    const text = typeof source === "string" ? source : String(source == null ? "" : source);
    const lexer = new Lexer(text);
    const tokens = lexer.lex();
    const parser = new Parser(tokens, lexer.diagnostics, { path: path == null ? null : path, sourceLength: text.length });
    return parser.parse();
  }

  const parseProgram = parse;

  /**
   * parseExpression(text) -> { expr, diagnostics }
   * Parses one expression, optionally followed by a single trailing semicolon.
   * Never throws on syntax errors; check diagnostics.length === 0 before using expr.
   * Offsets are relative to text, lines/cols are 1-based. On failure expr is still a
   * best-effort node (usually an int literal 0) alongside the diagnostics.
   */
  function parseExpression(text) {
    const source = typeof text === "string" ? text : String(text == null ? "" : text);
    const lexer = new Lexer(source);
    const tokens = lexer.lex();
    const parser = new Parser(tokens, lexer.diagnostics, { path: null, sourceLength: source.length });
    const expr = parser.parseExpr();
    if (parser.at(";")) parser.advance();
    if (!parser.atEnd()) parser.errorHere("E0206", "unexpected token after expression");
    return { expr, diagnostics: lexer.diagnostics };
  }

  // ---- AST helpers -------------------------------------------------------

  function collectExecutableLines(program) {
    const lines = new Set();
    const visitStmt = (stmt) => {
      if (!stmt) return;
      if (stmt.kind === "block") {
        for (const inner of stmt.stmts || []) visitStmt(inner);
        return;
      }
      if (stmt.loc && Number.isFinite(stmt.loc.line)) lines.add(stmt.loc.line);
      if (stmt.kind === "if") {
        visitStmt(stmt.thenBranch);
        visitStmt(stmt.elseBranch);
      } else if (stmt.kind === "while") {
        visitStmt(stmt.body);
      }
    };
    const functions = program && program.kind === "program"
      ? program.functions || []
      : program && program.kind === "function"
        ? [program]
        : [];
    for (const fn of functions) {
      if (fn.loc && Number.isFinite(fn.loc.line)) lines.add(fn.loc.line);
      if (fn.body) visitStmt(fn.body);
    }
    return Array.from(lines).sort((a, b) => a - b);
  }

  function walkStatements(root, visit) {
    if (!root || typeof visit !== "function") return;
    const walk = (stmt) => {
      if (!stmt) return;
      visit(stmt);
      if (stmt.kind === "block") {
        for (const inner of stmt.stmts || []) walk(inner);
      } else if (stmt.kind === "if") {
        walk(stmt.thenBranch);
        walk(stmt.elseBranch);
      } else if (stmt.kind === "while") {
        walk(stmt.body);
      }
    };
    if (root.kind === "program") {
      for (const fn of root.functions || []) walk(fn.body);
    } else if (root.kind === "function") {
      walk(root.body);
    } else {
      walk(root);
    }
  }

  function walkFunctions(program, visit) {
    if (!program || typeof visit !== "function") return;
    for (const fn of program.functions || []) visit(fn);
  }

  function walkExpr(expr, visit) {
    if (!expr || typeof visit !== "function") return;
    visit(expr);
    switch (expr.kind) {
      case "unary":
      case "cast":
        walkExpr(expr.a, visit);
        break;
      case "binary":
      case "assign":
      case "index":
        walkExpr(expr.a, visit);
        walkExpr(expr.b, visit);
        break;
      case "call":
        for (const arg of expr.args || []) walkExpr(arg, visit);
        break;
      case "ternary":
        walkExpr(expr.cond, visit);
        walkExpr(expr.then, visit);
        walkExpr(expr.else, visit);
        break;
      default:
        break;
    }
  }

  function qualifiedFunctionName(fn) {
    if (!fn) return "";
    return fn.namespaceName ? `${fn.namespaceName}.${fn.name}` : fn.name;
  }

  function formatFunctionSignature(fn) {
    if (!fn) return "";
    const params = (fn.params || [])
      .map((p) => (p.mode === "in" ? `in ${p.type} ${p.name}` : p.mode === "ref" ? `ref ${p.type} ${p.name}` : `${p.type} ${p.name}`))
      .join(", ");
    return `${fn.returnType} ${fn.name}(${params})`;
  }

  return {
    Lexer, lex, Parser,
    parse, parseProgram, parseExpression,
    normalizeType, parseTypeName,
    INTEGER_TYPES, FLOAT_TYPES, NUMERIC_TYPES, SIGNED_TYPES, TYPE_ALIASES,
    isInteger, isFloat, isNumeric, isSigned, typeBits, typeName, wrapInt, castValue,
    isUntypedNumericExpr, formatSourceLoc,
    collectExecutableLines, walkStatements, walkFunctions, walkExpr,
    qualifiedFunctionName, functionKey: qualifiedFunctionName, formatFunctionSignature,
  };
})();
