import test from "node:test";
import assert from "node:assert/strict";
import { __internals } from "../plugin/main.js";

const { NifeWorkspace, NifeCore, NifeRuntime } = __internals;

function createMockApi(options = {}) {
  const workspace = options.workspace ?? "/workspace";
  const platform = options.platform ?? "linux";
  const files = new Map();
  for (const [path, value] of Object.entries(options.files ?? {})) {
    const text = typeof value === "string" ? value : value.text;
    const mtime = typeof value === "string" ? 1 : value.mtime ?? 1;
    files.set(path, { text, mtime, bytes: new TextEncoder().encode(text) });
  }
  const config = { ...(options.config ?? {}) };
  const execCalls = [];
  const createdDirs = [];
  const collectionCalls = [];
  const api = {
    workspace,
    platform,
    configuration: {
      get(key, fallback) {
        return key in config ? config[key] : fallback;
      },
    },
    editor: {
      getText(path) {
        if (options.editorTexts && path in options.editorTexts) return options.editorTexts[path];
        return files.get(path)?.text ?? null;
      },
    },
    files: {
      async find() {
        return [...files.keys()].filter((path) => path.endsWith(".nife"));
      },
      async stat(path) {
        const value = files.get(path);
        if (!value) {
          const prefix = path.replace(/\/+$/, "") + "/";
          if ([...files.keys()].some((file) => file.startsWith(prefix))) {
            return { isFile: false, isDirectory: true, isSymlink: false, size: 0, mtime: 1, atime: 1, birthtime: 1 };
          }
          throw new Error(`missing ${path}`);
        }
        return { isFile: true, isDirectory: false, isSymlink: false, size: value.bytes.length, mtime: value.mtime, atime: value.mtime, birthtime: value.mtime };
      },
      async read(path) {
        const value = files.get(path);
        if (!value) throw new Error(`missing ${path}`);
        return value.text;
      },
      async readBytes(path) {
        const value = files.get(path);
        if (!value) throw new Error(`missing ${path}`);
        return value.bytes;
      },
      async exists(path) {
        return files.has(path);
      },
      async createDirectory(path) {
        createdDirs.push(path);
      },
    },
    process: {
      async which(name) {
        return options.which?.[name] ?? null;
      },
      async exec(executable, args, opts) {
        execCalls.push({ executable, args, opts });
        if (options.exec) return options.exec(executable, args, opts);
        return { stdout: "", stderr: "", code: 0 };
      },
    },
  };
  return { api, files, config, execCalls, createdDirs, collectionCalls };
}

function createCollection() {
  const markers = new Map();
  return {
    markers,
    clear() {
      markers.clear();
    },
    set(uri, items) {
      markers.set(uri, items);
    },
    delete(uri) {
      markers.delete(uri);
    },
    dispose() {},
  };
}

test("path and offset helpers", () => {
  const text = "abc\ndef\n";
  assert.equal(NifeWorkspace.lineColToOffset(text, 1, 1), 0);
  assert.equal(NifeWorkspace.lineColToOffset(text, 2, 2), 5);
  assert.deepEqual(NifeWorkspace.offsetToLineCol(text, 5), { line: 2, col: 2 });
  assert.equal(NifeWorkspace.workspaceRelative("/ws", "/ws/src/a.nife"), "src/a.nife");
  assert.equal(NifeWorkspace.workspaceRelative("/ws", "/other/a.nife"), null);
  assert.equal(NifeWorkspace.normalizeRelative("./src//a.nife"), "src/a.nife");
  assert.throws(() => NifeWorkspace.normalizeRelative("../outside.nife"), /inside the workspace/);
  assert.equal(NifeWorkspace.isExcludedPath("build/share/nife/lib/Base64.nife"), true);
  assert.equal(NifeWorkspace.isExcludedPath("src/main.nife"), false);
});

