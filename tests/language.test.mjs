import test from "node:test";
import assert from "node:assert/strict";
import { __internals } from "../plugin/main.js";

const { NifeLanguage, NifeCore, NifeDocs } = __internals;

const BASE64_SOURCE = `namespace Base64;

private void EncodeSmall(in buffer data, i32 length, ref buffer result) {
    mut i32 i = 0;
    result[0] = data[0];
}

public buffer Encode(in buffer data) {
    i32 length = Buffer.Length(in data);
    return data;
}

public i32 TryDecode(in buffer data, ref buffer result) {
    return 0;
}
`;

const MAIN_SOURCE = `namespace App;
using std;
using Base64;

private i32 Helper() => 1;

public i32 Main(in buffer data, ref i32 out) {
    mut i32 count = 0;
    Base64.Encode(in data);
    Console.WriteLine(count);
    return Helper();
}
`;

function makeIndex(sources, ready = true) {
  const files = new Map();
  for (const [filePath, text] of Object.entries(sources)) {
    const program = NifeCore.parse(text, filePath);
    files.set(filePath, {
      path: filePath,
      text,
      program,
      namespaceName: program.namespaceName || "",
      usings: program.usings.map((entry) => entry.name),
      functions: program.functions,
    });
  }
  const namespaces = new Map();
  for (const entry of files.values()) {
    if (entry.namespaceName && !namespaces.has(entry.namespaceName)) namespaces.set(entry.namespaceName, entry);
  }
  return {
    files,
    ready,
    getFile(filePath) {
      return files.get(filePath) || null;
    },
    getNamespace(name) {
      return namespaces.get(name) || null;
    },
    allFiles() {
      return [...files.values()];
    },
    findFunctions(query = "") {
      const needle = String(query || "").toLowerCase();
      const results = [];
      for (const entry of files.values()) {
        for (const fn of entry.functions) {
          if (fn.isExternal) continue;
          const qualified = fn.namespaceName ? `${fn.namespaceName}.${fn.name}` : fn.name;
          if (needle && !qualified.toLowerCase().includes(needle) && !fn.name.toLowerCase().includes(needle)) continue;
          results.push({ entry, fn, qualified });
        }
      }
      return results;
    },
  };
}

function mainIndex() {
  return makeIndex({
    "lib/Base64.nife": BASE64_SOURCE,
    "src/main.nife": MAIN_SOURCE,
  });
}

function defaultIndex() {
  return makeIndex({ "lib/Base64.nife": BASE64_SOURCE });
}

function cursorAt(text, marker, offsetInside = 0) {
  const index = text.indexOf(marker);
  assert.ok(index >= 0, `marker not found: ${marker}`);
  return index + offsetInside;
}

function lineSpan(text, range) {
  const before = text.slice(0, range.from);
  const startLine = before.split("\n").length;
  const endLine = text.slice(0, range.to).split("\n").length;
  return { startLine, endLine, span: endLine - startLine };
}

