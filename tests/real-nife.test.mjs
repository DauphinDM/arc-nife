import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { __internals } from "../plugin/main.js";

const { NifeWorkspace, NifeRuntime } = __internals;
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const NIFE_REPO = process.env.NIFE_REPO || path.resolve(ROOT, "..", "nife");
const NIFEC = path.join(NIFE_REPO, "build", "nifec");

function runFile(file, args, options = {}) {
  return new Promise((resolve) => {
    execFile(file, args, { encoding: "utf8", timeout: 60000, ...options }, (error, stdout, stderr) => {
      resolve({ code: error ? (typeof error.code === "number" ? error.code : 1) : 0, stdout, stderr });
    });
  });
}

async function walkNife(root, relative = "") {
  const dir = path.join(root, relative);
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const result = [];
  for (const entry of entries) {
    const rel = relative ? `${relative}/${entry.name}` : entry.name;
    if ([".git", "build", "dist", ".arc-nife", "node_modules", "target"].includes(entry.name)) continue;
    if (entry.isDirectory()) result.push(...await walkNife(root, rel));
    else if (entry.isFile() && entry.name.endsWith(".nife")) result.push(rel);
  }
  return result;
}

function createFsApi(workspace) {
  const resolve = (rel) => path.join(workspace, rel);
  const collection = { markers: new Map(), set(p, items) { this.markers.set(p, items); }, delete(p) { this.markers.delete(p); }, clear() { this.markers.clear(); }, dispose() {} };
  const output = { lines: [], append(t) { this.lines.push(t); }, appendLine(t) { this.lines.push(`${t}\n`); }, show() {}, clear() { this.lines.length = 0; }, dispose() {} };
  const api = {
    workspace,
    platform: "linux",
    configuration: { get: (_key, fallback) => fallback },
    editor: { getText: () => null },
    files: {
      async find() {
        return walkNife(workspace);
      },
      async stat(rel) {
        const info = await fs.stat(resolve(rel));
        return { isFile: info.isFile(), isDirectory: info.isDirectory(), isSymlink: info.isSymbolicLink(), size: info.size, mtime: info.mtimeMs, atime: info.atimeMs, birthtime: info.birthtimeMs };
      },
      async read(rel) {
        return fs.readFile(resolve(rel), "utf8");
      },
      async readBytes(rel) {
        return new Uint8Array(await fs.readFile(resolve(rel)));
      },
      async writeBytes(rel, bytes) {
        await fs.mkdir(path.dirname(resolve(rel)), { recursive: true });
        await fs.writeFile(resolve(rel), bytes);
      },
      async exists(rel) {
        try {
          await fs.access(resolve(rel));
          return true;
        } catch {
          return false;
        }
      },
      async createDirectory(rel) {
        await fs.mkdir(resolve(rel), { recursive: true });
      },
    },
    process: {
      async exec(file, args, opts = {}) {
        const result = await runFile(file, args, { cwd: opts.cwd, env: opts.env ? { ...process.env, ...opts.env } : process.env });
        return result;
      },
      async which() {
        return null;
      },
    },
  };
  return { api, collection, output };
}

let available = true;
try {
  await fs.access(NIFEC);
} catch {
  available = false;
}