test("parseCompilerDiagnostics handles plain, relative, and Windows drive paths", () => {
  const stderr = [
    "C:\\work\\nife\\src\\main.nife:12:5: error[E0310]: type mismatch",
    "/workspace/lib/Base64.nife:4:2: error[E0321]: use of undeclared identifier 'x'",
    "examples/codec.nife:9:7: warning[W0001]: example warning",
    "nifec: library 'Foo' not found",
  ].join("\n");
  const parsed = NifeWorkspace.parseCompilerDiagnostics(stderr, "/workspace", "/workspace");
  assert.equal(parsed.length, 3);
  assert.equal(parsed[0].rawPath, "C:/work/nife/src/main.nife");
  assert.equal(parsed[0].path, null);
  assert.equal(parsed[0].line, 12);
  assert.equal(parsed[0].col, 5);
  assert.equal(parsed[0].code, "E0310");
  assert.equal(parsed[1].path, "lib/Base64.nife");
  assert.equal(parsed[2].path, "examples/codec.nife");
  assert.equal(parsed[2].severity, "warning");
});

test("WorkspaceIndex indexes namespaces and skips excluded paths", async () => {
  const { api } = createMockApi({
    files: {
      "src/main.nife": "using std;\nusing Helper;\nnamespace App;\npublic void Main() {}\n",
      "src/Helper.nife": "namespace Helper;\nusing std;\npublic i32 Twice(i32 n) => n * 2;\n",
      "lib/Base64.nife": "namespace Base64;\nusing std;\npublic i32 Noop() => 0;\n",
      "build/share/nife/lib/Base64.nife": "namespace Base64;\nusing std;\npublic i32 Old() => 0;\n",
    },
  });
  api.files.find = async () => [
    "src/main.nife",
    "src/Helper.nife",
    "lib/Base64.nife",
    "build/share/nife/lib/Base64.nife",
  ];
  const index = new NifeWorkspace.WorkspaceIndex(api);
  await index.refresh();
  assert.equal(index.files.size, 3);
  assert.equal(index.getNamespace("Helper").path, "src/Helper.nife");
  assert.equal(index.getNamespace("Base64").path, "lib/Base64.nife");
  assert.equal(index.getFile("src/main.nife").functions[0].name, "Main");
  assert.equal(index.findFunctions("Twice").length, 1);
  assert.equal(index.getFile("build/share/nife/lib/Base64.nife"), null);
});

test("extraWorkspaceSources follows workspace modules but skips library directory", async () => {
  const { api } = createMockApi({
    files: {
      "src/main.nife": "using std;\nusing Helper;\nusing Base64;\nnamespace App;\npublic void Main() {}\n",
      "src/Helper.nife": "namespace Helper;\nusing Leaf;\npublic i32 Twice(i32 n) => n * 2;\n",
      "src/Leaf.nife": "namespace Leaf;\npublic i32 One() => 1;\n",
      "lib/Base64.nife": "namespace Base64;\nusing std;\npublic i32 Noop() => 0;\n",
    },
  });
  const index = new NifeWorkspace.WorkspaceIndex(api);
  await index.refresh();
  const activeProgram = NifeCore.parse(await api.files.read("src/main.nife"), "src/main.nife");
  const extra = await NifeWorkspace.extraWorkspaceSources(api, "src/main.nife", activeProgram, index, "/workspace/lib");
  assert.deepEqual(extra.sort(), ["src/Helper.nife", "src/Leaf.nife"]);
});

test("compileNife builds command, creates output dir, and maps diagnostics", async () => {
  const { api, execCalls, createdDirs } = createMockApi({
    files: {
      "src/main.nife": "using std;\npublic void Main() {\n    i32 x = \"bad\";\n}\n",
      "lib/Base64.nife": "namespace Base64;\nusing std;\npublic i32 Noop() => 0;\n",
    },
    config: { target: "linux-x64" },
    exec: () => ({
      code: 1,
      stdout: "",
      stderr: "/workspace/src/main.nife:3:13: error[E0310]: type mismatch: expected 'i32', found 'str'\n",
    }),
  });
  const index = new NifeWorkspace.WorkspaceIndex(api);
  await index.refresh();
  const collection = createCollection();
  const result = await NifeWorkspace.compileNife(api, {
    activePath: "src/main.nife",
    index,
    collection,
    compilerPath: "/workspace/build/nifec",
  });
  assert.equal(result.ok, false);
  assert.equal(result.outputRel, "build/nife/main");
  assert.deepEqual(createdDirs, ["build/nife"]);
  assert.equal(execCalls.length, 1);
  assert.equal(execCalls[0].executable, "/workspace/build/nifec");
  assert.deepEqual(execCalls[0].args, ["--target", "linux-x64", "-o", "build/nife/main", "--lib-dir", "/workspace/lib", "src/main.nife"]);
  assert.equal(execCalls[0].opts.cwd, "/workspace");
  const marker = collection.markers.get("src/main.nife")[0];
  assert.equal(marker.code, "E0310");
  assert.equal(marker.from, NifeWorkspace.lineColToOffset(await api.files.read("src/main.nife"), 3, 13));
  assert.equal(marker.source, "nifec");
});