test("register registers Nife language, Monarch tokenizer, configuration and providers with mock API", () => {
  const registrations = [];
  let disposed = 0;
  const mockApi = {
    languages: {
      register(definition) {
        registrations.push({ kind: "language", definition });
        return () => { disposed += 1; };
      },
      registerCompletionProvider(selector, provider) {
        registrations.push({ kind: "completion", selector, provider });
        return () => { disposed += 1; };
      },
      registerHoverProvider(selector, provider) {
        registrations.push({ kind: "hover", selector, provider });
        return () => { disposed += 1; };
      },
      registerDefinitionProvider(selector, provider) {
        registrations.push({ kind: "definition", selector, provider });
        return () => { disposed += 1; };
      },
      registerSignatureHelpProvider(selector, provider) {
        registrations.push({ kind: "signatureHelp", selector, provider });
        return () => { disposed += 1; };
      },
      registerDocumentSymbolProvider(selector, provider) {
        registrations.push({ kind: "documentSymbol", selector, provider });
        return () => { disposed += 1; };
      },
      registerWorkspaceSymbolProvider(provider) {
        registrations.push({ kind: "workspaceSymbol", provider });
        return () => { disposed += 1; };
      },
      registerFoldingProvider(selector, provider) {
        registrations.push({ kind: "folding", selector, provider });
        return () => { disposed += 1; };
      },
    },
    ui: { notify() {} },
    disposables: {
      added: [],
      add(resource) {
        this.added.push(resource);
        return () => {};
      },
    },
  };

  const index = mainIndex();
  let controller;
  assert.doesNotThrow(() => {
    controller = NifeLanguage.register(mockApi, { index });
  });
  assert.equal(typeof controller.dispose, "function");
  assert.equal(registrations.length, 8);
  assert.equal(mockApi.disposables.added.length, 8);

  for (const entry of registrations) {
    if (entry.kind !== "language" && entry.kind !== "workspaceSymbol") {
      assert.deepEqual(entry.selector, { language: "nife" });
    }
  }

  const language = registrations.find((entry) => entry.kind === "language").definition;
  assert.equal(language.id, "nife");
  assert.equal(language.name, "Nife");
  assert.deepEqual(language.extensions, ["nife"]);
  assert.deepEqual(language.aliases, ["Nife"]);

  const monarch = language.monarch;
  assert.ok(monarch && typeof monarch === "object");
  assert.ok(Array.isArray(monarch.keywords));
  assert.ok(monarch.keywords.includes("namespace"));
  assert.ok(monarch.keywords.includes("return"));
  assert.ok(monarch.controlKeywords.includes("if"));
  assert.ok(monarch.controlKeywords.includes("while"));
  assert.ok(monarch.typeKeywords.includes("i32"));
  assert.ok(monarch.typeKeywords.includes("buffer"));
  assert.ok(monarch.stdNamespaces.includes("Buffer"));
  assert.ok(monarch.stdNamespaces.includes("Console"));
  assert.ok(monarch.stdNamespaces.includes("std"));
  assert.ok(monarch.libraryModules.includes("Base64"));
  assert.ok(monarch.builtins.includes("New"));
  assert.ok(monarch.builtins.includes("WriteLine"));
  assert.ok(Array.isArray(monarch.tokenizer.root) && monarch.tokenizer.root.length > 0);
  assert.ok(Array.isArray(monarch.tokenizer.comment) && monarch.tokenizer.comment.length > 0);
  assert.ok(Array.isArray(monarch.tokenizer.string) && monarch.tokenizer.string.length > 0);
  const rootTokens = monarch.tokenizer.root
    .flatMap((rule) => Array.isArray(rule) ? rule.slice(1) : [])
    .flatMap((value) => typeof value === "string" ? [value] : value && value.token ? [value.token] : [])
    .join(" ");
  assert.match(rootTokens, /comment|string|number|keyword|type|namespace|operator|delimiter|invalid/);

  const config = language.configuration;
  assert.equal(config.comments.lineComment, "//");
  assert.deepEqual(config.comments.blockComment, ["/*", "*/"]);
  assert.ok(config.brackets.some((pair) => pair[0] === "{" && pair[1] === "}"));
  assert.ok(config.brackets.some((pair) => pair[0] === "(" && pair[1] === ")"));
  assert.ok(config.autoClosingPairs.some((pair) => pair.open === "[" && pair.close === "]"));
  assert.ok(config.surroundingPairs.some((pair) => pair.open === "{" && pair.close === "}"));

  const providerByKind = (kind) => registrations.find((entry) => entry.kind === kind).provider;
  const dotText = "using std;\nBuffer.";
  const completionProvider = providerByKind("completion");
  const completionItems = completionProvider.provideCompletionItems({ path: "main.nife", text: dotText, offset: dotText.length });
  assert.ok(completionItems.some((item) => item.label === "New"));
  const hoverProvider = providerByKind("hover");
  const hoverText = "using std;\nBuffer.New(1);";
  const hover = hoverProvider.provideHover({ path: "main.nife", text: hoverText, offset: cursorAt(hoverText, "New") });
  assert.match(hover.text, /Buffer\.New/);
  const definitionProvider = providerByKind("definition");
  const definitionText = "using Base64;\nBase64.Encode(in data);";
  const defs = definitionProvider.provideLocations({ path: "main.nife", text: definitionText, offset: cursorAt(definitionText, "Encode") });
  assert.equal(defs[0].path, "lib/Base64.nife");
  const signatureProvider = providerByKind("signatureHelp");
  const sigs = signatureProvider.provideRanges({ path: "main.nife", text: "using std;\nBuffer.New(", offset: "using std;\nBuffer.New(".length });
  assert.equal(sigs.length, 1);
  const documentSymbolProvider = providerByKind("documentSymbol");
  const symbols = documentSymbolProvider.provideRanges({ path: "src/main.nife", text: MAIN_SOURCE });
  assert.equal(symbols[0].kind, "namespace");
  const workspaceSymbolProvider = providerByKind("workspaceSymbol");
  const workspaceSymbols = workspaceSymbolProvider.provideWorkspaceSymbols({ query: "TryDecode" });
  assert.equal(workspaceSymbols.length, 1);
  const foldingProvider = providerByKind("folding");
  const folding = foldingProvider.provideFoldingRanges({ path: "src/main.nife", text: MAIN_SOURCE });
  assert.ok(folding.length >= 1);

  controller.dispose();
  assert.equal(disposed, 8);
  controller.dispose();
  assert.equal(disposed, 8);

  const installed = NifeLanguage.install({
    languages: {
      register() { return () => {}; },
    },
    disposables: { add() { return () => {}; } },
  }, { index: null });
  assert.deepEqual(Object.keys(installed), ["dispose"]);
  assert.doesNotThrow(() => installed.dispose());

  assert.doesNotThrow(() => NifeLanguage.register({}, {}));
  assert.doesNotThrow(() => NifeLanguage.install({ languages: { register() { throw new Error("boom"); } } }, {}));
});

