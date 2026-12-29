const NifeFormatter = (() => {
  "use strict";

  const BINARY_SPACED = new Set([
    "=", "+=", "-=", "*=", "/=", "%=", "&=", "|=", "^=", "<<=", ">>=",
    "+", "-", "*", "/", "%", "&", "|", "^",
    "&&", "||", "==", "!=", "<", "<=", ">", ">=", "<<", ">>",
    "as", "=>", "->", "?",
  ]);
  const NO_SPACE_BEFORE = new Set([",", ";", ")", "]", ".", "::"]);
  const PAREN_SPACE_KEYWORDS = new Set([
    "if", "else", "while", "for", "match", "switch", "catch", "return",
    "in", "ref", "mut", "as", "public", "private", "protected", "internal",
    "export", "static", "unsafe", "const", "delegate", "struct", "enum",
    "interface", "impl", "namespace", "using", "break", "continue",
    "operator", "this", "true", "false", "where", "is", "new", "do",
    "loop", "try",
  ]);
  const TYPEISH_BUILTINS = new Set([
    "i8", "i16", "i32", "i64", "u8", "u16", "u32", "u64", "f32", "f64",
    "bool", "str", "buffer", "string", "void", "isize", "usize", "char",
    "any",
  ]);
  const GENERIC_PREV_REJECT = new Set([
    "namespace", "using", "public", "private", "export", "static", "extern",
    "unsafe", "struct", "enum", "interface", "in", "ref", "mut", "this",
    "as", "match", "if", "else", "while", "for", "break", "continue",
    "return", "true", "false", "delegate", "const", "operator", "void",
  ]);
  const GENERIC_CONTENT_REJECT = new Set([
    "namespace", "using", "public", "private", "export", "static", "extern",
    "unsafe", "struct", "enum", "interface", "impl", "in", "ref", "mut",
    "as", "if", "else", "while", "for", "break", "continue", "return",
    "true", "false", "this", "delegate", "const", "operator", "void",
  ]);
  const BLOCK_PREV_KEYWORDS = new Set([
    "else", "unsafe", "do", "try", "catch", "finally", "match", "if",
    "while", "for", "switch", "loop", "struct", "enum", "interface",
    "impl", "namespace", "class", "trait",
  ]);
  const HEADER_KEYWORDS = new Set([
    "struct", "enum", "interface", "impl", "namespace", "class", "trait",
    "match",
  ]);
  const UNARY_PREFIX_KEYWORDS = new Set([
    "return", "in", "ref", "as", "else", "mut", "if", "while", "match",
  ]);
  const MULTI_OPERATORS = [
    "<<=", ">>=",
    "::", "=>", "->", "==", "!=", "<=", ">=", "&&", "||",
    "+=", "-=", "*=", "/=", "%=", "&=", "|=", "^=", "<<", ">>",
  ];
  const SINGLE_PUNCT = new Set("(){}[],;:.?+-*/%&|^!~<>=".split(""));

  function formatError(message) {
    const error = new Error(message);
    error.nifeFormatError = true;
    return error;
  }

  function normalizeOptions(options) {
    const opts = options && typeof options === "object" ? options : {};
    let indentSize = 4;
    if (typeof opts.indentSize === "number" && Number.isFinite(opts.indentSize) && opts.indentSize >= 0) {
      indentSize = Math.trunc(opts.indentSize);
    }
    const eol = opts.eol === "\r\n" ? "\r\n" : "\n";
    return { indentSize, eol };
  }

  function isCodeToken(token) {
    return token.type === "ident" || token.type === "number" || token.type === "string" || token.type === "char" || token.type === "punct";
  }

  function isCommentToken(token) {
    return token.type === "line-comment" || token.type === "block-comment";
  }

  function lex(source) {
    const tokens = [];
    const n = source.length;
    let i = 0;
    let pendingNewlines = 0;

    function addToken(type, text, ownLine) {
      const token = {
        type,
        text,
        newlinesBefore: pendingNewlines,
        ownLine: !!ownLine,
      };
      tokens.push(token);
      pendingNewlines = 0;
      return token;
    }

    function lineStartBefore(pos) {
      const nl = source.lastIndexOf("\n", pos - 1);
      return nl + 1;
    }

    function restOfLineWhitespace(pos) {
      const nl = source.indexOf("\n", pos);
      const end = nl === -1 ? n : nl;
      return /^[ \t]*$/.test(source.slice(pos, end));
    }

    function scanNumber(start) {
      let j = start;
      if (source[j] === "0" && (source[j + 1] === "x" || source[j + 1] === "X")) {
        j += 2;
        while (j < n && /[0-9A-Fa-f_]/.test(source[j])) j += 1;
        return j;
      }
      if (source[j] === "0" && (source[j + 1] === "b" || source[j + 1] === "B")) {
        j += 2;
        while (j < n && /[01_]/.test(source[j])) j += 1;
        return j;
      }
      while (j < n && /[0-9_]/.test(source[j])) j += 1;
      if (source[j] === "." && j + 1 < n && /[0-9]/.test(source[j + 1])) {
        j += 1;
        while (j < n && /[0-9_]/.test(source[j])) j += 1;
      }
      if (j < n && (source[j] === "e" || source[j] === "E")) {
        let k = j + 1;
        if (source[k] === "+" || source[k] === "-") k += 1;
        if (k < n && /[0-9]/.test(source[k])) {
          j = k;
          while (j < n && /[0-9_]/.test(source[j])) j += 1;
        }
      }
      return j;
    }

    while (i < n) {
      const ch = source[i];
      if (ch === " " || ch === "\t" || ch === "\n" || ch === "\r" || ch === "\f" || ch === "\v") {
        if (ch === "\n") pendingNewlines += 1;
        i += 1;
        continue;
      }

      const lineStart = lineStartBefore(i);
      const atLineStart = /^[ \t]*$/.test(source.slice(lineStart, i));

      if (atLineStart) {
        const nl = source.indexOf("\n", i);
        const lineEnd = nl === -1 ? n : nl;
        if (ch === "#" && source[i + 1] === "[") {
          const text = source.slice(i, lineEnd).trim();
          addToken("attribute", text, true);
          i = lineEnd;
          continue;
        }
        if (ch === "@") {
          const text = source.slice(i, lineEnd).trim();
          addToken("attribute", text, true);
          i = lineEnd;
          continue;
        }
        if (ch === "[") {
          const line = source.slice(i, lineEnd).trim();
          if (line.endsWith("]") && !line.includes(";") && !line.includes("{") && !line.includes("}")) {
            addToken("attribute", line, true);
            i = lineEnd;
            continue;
          }
        }
        const rawCandidate = (ch === "#") || (ch === "\\") || source.slice(i, lineEnd).trimEnd().endsWith("\\");
        if (rawCandidate) {
          let cursor = i;
          let text = "";
          while (true) {
            const lineNl = source.indexOf("\n", cursor);
            const currentEnd = lineNl === -1 ? n : lineNl;
            const line = source.slice(cursor, currentEnd);
            text = text ? text + "\n" + line : line;
            cursor = currentEnd;
            if (lineNl === -1) break;
            if (!line.trimEnd().endsWith("\\")) break;
            cursor = lineNl + 1;
            if (cursor >= n) break;
          }
          addToken("raw", text, true);
          i = cursor;
          continue;
        }
      }

      if (ch === '"') {
        let j = i + 1;
        let closed = false;
        while (j < n) {
          const c = source[j];
          if (c === "\\") {
            if (j + 1 >= n || source[j + 1] === "\n") throw formatError("Unterminated string literal");
            j += 2;
            continue;
          }
          if (c === '"') {
            j += 1;
            closed = true;
            break;
          }
          if (c === "\n") break;
          j += 1;
        }
        if (!closed) throw formatError("Unterminated string literal");
        addToken("string", source.slice(i, j), false);
        i = j;
        continue;
      }

      if (ch === "'") {
        let j = i + 1;
        let closed = false;
        while (j < n) {
          const c = source[j];
          if (c === "\\") {
            if (j + 1 >= n || source[j + 1] === "\n") throw formatError("Unterminated character literal");
            j += 2;
            continue;
          }
          if (c === "'") {
            j += 1;
            closed = true;
            break;
          }
          if (c === "\n") break;
          j += 1;
        }
        if (!closed) throw formatError("Unterminated character literal");
        addToken("char", source.slice(i, j), false);
        i = j;
        continue;
      }

      if (ch === "/" && source[i + 1] === "/") {
        const nl = source.indexOf("\n", i);
        const end = nl === -1 ? n : nl;
        addToken("line-comment", source.slice(i, end), atLineStart);
        i = end;
        continue;
      }

      if (ch === "/" && source[i + 1] === "*") {
        const close = source.indexOf("*/", i + 2);
        if (close === -1) throw formatError("Unterminated block comment");
        const end = close + 2;
        const ownLine = atLineStart && restOfLineWhitespace(end);
        addToken("block-comment", source.slice(i, end), ownLine);
        i = end;
        continue;
      }

      if (/[A-Za-z_]/.test(ch)) {
        let j = i + 1;
        while (j < n && /[A-Za-z0-9_]/.test(source[j])) j += 1;
        addToken("ident", source.slice(i, j), false);
        i = j;
        continue;
      }

      if (/[0-9]/.test(ch)) {
        const j = scanNumber(i);
        addToken("number", source.slice(i, j), false);
        i = j;
        continue;
      }

      let matchedOp = null;
      for (const op of MULTI_OPERATORS) {
        if (source.startsWith(op, i)) {
          matchedOp = op;
          break;
        }
      }
      if (matchedOp) {
        addToken("punct", matchedOp, false);
        i += matchedOp.length;
        continue;
      }

      if (SINGLE_PUNCT.has(ch)) {
        addToken("punct", ch, false);
        i += 1;
        continue;
      }

      throw formatError("Unsupported character '" + ch + "'");
    }

    return tokens;
  }

  function validateBalance(tokens) {
    const stack = [];
    const pairs = { ")": "(", "]": "[", "}": "{" };
    for (const token of tokens) {
      if (token.type !== "punct") continue;
      const text = token.text;
      if (text === "(" || text === "[" || text === "{") {
        stack.push(text);
      } else if (text === ")" || text === "]" || text === "}") {
        if (!stack.length) throw formatError("Unbalanced closing '" + text + "'");
        const open = stack.pop();
        if (open !== pairs[text]) throw formatError("Mismatched closing '" + text + "'");
      }
    }
    if (stack.length) throw formatError("Unbalanced opening '" + stack[stack.length - 1] + "'");
  }

  function isTypeishToken(token) {
    if (!token || token.type !== "ident") return false;
    if (TYPEISH_BUILTINS.has(token.text)) return true;
    const first = token.text[0];
    return (first >= "A" && first <= "Z") || token.text === "_";
  }

  function annotateTokens(tokens) {
    const codeIndices = [];
    for (let index = 0; index < tokens.length; index += 1) {
      if (isCodeToken(tokens[index])) codeIndices.push(index);
    }

    for (let k = 0; k < codeIndices.length; k += 1) {
      const token = tokens[codeIndices[k]];
      if (token.type === "ident" && token.text === "operator") {
        const nextIndex = codeIndices[k + 1];
        if (nextIndex !== undefined) {
          const next = tokens[nextIndex];
          if ((next.type === "ident" || next.type === "punct") && next.text !== "(" && next.text !== ")" && next.text !== "{" && next.text !== "}") {
            next.operatorName = true;
          }
        }
      }
    }

    function looksLikeGenericOpen(k) {
      const prevIndex = k > 0 ? codeIndices[k - 1] : undefined;
      if (prevIndex === undefined) return false;
      const prev = tokens[prevIndex];
      let turbofish = false;
      if (prev.type === "punct" && prev.text === "::") {
        turbofish = true;
      } else if (prev.type === "ident") {
        if (GENERIC_PREV_REJECT.has(prev.text) && prev.text !== "impl") return false;
      } else {
        return false;
      }
      let depth = 1;
      let bracketDepth = 0;
      let argStartPending = true;
      let seenContent = false;
      let closeFound = false;
      for (let p = k + 1; p < codeIndices.length; p += 1) {
        const token = tokens[codeIndices[p]];
        if (argStartPending) {
          if (!(token.type === "ident" && isTypeishToken(token)) && token.text !== "[") return false;
          argStartPending = false;
        }
        if (token.type === "string" || token.type === "char") return false;
        if (token.type === "number") {
          if (bracketDepth === 0) return false;
          seenContent = true;
          continue;
        }
        if (token.type === "ident") {
          if (GENERIC_CONTENT_REJECT.has(token.text)) return false;
          seenContent = true;
          continue;
        }
        const text = token.text;
        if (text === "(" || text === ")" || text === "{" || text === "}") return false;
        if (text === "[") {
          bracketDepth += 1;
          seenContent = true;
          continue;
        }
        if (text === "]") {
          if (bracketDepth === 0) return false;
          bracketDepth -= 1;
          seenContent = true;
          continue;
        }
        if (text === ";") {
          if (bracketDepth === 0) return false;
          seenContent = true;
          continue;
        }
        if (text === ",") {
          if (bracketDepth > 0 || !seenContent) return false;
          argStartPending = true;
          seenContent = false;
          continue;
        }
        if (text === ":") {
          if (bracketDepth > 0) return false;
          seenContent = true;
          continue;
        }
        if (text === "+") {
          if (bracketDepth > 0) return false;
          seenContent = true;
          continue;
        }
        if (text === "." || text === "::") {
          seenContent = true;
          continue;
        }
        if (text === "<") {
          depth += 1;
          seenContent = true;
          continue;
        }
        if (text === ">") {
          depth -= 1;
          if (depth === 0) {
            if (!seenContent) return false;
            closeFound = true;
            break;
          }
          seenContent = true;
          continue;
        }
        if (text === ">>") {
          if (depth >= 2) {
            depth -= 2;
            if (depth === 0) {
              if (!seenContent) return false;
              closeFound = true;
              break;
            }
            seenContent = true;
            continue;
          }
          return false;
        }
        return false;
      }
      if (!closeFound) return false;
      if (turbofish) return true;
      return true;
    }

    let genericDepth = 0;
    for (let k = 0; k < codeIndices.length; k += 1) {
      const token = tokens[codeIndices[k]];
      if (token.operatorName) continue;
      if (token.type !== "punct") continue;
      if (token.text === "<") {
        if (genericDepth > 0) {
          token.angleRole = "open";
          token.closeCount = 0;
          genericDepth += 1;
        } else if (looksLikeGenericOpen(k)) {
          token.angleRole = "open";
          token.closeCount = 0;
          genericDepth += 1;
        }
      } else if (token.text === ">") {
        if (genericDepth > 0) {
          token.angleRole = "close";
          token.closeCount = 1;
          genericDepth -= 1;
        }
      } else if (token.text === ">>") {
        if (genericDepth >= 2) {
          token.angleRole = "close";
          token.closeCount = 2;
          genericDepth -= 2;
        } else if (genericDepth === 1) {
          token.angleRole = "close";
          token.closeCount = 1;
          genericDepth = 0;
        }
      }
    }

    let delimiterDepth = 0;
    const pendingQuestion = [];
    for (let k = 0; k < codeIndices.length; k += 1) {
      const token = tokens[codeIndices[k]];
      if (token.type === "punct") {
        const text = token.text;
        if (text === "?" && !token.operatorName) {
          pendingQuestion.push(delimiterDepth);
        } else if (text === ":" && !token.operatorName) {
          if (pendingQuestion.length && pendingQuestion[pendingQuestion.length - 1] === delimiterDepth) {
            pendingQuestion.pop();
            token.ternaryColon = true;
          }
        } else if (text === ";") {
          pendingQuestion.length = 0;
        } else if (text === "(" || text === "[" || text === "{") {
          delimiterDepth += 1;
        } else if (text === ")" || text === "]" || text === "}") {
          if (delimiterDepth > 0) delimiterDepth -= 1;
          while (pendingQuestion.length && pendingQuestion[pendingQuestion.length - 1] > delimiterDepth) {
            pendingQuestion.pop();
          }
        }
      }
    }

    for (let k = 0; k < codeIndices.length; k += 1) {
      const token = tokens[codeIndices[k]];
      if (token.type !== "ident" || token.text !== "interface") continue;
      let angleDepth = 0;
      let parenDepth = 0;
      let bracketDepth = 0;
      for (let p = k + 1; p < codeIndices.length; p += 1) {
        const current = tokens[codeIndices[p]];
        if (current.type === "punct") {
          if (current.text === "{" || current.text === "}") break;
          if (current.text === ";") break;
          if (current.angleRole === "open") angleDepth += 1;
          else if (current.angleRole === "close") angleDepth = Math.max(0, angleDepth - (current.closeCount || 1));
          else if (current.text === "(") parenDepth += 1;
          else if (current.text === ")") parenDepth = Math.max(0, parenDepth - 1);
          else if (current.text === "[") bracketDepth += 1;
          else if (current.text === "]") bracketDepth = Math.max(0, bracketDepth - 1);
          else if (current.text === ":" && angleDepth === 0 && parenDepth === 0 && bracketDepth === 0 && !current.ternaryColon) {
            current.interfaceColon = true;
          }
        }
      }
    }

    let prev = null;
    for (let k = 0; k < codeIndices.length; k += 1) {
      const token = tokens[codeIndices[k]];
      if (token.operatorName) {
        prev = token;
        continue;
      }
      const text = token.text;
      if (text === "!" || text === "~") {
        token.unary = true;
      } else if (text === "-" || text === "+" || text === "&" || text === "*") {
        if (!prev) {
          token.unary = true;
        } else if (prev.unary) {
          token.unary = true;
        } else if (prev.angleRole === "close") {
          token.unary = false;
        } else if (prev.angleRole === "open") {
          token.unary = true;
        } else if (prev.type === "punct" && (prev.text === "(" || prev.text === "[" || prev.text === "{" || prev.text === "," || prev.text === ";" || prev.text === ":" || prev.text === "?" || BINARY_SPACED.has(prev.text) || prev.text === "=>" || prev.text === "->")) {
          token.unary = true;
        } else if (prev.type === "ident" && UNARY_PREFIX_KEYWORDS.has(prev.text)) {
          token.unary = true;
        } else {
          token.unary = false;
        }
      } else {
        token.unary = false;
      }
      prev = token;
    }
  }

  function computeForcedBlankIndex(tokens) {
    let i = 0;
    let sawPreamble = false;
    let pendingStart = -1;
    while (i < tokens.length) {
      const token = tokens[i];
      if (isCommentToken(token)) {
        if (token.ownLine && pendingStart === -1) pendingStart = i;
        i += 1;
        continue;
      }
      if (token.type === "attribute") {
        if (pendingStart === -1) pendingStart = i;
        i += 1;
        continue;
      }
      if (token.type === "raw") {
        if (sawPreamble) return pendingStart === -1 ? i : pendingStart;
        i += 1;
        continue;
      }
      if (token.type === "ident" && (token.text === "namespace" || token.text === "using")) {
        let j = i + 1;
        let depth = 0;
        let ok = false;
        let invalid = false;
        while (j < tokens.length) {
          const current = tokens[j];
          if (isCommentToken(current)) {
            j += 1;
            continue;
          }
          if (current.type === "attribute" || current.type === "raw") {
            invalid = true;
            break;
          }
          if (current.type === "punct") {
            const text = current.text;
            if (text === "(" || text === "[" || text === "{") depth += 1;
            else if (text === ")" || text === "]" || text === "}") {
              if (depth === 0) {
                invalid = true;
                break;
              }
              depth -= 1;
            } else if (text === ";" && depth === 0) {
              ok = true;
              break;
            }
          }
          j += 1;
        }
        if (ok && !invalid) {
          sawPreamble = true;
          i = j + 1;
          pendingStart = -1;
          continue;
        }
        if (sawPreamble) return pendingStart === -1 ? i : pendingStart;
        return -1;
      }
      if (sawPreamble) return pendingStart === -1 ? i : pendingStart;
      return -1;
    }
    return -1;
  }

  function formatSource(tokens, forcedBlankIndex, settings) {
    const lines = [];
    let current = "";
    let lineStarted = false;
    let indentLevel = 0;
    let lastToken = null;
    let angleDepth = 0;
    let deferredBreakAfterComment = false;
    let blockCloseCommentPending = false;
    let blockCloseCommentBreak = false;

    function indentText(level) {
      return " ".repeat(level * settings.indentSize);
    }

    function ensureLine() {
      if (!lineStarted) {
        current = indentText(indentLevel);
        lineStarted = true;
      }
    }

    function appendRaw(text) {
      ensureLine();
      current += text;
    }

    function breakLine() {
      if (lineStarted) {
        lines.push(current);
        current = "";
        lineStarted = false;
      }
      lastToken = null;
    }

    function maybeBlank(token, index) {
      if (lineStarted) return;
      const forced = index === forcedBlankIndex;
      const wants = forced || token.newlinesBefore >= 2;
      if (!wants) return;
      if (!lines.length) return;
      const lastLine = lines[lines.length - 1];
      if (lastLine === "") return;
      if (lastLine.trimEnd().endsWith("{")) return;
      lines.push("");
    }

    function emitRawLines(text, indentFirst) {
      const parts = text.split("\n");
      if (indentFirst) {
        lines.push(indentText(indentLevel) + parts[0]);
        for (let k = 1; k < parts.length; k += 1) lines.push(parts[k]);
      } else {
        for (const part of parts) lines.push(part);
      }
      lineStarted = false;
      current = "";
      lastToken = null;
    }

    function appendStandardToken(token, prev) {
      const space = spaceBefore(token, prev);
      if (space && lineStarted && current.length > 0 && !current.endsWith(" ")) {
        current += " ";
      }
      appendRaw(token.text);
      lastToken = token;
    }

    function appendTrailingComment(comment, prev) {
      if (!lineStarted) {
        ensureLine();
        appendRaw(comment.text);
        return;
      }
      let addSpace = current.length > 0 && !current.endsWith(" ");
      if (prev && prev.text === "(" || prev && prev.text === "[" || prev && prev.text === "." || prev && prev.text === "::") {
        addSpace = false;
      }
      if (addSpace) current += " ";
      if (comment.text.includes("\n")) {
        const parts = comment.text.split("\n");
        current += parts[0];
        for (let k = 1; k < parts.length; k += 1) {
          lines.push(current);
          current = parts[k];
        }
        lineStarted = current.length > 0;
      } else {
        current += comment.text;
      }
    }

    function handleComment(token, index) {
      if (token.type === "line-comment") {
        if (token.ownLine) {
          if (lineStarted) breakLine();
          maybeBlank(token, index);
          ensureLine();
          appendRaw(token.text);
          breakLine();
          deferredBreakAfterComment = false;
          blockCloseCommentPending = false;
          return;
        }
        appendTrailingComment(token, lastToken);
        breakLine();
        deferredBreakAfterComment = false;
        blockCloseCommentPending = false;
        return;
      }

      if (token.ownLine) {
        if (lineStarted) breakLine();
        maybeBlank(token, index);
        emitRawLines(token.text, true);
        deferredBreakAfterComment = false;
        blockCloseCommentPending = false;
        return;
      }

      appendTrailingComment(token, lastToken);
      lastToken = { type: "block-comment", text: token.text, kind: "blockComment" };
      if (deferredBreakAfterComment || (blockCloseCommentPending && blockCloseCommentBreak)) {
        breakLine();
      }
      deferredBreakAfterComment = false;
      blockCloseCommentPending = false;
      blockCloseCommentBreak = false;
    }

    function handleAttribute(token, index) {
      if (lineStarted) breakLine();
      maybeBlank(token, index);
      ensureLine();
      appendRaw(token.text);
      breakLine();
    }

    function handleRaw(token, index) {
      if (lineStarted) breakLine();
      maybeBlank(token, index);
      emitRawLines(token.text, false);
    }

    function isContinuationToken(token, allowElse) {
      if (!token) return false;
      if (isCommentToken(token)) return false;
      if (token.type === "attribute" || token.type === "raw") return false;
      const text = token.text;
      if (text === ";" || text === "," || text === ")" || text === "]" || text === "." || text === "::") return true;
      if (text === "else") return !!allowElse;
      if (text === ":" || text === "?") return true;
      if (text === "as") return true;
      if (BINARY_SPACED.has(text)) return true;
      if (token.angleRole === "close" || token.angleRole === "open") return true;
      return false;
    }

    function nextNonCommentToken(start) {
      for (let j = start; j < tokens.length; j += 1) {
        if (!isCommentToken(tokens[j])) return tokens[j];
      }
      return null;
    }

    function markParentMatchArmDone() {
      const parent = delimiterContext();
      if (parent && parent.kind === "block" && parent.subtype === "match" && parent.match) {
        parent.match.armDone = true;
      }
    }

    function handleAfterBlockClose(nextIndex, allowElse) {
      const next = tokens[nextIndex];
      if (!next) {
        markParentMatchArmDone();
        breakLine();
        return;
      }
      if (isCommentToken(next) && !next.ownLine && next.newlinesBefore === 0) {
        blockCloseCommentPending = true;
        const afterComments = nextNonCommentToken(nextIndex + 1);
        blockCloseCommentBreak = !isContinuationToken(afterComments, allowElse);
        if (blockCloseCommentBreak) markParentMatchArmDone();
        return;
      }
      if (isContinuationToken(next, allowElse)) return;
      markParentMatchArmDone();
      breakLine();
    }

    function separatorBreak(index) {
      const next = tokens[index + 1];
      if (next && isCommentToken(next) && !next.ownLine && next.newlinesBefore === 0) {
        deferredBreakAfterComment = true;
        return;
      }
      breakLine();
    }

    function scanHeader(openIndex) {
      const keywords = new Set();
      let depth = 0;
      for (let k = openIndex - 1; k >= 0; k -= 1) {
        const token = tokens[k];
        if (isCommentToken(token) || token.type === "attribute" || token.type === "raw") continue;
        if (!isCodeToken(token)) continue;
        if (token.angleRole === "close") {
          depth += token.closeCount || 1;
          continue;
        }
        if (token.angleRole === "open") {
          if (depth > 0) depth -= 1;
          continue;
        }
        if (depth > 0) continue;
        const text = token.text;
        if (text === ";" || text === "{" || text === "}" || text === "=" || text === "=>" || text === "," || text === "(" || text === ")" || text === "[" || text === "]") break;
        if (token.type === "ident" && HEADER_KEYWORDS.has(text)) keywords.add(text);
      }
      return keywords;
    }

    function previousCodeTokenIndex(startIndex) {
      for (let k = startIndex; k >= 0; k -= 1) {
        if (isCodeToken(tokens[k])) return k;
      }
      return -1;
    }

    function matchingOpenParenIndex(closeIndex) {
      let depth = 0;
      for (let k = closeIndex; k >= 0; k -= 1) {
        const token = tokens[k];
        if (!isCodeToken(token)) continue;
        if (token.type !== "punct") continue;
        if (token.text === ")") {
          depth += 1;
        } else if (token.text === "(") {
          depth -= 1;
          if (depth === 0) return k;
        }
      }
      return -1;
    }

    function keywordBeforeParen(openIndex) {
      const beforeIndex = previousCodeTokenIndex(openIndex - 1);
      if (beforeIndex === -1) return "";
      const before = tokens[beforeIndex];
      return before.type === "ident" ? before.text : "";
    }

    function blockAllowsElse(openIndex) {
      const prevIndex = previousCodeTokenIndex(openIndex - 1);
      if (prevIndex === -1) return false;
      const prev = tokens[prevIndex];
      if (prev.type === "ident" && prev.text === "else") return true;
      if (prev.type === "punct" && prev.text === ")") {
        const parenIndex = matchingOpenParenIndex(prevIndex);
        if (parenIndex !== -1) return keywordBeforeParen(parenIndex) === "if";
      }
      return false;
    }

    function isMatchHeader(openIndex) {
      const prevIndex = previousCodeTokenIndex(openIndex - 1);
      if (prevIndex === -1) return false;
      const prev = tokens[prevIndex];
      if (prev.type === "punct" && prev.text === ")") {
        const parenIndex = matchingOpenParenIndex(prevIndex);
        if (parenIndex !== -1) return keywordBeforeParen(parenIndex) === "match";
      }
      return false;
    }

    function braceInfo(openIndex) {
      let prev = null;
      for (let k = openIndex - 1; k >= 0; k -= 1) {
        if (isCodeToken(tokens[k])) {
          prev = tokens[k];
          break;
        }
      }
      const keywords = scanHeader(openIndex);
      let block = false;
      if (!prev) {
        block = true;
      } else if (prev.type === "punct") {
        if (prev.text === ")" || prev.text === "=>" || prev.text === "=" || prev.text === ";" || prev.text === "{" || prev.text === "}") block = true;
        else if (prev.angleRole === "close") block = keywords.size > 0;
      } else if (prev.type === "ident") {
        if (BLOCK_PREV_KEYWORDS.has(prev.text)) block = true;
        else if (keywords.size > 0) block = true;
      }
      if (keywords.size > 0) block = true;
      let subtype = "code";
      if (isMatchHeader(openIndex) || keywords.has("match")) subtype = "match";
      else if (keywords.has("enum")) subtype = "enum";
      return { block, subtype, allowElse: blockAllowsElse(openIndex) };
    }

    function spaceBefore(tok, prev) {
      if (!prev) return false;
      const text = tok.text;
      const prevText = prev.text;

      if (tok.kind === "inlineCloseNonEmpty") return true;
      if (tok.kind === "inlineCloseEmpty") return false;

      if (prev.kind === "blockClose") {
        if (NO_SPACE_BEFORE.has(text)) return false;
        return true;
      }
      if (prev.kind === "inlineClose") {
        if (text === "(" || text === "[" || NO_SPACE_BEFORE.has(text)) return false;
        return true;
      }
      if (prev.kind === "blockOpen") return true;
      if (prev.kind === "inlineOpen") return true;
      if (prev.kind === "blockComment") {
        if (text === ")" || text === "]" || text === "," || text === ";" || text === "." || text === "::") return false;
        return true;
      }
      if (prev.kind === "lineComment") return true;
      if (prev.kind === "raw" || prev.kind === "attribute") return false;

      if (NO_SPACE_BEFORE.has(text)) return false;
      if (prevText === "(" || prevText === "[") return false;
      if (prevText === "." || prevText === "::") return false;

      if (tok.operatorName) return true;
      if (prev.operatorName) return text !== "(";

      if (tok.angleRole === "open" || tok.angleRole === "close") return false;
      if (prev.angleRole === "open") return false;
      if (prev.angleRole === "close") {
        if (text === "(" || text === "[" || text === ")" || text === "]" || text === "," || text === ";" || text === "." || text === "::") return false;
        if (tok.angleRole === "open" || tok.angleRole === "close") return false;
        return true;
      }

      if (text === ":") {
        return !!(tok.ternaryColon || tok.interfaceColon);
      }

      if (text === "?") return true;

      if (tok.unary) {
        if (prev.unary) return false;
        if (prevText === "(" || prevText === "[" || prevText === "." || prevText === "::") return false;
        if (prevText === "{" || prev.kind === "inlineOpen" || prev.kind === "inlineOpenEmpty") return false;
        return true;
      }
      if (prev.unary) return false;

      const binary = BINARY_SPACED.has(text) && !tok.operatorName;
      if (binary) return true;

      if (BINARY_SPACED.has(prevText) && !prev.operatorName && prev.angleRole !== "close" && prev.angleRole !== "open") return true;

      if (prevText === ":" || prevText === "," || prevText === ";") return true;

      if (text === "(") {
        if (prev.type === "ident" && PAREN_SPACE_KEYWORDS.has(prevText)) return true;
        if (prev.type === "ident") return false;
        if (prevText === ")" || prevText === "]" || prev.kind === "inlineClose") return false;
        return false;
      }
      if (text === "[") {
        if (prev.type === "ident" && PAREN_SPACE_KEYWORDS.has(prevText)) return true;
        if (prev.type === "ident") return false;
        if (prevText === ")" || prevText === "]" || prev.kind === "inlineClose") return false;
        return false;
      }
      if (text === "{") {
        if (prevText === "(" || prevText === "[" || prevText === "." || prevText === "::") return false;
        return true;
      }

      const prevWord = prev.type === "ident" || prev.type === "number" || prev.type === "string" || prev.type === "char";
      const tokWord = tok.type === "ident" || tok.type === "number" || tok.type === "string" || tok.type === "char";
      if (prevWord && tokWord) return true;
      if ((prevText === ")" || prevText === "]" || prev.kind === "inlineClose") && tokWord) return true;
      return false;
    }

    function delimiterContext() {
      return linesDelimiters.length ? linesDelimiters[linesDelimiters.length - 1] : null;
    }

    const linesDelimiters = [];

    function handleNormalToken(token, index) {
      if (!lineStarted) maybeBlank(token, index);
      {
        const context = delimiterContext();
        if (context && context.kind === "block" && context.subtype === "match" && context.match && context.match.armDone && token.text !== "," && token.text !== ";") {
          context.match.armDone = false;
          context.match.seenArrow = false;
        }
      }
      if (token.angleRole === "open") angleDepth += 1;
      else if (token.angleRole === "close") angleDepth = Math.max(0, angleDepth - (token.closeCount || 1));

      if (token.text === "(") {
        appendStandardToken(token, lastToken);
        linesDelimiters.push({ kind: "paren" });
        return;
      }
      if (token.text === "[") {
        appendStandardToken(token, lastToken);
        linesDelimiters.push({ kind: "bracket" });
        return;
      }
      if (token.text === ")" || token.text === "]") {
        appendStandardToken(token, lastToken);
        linesDelimiters.pop();
        return;
      }
      if (token.text === ";") {
        appendStandardToken(token, lastToken);
        const context = delimiterContext();
        if (angleDepth === 0 && (!context || context.kind === "block")) {
          if (context && context.kind === "block" && context.subtype === "match" && context.match) {
            context.match.seenArrow = false;
            context.match.armDone = false;
          }
          separatorBreak(index);
        }
        return;
      }
      if (token.text === ",") {
        appendStandardToken(token, lastToken);
        if (angleDepth > 0) return;
        const context = delimiterContext();
        if (context && context.kind === "block" && context.subtype === "enum") {
          separatorBreak(index);
          return;
        }
        if (context && context.kind === "block" && context.subtype === "match" && context.match) {
          if (context.match.seenArrow || context.match.armDone) {
            context.match.seenArrow = false;
            context.match.armDone = false;
            separatorBreak(index);
          }
          return;
        }
        return;
      }
      if (token.text === "=>") {
        appendStandardToken(token, lastToken);
        if (angleDepth === 0) {
          const context = delimiterContext();
          if (context && context.kind === "block" && context.subtype === "match" && context.match) {
            context.match.seenArrow = true;
          }
        }
        return;
      }
      appendStandardToken(token, lastToken);
    }

    function handleOpenBrace(token, index) {
      const info = braceInfo(index);
      const next = tokens[index + 1];
      const isEmpty = !!next && next.type === "punct" && next.text === "}";
      if (!info.block) {
        appendStandardToken(token, lastToken);
        linesDelimiters.push({ kind: "inline", empty: isEmpty });
        if (isEmpty) {
          lastToken = { type: "punct", text: "{", kind: "inlineOpenEmpty" };
        } else {
          lastToken = { type: "punct", text: "{", kind: "inlineOpen" };
        }
        return;
      }
      appendStandardToken(token, lastToken);
      const entry = {
        kind: "block",
        subtype: info.subtype,
        indent: indentLevel,
        empty: isEmpty,
        allowElse: info.allowElse,
        match: info.subtype === "match" ? { seenArrow: false, armDone: false } : null,
      };
      linesDelimiters.push(entry);
      if (!isEmpty) {
        indentLevel += 1;
        if (next && isCommentToken(next) && !next.ownLine && next.newlinesBefore === 0) {
          deferredBreakAfterComment = true;
          lastToken = { type: "punct", text: "{", kind: "blockOpen" };
        } else {
          lastToken = { type: "punct", text: "{", kind: "blockOpen" };
          breakLine();
        }
      } else {
        lastToken = { type: "punct", text: "{", kind: "blockOpen" };
      }
    }

    function handleCloseBrace(token, index) {
      const entry = linesDelimiters.pop();
      if (entry && entry.kind === "inline") {
        if (entry.empty) {
          ensureLine();
          appendRaw("}");
          lastToken = { type: "punct", text: "}", kind: "inlineClose" };
        } else {
          ensureLine();
          if (lineStarted && current.length > 0 && !current.endsWith(" ")) current += " ";
          appendRaw("}");
          lastToken = { type: "punct", text: "}", kind: "inlineClose" };
        }
        return;
      }
      if (entry) {
        indentLevel = entry.indent;
        if (!entry.empty) {
          breakLine();
          ensureLine();
          appendRaw("}");
        } else {
          ensureLine();
          appendRaw("}");
        }
      } else {
        ensureLine();
        appendRaw("}");
      }
      lastToken = { type: "punct", text: "}", kind: "blockClose" };
      handleAfterBlockClose(index + 1, entry ? entry.allowElse : false);
    }

    for (let index = 0; index < tokens.length; index += 1) {
      const token = tokens[index];
      if (token.type === "line-comment" || token.type === "block-comment") {
        handleComment(token, index);
        continue;
      }
      if (token.type === "attribute") {
        handleAttribute(token, index);
        continue;
      }
      if (token.type === "raw") {
        handleRaw(token, index);
        continue;
      }
      if (token.type === "punct" && token.text === "{") {
        handleOpenBrace(token, index);
        continue;
      }
      if (token.type === "punct" && token.text === "}") {
        handleCloseBrace(token, index);
        continue;
      }
      if (token.type === "punct" && token.text === "(") {
        handleNormalToken(token, index);
        continue;
      }
      if (token.type === "punct" && token.text === "[") {
        handleNormalToken(token, index);
        continue;
      }
      if (token.type === "punct" && (token.text === ")" || token.text === "]")) {
        handleNormalToken(token, index);
        continue;
      }
      if (token.type === "punct" && (token.text === ";" || token.text === "," || token.text === "=>")) {
        handleNormalToken(token, index);
        continue;
      }
      handleNormalToken(token, index);
    }

    breakLine();
    while (lines.length && lines[lines.length - 1] === "") lines.pop();
    if (!lines.length) return "";
    const cleaned = lines.map((line) => line.replace(/[ \t]+$/, ""));
    if (!cleaned.some((line) => line.length > 0)) return "";
    return cleaned.join(settings.eol) + settings.eol;
  }

  function formatDetailed(text, options) {
    const original = text == null ? "" : String(text);
    const settings = normalizeOptions(options);
    let source = original;
    let bom = "";
    if (source.charCodeAt(0) === 0xfeff) {
      bom = "\uFEFF";
      source = source.slice(1);
    }
    const normalized = source.replace(/\r\n?/g, "\n");
    if (normalized.trim() === "") return { ok: true, text: "", error: null };
    try {
      const tokens = lex(normalized);
      validateBalance(tokens);
      annotateTokens(tokens);
      const forcedBlankIndex = computeForcedBlankIndex(tokens);
      const formatted = formatSource(tokens, forcedBlankIndex, settings);
      return { ok: true, text: bom + formatted, error: null };
    } catch (error) {
      const message = error && error.message ? error.message : "Formatting failed";
      return { ok: false, text: original, error: message };
    }
  }

  function format(text, options) {
    return formatDetailed(text, options).text;
  }

  return { format, formatDetailed };
})();
