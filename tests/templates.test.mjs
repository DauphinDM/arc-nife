import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { __internals } from "../plugin/main.js";
import { createMockArc } from "./mock-arc.mjs";

const { NifeTemplates, NifeNeat } = __internals;
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const NIFE_REPO = process.env.NIFE_REPO || path.resolve(ROOT, "..", "nife");
const NIFEC = path.join(NIFE_REPO, "build", "nifec");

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
    this._innerHTML = "";
    this.value = "";
    this.disabled = false;
    this.checked = false;
    this.type = "";
    this.title = "";
    this.placeholder = "";
    this.id = "";
    this.autocomplete = "";
    this.spellcheck = true;
    const classes = new Set();
    this.classList = {
      toggle: (name, force) => {
        const next = force === undefined ? !classes.has(name) : Boolean(force);
        if (next) classes.add(name);
        else classes.delete(name);
        return next;
      },
      add: (name) => classes.add(name),
      remove: (name) => classes.delete(name),
      contains: (name) => classes.has(name),
    };
  }

  get textContent() {
    if (this.children.length) return this.children.map((child) => child.textContent).join("");
    return this._text;
  }

  set textContent(value) {
    this._text = String(value == null ? "" : value);
    this.children = [];
  }

  get innerHTML() {
    return this._innerHTML;
  }

  set innerHTML(value) {
    this._innerHTML = String(value == null ? "" : value);
  }

  appendChild(child) {
    child.parentNode = this;
    this.children.push(child);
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

  setSelectionRange(start, end, direction = "none") {
    this.selectionStart = start;
    this.selectionEnd = end;
    this.selectionDirection = direction;
  }
}

class FakeDocument {
  constructor() {
    this.activeElement = null;
  }

  createElement(tagName) {
    return new FakeNode(tagName, this);
  }
}

function findAll(root, predicate, results = []) {
  if (predicate(root)) results.push(root);
  for (const child of root.children || []) findAll(child, predicate, results);
  return results;
}

function textOf(root) {
  return root.textContent;
}

const flush = (ms = 10) => new Promise((resolve) => setTimeout(resolve, ms));

test("naming helpers and validation enforce safe project folders", () => {
  assert.equal(NifeTemplates.slugifyProjectName("My Cool App!"), "my-cool-app");
  assert.equal(NifeTemplates.slugifyProjectName("  hello_cli  "), "hello-cli");
  assert.equal(NifeTemplates.projectNamespace("My Cool App"), "MyCoolApp");
  assert.equal(NifeTemplates.projectNamespace("123 app"), "App123App");
  assert.equal(NifeTemplates.projectDisplayName("ui-dashboard"), "Ui Dashboard");

  const valid = NifeTemplates.validateProjectName("My App");
  assert.equal(valid.ok, true);
  assert.equal(valid.folder, "my-app");
  assert.equal(valid.namespace, "MyApp");
  assert.equal(valid.title, "My App");

  assert.equal(NifeTemplates.validateProjectName("").ok, false);
  assert.equal(NifeTemplates.validateProjectName("   ").ok, false);
  assert.equal(NifeTemplates.validateProjectName("../evil").ok, false);
  assert.equal(NifeTemplates.validateProjectName("a/b").ok, false);
  assert.equal(NifeTemplates.validateProjectName("!!!").ok, false);
  assert.equal(NifeTemplates.validateProjectName("x".repeat(65)).ok, false);
  for (const reserved of ["build", "dist", "target", "venv", "out", "bin", "obj"]) {
    assert.equal(NifeTemplates.validateProjectName(reserved).ok, false, `${reserved} is reserved`);
    assert.match(NifeTemplates.validateProjectName(reserved).error, /reserved/);
  }
});