test("completion members after dot for std namespaces, workspace modules and current namespace", () => {
  const index = mainIndex();

  const bufferText = "using std;\nBuffer.";
  const bufferItems = NifeLanguage.getCompletions({ path: "src/main.nife", text: bufferText, offset: bufferText.length }, index);
  const bufferLabels = bufferItems.map((item) => item.label);
  for (const member of ["New", "Length", "Read32", "Write32", "Copy", "Adler32", "SkipJsonSpace"]) {
    assert.ok(bufferLabels.includes(member), `Buffer. should include ${member}`);
  }
  const newItem = bufferItems.find((item) => item.label === "New");
  assert.equal(newItem.kind, "function");
  assert.equal(newItem.detail, NifeDocs.formatBuiltinSignature("Buffer.New"));
  assert.equal(newItem.documentation, NifeDocs.BUILTINS["Buffer.New"].doc);
  assert.equal(newItem.insertText, "New");
  assert.equal(typeof newItem.sortText, "string");

  const consoleText = "using std;\nConsole.";
  const consoleLabels = NifeLanguage.getCompletions({ path: "src/main.nife", text: consoleText, offset: consoleText.length }, index).map((item) => item.label);
  for (const member of ["Write", "WriteLine", "WriteBytes", "Error", "Read"]) {
    assert.ok(consoleLabels.includes(member), `Console. should include ${member}`);
  }
  for (const namespaceName of ["Str", "File", "Args", "F32", "F64"]) {
    const text = `using std;\n${namespaceName}.`;
    const labels = NifeLanguage.getCompletions({ path: "src/main.nife", text, offset: text.length }, index).map((item) => item.label);
    const expected = Object.keys(NifeDocs.BUILTINS)
      .filter((key) => key.startsWith(`${namespaceName}.`))
      .map((key) => key.slice(namespaceName.length + 1));
    assert.deepEqual(labels, expected, `${namespaceName}. members`);
  }

  const stdText = "using std;\nstd.";
  const stdLabels = NifeLanguage.getCompletions({ path: "src/main.nife", text: stdText, offset: stdText.length }, index).map((item) => item.label);
  for (const namespaceName of NifeDocs.STD_NAMESPACES) {
    assert.ok(stdLabels.includes(namespaceName), `std. should include ${namespaceName}`);
  }

  const stdBufferText = "using std;\nstd.Buffer.";
  const stdBufferLabels = NifeLanguage.getCompletions({ path: "src/main.nife", text: stdBufferText, offset: stdBufferText.length }, index).map((item) => item.label);
  assert.ok(stdBufferLabels.includes("New"));
  assert.ok(stdBufferLabels.includes("Length"));

  const moduleText = "using Base64;\nBase64.";
  const moduleItems = NifeLanguage.getCompletions({ path: "src/main.nife", text: moduleText, offset: moduleText.length }, index);
  const moduleLabels = moduleItems.map((item) => item.label);
  assert.ok(moduleLabels.includes("Encode"));
  assert.ok(moduleLabels.includes("TryDecode"));
  assert.ok(!moduleLabels.includes("EncodeSmall"), "private module functions must not be suggested");
  const encodeItem = moduleItems.find((item) => item.label === "Encode");
  assert.equal(encodeItem.kind, "function");
  assert.match(encodeItem.detail, /Encode\(in buffer data\)/);
  assert.match(encodeItem.documentation, /Base64/);

  const currentText = `namespace Local;
using std;

private i32 Secret() => 1;

public i32 Main() {
    Local.
}
`;
  const localOffset = currentText.indexOf("Local.") + "Local.".length;
  const localLabels = NifeLanguage.getCompletions({ path: "src/local.nife", text: currentText, offset: localOffset }, makeIndex({})).map((item) => item.label);
  assert.ok(localLabels.includes("Secret"));
  assert.ok(localLabels.includes("Main"));

  const unknownText = "using std;\nNope.";
  assert.deepEqual(NifeLanguage.getCompletions({ path: "src/main.nife", text: unknownText, offset: unknownText.length }, index), []);

  const overrideText = "using std;\nBuffer.";
  const overrideItems = NifeLanguage.getCompletions({ path: "src/main.nife", offset: overrideText.length }, index, overrideText);
  assert.ok(overrideItems.some((item) => item.label === "New"));
});