test("real nifec build, native run, and debugger parity on the Nife codec example", { skip: !available ? "nifec not built" : false }, async (t) => {
  const workspace = await fs.mkdtemp(path.join(os.tmpdir(), "arc-nife-real-"));
  t.after(() => fs.rm(workspace, { recursive: true, force: true }));
  await fs.cp(path.join(NIFE_REPO, "lib"), path.join(workspace, "lib"), { recursive: true });
  await fs.mkdir(path.join(workspace, "examples"), { recursive: true });
  await fs.copyFile(path.join(NIFE_REPO, "examples", "codec.nife"), path.join(workspace, "examples", "codec.nife"));
  await fs.mkdir(path.join(workspace, "src"), { recursive: true });
  await fs.writeFile(path.join(workspace, "src", "helper.nife"), "namespace Helper;\nusing std;\npublic i32 Double(i32 n) => n * 2;\n");
  await fs.writeFile(
    path.join(workspace, "src", "app.nife"),
    "using std;\nusing Helper;\n\npublic i32 Main() {\n    Console.WriteLine(Double(21));\n    return 0;\n}\n",
  );

  const { api, collection, output } = createFsApi(workspace);
  const index = new NifeWorkspace.WorkspaceIndex(api);
  await index.refresh();
  assert.ok(index.getNamespace("Base64"), "workspace lib indexed");
  assert.ok(index.getNamespace("Helper"), "workspace module indexed");
  assert.ok(index.getFile("examples/codec.nife").functions.length >= 2);

  const built = await NifeWorkspace.compileNife(api, {
    activePath: "examples/codec.nife",
    index,
    collection,
    output,
    compilerPath: NIFEC,
  });
  assert.equal(built.ok, true, built.stderr);
  assert.equal(built.outputRel, "build/nife/codec");
  await fs.access(built.outputPath);
  assert.equal(collection.markers.size, 0);

  const native = await runFile(built.outputPath, ["base64", "hello"]);
  assert.equal(native.code, 0);
  assert.equal(native.stdout, "aGVsbG8=\n");

  const loaded = await NifeWorkspace.loadDebugProgram(api, {
    activePath: "examples/codec.nife",
    index,
    compilerPath: NIFEC,
    libraryDirs: [path.join(workspace, "lib")],
  });
  const interpreter = new NifeRuntime.Interpreter(loaded.program, { args: ["base64", "hello"], host: {} });
  const exitCode = await interpreter.run();
  assert.equal(exitCode, 0);
  assert.equal(interpreter.output, native.stdout);

  const nativeCrc = await runFile(built.outputPath, ["crc32", "hello"]);
  const crcInterp = new NifeRuntime.Interpreter(loaded.program, { args: ["crc32", "hello"], host: {} });
  assert.equal(await crcInterp.run(), nativeCrc.code);
  assert.equal(crcInterp.output, nativeCrc.stdout);

  const appBuilt = await NifeWorkspace.compileNife(api, {
    activePath: "src/app.nife",
    index,
    output,
    compilerPath: NIFEC,
  });
  assert.equal(appBuilt.ok, true, appBuilt.stderr);
  assert.ok(appBuilt.extraSources.includes("src/helper.nife"), "multi-file workspace module passed to nifec");
  const appRun = await runFile(appBuilt.outputPath, []);
  assert.equal(appRun.code, 0);
  assert.equal(appRun.stdout, "42\n");

  const appDebug = await NifeWorkspace.loadDebugProgram(api, {
    activePath: "src/app.nife",
    index,
    compilerPath: NIFEC,
    libraryDirs: [path.join(workspace, "lib")],
  });
  const appInterp = new NifeRuntime.Interpreter(appDebug.program, { host: {} });
  assert.equal(await appInterp.run(), 0);
  assert.equal(appInterp.output, appRun.stdout);

  for (const fixture of ["csv_oracle.nife", "bitcast.nife", "reverse_scan.nife"]) {
    const sourcePath = path.join(NIFE_REPO, "tests", "cases", fixture);
    if (!(await fs.access(sourcePath).then(() => true, () => false))) continue;
    const relative = `tests/cases/${fixture}`;
    await fs.mkdir(path.join(workspace, "tests", "cases"), { recursive: true });
    await fs.copyFile(sourcePath, path.join(workspace, relative));
    const builtFixture = await NifeWorkspace.compileNife(api, {
      activePath: relative,
      index,
      compilerPath: NIFEC,
    });
    assert.equal(builtFixture.ok, true, `${fixture}: ${builtFixture.stderr}`);
    const nativeFixture = await runFile(builtFixture.outputPath, []);
    const loadedFixture = await NifeWorkspace.loadDebugProgram(api, {
      activePath: relative,
      index,
      compilerPath: NIFEC,
      libraryDirs: [path.join(workspace, "lib")],
    });
    const interpFixture = new NifeRuntime.Interpreter(loadedFixture.program, { host: {} });
    const interpCode = await interpFixture.run();
    assert.equal(interpCode, nativeFixture.code, `${fixture}: exit code parity`);
    assert.equal(interpFixture.output, nativeFixture.stdout, `${fixture}: stdout parity`);
    assert.equal(interpFixture.errorOutput, nativeFixture.stderr, `${fixture}: stderr parity`);
  }
});