test("every preset renders main and README with unique content", () => {
  assert.deepEqual(NifeTemplates.PRESETS.map((preset) => preset.id), ["neat-ui", "console", "data", "blank"]);
  for (const preset of NifeTemplates.PRESETS) {
    assert.ok(preset.name && preset.tagline && preset.description && preset.icon);
    const files = NifeTemplates.renderPresetFiles(preset.id, "My App");
    const paths = files.map((file) => file.path);
    assert.equal(paths[0], "src/main.nife");
    assert.equal(paths[1], "README.md");
    if (preset.id === "neat-ui") {
      assert.deepEqual(paths, ["src/main.nife", "README.md", "src/app.ui.xml", "src/app.ui.css"]);
      for (const file of files) {
        assert.equal(typeof file.content, "string");
        assert.ok(!(file.content instanceof Uint8Array));
      }
    } else {
      assert.deepEqual(paths, ["src/main.nife", "README.md"]);
    }
    const main = files[0].content;
    if (preset.id === "neat-ui") {
      assert.match(main, /using std;/);
      assert.match(main, /using Neat;/);
      assert.match(main, /Neat\.Run\("My App", 1120, 720, "my-app\/src\/app\.ui\.xml", "my-app\/src\/app\.ui\.css"\)/);
      assert.doesNotMatch(main, /nwap|pack|compileUi|webframe|webview/i);
      assert.doesNotMatch(main, /\/\//);
    } else if (preset.id === "console") {
      assert.match(main, /enum Command/);
      assert.match(main, /Result\.Result::<i32, str>\.Err/);
    } else if (preset.id === "data") {
      assert.match(main, /Json\.TryGet/);
      assert.match(main, /Result\.Result<Slice, str>/);
    } else {
      assert.match(main, /private const str AppName = "My App";/);
    }
    assert.ok(!main.includes("${"), `${preset.id} has unresolved template syntax`);
    assert.match(files[1].content, /# My App/);
    assert.match(files[1].content, new RegExp(preset.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    assert.match(files[1].content, /-o build\/nife\/main src\/main\.nife/);
    assert.match(files[1].content, /\.\/build\/nife\/main/);
    assert.match(files[1].content, /build\/nife\/main\.exe/);
    assert.doesNotMatch(files[1].content, /-o build\/my-app\b/);
  }
  const neatPreset = NifeTemplates.getPreset("neat-ui");
  assert.equal(neatPreset.debuggable, false);
  assert.equal(NifeTemplates.getPreset("webframe"), null);
  assert.equal(NifeTemplates.getPreset("console").debuggable, undefined);
  assert.match(neatPreset.tagline, /native/i);
  assert.match(neatPreset.description, /GTK3/);
  assert.match(neatPreset.description, /Win32/);
  assert.match(neatPreset.description, /native/i);
  assert.match(neatPreset.requires, /GTK3/);
  assert.match(neatPreset.requires, /Win32/);
  assert.match(neatPreset.requires, /<webview>/);
  assert.match(neatPreset.requires, /WebKitGTK/);
  assert.match(neatPreset.requires, /WebView2/);
  assert.match(neatPreset.highlights.join(" "), /Native/);
  assert.doesNotMatch(JSON.stringify(neatPreset), /webframe|nwpk|nwap|pack/i);
  const neatFiles = NifeTemplates.renderPresetFiles("neat-ui", "My App");
  const [, neatReadme, neatXml, neatCss] = neatFiles.map((file) => file.content);
  assert.match(neatXml, /<ui title="My App" name="My App" width="1120" height="720" theme="auto">/);
  assert.match(neatXml, /<row class="shell">/);
  assert.match(neatXml, /<panel class="sidebar">/);
  assert.match(neatXml, /<heading[^>]*>My App<\/heading>/);
  assert.match(neatXml, /<text[^>]*muted="true"/);
  assert.match(neatXml, /<button[^>]*id="primary"[^>]*action="primary"[^>]*kind="primary"/);
  assert.match(neatXml, /<button[^>]*action="close"[^>]*kind="ghost"/);
  assert.match(neatXml, /<input[^>]*name="projectName"/);
  assert.match(neatXml, /<select[^>]*name="template">/);
  assert.match(neatXml, /<option[^>]*value="dashboard"[^>]*selected="true"/);
  assert.match(neatXml, /<checkbox[^>]*name="notifications"[^>]*checked="true"/);
  assert.match(neatXml, /<slider[^>]*name="progress"[^>]*min="0"[^>]*max="100"/);
  assert.match(neatXml, /<progress[^>]*value="60"[^>]*max="100"/);
  assert.match(neatXml, /<grid[^>]*class="cards"[^>]*cols="3">/);
  assert.equal((neatXml.match(/<card\b/g) || []).length, 3);
  assert.match(neatXml, /<card class="card">/);
  assert.match(neatXml, /<panel class="controls">/);
  assert.doesNotMatch(neatXml, /<webframe\b|<webview\b/i);
  assert.doesNotMatch(neatXml, /nwap|pack/i);
  const neatRoot = NifeNeat.parseXml(neatXml);
  assert.equal(NifeNeat.serializeXml(neatRoot) + "\n", neatXml);
  const neatBuilt = NifeNeat.compileUi(neatRoot, neatCss);
  assert.match(neatBuilt.html, /neat-button-primary/);
  assert.match(neatBuilt.html, /neat-input/);
  assert.match(neatBuilt.html, /neat-select/);
  assert.match(neatBuilt.html, /neat-check/);
  assert.match(neatBuilt.html, /neat-range/);
  assert.match(neatBuilt.html, /<progress/);
  assert.match(neatBuilt.html, /data-cols="3"/);
  assert.match(neatBuilt.html, /class="[^"]*neat-card card/);
  assert.doesNotMatch(neatBuilt.html, /iframe|webview/i);
  assert.match(neatBuilt.css, /\.cards \{ margin-top: 4px; \}/);
  assert.match(neatCss, /\.shell \{ flex: 1; min-height: 0; \}/);
  assert.match(neatCss, /\.sidebar \{ flex: 0 0 280px; \}/);
  assert.match(neatCss, /\.content \{ flex: 1; min-height: 0; \}/);
  assert.match(neatCss, /\.card \{ gap: 8px; \}/);
  assert.match(neatCss, /\.controls \{ gap: 10px; \}/);
  assert.match(neatReadme, /GTK3/);
  assert.match(neatReadme, /Win32/);
  assert.match(neatReadme, /WebKitGTK/);
  assert.match(neatReadme, /WebView2/);
  assert.match(neatReadme, /<webview>/);
  assert.match(neatReadme, /renders the interface natively/);
  assert.match(neatReadme, /src\/app\.ui\.xml/);
  assert.match(neatReadme, /src\/app\.ui\.css/);
  assert.match(neatReadme, /Open UI Editor/);
  assert.match(neatReadme, /intermediate interface folder/);
  assert.match(neatReadme, /generated bundle/);
  assert.doesNotMatch(neatReadme, /\.nwap/);
  assert.doesNotMatch(neatReadme, /NWPK/i);
  assert.doesNotMatch(neatReadme, /ui\//);
  assert.doesNotMatch(neatReadme, /WebFrame App/i);
  assert.doesNotMatch(neatReadme, /webframe/i);
  assert.doesNotMatch(neatReadme, /pack/i);
  assert.doesNotMatch(neatReadme, /\*\*Debug\*\* \(`F5`\)/);
  assert.match(NifeTemplates.renderPresetFiles("console", "My App")[1].content, /\*\*Debug\*\* \(`F5`\)/);
  assert.match(NifeTemplates.renderPresetFiles("data", "My App")[0].content, /Json\.TryGet/);
  assert.throws(() => NifeTemplates.renderPresetFiles("unknown", "My App"), /Unknown Nife preset/);
  assert.throws(() => NifeTemplates.renderPresetFiles("blank", "../bad"), /not allowed/);
});

test("createProject writes files once, opens main, and refuses existing folders", async () => {
  const mock = createMockArc({ files: {} });
  const api = mock.api;
  const result = await NifeTemplates.createProject(api, { presetId: "console", projectName: "Hello CLI" });
  assert.equal(result.ok, true);
  assert.equal(result.folder, "hello-cli");
  assert.equal(result.mainPath, "hello-cli/src/main.nife");
  assert.deepEqual(result.files.sort(), [
    "hello-cli/README.md",
    "hello-cli/src/main.nife",
  ]);
  assert.ok(mock.state.files.has("hello-cli/src/main.nife"));
  assert.ok(mock.state.files.has("hello-cli/README.md"));
  assert.equal(mock.state.activeEditorPath, "hello-cli/src/main.nife");
  assert.ok(mock.state.refreshCount >= 1);
  const before = mock.state.files.get("hello-cli/src/main.nife").text;

  const duplicate = await NifeTemplates.createProject(api, { presetId: "blank", projectName: "hello-cli" });
  assert.equal(duplicate.ok, false);
  assert.match(duplicate.error, /already exists/);
  assert.equal(mock.state.files.get("hello-cli/src/main.nife").text, before, "existing project is not overwritten");

  const noWorkspace = createMockArc({ files: {} });
  noWorkspace.api.workspace = "";
  const denied = await NifeTemplates.createProject(noWorkspace.api, { presetId: "blank", projectName: "test" });
  assert.equal(denied.ok, false);
  assert.match(denied.error, /Open a workspace folder/);
});

test("Neat UI preset writes native UI files and offers Open UI Editor callbacks", async () => {
  const mock = createMockArc({ files: {} });
  const created = await NifeTemplates.createProject(mock.api, { presetId: "neat-ui", projectName: "Neat Demo" });
  assert.equal(created.ok, true);
  assert.equal(created.folder, "neat-demo");
  assert.deepEqual(created.files, [
    "neat-demo/src/main.nife",
    "neat-demo/README.md",
    "neat-demo/src/app.ui.xml",
    "neat-demo/src/app.ui.css",
  ]);
  assert.deepEqual([...mock.state.files.keys()].sort(), [
    "neat-demo/README.md",
    "neat-demo/src/app.ui.css",
    "neat-demo/src/app.ui.xml",
    "neat-demo/src/main.nife",
  ]);
  assert.ok([...mock.state.files.keys()].every((file) => !file.includes(".nwap") && !file.includes("/ui/")));
  assert.equal(mock.state.files.has("neat-demo/app.nwap"), false);
  assert.equal(mock.state.activeEditorPath, "neat-demo/src/main.nife");

  const mock2 = createMockArc({ files: {} });
  const calls = { ui: [] };
  const controller = NifeTemplates.createController(mock2.api, {
    onOpenUiEditor: (result) => calls.ui.push(result.folder),
  });
  const documentRef = new FakeDocument();
  const container = documentRef.createElement("div");
  mock2.state.panels.get("new-project").mount(container);
  controller.selectPreset("neat-ui");
  const result = await controller.create();
  assert.equal(result.ok, true);
  assert.match(textOf(container), /Neat UI App created in neat-app/);
  const successButton = findAll(container, (node) => node.tagName === "BUTTON" && node.getAttribute("data-role") === "success-ui-editor")[0];
  assert.ok(successButton);
  assert.equal(successButton.textContent, "Open UI Editor");
  successButton.dispatchEvent("click");
  assert.deepEqual(calls.ui, ["neat-app"]);
  const notification = mock2.state.notifications.find((entry) => /Created Neat UI App/.test(entry.message));
  assert.deepEqual((notification.options.actions || []).map((action) => action.label), ["Open UI Editor"]);
  controller.dispose();
});

test("controller panel lists presets, switches detail, validates names, and creates a project", async () => {
  const mock = createMockArc({
    files: { "existing/README.md": "keep me" },
  });
  const { api, state } = mock;
  const calls = { build: [], run: [], debug: [], created: [] };
  const controller = NifeTemplates.createController(api, {
    onBuild: (result) => calls.build.push(result.mainPath),
    onRun: (result) => calls.run.push(result.mainPath),
    onDebug: (result) => calls.debug.push(result.mainPath),
    onCreated: (result) => calls.created.push(result.folder),
  });
  const panel = state.panels.get("new-project");
  assert.ok(panel);
  assert.equal(panel.title, "New Nife Project");
  const css = await fs.readFile(path.join(ROOT, "plugin/templates.css"), "utf8");
  assert.match(css, /\.nife-projects/);
  assert.match(css, /--app-surface/);
  assert.match(css, /--font-code/);
  assert.doesNotMatch(css, /#[0-9a-fA-F]{3,8}\b/);

  const documentRef = new FakeDocument();
  const container = documentRef.createElement("div");
  const cleanup = panel.mount(container);
  assert.equal(typeof cleanup, "function");
  assert.match(textOf(container), /New Nife Project/);
  for (const preset of NifeTemplates.PRESETS) {
    assert.match(textOf(container), new RegExp(preset.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  }
  const cards = findAll(container, (node) => node.tagName === "BUTTON" && node.getAttribute("data-preset"));
  assert.equal(cards.length, 4);
  assert.equal(cards[0].getAttribute("aria-pressed"), "true");
  assert.equal(cards.some((card) => card.getAttribute("data-preset") === "webframe"), false);
  const findCard = (id) => findAll(container, (node) => node.tagName === "BUTTON" && node.getAttribute("data-preset") === id)[0];
  const inputBefore = findAll(container, (node) => node.tagName === "INPUT")[0];
  assert.equal(inputBefore.value, "neat-app");
  assert.match(textOf(container), /GTK3/);
  assert.match(textOf(container), /Win32/);
  assert.match(textOf(container), /WebKitGTK/);
  assert.match(textOf(container), /WebView2/);
  assert.match(textOf(container), /Debugger unavailable/);
  assert.match(findAll(container, (node) => node.tagName === "CODE")[0].textContent, /using Neat;/);

  const dataCard = findCard("data");
  documentRef.activeElement = dataCard;
  dataCard.focus();
  dataCard.dispatchEvent("click");
  await flush();
  assert.equal(documentRef.activeElement.getAttribute("data-preset"), "data");
  let input = findAll(container, (node) => node.tagName === "INPUT")[0];
  assert.equal(input.value, "json-tool");
  assert.match(findAll(container, (node) => node.tagName === "CODE")[0].textContent, /Json\.TryGet/);
  assert.doesNotMatch(textOf(container), /Debugger unavailable/);

  const blankCard = findCard("blank");
  documentRef.activeElement = blankCard;
  blankCard.focus();
  blankCard.dispatchEvent("click");
  await flush();
  assert.equal(documentRef.activeElement.getAttribute("data-preset"), "blank");
  input = findAll(container, (node) => node.tagName === "INPUT")[0];
  assert.equal(input.value, "nife-app");
  assert.match(findAll(container, (node) => node.tagName === "CODE")[0].textContent, /private const str AppName = "Nife App";/);
  assert.doesNotMatch(textOf(container), /Debugger unavailable/);

  // Switch to the console preset for deterministic preview checks.
  const consoleCard = findCard("console");
  documentRef.activeElement = consoleCard;
  consoleCard.focus();
  consoleCard.dispatchEvent("click");
  await flush();
  assert.equal(documentRef.activeElement.getAttribute("data-preset"), "console");
  assert.equal(findAll(container, (node) => node.tagName === "BUTTON" && node.getAttribute("data-preset") === "console")[0].getAttribute("aria-pressed"), "true");
  const consoleInput = findAll(container, (node) => node.tagName === "INPUT")[0];
  assert.equal(consoleInput.value, "hello-cli");
  assert.match(findAll(container, (node) => node.tagName === "CODE")[0].textContent, /enum Command/);

  // Custom name updates destination, validation, and live preview without rebuilding the input.
  consoleInput.value = "existing";
  consoleInput.dispatchEvent("input");
  await flush(20);
  assert.equal(controller.getState().folderExists, true);
  const createButton = findAll(container, (node) => node.tagName === "BUTTON" && node.getAttribute("data-role") === "create-project")[0];
  assert.equal(createButton.disabled, true);
  assert.match(textOf(container), /already exists/);
  assert.match(findAll(container, (node) => node.tagName === "CODE")[0].textContent, /str app = "existing";/);
  assert.equal(findAll(container, (node) => node.tagName === "INPUT")[0], consoleInput, "input is not rebuilt while typing");

  // Create a fresh project.
  consoleInput.value = "My CLI";
  consoleInput.dispatchEvent("input");
  await flush(20);
  assert.equal(controller.getState().folderExists, false);
  assert.match(findAll(container, (node) => node.tagName === "CODE")[0].textContent, /str app = "my-cli";/);
  const createResult = await controller.create();
  assert.equal(createResult.ok, true);
  assert.equal(createResult.folder, "my-cli");
  assert.deepEqual(calls.created, ["my-cli"]);
  assert.ok(state.files.has("my-cli/src/main.nife"));
  assert.equal(state.activeEditorPath, "my-cli/src/main.nife");
  assert.match(textOf(container), /Console App created in my-cli/);
  assert.match(textOf(container), /Opened my-cli\/src\/main\.nife/);
  assert.ok(state.notifications.some((entry) => /Created Console App in my-cli/.test(entry.message)));
  const notification = state.notifications.find((entry) => /Created Console App/.test(entry.message));
  assert.deepEqual((notification.options.actions || []).map((action) => action.label), ["Build", "Run", "Debug"]);
  const successButtons = findAll(container, (node) => node.tagName === "BUTTON" && ["Build", "Run", "Debug"].includes(node.textContent));
  assert.deepEqual(successButtons.map((button) => button.textContent), ["Build", "Run", "Debug"]);
  for (const button of successButtons) button.dispatchEvent("click");
  assert.deepEqual(calls.build, ["my-cli/src/main.nife"]);
  assert.deepEqual(calls.run, ["my-cli/src/main.nife"]);
  assert.deepEqual(calls.debug, ["my-cli/src/main.nife"]);

  // Enter in the name input after success resets for another project instead of duplicate-creating.
  const successInput = findAll(container, (node) => node.tagName === "INPUT")[0];
  const notificationsBefore = state.notifications.length;
  const createdBefore = calls.created.length;
  documentRef.activeElement = successInput;
  successInput.focus();
  successInput.dispatchEvent("keydown", { key: "Enter" });
  await flush(10);
  assert.equal(controller.getState().success, null);
  assert.doesNotMatch(textOf(container), /Console App created in/);
  assert.equal(calls.created.length, createdBefore);
  assert.equal(state.notifications.length, notificationsBefore);
  assert.equal(documentRef.activeElement.id, "nife-project-name");

  controller.openPanel();
  assert.ok(state.openedPanels.includes("new-project"));
  controller.dispose();
  assert.equal(state.eventHandlers.get("workspace:changed")?.size ?? 0, 0);
});

test("editing the project name after success preserves focus and caret", async () => {
  const mock = createMockArc({ files: {} });
  const controller = NifeTemplates.createController(mock.api, {});
  controller.selectPreset("console");
  const panel = mock.state.panels.get("new-project");
  const documentRef = new FakeDocument();
  const container = documentRef.createElement("div");
  panel.mount(container);
  const created = await controller.create();
  assert.equal(created.ok, true);
  assert.match(textOf(container), /created in hello-cli/);

  const input = findAll(container, (node) => node.tagName === "INPUT")[0];
  documentRef.activeElement = input;
  input.focus();
  input.value = "Hello Xcli";
  input.setSelectionRange(7, 9, "backward");
  input.dispatchEvent("input");
  const next = findAll(container, (node) => node.tagName === "INPUT")[0];
  assert.notEqual(next, input);
  assert.equal(documentRef.activeElement, next);
  assert.deepEqual([next.selectionStart, next.selectionEnd, next.selectionDirection], [7, 9, "backward"]);
  assert.equal(next.value, "Hello Xcli");
  assert.match(textOf(container), /str app = "hello-xcli";/);
  assert.doesNotMatch(textOf(container), /created in/);
  controller.dispose();
});

test("project picker previews both files with keyboard tabs, line numbers and early actions", async () => {
  const mock = createMockArc({ files: {} });
  const controller = NifeTemplates.createController(mock.api, {});
  controller.selectPreset("console");
  const panel = mock.state.panels.get("new-project");
  const documentRef = new FakeDocument();
  const container = documentRef.createElement("div");
  panel.mount(container);
  const all = findAll(container, () => true);
  const input = findAll(container, (node) => node.tagName === "INPUT")[0];
  const destination = findAll(container, (node) => node.id === "nife-project-destination")[0];
  const validation = findAll(container, (node) => node.id === "nife-project-validation")[0];
  const createButton = findAll(container, (node) => node.getAttribute("data-role") === "create-project")[0];
  const hasClass = (node, name) => String(node.className || "").split(/\s+/).includes(name);
  const preview = findAll(container, (node) => hasClass(node, "nife-projects-code"))[0];
  assert.ok(all.indexOf(input) < all.indexOf(destination));
  assert.ok(all.indexOf(destination) < all.indexOf(validation));
  assert.ok(all.indexOf(validation) < all.indexOf(createButton));
  assert.ok(all.indexOf(createButton) < all.indexOf(preview));
  assert.equal(preview.getAttribute("aria-label"), "src/main.nife");
  assert.equal(preview.getAttribute("role"), "tabpanel");
  assert.equal(input.getAttribute("aria-invalid"), "false");
  assert.equal(input.getAttribute("aria-describedby"), "nife-project-destination nife-project-validation");

  const css = await fs.readFile(path.join(ROOT, "plugin/templates.css"), "utf8");
  assert.match(css, /container: nife-project \/ inline-size/);
  assert.match(css, /@container nife-project/);
  assert.match(css, /nife-projects-line::before/);
  assert.doesNotMatch(css, /text-transform:\s*uppercase/);
  assert.doesNotMatch(css, /gradient\(/);

  const tabs = findAll(container, (node) => node.tagName === "BUTTON" && node.getAttribute("role") === "tab");
  assert.deepEqual(tabs.map((tab) => tab.textContent), ["src/main.nife", "README.md"]);
  assert.equal(tabs[0].getAttribute("aria-selected"), "true");
  assert.equal(tabs[1].getAttribute("aria-selected"), "false");
  assert.equal(tabs[0].tabIndex, 0);
  assert.equal(tabs[1].tabIndex, -1);
  const lines = findAll(preview, (node) => hasClass(node, "nife-projects-line"));
  assert.equal(lines.length, Number.parseInt(findAll(container, (node) => hasClass(node, "nife-projects-preview-lines"))[0].textContent, 10));
  assert.ok(findAll(preview, (node) => hasClass(node, "nife-projects-keyword")).length > 0);
  assert.equal(lines[0].textContent, "using std;\n");
  assert.match(lines[0].textContent, /^using/);

  tabs[1].dispatchEvent("click");
  assert.equal(documentRef.activeElement, tabs[1]);
  assert.equal(tabs[0].getAttribute("aria-selected"), "false");
  assert.equal(tabs[1].getAttribute("aria-selected"), "true");
  assert.equal(tabs[1].tabIndex, 0);
  assert.equal(tabs[0].tabIndex, -1);
  assert.equal(preview.getAttribute("aria-label"), "README.md");
  assert.equal(preview.getAttribute("aria-labelledby"), "nife-project-tab-1");
  assert.match(textOf(preview), /^# Hello Cli\n/);
  assert.match(textOf(preview), /nifec --target linux-x64/);
  assert.ok(findAll(preview, (node) => hasClass(node, "nife-projects-keyword")).length === 0);
  assert.ok(findAll(preview, (node) => node.innerHTML !== "").length === 0, "preview uses text nodes");

  tabs[1].dispatchEvent("keydown", { key: "ArrowLeft" });
  assert.equal(documentRef.activeElement, tabs[0]);
  assert.equal(tabs[0].getAttribute("aria-selected"), "true");
  assert.equal(preview.getAttribute("aria-label"), "src/main.nife");
  tabs[0].dispatchEvent("keydown", { key: "End" });
  assert.equal(documentRef.activeElement, tabs[1]);
  assert.equal(preview.getAttribute("aria-label"), "README.md");
  tabs[1].dispatchEvent("keydown", { key: "Home" });
  assert.equal(documentRef.activeElement, tabs[0]);
  assert.equal(preview.getAttribute("aria-label"), "src/main.nife");

  const beforeLines = findAll(preview, (node) => hasClass(node, "nife-projects-line"));
  const appLine = beforeLines.find((line) => line.textContent.includes('str app = "hello-cli";'));
  const usageLine = beforeLines.find((line) => line.textContent.includes("private void PrintUsage"));
  const usageSpan = usageLine.children[0];
  input.value = "My App";
  input.dispatchEvent("input");
  await flush(20);
  assert.equal(findAll(container, (node) => node.tagName === "INPUT")[0], input);
  const afterLines = findAll(preview, (node) => hasClass(node, "nife-projects-line"));
  assert.equal(afterLines.length, beforeLines.length);
  assert.equal(afterLines[0], beforeLines[0]);
  assert.equal(findAll(preview, (node) => hasClass(node, "nife-projects-keyword")).length > 0, true);
  assert.match(usageLine.textContent, /private void PrintUsage/);
  assert.equal(usageLine.children[0], usageSpan);
  assert.match(appLine.textContent, /str app = "my-app";/);

  input.value = "../evil";
  input.dispatchEvent("input");
  await flush(20);
  assert.equal(controller.getState().folderExists, false);
  assert.equal(validation.classList.contains("nife-projects-validation--visible"), true);
  assert.match(validation.textContent, /Path separators are not allowed/);
  assert.equal(input.getAttribute("aria-invalid"), "true");
  assert.equal(createButton.disabled, true);
  assert.doesNotMatch(textOf(preview), /evil/);
  controller.dispose();
});

test("no-workspace panel opens a folder picker and updates after workspace change", async () => {
  const mock = createMockArc({
    files: {},
    openFolder: async () => "/picked/workspace",
  });
  mock.api.workspace = "";
  mock.state.workspace = "";
  const controller = NifeTemplates.createController(mock.api, {});
  const panel = mock.state.panels.get("new-project");
  const documentRef = new FakeDocument();
  const container = documentRef.createElement("div");
  panel.mount(container);
  assert.match(textOf(container), /No folder open/);
  assert.match(textOf(container), /Open a workspace folder to choose where the project will live/);
  const openButton = findAll(container, (node) => node.tagName === "BUTTON" && node.textContent === "Open folder")[0];
  assert.ok(openButton);
  openButton.dispatchEvent("click");
  await flush(20);
  assert.equal(mock.api.workspace, "/picked/workspace");
  assert.match(textOf(container), /\/picked\/workspace/);
  assert.doesNotMatch(textOf(container), /No folder open/);
  controller.dispose();
});

test("preset templates compile and run with real nifec", async (t) => {
  try {
    await fs.access(NIFEC);
  } catch {
    t.skip(`nifec not available at ${NIFEC}`);
    return;
  }
  const workspace = await fs.mkdtemp(path.join(os.tmpdir(), "arc-nife-templates-"));
  t.after(() => fs.rm(workspace, { recursive: true, force: true }));
  await fs.cp(path.join(NIFE_REPO, "lib"), path.join(workspace, "lib"), { recursive: true });
  const run = (file, args) => new Promise((resolve) => {
    execFile(file, args, { cwd: workspace, encoding: "utf8", timeout: 60000 }, (error, stdout, stderr) => {
      resolve({ code: error ? (typeof error.code === "number" ? error.code : 1) : 0, stdout, stderr });
    });
  });
  for (const preset of NifeTemplates.PRESETS) {
    const name = preset.defaultName;
    const files = NifeTemplates.renderPresetFiles(preset.id, name);
    for (const file of files) {
      const target = path.join(workspace, name, file.path);
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.writeFile(target, file.content);
    }
    const output = path.join(workspace, `bin-${preset.id}`);
    const compiled = await run(NIFEC, [
      "--target", "linux-x64", "-o", output, "--lib-dir", path.join(workspace, "lib"), `${name}/src/main.nife`,
    ]);
    assert.equal(compiled.code, 0, `${preset.id} compile failed:\n${compiled.stderr}`);
    if (preset.id === "console") {
      const greeted = await run(output, ["greet", "Ada"]);
      assert.equal(greeted.code, 0, `console greet failed: ${greeted.stderr}`);
      assert.equal(greeted.stdout, "Hello, Ada!\n");
      const summed = await run(output, ["sum", "20", "22"]);
      assert.equal(summed.code, 0, `console sum failed: ${summed.stderr}`);
      assert.equal(summed.stdout, "= 42\n");
      const bad = await run(output, ["sum", "x", "1"]);
      assert.equal(bad.code, 2);
      assert.equal(bad.stdout, "error: expected an integer\n");
    } else if (preset.id === "blank") {
      const ran = await run(output, []);
      assert.equal(ran.code, 0);
      assert.match(ran.stdout, /^Hello from /);
    } else if (preset.id === "data") {
      const valid = await run(output, ["validate", '{"name":"Nife","version":1}']);
      assert.equal(valid.code, 0, `data validate failed: ${valid.stderr}`);
      assert.equal(valid.stdout, "valid JSON\n");
      const found = await run(output, ["get", '{"name":"Nife","version":1}', "name"]);
      assert.equal(found.code, 0, `data get failed: ${found.stderr}`);
      assert.equal(found.stdout, "\"Nife\"\n");
      const missing = await run(output, ["get", '{"name":"Nife"}', "version"]);
      assert.equal(missing.code, 1);
      assert.equal(missing.stderr, "key not found\n");
    }
  }
});

test("createProject fails closed on existence errors and open editor targets", async () => {
  const broken = createMockArc({ files: {} });
  broken.api.files.exists = async () => {
    throw new Error("permission denied");
  };
  const checked = await NifeTemplates.createProject(broken.api, { presetId: "console", projectName: "Blocked App" });
  assert.equal(checked.ok, false);
  assert.match(checked.error, /Could not check destination 'blocked-app'/);
  assert.equal(broken.state.files.size, 0);

  const open = createMockArc({ files: {} });
  open.api.editor.getText = (pathValue) => pathValue === "opened-app/src/main.nife" ? "dirty draft" : null;
  const opened = await NifeTemplates.createProject(open.api, { presetId: "console", projectName: "Opened App" });
  assert.equal(opened.ok, false);
  assert.match(opened.error, /open in the editor/);
  assert.equal(open.state.files.size, 0);
});

test("createProject rolls back with trash on write failure and reports rollback failures", async () => {
  const mock = createMockArc({ files: {} });
  const originalCreate = mock.api.files.create;
  let writes = 0;
  mock.api.files.create = async (pathValue, content) => {
    writes += 1;
    if (writes === 2) throw new Error("disk full");
    return originalCreate.call(mock.api.files, pathValue, content);
  };
  const failed = await NifeTemplates.createProject(mock.api, { presetId: "console", projectName: "Rollback App" });
  assert.equal(failed.ok, false);
  assert.match(failed.error, /disk full/);
  assert.doesNotMatch(failed.error, /Rollback could not remove/);
  assert.equal(mock.state.files.size, 0, "partial files were rolled back");
  assert.ok(mock.state.trashed.includes("rollback-app/src/main.nife"));
  assert.ok(mock.state.trashed.includes("rollback-app/src"));
  assert.ok(mock.state.trashed.includes("rollback-app"));

  const broken = createMockArc({ files: {} });
  const brokenCreate = broken.api.files.create;
  let brokenWrites = 0;
  broken.api.files.create = async (pathValue, content) => {
    brokenWrites += 1;
    if (brokenWrites === 2) throw new Error("disk full");
    return brokenCreate.call(broken.api.files, pathValue, content);
  };
  broken.api.files.trash = async () => {
    throw new Error("trash unavailable");
  };
  const rollbackFailed = await NifeTemplates.createProject(broken.api, { presetId: "console", projectName: "Stuck App" });
  assert.equal(rollbackFailed.ok, false);
  assert.match(rollbackFailed.error, /Rollback could not remove/);
  assert.match(rollbackFailed.error, /stuck-app\/src\/main\.nife/);
  assert.ok(broken.state.files.has("stuck-app/src/main.nife"));
});

test("createProject stops instead of writing into a different workspace", async () => {
  const mock = createMockArc({ files: {} });
  const originalCreate = mock.api.files.create;
  let writes = 0;
  mock.api.files.create = async (pathValue, content) => {
    await originalCreate.call(mock.api.files, pathValue, content);
    writes += 1;
    if (writes === 1) mock.api.workspace = "/workspace-two";
  };
  const result = await NifeTemplates.createProject(mock.api, { presetId: "console", projectName: "Split App" });
  assert.equal(result.ok, false);
  assert.equal(result.workspaceChanged, true);
  assert.match(result.error, /Workspace changed while creating the project/);
  assert.match(result.error, /split-app\/src\/main\.nife/);
  assert.deepEqual([...mock.state.files.keys()], ["split-app/src/main.nife"], "no later writes in the new workspace");
  assert.equal(mock.state.activeEditorPath, undefined, "main file is not opened relative to the new workspace");
});

test("controller ignores preset/name changes and folder switches while creating", async () => {
  const mock = createMockArc({ files: {} });
  const originalCreate = mock.api.files.create;
  let release;
  let first = true;
  mock.api.files.create = async (pathValue, content) => {
    if (first) {
      first = false;
      await new Promise((resolve) => {
        release = resolve;
      });
    }
    return originalCreate.call(mock.api.files, pathValue, content);
  };
  const controller = NifeTemplates.createController(mock.api, {});
  controller.selectPreset("console");
  const panel = mock.state.panels.get("new-project");
  const documentRef = new FakeDocument();
  const container = documentRef.createElement("div");
  panel.mount(container);

  // Focus the create button so it is restored after the creating render.
  const createButton = findAll(container, (node) => node.tagName === "BUTTON" && node.getAttribute("data-role") === "create-project")[0];
  documentRef.activeElement = createButton;
  createButton.focus();
  const pending = controller.create();
  await flush();
  assert.equal(controller.getState().creating, true);
  const changeButton = findAll(container, (node) => node.tagName === "BUTTON" && node.getAttribute("data-role") === "change-folder")[0];
  assert.equal(changeButton.disabled, true);
  assert.equal(documentRef.activeElement.getAttribute("data-role"), "create-project");

  controller.selectPreset("neat-ui");
  controller.setProjectName("renamed");
  assert.equal(controller.getState().selectedId, "console");
  assert.equal(controller.getState().projectName, "hello-cli");

  release();
  const result = await pending;
  assert.equal(result.ok, true);
  assert.equal(result.folder, "hello-cli");
  assert.equal(result.preset.id, "console");
  assert.equal(controller.getState().creating, false);
  assert.match(textOf(container), /Console App created in hello-cli/);
  controller.dispose();
});

test("controller does not show stale success if workspace changes while creating", async () => {
  const mock = createMockArc({ files: {} });
  const originalCreate = mock.api.files.create;
  let release;
  let first = true;
  mock.api.files.create = async (pathValue, content) => {
    if (first) {
      first = false;
      await new Promise((resolve) => {
        release = resolve;
      });
    }
    return originalCreate.call(mock.api.files, pathValue, content);
  };
  const controller = NifeTemplates.createController(mock.api, {});
  const panel = mock.state.panels.get("new-project");
  const documentRef = new FakeDocument();
  const container = documentRef.createElement("div");
  panel.mount(container);
  const pending = controller.create();
  await flush();
  mock.api.workspace = "/other-workspace";
  mock.api.events.emit("workspace:changed", { path: "/other-workspace" });
  release();
  const result = await pending;
  assert.equal(result.ok, false);
  assert.equal(controller.getState().success, null);
  assert.match(controller.getState().actionError, /Workspace changed/);
  assert.doesNotMatch(textOf(container), /created in neat-app/);
  controller.dispose();
});

test("CLI presets expose Debug actions while the native Neat preset does not", async () => {
  const mock = createMockArc({ files: {} });
  const calls = { debug: [] };
  const controller = NifeTemplates.createController(mock.api, {
    onBuild: () => {},
    onRun: () => {},
    onDebug: () => calls.debug.push("debug"),
  });
  const panel = mock.state.panels.get("new-project");
  const documentRef = new FakeDocument();
  const container = documentRef.createElement("div");
  panel.mount(container);
  controller.selectPreset("blank");
  controller.setProjectName("plain-app");
  const result = await controller.create();
  assert.equal(result.ok, true);
  const buttons = findAll(container, (node) => node.tagName === "BUTTON" && ["Build", "Run", "Debug"].includes(node.textContent));
  assert.deepEqual(buttons.map((button) => button.textContent), ["Build", "Run", "Debug"]);
  buttons.find((button) => button.textContent === "Debug").dispatchEvent("click");
  assert.deepEqual(calls.debug, ["debug"]);
  controller.dispose();

  const neatMock = createMockArc({ files: {} });
  const neatCalls = { debug: [] };
  const neatController = NifeTemplates.createController(neatMock.api, {
    onBuild: () => {},
    onRun: () => {},
    onDebug: () => neatCalls.debug.push("debug"),
  });
  const neatPanel = neatMock.state.panels.get("new-project");
  const neatDocument = new FakeDocument();
  const neatContainer = neatDocument.createElement("div");
  neatPanel.mount(neatContainer);
  const neatResult = await neatController.create();
  assert.equal(neatResult.ok, true);
  const neatButtons = findAll(neatContainer, (node) => node.tagName === "BUTTON" && ["Build", "Run", "Debug"].includes(node.textContent));
  assert.deepEqual(neatButtons.map((button) => button.textContent), ["Build", "Run"]);
  const neatNotification = neatMock.state.notifications.find((entry) => /Created Neat UI App/.test(entry.message));
  assert.deepEqual((neatNotification.options.actions || []).map((action) => action.label), ["Build", "Run"]);
  assert.equal(neatCalls.debug.length, 0);
  neatController.dispose();
});
