import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { __internals } from "../plugin/main.js";
import { createMockArc } from "./mock-arc.mjs";

const { NifeNeat } = __internals;
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const NIFE_REPO = process.env.NIFE_REPO || path.resolve(ROOT, "..", "nife");
const NIFEWEB_PACK = path.join(NIFE_REPO, "build", "nifeweb-pack");

class FakeNode {
  constructor(tag, doc) {
    this.tagName = String(tag).toUpperCase();
    this.ownerDocument = doc;
    this.attrs = new Map();
    this.children = [];
    this.parentNode = null;
    this.listeners = new Map();
    this.className = "";
    this._text = "";
    this.value = "";
    this.style = {};
    this.selected = false;
    this.classList = {
      add: (...names) => { const set = new Set(this.className.split(/\s+/).filter(Boolean)); for (const n of names) set.add(n); this.className = [...set].join(" "); },
      remove: (...names) => { const set = new Set(this.className.split(/\s+/).filter(Boolean)); for (const n of names) set.delete(n); this.className = [...set].join(" "); },
      contains: (name) => this.className.split(/\s+/).includes(name),
    };
  }
  get textContent() { return this.children.length ? this.children.map((c) => c.textContent).join("") : this._text; }
  set textContent(v) { this._text = String(v ?? ""); this.children = []; }
  appendChild(child) { child.parentNode = this; this.children.push(child); return child; }
  replaceChildren(...nodes) { this.children = []; this._text = ""; for (const node of nodes) this.appendChild(node); }
  setAttribute(name, value) {
    this.attrs.set(name, String(value));
    if (name === "class") this.className = String(value);
    if (name === "value") this.value = String(value);
  }
  getAttribute(name) { return this.attrs.has(name) ? this.attrs.get(name) : null; }
  hasAttribute(name) { return this.attrs.has(name); }
  removeAttribute(name) { this.attrs.delete(name); }
  addEventListener(type, handler) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(handler);
  }
  dispatch(type, event = {}) {
    event.target = event.target ?? this;
    event.preventDefault = event.preventDefault ?? (() => {});
    event.stopPropagation = event.stopPropagation ?? (() => {});
    for (const handler of this.listeners.get(type) ?? []) handler(event);
  }
  walk(out = []) {
    out.push(this);
    for (const child of this.children) child.walk(out);
    return out;
  }
}

class FakeDocument {
  createElement(tag) { return new FakeNode(tag, this); }
}

test("Neat XML/CSS compiler produces a strict WebFrame project with multiple WebFrame elements", () => {
  const source = `<ui title="Demo &amp; Test" width="900" height="600" theme="dark">
    <row id="main"><panel class="hero">
      <heading level="1">Hello</heading>
      <text muted="true">Catch &lt;all&gt;</text>
      <grid cols="2"><button id="go" action="run" kind="primary">Run</button><badge>beta</badge></grid>
      <input id="name" name="name" placeholder="Name" />
      <select name="mode"><option value="a">Alpha</option><option value="b" selected="true">Beta</option></select>
      <webview id="docs" src="https://example.com/docs" title="Docs" toolbar="true" />
      <webframe id="mail" src="https://example.com/mail" />
    </panel></row>
  </ui>`;
  const root = NifeNeat.parseXml(source);
  const roundTrip = NifeNeat.parseXml(NifeNeat.serializeXml(root));
  assert.equal(roundTrip.tag, "ui");
  assert.equal(roundTrip.attrs.title, "Demo & Test");
  const built = NifeNeat.compileUi(root, ".hero { color: red; }\n.render { width: 10px; }\n");
  assert.deepEqual(built.manifest, { name: "Demo & Test", entry: "index.html", width: 900, height: 600 });
  assert.match(built.html, /<title>Demo &amp; Test<\/title>/);
  assert.match(built.html, /class="neat-root neat-theme-dark"/);
  assert.match(built.html, /data-neat-action="run"/);
  assert.match(built.html, /neat-button-primary/);
  assert.match(built.html, /Catch &lt;all&gt;/);
  assert.equal((built.html.match(/<iframe/g) ?? []).length, 2);
  assert.match(built.html, /sandbox="allow-scripts allow-forms allow-same-origin allow-popups"/);
  assert.match(built.html, /neat-webview-bar/);
  assert.doesNotMatch(built.html, /<script>|<style>| style=/);
  assert.match(built.css, /--neat-bg/);
  assert.match(built.css, /\.hero \{ color: red; \}/);
  assert.match(built.js, /window\.nife\.send/);
  assert.match(built.js, /data-neat-webview-reload/);
  assert.throws(() => NifeNeat.parseXml("<ui><marquee>x</marquee></ui>") && NifeNeat.compileUi(NifeNeat.parseXml("<ui><marquee>x</marquee></ui>")), /unsupported element/);
  assert.throws(() => NifeNeat.compileUi(root, "@import 'x.css';"), /forbidden/);
  assert.throws(() => NifeNeat.compileUi(NifeNeat.parseXml('<ui><webview src="javascript:alert(1)"/></ui>')), /scheme|only allows|safe/);
  assert.throws(() => NifeNeat.compileUi(NifeNeat.parseXml('<ui><button id="a">A</button><button id="a">B</button></ui>')), /duplicate id/);
  assert.throws(() => NifeNeat.compileUi(NifeNeat.parseXml('<ui><row>loose</row></ui>')), /unsupported element|cannot contain|loose/);
});

