const NifeNeat = (() => {
  "use strict";

  const PALETTE = [
    { tag: "row", label: "Row", group: "Layout", container: true },
    { tag: "col", label: "Column", group: "Layout", container: true },
    { tag: "grid", label: "Grid", group: "Layout", container: true },
    { tag: "panel", label: "Panel", group: "Layout", container: true },
    { tag: "card", label: "Card", group: "Layout", container: true },
    { tag: "scroll", label: "Scroll", group: "Layout", container: true },
    { tag: "heading", label: "Heading", group: "Text" },
    { tag: "text", label: "Text", group: "Text" },
    { tag: "label", label: "Label", group: "Text" },
    { tag: "badge", label: "Badge", group: "Text" },
    { tag: "button", label: "Button", group: "Controls" },
    { tag: "input", label: "Input", group: "Controls" },
    { tag: "textarea", label: "Text area", group: "Controls" },
    { tag: "checkbox", label: "Checkbox", group: "Controls" },
    { tag: "select", label: "Select", group: "Controls" },
    { tag: "slider", label: "Slider", group: "Controls" },
    { tag: "progress", label: "Progress", group: "Controls" },
    { tag: "image", label: "Image", group: "Media" },
    { tag: "divider", label: "Divider", group: "Media" },
    { tag: "spacer", label: "Spacer", group: "Media" },
    { tag: "webview", label: "WebFrame", group: "Media" },
  ];
  const PALETTE_BY_TAG = Object.fromEntries(PALETTE.map((entry) => [entry.tag, entry]));
  // Preview device presets. `platform` leaves room for future iOS/Android-specific
  // device groups; adding a preset only requires another entry here.
  const DEVICE_PRESETS = [
    { id: "app", label: "App canvas", group: "App", aspect: "auto", width: null, height: null, platform: "app" },
    { id: "desktop-1920", label: "Desktop FHD", group: "Desktop", aspect: "16:9", width: 1920, height: 1080, platform: "desktop" },
    { id: "desktop-2560", label: "Desktop QHD", group: "Desktop", aspect: "16:9", width: 2560, height: 1440, platform: "desktop" },
    { id: "desktop-1440", label: "Desktop 16:10", group: "Desktop", aspect: "16:10", width: 1440, height: 900, platform: "desktop" },
    { id: "desktop-1280", label: "Desktop WXGA", group: "Desktop", aspect: "16:10", width: 1280, height: 800, platform: "desktop" },
    { id: "laptop-1366", label: "Laptop HD", group: "Laptop", aspect: "16:9", width: 1366, height: 768, platform: "desktop" },
    { id: "laptop-1280", label: "Laptop 720p", group: "Laptop", aspect: "16:9", width: 1280, height: 720, platform: "desktop" },
    { id: "tablet-1024", label: "Tablet landscape", group: "Tablet", aspect: "4:3", width: 1024, height: 768, platform: "tablet" },
    { id: "tablet-768", label: "Tablet portrait", group: "Tablet", aspect: "3:4", width: 768, height: 1024, platform: "tablet" },
    { id: "mobile-390", label: "Phone portrait", group: "Mobile", aspect: "19.5:9", width: 390, height: 844, platform: "mobile" },
    { id: "mobile-360", label: "Phone compact", group: "Mobile", aspect: "9:20", width: 360, height: 800, platform: "mobile" },
    { id: "mobile-landscape", label: "Phone landscape", group: "Mobile", aspect: "19.5:9", width: 844, height: 390, platform: "mobile" },
  ];
  const DEVICE_PRESETS_BY_ID = Object.fromEntries(DEVICE_PRESETS.map((entry) => [entry.id, entry]));
  function aspectLabel(width, height) {
    const w = Math.round(Math.abs(Number(width) || 0));
    const h = Math.round(Math.abs(Number(height) || 0));
    if (!w || !h) return "auto";
    const gcd = (a, b) => b ? gcd(b, a % b) : a;
    const divisor = gcd(w, h) || 1;
    return `${w / divisor}:${h / divisor}`;
  }
  const ALLOWED_ATTRS = {
    row: new Set(["id", "class", "aria-label"]), col: new Set(["id", "class", "aria-label"]),
    panel: new Set(["id", "class", "aria-label"]), card: new Set(["id", "class", "aria-label"]),
    scroll: new Set(["id", "class", "aria-label"]), grid: new Set(["id", "class", "aria-label", "cols"]),
    spacer: new Set(["id", "class", "aria-label"]), divider: new Set(["id", "class", "aria-label"]),
    text: new Set(["id", "class", "aria-label", "muted"]), label: new Set(["id", "class", "aria-label", "muted"]),
    badge: new Set(["id", "class", "aria-label", "muted"]), heading: new Set(["id", "class", "aria-label", "level"]),
    button: new Set(["id", "class", "aria-label", "action", "kind", "disabled"]),
    input: new Set(["id", "class", "aria-label", "type", "name", "value", "placeholder", "min", "max", "step", "disabled", "readonly", "required", "events"]),
    textarea: new Set(["id", "class", "aria-label", "name", "placeholder", "rows", "cols", "value", "disabled", "readonly", "events"]),
    checkbox: new Set(["id", "class", "aria-label", "name", "value", "checked", "disabled", "events"]),
    select: new Set(["id", "class", "aria-label", "name", "disabled", "events"]),
    option: new Set(["value", "selected"]),
    slider: new Set(["id", "class", "aria-label", "name", "min", "max", "step", "value", "events"]),
    progress: new Set(["id", "class", "aria-label", "value", "max"]),
    image: new Set(["id", "class", "aria-label", "src", "alt"]),
    webview: new Set(["id", "class", "aria-label", "src", "title", "toolbar", "sandbox"]),
  };
  const CONTAINERS = new Set(["ui", "row", "col", "grid", "panel", "card", "scroll", "select"]);
  const ALLOWED_TAGS = new Set(["ui", "row", "col", "grid", "panel", "card", "scroll", "spacer", "divider",
    "text", "label", "heading", "badge", "button", "input", "textarea", "checkbox", "select", "option",
    "slider", "progress", "image", "webview", "webframe"]);
  const VOID_TAGS = new Set(["input", "slider", "progress", "image", "webview", "webframe", "spacer", "divider"]);
  const TEXT_TAGS = new Set(["text", "label", "heading", "badge", "button", "checkbox", "option", "textarea"]);
  const BAD_CSS = /@import|<\/style|javascript:|expression\s*\(/i;
  const REMOTE_CSS_URL = /url\(\s*['"]?(?:https?:)?\/\//i;
  const ASSET_RE = /^[A-Za-z0-9_][A-Za-z0-9_.-]*(\/[A-Za-z0-9_][A-Za-z0-9_.-]*)*$/;

  const BASE_CSS = `:root {
  color-scheme: light dark;
  --neat-bg: #f5f6f8;
  --neat-surface: #ffffff;
  --neat-surface-2: #eef1f5;
  --neat-text: #17202b;
  --neat-muted: #5c6b7a;
  --neat-border: #d5dbe3;
  --neat-accent: #2f6feb;
  --neat-accent-text: #ffffff;
  --neat-danger: #c93a3a;
  --neat-radius: 10px;
  --neat-gap: 12px;
  --neat-pad: 16px;
  --neat-font: system-ui, -apple-system, "Segoe UI", Roboto, Ubuntu, sans-serif;
}
@media (prefers-color-scheme: dark) {
  :root {
    --neat-bg: #151920;
    --neat-surface: #1e242e;
    --neat-surface-2: #27303c;
    --neat-text: #eef2f7;
    --neat-muted: #a5b2c2;
    --neat-border: #354151;
    --neat-accent: #6b9bff;
  }
}
.neat-theme-light { --neat-bg:#f5f6f8; --neat-surface:#ffffff; --neat-surface-2:#eef1f5; --neat-text:#17202b; --neat-muted:#5c6b7a; --neat-border:#d5dbe3; --neat-accent:#2f6feb; }
.neat-theme-dark { --neat-bg:#151920; --neat-surface:#1e242e; --neat-surface-2:#27303c; --neat-text:#eef2f7; --neat-muted:#a5b2c2; --neat-border:#354151; --neat-accent:#6b9bff; }
* { box-sizing: border-box; }
html, body { margin: 0; min-height: 100%; font-family: var(--neat-font); background: var(--neat-bg); color: var(--neat-text); }
.neat-root { min-height: 100vh; padding: var(--neat-pad); display: flex; flex-direction: column; gap: var(--neat-gap); background: var(--neat-bg); color: var(--neat-text); }
.neat-row { display: flex; flex-direction: row; gap: var(--neat-gap); align-items: stretch; }
.neat-col { display: flex; flex-direction: column; gap: var(--neat-gap); flex: 1; min-width: 0; }
.neat-panel { background: var(--neat-surface); border: 1px solid var(--neat-border); border-radius: var(--neat-radius); padding: var(--neat-pad); display: flex; flex-direction: column; gap: var(--neat-gap); }
.neat-scroll { overflow: auto; flex: 1; min-height: 0; }
.neat-spacer { flex: 1 1 auto; min-height: 8px; min-width: 8px; }
.neat-divider { border: 0; border-top: 1px solid var(--neat-border); width: 100%; margin: 0; }
.neat-grid { display: grid; gap: var(--neat-gap); grid-template-columns: repeat(2, minmax(0, 1fr)); }
.neat-grid[data-cols="1"] { grid-template-columns: repeat(1, minmax(0, 1fr)); }
.neat-grid[data-cols="2"] { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.neat-grid[data-cols="3"] { grid-template-columns: repeat(3, minmax(0, 1fr)); }
.neat-grid[data-cols="4"] { grid-template-columns: repeat(4, minmax(0, 1fr)); }
.neat-grid[data-cols="5"] { grid-template-columns: repeat(5, minmax(0, 1fr)); }
.neat-grid[data-cols="6"] { grid-template-columns: repeat(6, minmax(0, 1fr)); }
.neat-grid[data-cols="7"] { grid-template-columns: repeat(7, minmax(0, 1fr)); }
.neat-grid[data-cols="8"] { grid-template-columns: repeat(8, minmax(0, 1fr)); }
.neat-heading { margin: 0; line-height: 1.2; }
.neat-text, .neat-label { line-height: 1.45; }
.neat-muted { color: var(--neat-muted); }
.neat-badge { display: inline-flex; align-items: center; padding: 2px 8px; border-radius: 999px; background: var(--neat-surface-2); color: var(--neat-muted); font-size: 12px; align-self: flex-start; }
.neat-button { appearance: none; border: 1px solid var(--neat-border); background: var(--neat-surface-2); color: var(--neat-text); border-radius: 8px; padding: 9px 14px; font: inherit; cursor: pointer; align-self: flex-start; }
.neat-button:hover { border-color: var(--neat-accent); }
.neat-button:focus-visible, .neat-input:focus-visible, .neat-check input:focus-visible { outline: 2px solid var(--neat-accent); outline-offset: 2px; }
.neat-button:disabled { opacity: .55; cursor: default; }
.neat-button-primary { background: var(--neat-accent); border-color: var(--neat-accent); color: var(--neat-accent-text); }
.neat-button-ghost { background: transparent; }
.neat-button-danger { background: var(--neat-danger); border-color: var(--neat-danger); color: #fff; }
.neat-input { width: 100%; border: 1px solid var(--neat-border); border-radius: 8px; padding: 9px 11px; background: var(--neat-surface); color: var(--neat-text); font: inherit; }
.neat-textarea { min-height: 92px; resize: vertical; }
.neat-select { width: 100%; }
.neat-range { width: 100%; accent-color: var(--neat-accent); }
.neat-progress { width: 100%; height: 10px; accent-color: var(--neat-accent); }
.neat-image { max-width: 100%; height: auto; border-radius: 8px; display: block; }
.neat-check { display: inline-flex; align-items: center; gap: 8px; cursor: pointer; }
.neat-webview { display: flex; flex-direction: column; min-height: 240px; flex: 1 1 auto; border: 1px solid var(--neat-border); border-radius: var(--neat-radius); overflow: hidden; background: var(--neat-surface); }
.neat-webview-bar { display: flex; align-items: center; gap: 8px; padding: 6px 10px; background: var(--neat-surface-2); border-bottom: 1px solid var(--neat-border); font-size: 13px; color: var(--neat-muted); }
.neat-webview-title { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.neat-webview-reload { border: 1px solid var(--neat-border); background: var(--neat-surface); color: var(--neat-text); border-radius: 6px; padding: 2px 8px; cursor: pointer; font: inherit; }
.neat-webview-frame { border: 0; width: 100%; flex: 1 1 auto; min-height: 240px; background: #fff; }
[hidden] { display: none !important; }`;

  const RUNTIME_JS = `(function () {
  "use strict";
  const version = 1;
  const send = (message) => {
    const text = JSON.stringify(message);
    if (window.nife && typeof window.nife.send === "function") {
      try { window.nife.send(text); } catch (error) {}
    }
    return text;
  };
  const byId = (id) => {
    if (!id) return null;
    const all = document.querySelectorAll("[data-neat-id]");
    for (const node of all) if (node.getAttribute("data-neat-id") === id) return node;
    return null;
  };
  const valueOf = (node) => {
    if (!node) return "";
    if (node.type === "checkbox") return Boolean(node.checked);
    if (node.tagName === "SELECT" || node.tagName === "INPUT" || node.tagName === "TEXTAREA") return String(node.value);
    return String(node.textContent || "");
  };
  const emit = (node, event) => {
    if (!node) return;
    send({
      neat: "event",
      event,
      id: node.getAttribute("data-neat-id") || node.getAttribute("id") || "",
      action: node.getAttribute("data-neat-action") || "",
      name: node.getAttribute("data-neat-name") || node.getAttribute("name") || "",
      value: valueOf(node),
    });
  };
  const init = () => {
    const root = document.getElementById("neat-root") || document.body;
    root.addEventListener("click", (event) => {
      const target = event.target && event.target.closest ? event.target.closest("[data-neat-event]") : null;
      if (!target || !root.contains(target)) return;
      if (target.hasAttribute("disabled")) return;
      if (target.getAttribute("data-neat-webview-reload") !== null) {
        const frame = target.closest(".neat-webview")?.querySelector("iframe");
        if (frame) { const src = frame.getAttribute("src") || "about:blank"; frame.setAttribute("src", src); }
        return;
      }
      if ((target.getAttribute("data-neat-event") || "").split(/\\s+/).includes("click")) {
        emit(target, "click");
        if (target.getAttribute("data-neat-action") === "close") {
          try { window.close(); } catch (error) {}
        }
      }
    });
    root.addEventListener("input", (event) => {
      const target = event.target;
      if (target && (target.getAttribute("data-neat-event") || "").split(/\\s+/).includes("input")) emit(target, "input");
    });
    root.addEventListener("change", (event) => {
      const target = event.target;
      if (target && (target.getAttribute("data-neat-event") || "").split(/\\s+/).includes("change")) emit(target, "change");
    });
    const previous = window.nife && typeof window.nife.onmessage === "function" ? window.nife.onmessage : null;
    const onMessage = (text) => {
      let message;
      try { message = JSON.parse(String(text)); } catch (error) { if (previous) previous(text); return; }
      if (!message || typeof message !== "object") return;
      const node = byId(message.id);
      if (message.neat === "update") {
        if (node) node.textContent = message.text == null ? "" : String(message.text);
      } else if (message.neat === "value") {
        if (node) {
          if (typeof message.checked === "boolean" && "checked" in node) node.checked = message.checked;
          if (typeof message.disabled === "boolean") node.disabled = message.disabled;
          if (message.value !== undefined) node.value = String(message.value);
        }
      } else if (message.neat === "class") {
        if (node && node.classList) {
          const valid = /^[A-Za-z_][A-Za-z0-9_-]*$/;
          for (const name of Array.isArray(message.add) ? message.add : []) {
            if (valid.test(String(name))) node.classList.add(String(name));
          }
          for (const name of Array.isArray(message.remove) ? message.remove : []) {
            if (valid.test(String(name))) node.classList.remove(String(name));
          }
        }
      } else if (message.neat === "visible") {
        if (node) { if (message.visible === false) node.setAttribute("hidden", ""); else node.removeAttribute("hidden"); }
      } else if (message.neat === "navigate") {
        const target = node && node.tagName === "IFRAME"
          ? node
          : (node && typeof node.querySelector === "function" ? node.querySelector("iframe") : null);
        if (target && typeof message.src === "string" && /^(https?:|data:|[A-Za-z0-9._/-]+$)/.test(message.src)) {
          target.setAttribute("src", message.src);
        }
      } else if (previous) {
        previous(text);
      }
    };
    if (window.nife) window.nife.onmessage = onMessage;
    document.querySelectorAll(".neat-webview-frame").forEach((frame) => {
      frame.addEventListener("load", () => {
        const shell = frame.closest(".neat-webview");
        send({
          neat: "webview",
          event: "loaded",
          id: shell ? (shell.getAttribute("data-neat-id") || "") : "",
          src: frame.getAttribute("src") || "",
        });
      });
    });
    send({ neat: "ready", version: 1 });
  };
  window.neat = { version, send, emit: (type, id, value) => send({ neat: "event", event: type, id, action: "", name: "", value }) };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();`;

  let keyCounter = 0;
  const nextKey = () => `n${++keyCounter}`;
  const esc = (value) => String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");
  const unesc = (value) => String(value ?? "").replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&quot;", '"').replaceAll("&#39;", "'").replaceAll("&apos;", "'").replaceAll("&amp;", "&");
  const validName = /^[A-Za-z_][A-Za-z0-9_.-]*$/;
  const validClass = /^[A-Za-z_][A-Za-z0-9_-]*$/;

  function makeNode(tag, attrs = {}, text = "", children = []) {
    return { tag, attrs: { ...attrs }, text: String(text ?? ""), children, key: nextKey() };
  }

  function defaultElement(tag) {
    switch (tag) {
      case "heading": return makeNode("heading", { level: "1" }, "Heading");
      case "text": return makeNode("text", {}, "Text");
      case "label": return makeNode("label", {}, "Label");
      case "card": return makeNode("card", {});
      case "badge": return makeNode("badge", {}, "Badge");
      case "button": return makeNode("button", { id: "button", action: "click", kind: "primary" }, "Button");
      case "input": return makeNode("input", { name: "input", placeholder: "Enter text" }, "");
      case "textarea": return makeNode("textarea", { name: "notes", placeholder: "Write something…", rows: "4" }, "");
      case "checkbox": return makeNode("checkbox", { name: "checkbox", checked: "false" }, "Checkbox");
      case "select": return makeNode("select", { name: "select" }, "", [makeNode("option", { value: "one" }, "One"), makeNode("option", { value: "two" }, "Two")]);
      case "option": return makeNode("option", { value: "value" }, "Option");
      case "slider": return makeNode("slider", { name: "slider", min: "0", max: "100", step: "1", value: "50" }, "");
      case "progress": return makeNode("progress", { value: "50", max: "100" }, "");
      case "image": return makeNode("image", { src: "assets/image.png", alt: "Image" }, "");
      case "grid": return makeNode("grid", { cols: "2" });
      case "webview": return makeNode("webview", { id: "webview", src: "https://example.com", title: "WebFrame", toolbar: "true" }, "");
      default: return makeNode(tag);
    }
  }

  function defaultRoot() {
    const root = makeNode("ui", { title: "Neat App", name: "Neat App", width: "960", height: "640", theme: "auto" });
    root.children = [
      makeNode("col", { class: "app" }, "", [
        makeNode("heading", { level: "1" }, "Neat UI"),
        makeNode("text", { muted: "true" }, "Drag elements from the palette and style them with CSS."),
        makeNode("row", {}, "", [
          makeNode("button", { id: "run", action: "run", kind: "primary" }, "Run"),
          makeNode("button", { action: "close", kind: "ghost" }, "Close"),
        ]),
        makeNode("webview", { id: "web", src: "https://example.com", title: "WebFrame", toolbar: "true" }, ""),
      ]),
    ];
    return root;
  }

  function parseXml(xmlText) {
    const source = String(xmlText ?? "");
    let pos = 0;
    function fail(message) { throw new Error(`XML: ${message} at offset ${pos}`); }
    function decode(text) { return unesc(text); }
    function skipMisc() {
      for (;;) {
        while (pos < source.length && /\s/.test(source[pos])) pos += 1;
        if (source.startsWith("<!--", pos)) {
          const end = source.indexOf("-->", pos + 4);
          if (end < 0) fail("unterminated comment");
          pos = end + 3;
        } else if (source.startsWith("<?", pos)) {
          const end = source.indexOf("?>", pos + 2);
          if (end < 0) fail("unterminated processing instruction");
          pos = end + 2;
        } else if (source.startsWith("<!DOCTYPE", pos) || source.startsWith("<!doctype", pos)) {
          const end = source.indexOf(">", pos);
          if (end < 0) fail("unterminated declaration");
          pos = end + 1;
        } else break;
      }
    }
    function readName() {
      const match = /^[A-Za-z_][A-Za-z0-9_.:-]*/.exec(source.slice(pos));
      if (!match) fail("expected name");
      pos += match[0].length;
      return match[0];
    }
    function parseElement() {
      if (source[pos] !== "<") fail("expected '<'");
      pos += 1;
      const tag = readName();
      const attrs = {};
      while (pos < source.length) {
        while (pos < source.length && /\s/.test(source[pos])) pos += 1;
        if (source.startsWith("/>", pos)) { pos += 2; return makeNode(tag, attrs); }
        if (source[pos] === ">") { pos += 1; break; }
        const name = readName();
        while (pos < source.length && /\s/.test(source[pos])) pos += 1;
        if (source[pos] !== "=") fail(`expected '=' after ${name}`);
        pos += 1;
        while (pos < source.length && /\s/.test(source[pos])) pos += 1;
        const quote = source[pos];
        if (quote !== '"' && quote !== "'") fail("expected quoted attribute");
        pos += 1;
        const end = source.indexOf(quote, pos);
        if (end < 0) fail("unterminated attribute");
        const value = decode(source.slice(pos, end));
        if (Object.hasOwn(attrs, name)) fail(`duplicate attribute ${name}`);
        attrs[name] = value;
        pos = end + 1;
      }
      const children = [];
      let text = "";
      while (pos < source.length) {
        if (source.startsWith("</", pos)) {
          pos += 2;
          const closeTag = readName();
          while (pos < source.length && /\s/.test(source[pos])) pos += 1;
          if (source[pos] !== ">") fail("expected '>'");
          pos += 1;
          if (closeTag !== tag) fail(`mismatched </${closeTag}> for <${tag}>`);
          return makeNode(tag, attrs, text, children);
        }
        if (source.startsWith("<!--", pos)) {
          const end = source.indexOf("-->", pos + 4);
          if (end < 0) fail("unterminated comment");
          pos = end + 3;
          continue;
        }
        if (source[pos] === "<") { children.push(parseElement()); continue; }
        const next = source.indexOf("<", pos);
        const chunk = next < 0 ? source.slice(pos) : source.slice(pos, next);
        pos = next < 0 ? source.length : next;
        text += decode(chunk);
      }
      fail(`unterminated <${tag}>`);
    }
    skipMisc();
    const root = parseElement();
    skipMisc();
    if (pos !== source.length) fail("trailing content");
    if (root.tag !== "ui") throw new Error("XML: root element must be <ui>");
    return root;
  }

  function serializeXml(node, indent = 0) {
    const pad = "  ".repeat(indent);
    const attrs = Object.entries(node.attrs || {})
      .filter(([, value]) => value !== undefined && value !== null && value !== "")
      .map(([name, value]) => ` ${name}="${esc(value)}"`).join("");
    const tag = node.tag === "webframe" ? "webview" : node.tag;
    if (VOID_TAGS.has(tag) && tag !== "progress" && !node.children.length && !String(node.text || "").trim()) {
      return `${pad}<${tag}${attrs} />`;
    }
    if (TEXT_TAGS.has(tag) && !node.children.length) {
      return `${pad}<${tag}${attrs}>${esc(node.text || "")}</${tag}>`;
    }
    if (!node.children.length) return `${pad}<${tag}${attrs} />`;
    const lines = node.children.map((child) => serializeXml(child, indent + 1)).join("\n");
    return `${pad}<${tag}${attrs}>\n${lines}\n${pad}</${tag}>`;
  }

  function classTokens(value) {
    const out = [];
    for (const token of String(value || "").split(/\s+/)) {
      if (!token) continue;
      if (!validClass.test(token)) throw new Error(`invalid CSS class '${token}'`);
      if (!out.includes(token)) out.push(token);
    }
    return out;
  }
  function parseBoolAttr(value, name) {
    if (value === undefined || value === null) return false;
    const low = String(value).trim().toLowerCase();
    if (["true", "1", "yes", "on", ""].includes(low)) return true;
    if (["false", "0", "no", "off"].includes(low)) return false;
    throw new Error(`attribute '${name}' must be true or false`);
  }
  function parseIntAttr(value, name, lo, hi, fallback) {
    if (value === undefined || value === null) return fallback;
    const text = String(value).trim();
    if (!/^[+-]?\d+$/.test(text)) throw new Error(`attribute '${name}' must be an integer`);
    const number = Number.parseInt(text, 10);
    if (number < lo || number > hi) throw new Error(`attribute '${name}' must be between ${lo} and ${hi}`);
    return number;
  }
  function validateAttrs(tag, attrs, allowed) {
    const unknown = Object.keys(attrs).filter((name) => !allowed.has(name));
    if (unknown.length) throw new Error(`unsupported <${tag}> attribute(s): ${unknown.sort().join(", ")}`);
  }
  function safeAsset(value, label, allowUrl = false) {
    if (value === undefined || value === null) return "";
    const text = String(value).trim();
    if (!text) return "";
    if (allowUrl && /^[A-Za-z][A-Za-z0-9+.-]*:/.test(text)) {
      if (!/^https?:\/\//i.test(text)) throw new Error(`attribute '${label}' only allows http(s) URLs or local paths`);
      return text;
    }
    if (text.includes("\\") || text.startsWith("/") || text.split("/").includes("..") || /[\x00-\x1f\x7f]/.test(text) || !ASSET_RE.test(text)) {
      throw new Error(`unsafe or invalid path in attribute '${label}'`);
    }
    return text;
  }

  function renderElement(node, seenIds, counter, preview = false) {
    const originalTag = node.tag;
    const tag = originalTag === "webframe" ? "webview" : originalTag;
    if (tag === "option") throw new Error("<option> is only valid inside <select>");
    if (!ALLOWED_TAGS.has(originalTag) || originalTag === "ui") throw new Error(`unsupported element <${originalTag}>`);
    const attrs = node.attrs || {};
    if (Object.hasOwn(attrs, "style")) throw new Error("style attributes are not supported; use CSS");
    validateAttrs(originalTag, attrs, ALLOWED_ATTRS[tag] || ALLOWED_ATTRS.webview);
    let id = "";
    if (attrs.id !== undefined && attrs.id !== "") {
      id = String(attrs.id);
      if (!validName.test(id)) throw new Error(`invalid id '${id}'`);
      if (seenIds.has(id)) throw new Error(`duplicate id '${id}'`);
      seenIds.add(id);
    }
    const eventId = id || `neat-${++counter.value}`;
    const children = node.children || [];
    const rawText = String(node.text || "");
    const text = rawText.trim();
    const classes = [`neat-${tag}`, ...classTokens(attrs.class)];
    const common = (extraClasses = [], more = {}) => {
      const all = [...classes];
      for (const name of extraClasses) if (!all.includes(name)) all.push(name);
      const parts = [`data-neat-id="${esc(eventId)}"`];
      if (preview && node.key) parts.push(`data-neat-preview-key="${esc(node.key)}"`);
      parts.push(`class="${esc(all.join(" "))}"`);
      if (id) parts.push(`id="${esc(id)}"`);
      for (const [key, value] of Object.entries(more)) {
        if (value !== undefined && value !== null && value !== false) parts.push(`${key}="${esc(value)}"`);
      }
      if (attrs["aria-label"] !== undefined && !Object.hasOwn(more, "aria-label")) {
        parts.push(`aria-label="${esc(attrs["aria-label"])}"`);
      }
      return parts.join(" ");
    };
    const plainText = () => esc(text);
    const renderChildren = () => children.map((child) => renderElement(child, seenIds, counter, preview)).join("\n");

    if (["row", "col", "panel", "card", "scroll"].includes(tag)) {
      if (text) throw new Error(`<${tag}> cannot contain loose text`);
      return `<div ${common()}>${renderChildren()}</div>`;
    }
    if (tag === "grid") {
      if (text) throw new Error("<grid> cannot contain loose text");
      const cols = parseIntAttr(attrs.cols, "cols", 1, 8, 2);
      return `<div ${common([], { "data-cols": cols })}>${renderChildren()}</div>`;
    }
    if (tag === "spacer") {
      if (children.length || text) throw new Error("<spacer> cannot have content");
      return `<div ${common()}></div>`;
    }
    if (tag === "divider") {
      if (children.length || text) throw new Error("<divider> cannot have content");
      return `<hr ${common()}>`;
    }
    if (["text", "label", "heading", "badge", "button"].includes(tag)) {
      if (children.length) throw new Error(`<${tag}> cannot contain child elements`);
      if (tag === "button") {
        const action = attrs.action !== undefined ? String(attrs.action) : "click";
        if (!/^[A-Za-z0-9_.:-]*$/.test(action)) throw new Error("invalid button action");
        const kind = String(attrs.kind ?? "").trim().toLowerCase();
        const extra = [];
        if (kind) {
          if (!["primary", "secondary", "ghost", "danger"].includes(kind)) throw new Error("button kind must be primary, secondary, ghost, or danger");
          extra.push(`neat-button-${kind}`);
        }
        const disabled = parseBoolAttr(attrs.disabled, "disabled");
        return `<button ${common(extra, { type: "button", "data-neat-event": "click", "data-neat-action": action, disabled: disabled ? "disabled" : undefined })}>${plainText()}</button>`;
      }
      if (tag === "heading") {
        const level = parseIntAttr(attrs.level, "level", 1, 6, 2);
        return `<h${level} ${common(level !== 2 ? [`neat-heading-${level}`] : [])}>${plainText()}</h${level}>`;
      }
      const muted = parseBoolAttr(attrs.muted, "muted");
      const htmlTag = tag === "label" ? "label" : "span";
      return `<${htmlTag} ${common(muted ? ["neat-muted"] : [])}>${plainText()}</${htmlTag}>`;
    }
    if (tag === "input") {
      if (children.length) throw new Error("<input> cannot contain child elements");
      validateAttrs("input", attrs, new Set(["id", "class", "type", "name", "value", "placeholder", "min", "max", "step", "disabled", "readonly", "required", "events", "aria-label"]));
      const type = String(attrs.type ?? "text").trim().toLowerCase();
      if (!["text", "password", "email", "number", "search", "url", "tel"].includes(type)) throw new Error("unsupported input type");
      return `<input ${common([], {
        type,
        name: attrs.name,
        value: attrs.value,
        placeholder: attrs.placeholder,
        min: attrs.min,
        max: attrs.max,
        step: attrs.step,
        "data-neat-event": attrs.events !== undefined ? attrs.events : "input change",
        "data-neat-name": attrs.name,
        disabled: parseBoolAttr(attrs.disabled, "disabled") ? "disabled" : undefined,
        readonly: parseBoolAttr(attrs.readonly, "readonly") ? "readonly" : undefined,
        required: parseBoolAttr(attrs.required, "required") ? "required" : undefined,
      })}>`;
    }
    if (tag === "textarea") {
      if (children.length) throw new Error("<textarea> cannot contain child elements");
      validateAttrs("textarea", attrs, new Set(["id", "class", "name", "placeholder", "rows", "cols", "disabled", "readonly", "events", "aria-label", "value"]));
      const value = attrs.value !== undefined ? String(attrs.value) : rawText;
      return `<textarea ${common(["neat-textarea"], {
        name: attrs.name,
        placeholder: attrs.placeholder,
        rows: attrs.rows,
        cols: attrs.cols,
        "data-neat-event": attrs.events !== undefined ? attrs.events : "input change",
        "data-neat-name": attrs.name,
        disabled: parseBoolAttr(attrs.disabled, "disabled") ? "disabled" : undefined,
        readonly: parseBoolAttr(attrs.readonly, "readonly") ? "readonly" : undefined,
      })}>${esc(value)}</textarea>`;
    }
    if (tag === "checkbox") {
      if (children.length) throw new Error("<checkbox> cannot contain child elements");
      validateAttrs("checkbox", attrs, new Set(["id", "class", "name", "value", "checked", "disabled", "events", "aria-label"]));
      const more = {
        id: id || undefined,
        type: "checkbox",
        name: attrs.name,
        value: attrs.value !== undefined ? attrs.value : "on",
        checked: parseBoolAttr(attrs.checked, "checked") ? "checked" : undefined,
        disabled: parseBoolAttr(attrs.disabled, "disabled") ? "disabled" : undefined,
        "data-neat-event": attrs.events !== undefined ? attrs.events : "change",
        "data-neat-name": attrs.name,
        "aria-label": attrs["aria-label"],
      };
      const inner = Object.entries(more)
        .filter(([, value]) => value !== undefined && value !== null && value !== false)
        .map(([key, value]) => `${key}="${esc(value)}"`).join(" ");
      const previewAttr = preview && node.key ? ` data-neat-preview-key="${esc(node.key)}"` : "";
      return `<label class="neat-check"${previewAttr}><input data-neat-id="${esc(eventId)}" class="neat-input" ${inner}><span>${plainText()}</span></label>`;
    }
    if (tag === "select") {
      if (text) throw new Error("<select> cannot contain loose text");
      validateAttrs("select", attrs, new Set(["id", "class", "name", "disabled", "events", "aria-label"]));
      const options = children.map((child) => {
        if (child.tag !== "option") throw new Error("<select> only accepts <option> children");
        if ((child.children || []).length) throw new Error("<option> cannot contain child elements");
        const childAttrs = child.attrs || {};
        if (Object.hasOwn(childAttrs, "style")) throw new Error("style attributes are not supported; use CSS");
        validateAttrs("option", childAttrs, ALLOWED_ATTRS.option);
        const childText = String(child.text || "").trim();
        const value = childAttrs.value !== undefined ? childAttrs.value : childText;
        const selected = parseBoolAttr(childAttrs.selected, "selected") ? " selected" : "";
        return `<option value="${esc(value)}"${selected}>${esc(childText)}</option>`;
      }).join("");
      return `<select ${common(["neat-select"], {
        name: attrs.name,
        disabled: parseBoolAttr(attrs.disabled, "disabled") ? "disabled" : undefined,
        "data-neat-event": attrs.events !== undefined ? attrs.events : "change",
        "data-neat-name": attrs.name,
      })}>${options}</select>`;
    }
    if (tag === "slider") {
      if (children.length) throw new Error("<slider> cannot contain child elements");
      validateAttrs("slider", attrs, new Set(["id", "class", "name", "min", "max", "step", "value", "events", "aria-label"]));
      const min = attrs.min !== undefined ? attrs.min : "0";
      return `<input ${common(["neat-range"], {
        type: "range",
        name: attrs.name,
        min,
        max: attrs.max !== undefined ? attrs.max : "100",
        step: attrs.step !== undefined ? attrs.step : "1",
        value: attrs.value !== undefined ? attrs.value : min,
        "data-neat-event": attrs.events !== undefined ? attrs.events : "input change",
        "data-neat-name": attrs.name,
      })}>`;
    }
    if (tag === "progress") {
      if (children.length || text) throw new Error("<progress> cannot have content");
      return `<progress ${common([], {
        value: attrs.value !== undefined ? attrs.value : "0",
        max: attrs.max !== undefined ? attrs.max : "100",
      })}></progress>`;
    }
    if (tag === "image") {
      if (children.length) throw new Error("<image> cannot contain child elements");
      const src = safeAsset(attrs.src, "src", false);
      if (!src) throw new Error("<image> requires src");
      return `<img ${common([], { src, alt: attrs.alt !== undefined ? attrs.alt : "" })}>`;
    }
    if (tag === "webview") {
      if (children.length) throw new Error("<webview> cannot contain child elements");
      validateAttrs(originalTag, attrs, new Set(["id", "class", "src", "title", "toolbar", "sandbox", "aria-label"]));
      const rawSrc = attrs.src !== undefined ? String(attrs.src) : "";
      let src = "";
      if (rawSrc.trim()) {
        const trimmed = rawSrc.trim();
        if (/^[A-Za-z][A-Za-z0-9+.-]*:/.test(trimmed)) {
          if (!/^https?:\/\//i.test(trimmed)) throw new Error("webview src only allows http(s) URLs or local asset paths");
          src = trimmed;
        } else {
          src = safeAsset(trimmed, "src", false);
        }
      }
      const titleText = attrs.title !== undefined ? String(attrs.title) : "";
      const toolbar = parseBoolAttr(attrs.toolbar, "toolbar");
      const allowedSandbox = new Set(["allow-scripts", "allow-forms", "allow-same-origin", "allow-popups", "allow-popups-to-escape-sandbox", "allow-modals", "allow-downloads"]);
      const tokens = String(attrs.sandbox ?? "allow-scripts allow-forms allow-same-origin allow-popups").split(/\s+/).filter(Boolean);
      const bad = tokens.filter((token) => !allowedSandbox.has(token));
      if (bad.length) throw new Error(`unsupported webview sandbox token(s): ${bad.join(", ")}`);
      const frameName = `neat-frame-${eventId.replace(/[^A-Za-z0-9_-]/g, "-")}`;
      const bar = (toolbar || titleText)
        ? `<div class="neat-webview-bar"><span class="neat-webview-title">${esc(titleText || src)}</span><button type="button" class="neat-webview-reload" data-neat-webview-reload aria-label="Reload webview">Reload</button></div>`
        : "";
      const iframe = `<iframe class="neat-webview-frame" name="${esc(frameName)}" src="${esc(src)}" title="${esc(titleText || "WebFrame")}" sandbox="${esc(tokens.join(" "))}" loading="eager" referrerpolicy="no-referrer"></iframe>`;
      return `<div ${common()}>${bar}${iframe}</div>`;
    }
    throw new Error(`unsupported element <${originalTag}>`);
  }

  function compileUi(root, cssText = "", overrides = {}, options = {}) {
    if (!root || root.tag !== "ui") throw new Error("root element must be <ui>");
    const preview = Boolean(options.preview);
    const css = String(cssText || "");
    if (BAD_CSS.test(css)) throw new Error("CSS uses a forbidden construct (@import, javascript:, expression(), or </style)");
    if (REMOTE_CSS_URL.test(css)) throw new Error("CSS cannot load remote url() resources");
    const attrs = root.attrs || {};
    if (Object.hasOwn(attrs, "style")) throw new Error("style attributes are not supported; use CSS");
    const allowedRoot = new Set(["title", "name", "width", "height", "theme", "class"]);
    const unknownRoot = Object.keys(attrs).filter((name) => !allowedRoot.has(name));
    if (unknownRoot.length) throw new Error(`unsupported <ui> attribute(s): ${unknownRoot.sort().join(", ")}`);
    const title = String(overrides.title ?? attrs.title ?? "Neat App");
    const name = String(overrides.name ?? attrs.name ?? title);
    const width = parseIntAttr(overrides.width ?? attrs.width, "width", 1, 16384, 960);
    const height = parseIntAttr(overrides.height ?? attrs.height, "height", 1, 16384, 640);
    if (!title.trim() || new TextEncoder().encode(title).length > 64) throw new Error("title must be 1..64 UTF-8 bytes");
    const theme = String(attrs.theme ?? "auto").trim().toLowerCase();
    if (!["auto", "dark", "light"].includes(theme)) throw new Error("theme must be auto, dark, or light");
    if (String(root.text || "").trim()) throw new Error("<ui> cannot contain loose text");
    const seen = new Set();
    const counter = { value: 0 };
    const body = (root.children || []).map((child) => renderElement(child, seen, counter, preview)).join("\n");
    const rootClass = `neat-root${theme !== "auto" ? ` neat-theme-${theme}` : ""}${classTokens(attrs.class).length ? ` ${classTokens(attrs.class).join(" ")}` : ""}`;
    const html = `<!DOCTYPE html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>${esc(title)}</title>\n<link rel="stylesheet" href="app.css">\n<script src="app.js" defer></script>\n</head>\n<body>\n<main id="neat-root"${preview && root.key ? ` data-neat-preview-key="${esc(root.key)}"` : ""} class="${esc(rootClass)}">\n${body}\n</main>\n</body>\n</html>\n`;
    const finalCss = `${BASE_CSS.trimEnd()}\n\n/* app.ui.css */\n${css.trimEnd()}\n`;
    return { manifest: { name, entry: "index.html", width, height }, html, css: finalCss, js: RUNTIME_JS, frames: '{"frames":true}\n', title };
  }

  const crcTable = (() => {
    const table = new Uint32Array(256);
    for (let i = 0; i < 256; i += 1) {
      let c = i;
      for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[i] = c >>> 0;
    }
    return table;
  })();
  function crc32(bytes) {
    let crc = 0xffffffff;
    for (const byte of bytes) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
    return (crc ^ 0xffffffff) >>> 0;
  }
  function align16(value) { return (value + 15) & ~15; }
  function packBytes(entries) {
    const enc = new TextEncoder();
    const mime = { ".html": 1, ".css": 2, ".js": 3, ".json": 4, ".svg": 5, ".png": 6, ".jpg": 7, ".jpeg": 7 };
    const files = entries.map((entry) => {
      const path = entry.path.replace(/^\/+/, "");
      const ext = path.includes(".") ? path.slice(path.lastIndexOf(".")) : "";
      if (!mime[ext]) throw new Error(`unsupported pack asset extension: ${path}`);
      const data = typeof entry.data === "string" ? enc.encode(entry.data) : entry.data;
      return { path, data, mime: mime[ext], crc: crc32(data) };
    }).sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
    const entryIndex = files.findIndex((file) => file.path === "index.html");
    if (entryIndex < 0) throw new Error("pack requires index.html");
    const dirSize = files.reduce((sum, file) => sum + 20 + enc.encode(file.path).length, 0);
    const payloadOffset = align16(32 + dirSize);
    let cursor = payloadOffset;
    for (let i = 0; i < files.length; i += 1) {
      files[i].offset = cursor;
      cursor += files[i].data.length;
      if (i + 1 < files.length) cursor = align16(cursor);
    }
    const total = cursor;
    const out = new Uint8Array(total);
    const view = new DataView(out.buffer);
    out.set([0x4e, 0x57, 0x50, 0x4b], 0);
    view.setUint16(4, 1, true); view.setUint16(6, 0, true);
    view.setUint32(8, files.length, true); view.setUint32(12, entryIndex, true);
    view.setBigUint64(16, BigInt(total), true); view.setUint32(24, payloadOffset, true); view.setUint32(28, 0, true);
    let dir = 32;
    for (const file of files) {
      const pathBytes = enc.encode(file.path);
      view.setUint16(dir, pathBytes.length, true); out[dir + 2] = file.mime; out[dir + 3] = 0;
      view.setUint32(dir + 4, file.offset, true); view.setUint32(dir + 8, file.data.length, true);
      view.setUint32(dir + 12, file.crc, true); view.setUint32(dir + 16, 0, true);
      out.set(pathBytes, dir + 20); dir += 20 + pathBytes.length;
    }
    for (const file of files) out.set(file.data, file.offset);
    return out;
  }

  function nifeString(value) {
    return String(value ?? "").replaceAll("\\", "\\\\").replaceAll('"', '\\"').replaceAll("\n", "\\n").replaceAll("\r", "\\r");
  }
  function sourcePackPath(markupPath) {
    const path = String(markupPath ?? "").replaceAll("\\", "/");
    return /\.xml$/i.test(path) ? path.replace(/\.xml$/i, ".nwap") : path;
  }
  function packForBuilt(built) {
    return packBytes([
      { path: "index.html", data: built.html },
      { path: "app.css", data: built.css },
      { path: "app.js", data: built.js },
      { path: "neat-frames.json", data: built.frames },
    ]);
  }
  function stripNifeComments(text) {
    const source = String(text ?? "");
    let out = "";
    let i = 0;
    let inString = false;
    let escaped = false;
    while (i < source.length) {
      const ch = source[i];
      const next = source[i + 1];
      if (inString) {
        out += ch;
        i += 1;
        if (escaped) escaped = false;
        else if (ch === "\\") escaped = true;
        else if (ch === '"') inString = false;
        continue;
      }
      if (ch === '"') { inString = true; out += ch; i += 1; continue; }
      if (ch === "/" && next === "/") {
        while (i < source.length && source[i] !== "\n") i += 1;
        continue;
      }
      if (ch === "/" && next === "*") {
        i += 2;
        while (i < source.length && !(source[i] === "*" && source[i + 1] === "/")) i += 1;
        i += 2;
        continue;
      }
      out += ch;
      i += 1;
    }
    return out;
  }
  function decodeNifeString(token) {
    if (!/^"(?:[^"\\]|\\.)*"$/s.test(token)) return null;
    try { return JSON.parse(token); } catch { return null; }
  }
  function splitNeatCallArgs(text, start) {
    const args = [];
    let current = "";
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let i = start; i < text.length; i += 1) {
      const ch = text[i];
      if (inString) {
        current += ch;
        if (escaped) escaped = false;
        else if (ch === "\\") escaped = true;
        else if (ch === '"') inString = false;
        continue;
      }
      if (ch === '"') { inString = true; current += ch; continue; }
      if (ch === "(" || ch === "[" || ch === "{") { depth += 1; current += ch; continue; }
      if (ch === ")" || ch === "]" || ch === "}") {
        if (ch === ")" && depth === 0) { args.push(current.trim()); return args; }
        depth -= 1;
        current += ch;
        continue;
      }
      if (ch === "," && depth === 0) { args.push(current.trim()); current = ""; continue; }
      current += ch;
    }
    return null;
  }
  function extractNeatSourceRefs(sourceText) {
    const cleaned = stripNifeComments(sourceText);
    const refs = [];
    const pattern = /\bNeat\s*\.\s*(Run|Open)\s*\(/g;
    let match;
    while ((match = pattern.exec(cleaned))) {
      const args = splitNeatCallArgs(cleaned, pattern.lastIndex);
      if (!args || args.length < 5) continue;
      const markup = decodeNifeString(args[3]);
      const stylesheet = decodeNifeString(args[4]);
      if (markup === null || !/\.xml$/i.test(markup.trim())) continue;
      refs.push({ method: match[1], markup: markup.trim(), stylesheet: stylesheet === null ? null : stylesheet.trim() });
    }
    return refs;
  }
  function normalizeSourcePath(value) {
    const raw = String(value ?? "").trim().replaceAll("\\", "/");
    if (!raw || raw.startsWith("/") || /^[A-Za-z]:\//.test(raw)) throw new Error("Neat source paths must stay inside the workspace.");
    const parts = [];
    for (const part of raw.split("/")) {
      if (!part || part === ".") continue;
      if (part === "..") throw new Error("Neat source paths must stay inside the workspace.");
      parts.push(part);
    }
    return parts.join("/");
  }
  async function readWorkspaceSource(api, path) {
    try {
      const open = api?.editor?.getText?.(path);
      if (typeof open === "string") return open;
    } catch {}
    return api.files.read(path);
  }
  async function prepareSourcePacks(api, sourceText) {
    const refs = extractNeatSourceRefs(sourceText);
    const prepared = [];
    const seen = new Set();
    for (const ref of refs) {
      const markup = normalizeSourcePath(ref.markup);
      const explicitCss = ref.stylesheet !== null;
      const stylesheet = normalizeSourcePath(explicitCss ? ref.stylesheet : markup.replace(/\.xml$/i, ".css"));
      const key = `${markup}\0${stylesheet}`;
      if (seen.has(key)) continue;
      seen.add(key);
      let xmlText;
      try {
        if (api?.files?.exists && !(await api.files.exists(markup))) throw new Error("file not found");
        xmlText = await readWorkspaceSource(api, markup);
      } catch (error) {
        throw new Error(`Neat markup ${markup}: ${error?.message || error}`);
      }
      let cssText = "";
      try {
        const hasCss = !api?.files?.exists || await api.files.exists(stylesheet);
        if (hasCss) cssText = await readWorkspaceSource(api, stylesheet);
        else if (explicitCss) throw new Error("file not found");
      } catch (error) {
        throw new Error(`Neat stylesheet ${stylesheet}: ${error?.message || error}`);
      }
      let built;
      try { built = compileUi(parseXml(xmlText), cssText); }
      catch (error) { throw new Error(`Neat ${markup}: ${error?.message || error}`); }
      const packPath = sourcePackPath(markup);
      const packed = packForBuilt(built);
      try {
        if (api?.files?.writeBytes) await api.files.writeBytes(packPath, packed);
        else if (api?.files?.write) await api.files.write(packPath, Array.from(packed).join(","));
        else throw new Error("workspace files are unavailable");
      } catch (error) {
        throw new Error(`Neat pack ${packPath}: ${error?.message || error}`);
      }
      prepared.push({ markup, stylesheet, packPath });
    }
    return prepared;
  }

  const EDITOR_CSS = `
.neat-editor {
  container: nife-neat / inline-size;
  position: relative;
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  box-sizing: border-box;
  color: var(--app-text, #e6e9ef);
  background: var(--app-canvas, #0b0d12);
  font-family: var(--font-ui, system-ui, sans-serif);
  font-size: var(--font-md, 13px);
  line-height: var(--leading-normal, 1.5);
}
.neat-editor *, .neat-editor *::before, .neat-editor *::after { box-sizing: border-box; }
.neat-editor :where(button, input, textarea, select) { font: inherit; color: inherit; }
.neat-editor :is(button, input, textarea, select):focus-visible {
  outline: 2px solid var(--app-focus-ring, var(--app-accent, #5aa9ff));
  outline-offset: -1px;
}
.neat-editor button { cursor: pointer; }
.neat-editor button:disabled { cursor: default; opacity: 0.45; }
.neat-editor-header {
  position: relative;
  z-index: 4;
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px 12px;
  min-height: 48px;
  padding: 8px 14px;
  border-bottom: 1px solid var(--app-border, #2a303a);
  background: var(--app-surface, #12151c);
}
.neat-editor-brand { display: flex; align-items: baseline; gap: 8px; margin-right: auto; min-width: 0; }
.neat-editor-brand strong { font-size: var(--font-lg, 14px); font-weight: 600; letter-spacing: -0.01em; white-space: nowrap; }
.neat-editor-brand-sub { color: var(--app-muted, #8a94a3); font-family: var(--font-code, monospace); font-size: var(--font-sm, 11px); white-space: nowrap; }
.neat-editor-header-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; min-width: 0; }
.neat-editor-path {
  width: 180px;
  height: 28px;
  padding: 0 9px;
  border: 1px solid var(--app-border, #2a303a);
  border-radius: var(--radius-sm, 6px);
  background: var(--app-input, #0d1016);
  color: var(--app-text, #e6e9ef);
  font-family: var(--font-code, monospace);
  font-size: var(--font-sm, 11px);
}
.neat-editor-path::placeholder { color: var(--app-muted, #8a94a3); }
.neat-editor-btn {
  appearance: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  height: 28px;
  padding: 0 10px;
  border: 1px solid var(--app-border, #2a303a);
  border-radius: var(--radius-sm, 6px);
  background: var(--app-raised, #1a1f28);
  color: var(--app-text, #e6e9ef);
  font-size: var(--font-sm, 12px);
  font-weight: 500;
  line-height: 1;
  white-space: nowrap;
  transition: background-color 0.12s ease, border-color 0.12s ease, color 0.12s ease;
}
.neat-editor-btn:hover:not(:disabled) { background: var(--app-hover, #232a35); border-color: var(--app-border, #3a4352); }
.neat-editor-btn[aria-pressed="true"], .neat-editor-btn[aria-expanded="true"] {
  border-color: color-mix(in srgb, var(--app-accent, #5aa9ff) 55%, var(--app-border, #3a4352));
  background: var(--app-selected, #182436);
  color: var(--app-text, #e6e9ef);
}
.neat-editor-btn-primary {
  border-color: var(--app-accent, #5aa9ff);
  background: var(--app-accent, #5aa9ff);
  color: var(--app-accent-text, #071018);
  font-weight: 600;
}
.neat-editor-btn-primary:hover:not(:disabled) {
  border-color: var(--app-accent-strong, var(--app-accent, #5aa9ff));
  background: var(--app-accent-strong, var(--app-accent, #5aa9ff));
}
.neat-editor-btn-danger:hover:not(:disabled) { border-color: var(--app-error, #e06262); color: var(--app-error, #e06262); }
.neat-editor-status {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  min-height: 28px;
  padding: 0 14px;
  border-bottom: 1px solid var(--app-border, #2a303a);
  background: var(--app-surface, #12151c);
  color: var(--app-secondary, #a7b0bd);
  font-size: var(--font-sm, 11px);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.neat-editor-status::before {
  content: "";
  flex: none;
  width: 6px;
  height: 6px;
  margin-right: 7px;
  border-radius: 50%;
  background: var(--app-accent, #5aa9ff);
  opacity: 0.85;
}
.neat-editor-body {
  flex: 1 1 auto;
  display: grid;
  grid-template-columns: 236px minmax(0, 1fr) 300px;
  grid-template-areas: "left center right";
  gap: 1px;
  min-width: 0;
  min-height: 0;
  background: var(--app-border, #2a303a);
  overflow: hidden;
}
.neat-editor-body.no-left { grid-template-columns: minmax(0, 1fr) 300px; grid-template-areas: "center right"; }
.neat-editor-body.no-right { grid-template-columns: 236px minmax(0, 1fr); grid-template-areas: "left center"; }
.neat-editor-body.no-left.no-right { grid-template-columns: minmax(0, 1fr); grid-template-areas: "center"; }
.neat-editor-sidebar {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  background: var(--app-border, #2a303a);
}
.neat-editor-sidebar.left { grid-area: left; }
.neat-editor-sidebar.right { grid-area: right; }
.neat-editor-panel {
  flex: 1 1 0;
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  background: var(--app-surface, #12151c);
}
.neat-editor-pane-head {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  min-height: 32px;
  padding: 0 12px;
  border-bottom: 1px solid var(--app-border, #2a303a);
  background: var(--app-surface, #12151c);
}
.neat-editor-pane-title { color: var(--app-secondary, #a7b0bd); font-size: 10px; font-weight: 600; letter-spacing: 0.08em; text-transform: uppercase; white-space: nowrap; }
.neat-editor-pane-hint { color: var(--app-muted, #8a94a3); font-size: var(--font-sm, 11px); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.neat-editor-palette-scroll, .neat-editor-tree, .neat-editor-inspector-scroll {
  flex: 1 1 auto;
  min-height: 0;
  overflow: auto;
  scrollbar-width: thin;
  scrollbar-color: var(--app-border, #2a303a) transparent;
}
.neat-editor-palette-scroll { display: flex; flex-direction: column; gap: 2px; padding: 8px 8px 12px; }
.neat-editor-group, .neat-editor-section-title {
  margin: 10px 6px 4px;
  color: var(--app-muted, #8a94a3);
  font-size: 10px;
  font-weight: 600;
  letter-spacing: 0.08em;
  text-transform: uppercase;
}
.neat-editor-palette-scroll > .neat-editor-group:first-child { margin-top: 2px; }
.neat-editor-palette-item {
  appearance: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
  min-height: 30px;
  padding: 0 8px 0 10px;
  border: 1px solid transparent;
  border-radius: var(--radius-sm, 6px);
  background: transparent;
  color: var(--app-text, #e6e9ef);
  font-size: var(--font-md, 13px);
  text-align: left;
  cursor: grab;
  user-select: none;
}
.neat-editor-palette-item:hover { background: var(--app-hover, #232a35); }
.neat-editor-palette-item:active { cursor: grabbing; }
.neat-editor-palette-item[data-tag="webview"] { color: var(--app-accent, #5aa9ff); }
.neat-editor-palette-glyph { color: var(--app-muted, #8a94a3); font-family: var(--font-code, monospace); font-size: 11px; }
.neat-editor-center { grid-area: center; display: flex; flex-direction: column; min-width: 0; min-height: 0; overflow: hidden; background: var(--app-canvas, #0b0d12); }
.neat-editor-preview-pane { flex: 1 1 auto; display: flex; flex-direction: column; min-width: 0; min-height: 0; background: var(--app-surface, #12151c); }
.neat-editor-preview-controls { display: flex; align-items: center; gap: 7px; min-width: 0; }
.neat-editor-device-select {
  width: auto;
  max-width: 260px;
  height: 26px;
  padding: 0 6px;
  border: 1px solid var(--app-border, #2a303a);
  border-radius: var(--radius-sm, 6px);
  background: var(--app-input, #0d1016);
  color: var(--app-text, #e6e9ef);
  font-family: var(--font-ui, system-ui, sans-serif);
  font-size: var(--font-sm, 11px);
}
.neat-editor-preview-meta { color: var(--app-muted, #8a94a3); font-family: var(--font-code, monospace); font-size: 10px; white-space: nowrap; }
.neat-editor-preview-body { flex: 1 1 auto; display: flex; min-height: 0; padding: 14px; background: var(--app-canvas, #0b0d12); }
.neat-editor-preview-stage { flex: 1 1 auto; display: flex; align-items: center; justify-content: center; min-width: 0; min-height: 0; overflow: hidden; }
.neat-editor-preview-device { flex: none; position: relative; overflow: hidden; border: 1px solid var(--app-border, #2a303a); border-radius: var(--radius-md, 8px); background: #fff; box-shadow: 0 6px 24px rgba(0, 0, 0, 0.28); }
.neat-editor-preview { display: block; border: 0; border-radius: 0; background: #fff; transform-origin: top left; }
.neat-editor-preview-hidden { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 10px; color: var(--app-muted, #8a94a3); font-size: 12px; }
.neat-editor-tree { padding: 8px 10px 14px; background: var(--app-canvas, #0b0d12); }
.neat-editor-tree > .neat-editor-node-wrap > .neat-editor-node { background: var(--app-raised, #1a1f28); }
.neat-editor-node-wrap { min-width: 0; }
.neat-editor-node {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 30px;
  margin: 2px 0;
  padding: 0 7px 0 9px;
  border: 1px solid transparent;
  border-radius: var(--radius-sm, 6px);
  background: var(--app-surface, #12151c);
  cursor: pointer;
  transition: background-color 0.1s ease, border-color 0.1s ease;
}
.neat-editor-node:hover { background: var(--app-hover, #232a35); }
.neat-editor-node.selected {
  border-color: color-mix(in srgb, var(--app-accent, #5aa9ff) 60%, var(--app-border, #2a303a));
  background: var(--app-selected, #182436);
}
.neat-editor-node-head { display: flex; align-items: center; gap: 7px; flex: 1; min-width: 0; }
.neat-editor-node-tag { flex: none; color: var(--app-accent, #5aa9ff); font-family: var(--font-code, monospace); font-size: var(--font-sm, 11px); font-weight: 500; }
.neat-editor-node[data-tag="ui"] .neat-editor-node-tag { color: var(--app-text, #e6e9ef); font-weight: 600; }
.neat-editor-node-meta { color: var(--app-muted, #8a94a3); font-size: var(--font-sm, 11px); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.neat-editor-children { margin-left: 10px; padding-left: 8px; border-left: 1px solid var(--app-border, #2a303a); }
.neat-editor-drop {
  min-height: 4px;
  margin: 0;
  padding: 0;
  border: 0;
  border-radius: var(--radius-sm, 6px);
  color: transparent;
  font-size: 10px;
  line-height: 18px;
  text-align: center;
  overflow: hidden;
}
.neat-editor-drop-inside { min-height: 18px; border: 1px dashed transparent; color: transparent; }
.neat-editor-children:hover > .neat-editor-drop-inside { border-color: var(--app-border, #2a303a); color: var(--app-muted, #8a94a3); }
.neat-editor-drop.dragover, .neat-editor-tree.dragover, .neat-editor-drop-inside.dragover {
  min-height: 22px;
  border: 1px dashed var(--app-accent, #5aa9ff);
  background: color-mix(in srgb, var(--app-accent, #5aa9ff) 12%, transparent);
  color: var(--app-secondary, #a7b0bd);
}
.neat-editor-inspector-head {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 32px;
  padding: 0 12px;
  border-bottom: 1px solid var(--app-border, #2a303a);
  background: var(--app-surface, #12151c);
}
.neat-editor-inspector-head .neat-editor-section-title { margin: 0; }
.neat-editor-tag-pill {
  padding: 2px 7px;
  border-radius: 999px;
  background: var(--app-raised, #1a1f28);
  color: var(--app-accent, #5aa9ff);
  font-family: var(--font-code, monospace);
  font-size: var(--font-sm, 11px);
}
.neat-editor-inspector-scroll { display: flex; flex-direction: column; gap: 10px; padding: 10px 12px 14px; }
.neat-editor-actions { display: flex; flex-wrap: wrap; gap: 5px; }
.neat-editor-actions .neat-editor-btn { height: 26px; padding: 0 8px; background: transparent; font-size: 11px; color: var(--app-secondary, #a7b0bd); }
.neat-editor-actions .neat-editor-btn:hover:not(:disabled) { background: var(--app-hover, #232a35); color: var(--app-text, #e6e9ef); }
.neat-editor-fields { display: flex; flex-direction: column; gap: 8px; }
.neat-editor-field { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.neat-editor-field label { color: var(--app-muted, #8a94a3); font-size: 10px; font-weight: 600; letter-spacing: 0.05em; text-transform: uppercase; }
.neat-editor-field input, .neat-editor-field textarea, .neat-editor-field select, .neat-editor-css {
  width: 100%;
  min-height: 28px;
  padding: 4px 8px;
  border: 1px solid var(--app-border, #2a303a);
  border-radius: var(--radius-sm, 6px);
  background: var(--app-input, #0d1016);
  color: var(--app-text, #e6e9ef);
  font-size: var(--font-sm, 12px);
  line-height: 1.4;
}
.neat-editor-field select { appearance: auto; }
.neat-editor-field textarea { resize: vertical; min-height: 64px; }
.neat-editor-field input::placeholder, .neat-editor-field textarea::placeholder { color: var(--app-muted, #8a94a3); }
.neat-editor-inspector-scroll > .neat-editor-section-title { display: flex; align-items: baseline; gap: 6px; margin: 4px 0 0; padding-top: 10px; border-top: 1px solid var(--app-border, #2a303a); }
.neat-editor-section-note { color: var(--app-muted, #8a94a3); font-weight: 400; letter-spacing: 0; text-transform: none; font-family: var(--font-code, monospace); }
.neat-editor-css { min-height: 150px; font-family: var(--font-code, monospace); white-space: pre; tab-size: 2; resize: vertical; }
.neat-editor-inspector-scroll > .neat-editor-btn { align-self: flex-start; }
.neat-editor ::-webkit-scrollbar { width: 10px; height: 10px; }
.neat-editor ::-webkit-scrollbar-track { background: transparent; }
.neat-editor ::-webkit-scrollbar-thumb { border: 2px solid transparent; border-radius: 999px; background: color-mix(in srgb, var(--app-muted, #8a94a3) 35%, transparent); background-clip: padding-box; }
.neat-editor-layout-menu {
  position: absolute;
  top: 52px;
  right: 14px;
  z-index: 20;
  width: 286px;
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 10px;
  border: 1px solid var(--app-border, #2a303a);
  border-radius: var(--radius-md, 8px);
  background: var(--app-surface, #12151c);
  box-shadow: 0 14px 36px rgba(0, 0, 0, 0.45);
}
.neat-editor-layout-title { color: var(--app-text, #e6e9ef); font-size: 12px; font-weight: 600; }
.neat-editor-layout-group { display: flex; flex-direction: column; gap: 5px; }
.neat-editor-layout-group-title { color: var(--app-muted, #8a94a3); font-size: 10px; font-weight: 600; letter-spacing: 0.08em; text-transform: uppercase; }
.neat-editor-layout-empty { color: var(--app-muted, #8a94a3); font-size: 11px; padding: 2px 0; }
.neat-editor-layout-row { display: flex; align-items: center; gap: 5px; }
.neat-editor-layout-name { flex: 1; min-width: 0; color: var(--app-text, #e6e9ef); font-size: 12px; }
.neat-editor-layout-btn {
  appearance: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 26px;
  height: 24px;
  padding: 0 6px;
  border: 1px solid var(--app-border, #2a303a);
  border-radius: var(--radius-sm, 6px);
  background: var(--app-raised, #1a1f28);
  color: var(--app-secondary, #a7b0bd);
  font-size: 11px;
}
.neat-editor-layout-btn:hover:not(:disabled) { background: var(--app-hover, #232a35); color: var(--app-text, #e6e9ef); }
.neat-editor-layout-hint { color: var(--app-muted, #8a94a3); font-size: 10px; line-height: 1.45; border-top: 1px solid var(--app-border, #2a303a); padding-top: 8px; }
@media (prefers-reduced-motion: reduce) { .neat-editor * { transition: none !important; } }
@container nife-neat (max-width: 1180px) {
  .neat-editor-body { grid-template-columns: 210px minmax(0, 1fr) 270px; }
  .neat-editor-body.no-left { grid-template-columns: minmax(0, 1fr) 270px; }
  .neat-editor-body.no-right { grid-template-columns: 210px minmax(0, 1fr); }
  .neat-editor-brand-sub { display: none; }
  .neat-editor-path { width: 150px; }
  .neat-editor-device-select { max-width: 190px; }
}
@container nife-neat (max-width: 860px) {
  .neat-editor { overflow: auto; }
  .neat-editor-body, .neat-editor-body.no-left, .neat-editor-body.no-right, .neat-editor-body.no-left.no-right {
    display: flex;
    flex-direction: column;
    overflow: visible;
    gap: 1px;
  }
  .neat-editor-center { order: 1; flex: none; min-height: 380px; max-height: 60vh; }
  .neat-editor-sidebar.left { order: 2; flex: none; max-height: 300px; }
  .neat-editor-sidebar.right { order: 3; flex: none; max-height: 300px; }
  .neat-editor-panel { min-height: 160px; }
}
`;

  function normalizeProjectPath(value) {
    const raw = String(value ?? "").trim().replaceAll("\\", "/").replace(/\/+/g, "/").replace(/^\/+|\/+$/g, "");
    if (raw === "." || raw === "") return "";
    const parts = raw.split("/").filter(Boolean);
    if (parts.some((part) => part === "." || part === "..")) throw new Error("Project folder must stay inside the workspace.");
    if (/[\x00-\x1f\x7f]/.test(raw)) throw new Error("Project folder contains invalid characters.");
    return parts.join("/");
  }

  function createController(api, options = {}) {
    const doc = options.document || (typeof document !== "undefined" ? document : null);
    const state = {
      root: defaultRoot(),
      selected: null,
      css: ".app { gap: 16px; }\nbutton { min-width: 96px; }\n",
      projectPath: normalizeProjectPath(options.projectPath || ""),
      status: "Ready — drag elements from the palette.",
      preview: true,
      devicePreset: "app",
      previewStage: null,
      previewFrame: null,
      previewDevice: null,
      panelLayout: { left: ["palette", "layers"], right: ["inspector"] },
      layoutOpen: false,
      resizeObserver: null,
      resizeHandler: null,
      dragging: null,
      uiProjects: [],
      dirty: false,
      loadedProjectPath: null,
      disposed: false,
      roots: new Set(),
    };
    state.selected = state.root.children[0]?.children?.[0]?.key || state.root.key;
    const styleRemove = [];
    if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
      state.resizeHandler = () => applyPreviewScale();
      try { window.addEventListener("resize", state.resizeHandler); } catch { state.resizeHandler = null; }
    }
    if (api?.ui?.addStyles) {
      try { const off = api.ui.addStyles(EDITOR_CSS); if (typeof off === "function") styleRemove.push(off); } catch {}
    }
    function projectPrefix() { return state.projectPath ? `${state.projectPath}/` : ""; }
    function markDirty() { state.dirty = true; }
    function findNode(key, node = state.root) {
      if (node.key === key) return { node, parent: null, index: -1 };
      for (let i = 0; i < (node.children || []).length; i += 1) {
        const child = node.children[i];
        if (child.key === key) return { node: child, parent: node, index: i };
        const hit = findNode(key, child);
        if (hit) return hit;
      }
      return null;
    }
    function containsNode(node, key) {
      if (node.key === key) return true;
      return (node.children || []).some((child) => containsNode(child, key));
    }
    function selectedContainer() {
      const hit = state.selected ? findNode(state.selected) : null;
      let node = hit?.node || state.root;
      if (CONTAINERS.has(node.tag) || node.tag === "ui") return node;
      while (hit && node && node.tag && !CONTAINERS.has(node.tag) && node !== state.root) {
        const parentHit = findNode(node.key);
        node = parentHit?.parent || state.root;
        if (CONTAINERS.has(node.tag) || node.tag === "ui") return node;
      }
      return state.root;
    }
    function select(key) { if (findNode(key)) state.selected = key; }
    function addElement(tag, parentKey = null, index = null) {
      if (!ALLOWED_TAGS.has(tag) || tag === "ui" || tag === "option") throw new Error(`unsupported element <${tag}>`);
      const parentHit = parentKey ? findNode(parentKey) : { node: selectedContainer() };
      const parent = parentHit?.node || selectedContainer();
      if (!(CONTAINERS.has(parent.tag) || parent.tag === "ui")) throw new Error(`<${parent.tag}> cannot contain elements`);
      const node = defaultElement(tag);
      const at = index === null || index === undefined ? parent.children.length : Math.max(0, Math.min(parent.children.length, index));
      parent.children.splice(at, 0, node);
      state.selected = node.key;
      markDirty();
      state.status = `Added <${tag}>.`;
      return node;
    }
    function moveElement(key, parentKey, index = null) {
      const source = findNode(key);
      if (!source || source.node === state.root) return false;
      const parentHit = parentKey ? findNode(parentKey) : { node: state.root };
      const parent = parentHit?.node;
      if (!parent || !(CONTAINERS.has(parent.tag) || parent.tag === "ui")) return false;
      if (containsNode(source.node, parent.key)) return false;
      source.parent.children.splice(source.index, 1);
      let at = index === null || index === undefined ? parent.children.length : Math.max(0, Math.min(parent.children.length, index));
      if (source.parent === parent && source.index < at) at -= 1;
      parent.children.splice(at, 0, source.node);
      state.selected = source.node.key;
      markDirty();
      state.status = `Moved <${source.node.tag}>.`;
      return true;
    }
    function removeElement(key) {
      const source = findNode(key);
      if (!source || source.node === state.root) return false;
      source.parent.children.splice(source.index, 1);
      state.selected = source.parent.key;
      markDirty();
      state.status = `Removed <${source.node.tag}>.`;
      return true;
    }
    function duplicateElement(key) {
      const hit = findNode(key);
      if (!hit || hit.node === state.root) return null;
      const clone = (original) => {
        const copy = makeNode(original.tag, original.attrs, original.text);
        if (copy.attrs.id) delete copy.attrs.id;
        copy.children = (original.children || []).map(clone);
        return copy;
      };
      const copy = clone(hit.node);
      hit.parent.children.splice(hit.index + 1, 0, copy);
      state.selected = copy.key;
      markDirty();
      return copy;
    }
    function moveElementBy(key, delta) {
      const source = findNode(key);
      if (!source || !source.parent) return false;
      const target = source.index + delta;
      if (target < 0 || target >= source.parent.children.length) return false;
      source.parent.children.splice(source.index, 1);
      source.parent.children.splice(target, 0, source.node);
      state.selected = source.node.key;
      markDirty();
      state.status = `Moved <${source.node.tag}>.`;
      return true;
    }
    function selectedNode() { return state.selected ? findNode(state.selected)?.node || null : null; }
    function updateAttr(name, value) {
      const node = selectedNode();
      if (!node) return;
      if (name === "style") throw new Error("inline style attributes are not supported; use CSS");
      if (value === undefined || value === null || value === "") delete node.attrs[name];
      else node.attrs[name] = String(value);
      if (name === "id") state.selected = node.key;
      markDirty();
      state.status = `Updated <${node.tag}>.`;
    }
    function updateText(text) {
      const node = selectedNode();
      if (node) { node.text = String(text ?? ""); markDirty(); }
    }
    function updateCss(text) { state.css = String(text ?? ""); markDirty(); }
    function setProjectPath(path) { state.projectPath = normalizeProjectPath(path); }
    function xml() { return `${serializeXml(state.root)}\n`; }
    function generated() { return compileUi(state.root, state.css); }
    function mainSource() {
      const meta = generated().manifest;
      const markup = `${projectPrefix()}src/app.ui.xml`;
      const stylesheet = `${projectPrefix()}src/app.ui.css`;
      const title = nifeString(meta.name || meta.title || "Neat App");
      return `using std;\nusing Neat;\n\npublic i32 Main() {\n    return Neat.Run("${title}", ${meta.width}, ${meta.height}, "${nifeString(markup)}", "${nifeString(stylesheet)}");\n}\n`;
    }
    async function writeText(path, content, overwrite = true) {
      if (!api?.files) throw new Error("Workspace files are unavailable.");
      if (api.files.exists && await api.files.exists(path)) {
        if (!overwrite) return false;
        await api.files.write(path, content);
      } else if (api.files.create) {
        await api.files.create(path, content);
      } else {
        await api.files.write(path, content);
      }
      return true;
    }
    async function ensureDir(path) {
      if (!path) return;
      if (api.files.exists && await api.files.exists(path)) return;
      if (api.files.createDirectory) await api.files.createDirectory(path);
    }
    async function save(options = {}) {
      let built;
      try { built = generated(); } catch (error) { state.status = error.message; throw error; }
      const p = projectPrefix();
      const rootDir = p.slice(0, -1);
      await ensureDir(rootDir);
      await ensureDir(`${p}src`);
      await ensureDir(`${p}ui`);
      await ensureDir(`${p}ui/web`);
      const files = [
        [`${p}src/app.ui.xml`, `${xml()}`],
        [`${p}src/app.ui.css`, state.css],
        [`${p}ui/webframe.json`, `${JSON.stringify(built.manifest, null, 2)}\n`],
        [`${p}ui/web/index.html`, built.html],
        [`${p}ui/web/app.css`, built.css],
        [`${p}ui/web/app.js`, built.js],
        [`${p}ui/web/neat-frames.json`, built.frames],
      ];
      for (const [path, content] of files) await writeText(path, content);
      const packed = packForBuilt(built);
      const packPath = sourcePackPath(`${p}src/app.ui.xml`);
      if (api.files.writeBytes) await api.files.writeBytes(packPath, packed);
      else await writeText(packPath, Array.from(packed).join(","));
      if (options.createApp) {
        await writeText(`${p}src/main.nife`, mainSource(), true);
        await writeText(`${p}README.md`, `# ${built.manifest.name}\n\nNeat UI app generated with Arc Nife.\n\n- \`src/main.nife\` references only \`src/app.ui.xml\` and \`src/app.ui.css\`.\n- Edit them in the Nife UI Editor; Save refreshes the generated sidecar pack \`src/app.ui.nwap\`.\n- Arc rebuilds that sidecar before **Nife: Build Active File** and **Nife: Run Active File**.\n- Generated intermediate files live under \`ui/\`.\n`, false);
      }
      try { if (typeof api?.files?.refresh === "function") await api.files.refresh(); } catch {}
      if (options.createApp) {
        const mainPath = `${p}src/main.nife`;
        try {
          if (typeof api?.editor?.open === "function") await api.editor.open(mainPath);
          else if (typeof api?.files?.open === "function") await api.files.open(mainPath);
        } catch {}
      }
      state.dirty = false;
      state.loadedProjectPath = state.projectPath;
      if (!state.uiProjects.includes(state.projectPath) && state.projectPath !== null && state.status !== "") {
        // Keep detection in sync when saving a new project into an empty workspace.
        state.uiProjects = [...new Set([...state.uiProjects, state.projectPath])].sort((a, b) => a.localeCompare(b));
      }
      state.status = options.createApp ? `Created ${p || "workspace"} app (${files.length + 3} files).` : `Saved ${p}src/app.ui.xml, ${p}src/app.ui.css, and generated assets.`;
      return { packPath, files: files.map(([path]) => path), built };
    }
    async function load() {
      const p = projectPrefix();
      try {
        if (!api?.files?.exists || !(await api.files.exists(`${p}src/app.ui.xml`))) return false;
        const text = await api.files.read(`${p}src/app.ui.xml`);
        state.root = parseXml(text);
        state.selected = state.root.children[0]?.children?.[0]?.key || state.root.key;
        if (await api.files.exists(`${p}src/app.ui.css`)) state.css = await api.files.read(`${p}src/app.ui.css`);
        state.dirty = false;
        state.loadedProjectPath = state.projectPath;
        state.status = `Loaded ${p}src/app.ui.xml.`;
        return true;
      } catch (error) {
        state.status = error.message;
        return false;
      }
    }
    function newDocument() {
      state.root = defaultRoot();
      state.selected = state.root.children[0]?.children?.[0]?.key || state.root.key;
      state.css = ".app { gap: 16px; }\n";
      state.dirty = false;
      state.loadedProjectPath = null;
      state.status = "New UI document.";
      renderAll();
    }
    function activeEditorPath() {
      try {
        return api?.editor?.getContext?.()?.path || api?.app?.getState?.()?.activeFile || null;
      } catch {
        return null;
      }
    }

    async function scanUiProjects() {
      const found = new Set();
      const add = (value) => {
        if (typeof value !== "string" || !value) return;
        const norm = value.replaceAll("\\", "/").replace(/^\.\//, "");
        if (norm === "src/app.ui.xml") found.add("");
        else if (norm.endsWith("/src/app.ui.xml")) found.add(norm.slice(0, -"/src/app.ui.xml".length));
      };
      if (typeof api?.files?.find === "function") {
        for (const pattern of ["**/src/app.ui.xml", "src/app.ui.xml"]) {
          try {
            const matches = await api.files.find(pattern, { exclude: ["node_modules", ".git", "build", "dist", "target"] });
            if (Array.isArray(matches)) for (const match of matches) add(String(match));
          } catch {}
        }
      }
      if (typeof api?.files?.exists === "function") {
        try { if (await api.files.exists("src/app.ui.xml")) found.add(""); } catch {}
      }
      return [...found].sort((a, b) => a.localeCompare(b));
    }

    async function refreshProjectDetection(options = {}) {
      const projects = await scanUiProjects();
      state.uiProjects = projects;
      if (!projects.length) {
        state.loadedProjectPath = null;
        return { projects, has: false, projectPath: null };
      }
      let chosen = null;
      if (state.projectPath && projects.includes(state.projectPath)) chosen = state.projectPath;
      if (chosen === null && projects.includes("") && !activeEditorPath()) chosen = "";
      const active = activeEditorPath();
      if (chosen === null && active) {
        const norm = String(active).replaceAll("\\", "/");
        const match = projects.find((prefix) => prefix && norm.startsWith(`${prefix}/`));
        if (match) chosen = match;
        else if (projects.includes("") && !norm.includes("/src/")) chosen = "";
      }
      if (chosen === null && projects.includes("")) chosen = "";
      if (chosen === null) chosen = projects[0];
      const changed = chosen !== state.projectPath;
      if (changed && !state.dirty) {
        state.projectPath = chosen;
        state.loadedProjectPath = null;
      }
      const shouldLoad = !state.dirty && (options.reload || changed || state.loadedProjectPath !== chosen);
      if (shouldLoad) await load();
      return { projects, has: true, projectPath: chosen };
    }

    async function openProject(projectPath = null) {
      if (projectPath !== null && projectPath !== undefined) {
        state.projectPath = normalizeProjectPath(projectPath);
        state.loadedProjectPath = null;
      }
      const result = await refreshProjectDetection({ reload: !state.dirty });
      openPanel();
      return result;
    }

    function hasUiProject() { return state.uiProjects.length > 0; }

    function previewHtml() {
      try {
        const built = compileUi(state.root, state.css, {}, { preview: true });
        const selected = state.selected ? String(state.selected).replace(/["\\]/g, "") : "";
        const previewCss = [
          built.css.replaceAll("</style", ""),
          ".neat-webview .neat-webview-frame{pointer-events:none!important}",
          "[data-neat-preview-key]{cursor:default}",
          "[data-neat-preview-key]:hover{outline:1px dashed rgba(88,199,255,.65);outline-offset:2px}",
          selected ? `[data-neat-preview-key="${selected}"]{outline:2px solid #58c7ff!important;outline-offset:2px!important}` : "",
        ].join("\n");
        return built.html.replace('<link rel="stylesheet" href="app.css">', `<style>${previewCss}</style>`).replace('<script src="app.js" defer></script>', "");
      } catch (error) { return `<pre style="padding:12px;color:#b00">${esc(error.message)}</pre>`; }
    }

    function resolvePreviewSize() {
      const preset = DEVICE_PRESETS_BY_ID[state.devicePreset] || DEVICE_PRESETS[0];
      if (preset.id === "app") {
        let width = 960;
        let height = 640;
        try {
          const built = generated();
          width = built.manifest.width;
          height = built.manifest.height;
        } catch {}
        return { width, height, aspect: aspectLabel(width, height), preset };
      }
      return { width: preset.width, height: preset.height, aspect: preset.aspect, preset };
    }

    function deviceOptionLabel(preset, appSize) {
      if (preset.id === "app") return `App canvas · ${appSize.aspect} · ${appSize.width}×${appSize.height}`;
      return `${preset.label} · ${preset.aspect} · ${preset.width}×${preset.height}`;
    }

    function applyPreviewScale() {
      const stage = state.previewStage;
      const frame = state.previewFrame;
      const device = state.previewDevice;
      if (!stage || !frame || !device || !frame.style || !device.style) return;
      const size = resolvePreviewSize();
      let availableWidth = 0;
      let availableHeight = 0;
      try {
        const rect = stage.getBoundingClientRect();
        availableWidth = rect.width;
        availableHeight = rect.height;
      } catch {}
      if (!(availableWidth > 0) || !(availableHeight > 0)) {
        frame.style.width = `${size.width}px`;
        frame.style.height = `${size.height}px`;
        return;
      }
      const scale = Math.max(0.05, Math.min(1, availableWidth / size.width, availableHeight / size.height));
      frame.style.width = `${size.width}px`;
      frame.style.height = `${size.height}px`;
      frame.style.transform = `scale(${scale})`;
      device.style.width = `${Math.max(1, Math.floor(size.width * scale))}px`;
      device.style.height = `${Math.max(1, Math.floor(size.height * scale))}px`;
      if (host?.querySelector) {
        const meta = host.querySelector("[data-neat-role='preview-scale']");
        if (meta) meta.textContent = `${Math.round(scale * 100)}%`;
      }
    }

    function previewDropTarget(targetElement) {
      const target = targetElement?.closest?.("[data-neat-preview-key]");
      if (!target) return { parentKey: state.root.key, index: null };
      const key = target.getAttribute("data-neat-preview-key");
      const hit = key ? findNode(key) : null;
      if (!hit) return { parentKey: state.root.key, index: null };
      if (hit.node.tag === "ui" || CONTAINERS.has(hit.node.tag)) return { parentKey: hit.node.key, index: null };
      if (hit.parent) return { parentKey: hit.parent.key, index: hit.index + 1 };
      return { parentKey: state.root.key, index: null };
    }

    function attachPreviewInteractions() {
      const frame = state.previewFrame;
      if (!frame) return;
      let doc = null;
      try { doc = frame.contentDocument; } catch {}
      if (!doc || !doc.documentElement) return;
      if (doc.documentElement.getAttribute("data-neat-preview-bound") === "true") return;
      doc.documentElement.setAttribute("data-neat-preview-bound", "true");
      doc.addEventListener("click", (event) => {
        const target = event.target?.closest?.("[data-neat-preview-key]");
        if (!target) return;
        event.preventDefault?.();
        event.stopPropagation?.();
        const key = target.getAttribute("data-neat-preview-key");
        if (key && findNode(key) && state.selected !== key) {
          state.selected = key;
          renderAll();
        }
      });
      doc.addEventListener("dragover", (event) => {
        event.preventDefault?.();
        if (event.dataTransfer) {
          try { event.dataTransfer.dropEffect = state.dragging?.kind === "node" ? "move" : "copy"; } catch {}
        }
      });
      doc.addEventListener("drop", (event) => {
        event.preventDefault?.();
        const payload = dragGet(event) || state.dragging;
        state.dragging = null;
        if (!payload) return;
        try {
          const target = previewDropTarget(event.target);
          if (payload.kind === "palette") addElement(payload.tag, target.parentKey, target.index);
          else if (payload.kind === "node") moveElement(payload.key, target.parentKey, target.index);
          renderAll();
        } catch (error) { state.status = error.message; renderStatus(); }
      });
    }

    function bindPreviewResize(stage) {
      try { state.resizeObserver?.disconnect?.(); } catch {}
      state.resizeObserver = null;
      if (typeof ResizeObserver !== "undefined" && stage) {
        try {
          state.resizeObserver = new ResizeObserver(() => applyPreviewScale());
          state.resizeObserver.observe(stage);
        } catch { state.resizeObserver = null; }
      }
    }

    let host = null;
    function el(tag, attrs = {}, text = "") {
      const node = doc.createElement(tag);
      for (const [name, value] of Object.entries(attrs)) {
        if (value === undefined || value === null || value === false) continue;
        if (name === "className") node.className = value;
        else if (name === "draggable") node.draggable = true;
        else if (name.startsWith("on") && typeof value === "function") node.addEventListener(name.slice(2).toLowerCase(), value);
        else node.setAttribute(name, value === true ? "" : String(value));
      }
      if (text !== "") node.textContent = text;
      return node;
    }
    function dragSet(event, payload) {
      state.dragging = payload;
      if (event?.dataTransfer) {
        try { event.dataTransfer.setData("text/plain", JSON.stringify(payload)); event.dataTransfer.effectAllowed = "copyMove"; } catch {}
      }
    }
    function dragGet(event) {
      if (state.dragging) {
        const payload = state.dragging;
        state.dragging = null;
        return payload;
      }
      try { const raw = event?.dataTransfer?.getData?.("text/plain"); if (raw) return JSON.parse(raw); } catch {}
      return null;
    }
    function bindDrop(zone, parentKey, index) {
      zone.addEventListener("dragover", (event) => { event.preventDefault?.(); zone.classList?.add("dragover"); });
      zone.addEventListener("dragleave", () => zone.classList?.remove("dragover"));
      zone.addEventListener("drop", (event) => {
        event.preventDefault?.(); zone.classList?.remove("dragover");
        const payload = dragGet(event);
        state.dragging = null;
        if (!payload) return;
        try {
          if (payload.kind === "palette") addElement(payload.tag, parentKey, index);
          else if (payload.kind === "node") moveElement(payload.key, parentKey, index);
          renderAll();
        } catch (error) { state.status = error.message; renderStatus(); }
      });
    }
    function renderPalette() {
      const panel = el("aside", { className: "neat-editor-panel neat-editor-palette", "data-panel": "palette" });
      const head = el("div", { className: "neat-editor-pane-head" });
      head.appendChild(el("span", { className: "neat-editor-pane-title" }, "Elements"));
      head.appendChild(el("span", { className: "neat-editor-pane-hint" }, "drag or click"));
      panel.appendChild(head);
      const scroll = el("div", { className: "neat-editor-palette-scroll" });
      let group = "";
      for (const item of PALETTE) {
        if (item.group !== group) {
          group = item.group;
          scroll.appendChild(el("div", { className: "neat-editor-group" }, group));
        }
        const button = el("button", { type: "button", className: "neat-editor-palette-item", draggable: true, "data-tag": item.tag, title: `Drag or click to add ${item.label}` });
        button.appendChild(el("span", {}, item.label));
        button.appendChild(el("span", { className: "neat-editor-palette-glyph", "aria-hidden": "true" }, item.container ? "▾" : "+"));
        button.addEventListener("dragstart", (event) => dragSet(event, { kind: "palette", tag: item.tag }));
        button.addEventListener("dragend", () => { state.dragging = null; });
        button.addEventListener("click", () => { try { addElement(item.tag); renderAll(); } catch (error) { state.status = error.message; renderStatus(); } });
        scroll.appendChild(button);
      }
      panel.appendChild(scroll);
      return panel;
    }
    function renderLayers() {
      const panel = el("aside", { className: "neat-editor-panel neat-editor-layers", "data-panel": "layers" });
      const head = el("div", { className: "neat-editor-pane-head" });
      head.appendChild(el("span", { className: "neat-editor-pane-title" }, "Layers"));
      head.appendChild(el("span", { className: "neat-editor-pane-hint" }, "drag to reorder · click to inspect"));
      panel.appendChild(head);
      const tree = el("div", { className: "neat-editor-tree", "data-neat-role": "tree" });
      tree.appendChild(renderNode(state.root));
      bindDrop(tree, state.root.key, state.root.children.length);
      panel.appendChild(tree);
      return panel;
    }
    function renderNode(node, depth = 0) {
      const wrap = el("div", { className: "neat-editor-node-wrap" });
      const before = el("div", { className: "neat-editor-drop", "data-drop": "before" }, "drop here");
      bindDrop(before, findNode(node.key)?.parent?.key ?? state.root.key, findNode(node.key)?.index ?? 0);
      wrap.appendChild(before);
      const card = el("div", {
        className: `neat-editor-node${node.key === state.selected ? " selected" : ""}`,
        "data-key": node.key,
        "data-tag": node.tag,
        draggable: node.tag !== "ui",
      });
      const head = el("div", { className: "neat-editor-node-head" });
      head.appendChild(el("span", { className: "neat-editor-node-tag" }, `<${node.tag}>`));
      const metaParts = [];
      if (node.attrs?.id) metaParts.push(`#${node.attrs.id}`);
      if (node.attrs?.class) metaParts.push(`.${String(node.attrs.class).split(/\s+/).join(".")}`);
      if (node.tag === "webview" || node.tag === "webframe") metaParts.push(node.attrs?.src || "about:blank");
      else if (node.text) metaParts.push(node.text.slice(0, 40));
      head.appendChild(el("span", { className: "neat-editor-node-meta" }, metaParts.join(" ")));
      card.appendChild(head);
      card.addEventListener("click", (event) => { event.stopPropagation?.(); state.selected = node.key; renderAll(); });
      if (node.tag !== "ui") {
        card.addEventListener("dragstart", (event) => { event.stopPropagation?.(); dragSet(event, { kind: "node", key: node.key }); });
        card.addEventListener("dragend", () => { state.dragging = null; });
      }
      wrap.appendChild(card);
      if (node.tag === "ui" || CONTAINERS.has(node.tag)) {
        const inside = el("div", { className: "neat-editor-children" });
        for (const child of node.children || []) inside.appendChild(renderNode(child, depth + 1));
        const dropInside = el("div", { className: "neat-editor-drop neat-editor-drop-inside", "data-drop": "inside" }, `drop into <${node.tag}>`);
        bindDrop(dropInside, node.key, node.children.length);
        inside.appendChild(dropInside);
        wrap.appendChild(inside);
      }
      return wrap;
    }
    const FIELD_DEFS = {
      ui: [["title", "Title", "text"], ["name", "App name", "text"], ["width", "Width", "number"], ["height", "Height", "number"], ["theme", "Theme", "select", ["auto", "dark", "light"]]],
      grid: [["cols", "Columns (1-8)", "number"]],
      heading: [["level", "Level (1-6)", "number"]],
      text: [["muted", "Muted", "boolean"]],
      label: [["muted", "Muted", "boolean"]],
      badge: [["muted", "Muted", "boolean"]],
      button: [["action", "Action", "text"], ["kind", "Kind", "select", ["", "primary", "secondary", "ghost", "danger"]], ["disabled", "Disabled", "boolean"]],
      input: [["type", "Type", "select", ["text", "password", "email", "number", "search", "url", "tel"]], ["name", "Name", "text"], ["value", "Value", "text"], ["placeholder", "Placeholder", "text"], ["min", "Min", "text"], ["max", "Max", "text"], ["step", "Step", "text"], ["disabled", "Disabled", "boolean"], ["readonly", "Read-only", "boolean"], ["required", "Required", "boolean"], ["events", "Events", "text"]],
      textarea: [["name", "Name", "text"], ["placeholder", "Placeholder", "text"], ["rows", "Rows", "number"], ["cols", "Cols", "number"], ["value", "Value", "text"], ["disabled", "Disabled", "boolean"], ["readonly", "Read-only", "boolean"], ["events", "Events", "text"]],
      checkbox: [["name", "Name", "text"], ["value", "Value", "text"], ["checked", "Checked", "boolean"], ["disabled", "Disabled", "boolean"], ["events", "Events", "text"]],
      select: [["name", "Name", "text"], ["disabled", "Disabled", "boolean"], ["events", "Events", "text"]],
      slider: [["name", "Name", "text"], ["min", "Min", "number"], ["max", "Max", "number"], ["step", "Step", "number"], ["value", "Value", "number"], ["events", "Events", "text"]],
      progress: [["value", "Value", "number"], ["max", "Max", "number"]],
      image: [["src", "Source path", "text"], ["alt", "Alt text", "text"]],
      webview: [["src", "Webpage URL", "text"], ["title", "Title", "text"], ["toolbar", "Show toolbar", "boolean"], ["sandbox", "Sandbox tokens", "text"]],
      webframe: [["src", "Webpage URL", "text"], ["title", "Title", "text"], ["toolbar", "Show toolbar", "boolean"], ["sandbox", "Sandbox tokens", "text"]],
    };
    function renderInspector() {
      const panel = el("aside", { className: "neat-editor-panel neat-editor-inspector", "data-panel": "inspector" });
      const node = selectedNode();
      const head = el("div", { className: "neat-editor-inspector-head" });
      head.appendChild(el("span", { className: "neat-editor-section-title" }, "Inspector"));
      if (node) head.appendChild(el("code", { className: "neat-editor-tag-pill" }, `<${node.tag}>`));
      panel.appendChild(head);
      const scroll = el("div", { className: "neat-editor-inspector-scroll" });
      if (!node) {
        scroll.appendChild(el("div", { className: "neat-editor-pane-hint" }, "Select an element in the preview or Layers panel."));
        panel.appendChild(scroll);
        return panel;
      }
      const hit = findNode(node.key);
      if (hit && node.tag !== "ui") {
        const actions = el("div", { className: "neat-editor-actions" });
        const makeAction = (label, action, handler, disabled = false) => {
          const className = `neat-editor-btn${action === "remove-selected" ? " neat-editor-btn-danger" : ""}`;
          const button = el("button", { className, type: "button", "data-neat-action": action, title: label, disabled: disabled || undefined }, label);
          button.addEventListener("click", () => { try { handler(); renderAll(); } catch (error) { state.status = error.message; renderStatus(); } });
          actions.appendChild(button);
        };
        makeAction("Up", "move-up", () => moveElementBy(node.key, -1), hit.index <= 0);
        makeAction("Down", "move-down", () => moveElementBy(node.key, 1), hit.index >= hit.parent.children.length - 1);
        makeAction("Duplicate", "duplicate-selected", () => duplicateElement(node.key));
        makeAction("Remove", "remove-selected", () => removeElement(node.key));
        scroll.appendChild(actions);
      }
      const common = [["id", "ID", "text"], ["class", "CSS classes", "text"], ["aria-label", "ARIA label", "text"]];
      const fields = [...common, ...(FIELD_DEFS[node.tag] || [])];
      const fieldsWrap = el("div", { className: "neat-editor-fields" });
      for (const [name, label, type, choices] of fields) {
        const field = el("div", { className: "neat-editor-field" });
        field.appendChild(el("label", {}, label));
        let control;
        if (type === "select") {
          control = el("select", { "data-prop": name });
          const defaults = { theme: "auto", type: "text", kind: "" };
          const current = String(node.attrs[name] ?? defaults[name] ?? "");
          for (const choice of choices) {
            const option = el("option", { value: choice }, choice === "" ? "default" : choice);
            if (current === choice) option.selected = true;
            control.appendChild(option);
          }
        } else if (type === "boolean") {
          control = el("select", { "data-prop": name });
          const raw = String(node.attrs[name] ?? "false").trim().toLowerCase();
          const current = ["true", "1", "yes", "on", ""].includes(raw) ? "true" : "false";
          for (const choice of ["false", "true"]) {
            const option = el("option", { value: choice }, choice);
            if (current === choice) option.selected = true;
            control.appendChild(option);
          }
        } else control = el("input", { "data-prop": name, type, value: node.attrs[name] || "" });
        control.addEventListener("change", (event) => { updateAttr(name, event.target.value); renderAll(); });
        field.appendChild(control);
        fieldsWrap.appendChild(field);
      }
      if (TEXT_TAGS.has(node.tag)) {
        const field = el("div", { className: "neat-editor-field" });
        field.appendChild(el("label", {}, node.tag === "option" ? "Label" : "Text"));
        const area = el("textarea", { "data-prop": "text", rows: "3" });
        area.value = node.text || "";
        area.addEventListener("change", (event) => { updateText(event.target.value); renderAll(); });
        field.appendChild(area);
        fieldsWrap.appendChild(field);
      }
      scroll.appendChild(fieldsWrap);
      if (node.tag === "select") {
        const addOption = el("button", { className: "neat-editor-btn", type: "button" }, "+ Option");
        addOption.addEventListener("click", () => { node.children.push(defaultElement("option")); markDirty(); renderAll(); });
        scroll.appendChild(addOption);
      }
      const cssTitle = el("div", { className: "neat-editor-section-title" });
      cssTitle.appendChild(el("span", {}, "Stylesheet"));
      cssTitle.appendChild(el("span", { className: "neat-editor-section-note" }, "app.ui.css"));
      scroll.appendChild(cssTitle);
      const cssArea = el("textarea", { className: "neat-editor-css", "data-prop": "css", rows: "10", spellcheck: "false", "aria-label": "Application CSS" });
      cssArea.value = state.css;
      cssArea.addEventListener("change", (event) => { updateCss(event.target.value); renderAll(); });
      scroll.appendChild(cssArea);
      panel.appendChild(scroll);
      return panel;
    }
    const PANEL_META = {
      palette: { label: "Elements" },
      layers: { label: "Layers" },
      inspector: { label: "Inspector" },
    };
    function panelSide(id) {
      if (state.panelLayout.left.includes(id)) return "left";
      if (state.panelLayout.right.includes(id)) return "right";
      return null;
    }
    function movePanelSide(id, side) {
      const from = panelSide(id);
      if (!from || from === side) return;
      state.panelLayout[from] = state.panelLayout[from].filter((entry) => entry !== id);
      if (!state.panelLayout[side].includes(id)) state.panelLayout[side].push(id);
    }
    function movePanelOrder(id, delta) {
      const side = panelSide(id);
      if (!side) return;
      const list = state.panelLayout[side];
      const index = list.indexOf(id);
      const target = index + delta;
      if (index < 0 || target < 0 || target >= list.length) return;
      [list[index], list[target]] = [list[target], list[index]];
    }
    function renderPanel(id) {
      if (id === "palette") return renderPalette();
      if (id === "layers") return renderLayers();
      if (id === "inspector") return renderInspector();
      return null;
    }
    function renderLayoutMenu() {
      const menu = el("div", { className: "neat-editor-layout-menu", "data-neat-role": "layout-menu", role: "dialog", "aria-label": "Panel layout" });
      menu.appendChild(el("div", { className: "neat-editor-layout-title" }, "Panel layout"));
      for (const side of ["left", "right"]) {
        const group = el("div", { className: "neat-editor-layout-group" });
        group.appendChild(el("div", { className: "neat-editor-layout-group-title" }, side === "left" ? "Left sidebar" : "Right sidebar"));
        const list = state.panelLayout[side];
        if (!list.length) group.appendChild(el("div", { className: "neat-editor-layout-empty" }, "No panels"));
        list.forEach((id, index) => {
          const meta = PANEL_META[id];
          const row = el("div", { className: "neat-editor-layout-row", "data-panel": id });
          row.appendChild(el("span", { className: "neat-editor-layout-name" }, meta.label));
          const make = (label, action, title, disabled, handler) => {
            const button = el("button", { type: "button", className: "neat-editor-layout-btn", "data-layout-action": action, "data-panel": id, title, "aria-label": title, disabled: disabled || undefined }, label);
            button.addEventListener("click", (event) => { event.stopPropagation?.(); try { handler(); } catch (error) { state.status = error.message; } renderAll(); });
            row.appendChild(button);
          };
          make("↑", "up", `Move ${meta.label} up`, index === 0, () => movePanelOrder(id, -1));
          make("↓", "down", `Move ${meta.label} down`, index === list.length - 1, () => movePanelOrder(id, 1));
          const other = side === "left" ? "right" : "left";
          make(other === "right" ? "→" : "←", `move-${other}`, `Move ${meta.label} to the ${other} sidebar`, false, () => movePanelSide(id, other));
          group.appendChild(row);
        });
        menu.appendChild(group);
      }
      menu.appendChild(el("div", { className: "neat-editor-layout-hint" }, "Move Elements, Layers, and Inspector between sidebars, or reorder them within a sidebar."));
      return menu;
    }
    function renderStatus() {
      if (host?.querySelector) {
        const node = host.querySelector("[data-neat-role='status']");
        if (node) node.textContent = state.status;
      }
    }
    function renderAll() {
      if (!host || !doc) return;
      try { state.resizeObserver?.disconnect?.(); } catch {}
      state.resizeObserver = null;
      state.previewStage = null;
      state.previewDevice = null;
      state.previewFrame = null;
      host.replaceChildren();
      {
        const wrapper = el("section", { className: "neat-editor", "data-neat-editor": "true" });
        const header = el("header", { className: "neat-editor-header" });
        const brand = el("div", { className: "neat-editor-brand" });
        brand.appendChild(el("strong", {}, "Neat UI Editor"));
        brand.appendChild(el("span", { className: "neat-editor-brand-sub" }, "XML + CSS"));
        header.appendChild(brand);
        const actions = el("div", { className: "neat-editor-header-actions" });
        const pathInput = el("input", { className: "neat-editor-path", "data-neat-role": "project-path", placeholder: "Project folder (optional)", "aria-label": "Project folder", value: state.projectPath });
        pathInput.value = state.projectPath;
        pathInput.addEventListener("change", (event) => {
          try { setProjectPath(event.target.value); state.status = state.projectPath ? `Project folder: ${state.projectPath}.` : "Project folder: workspace root."; }
          catch (error) { state.status = error.message; }
          renderAll();
        });
        actions.appendChild(pathInput);
        const addBtn = (label, action, primary = false, handler = null) => {
          const btn = el("button", { type: "button", className: `neat-editor-btn${primary ? " neat-editor-btn-primary" : ""}`, "data-neat-action": action }, label);
          btn.addEventListener("click", async () => {
            try { if (handler) await handler(); } catch (error) { state.status = error.message; renderStatus(); renderAll(); }
          });
          actions.appendChild(btn);
          return btn;
        };
        const layoutBtn = addBtn("Layout", "layout", false, () => { state.layoutOpen = !state.layoutOpen; renderAll(); });
        layoutBtn.setAttribute("aria-expanded", state.layoutOpen ? "true" : "false");
        addBtn("New", "new", false, () => { state.layoutOpen = false; newDocument(); });
        addBtn("Load", "load", false, async () => { if (await load()) { state.layoutOpen = false; renderAll(); } });
        const previewBtn = addBtn("Preview", "preview", false, () => { state.preview = !state.preview; renderAll(); });
        previewBtn.setAttribute("aria-pressed", state.preview ? "true" : "false");
        addBtn("Save", "save", false, async () => { await save(); renderAll(); });
        addBtn("Create App", "create", true, async () => { await save({ createApp: true }); renderAll(); });
        header.appendChild(actions);
        wrapper.appendChild(header);
        if (state.layoutOpen) wrapper.appendChild(renderLayoutMenu());
        wrapper.appendChild(el("div", { className: "neat-editor-status", "data-neat-role": "status" }, state.status));
        const leftPanels = state.panelLayout.left;
        const rightPanels = state.panelLayout.right;
        const bodyClass = `neat-editor-body${leftPanels.length ? "" : " no-left"}${rightPanels.length ? "" : " no-right"}`;
        const body = el("div", { className: bodyClass });
        if (leftPanels.length) {
          const left = el("aside", { className: "neat-editor-sidebar left", "data-neat-role": "left-sidebar" });
          for (const id of leftPanels) { const panel = renderPanel(id); if (panel) left.appendChild(panel); }
          body.appendChild(left);
        }
        const center = el("div", { className: "neat-editor-center" });
        let previewStageRef = null;
        if (state.preview) {
          const size = resolvePreviewSize();
          let appInfo = { width: 960, height: 640, aspect: "3:2" };
          try {
            const built = generated();
            appInfo = { width: built.manifest.width, height: built.manifest.height, aspect: aspectLabel(built.manifest.width, built.manifest.height) };
          } catch {}
          const previewPane = el("section", { className: "neat-editor-preview-pane" });
          const previewHead = el("div", { className: "neat-editor-pane-head" });
          previewHead.appendChild(el("span", { className: "neat-editor-pane-title" }, "Live preview"));
          const controls = el("div", { className: "neat-editor-preview-controls" });
          const deviceSelect = el("select", { className: "neat-editor-device-select", "data-neat-role": "device", "aria-label": "Preview aspect ratio and resolution preset" });
          let lastGroup = "";
          let optGroup = null;
          for (const preset of DEVICE_PRESETS) {
            if (preset.group !== lastGroup) {
              lastGroup = preset.group;
              optGroup = el("optgroup", { label: preset.group });
              deviceSelect.appendChild(optGroup);
            }
            const option = el("option", { value: preset.id }, deviceOptionLabel(preset, appInfo));
            if (preset.id === (DEVICE_PRESETS_BY_ID[state.devicePreset] ? state.devicePreset : "app")) option.selected = true;
            optGroup.appendChild(option);
          }
          deviceSelect.addEventListener("change", (event) => {
            state.devicePreset = DEVICE_PRESETS_BY_ID[event.target.value] ? event.target.value : "app";
            renderAll();
          });
          controls.appendChild(deviceSelect);
          const scaleMeta = el("span", { className: "neat-editor-preview-meta", "data-neat-role": "preview-scale", title: "Preview scale" }, "100%");
          controls.appendChild(scaleMeta);
          previewHead.appendChild(controls);
          previewPane.appendChild(previewHead);
          const previewBody = el("div", { className: "neat-editor-preview-body" });
          const stage = el("div", { className: "neat-editor-preview-stage" });
          const device = el("div", { className: "neat-editor-preview-device" });
          const frame = el("iframe", { className: "neat-editor-preview", title: "Neat preview", sandbox: "allow-same-origin" });
          frame.setAttribute("srcdoc", previewHtml());
          if (frame.style) { frame.style.width = `${size.width}px`; frame.style.height = `${size.height}px`; }
          frame.addEventListener("load", () => { try { attachPreviewInteractions(); } catch {} });
          device.appendChild(frame);
          stage.appendChild(device);
          previewBody.appendChild(stage);
          previewPane.appendChild(previewBody);
          center.appendChild(previewPane);
          previewStageRef = { stage, device, frame };
        } else {
          const hidden = el("div", { className: "neat-editor-preview-hidden" });
          hidden.appendChild(el("span", {}, "Live preview hidden"));
          const show = el("button", { type: "button", className: "neat-editor-btn", "data-neat-action": "show-preview" }, "Show preview");
          show.addEventListener("click", () => { state.preview = true; renderAll(); });
          hidden.appendChild(show);
          center.appendChild(hidden);
        }
        body.appendChild(center);
        if (rightPanels.length) {
          const right = el("aside", { className: "neat-editor-sidebar right", "data-neat-role": "right-sidebar" });
          for (const id of rightPanels) { const panel = renderPanel(id); if (panel) right.appendChild(panel); }
          body.appendChild(right);
        }
        wrapper.appendChild(body);
        host.appendChild(wrapper);
        if (previewStageRef) {
          state.previewStage = previewStageRef.stage;
          state.previewDevice = previewStageRef.device;
          state.previewFrame = previewStageRef.frame;
          bindPreviewResize(previewStageRef.stage);
          applyPreviewScale();
          if (typeof requestAnimationFrame === "function") requestAnimationFrame(() => applyPreviewScale());
          try { attachPreviewInteractions(); } catch {}
        }
      }
    }
    function mount(container) {
      host = container;
      renderAll();
      return () => { if (host === container) host = null; };
    }
    function openPanel() {
      try { if (api?.app?.openPanel) api.app.openPanel("ui-editor"); } catch {}
    }
    function dispose() {
      if (state.disposed) return;
      state.disposed = true;
      try { state.resizeObserver?.disconnect?.(); } catch {}
      state.resizeObserver = null;
      if (state.resizeHandler && typeof window !== "undefined" && typeof window.removeEventListener === "function") {
        try { window.removeEventListener("resize", state.resizeHandler); } catch {}
      }
      state.resizeHandler = null;
      for (const root of [...state.roots]) { try { root.cleanup?.(); } catch {} }
      state.roots.clear();
      while (styleRemove.length) { try { styleRemove.pop()(); } catch {} }
    }
    if (api?.ui?.registerPanel) {
      try { api.ui.registerPanel({ id: "ui-editor", title: "Neat UI Editor", mount }); } catch {}
    }
    return {
      openPanel, mount, dispose, load, save, newDocument, addElement, moveElement, moveElementBy, removeElement,
      duplicateElement, select, selectedNode, updateAttr, updateText, updateCss, setProjectPath,
      detectProject: scanUiProjects, refreshProjectDetection, openProject, hasUiProject,
      toXml: xml, generated, previewHtml, mainSource, listUiProjects: () => [...state.uiProjects],
      getState: () => ({ root: state.root, selected: state.selected, css: state.css, projectPath: state.projectPath, status: state.status, preview: state.preview, devicePreset: state.devicePreset, panelLayout: { left: [...state.panelLayout.left], right: [...state.panelLayout.right] }, layoutOpen: state.layoutOpen, uiProjects: [...state.uiProjects], dirty: state.dirty }),
      setPreview: (visible) => { state.preview = Boolean(visible); },
      setStatus: (text) => { state.status = String(text); },
    };
  }

  return {
    PALETTE, PALETTE_BY_TAG, ALLOWED_TAGS, BASE_CSS, RUNTIME_JS, EDITOR_CSS,
    DEVICE_PRESETS, DEVICE_PRESETS_BY_ID, aspectLabel,
    parseXml, serializeXml, compileUi, packBytes, crc32, defaultRoot, defaultElement,
    sourcePackPath, extractNeatSourceRefs, prepareSourcePacks,
    createController,
  };
})();