test("resolveCompiler prefers workspace build/nifec then PATH", async () => {
  const { api } = createMockApi({ files: { "build/nifec": "bin" } });
  assert.equal(await NifeWorkspace.resolveCompiler(api), "/workspace/build/nifec");
  const second = createMockApi({ files: {}, which: { nifec: "/usr/local/bin/nifec" } });
  assert.equal(await NifeWorkspace.resolveCompiler(second.api), "/usr/local/bin/nifec");
});

test("loadDebugProgram merges active source, workspace modules, and libraries", async () => {
  const files = {
    "src/main.nife": "using std;\nusing Helper;\nnamespace App;\npublic i32 Main() { return Helper.Twice(21); }\n",
    "src/Helper.nife": "namespace Helper;\nusing std;\nusing Math;\npublic i32 Twice(i32 n) { return n * 2 + Math.Abs(-1 as f64) as i32; }\n",
    "lib/Math.nife": "namespace Math;\nusing std;\npublic f64 Abs(f64 x) => x < 0.0 ? -x : x;\n",
  };
  const { api } = createMockApi({ files, exec: (exe, args) => ({ code: 0, stdout: "", stderr: "" }) });
  const index = new NifeWorkspace.WorkspaceIndex(api);
  await index.refresh();
  const loaded = await NifeWorkspace.loadDebugProgram(api, {
    activePath: "src/main.nife",
    index,
    compilerPath: "/workspace/build/nifec",
    libraryDirs: ["/workspace/lib"],
  });
  assert.equal(loaded.program.main.name, "Main");
  for (const file of loaded.program.files) {
    assert.equal(file.sourceText, files[file.functions[0].openPath]);
  }
  assert.ok(loaded.program.functionsByKey.has("Helper.Twice"));
  assert.ok(loaded.program.functionsByKey.has("Math.Abs"));
  assert.equal(loaded.program.functionsByKey.get("Math.Abs").openPath, "lib/Math.nife");
  assert.equal(loaded.program.functionsByKey.get("Math.Abs").filePath, "lib/Math.nife");
});

test("loadDebugProgram reads an external library through host process helper", async () => {
  const { api } = createMockApi({
    files: {
      "main.nife": "using std;\nusing RemoteLib;\npublic void Main() { RemoteLib.Run(); }\n",
    },
    exec: (exe, args) => {
      if (exe === "cat" && args[0] === "/opt/nife-lib/RemoteLib.nife") {
        return { code: 0, stdout: "namespace RemoteLib;\nusing std;\npublic void Run() { Console.WriteLine(\"ok\"); }\n", stderr: "" };
      }
      return { code: 1, stdout: "", stderr: "missing" };
    },
  });
  const index = new NifeWorkspace.WorkspaceIndex(api);
  await index.refresh();
  const loaded = await NifeWorkspace.loadDebugProgram(api, {
    activePath: "main.nife",
    index,
    compilerPath: "/opt/nifec",
    libraryDirs: ["/workspace/lib", "/opt/nife-lib"],
  });
  const fn = loaded.program.functionsByKey.get("RemoteLib.Run");
  assert.ok(fn);
  assert.equal(fn.openPath, null);
  assert.equal(fn.filePath, "lib/RemoteLib.nife");
  assert.match(loaded.program.files.find((file) => file.functions.includes(fn)).sourceText, /RemoteLib;.*Console/s);
});

test("loadDebugProgram reports missing library or Main clearly", async () => {
  const { api } = createMockApi({
    files: { "main.nife": "using std;\nusing Missing;\npublic void Main() {}\n" },
    exec: () => ({ code: 1, stdout: "", stderr: "" }),
  });
  await assert.rejects(
    () => NifeWorkspace.loadDebugProgram(api, { activePath: "main.nife", index: new NifeWorkspace.WorkspaceIndex(api), compilerPath: "/opt/nifec", libraryDirs: [] }),
    /Library 'Missing' was not found/,
  );
  const second = createMockApi({ files: { "main.nife": "using std;\nprivate i32 Add(i32 a) => a;\n" } });
  await assert.rejects(
    () => NifeWorkspace.loadDebugProgram(second.api, { activePath: "main.nife", index: new NifeWorkspace.WorkspaceIndex(second.api), compilerPath: "/opt/nifec", libraryDirs: [] }),
    /No Main function found/,
  );
});