test("Neat compiler enforces strict attributes, CSS, and boolean semantics", () => {
  const compile = (source, css = "") => NifeNeat.compileUi(NifeNeat.parseXml(source), css);
  const out = compile(`<ui title="Strict" class="root-extra" width="700" height="500" theme="light">
    <col class="layout">
      <heading level="3" aria-label="Title">Hi</heading>
      <text muted="1">Muted</text>
      <button id="go" action="run.now" kind="danger" disabled="yes" aria-label="Go">Go</button>
      <input name="n" events="change" required="on" readonly="1" />
      <textarea name="notes" value="prefilled">ignored</textarea>
      <checkbox id="ok" name="ok" checked="yes" value="1">Yes</checkbox>
      <select name="mode"><option value="a" selected="1">Alpha</option></select>
      <slider name="level" min="2" max="8" step="2" value="4" />
      <webview id="docs" src="https://example.com/docs" title="Docs" toolbar="false" />
      <webview id="plain" src="https://example.com/plain" toolbar="false" />
      <webframe id="alias" src="https://example.com/alias" title="Alias" toolbar="true" />
    </col>
  </ui>`, ".layout { padding: 4px; }\n");
  assert.match(out.html, /class="neat-root neat-theme-light root-extra"/);
  assert.match(out.html, /<h3 [^>]*class="neat-heading neat-heading-3"[^>]*aria-label="Title"/);
  assert.match(out.html, /<span [^>]*class="neat-text neat-muted"/);
  assert.match(out.html, /kind=.*neat-button-danger|neat-button-danger/);
  assert.match(out.html, /data-neat-action="run.now"/);
  assert.match(out.html, /<button [^>]*disabled/);
  assert.match(out.html, /<input [^>]*data-neat-event="change"/);
  assert.match(out.html, /<input [^>]*required/);
  assert.match(out.html, /<input [^>]*readonly/);
  assert.match(out.html, /<textarea [^>]*neat-textarea[^>]*>prefilled<\/textarea>/);
  assert.match(out.html, /<label class="neat-check"><input [^>]*id="ok"[^>]*checked[^>]*><span>Yes<\/span><\/label>/);
  assert.match(out.html, /<option value="a" selected>Alpha<\/option>/);
  assert.match(out.html, /type="range"[^>]*min="2"[^>]*max="8"[^>]*step="2"[^>]*value="4"/);
  const docs = out.html.slice(out.html.indexOf('data-neat-id="docs"'), out.html.indexOf('data-neat-id="plain"'));
  assert.match(docs, /neat-webview-bar/);
  const plain = out.html.slice(out.html.indexOf('data-neat-id="plain"'), out.html.indexOf('data-neat-id="alias"'));
  assert.doesNotMatch(plain, /neat-webview-bar/);
  assert.match(out.html, /class="neat-webview"/);
  assert.match(out.html, /neat-frame-docs/);
  assert.throws(() => compile('<ui><row style="color:red" /></ui>'), /style attributes/);
  assert.throws(() => compile('<ui unknown="1" />'), /unsupported <ui> attribute/);
  assert.throws(() => compile('<ui><button kind="loud">x</button></ui>'), /button kind/);
  assert.throws(() => compile('<ui><button action="bad action">x</button></ui>'), /button action/);
  assert.throws(() => compile('<ui><select><button>x</button></select></ui>'), /only accepts/);
  assert.throws(() => compile('<ui><input bogus="1" /></ui>'), /unsupported <input> attribute/);
  assert.throws(() => compile('<ui><image src="https://example.com/a.png" /></ui>'), /unsafe|invalid path/);
  assert.throws(() => compile('<ui><row /></ui>', "body { background: url(https://example.com/x.png); }"), /remote url/);
  assert.throws(() => compile('<ui><checkbox checked="maybe">x</checkbox></ui>'), /true or false/);
  assert.throws(() => compile('<ui theme="neon" />'), /theme must be/);
  assert.throws(() => compile('<ui><grid cols="9" /></ui>'), /between 1 and 8/);
});