test("general completion includes locals, params, functions, builtins, keywords, types and snippets", () => {
  const index = mainIndex();
  const offset = MAIN_SOURCE.indexOf("    return Helper();") + 4;
  const items = NifeLanguage.getCompletions({ path: "src/main.nife", text: MAIN_SOURCE, offset }, index);
  const find = (label) => items.find((item) => item.label === label);

  const local = items.find((item) => item.label === "count" && item.kind === "variable");
  assert.ok(local);
  assert.match(local.detail, /mut i32 count/);
  assert.match(local.documentation, /local variable/i);

  const paramData = items.find((item) => item.label === "data" && item.kind === "variable");
  assert.ok(paramData);
  assert.match(paramData.detail, /in buffer data/);
  assert.match(paramData.documentation, /Parameter/);
  const paramOut = items.find((item) => item.label === "out" && item.kind === "variable");
  assert.ok(paramOut);
  assert.match(paramOut.detail, /ref i32 out/);

  const helper = items.find((item) => item.label === "Helper" && item.kind === "function");
  assert.ok(helper);
  assert.equal(helper.detail, NifeCore.formatFunctionSignature(NifeCore.parse(MAIN_SOURCE, "src/main.nife").functions[0]));
  const workspacePublic = items.find((item) => item.label === "Encode" && item.kind === "function");
  assert.ok(workspacePublic);
  assert.match(workspacePublic.detail, /buffer Encode\(in buffer data\)/);
  assert.ok(!items.some((item) => item.label === "EncodeSmall"), "private imported function must be hidden");

  const builtin = find("Buffer.New");
  assert.equal(builtin.kind, "function");
  assert.equal(builtin.detail, NifeDocs.formatBuiltinSignature("Buffer.New"));

  const snippet = find("main");
  assert.equal(snippet.kind, "snippet");
  assert.equal(snippet.snippet, true);
  assert.match(snippet.insertText, /\$\{1/);
  assert.ok(snippet.detail.includes("entry point"));
  assert.ok(snippet.documentation.includes("entry point"));

  const keyword = items.find((item) => item.label === "return" && item.kind === "keyword");
  assert.ok(keyword);
  assert.equal(keyword.detail, "keyword");
  assert.match(keyword.documentation, /Return from the current function/);
  const ifKeyword = items.find((item) => item.label === "if" && item.kind === "keyword");
  assert.ok(ifKeyword);
  const functionSnippet = items.find((item) => item.label === "fn" && item.kind === "snippet");
  assert.ok(functionSnippet);

  const type = items.find((item) => item.label === "i32" && item.kind === "class");
  assert.ok(type);
  assert.equal(type.detail, "type");
  assert.match(type.documentation, /32-bit signed integer/);

  for (const item of items) {
    assert.equal(typeof item.label, "string");
    assert.equal(typeof item.kind, "string");
    assert.equal(typeof item.detail, "string");
    assert.equal(typeof item.documentation, "string");
    assert.equal(typeof item.insertText, "string");
    assert.equal(typeof item.sortText, "string");
  }
  const keys = new Set();
  for (const item of items) {
    const key = `${item.kind}|${item.label}`;
    assert.ok(!keys.has(key), `duplicate completion ${key}`);
    keys.add(key);
  }
  for (const label of ["if", "while", "buffer"]) {
    assert.ok(items.some((item) => item.label === label && item.kind === "snippet"), `missing ${label} snippet`);
  }

  const noIndexItems = NifeLanguage.getCompletions({ path: "x.nife", text: "return;", offset: 0 }, null);
  assert.ok(noIndexItems.some((item) => item.label === "namespace" && item.kind === "keyword"));
  assert.ok(noIndexItems.some((item) => item.label === "main" && item.kind === "snippet"));

  const emptyItems = NifeLanguage.getCompletions({ path: "x.nife", text: "", offset: 0 }, makeIndex({}));
  assert.ok(emptyItems.some((item) => item.label === "namespace"));
  assert.ok(emptyItems.some((item) => item.label === "Buffer.New"));
});

test("hover resolves keywords, types, builtins, workspace functions, modules, locals and params", () => {
  const index = mainIndex();

  const keywordHover = NifeLanguage.getHover({ path: "src/main.nife", text: MAIN_SOURCE, offset: cursorAt(MAIN_SOURCE, "return Helper") }, index);
  assert.ok(keywordHover);
  assert.match(keywordHover.text, /keyword/);
  assert.match(keywordHover.text, /return/);
  assert.match(keywordHover.text, /Return from the current function/);
  assert.ok(keywordHover.range.to > keywordHover.range.from);

  const typeHover = NifeLanguage.getHover({ path: "src/main.nife", text: MAIN_SOURCE, offset: cursorAt(MAIN_SOURCE, "in buffer data") + 3 }, index);
  assert.match(typeHover.text, /type/);
  assert.match(typeHover.text, /buffer/);
  assert.match(typeHover.text, /Owned mutable byte buffer/);

  const builtinText = "using std;\nBuffer.New(10);\nstd.Buffer.Read32(in data, 0);\nConsole.WriteLine(\"hi\");";
  const bufferHover = NifeLanguage.getHover({ path: "src/main.nife", text: builtinText, offset: cursorAt(builtinText, "New") }, index);
  assert.match(bufferHover.text, new RegExp(NifeDocs.formatBuiltinSignature("Buffer.New").replace(/[()]/g, "\\$&")));
  assert.match(bufferHover.text, /Allocate a zero-filled/);
  const stdBuiltinHover = NifeLanguage.getHover({ path: "src/main.nife", text: builtinText, offset: cursorAt(builtinText, "Read32") }, index);
  assert.match(stdBuiltinHover.text, /Buffer\.Read32\(in buffer data, i32 index\) -> i32/);
  const consoleHover = NifeLanguage.getHover({ path: "src/main.nife", text: builtinText, offset: cursorAt(builtinText, "WriteLine") }, index);
  assert.match(consoleHover.text, /Console\.WriteLine\(value\) -> bool/);

  const namespaceHover = NifeLanguage.getHover({ path: "src/main.nife", text: "using std;\nBuffer", offset: "using std;\nBu".length }, index);
  assert.match(namespaceHover.text, /std namespace/);
  assert.match(namespaceHover.text, /Buffer/);
  assert.match(namespaceHover.text, /New/);
  const qualifiedStartHover = NifeLanguage.getHover({ path: "src/main.nife", text: builtinText, offset: cursorAt(builtinText, "Buffer.New") }, index);
  assert.match(qualifiedStartHover.text, /Buffer\.New\(i32 size\) -> buffer/);

  const functionHover = NifeLanguage.getHover({ path: "src/main.nife", text: MAIN_SOURCE, offset: cursorAt(MAIN_SOURCE, "Encode(in data)") }, index);
  assert.ok(functionHover);
  assert.match(functionHover.text, /public/);
  assert.match(functionHover.text, /buffer Encode\(in buffer data\)/);
  assert.match(functionHover.text, /Base64/);
  assert.match(functionHover.text, /lib\/Base64\.nife/);

  const unqualifiedText = "using Base64;\npublic i32 Main() {\n    return Encode(in data);\n}";
  const unqualifiedHover = NifeLanguage.getHover({ path: "src/main.nife", text: unqualifiedText, offset: cursorAt(unqualifiedText, "Encode") }, index);
  assert.match(unqualifiedHover.text, /buffer Encode\(in buffer data\)/);

  const currentFunctionText = "namespace App;\npublic i32 Main() {\n    return Helper();\n}\nprivate i32 Helper() => 1;";
  const currentHover = NifeLanguage.getHover({ path: "src/main.nife", text: currentFunctionText, offset: cursorAt(currentFunctionText, "Helper") }, index);
  assert.ok(currentHover);
  assert.match(currentHover.text, /Helper/);

  const moduleText = "using Base64;\nBase64.Encode(in data);";
  const moduleHover = NifeLanguage.getHover({ path: "src/main.nife", text: moduleText, offset: cursorAt(moduleText, "Base64") + 1 }, index);
  assert.match(moduleHover.text, /library module/);
  assert.match(moduleHover.text, /Base64/);
  assert.match(moduleHover.text, /Encode and decode RFC 4648 Base64/);
  assert.match(moduleHover.text, /Group: Binary/);

  const localHover = NifeLanguage.getHover({ path: "src/main.nife", text: MAIN_SOURCE, offset: cursorAt(MAIN_SOURCE, "return Helper") - 1 }, index);
  assert.equal(localHover, null);

  const countUse = MAIN_SOURCE.indexOf("Console.WriteLine(count)") + "Console.WriteLine(".length;
  const localCountHover = NifeLanguage.getHover({ path: "src/main.nife", text: MAIN_SOURCE, offset: countUse }, index);
  assert.match(localCountHover.text, /mut i32 count/);
  assert.match(localCountHover.text, /Local variable/);

  const dataUse = MAIN_SOURCE.indexOf("Encode(in data)") + "Encode(in ".length;
  const paramHover = NifeLanguage.getHover({ path: "src/main.nife", text: MAIN_SOURCE, offset: dataUse }, index);
  assert.match(paramHover.text, /in buffer data/);
  assert.match(paramHover.text, /Parameter/);

  const stdHover = NifeLanguage.getHover({ path: "src/main.nife", text: "using std;\n", offset: cursorAt("using std;\n", "std") + 1 }, index);
  assert.match(stdHover.text, /std namespace/);

  assert.equal(NifeLanguage.getHover({ path: "src/main.nife", text: "unknown", offset: 2 }, index), null);
});

test("definition resolves using directives, qualified members, functions, locals and params", () => {
  const index = mainIndex();

  const usingOffset = MAIN_SOURCE.indexOf("using Base64;") + "using ".length;
  const usingDefs = NifeLanguage.getDefinition({ path: "src/main.nife", text: MAIN_SOURCE, offset: usingOffset }, index);
  assert.equal(usingDefs.length, 1);
  assert.equal(usingDefs[0].path, "lib/Base64.nife");
  assert.ok(usingDefs[0].from >= 0 && usingDefs[0].to > usingDefs[0].from);
  assert.match(BASE64_SOURCE.slice(usingDefs[0].from, usingDefs[0].to), /namespace/);
  assert.match(BASE64_SOURCE.slice(usingDefs[0].from, usingDefs[0].to), /Base64/);

  const qualifiedOffset = MAIN_SOURCE.indexOf("Encode(in data)");
  const qualifiedDefs = NifeLanguage.getDefinition({ path: "src/main.nife", text: MAIN_SOURCE, offset: qualifiedOffset }, index);
  assert.equal(qualifiedDefs.length, 1);
  assert.equal(qualifiedDefs[0].path, "lib/Base64.nife");
  assert.equal(BASE64_SOURCE.slice(qualifiedDefs[0].from, qualifiedDefs[0].to), "Encode");

  const qualifiedStart = MAIN_SOURCE.indexOf("Base64.Encode");
  const qualifiedStartDefs = NifeLanguage.getDefinition({ path: "src/main.nife", text: MAIN_SOURCE, offset: qualifiedStart }, index);
  assert.equal(qualifiedStartDefs[0].path, "lib/Base64.nife");
  assert.equal(BASE64_SOURCE.slice(qualifiedStartDefs[0].from, qualifiedStartDefs[0].to), "Encode");

  const unqualifiedText = "using Base64;\npublic i32 Main() {\n    return Encode(in data);\n}";
  const unqualifiedDefs = NifeLanguage.getDefinition({ path: "src/main.nife", text: unqualifiedText, offset: cursorAt(unqualifiedText, "Encode") }, index);
  assert.equal(unqualifiedDefs.length, 1);
  assert.equal(unqualifiedDefs[0].path, "lib/Base64.nife");
  assert.equal(BASE64_SOURCE.slice(unqualifiedDefs[0].from, unqualifiedDefs[0].to), "Encode");

  const currentDefs = NifeLanguage.getDefinition({ path: "src/main.nife", text: MAIN_SOURCE, offset: MAIN_SOURCE.indexOf("Helper()") }, index);
  assert.equal(currentDefs.length, 1);
  assert.equal(currentDefs[0].path, "src/main.nife");
  assert.equal(MAIN_SOURCE.slice(currentDefs[0].from, currentDefs[0].to), "Helper");

  const localUse = MAIN_SOURCE.indexOf("Console.WriteLine(count)") + "Console.WriteLine(".length;
  const localDefs = NifeLanguage.getDefinition({ path: "src/main.nife", text: MAIN_SOURCE, offset: localUse }, index);
  assert.equal(localDefs.length, 1);
  assert.equal(localDefs[0].path, "src/main.nife");
  assert.equal(MAIN_SOURCE.slice(localDefs[0].from, localDefs[0].to), "count");
  assert.equal(localDefs[0].from, MAIN_SOURCE.indexOf("count = 0"));

  const paramUse = MAIN_SOURCE.indexOf("Encode(in data)") + "Encode(in ".length;
  const paramDefs = NifeLanguage.getDefinition({ path: "src/main.nife", text: MAIN_SOURCE, offset: paramUse }, index);
  assert.equal(paramDefs.length, 1);
  assert.equal(paramDefs[0].path, "src/main.nife");
  assert.equal(MAIN_SOURCE.slice(paramDefs[0].from, paramDefs[0].to), "data");
  assert.equal(paramDefs[0].from, MAIN_SOURCE.indexOf("buffer data") + "buffer ".length);

  assert.deepEqual(NifeLanguage.getDefinition({ path: "src/main.nife", text: MAIN_SOURCE, offset: MAIN_SOURCE.indexOf("New") }, makeIndex({ "src/main.nife": "using std;\nBuffer.New(1);" })), []);
  const builtinText = "using std;\nBuffer.New(1);\nstd.Console.WriteLine(\"x\");";
  assert.deepEqual(NifeLanguage.getDefinition({ path: "src/main.nife", text: builtinText, offset: cursorAt(builtinText, "New") }, index), []);
  assert.deepEqual(NifeLanguage.getDefinition({ path: "src/main.nife", text: builtinText, offset: cursorAt(builtinText, "WriteLine") }, index), []);
  assert.deepEqual(NifeLanguage.getDefinition({ path: "src/main.nife", text: "using std;\nfoo();", offset: 12 }, index), []);
  assert.deepEqual(NifeLanguage.getDefinition({ path: "src/main.nife", text: "using std;\n", offset: 6 }, index), []);
});

test("signature help returns builtin and workspace signatures for the innermost open call", () => {
  const index = mainIndex();

  const builtinText = "using std;\nBuffer.New(";
  const builtinSig = NifeLanguage.getSignatureHelp({ path: "src/main.nife", text: builtinText, offset: builtinText.length }, index);
  assert.equal(builtinSig.length, 1);
  assert.equal(builtinSig[0].label, NifeDocs.formatBuiltinSignature("Buffer.New"));
  assert.equal(builtinSig[0].documentation, NifeDocs.BUILTINS["Buffer.New"].doc);
  assert.deepEqual(builtinSig[0].parameters, [{ label: "i32 size" }]);

  const consoleText = "using std;\nConsole.WriteLine(";
  const consoleSig = NifeLanguage.getSignatureHelp({ path: "src/main.nife", text: consoleText, offset: consoleText.length }, index);
  assert.equal(consoleSig[0].label, NifeDocs.formatBuiltinSignature("Console.WriteLine"));
  assert.deepEqual(consoleSig[0].parameters, [{ label: "value" }]);

  const workspaceText = "using Base64;\nBase64.Encode(in data, ";
  const workspaceSig = NifeLanguage.getSignatureHelp({ path: "src/main.nife", text: workspaceText, offset: workspaceText.length }, index);
  assert.equal(workspaceSig.length, 1);
  assert.match(workspaceSig[0].label, /^buffer Encode\(in buffer data\)$/);
  assert.match(workspaceSig[0].documentation, /Public/);
  assert.match(workspaceSig[0].documentation, /Base64/);
  assert.match(workspaceSig[0].documentation, /lib\/Base64\.nife/);
  assert.deepEqual(workspaceSig[0].parameters, [{ label: "in buffer data" }]);

  const unqualifiedText = "using Base64;\nEncode(";
  const unqualifiedSig = NifeLanguage.getSignatureHelp({ path: "src/main.nife", text: unqualifiedText, offset: unqualifiedText.length }, index);
  assert.equal(unqualifiedSig.length, 1);
  assert.match(unqualifiedSig[0].label, /Encode/);

  const nestedText = "using std;\nusing Base64;\nOuter(Base64.Encode(Buffer.New(";
  const nestedSig = NifeLanguage.getSignatureHelp({ path: "src/main.nife", text: nestedText, offset: nestedText.length }, index);
  assert.equal(nestedSig.length, 1);
  assert.equal(nestedSig[0].label, NifeDocs.formatBuiltinSignature("Buffer.New"));

  const closedText = "using std;\nBuffer.New(1)";
  assert.deepEqual(NifeLanguage.getSignatureHelp({ path: "src/main.nife", text: closedText, offset: closedText.length + 1 }, index), []);
  const closedAtText = "using std;\nBuffer.New(1);";
  assert.deepEqual(NifeLanguage.getSignatureHelp({ path: "src/main.nife", text: closedAtText, offset: closedAtText.length }, index), []);
  const unknownText = "using std;\nNope(";
  assert.deepEqual(NifeLanguage.getSignatureHelp({ path: "src/main.nife", text: unknownText, offset: unknownText.length }, index), []);
  const keywordText = "using std;\nif (";
  assert.deepEqual(NifeLanguage.getSignatureHelp({ path: "src/main.nife", text: keywordText, offset: keywordText.length }, index), []);
  assert.deepEqual(NifeLanguage.getSignatureHelp({ path: "src/main.nife", text: "i32 x = 1;", offset: 6 }, index), []);
});

test("document symbols return namespace with function children, or functions when no namespace", () => {
  const symbols = NifeLanguage.getDocumentSymbols(MAIN_SOURCE, "src/main.nife");
  assert.equal(symbols.length, 1);
  const namespaceSymbol = symbols[0];
  assert.equal(namespaceSymbol.name, "App");
  assert.equal(namespaceSymbol.kind, "namespace");
  assert.equal(namespaceSymbol.range.from, MAIN_SOURCE.indexOf("namespace"));
  assert.equal(namespaceSymbol.range.to, MAIN_SOURCE.length);
  assert.equal(MAIN_SOURCE.slice(namespaceSymbol.selectionRange.from, namespaceSymbol.selectionRange.to), "App");
  assert.equal(namespaceSymbol.children.length, 2);

  const [helperSymbol, mainSymbol] = namespaceSymbol.children;
  assert.equal(helperSymbol.name, "Helper");
  assert.equal(helperSymbol.kind, "function");
  assert.equal(helperSymbol.detail, "i32 Helper()");
  assert.equal(MAIN_SOURCE.slice(helperSymbol.selectionRange.from, helperSymbol.selectionRange.to), "Helper");
  assert.ok(MAIN_SOURCE.slice(helperSymbol.range.from, helperSymbol.range.to).startsWith("private"));
  assert.equal(mainSymbol.name, "Main");
  assert.equal(mainSymbol.kind, "function");
  assert.match(mainSymbol.detail, /i32 Main\(in buffer data, ref i32 out\)/);
  assert.equal(MAIN_SOURCE.slice(mainSymbol.selectionRange.from, mainSymbol.selectionRange.to), "Main");

  const noNamespace = `public i32 Main() => 0;\nprivate void Ping() {\n}`;
  const flat = NifeLanguage.getDocumentSymbols(noNamespace, "src/flat.nife");
  assert.equal(flat.length, 2);
  assert.equal(flat[0].name, "Main");
  assert.equal(flat[0].kind, "function");
  assert.equal(flat[0].detail, "i32 Main()");
  assert.ok(flat[0].range.to > flat[0].range.from);
  assert.equal(flat[1].name, "Ping");
  assert.deepEqual(NifeLanguage.getDocumentSymbols("", "src/empty.nife"), []);
});

test("workspace symbols include indexed functions and filter by query", () => {
  const index = mainIndex();
  const all = NifeLanguage.buildWorkspaceSymbols(index, "");
  assert.ok(all.length >= 5);
  for (const symbol of all) {
    assert.deepEqual(Object.keys(symbol).sort(), ["from", "kind", "name", "path", "to"]);
    assert.equal(symbol.kind, "function");
    assert.ok(symbol.path);
    assert.ok(symbol.from >= 0 && symbol.to > symbol.from);
  }
  const encodeSymbol = all.find((symbol) => symbol.name === "Base64.Encode");
  assert.ok(encodeSymbol);
  assert.equal(encodeSymbol.path, "lib/Base64.nife");
  assert.equal(BASE64_SOURCE.slice(encodeSymbol.from, encodeSymbol.to), "Encode");
  const mainSymbol = all.find((symbol) => symbol.name === "App.Main");
  assert.ok(mainSymbol);
  assert.equal(mainSymbol.path, "src/main.nife");
  assert.equal(MAIN_SOURCE.slice(mainSymbol.from, mainSymbol.to), "Main");

  const filtered = NifeLanguage.buildWorkspaceSymbols(index, "trydecode");
  assert.equal(filtered.length, 1);
  assert.equal(filtered[0].name, "Base64.TryDecode");
  const namespaceFiltered = NifeLanguage.buildWorkspaceSymbols(index, "app.helper");
  assert.equal(namespaceFiltered.length, 1);
  assert.equal(namespaceFiltered[0].name, "App.Helper");
  assert.deepEqual(NifeLanguage.buildWorkspaceSymbols(index, "no-such-symbol"), []);
  assert.deepEqual(NifeLanguage.buildWorkspaceSymbols(null, "Main"), []);
});

test("folding ranges cover multiline brace blocks and block comments only", () => {
  const text = `/* header
   comment */
public void Main() {
    if (true) {
        Console.WriteLine("{ not a block }");
    }
}
public void OneLine() {}
/* single line */
`;
  const ranges = NifeLanguage.getFoldingRanges(text);
  const comments = ranges.filter((range) => range.kind === "comment");
  const regions = ranges.filter((range) => range.kind === "region");
  assert.equal(comments.length, 1, "only the multiline block comment folds");
  assert.equal(text.slice(comments[0].from, comments[0].to), "/* header\n   comment */");
  assert.equal(regions.length, 2, "outer function body and nested if block fold");
  for (const region of regions) {
    const span = lineSpan(text, region);
    assert.ok(span.endLine > span.startLine, "folded regions must span at least two lines");
    assert.ok(region.from >= 0 && region.to > region.from);
  }
  const outer = regions.find((range) => text.slice(range.from, range.to).startsWith("{"));
  assert.ok(outer);
  assert.ok(text.slice(outer.from, outer.to).endsWith("}"));
  assert.deepEqual(NifeLanguage.getFoldingRanges(""), []);
  assert.deepEqual(NifeLanguage.getFoldingRanges("public void A() {}"), []);
});

test("findTokenAt and resolveCallable expose token and callable resolution for helpers", () => {
  const text = "using std;\nBuffer.New(10); // buffer";
  const token = NifeLanguage.findTokenAt(text, text.indexOf("New") + 1);
  assert.equal(token.text, "New");
  assert.equal(token.word, "New");
  assert.equal(token.kind, "identifier");
  assert.equal(token.start, text.indexOf("New"));
  assert.equal(token.end, text.indexOf("New") + 3);
  assert.equal(text.slice(token.from, token.to), "New");
  const keyword = NifeLanguage.findTokenAt(text, text.indexOf("std") + 1);
  assert.equal(keyword.kind, "identifier");
  assert.equal(NifeLanguage.findTokenAt("return 0;", 2).kind, "keyword");
  assert.equal(NifeLanguage.findTokenAt(text, 0).text, "using");
  assert.equal(NifeLanguage.findTokenAt("Buffer", "Buffer".length).text, "Buffer");
  assert.equal(NifeLanguage.findTokenAt("  \n", 1), null);
  assert.equal(NifeLanguage.findTokenAt('"buffer"', 2), null);
  assert.equal(NifeLanguage.findTokenAt("12345", 2), null);

  const index = mainIndex();
  const builtin = NifeLanguage.resolveCallable("Buffer.New", "", index);
  assert.equal(builtin.kind, "builtin");
  assert.equal(builtin.name, "Buffer.New");
  assert.equal(builtin.signature, NifeDocs.formatBuiltinSignature("Buffer.New"));
  const stdBuiltin = NifeLanguage.resolveCallable("std.Buffer.New", "", index);
  assert.equal(stdBuiltin.kind, "builtin");
  assert.equal(stdBuiltin.name, "Buffer.New");

  const current = NifeLanguage.resolveCallable("Helper", MAIN_SOURCE, index);
  assert.equal(current.kind, "workspace");
  assert.equal(current.fn.name, "Helper");
  assert.equal(current.fromCurrentFile, true);

  const qualifiedCurrent = NifeLanguage.resolveCallable("App.Main", MAIN_SOURCE, index);
  assert.equal(qualifiedCurrent.kind, "workspace");
  assert.equal(qualifiedCurrent.fn.name, "Main");
  assert.equal(qualifiedCurrent.fromCurrentFile, true);

  const imported = NifeLanguage.resolveCallable("Encode", MAIN_SOURCE, index);
  assert.equal(imported.kind, "workspace");
  assert.equal(imported.fn.name, "Encode");
  assert.equal(imported.entry.path, "lib/Base64.nife");
  assert.equal(imported.visibility, "public");

  const qualifiedImported = NifeLanguage.resolveCallable("Base64.TryDecode", MAIN_SOURCE, index);
  assert.equal(qualifiedImported.kind, "workspace");
  assert.equal(qualifiedImported.fullName, "Base64.TryDecode");

  assert.equal(NifeLanguage.resolveCallable("Missing", MAIN_SOURCE, index), null);
  assert.equal(NifeLanguage.resolveCallable("", MAIN_SOURCE, index), null);
});

test("helpers stay resilient with empty or missing index and malformed context", () => {
  const emptyIndex = makeIndex({});
  const malformed = { path: "src/broken.nife", text: "namespace ; using ; public void ( { /* unterminated", offset: 9999 };
  assert.doesNotThrow(() => NifeLanguage.getCompletions(malformed, emptyIndex));
  assert.doesNotThrow(() => NifeLanguage.getHover(malformed, null));
  assert.doesNotThrow(() => NifeLanguage.getDefinition(malformed, null));
  assert.doesNotThrow(() => NifeLanguage.getSignatureHelp(malformed, null));
  assert.doesNotThrow(() => NifeLanguage.getDocumentSymbols(malformed.text, malformed.path));
  assert.doesNotThrow(() => NifeLanguage.getFoldingRanges(malformed.text));
  assert.doesNotThrow(() => NifeLanguage.buildWorkspaceSymbols(null, "x"));
  assert.deepEqual(NifeLanguage.getDefinition({ path: "x.nife", text: "", offset: 0 }, null), []);
  assert.deepEqual(NifeLanguage.getSignatureHelp({ path: "x.nife", text: "", offset: 0 }, null), []);
  assert.equal(NifeLanguage.getHover({ path: "x.nife", text: "", offset: 0 }, null), null);
  const completions = NifeLanguage.getCompletions({ path: "x.nife", text: "", offset: 0 }, null);
  assert.ok(completions.length > 0);
  assert.ok(completions.every((item) => typeof item.label === "string" && typeof item.kind === "string"));
});

test("compiler builtins Csv and reverse-scan APIs appear in completions and hover", () => {
  const index = mainIndex();
  const bufferText = "using std;\npublic void Main() {\n    Buffer.\n}\n";
  const bufferOffset = bufferText.indexOf("Buffer.") + "Buffer.".length;
  const bufferItems = NifeLanguage.getCompletions({ path: "x.nife", text: bufferText, offset: bufferOffset }, index);
  assert.ok(bufferItems.some((item) => item.label === "CsvCount" && item.kind === "function"));
  assert.ok(bufferItems.some((item) => item.label === "CsvField" && item.kind === "function"));

  const strText = "using std;\npublic void Main() {\n    Str.\n}\n";
  const strOffset = strText.indexOf("Str.") + "Str.".length;
  const strItems = NifeLanguage.getCompletions({ path: "x.nife", text: strText, offset: strOffset }, index);
  assert.ok(strItems.some((item) => item.label === "LastByte"));
  assert.ok(strItems.some((item) => item.label === "LastNotByte"));

  const hoverText = "using std;\npublic void Main() {\n    i32 n = Str.LastByte(a, 0, 3, 1, 2);\n}\n";
  const hoverOffset = hoverText.indexOf("LastByte") + 2;
  const hover = NifeLanguage.getHover({ path: "x.nife", text: hoverText, offset: hoverOffset }, index);
  assert.ok(hover && /Str\.LastByte/.test(hover.text));
});