test("lineColToOffset interprets nifec columns as UTF-8 byte offsets", () => {
  const text = `using std;\npublic void Main() {\n    str s = "雪"; i32 x = "bad";\n}\n`;
  const lineText = text.split("\n")[2];
  const prefix = `    str s = "雪"; i32 x = `;
  const byteCol = new TextEncoder().encode(prefix).length + 1;
  const expected = text.indexOf(`"bad"`);
  assert.equal(NifeWorkspace.lineColToOffset(text, 3, byteCol), expected);
  assert.equal(NifeWorkspace.lineColToOffset("a雪b", 1, 5), 2);
  assert.equal(NifeWorkspace.lineColToOffset("a雪b", 1, 6), 3);
  assert.equal(NifeWorkspace.lineColToOffset("雪", 1, 1), 0);
});

test("WorkspaceIndex coalesces overlapping refreshes and discards stale workspace reads", async () => {
  const { api } = createMockApi({
    files: { "a.nife": "namespace A;\npublic i32 One() => 1;\n", "b.nife": "namespace B;\npublic i32 Two() => 2;\n" },
  });
  let releaseFirst;
  let calls = 0;
  api.files.find = async () => {
    calls += 1;
    if (calls === 1) {
      await new Promise((resolve) => {
        releaseFirst = resolve;
      });
      return ["a.nife"];
    }
    return ["b.nife"];
  };
  const index = new NifeWorkspace.WorkspaceIndex(api);
  const first = index.refresh();
  const second = index.refresh();
  releaseFirst();
  await Promise.all([first, second]);
  assert.equal(calls, 2, "a refresh requested while one is running runs again");
  assert.ok(index.getFile("b.nife"));
  assert.equal(index.getFile("a.nife"), null);

  const stale = createMockApi({ files: { "x.nife": "namespace X;\npublic i32 X() => 1;\n" } });
  let release;
  stale.api.files.find = async () => {
    await new Promise((resolve) => {
      release = resolve;
    });
    return ["x.nife"];
  };
  const staleIndex = new NifeWorkspace.WorkspaceIndex(stale.api);
  const pending = staleIndex.refresh();
  stale.api.workspace = "/other-workspace";
  await new Promise((resolve) => setTimeout(resolve, 0));
  release();
  await pending;
  assert.equal(staleIndex.files.size, 0, "stale workspace read is discarded");
});

test("multi-file namespace: build sources and debug program include sibling files", async () => {
  const { api } = createMockApi({
    files: {
      "src/app.nife": "using std;\nnamespace App;\npublic i32 Main() { return Helper(); }\n",
      "src/helper.nife": "using std;\nusing Extra;\nnamespace App;\nprivate i32 Helper() { return Extra.Value(); }\n",
      "src/extra.nife": "using std;\nnamespace Extra;\npublic i32 Value() => 42;\n",
      "lib/Math.nife": "namespace Math;\nusing std;\npublic f64 Abs(f64 x) => x < 0.0 ? -x : x;\n",
    },
  });
  const index = new NifeWorkspace.WorkspaceIndex(api);
  await index.refresh();
  const active = NifeCore.parse(await api.files.read("src/app.nife"), "src/app.nife");
  const extra = await NifeWorkspace.extraWorkspaceSources(api, "src/app.nife", active, index, "/workspace/lib");
  assert.deepEqual(extra.sort(), ["src/extra.nife", "src/helper.nife"]);
  assert.equal(index.getNamespaceFiles("App").length, 2);

  const loaded = await NifeWorkspace.loadDebugProgram(api, {
    activePath: "src/app.nife",
    index,
    compilerPath: "/workspace/build/nifec",
    libraryDirs: ["/workspace/lib"],
  });
  assert.ok(loaded.program.functionsByKey.has("App.Helper"));
  assert.ok(loaded.program.functionsByKey.has("Extra.Value"));
  const interpreter = new NifeRuntime.Interpreter(loaded.program, { host: {} });
  assert.equal(await interpreter.run(), 42);
});