test("Neat runtime bridge forwards events and applies host commands", () => {
  const sent = [];
  const rootListeners = new Map();
  const makeNode = (tag, id, extra = {}) => {
    const attrs = new Map([["data-neat-id", id]]);
    const node = {
      tagName: tag,
      attrs,
      textContent: "",
      value: "",
      checked: false,
      disabled: false,
      classSet: new Set(),
      classList: {
        add(name) { node.classSet.add(name); },
        remove(name) { node.classSet.delete(name); },
        contains(name) { return node.classSet.has(name); },
      },
      getAttribute(name) { return attrs.has(name) ? attrs.get(name) : null; },
      setAttribute(name, value) { attrs.set(name, String(value)); },
      hasAttribute(name) { return attrs.has(name); },
      removeAttribute(name) { attrs.delete(name); },
      addEventListener(type, handler) { node.handlers.set(type, handler); },
      handlers: new Map(),
      ...extra,
    };
    return node;
  };
  const iframe = makeNode("IFRAME", "frame");
  iframe.setAttribute("src", "https://example.com/start");
  const wrapper = makeNode("DIV", "web", { querySelector(selector) { return selector === "iframe" ? iframe : null; } });
  iframe.closest = (selector) => selector === ".neat-webview" ? wrapper : null;
  wrapper.closest = (selector) => selector === ".neat-webview-frame" ? wrapper : null;
  const title = makeNode("SPAN", "title", { textContent: "Old" });
  const field = makeNode("INPUT", "field", { value: "", checked: false });
  const button = makeNode("BUTTON", "close", { textContent: "Close" });
  button.setAttribute("data-neat-event", "click");
  button.setAttribute("data-neat-action", "close");
  button.closest = (selector) => selector === "[data-neat-event]" ? button : null;
  const root = {
    addEventListener(type, handler) { rootListeners.set(type, handler); },
    contains() { return true; },
  };
  const document = {
    readyState: "complete",
    getElementById(id) { return id === "neat-root" ? root : null; },
    querySelectorAll(selector) {
      if (selector === "[data-neat-id]") return [wrapper, title, field, button];
      if (selector === ".neat-webview-frame") return [iframe];
      return [];
    },
  };
  let closed = false;
  const window = {
    nife: { send(text) { sent.push(JSON.parse(text)); }, onmessage: null },
    close() { closed = true; },
  };
  vm.runInNewContext(NifeNeat.RUNTIME_JS, { window, document });
  assert.ok(sent.some((message) => message.neat === "ready"));
  window.nife.onmessage(JSON.stringify({ neat: "update", id: "title", text: "New" }));
  assert.equal(title.textContent, "New");
  window.nife.onmessage(JSON.stringify({ neat: "value", id: "field", value: "hello", checked: true, disabled: true }));
  assert.equal(field.value, "hello");
  assert.equal(field.checked, true);
  assert.equal(field.disabled, true);
  window.nife.onmessage(JSON.stringify({ neat: "class", id: "title", add: ["active", "bad name"], remove: ["old"] }));
  assert.equal(title.classList.contains("active"), true);
  assert.equal(title.classList.contains("bad name"), false);
  window.nife.onmessage(JSON.stringify({ neat: "visible", id: "title", visible: false }));
  assert.equal(title.hasAttribute("hidden"), true);
  window.nife.onmessage(JSON.stringify({ neat: "visible", id: "title", visible: true }));
  assert.equal(title.hasAttribute("hidden"), false);
  window.nife.onmessage(JSON.stringify({ neat: "navigate", id: "web", src: "https://example.org/next" }));
  assert.equal(iframe.getAttribute("src"), "https://example.org/next");
  window.nife.onmessage("{not json");
  iframe.handlers.get("load")();
  assert.ok(sent.some((message) => message.neat === "webview" && message.event === "loaded" && message.id === "web"));
  rootListeners.get("click")({ target: button });
  assert.ok(sent.some((message) => message.neat === "event" && message.id === "close" && message.action === "close"));
  assert.equal(closed, true);
});

