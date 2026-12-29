const NifeLanguage = (() => {
  const LANGUAGE_ID = "nife";
  const IDENT_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

  const KEYWORD_SET = new Set(NifeDocs.KEYWORDS);
  const TYPE_SET = new Set(NifeDocs.TYPE_NAMES);
  const BUILTIN_NAMES = Object.keys(NifeDocs.BUILTINS);
  const BUILTIN_MEMBER_NAMES = [];
  {
    const seen = new Set();
    for (const name of BUILTIN_NAMES) {
      const dot = name.indexOf(".");
      const member = dot >= 0 ? name.slice(dot + 1) : name;
      if (!seen.has(member)) {
        seen.add(member);
        BUILTIN_MEMBER_NAMES.push(member);
      }
    }
  }
  const LIBRARY_NAMES = (NifeDocs.LIBRARY_MODULES || []).map((entry) => entry.name);
  const STD_NAMESPACE_SET = new Set(NifeDocs.STD_NAMESPACES);

  function toText(value) {
    if (typeof value === "string") return value;
    return value == null ? "" : String(value);
  }

  function clampOffset(text, offset) {
    const number = Number(offset);
    if (!Number.isFinite(number)) return text.length;
    return Math.max(0, Math.min(text.length, Math.trunc(number)));
  }

  function normalizePath(value) {
    return toText(value).replaceAll("\\", "/").replace(/^\.\//, "");
  }

  function escapeRegExp(value) {
    return toText(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  function isIdentChar(ch) {
    return !!ch && /[A-Za-z0-9_]/.test(ch);
  }

  function lineAt(text, offset) {
    let line = 1;
    const limit = clampOffset(text, offset);
    for (let index = 0; index < limit; index += 1) {
      if (text.charCodeAt(index) === 10) line += 1;
    }
    return line;
  }

  function safeParse(text, path) {
    try {
      return NifeCore.parse(toText(text), path == null ? null : path);
    } catch {
      return null;
    }
  }

  // ---- index helpers -----------------------------------------------------

  function indexEntries(index) {
    if (!index) return [];
    const entries = [];
    const seen = new Set();
    const push = (entry) => {
      if (!entry || typeof entry !== "object") return;
      const key = typeof entry.path === "string" && entry.path ? normalizePath(entry.path) : null;
      if (key) {
        if (seen.has(key)) return;
        seen.add(key);
      }
      entries.push(entry);
    };
    try {
      if (typeof index.allFiles === "function") {
        const all = index.allFiles();
        if (Array.isArray(all)) all.forEach(push);
      }
    } catch {
      // ignore malformed index
    }
    if (!entries.length && index.files) {
      try {
        if (typeof index.files.values === "function") {
          for (const entry of index.files.values()) push(entry);
        } else if (Array.isArray(index.files)) {
          index.files.forEach(push);
        }
      } catch {
        // ignore
      }
    }
    return entries;
  }

  function getFileEntry(index, path) {
    if (!index) return null;
    const normalized = normalizePath(path);
    if (!normalized) return null;
    try {
      if (typeof index.getFile === "function") {
        const entry = index.getFile(normalized);
        if (entry) return entry;
        const raw = index.getFile(path);
        if (raw) return raw;
      }
    } catch {
      // fall through to scan
    }
    for (const entry of indexEntries(index)) {
      if (normalizePath(entry.path) === normalized) return entry;
    }
    return null;
  }

  function entryProgram(entry) {
    if (!entry || typeof entry !== "object") return null;
    if (entry.program && entry.program.kind === "program") return entry.program;
    if (typeof entry.text === "string") return safeParse(entry.text, entry.path || null);
    return null;
  }

  function entryNamespaceName(entry) {
    if (!entry) return "";
    if (typeof entry.namespaceName === "string" && entry.namespaceName) return entry.namespaceName;
    const program = entryProgram(entry);
    return program && program.namespaceName ? program.namespaceName : "";
  }

  function entryFunctions(entry) {
    if (!entry) return [];
    if (Array.isArray(entry.functions)) return entry.functions.filter(Boolean);
    const program = entryProgram(entry);
    return program && Array.isArray(program.functions) ? program.functions.filter(Boolean) : [];
  }

  function getNamespaceEntry(index, name) {
    if (!index || !name) return null;
    try {
      if (typeof index.getNamespace === "function") {
        const entry = index.getNamespace(name);
        if (entry) return entry;
      }
    } catch {
      // fall through to scan
    }
    for (const entry of indexEntries(index)) {
      if (entryNamespaceName(entry) === name) return entry;
    }
    return null;
  }

  function functionNamespace(fn, entry) {
    if (fn && typeof fn.namespaceName === "string" && fn.namespaceName) return fn.namespaceName;
    return entryNamespaceName(entry);
  }

  function qualifiedFunctionName(fn, entry) {
    const name = fn && fn.name ? fn.name : "";
    const namespaceName = functionNamespace(fn, entry);
    return namespaceName ? `${namespaceName}.${name}` : name;
  }

  function functionNameRange(fn, entry, fallbackText) {
    const name = toText(fn && fn.name);
    if (fn && Number.isFinite(fn.nameStart) && Number.isFinite(fn.nameEnd) && fn.nameEnd >= fn.nameStart) {
      return { from: fn.nameStart, to: fn.nameEnd };
    }
    const text = toText(entry && entry.text != null ? entry.text : fallbackText);
    if (name && text) {
      const pattern = new RegExp(`\\b${escapeRegExp(name)}\\b`, "g");
      let match;
      let best = null;
      while ((match = pattern.exec(text))) {
        const after = text.slice(match.index + name.length);
        if (/^\s*\(/.test(after)) {
          best = { from: match.index, to: match.index + name.length };
          if (!fn || !Number.isFinite(fn.start) || match.index >= fn.start) break;
        }
      }
      if (best) return best;
    }
    const fallbackStart = fn && Number.isFinite(fn.start)
      ? fn.start
      : fn && fn.loc && Number.isFinite(fn.loc.offset)
        ? fn.loc.offset
        : 0;
    return { from: fallbackStart, to: fallbackStart + name.length };
  }

  function namespaceDeclarationRange(entry) {
    const text = toText(entry && entry.text);
    const program = entryProgram(entry);
    const namespaceName = entryNamespaceName(entry);
    let start = program && program.namespaceLoc && Number.isFinite(program.namespaceLoc.offset)
      ? program.namespaceLoc.offset
      : -1;
    if (start < 0) {
      const match = /\bnamespace\b/.exec(text);
      start = match ? match.index : 0;
    }
    let end = start + "namespace".length;
    if (namespaceName && text) {
      const slice = text.slice(start);
      const match = new RegExp(`\\b${escapeRegExp(namespaceName)}\\b`).exec(slice);
      if (match) end = start + match.index + namespaceName.length;
      else {
        const index = text.indexOf(namespaceName, start);
        if (index >= 0) end = index + namespaceName.length;
      }
    }
    return { from: start, to: Math.max(end, start + 1) };
  }

  function namespaceNameRange(program, text) {
    const source = toText(text);
    const namespaceName = program && program.namespaceName ? program.namespaceName : "";
    let searchFrom = program && program.namespaceLoc && Number.isFinite(program.namespaceLoc.offset)
      ? program.namespaceLoc.offset
      : 0;
    if (namespaceName) {
      const index = source.indexOf(namespaceName, searchFrom);
      if (index >= 0) return { from: index, to: index + namespaceName.length };
    }
    const keyword = /\bnamespace\b/.exec(source.slice(searchFrom));
    const start = keyword ? searchFrom + keyword.index : searchFrom;
    return { from: start, to: Math.min(source.length, start + "namespace".length) };
  }

  // ---- tokens / qualified chains ----------------------------------------

  function findTokenAt(text, offset) {
    const source = toText(text);
    if (!source) return null;
    const position = clampOffset(source, offset);
    let target = -1;
    if (position < source.length && isIdentChar(source[position])) target = position;
    else if (position > 0 && isIdentChar(source[position - 1])) target = position - 1;
    if (target < 0) return null;
    let tokens;
    try {
      tokens = NifeCore.lex(source).tokens || [];
    } catch {
      return null;
    }
    for (const token of tokens) {
      if (!token || token.kind === "eof") continue;
      if (!IDENT_RE.test(token.text || "")) continue;
      if (target >= token.start && target < token.end) {
        let kind = "identifier";
        if (KEYWORD_SET.has(token.text)) kind = "keyword";
        else if (TYPE_SET.has(token.text)) kind = "type";
        return {
          text: token.text,
          word: token.text,
          value: token.text,
          name: token.text,
          start: token.start,
          end: token.end,
          from: token.start,
          to: token.end,
          offset: token.start,
          line: token.line,
          col: token.col,
          kind,
          rawKind: token.kind,
          token,
        };
      }
    }
    return null;
  }

  function qualifiedChainAt(text, offset) {
    const source = toText(text);
    const token = findTokenAt(source, offset);
    if (!token) return null;
    const segments = [{ text: token.text, start: token.start, end: token.end }];
    let start = token.start;
    while (start > 0 && source[start - 1] === ".") {
      const end = start - 1;
      let cursor = end;
      while (cursor > 0 && isIdentChar(source[cursor - 1])) cursor -= 1;
      if (cursor === end) break;
      const segmentText = source.slice(cursor, end);
      if (!IDENT_RE.test(segmentText)) break;
      segments.unshift({ text: segmentText, start: cursor, end });
      start = cursor;
    }
    let end = token.end;
    while (end < source.length && source[end] === ".") {
      const segmentStart = end + 1;
      if (!/[A-Za-z_]/.test(source[segmentStart] || "")) break;
      let segmentEnd = segmentStart + 1;
      while (segmentEnd < source.length && isIdentChar(source[segmentEnd])) segmentEnd += 1;
      const segmentText = source.slice(segmentStart, segmentEnd);
      if (!IDENT_RE.test(segmentText)) break;
      segments.push({ text: segmentText, start: segmentStart, end: segmentEnd });
      end = segmentEnd;
    }
    let index = 0;
    for (let i = 0; i < segments.length; i += 1) {
      if (token.start >= segments[i].start && token.start < segments[i].end) {
        index = i;
        break;
      }
    }
    return {
      segments,
      index,
      token,
      prefix: segments.slice(0, index + 1).map((segment) => segment.text).join("."),
      fullName: segments.map((segment) => segment.text).join("."),
    };
  }

  function stripStdPrefix(name) {
    const value = toText(name);
    return value.startsWith("std.") ? value.slice(4) : value;
  }

  function isStdNamespaceName(name) {
    return name === "std" || STD_NAMESPACE_SET.has(name);
  }

  function isVisiblePublic(fn) {
    return !fn || fn.isPublic !== false;
  }

  // ---- current document analysis ----------------------------------------

  function resolveContextText(ctx, index, overrideText) {
    if (typeof overrideText === "string") return overrideText;
    if (ctx && typeof ctx.text === "string") return ctx.text;
    const entry = getFileEntry(index, ctx && ctx.path);
    return entry ? toText(entry.text) : "";
  }

  function collectFunctionAt(program, text, offset) {
    if (!program || !Array.isArray(program.functions)) return null;
    let best = null;
    for (const fn of program.functions) {
      if (!fn) continue;
      const start = Number.isFinite(fn.start) ? fn.start : fn.loc && Number.isFinite(fn.loc.offset) ? fn.loc.offset : 0;
      const end = Number.isFinite(fn.end) ? fn.end : text.length;
      if (offset >= start && offset <= end) {
        const span = end - start;
        if (!best || span < best.span) best = { fn, span, start, end };
      }
    }
    if (best) return best.fn;
    // Tolerant fallback for an incomplete trailing function body.
    for (const fn of program.functions) {
      if (!fn) continue;
      const start = Number.isFinite(fn.start) ? fn.start : 0;
      if (start > offset) continue;
      const slice = text.slice(start, offset);
      let depth = 0;
      for (const ch of slice) {
        if (ch === "{") depth += 1;
        else if (ch === "}") depth = Math.max(0, depth - 1);
      }
      if (depth > 0) best = { fn, span: 0, start, end: text.length };
    }
    return best ? best.fn : null;
  }

  function paramNameRange(param, text) {
    const source = toText(text);
    const name = toText(param && param.name);
    const start = Number.isFinite(param && param.start) ? param.start : 0;
    let end = Number.isFinite(param && param.end) ? param.end : start + name.length;
    if (name) {
      let from = end - name.length;
      if (from < 0 || source.slice(from, end) !== name) {
        const slice = source.slice(start, Math.max(end, start + name.length));
        const index = slice.lastIndexOf(name);
        if (index >= 0) {
          from = start + index;
          end = from + name.length;
        } else {
          from = start;
          end = start + name.length;
        }
      }
      return { from: Math.max(0, from), to: Math.max(0, end) };
    }
    return { from: start, to: Math.max(start, end) };
  }

  function localVariableRange(stmt, text) {
    const source = toText(text);
    const name = toText(stmt && stmt.name);
    if (stmt && Number.isFinite(stmt.nameStart) && Number.isFinite(stmt.nameEnd) && stmt.nameEnd >= stmt.nameStart) {
      return { from: stmt.nameStart, to: stmt.nameEnd };
    }
    const start = stmt && Number.isFinite(stmt.start) ? stmt.start : 0;
    if (name) {
      const slice = source.slice(start);
      const match = new RegExp(`\\b${escapeRegExp(name)}\\b`).exec(slice);
      if (match) return { from: start + match.index, to: start + match.index + name.length };
    }
    return { from: start, to: start + name.length };
  }

  function localDeclarations(fn, text, offset) {
    if (!fn) return [];
    const source = toText(text);
    const declarations = [];
    for (const param of fn.params || []) {
      if (!param || !param.name) continue;
      const range = paramNameRange(param, source);
      declarations.push({
        name: param.name,
        type: param.type || "error",
        mode: param.mode || "value",
        kind: "param",
        isMut: false,
        start: range.from,
        end: range.to,
        declStart: Number.isFinite(param.start) ? param.start : range.from,
        declEnd: Number.isFinite(param.end) ? param.end : range.to,
      });
    }
    const visit = (stmt) => {
      if (!stmt || stmt.kind !== "var" || !stmt.name) return;
      const range = localVariableRange(stmt, source);
      if (Number.isFinite(offset) && range.from > offset) return;
      declarations.push({
        name: stmt.name,
        type: stmt.declaredType || "error",
        mode: "value",
        kind: "local",
        isMut: !!stmt.isMut,
        start: range.from,
        end: range.to,
        declStart: Number.isFinite(stmt.start) ? stmt.start : range.from,
        declEnd: Number.isFinite(stmt.end) ? stmt.end : range.to,
      });
    };
    try {
      NifeCore.walkStatements(fn.body, visit);
    } catch {
      // ignore malformed AST
    }
    return declarations;
  }

  function nearestLocal(declarations, name, offset) {
    const matches = declarations.filter((entry) => entry.name === name && entry.start <= offset);
    if (!matches.length) return null;
    matches.sort((left, right) => left.start - right.start);
    return matches[matches.length - 1];
  }

  // ---- callable resolution ----------------------------------------------

  function makeBuiltinResult(canonicalName) {
    const def = NifeDocs.BUILTINS[canonicalName];
    if (!def) return null;
    const dot = canonicalName.indexOf(".");
    return {
      kind: "builtin",
      name: canonicalName,
      qualifiedName: canonicalName,
      fullName: canonicalName,
      namespaceName: dot >= 0 ? canonicalName.slice(0, dot) : "",
      memberName: dot >= 0 ? canonicalName.slice(dot + 1) : canonicalName,
      builtin: canonicalName,
      def,
      fn: null,
      entry: null,
      signature: NifeDocs.formatBuiltinSignature(canonicalName),
      documentation: def.doc || "",
      isPublic: true,
      visibility: "public",
      fromCurrentFile: false,
    };
  }

  function makeWorkspaceResult(fn, entry, fromCurrentFile) {
    if (!fn) return null;
    const namespaceName = functionNamespace(fn, entry);
    const fullName = namespaceName ? `${namespaceName}.${fn.name}` : fn.name;
    const result = {
      kind: "workspace",
      name: fn.name,
      qualifiedName: fullName,
      fullName,
      namespaceName,
      fn,
      function: fn,
      entry: entry || null,
      path: entry && entry.path ? entry.path : null,
      fromCurrentFile: !!fromCurrentFile,
      isPublic: fn.isPublic === true,
      visibility: fn.isPublic ? "public" : "private",
      signature: NifeCore.formatFunctionSignature(fn),
      documentation: `Function${namespaceName ? ` in namespace \`${namespaceName}\`` : ""}${entry && entry.path ? ` (\`${entry.path}\`)` : ""}.`,
    };
    return result;
  }

  function resolveCallable(name, currentFileText, index) {
    try {
      const raw = toText(name).trim().replace(/\s*\.\s*/g, ".");
      if (!raw) return null;
      const lookup = stripStdPrefix(raw);
      if (Object.prototype.hasOwnProperty.call(NifeDocs.BUILTINS, lookup)) {
        return makeBuiltinResult(lookup);
      }
      const text = toText(currentFileText);
      const program = text ? safeParse(text, null) : null;
      const currentFunctions = program && Array.isArray(program.functions) ? program.functions : [];
      const currentNamespace = program && program.namespaceName ? program.namespaceName : "";
      const usings = program && Array.isArray(program.usings)
        ? program.usings.map((entry) => entry && entry.name).filter(Boolean)
        : [];

      const matchFunction = (functions, targetName, namespaceName, requirePublic) => {
        let fallback = null;
        for (const fn of functions || []) {
          if (!fn || fn.name !== targetName) continue;
          if (fn.namespaceName && namespaceName && fn.namespaceName !== namespaceName) continue;
          if (requirePublic && !isVisiblePublic(fn)) {
            if (!fallback) fallback = fn;
            continue;
          }
          return fn;
        }
        return fallback;
      };

      if (lookup.includes(".")) {
        const dot = lookup.lastIndexOf(".");
        const namespaceName = lookup.slice(0, dot);
        const targetName = lookup.slice(dot + 1);
        if (!targetName) return null;
        if (currentNamespace && namespaceName === currentNamespace) {
          const localFn = matchFunction(currentFunctions, targetName, currentNamespace, false);
          if (localFn) return makeWorkspaceResult(localFn, null, true);
        }
        const candidates = [];
        const primary = getNamespaceEntry(index, namespaceName);
        if (primary) candidates.push(primary);
        for (const entry of indexEntries(index)) {
          if (entry === primary) continue;
          if (entryNamespaceName(entry) === namespaceName) candidates.push(entry);
        }
        let privateFallback = null;
        for (const entry of candidates) {
          const fn = matchFunction(entryFunctions(entry), targetName, namespaceName, true);
          if (!fn) continue;
          if (isVisiblePublic(fn)) return makeWorkspaceResult(fn, entry, false);
          if (!privateFallback) privateFallback = { fn, entry };
        }
        if (privateFallback) return makeWorkspaceResult(privateFallback.fn, privateFallback.entry, false);
        return null;
      }

      const localFn = matchFunction(currentFunctions, lookup, "", false);
      if (localFn) return makeWorkspaceResult(localFn, null, true);

      if (currentNamespace) {
        const seen = new Set();
        const entries = [];
        const primary = getNamespaceEntry(index, currentNamespace);
        if (primary) entries.push(primary);
        for (const entry of indexEntries(index)) {
          if (entries.includes(entry)) continue;
          if (entryNamespaceName(entry) === currentNamespace) entries.push(entry);
        }
        for (const entry of entries) {
          const entryPath = normalizePath(entry.path);
          if (entryPath && seen.has(entryPath)) continue;
          if (entryPath) seen.add(entryPath);
          const fn = matchFunction(entryFunctions(entry), lookup, currentNamespace, false);
          if (fn) return makeWorkspaceResult(fn, entry, false);
        }
      }

      const checked = new Set();
      for (const usingName of usings) {
        if (!usingName || usingName === "std" || checked.has(usingName)) continue;
        checked.add(usingName);
        const entries = [];
        const primary = getNamespaceEntry(index, usingName);
        if (primary) entries.push(primary);
        for (const entry of indexEntries(index)) {
          if (entries.includes(entry)) continue;
          if (entryNamespaceName(entry) === usingName) entries.push(entry);
        }
        let privateFallback = null;
        for (const entry of entries) {
          const fn = matchFunction(entryFunctions(entry), lookup, usingName, true);
          if (!fn) continue;
          if (isVisiblePublic(fn)) return makeWorkspaceResult(fn, entry, false);
          if (!privateFallback) privateFallback = { fn, entry };
        }
        if (privateFallback) return makeWorkspaceResult(privateFallback.fn, privateFallback.entry, false);
      }

      return null;
    } catch {
      return null;
    }
  }

  // ---- completion --------------------------------------------------------

  function detectDotQualifier(text, prefixStart) {
    if (prefixStart <= 0 || text[prefixStart - 1] !== ".") return null;
    let end = prefixStart - 1;
    const parts = [];
    while (end > 0) {
      let cursor = end;
      while (cursor > 0 && isIdentChar(text[cursor - 1])) cursor -= 1;
      if (cursor === end) break;
      const segment = text.slice(cursor, end);
      if (!IDENT_RE.test(segment)) break;
      parts.unshift(segment);
      if (cursor > 0 && text[cursor - 1] === ".") {
        end = cursor - 1;
        continue;
      }
      break;
    }
    if (!parts.length) return null;
    return { qualifier: parts.join("."), parts };
  }

  function makeCompletionCollector() {
    const items = [];
    const seen = new Set();
    const push = (item) => {
      if (!item || !item.label) return;
      const kind = item.kind || "text";
      const key = `${kind}|${item.label}`;
      if (seen.has(key)) return;
      seen.add(key);
      const normalized = {
        label: item.label,
        kind,
        detail: item.detail == null ? "" : String(item.detail),
        documentation: item.documentation == null ? "" : String(item.documentation),
        insertText: item.insertText == null ? item.label : String(item.insertText),
        sortText: item.sortText == null ? item.label : String(item.sortText),
      };
      if (item.snippet) normalized.snippet = true;
      items.push(normalized);
    };
    return { items, push };
  }

  function functionCompletionItem(fn, entry, options = {}) {
    if (!fn || !fn.name) return null;
    const namespaceName = functionNamespace(fn, entry);
    const path = entry && entry.path ? entry.path : "";
    const visibility = fn.isPublic ? "Public" : "Private";
    const docParts = [`${visibility} function`];
    if (namespaceName) docParts.push(`in namespace \`${namespaceName}\``);
    if (path) docParts.push(`(\`${path}\`)`);
    return {
      label: fn.name,
      kind: "function",
      detail: NifeCore.formatFunctionSignature(fn),
      documentation: `${docParts.join(" ")}.`,
      insertText: fn.name,
      sortText: `${options.sortGroup || "1"}_${String(options.index == null ? 0 : options.index).padStart(2, "0")}_${fn.name.toLowerCase()}`,
    };
  }

  function builtinMemberCompletions(namespaceName, push) {
    let count = 0;
    for (const key of BUILTIN_NAMES) {
      if (!key.startsWith(`${namespaceName}.`)) continue;
      const member = key.slice(namespaceName.length + 1);
      const def = NifeDocs.BUILTINS[key];
      push({
        label: member,
        kind: "function",
        detail: NifeDocs.formatBuiltinSignature(key),
        documentation: def && def.doc ? def.doc : "",
        insertText: member,
        sortText: `2_${String(count).padStart(2, "0")}_${member.toLowerCase()}`,
      });
      count += 1;
    }
  }

  function dotCompletions(text, index, ctx, qualifier) {
    const { items, push } = makeCompletionCollector();
    const normalized = stripStdPrefix(qualifier);
    if (normalized === "std") {
      let count = 0;
      for (const namespaceName of NifeDocs.STD_NAMESPACES) {
        push({
          label: namespaceName,
          kind: "module",
          detail: `std namespace ${namespaceName}`,
          documentation: `Compiler built-in namespace \`${namespaceName}\`.`,
          insertText: namespaceName,
          sortText: `0_${String(count).padStart(2, "0")}_${namespaceName.toLowerCase()}`,
        });
        count += 1;
      }
      return items;
    }
    if (STD_NAMESPACE_SET.has(normalized)) {
      builtinMemberCompletions(normalized, push);
      return items;
    }

    const path = ctx && ctx.path ? normalizePath(ctx.path) : "";
    const program = text ? safeParse(text, path || null) : null;
    const currentNamespace = program && program.namespaceName ? program.namespaceName : "";
    const currentFunctions = program && Array.isArray(program.functions) ? program.functions : [];

    if (normalized && currentNamespace && (normalized === currentNamespace || currentNamespace.endsWith(`.${normalized}`))) {
      let count = 0;
      for (const fn of currentFunctions) {
        const item = functionCompletionItem(fn, null, { sortGroup: "0", index: count });
        if (item) {
          push(item);
          count += 1;
        }
      }
      const entry = getNamespaceEntry(index, currentNamespace);
      if (entry && normalizePath(entry.path) !== path) {
        for (const fn of entryFunctions(entry)) {
          if (fn && fn.isExternal) continue;
          const item = functionCompletionItem(fn, entry, { sortGroup: "0", index: count });
          if (item) {
            push(item);
            count += 1;
          }
        }
      }
      return items.sort(sortCompletionItems);
    }

    let namespaceEntry = null;
    if (normalized) {
      namespaceEntry = getNamespaceEntry(index, normalized);
      if (!namespaceEntry) {
        for (const entry of indexEntries(index)) {
          const ns = entryNamespaceName(entry);
          if (ns && ns.endsWith(`.${normalized}`)) {
            namespaceEntry = entry;
            break;
          }
        }
      }
    }
    if (namespaceEntry) {
      let count = 0;
      for (const fn of entryFunctions(namespaceEntry)) {
        if (!fn || fn.isExternal || !isVisiblePublic(fn)) continue;
        const item = functionCompletionItem(fn, namespaceEntry, { sortGroup: "0", index: count });
        if (item) {
          push(item);
          count += 1;
        }
      }
    }
    return items.sort(sortCompletionItems);
  }

  function sortCompletionItems(left, right) {
    const bySort = left.sortText.localeCompare(right.sortText);
    if (bySort !== 0) return bySort;
    return left.label.localeCompare(right.label);
  }

  function getCompletions(ctx, index, overrideText) {
    try {
      const text = resolveContextText(ctx, index, overrideText);
      const offset = clampOffset(text, ctx && Number.isFinite(ctx.offset) ? ctx.offset : ctx && Number.isFinite(ctx.to) ? ctx.to : text.length);
      let prefixStart = offset;
      while (prefixStart > 0 && isIdentChar(text[prefixStart - 1])) prefixStart -= 1;
      const dot = detectDotQualifier(text, prefixStart);
      if (dot) return dotCompletions(text, index, ctx, dot.qualifier);

      const { items, push } = makeCompletionCollector();
      const path = ctx && ctx.path ? ctx.path : null;
      const program = safeParse(text, path);
      const fn = collectFunctionAt(program, text, offset);

      if (fn) {
        const declarations = localDeclarations(fn, text, offset);
        let paramIndex = 0;
        let localIndex = 0;
        for (const declaration of declarations) {
          if (declaration.kind === "param") {
            const modePrefix = declaration.mode === "in" ? "in " : declaration.mode === "ref" ? "ref " : "";
            push({
              label: declaration.name,
              kind: "variable",
              detail: `${modePrefix}${declaration.type} ${declaration.name}`,
              documentation: `Parameter of \`${fn.name}\`.`,
              insertText: declaration.name,
              sortText: `0_0_${String(paramIndex).padStart(2, "0")}_${declaration.name.toLowerCase()}`,
            });
            paramIndex += 1;
          } else {
            push({
              label: declaration.name,
              kind: "variable",
              detail: `${declaration.isMut ? "mut " : ""}${declaration.type} ${declaration.name}`,
              documentation: `${declaration.isMut ? "Mutable local" : "Local"} variable in \`${fn.name}\`.`,
              insertText: declaration.name,
              sortText: `0_1_${String(localIndex).padStart(2, "0")}_${declaration.name.toLowerCase()}`,
            });
            localIndex += 1;
          }
        }
      }

      if (program) {
        let functionIndex = 0;
        const currentNamespace = program.namespaceName || "";
        const addFunction = (candidateFn, entry, sortGroup) => {
          if (!candidateFn || !candidateFn.name) return;
          const item = functionCompletionItem(candidateFn, entry, { sortGroup, index: functionIndex });
          if (!item) return;
          const key = `${item.kind}|${item.label}`;
          if (items.some((existing) => `${existing.kind}|${existing.label}` === key)) return;
          push(item);
          functionIndex += 1;
        };
        for (const candidate of program.functions || []) addFunction(candidate, null, "1");
        if (currentNamespace) {
          const entry = getNamespaceEntry(index, currentNamespace);
          if (entry) {
            for (const candidate of entryFunctions(entry)) {
              if (!candidate || candidate.isExternal) continue;
              addFunction(candidate, entry, "1");
            }
          }
        }
        for (const using of program.usings || []) {
          const usingName = using && using.name;
          if (!usingName || usingName === "std") continue;
          const entry = getNamespaceEntry(index, usingName);
          if (!entry) continue;
          for (const candidate of entryFunctions(entry)) {
            if (!candidate || candidate.isExternal || !isVisiblePublic(candidate)) continue;
            addFunction(candidate, entry, "1");
          }
        }
      }

      let builtinIndex = 0;
      for (const key of BUILTIN_NAMES) {
        const def = NifeDocs.BUILTINS[key];
        push({
          label: key,
          kind: "function",
          detail: NifeDocs.formatBuiltinSignature(key),
          documentation: def && def.doc ? def.doc : "",
          insertText: key,
          sortText: `2_${String(builtinIndex).padStart(2, "0")}_${key.toLowerCase()}`,
        });
        builtinIndex += 1;
      }

      if (Array.isArray(NifeDocs.TYPE_NAMES) && NifeDocs.TYPE_NAMES.length) {
        NifeDocs.TYPE_NAMES.forEach((typeName, typeIndex) => {
          push({
            label: typeName,
            kind: "class",
            detail: "type",
            documentation: NifeDocs.KEYWORD_DOCS[typeName] || `Nife type \`${typeName}\`.`,
            insertText: typeName,
            sortText: `4_${String(typeIndex).padStart(2, "0")}_${typeName.toLowerCase()}`,
          });
        });
      }

      if (Array.isArray(NifeDocs.KEYWORDS) && NifeDocs.KEYWORDS.length) {
        NifeDocs.KEYWORDS.forEach((keyword, keywordIndex) => {
          push({
            label: keyword,
            kind: "keyword",
            detail: "keyword",
            documentation: NifeDocs.KEYWORD_DOCS[keyword] || `Nife keyword \`${keyword}\`.`,
            insertText: keyword,
            sortText: `5_${String(keywordIndex).padStart(2, "0")}_${keyword.toLowerCase()}`,
          });
        });
      }

      if (Array.isArray(NifeDocs.SNIPPETS) && NifeDocs.SNIPPETS.length) {
        NifeDocs.SNIPPETS.forEach((snippet, snippetIndex) => {
          push({
            label: snippet.label,
            kind: "snippet",
            detail: snippet.detail || "snippet",
            documentation: snippet.doc || "",
            insertText: snippet.insertText || snippet.label,
            snippet: true,
            sortText: `3_${String(snippetIndex).padStart(2, "0")}_${snippet.label.toLowerCase()}`,
          });
        });
      }

      return items.sort(sortCompletionItems);
    } catch {
      return [];
    }
  }

  // ---- hover -------------------------------------------------------------

  function workspaceFunctionSignatureLine(fn) {
    const modifiers = [];
    modifiers.push(fn.isPublic ? "public" : "private");
    if (fn.isExport) modifiers.push("export");
    if (fn.isUnsafe) modifiers.push("unsafe");
    return `${modifiers.join(" ")} ${NifeCore.formatFunctionSignature(fn)}`;
  }

  function formatWorkspaceHover(resolved) {
    const fn = resolved.fn;
    const namespaceName = resolved.namespaceName || "";
    const lines = ["```nife", workspaceFunctionSignatureLine(fn), "```"];
    const qualified = resolved.fullName || qualifiedFunctionName(fn, resolved.entry);
    const details = [];
    if (namespaceName) details.push(`Function \`${qualified}\` in namespace \`${namespaceName}\``);
    else details.push(`Function \`${qualified}\``);
    if (resolved.path) details.push(`declared in \`${resolved.path}\``);
    else details.push("declared in this file");
    let summary = `${details.join(", ")}.`;
    if (fn.isExternal) summary += " Native external declaration.";
    return `${lines.join("\n")}\n\n${summary}`;
  }

  function formatBuiltinHover(name) {
    const def = NifeDocs.BUILTINS[name];
    return `\`\`\`nife\n${NifeDocs.formatBuiltinSignature(name)}\n\`\`\`\n\n${def.doc || ""}`;
  }

  function formatLocalHover(declaration, fn) {
    let declarationText;
    if (declaration.kind === "param") {
      const modePrefix = declaration.mode === "in" ? "in " : declaration.mode === "ref" ? "ref " : "";
      declarationText = `${modePrefix}${declaration.type} ${declaration.name}`;
    } else {
      declarationText = `${declaration.isMut ? "mut " : ""}${declaration.type} ${declaration.name}`;
    }
    const label = declaration.kind === "param" ? "Parameter" : "Local variable";
    return `\`\`\`nife\n${declarationText}\n\`\`\`\n\n${label} in \`${fn && fn.name ? fn.name : "<unknown>"}\`.`;
  }

  function formatStdNamespaceHover(namespaceName) {
    const members = BUILTIN_NAMES
      .filter((name) => name.startsWith(`${namespaceName}.`))
      .map((name) => name.slice(namespaceName.length + 1));
    return `**std namespace** \`${namespaceName}\`\n\nCompiler built-in namespace. Members: ${members.map((name) => `\`${name}\``).join(", ")}.`;
  }

  function formatLibraryHover(entry) {
    return `**library module** \`${entry.name}\`\n\n${entry.description || ""}${entry.group ? `\n\nGroup: ${entry.group}` : ""}`;
  }

  function formatStdHover() {
    return `**std namespace** \`std\`\n\nCompiler built-in namespaces: ${NifeDocs.STD_NAMESPACES.map((name) => `\`${name}\``).join(", ")}. Use \`using std;\` to access them.`;
  }

  function formatKeywordHover(name) {
    const isType = TYPE_SET.has(name);
    return `**${isType ? "type" : "keyword"}** \`${name}\`\n\n${NifeDocs.KEYWORD_DOCS[name] || ""}`;
  }

  function getHover(ctx, index) {
    try {
      if (!ctx) return null;
      const text = resolveContextText(ctx, index);
      if (!text) return null;
      const offset = clampOffset(text, ctx.offset);
      const chain = qualifiedChainAt(text, offset);
      if (!chain) return null;
      const selected = chain.segments[chain.index];
      const range = { from: selected.start, to: selected.end };
      const make = (value) => ({ text: value, range });
      const isQualified = chain.segments.length > 1;

      if (isQualified) {
        const selectedName = selected.text;
        const moduleForSelected = NifeDocs.LIBRARY_BY_NAME[selectedName];
        if (moduleForSelected) {
          let moduleText = formatLibraryHover(moduleForSelected);
          const resolvedMember = resolveCallable(chain.fullName, text, index);
          if (resolvedMember && resolvedMember.kind === "workspace" && selectedName !== chain.segments[chain.segments.length - 1].text) {
            moduleText += `\n\n${formatWorkspaceHover(resolvedMember)}`;
          } else if (resolvedMember && resolvedMember.kind === "builtin" && selectedName !== chain.segments[chain.segments.length - 1].text) {
            moduleText += `\n\n${formatBuiltinHover(resolvedMember.name)}`;
          }
          return make(moduleText);
        }
        const normalizedFull = stripStdPrefix(chain.fullName);
        if (Object.prototype.hasOwnProperty.call(NifeDocs.BUILTINS, normalizedFull)) {
          return make(formatBuiltinHover(normalizedFull));
        }
        const resolvedFull = resolveCallable(chain.fullName, text, index);
        if (resolvedFull && resolvedFull.kind === "workspace") return make(formatWorkspaceHover(resolvedFull));
        const prefix = chain.prefix;
        const normalized = stripStdPrefix(prefix);
        if (normalized === "std") return make(formatStdHover());
        if (Object.prototype.hasOwnProperty.call(NifeDocs.BUILTINS, normalized)) {
          return make(formatBuiltinHover(normalized));
        }
        if (STD_NAMESPACE_SET.has(normalized)) return make(formatStdNamespaceHover(normalized));
        const moduleEntry = NifeDocs.LIBRARY_BY_NAME[normalized] || NifeDocs.LIBRARY_BY_NAME[prefix];
        if (moduleEntry) return make(formatLibraryHover(moduleEntry));
        const namespaceEntry = getNamespaceEntry(index, normalized);
        if (namespaceEntry) {
          return make(`**namespace** \`${normalized}\`\n\nDeclared in \`${namespaceEntry.path || ""}\`.`);
        }
      }

      const name = selected.text;
      if (Object.prototype.hasOwnProperty.call(NifeDocs.KEYWORD_DOCS, name)) {
        return make(formatKeywordHover(name));
      }

      const program = safeParse(text, ctx.path || null);
      const fn = collectFunctionAt(program, text, offset);
      const local = nearestLocal(localDeclarations(fn, text, offset), name, offset);
      if (local) return make(formatLocalHover(local, fn));

      if (name === "std") return make(formatStdHover());
      if (STD_NAMESPACE_SET.has(name)) return make(formatStdNamespaceHover(name));

      const resolved = resolveCallable(name, text, index);
      if (resolved && resolved.kind === "workspace") return make(formatWorkspaceHover(resolved));
      if (resolved && resolved.kind === "builtin") return make(formatBuiltinHover(resolved.name));

      const moduleEntry = NifeDocs.LIBRARY_BY_NAME[name];
      if (moduleEntry) return make(formatLibraryHover(moduleEntry));
      const namespaceEntry = getNamespaceEntry(index, name);
      if (namespaceEntry) {
        return make(`**namespace** \`${name}\`\n\nDeclared in \`${namespaceEntry.path || ""}\`.`);
      }
      if (program && program.namespaceName === name) {
        return make(`**namespace** \`${name}\`\n\nDeclared in this file.`);
      }
      return null;
    } catch {
      return null;
    }
  }

  // ---- definition --------------------------------------------------------

  function getDefinition(ctx, index) {
    try {
      if (!ctx) return [];
      const text = resolveContextText(ctx, index);
      if (!text) return [];
      const offset = clampOffset(text, ctx.offset);
      const path = typeof ctx.path === "string" ? ctx.path : "";
      const program = safeParse(text, path || null);

      if (program && Array.isArray(program.usings)) {
        for (const using of program.usings) {
          if (!using || !using.name) continue;
          const start = Number.isFinite(using.start) ? using.start : 0;
          const end = Number.isFinite(using.end) ? using.end : text.length;
          if (offset < start || offset > end) continue;
          const token = findTokenAt(text, offset);
          if (!token || token.kind === "keyword") continue;
          if (isStdNamespaceName(using.name)) return [];
          const entry = getNamespaceEntry(index, using.name);
          if (!entry) return [];
          const range = namespaceDeclarationRange(entry);
          return [{ path: entry.path, from: range.from, to: range.to }];
        }
      }

      const chain = qualifiedChainAt(text, offset);
      if (!chain) return [];

      if (chain.segments.length > 1) {
        const fullName = chain.fullName;
        const normalizedFull = stripStdPrefix(fullName);
        if (Object.prototype.hasOwnProperty.call(NifeDocs.BUILTINS, normalizedFull)) return [];
        if (isStdNamespaceName(normalizedFull)) return [];
        const resolved = resolveCallable(fullName, text, index);
        if (resolved && resolved.kind === "workspace") {
          if (resolved.fromCurrentFile || !resolved.entry) {
            const range = functionNameRange(resolved.fn, null, text);
            return [{ path, from: range.from, to: range.to }];
          }
          const range = functionNameRange(resolved.fn, resolved.entry);
          return [{ path: resolved.entry.path || resolved.path || "", from: range.from, to: range.to }];
        }
        const selectedPrefix = chain.segments.slice(0, chain.index + 1).map((segment) => segment.text).join(".");
        const normalizedSelected = stripStdPrefix(selectedPrefix);
        if (Object.prototype.hasOwnProperty.call(NifeDocs.BUILTINS, normalizedSelected)) return [];
        if (isStdNamespaceName(normalizedSelected)) return [];
        const selectedEntry = getNamespaceEntry(index, normalizedSelected);
        if (selectedEntry) {
          const range = namespaceDeclarationRange(selectedEntry);
          return [{ path: selectedEntry.path, from: range.from, to: range.to }];
        }
        return [];
      }

      const selectedText = chain.segments[0].text;
      if (!selectedText) return [];

      const fn = collectFunctionAt(program, text, offset);
      const declarations = localDeclarations(fn, text, offset);
      const local = nearestLocal(declarations, selectedText, offset);
      if (local) return [{ path, from: local.start, to: local.end }];

      const resolved = resolveCallable(selectedText, text, index);
      if (resolved && resolved.kind === "builtin") return [];
      if (resolved && resolved.kind === "workspace") {
        if (resolved.fromCurrentFile || !resolved.entry) {
          const range = functionNameRange(resolved.fn, null, text);
          return [{ path, from: range.from, to: range.to }];
        }
        const range = functionNameRange(resolved.fn, resolved.entry);
        return [{ path: resolved.entry.path || resolved.path || "", from: range.from, to: range.to }];
      }

      if (isStdNamespaceName(selectedText)) return [];
      const namespaceEntry = getNamespaceEntry(index, selectedText);
      if (namespaceEntry) {
        const range = namespaceDeclarationRange(namespaceEntry);
        return [{ path: namespaceEntry.path, from: range.from, to: range.to }];
      }
      return [];
    } catch {
      return [];
    }
  }

  // ---- signature help ----------------------------------------------------

  function callNameBeforeToken(tokens, openIndex) {
    let cursor = openIndex - 1;
    if (cursor < 0) return null;
    if (!tokens[cursor] || tokens[cursor].kind !== "ident") return null;
    const parts = [tokens[cursor].text];
    cursor -= 1;
    while (cursor >= 1 && tokens[cursor] && tokens[cursor].kind === "." && tokens[cursor - 1] && tokens[cursor - 1].kind === "ident") {
      parts.unshift(tokens[cursor - 1].text);
      cursor -= 2;
    }
    return { name: parts.join(".") };
  }

  function isNonCallableName(name) {
    const parts = toText(name).split(".");
    if (parts.length === 1 && (KEYWORD_SET.has(parts[0]) || TYPE_SET.has(parts[0]))) return true;
    for (const part of parts) {
      if (KEYWORD_SET.has(part)) return true;
    }
    return false;
  }

  function signatureEntryForResolved(resolved) {
    if (!resolved) return null;
    if (resolved.kind === "builtin") {
      const name = resolved.name;
      const def = NifeDocs.BUILTINS[name];
      if (!def) return null;
      const parameters = (def.params || []).map((param) => ({
        label: name === "Console.Write" || name === "Console.WriteLine" ? param.name : NifeDocs.formatParam(param),
      }));
      return {
        label: NifeDocs.formatBuiltinSignature(name),
        documentation: def.doc || "",
        parameters,
      };
    }
    if (resolved.kind === "workspace" && resolved.fn) {
      const fn = resolved.fn;
      const namespaceName = resolved.namespaceName || "";
      const qualified = resolved.fullName || qualifiedFunctionName(fn, resolved.entry);
      const parameters = (fn.params || []).map((param) => ({
        label: NifeDocs.formatParam({ type: param.type, name: param.name, mode: param.mode }),
      }));
      let documentation = `${fn.isPublic ? "Public" : "Private"} function \`${qualified}\``;
      if (namespaceName) documentation += ` in namespace \`${namespaceName}\``;
      if (resolved.path) documentation += ` (declared in \`${resolved.path}\`)`;
      documentation += ".";
      return {
        label: NifeCore.formatFunctionSignature(fn),
        documentation,
        parameters,
      };
    }
    return null;
  }

  function getSignatureHelp(ctx, index) {
    try {
      if (!ctx) return [];
      const text = resolveContextText(ctx, index);
      if (!text) return [];
      const offset = clampOffset(text, ctx.offset);
      const prefix = text.slice(0, offset);
      let tokens;
      try {
        tokens = (NifeCore.lex(prefix).tokens || []).filter((token) => token.kind !== "eof" && token.start < offset);
      } catch {
        return [];
      }
      const stack = [];
      const closing = { ")": "(", "]": "[", "}": "{" };
      for (let i = 0; i < tokens.length; i += 1) {
        const token = tokens[i];
        if (token.kind === "(" || token.kind === "[" || token.kind === "{") {
          stack.push({ char: token.kind, index: i });
        } else if (token.kind === ")" || token.kind === "]" || token.kind === "}") {
          const want = closing[token.kind];
          for (let j = stack.length - 1; j >= 0; j -= 1) {
            if (stack[j].char === want) {
              stack.splice(j);
              break;
            }
          }
        }
      }
      for (let i = stack.length - 1; i >= 0; i -= 1) {
        const open = stack[i];
        if (open.char !== "(") continue;
        const nameInfo = callNameBeforeToken(tokens, open.index);
        if (!nameInfo) continue;
        if (isNonCallableName(nameInfo.name)) continue;
        const resolved = resolveCallable(nameInfo.name, text, index);
        if (!resolved) return [];
        const entry = signatureEntryForResolved(resolved);
        return entry ? [entry] : [];
      }
      return [];
    } catch {
      return [];
    }
  }

  // ---- symbols / folding -------------------------------------------------

  function functionSymbol(fn) {
    return {
      name: fn.name,
      kind: "function",
      detail: NifeCore.formatFunctionSignature(fn),
      range: { from: fn.start, to: fn.end },
      selectionRange: { from: fn.nameStart, to: fn.nameEnd },
    };
  }

  function getDocumentSymbols(text, path) {
    try {
      const source = toText(text);
      if (!source) return [];
      const program = safeParse(source, path == null ? null : path);
      if (!program) return [];
      const functions = (program.functions || []).map(functionSymbol);
      if (program.namespaceName) {
        const namespaceStart = program.namespaceLoc && Number.isFinite(program.namespaceLoc.offset)
          ? program.namespaceLoc.offset
          : 0;
        const selectionRange = namespaceNameRange(program, source);
        return [{
          name: program.namespaceName,
          kind: "namespace",
          detail: "namespace",
          range: { from: namespaceStart, to: Number.isFinite(program.end) ? program.end : source.length },
          selectionRange,
          children: functions,
        }];
      }
      return functions;
    } catch {
      return [];
    }
  }

  function getFoldingRanges(text) {
    try {
      const source = toText(text);
      if (!source) return [];
      const ranges = [];
      try {
        const tokens = NifeCore.lex(source).tokens || [];
        const stack = [];
        for (const token of tokens) {
          if (token.kind === "{") {
            stack.push(token);
          } else if (token.kind === "}") {
            const open = stack.pop();
            if (open && open.line !== token.line) {
              ranges.push({ from: open.start, to: token.end, kind: "region" });
            }
          }
        }
      } catch {
        // ignore lexical failure for braces
      }

      let index = 0;
      while (index < source.length) {
        const ch = source[index];
        if (ch === "\"") {
          index += 1;
          while (index < source.length) {
            if (source[index] === "\\") {
              index += 2;
              continue;
            }
            if (source[index] === "\"") {
              index += 1;
              break;
            }
            if (source[index] === "\n") {
              index += 1;
              break;
            }
            index += 1;
          }
          continue;
        }
        if (ch === "/" && source[index + 1] === "/") {
          index += 2;
          while (index < source.length && source[index] !== "\n") index += 1;
          continue;
        }
        if (ch === "/" && source[index + 1] === "*") {
          const start = index;
          index += 2;
          while (index < source.length) {
            if (source[index] === "*" && source[index + 1] === "/") {
              index += 2;
              break;
            }
            index += 1;
          }
          if (source.slice(start, index).includes("\n")) {
            ranges.push({ from: start, to: index, kind: "comment" });
          }
          continue;
        }
        index += 1;
      }
      ranges.sort((left, right) => left.from - right.from || right.to - left.to);
      return ranges;
    } catch {
      return [];
    }
  }

  function collectIndexFunctions(index) {
    const out = [];
    for (const entry of indexEntries(index)) {
      const path = entry && entry.path ? normalizePath(entry.path) : "";
      for (const fn of entryFunctions(entry)) {
        if (!fn || !fn.name || fn.isExternal) continue;
        const range = functionNameRange(fn, entry);
        const namespaceName = functionNamespace(fn, entry);
        out.push({
          fn,
          entry,
          path,
          namespaceName,
          qualified: namespaceName ? `${namespaceName}.${fn.name}` : fn.name,
          from: range.from,
          to: range.to,
        });
      }
    }
    if (!out.length && index && typeof index.findFunctions === "function") {
      try {
        for (const item of index.findFunctions("") || []) {
          if (!item || !item.fn || !item.fn.name) continue;
          if (item.fn.isExternal) continue;
          const entry = item.entry || null;
          const range = functionNameRange(item.fn, entry);
          const namespaceName = functionNamespace(item.fn, entry);
          out.push({
            fn: item.fn,
            entry,
            path: entry && entry.path ? normalizePath(entry.path) : "",
            namespaceName,
            qualified: item.qualified || (namespaceName ? `${namespaceName}.${item.fn.name}` : item.fn.name),
            from: range.from,
            to: range.to,
          });
        }
      } catch {
        // ignore malformed fallback
      }
    }
    out.sort((left, right) => left.qualified.localeCompare(right.qualified) || left.path.localeCompare(right.path));
    return out;
  }

  function buildWorkspaceSymbols(index, query) {
    try {
      const needle = toText(query).trim().toLowerCase();
      const symbols = [];
      for (const item of collectIndexFunctions(index)) {
        if (needle && !item.qualified.toLowerCase().includes(needle) && !item.fn.name.toLowerCase().includes(needle)) continue;
        if (!item.path) continue;
        symbols.push({
          path: item.path,
          from: item.from,
          to: item.to,
          name: item.qualified,
          kind: "function",
        });
      }
      return symbols;
    } catch {
      return [];
    }
  }

  // ---- Monarch and language configuration --------------------------------

  function createLanguageConfiguration() {
    return {
      comments: { lineComment: "//", blockComment: ["/*", "*/"] },
      brackets: [
        ["{", "}"],
        ["[", "]"],
        ["(", ")"],
      ],
      autoClosingPairs: [
        { open: "{", close: "}" },
        { open: "[", close: "]" },
        { open: "(", close: ")" },
        { open: "\"", close: "\"", notIn: ["string", "comment"] },
      ],
      surroundingPairs: [
        { open: "{", close: "}" },
        { open: "[", close: "]" },
        { open: "(", close: ")" },
        { open: "\"", close: "\"" },
      ],
      wordPattern: /[_A-Za-z][_A-Za-z0-9]*/,
    };
  }

  function createMonarch() {
    return {
      defaultToken: "",
      tokenPostfix: `.${LANGUAGE_ID}`,
      ignoreCase: false,
      keywords: [...NifeDocs.KEYWORDS],
      controlKeywords: [...NifeDocs.CONTROL_KEYWORDS],
      modifierKeywords: [...NifeDocs.MODIFIER_KEYWORDS],
      typeKeywords: [...NifeDocs.TYPE_NAMES],
      stdNamespaces: [...NifeDocs.STD_NAMESPACES, "std"],
      libraryModules: [...LIBRARY_NAMES],
      builtins: [...BUILTIN_MEMBER_NAMES],
      operators: [
        "+", "-", "*", "/", "%", "&", "|", "^", "~", "!", "=", "<", ">", "?",
        "&&", "||", "==", "!=", "<=", ">=", "<<=", ">>=", "<<", ">>", "=>",
        "+=", "-=", "*=", "/=", "%=", "&=", "|=", "^=",
      ],
      symbols: /[=><!~?:&|+\-*/^%]+/,
      tokenizer: {
        root: [
          [/\/\/.*$/, "comment"],
          [/\/\*/, "comment", "@comment"],
          [/"/, "string", "@string"],
          [/\s+/, "white"],
          [/0[xX][0-9a-fA-F](?:_?[0-9a-fA-F])*/, "number.hex"],
          [/0[bB][01](?:_?[01])*/, "number.binary"],
          [/\d(?:_?\d)*\.\d(?:_?\d)*(?:[eE][+-]?\d(?:_?\d)*)?/, "number.float"],
          [/\d(?:_?\d)*(?:[eE][+-]?\d(?:_?\d)*)?/, "number"],
          [
            /[A-Za-z_][A-Za-z0-9_]*(?=\s*\()/,
            {
              cases: {
                "@controlKeywords": "keyword.control",
                "@modifierKeywords": "keyword.modifier",
                "@typeKeywords": "type",
                "@stdNamespaces": "namespace",
                "@libraryModules": "namespace",
                "@builtins": "support.function",
                "@keywords": "keyword",
                "@default": "identifier.function",
              },
            },
          ],
          [
            /[A-Za-z_][A-Za-z0-9_]*/,
            {
              cases: {
                "@controlKeywords": "keyword.control",
                "@modifierKeywords": "keyword.modifier",
                "@typeKeywords": "type",
                "@stdNamespaces": "namespace",
                "@libraryModules": "namespace",
                "@builtins": "support.function",
                "@keywords": "keyword",
                "@default": "identifier",
              },
            },
          ],
          [/[{}()\[\]]/, "delimiter.bracket"],
          [/[;,.]/, "delimiter"],
          [/[+\-*/%&|^~!=<>?:]+/, "operator"],
          [/[^\s]/, "invalid"],
        ],
        comment: [
          [/\*\//, "comment", "@pop"],
          [/[^\/*]+/, "comment"],
          [/[\/*]/, "comment"],
        ],
        string: [
          [/[^\\"\n]+/, "string"],
          [/\\./, "string.escape"],
          [/"/, "string", "@pop"],
          [/\n/, { token: "string.invalid", next: "@pop" }],
        ],
      },
    };
  }

  function createLanguageDefinition() {
    return {
      id: LANGUAGE_ID,
      name: "Nife",
      extensions: ["nife"],
      aliases: ["Nife"],
      monarch: createMonarch(),
      configuration: createLanguageConfiguration(),
    };
  }

  // ---- registration ------------------------------------------------------

  function install(api, options = {}) {
    const settings = options && typeof options === "object" ? options : {};
    const cleanups = [];

    const track = (resource) => {
      if (!resource) return;
      let disposeFn = null;
      if (typeof resource === "function") disposeFn = resource;
      else if (typeof resource.dispose === "function") disposeFn = () => resource.dispose();
      if (!disposeFn) return;
      let called = false;
      const once = () => {
        if (called) return;
        called = true;
        try {
          disposeFn();
        } catch {
          // ignore provider cleanup failures
        }
      };
      cleanups.push(once);
      if (api && api.disposables && typeof api.disposables.add === "function") {
        try {
          api.disposables.add(once);
        } catch {
          // ignore tracking failures
        }
      }
    };

    const registerLanguageMethod = (method, ...args) => {
      if (!api || !api.languages || typeof api.languages[method] !== "function") return;
      try {
        track(api.languages[method](...args));
      } catch {
        // a broken registration must not break plugin activation
      }
    };

    const selector = { language: LANGUAGE_ID };
    const getIndex = () => settings.index;

    registerLanguageMethod("register", createLanguageDefinition());
    registerLanguageMethod("registerCompletionProvider", selector, {
      provideCompletionItems(context) {
        try {
          return getCompletions(context, getIndex());
        } catch {
          return [];
        }
      },
    });
    registerLanguageMethod("registerHoverProvider", selector, {
      provideHover(context) {
        try {
          return getHover(context, getIndex());
        } catch {
          return null;
        }
      },
    });
    registerLanguageMethod("registerDefinitionProvider", selector, {
      provideLocations(context) {
        try {
          return getDefinition(context, getIndex());
        } catch {
          return [];
        }
      },
    });
    registerLanguageMethod("registerSignatureHelpProvider", selector, {
      provideRanges(context) {
        try {
          return getSignatureHelp(context, getIndex());
        } catch {
          return [];
        }
      },
    });
    registerLanguageMethod("registerDocumentSymbolProvider", selector, {
      provideRanges(context) {
        try {
          return getDocumentSymbols(context && context.text, context && context.path);
        } catch {
          return [];
        }
      },
    });
    registerLanguageMethod("registerWorkspaceSymbolProvider", {
      provideWorkspaceSymbols(context) {
        try {
          return buildWorkspaceSymbols(getIndex(), context && context.query ? context.query : "");
        } catch {
          return [];
        }
      },
    });
    registerLanguageMethod("registerFoldingProvider", selector, {
      provideFoldingRanges(context) {
        try {
          return getFoldingRanges(context && context.text);
        } catch {
          return [];
        }
      },
    });

    let disposed = false;
    return {
      dispose() {
        if (disposed) return;
        disposed = true;
        while (cleanups.length) {
          const cleanup = cleanups.pop();
          cleanup();
        }
      },
    };
  }

  function register(api, options = {}) {
    return install(api, options);
  }

  return {
    LANGUAGE_ID,
    register,
    install,
    getCompletions,
    getHover,
    getDefinition,
    getSignatureHelp,
    getDocumentSymbols,
    getFoldingRanges,
    buildWorkspaceSymbols,
    resolveCallable,
    findTokenAt,
    createMonarch,
    createLanguageConfiguration,
    createLanguageDefinition,
  };
})();