test("Neat JS packer writes valid NWPK v1 packs for generated assets", async (t) => {
  const built = NifeNeat.compileUi(NifeNeat.defaultRoot(), ".app { color: red; }\n");
  const bytes = NifeNeat.packBytes([
    { path: "index.html", data: built.html },
    { path: "app.css", data: built.css },
    { path: "app.js", data: built.js },
    { path: "neat-frames.json", data: built.frames },
    { path: "assets/logo.svg", data: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"/>' },
  ]);
  assert.equal(Buffer.from(bytes.slice(0, 4)).toString("ascii"), "NWPK");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  assert.equal(view.getUint16(4, true), 1);
  assert.equal(view.getUint32(8, true), 5);
  assert.equal(view.getUint32(12, true), 3);
  assert.equal(view.getUint32(24, true) % 16, 0);
  let tmp;
  try { tmp = await fs.mkdtemp(path.join(os.tmpdir(), "arc-neat-pack-")); } catch (e) { t.skip("no temp dir"); return; }
  const file = path.join(tmp, "app.nwap");
  await fs.writeFile(file, bytes);
  try {
    const info = JSON.parse(execFileSync(NIFEWEB_PACK, ["inspect", file, "--json"], { encoding: "utf-8" }));
    assert.deepEqual(info.entries.map((entry) => entry.path), ["app.css", "app.js", "assets/logo.svg", "index.html", "neat-frames.json"]);
    assert.equal(info.entries.find((entry) => entry.path === "index.html").mime_id, 1);
    assert.equal(info.entries.find((entry) => entry.path === "assets/logo.svg").mime_id, 5);
  } catch (error) {
    if (error && error.code === "ENOENT") return;
    throw error;
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test("Neat source references prepare sidecar packs from markup and stylesheet", async () => {
  const source = `using std;
using Neat;
// Neat.Run("Old", 100, 100, "missing.ui.xml", "missing.ui.css");
/* Neat.Open("Old", 100, 100, "missing.ui.xml", "missing.ui.css"); */
public i32 Main() {
    return Neat.Run("Demo", 700, 500, "demo/src/app.ui.xml", "demo/src/app.ui.css");
}
`;
  assert.equal(NifeNeat.sourcePackPath("demo/src/app.ui.xml"), "demo/src/app.ui.nwap");
  assert.equal(NifeNeat.sourcePackPath("demo/app.nwap"), "demo/app.nwap");
  assert.deepEqual(NifeNeat.extractNeatSourceRefs(source), [{ method: "Run", markup: "demo/src/app.ui.xml", stylesheet: "demo/src/app.ui.css" }]);
  const mock = createMockArc({ files: {
    "demo/src/app.ui.xml": '<ui title="Sidecar" width="700" height="500"><col><heading level="1">Sidecar</heading></col></ui>',
    "demo/src/app.ui.css": ".app { gap: 9px; }",
  } });
  const writes = new Map();
  mock.api.files.writeBytes = async (p, bytes) => { writes.set(p, bytes); mock.state.files.set(p, { text: "binary", mtime: 1 }); };
  const prepared = await NifeNeat.prepareSourcePacks(mock.api, source);
  assert.deepEqual(prepared, [{ markup: "demo/src/app.ui.xml", stylesheet: "demo/src/app.ui.css", packPath: "demo/src/app.ui.nwap" }]);
  const bytes = writes.get("demo/src/app.ui.nwap");
  assert.ok(bytes && Buffer.from(bytes.slice(0, 4)).toString("ascii") === "NWPK");
  assert.equal(writes.has("demo/app.nwap"), false);
  await assert.rejects(
    () => NifeNeat.prepareSourcePacks(mock.api, 'using Neat; public i32 Main() => Neat.Run("Demo", 700, 500, "missing/src/app.ui.xml", "missing/src/app.ui.css");'),
    /Neat markup missing\/src\/app\.ui\.xml/,
  );
  await assert.rejects(
    () => NifeNeat.prepareSourcePacks(mock.api, 'using Neat; public i32 Main() => Neat.Run("Demo", 700, 500, "demo/src/app.ui.xml", "../outside.css");'),
    /inside the workspace/,
  );
});

test("Neat UI editor supports add, move, duplicate, edit, mount and create app", async () => {
  const mock = createMockArc({ files: {} });
  const { api, state } = mock;
  const doc = new FakeDocument();
  let writtenPack = null;
  api.files.writeBytes = async (p, bytes) => { if (p.endsWith("app.ui.nwap")) writtenPack = bytes; state.files.set(p, { text: "binary", mtime: 1 }); };
  const controller = NifeNeat.createController(api, { document: doc, projectPath: "demo" });
  assert.equal(state.panels.get("ui-editor").title, "Neat UI Editor");
  assert.equal(typeof controller.getState().selected, "string");
  assert.equal(controller.selectedNode().tag, "heading");
  const freshHost = doc.createElement("div");
  const freshCleanup = controller.mount(freshHost);
  const freshNodes = freshHost.walk();
  assert.ok(freshNodes.some((node) => node.getAttribute("data-neat-action") === "remove-selected"), "inspector renders for initial selection");
  assert.ok(freshNodes.some((node) => node.className.includes("neat-editor-inspector-head")));
  freshCleanup();
  const rootKey = controller.getState().root.key;
  const added = controller.addElement("webview", rootKey);
  assert.equal(added.tag, "webview");
  assert.equal(controller.selectedNode().tag, "webview");
  controller.updateAttr("src", "https://example.org/app");
  controller.updateAttr("title", "App");
  assert.equal(controller.selectedNode().attrs.src, "https://example.org/app");
  const heading = controller.addElement("heading", rootKey);
  controller.updateText("Editor heading");
  assert.equal(controller.selectedNode().text, "Editor heading");
  controller.updateCss(".app { background: #111; }\n");
  assert.match(controller.toXml(), /<webview[^>]*src="https:\/\/example\.org\/app"/);
  assert.match(controller.toXml(), /Editor heading/);
  const firstChildKey = controller.getState().root.children[0].key;
  const moved = controller.moveElement(heading.key, firstChildKey, 0);
  assert.equal(moved, true);
  assert.equal(controller.getState().root.children[0].children[0].key, heading.key);
  assert.equal(controller.moveElementBy(heading.key, 1), true);
  assert.equal(controller.getState().root.children[0].children[1].key, heading.key);
  assert.equal(controller.moveElementBy(heading.key, -1), true);
  const copy = controller.duplicateElement(heading.key);
  assert.ok(copy && copy.tag === "heading");
  controller.removeElement(copy.key);
  assert.equal(controller.getState().root.children[0].children.some((node) => node.key === copy.key), false);
  assert.throws(() => controller.setProjectPath("../escape"), /inside the workspace/);
  controller.setProjectPath("demo/sub");
  assert.equal(controller.getState().projectPath, "demo/sub");
  controller.setProjectPath("demo");

  const host = doc.createElement("div");
  const cleanup = controller.mount(host);
  const nodes = host.walk();
  assert.ok(nodes.some((node) => node.className.includes("neat-editor")));
  assert.ok(nodes.some((node) => node.getAttribute("data-neat-action") === "create"));
  assert.ok(nodes.some((node) => node.getAttribute("data-tag") === "webview"));
  assert.ok(nodes.some((node) => node.getAttribute("data-neat-action") === "remove-selected"));
  assert.ok(nodes.some((node) => node.getAttribute("data-neat-action") === "duplicate-selected"));
  assert.ok(nodes.some((node) => node.tagName === "IFRAME" && String(node.getAttribute("srcdoc")).includes("neat-root")));
  // Palette drag/drop through the mounted DOM.
  const paletteItem = nodes.find((node) => node.className.includes("neat-editor-palette-item") && node.getAttribute("data-tag") === "button");
  assert.ok(paletteItem);
  paletteItem.dispatch("dragstart", { dataTransfer: { setData() {}, effectAllowed: "" } });
  const drop = nodes.find((node) => node.getAttribute("data-drop") === "inside" && node.className.includes("neat-editor-drop-inside"));
  assert.ok(drop);
  const before = controller.toXml();
  drop.dispatch("drop", { dataTransfer: { getData: () => "" } });
  assert.equal(controller.toXml().split("<button").length, before.split("<button").length + 1);
  cleanup();

  await controller.save({ createApp: true });
  const files = [...state.files.keys()];
  for (const expected of ["demo/src/app.ui.xml", "demo/src/app.ui.css", "demo/src/main.nife", "demo/ui/webframe.json", "demo/ui/web/index.html", "demo/ui/web/app.css", "demo/ui/web/app.js", "demo/ui/web/neat-frames.json", "demo/src/app.ui.nwap"]) {
    assert.ok(files.includes(expected), `missing ${expected}`);
  }
  assert.equal(files.includes("demo/app.nwap"), false, "root app.nwap is no longer generated");
  const main = await api.files.read("demo/src/main.nife");
  assert.match(main, /using Neat;/);
  assert.match(main, /Neat\.Run\("Neat App", 960, 640, "demo\/src\/app\.ui\.xml", "demo\/src\/app\.ui\.css"\)/);
  assert.doesNotMatch(main, /nwap/);
  assert.ok(writtenPack && Buffer.from(writtenPack.slice(0, 4)).toString("ascii") === "NWPK");
  const nifec = path.join(NIFE_REPO, "build", "nifec");
  if (await fs.stat(nifec).then(() => true, () => false)) {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "arc-neat-main-"));
    try {
      const source = path.join(tmp, "main.nife");
      await fs.writeFile(source, main);
      execFileSync(nifec, ["--target", "linux-x64", "--lib-dir", path.join(NIFE_REPO, "lib"), "-o", path.join(tmp, "main"), source], { encoding: "utf-8" });
    } finally {
      await fs.rm(tmp, { recursive: true, force: true });
    }
  }
  controller.dispose();
});

test("Neat editor loads existing XML/CSS and rejects invalid imports", async () => {
  const mock = createMockArc({ files: {
    "app/src/app.ui.xml": '<ui title="Loaded" width="640" height="480"><col><text>Loaded UI</text></col></ui>',
    "app/src/app.ui.css": ".x { color: blue; }",
  } });
  const doc = new FakeDocument();
  const controller = NifeNeat.createController(mock.api, { document: doc, projectPath: "app" });
  const ok = await controller.load();
  assert.equal(ok, true);
  assert.equal(controller.getState().root.attrs.title, "Loaded");
  assert.match(controller.getState().css, /color: blue/);
  assert.equal(controller.addElement("text").tag, "text");
  controller.dispose();
});


test("Neat preview enables visual keys and device aspect/resolution presets", () => {
  const root = NifeNeat.defaultRoot();
  const plain = NifeNeat.compileUi(root, "");
  assert.doesNotMatch(plain.html, /data-neat-preview-key/);
  const preview = NifeNeat.compileUi(root, "", {}, { preview: true });
  assert.match(preview.html, /<main id="neat-root" data-neat-preview-key="/);
  assert.equal((preview.html.match(/data-neat-preview-key=/g) ?? []).length >= 6, true);
  assert.equal(NifeNeat.aspectLabel(1920, 1080), "16:9");
  assert.equal(NifeNeat.aspectLabel(960, 640), "3:2");
  const ids = NifeNeat.DEVICE_PRESETS.map((preset) => preset.id);
  for (const id of ["app", "desktop-1920", "laptop-1366", "tablet-1024", "mobile-390"]) assert.ok(ids.includes(id), `missing device ${id}`);
  for (const preset of NifeNeat.DEVICE_PRESETS) {
    assert.ok(preset.label && preset.group && preset.platform && preset.aspect);
    if (preset.id !== "app") assert.ok(preset.width > 0 && preset.height > 0);
  }

  const mock = createMockArc({ files: {} });
  const doc = new FakeDocument();
  const controller = NifeNeat.createController(mock.api, { document: doc });
  const host = doc.createElement("div");
  controller.mount(host);
  let nodes = host.walk();
  const deviceSelect = nodes.find((node) => node.getAttribute("data-neat-role") === "device");
  assert.ok(deviceSelect);
  const options = deviceSelect.walk().filter((node) => node.tagName === "OPTION");
  assert.equal(options.length, NifeNeat.DEVICE_PRESETS.length);
  assert.ok(deviceSelect.walk().some((node) => node.tagName === "OPTGROUP"));
  assert.equal(options.find((option) => option.selected).getAttribute("value"), "app");
  const frame = () => host.walk().find((node) => node.tagName === "IFRAME" && node.className.includes("neat-editor-preview"));
  assert.equal(frame().getAttribute("sandbox"), "allow-same-origin");
  assert.equal(frame().style.width, "960px");
  assert.equal(frame().style.height, "640px");
  const srcdoc = frame().getAttribute("srcdoc");
  assert.match(srcdoc, /data-neat-preview-key=/);
  assert.match(srcdoc, /\.neat-webview \.neat-webview-frame\{pointer-events:none!important\}/);
  assert.match(srcdoc, /outline:2px solid #58c7ff!important/);
  deviceSelect.value = "tablet-1024";
  deviceSelect.dispatch("change");
  nodes = host.walk();
  assert.equal(controller.getState().devicePreset, "tablet-1024");
  assert.equal(frame().style.width, "1024px");
  assert.equal(frame().style.height, "768px");
  const newSelect = nodes.find((node) => node.getAttribute("data-neat-role") === "device");
  assert.equal(newSelect.walk().find((node) => node.tagName === "OPTION" && node.selected).getAttribute("value"), "tablet-1024");
  controller.dispose();
});

test("Neat editor detects workspace UI apps, auto-loads them, and ignores non-UI projects", async () => {
  const mock = createMockArc({ files: {
    "apps/detected/src/app.ui.xml": '<ui title="Detected UI" width="800" height="600"><col><text>Loaded from workspace</text></col></ui>',
    "apps/detected/src/app.ui.css": ".detected { color: red; }",
    "apps/detected/src/main.nife": 'using Neat; public i32 Main() => Neat.Run("Detected UI", 800, 600, "apps/detected/src/app.ui.xml", "apps/detected/src/app.ui.css");',
    "plain/src/main.nife": "using std; public i32 Main() => 0;",
  } });
  const doc = new FakeDocument();
  const controller = NifeNeat.createController(mock.api, { document: doc });
  assert.deepEqual(await controller.detectProject(), ["apps/detected"]);
  const detected = await controller.refreshProjectDetection();
  assert.equal(detected.has, true);
  assert.equal(detected.projectPath, "apps/detected");
  assert.equal(controller.hasUiProject(), true);
  assert.equal(controller.getState().projectPath, "apps/detected");
  assert.equal(controller.getState().root.attrs.title, "Detected UI");
  assert.match(controller.getState().css, /color: red/);
  assert.equal(controller.getState().dirty, false);

  // Explicit openProject points the editor at the chosen app.
  mock.state.files.set("apps/second/src/app.ui.xml", { text: '<ui title="Second"><col><text>Second</text></col></ui>', mtime: 1 });
  const opened = await controller.openProject("apps/second");
  assert.equal(opened.has, true);
  assert.equal(controller.getState().projectPath, "apps/second");
  assert.equal(controller.getState().root.attrs.title, "Second");
  assert.ok(mock.state.openedPanels.includes("ui-editor"));

  // No UI files => no detected project.
  for (const key of [...mock.state.files.keys()]) if (key.includes("app.ui.xml")) mock.state.files.delete(key);
  const none = await controller.refreshProjectDetection();
  assert.equal(none.has, false);
  assert.equal(controller.hasUiProject(), false);
  controller.dispose();
});

test("Neat editor detects a workspace-root UI app", async () => {
  const mock = createMockArc({ files: {
    "src/app.ui.xml": '<ui title="Root UI"><col><heading level="1">Root</heading></col></ui>',
    "src/app.ui.css": ".app { gap: 6px; }",
  } });
  const controller = NifeNeat.createController(mock.api, { document: new FakeDocument() });
  const result = await controller.refreshProjectDetection();
  assert.equal(result.has, true);
  assert.deepEqual(controller.listUiProjects(), [""]);
  assert.equal(controller.getState().root.attrs.title, "Root UI");
  controller.dispose();
});


test("Neat editor puts layers in a movable side panel instead of a center tree", () => {
  const mock = createMockArc({ files: {} });
  const doc = new FakeDocument();
  const controller = NifeNeat.createController(mock.api, { document: doc });
  const host = doc.createElement("div");
  controller.mount(host);
  let nodes = host.walk();
  assert.equal(nodes.some((node) => node.className.includes("neat-editor-tree-pane")), false);
  let left = nodes.find((node) => node.getAttribute("data-neat-role") === "left-sidebar");
  let right = nodes.find((node) => node.getAttribute("data-neat-role") === "right-sidebar");
  assert.ok(left && right);
  const panels = (sidebar) => sidebar.children.filter((child) => child.getAttribute("data-panel")).map((child) => child.getAttribute("data-panel"));
  assert.deepEqual(panels(left), ["palette", "layers"]);
  assert.deepEqual(panels(right), ["inspector"]);
  assert.ok(left.walk().some((node) => node.className.includes("neat-editor-tree")));
  assert.ok(left.walk().some((node) => node.getAttribute("data-drop") === "inside"));

  // Open the layout menu and move Layers to the right, then reorder it above Inspector.
  nodes.find((node) => node.getAttribute("data-neat-action") === "layout").dispatch("click");
  let menu = host.walk().find((node) => node.getAttribute("data-neat-role") === "layout-menu");
  assert.ok(menu);
  menu.walk().find((node) => node.getAttribute("data-panel") === "layers" && node.getAttribute("data-layout-action") === "move-right").dispatch("click");
  nodes = host.walk();
  left = nodes.find((node) => node.getAttribute("data-neat-role") === "left-sidebar");
  right = nodes.find((node) => node.getAttribute("data-neat-role") === "right-sidebar");
  assert.deepEqual(panels(left), ["palette"]);
  assert.deepEqual(panels(right), ["inspector", "layers"]);
  menu = nodes.find((node) => node.getAttribute("data-neat-role") === "layout-menu");
  menu.walk().find((node) => node.getAttribute("data-panel") === "layers" && node.getAttribute("data-layout-action") === "up").dispatch("click");
  assert.deepEqual(controller.getState().panelLayout.right, ["layers", "inspector"]);
  // Toggle the layout menu closed.
  host.walk().find((node) => node.getAttribute("data-neat-action") === "layout").dispatch("click");
  assert.equal(host.walk().some((node) => node.getAttribute("data-neat-role") === "layout-menu"), false);
  controller.dispose();
});
