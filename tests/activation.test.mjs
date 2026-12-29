import test from "node:test";
import assert from "node:assert/strict";
import { activate } from "../plugin/main.js";
import { createMockArc } from "./mock-arc.mjs";

const HELLO = `using std;

public void Main() {
    Console.WriteLine("Hello from Nife");
}
`;

const UNFORMATTED = `using std;
public void Main(){Console.WriteLine("Hello from Nife");}
`;

const FORMATTED = `using std;

public void Main() {
    Console.WriteLine("Hello from Nife");
}
`;

const INVALID = `using std;
public void Main() {
    Console.WriteLine("oops";
}
`;

function setup(overrides = {}) {
  const mock = createMockArc({
    files: {
      "build/nifec": "fake compiler",
      "examples/hello.nife": HELLO,
      "examples/broken.nife": `using std;\npublic void Main() {\n    i32 x = "bad";\n}\n`,
      "lib/Math.nife": `namespace Math;\nusing std;\npublic f64 Abs(f64 x) => x < 0.0 ? -x : x;\n`,
      ...(overrides.files ?? {}),
    },
    config: {
      target: "linux-x64",
      diagnoseOnSave: false,
      ...(overrides.config ?? {}),
    },
    exec: overrides.exec ?? (() => ({ code: 0, stdout: "", stderr: "" })),
    spawn: overrides.spawn,
    showInputBox: overrides.showInputBox,
    showQuickPick: overrides.showQuickPick,
    platform: overrides.platform,
  });
  mock.api.__setActiveEditor(overrides.active ?? "examples/hello.nife");
  return mock;
}

const tick = (ms = 15) => new Promise((resolve) => setTimeout(resolve, ms));

test("activates contributions, language providers, commands, shortcuts and status", async (t) => {
  const { api, state } = setup();
  const cleanup = await activate(api);
  t.after(() => cleanup());

  assert.ok(state.configSchema, "configuration schema registered");
  for (const key of ["compilerPath", "libraryPath", "target", "outputDirectory", "programArgs", "diagnoseOnSave", "formatOnSave", "stopOnEntry"]) {
    assert.ok(state.configSchema.properties[key], `missing config property ${key}`);
  }
  assert.equal(state.languages.length, 1);
  assert.equal(state.languages[0].id, "nife");
  assert.ok(state.languages[0].monarch, "monarch tokenizer present");
  assert.ok(state.providers.length >= 7, "language providers registered");
  for (const kind of ["completion", "hover", "definition", "signatureHelp", "documentSymbol", "workspaceSymbol", "folding"]) {
    assert.ok(state.providers.some((entry) => entry.kind === kind), `missing provider ${kind}`);
  }
  for (const id of [
    "new-project", "build", "format", "run", "run-with-args", "run-in-terminal", "stop-run",
    "debug.start", "debug.pause", "debug.step-over", "debug.step-into", "debug.step-out",
    "debug.stop", "debug.restart", "debug.toggle-breakpoint", "debug.open", "select-target", "ui-editor",
  ]) {
    assert.ok(state.commands.has(`arc-nife:${id}`), `missing command ${id}`);
  }
  const shortcuts = new Map(state.keybindings.map((entry) => [entry.commandId.replace(/^arc-nife:/, ""), entry.shortcut]));
  assert.equal(shortcuts.get("build"), "Ctrl+Shift+B");
  assert.equal(shortcuts.get("format"), "Shift+Alt+F");
  assert.equal(shortcuts.get("run"), "Ctrl+F5");
  assert.equal(shortcuts.get("debug.start"), "F5");
  assert.equal(shortcuts.get("debug.step-over"), "F10");
  assert.equal(shortcuts.get("debug.step-into"), "F11");
  assert.equal(shortcuts.get("debug.step-out"), "Shift+F11");
  assert.equal(shortcuts.get("debug.stop"), "Shift+F5");
  assert.equal(shortcuts.get("debug.toggle-breakpoint"), "F9");
  assert.equal(state.actions.length, 4);
  assert.equal(state.actions.some((action) => action.id === "ui-editor"), false);
  assert.equal(state.contextMenuItems.length, 3);
  assert.ok(state.statusItems.has("status"));
  assert.equal(state.context.get("arc-nife.enabled"), true);
  assert.ok(state.panels.get("debugger"), "debugger panel registered");
  assert.ok(state.panels.get("new-project"), "new project panel registered");
  assert.equal(state.panels.get("new-project").title, "New Nife Project");
  assert.ok(state.panels.get("ui-editor"), "Neat UI editor panel registered");
  assert.equal(state.panels.get("ui-editor").title, "Neat UI Editor");
  await state.commands.get("arc-nife:new-project").run();
  assert.ok(state.openedPanels.includes("new-project"));
  const newAction = state.actions.find((action) => action.id === "new-project");
  assert.ok(newAction);
  newAction.onClick();
  assert.equal(state.openedPanels.filter((id) => id === "new-project").length, 2);
  // Without a UI app, the editor command routes into New Project instead of creating a blank editor.
  await state.commands.get("arc-nife:ui-editor").run();
  assert.equal(state.openedPanels.filter((id) => id === "new-project").length, 3);
  assert.equal(state.openedPanels.includes("ui-editor"), false);
});

test("toolbar uses distinct themed icons, shows shortcuts and releases icons", async () => {
  const { api, state } = setup();
  const icons = new Map();
  api.icons.register = (name, svg) => {
    icons.set(name, svg);
    return () => icons.delete(name);
  };
  const cleanup = await activate(api);
  assert.equal(new Set(state.actions.map(({ icon }) => icons.get(icon))).size, 4);
  for (const { id, label, title, icon } of state.actions) {
    assert.match(icons.get(icon), /stroke="currentColor"/);
    assert.match(icons.get(icon), /<path\b[^>]*fill="none"/);
    assert.match(label, /Nife/);
    if (id === "new-project") continue;
    const command = id === "debug" ? "debug.start" : id;
    const binding = state.keybindings.find(({ commandId }) => commandId === command);
    assert.ok(title.includes(`(${binding.shortcut})`));
  }
  cleanup();
  assert.equal(icons.size, 0);
});

test("toolbar keeps built-in icons when registration is unavailable or fails", async () => {
  for (const icons of [undefined, { register() { throw new Error("Unsupported icon"); } }]) {
    const { api, state } = setup();
    api.icons = icons;
    const cleanup = await activate(api);
    assert.deepEqual(state.actions.map(({ icon }) => icon), ["puzzle", "puzzle", "globe", "server"]);
    cleanup();
  }
});

test("shows UI editor toolbar action only when a UI app exists and opens the detected project", async () => {
  const { api, state } = setup({
    files: {
      "demo/src/app.ui.xml": '<ui title="Detected UI" width="800" height="600"><col><heading level="1">Detected</heading></col></ui>',
      "demo/src/app.ui.css": ".app { gap: 8px; }\n",
      "demo/src/main.nife": 'using Neat;\npublic i32 Main() => Neat.Run("Detected UI", 800, 600, "demo/src/app.ui.xml", "demo/src/app.ui.css");\n',
    },
  });
  const cleanup = await activate(api);
  assert.equal(state.actions.length, 5);
  const uiAction = state.actions.find((action) => action.id === "ui-editor");
  assert.ok(uiAction, "UI editor action registered for detected UI app");
  assert.equal(uiAction.label, "Nife UI Editor");
  await state.commands.get("arc-nife:ui-editor").run();
  assert.ok(state.openedPanels.includes("ui-editor"));
  uiAction.onClick();
  await tick(20);
  assert.equal(state.openedPanels.filter((id) => id === "ui-editor").length, 2);

  // Removing the UI app on workspace change hides the stale toolbar action via injected CSS.
  state.files.delete("demo/src/app.ui.xml");
  api.workspace = "/other";
  state.workspace = "/other";
  for (const handler of state.eventHandlers.get("workspace:changed") ?? []) handler({ path: "/other" });
  await tick(30);
  assert.ok(state.styles.some((css) => css.includes('[data-toolbar-id="arc-nife:ui-editor"]')));
  cleanup();
});

test("registers the Nife file icon and ignores unsupported registers", async () => {
  const { api } = setup();
  const registered = [];
  api.files.registerIcon = (definition) => {
    registered.push(definition);
    return () => {
      registered.length = 0;
    };
  };
  const cleanup = await activate(api);
  assert.equal(registered.length, 1);
  assert.deepEqual(registered[0].extensions, ["nife"]);
  assert.match(registered[0].svg, /<svg\b/);
  cleanup();
  assert.equal(registered.length, 0);

  for (const registerIcon of [undefined, () => { throw new Error("Unsupported icon"); }]) {
    const unsupported = setup();
    unsupported.api.files.registerIcon = registerIcon;
    const dispose = await activate(unsupported.api);
    dispose();
  }
});

test("build command compiles the active file and reports success", async (t) => {
  const { api, state } = setup();
  const cleanup = await activate(api);
  t.after(() => cleanup());
  await tick();

  const result = await state.commands.get("arc-nife:build").run();
  assert.equal(result.ok, true);
  assert.ok(state.saveCalls.includes("examples/hello.nife"));
  const compile = state.execCalls.at(-1);
  assert.equal(compile.executable, "/workspace/build/nifec");
  assert.deepEqual(compile.args, ["--target", "linux-x64", "-o", "build/nife/hello", "--lib-dir", "/workspace/lib", "examples/hello.nife"]);
  assert.equal(compile.opts.cwd, "/workspace");
  assert.match(api.__outputText(), /Build succeeded: build\/nife\/hello/);
  assert.ok(state.notifications.some((entry) => /Nife build succeeded/.test(entry.message)));
  assert.equal(state.statusItems.get("status").text, "Nife: Build succeeded");
  assert.equal(state.diagnostics.get("nife").markers.size, 0);
});

test("build compiles Neat XML/CSS source directly without generating packs or ui files", async (t) => {
  const source = 'using Neat;\npublic i32 Main() => Neat.Run("Demo", 800, 600, "demo/src/app.ui.xml", "demo/src/app.ui.css");\n';
  const { api, state } = setup({
    active: "demo/src/main.nife",
    files: {
      "demo/src/main.nife": source,
      "demo/src/app.ui.xml": '<ui title="Demo" width="800" height="600"><col><heading level="1">Demo</heading></col></ui>',
      "demo/src/app.ui.css": ".app { gap: 10px; }\n",
    },
    exec: () => ({ code: 0, stdout: "", stderr: "" }),
  });
  const cleanup = await activate(api);
  t.after(() => cleanup());
  await tick();
  const filesBefore = [...state.files.keys()];
  const result = await state.commands.get("arc-nife:build").run();
  assert.equal(result.ok, true);
  const filesAfter = [...state.files.keys()];
  assert.equal(state.files.has("demo/src/app.ui.nwap"), false);
  assert.equal(filesAfter.some((path) => path.startsWith("demo/ui/")), false);
  assert.deepEqual(filesAfter, filesBefore);
  assert.doesNotMatch(api.__outputText(), /Prepared Neat pack/);
});

test("build failure publishes compiler diagnostics with mapped offsets", async (t) => {
  const { api, state } = setup({
    active: "examples/broken.nife",
    exec: () => ({
      code: 1,
      stdout: "",
      stderr: "/workspace/examples/broken.nife:3:13: error[E0310]: type mismatch: expected 'i32', found 'str'\n",
    }),
  });
  const cleanup = await activate(api);
  t.after(() => cleanup());
  await tick();

  const result = await state.commands.get("arc-nife:build").run();
  assert.equal(result.ok, false);
  const markers = state.diagnostics.get("nife").markers.get("examples/broken.nife");
  assert.equal(markers.length, 1);
  assert.equal(markers[0].severity, "error");
  assert.equal(markers[0].code, "E0310");
  assert.match(markers[0].message, /type mismatch/);
  const lines = `using std;\npublic void Main() {\n    i32 x = "bad";\n}\n`.split("\n");
  const expected = lines[0].length + 1 + lines[1].length + 1 + 12;
  assert.equal(markers[0].from, expected);
  assert.equal(state.statusItems.get("status").text, "Nife: 1 error");
  assert.ok(api.__outputText().includes("error[E0310]"));
  assert.ok(state.notifications.some((entry) => /Nife build failed/.test(entry.message)));
});

test("unlocated compiler errors still mark the active file", async (t) => {
  const { api, state } = setup({
    exec: () => ({ code: 1, stdout: "", stderr: "nifec: library 'Missing' not found\n" }),
  });
  const cleanup = await activate(api);
  t.after(() => cleanup());
  await tick();
  const result = await state.commands.get("arc-nife:build").run();
  assert.equal(result.ok, false);
  const markers = state.diagnostics.get("nife").markers.get("examples/hello.nife");
  assert.ok(markers && markers.length === 1);
  assert.match(markers[0].message, /library 'Missing' not found/);
});

test("diagnoseOnSave compiles quietly and updates diagnostics", async (t) => {
  let fail = false;
  const { api, state } = setup({
    config: { diagnoseOnSave: true },
    exec: () => fail
      ? { code: 1, stdout: "", stderr: "/workspace/examples/hello.nife:3:5: error[E0321]: use of undeclared identifier 'x'\n" }
      : { code: 0, stdout: "", stderr: "" },
  });
  const cleanup = await activate(api);
  t.after(() => cleanup());
  await tick();
  const beforeNotifications = state.notifications.length;
  const beforeShow = state.outputChannels[0].showCount;

  api.__emitSaved("examples/hello.nife");
  await tick(40);
  assert.equal(state.execCalls.length, 1);
  assert.equal(state.notifications.length, beforeNotifications);
  assert.equal(state.outputChannels[0].showCount, beforeShow);
  assert.equal(state.diagnostics.get("nife").markers.size, 0);

  fail = true;
  api.__emitSaved("examples/hello.nife");
  await tick(40);
  assert.equal(state.execCalls.length, 2);
  const markers = state.diagnostics.get("nife").markers.get("examples/hello.nife");
  assert.equal(markers.length, 1);
  assert.equal(markers[0].code, "E0321");
  assert.equal(state.notifications.length, beforeNotifications);
  assert.equal(state.statusItems.get("status").text, "Nife: 1 error");
});

test("manual build is not blocked when saving emits the saved event", async (t) => {
  const { api, state } = setup({ config: { diagnoseOnSave: true } });
  const cleanup = await activate(api);
  t.after(() => cleanup());
  await tick();
  api.editor.save = async (path) => {
    state.saveCalls.push(path);
    api.__emitSaved(path);
    return true;
  };
  const result = await state.commands.get("arc-nife:build").run();
  assert.equal(result.ok, true);
  assert.equal(state.execCalls.length, 1, "save-triggered diagnose does not race the manual build");
  assert.ok(state.notifications.some((entry) => /Nife build succeeded/.test(entry.message)));
  assert.ok(!state.notifications.some((entry) => /already running/.test(entry.message)));
});

test("run compiles, spawns with configured args, streams output, and exits", async (t) => {
  const { api, state } = setup({
    config: { programArgs: "base64 hello", diagnoseOnSave: false },
  });
  const cleanup = await activate(api);
  t.after(() => cleanup());
  await tick();

  const ok = await state.commands.get("arc-nife:run").run();
  assert.equal(ok, true);
  assert.equal(state.spawnCalls.length, 1);
  const spawn = state.spawnCalls[0];
  assert.equal(spawn.executable, "/workspace/build/nife/hello");
  assert.deepEqual(spawn.args, ["base64", "hello"]);
  assert.equal(spawn.opts.cwd, "/workspace");
  const proc = state.processes[0];
  proc.stdout("aGVsbG8=");
  proc.stderr("warn");
  proc.exit(0);
  assert.match(api.__outputText(), /aGVsbG8=/);
  assert.match(api.__outputText(), /warn/);
  assert.match(api.__outputText(), /aGVsbG8=warn\nProcess exited with code 0/);
  assert.equal(state.statusItems.get("status").text, "Nife: Exited (0)");
});

test("run with arguments prompts, run in terminal quotes, and stop kills the process", async (t) => {
  let prompted = "";
  let placeholder = "";
  const { api, state } = setup({
    config: { programArgs: "", diagnoseOnSave: false },
    showInputBox: async (options) => {
      prompted = options.value;
      placeholder = options.placeHolder;
      return "hex 'two words'";
    },
  });
  const cleanup = await activate(api);
  t.after(() => cleanup());
  await tick();

  await state.commands.get("arc-nife:build").run();
  state.saveCalls.length = 0;
  const ran = await state.commands.get("arc-nife:run-with-args").run();
  assert.equal(ran, true);
  assert.equal(prompted, "");
  assert.equal(placeholder, "Ada 'two words'");
  assert.deepEqual(state.spawnCalls.at(-1).args, ["hex", "two words"]);

  const firstProcess = state.processes.at(-1);
  assert.equal(firstProcess.stopped, false);
  const terminalRan = await state.commands.get("arc-nife:run-in-terminal").run();
  assert.equal(terminalRan, true);
  assert.equal(firstProcess.stopped, true, "starting another run stops the previous binary before compiling");
  assert.equal(state.openedTerminals.length, 1);
  assert.equal(state.openedTerminals[0], "'./build/nife/hello'");

  state.config.set("programArgs", "hex 'two words'");
  await state.commands.get("arc-nife:run-in-terminal").run();
  assert.equal(state.openedTerminals.at(-1), "'./build/nife/hello' 'hex' 'two words'");

  state.config.set("programArgs", "");
  assert.equal(await state.commands.get("arc-nife:run").run(), true);
  const running = state.processes.at(-1);
  assert.notEqual(running, firstProcess);
  const stopped = await state.commands.get("arc-nife:stop-run").run();
  assert.equal(stopped, true);
  assert.equal(running.stopped, true);
  assert.equal(state.statusItems.get("status").text, "Nife: Stopped");
});

test("debug command toggles breakpoints, pauses, continues, and exits", async (t) => {
  const { api, state } = setup();
  const cleanup = await activate(api);
  t.after(() => cleanup());
  await tick();

  api.__setActiveEditor("examples/hello.nife", 4);
  const toggled = await state.commands.get("arc-nife:debug.toggle-breakpoint").run();
  assert.deepEqual(toggled, { path: "examples/hello.nife", line: 4, enabled: true });
  assert.deepEqual(api.storage.workspace.get("breakpoints", {}), { "examples/hello.nife": [4] });

  const session = await state.commands.get("arc-nife:debug.start").run();
  assert.ok(session, "debug session started");
  assert.ok(state.openedPanels.includes("debugger"));
  await tick(30);
  const paused = session.getState();
  assert.equal(paused.status, "paused");
  assert.equal(paused.reason, "breakpoint");
  assert.equal(paused.frames[0].path, "examples/hello.nife");
  assert.equal(paused.frames[0].line, 4);

  const continued = await state.commands.get("arc-nife:debug.start").run();
  assert.equal(continued, session);
  await tick(40);
  const ended = session.getState();
  assert.equal(ended.status, "exited");
  assert.equal(ended.exitCode, 0);
  assert.match(ended.output ?? "", /Hello from Nife/);

  api.__setActiveEditor("examples/hello.nife", 4);
  const toggledOff = await state.commands.get("arc-nife:debug.toggle-breakpoint").run();
  assert.deepEqual(toggledOff, { path: "examples/hello.nife", line: 4, enabled: false });
  assert.deepEqual(api.storage.workspace.get("breakpoints", {}), {});
});

test("workspace change resets status and cleanup releases listeners and watchers", async (t) => {
  const { api, state } = setup();
  const cleanup = await activate(api);
  await tick();
  api.events.emit("workspace:changed", { path: "/workspace" });
  assert.equal(state.statusItems.get("status").text, "Nife: Idle");
  assert.ok(state.watched.length >= 1);

  cleanup();
  assert.equal(state.context.get("arc-nife.enabled"), false);
  assert.equal(state.watched.length, 0);
  assert.equal(state.providers.length, 0);
  assert.equal(state.keybindings.length, 0);
  assert.equal(state.eventHandlers.get("workspace:changed")?.size ?? 0, 0);
  assert.equal(state.editorHandlers.get("saved")?.size ?? 0, 0);
  assert.equal(state.editorHandlers.get("willSave")?.size ?? 0, 0);
});

test("diagnoseOnSave skips library modules without Main and Build explains why", async (t) => {
  const { api, state } = setup({
    active: "lib/Math.nife",
    config: { diagnoseOnSave: true },
  });
  const cleanup = await activate(api);
  t.after(() => cleanup());
  await tick();

  api.__emitSaved("lib/Math.nife");
  await tick(40);
  assert.equal(state.execCalls.length, 0, "library save does not invoke nifec");
  assert.equal(state.diagnostics.get("nife").markers.size, 0);
  assert.equal(state.notifications.length, 0);

  const result = await state.commands.get("arc-nife:build").run();
  assert.equal(result.ok, false);
  assert.equal(result.skipped, true);
  assert.match(result.error, /No public Main function/);
  assert.equal(state.execCalls.length, 0);
  assert.ok(state.notifications.some((entry) => /No public Main function/.test(entry.message)));
});

test("context menu targets explicit files and rejects directory targets", async (t) => {
  const { api, state } = setup({
    files: {
      "examples/other.nife": `using std;\n\npublic void Main() {\n    Console.WriteLine("Other");\n}\n`,
    },
  });
  const cleanup = await activate(api);
  t.after(() => cleanup());
  await tick();

  const buildItem = state.contextMenuItems.find((item) => item.id === "nife-build");
  const runItem = state.contextMenuItems.find((item) => item.id === "nife-run");
  const debugItem = state.contextMenuItems.find((item) => item.id === "nife-debug");
  assert.ok(buildItem && runItem && debugItem);

  assert.equal(await buildItem.onClick({ target: { kind: "directory", path: "examples" } }), null);
  assert.equal(await runItem.onClick({ target: { kind: "directory", path: "examples" } }), false);
  assert.equal(state.execCalls.length, 0, "directory actions do not fall back to the active file");
  assert.ok(state.notifications.some((entry) => /Open a \.nife file first/.test(entry.message)));

  assert.equal(await runItem.onClick({ target: { kind: "file", path: "examples/other.nife" } }), true);
  assert.equal(state.spawnCalls.at(-1).executable, "/workspace/build/nife/other");

  const session = await debugItem.onClick({ target: { kind: "file", path: "examples/other.nife" } });
  assert.ok(session, "context debug starts a debug session");
  await tick(40);
  assert.equal(session.getState().status, "exited");
  assert.match(session.getState().output ?? "", /Other/);
});

test("POSIX terminal commands always single-quote arguments including shell metacharacters", async (t) => {
  const { api, state } = setup({
    config: { programArgs: `#tag ~/file 'a b' "$HOME" a;b "it's"` },
  });
  const cleanup = await activate(api);
  t.after(() => cleanup());
  await tick();
  assert.equal(await state.commands.get("arc-nife:run-in-terminal").run(), true);
  assert.equal(
    state.openedTerminals.at(-1),
    `'./build/nife/hello' '#tag' '~/file' 'a b' '$HOME' 'a;b' 'it'\\''s'`,
  );
});

test("Windows args preserve backslashes and terminal uses an encoded PowerShell command", async (t) => {
  const { api, state } = setup({
    platform: "windows",
    config: {
      target: "windows-x64",
      programArgs: `C:\\work\\file.nife "two words" "it's" a&calc`,
    },
  });
  const cleanup = await activate(api);
  t.after(() => cleanup());
  await tick();

  assert.equal(await state.commands.get("arc-nife:run").run(), true);
  const spawn = state.spawnCalls.at(-1);
  assert.equal(spawn.executable, "/workspace/build/nife/hello.exe");
  assert.deepEqual(spawn.args, ["C:\\work\\file.nife", "two words", "it's", "a&calc"]);

  assert.equal(await state.commands.get("arc-nife:run-in-terminal").run(), true);
  const command = state.openedTerminals.at(-1);
  assert.match(command, /^powershell\.exe -NoProfile -ExecutionPolicy Bypass -EncodedCommand [A-Za-z0-9+/=]+$/);
  const script = Buffer.from(command.split(" ").at(-1), "base64").toString("utf16le");
  assert.equal(
    script,
    `$ErrorActionPreference='Stop'; & '.\\build\\nife\\hello.exe' 'C:\\work\\file.nife' 'two words' 'it''s' 'a&calc'`,
  );
});

test("format command is registered with schema default, shortcut and formatting provider", async (t) => {
  const { api, state } = setup();
  const cleanup = await activate(api);
  t.after(() => cleanup);

  assert.equal(state.configSchema.properties.formatOnSave.type, "boolean");
  assert.equal(state.configSchema.properties.formatOnSave.default, false);
  assert.equal(state.config.get("formatOnSave"), false);
  const command = state.commands.get("arc-nife:format");
  assert.ok(command, "format command registered");
  assert.equal(command.title, "Nife: Format Document");
  assert.equal(command.description, "Format the active .nife document.");
  const binding = state.keybindings.find((entry) => entry.commandId.replace(/^arc-nife:/, "") === "format");
  assert.ok(binding, "format keybinding registered");
  assert.equal(binding.shortcut, "Shift+Alt+F");
  const provider = state.providers.find((entry) => entry.kind === "formatting");
  assert.ok(provider, "formatting provider registered");
  assert.deepEqual(provider.selector, { language: "nife" });
  assert.equal(
    provider.provider.provideFormatting({ path: "examples/hello.nife", language: "nife", text: UNFORMATTED }),
    FORMATTED,
  );
});

test("format command applies a full-document edit and reports success", async (t) => {
  const { api, state } = setup({
    active: "examples/unformatted.nife",
    files: { "examples/unformatted.nife": UNFORMATTED },
    config: { diagnoseOnSave: false },
  });
  const cleanup = await activate(api);
  t.after(() => cleanup);
  await tick();

  const result = await state.commands.get("arc-nife:format").run();
  assert.deepEqual(result, { applied: true, path: "examples/unformatted.nife", text: FORMATTED });
  assert.equal(state.editCalls.length, 1);
  const call = state.editCalls[0];
  assert.equal(call.kind, "applyEdits");
  assert.equal(call.path, "examples/unformatted.nife");
  assert.equal(call.version, 1);
  assert.deepEqual(call.edits, [{ range: { from: 0, to: UNFORMATTED.length }, text: FORMATTED }]);
  assert.equal(state.files.get("examples/unformatted.nife").text, FORMATTED);
  assert.equal(api.editor.getText("examples/unformatted.nife"), FORMATTED);
  assert.equal(state.statusItems.get("status").text, "Nife: Formatted");
  assert.match(api.__outputText(), /Formatted examples\/unformatted\.nife/);
  assert.equal(state.notifications.length, 0);
});

test("format command maps cursor and selection offsets through the edit", async (t) => {
  const source = `using std;
public void Main() {
Console.WriteLine("Hello");
}
`;
  const expected = `using std;

public void Main() {
    Console.WriteLine("Hello");
}
`;
  const { api, state } = setup({
    active: "examples/selection.nife",
    files: { "examples/selection.nife": source },
    config: { diagnoseOnSave: false },
  });
  const cleanup = await activate(api);
  t.after(() => cleanup);
  await tick();

  const start = source.indexOf("Console");
  const end = start + "Console".length;
  state.editorSelections.set("examples/selection.nife", { from: start, to: end });
  state.editorCursorOffsets.set("examples/selection.nife", start);
  const result = await state.commands.get("arc-nife:format").run();
  assert.equal(result.applied, true);
  assert.equal(result.text, expected);
  const expectedStart = expected.indexOf("Console");
  assert.deepEqual(state.selectionCalls.at(-1), {
    path: "examples/selection.nife",
    from: expectedStart,
    to: expectedStart + "Console".length,
  });
  assert.deepEqual(state.editorSelections.get("examples/selection.nife"), {
    from: expectedStart,
    to: expectedStart + "Console".length,
  });
});

test("format command maps a cursor inside a collapsed block to its token", async (t) => {
  const source = `using std;
public void F(){Console.WriteLine("x");}
`;
  const expected = `using std;

public void F() {
    Console.WriteLine("x");
}
`;
  const { api, state } = setup({
    active: "examples/collapsed.nife",
    files: { "examples/collapsed.nife": source },
    config: { diagnoseOnSave: false },
  });
  const cleanup = await activate(api);
  t.after(() => cleanup);
  await tick();
  const cursor = source.indexOf("Console");
  state.editorCursorOffsets.set("examples/collapsed.nife", cursor);
  state.editorSelections.set("examples/collapsed.nife", { from: cursor, to: cursor });
  const result = await state.commands.get("arc-nife:format").run();
  assert.equal(result.applied, true);
  assert.equal(result.text, expected);
  assert.deepEqual(state.selectionCalls.at(-1), {
    path: "examples/collapsed.nife",
    from: expected.indexOf("Console"),
    to: expected.indexOf("Console"),
  });
});

test("format command no-ops gracefully for inactive, formatted and invalid documents", async () => {
  {
    const { api, state } = setup({
      active: "README.md",
      files: { "README.md": "# Notes\n" },
      config: { diagnoseOnSave: false },
    });
    const cleanup = await activate(api);
    await tick();
    const result = await state.commands.get("arc-nife:format").run();
    assert.equal(result, null);
    assert.equal(state.editCalls.length, 0);
    assert.ok(state.notifications.some((entry) => entry.message === "Open a .nife file first."));
    cleanup();
  }
  {
    const { api, state } = setup({ active: "", config: { diagnoseOnSave: false } });
    const cleanup = await activate(api);
    await tick();
    const result = await state.commands.get("arc-nife:format").run();
    assert.equal(result, null);
    assert.equal(state.editCalls.length, 0);
    assert.ok(state.notifications.some((entry) => entry.message === "Open a .nife file first."));
    cleanup();
  }
  {
    const { api, state } = setup({ config: { diagnoseOnSave: false } });
    const cleanup = await activate(api);
    await tick();
    const result = await state.commands.get("arc-nife:format").run();
    assert.deepEqual(result, { applied: false, path: "examples/hello.nife", reason: "unchanged" });
    assert.equal(state.editCalls.length, 0);
    assert.equal(state.statusItems.get("status").text, "Nife: Already formatted");
    assert.match(api.__outputText(), /Already formatted: examples\/hello\.nife/);
    cleanup();
  }
  {
    const { api, state } = setup({
      active: "examples/invalid.nife",
      files: { "examples/invalid.nife": INVALID },
      config: { diagnoseOnSave: false },
    });
    const cleanup = await activate(api);
    await tick();
    const result = await state.commands.get("arc-nife:format").run();
    assert.equal(result.applied, false);
    assert.equal(result.reason, "invalid");
    assert.ok(result.error);
    assert.equal(state.editCalls.length, 0);
    assert.equal(state.files.get("examples/invalid.nife").text, INVALID);
    assert.equal(state.statusItems.get("status").text, "Nife: Format failed");
    assert.match(api.__outputText(), /Format skipped: examples\/invalid\.nife/);
    cleanup();
  }
});

test("format command skips read-only files, catches read-only errors and falls back on edit APIs", async () => {
  {
    const { api, state } = setup({
      active: "examples/unformatted.nife",
      files: { "examples/unformatted.nife": UNFORMATTED },
      config: { diagnoseOnSave: false },
    });
    const cleanup = await activate(api);
    await tick();
    state.readOnlyPaths.add("examples/unformatted.nife");
    const result = await state.commands.get("arc-nife:format").run();
    assert.deepEqual(result, { applied: false, path: "examples/unformatted.nife", reason: "readonly" });
    assert.equal(state.editCalls.length, 0);
    assert.equal(state.files.get("examples/unformatted.nife").text, UNFORMATTED);
    assert.equal(state.statusItems.get("status").text, "Nife: Format failed");
    assert.ok(state.notifications.some((entry) => entry.options?.severity === "warning"));
    assert.match(api.__outputText(), /read-only/);
    cleanup();
  }
  {
    const { api, state } = setup({
      active: "examples/unformatted.nife",
      files: { "examples/unformatted.nife": UNFORMATTED },
      config: { diagnoseOnSave: false },
    });
    const cleanup = await activate(api);
    await tick();
    api.editor.applyEdits = () => {
      throw new Error("Document is read-only");
    };
    const result = await state.commands.get("arc-nife:format").run();
    assert.equal(result.applied, false);
    assert.equal(result.reason, "readonly");
    assert.equal(state.editCalls.length, 0);
    assert.equal(state.files.get("examples/unformatted.nife").text, UNFORMATTED);
    assert.equal(state.statusItems.get("status").text, "Nife: Format failed");
    assert.ok(state.notifications.some((entry) => entry.options?.severity === "warning"));
    cleanup();
  }
  {
    const { api, state } = setup({
      active: "examples/unformatted.nife",
      files: { "examples/unformatted.nife": UNFORMATTED },
      config: { diagnoseOnSave: false },
    });
    const cleanup = await activate(api);
    await tick();
    api.editor.applyEdits = () => {
      throw new Error("disk exploded");
    };
    const result = await state.commands.get("arc-nife:format").run();
    assert.equal(result.applied, false);
    assert.equal(result.reason, "error");
    assert.equal(result.error, "disk exploded");
    assert.equal(state.editCalls.length, 0);
    assert.equal(state.statusItems.get("status").text, "Nife: Format failed");
    assert.ok(state.notifications.some((entry) => entry.options?.severity === "error" && /Format failed/.test(entry.message)));
    cleanup();
  }
  {
    const { api, state } = setup({
      active: "examples/unformatted.nife",
      files: { "examples/unformatted.nife": UNFORMATTED },
      config: { diagnoseOnSave: false },
    });
    const cleanup = await activate(api);
    await tick();
    api.editor.applyEdits = undefined;
    const result = await state.commands.get("arc-nife:format").run();
    assert.equal(result.applied, true);
    assert.equal(state.editCalls.length, 1);
    assert.equal(state.editCalls[0].kind, "replaceRange");
    assert.deepEqual(state.editCalls[0].range, { from: 0, to: UNFORMATTED.length });
    assert.equal(state.files.get("examples/unformatted.nife").text, FORMATTED);
    cleanup();
  }
  {
    const { api, state } = setup({
      active: "examples/unformatted.nife",
      files: { "examples/unformatted.nife": UNFORMATTED },
      config: { diagnoseOnSave: false },
    });
    const cleanup = await activate(api);
    await tick();
    api.editor.applyEdits = undefined;
    api.editor.replaceRange = undefined;
    const result = await state.commands.get("arc-nife:format").run();
    assert.equal(result.applied, true);
    assert.equal(state.editCalls.length, 1);
    assert.equal(state.editCalls[0].kind, "applyWorkspaceEdit");
    assert.equal(state.files.get("examples/unformatted.nife").text, FORMATTED);
    cleanup();
  }
});

test("formatOnSave defaults off and saved events do not edit files", async (t) => {
  const { api, state } = setup({
    active: "examples/unformatted.nife",
    files: { "examples/unformatted.nife": UNFORMATTED },
    config: { diagnoseOnSave: false },
  });
  const cleanup = await activate(api);
  t.after(() => cleanup);
  await tick();

  api.__emitSaved("examples/unformatted.nife");
  await tick(30);
  assert.equal(state.editCalls.length, 0);
  assert.equal(state.files.get("examples/unformatted.nife").text, UNFORMATTED);
  assert.equal(state.statusItems.get("status").text, "Nife: Idle");
});

test("formatOnSave formats a saved document, then diagnoses once without loops", async (t) => {
  const { api, state } = setup({
    active: "examples/unformatted.nife",
    files: { "examples/unformatted.nife": UNFORMATTED },
    config: { formatOnSave: true, diagnoseOnSave: true },
  });
  const cleanup = await activate(api);
  t.after(() => cleanup);
  await tick();

  const beforeNotifications = state.notifications.length;
  api.__emitSaved("examples/unformatted.nife");
  await tick(50);
  assert.equal(state.editCalls.length, 1);
  assert.equal(state.editCalls[0].kind, "applyEdits");
  assert.equal(state.editCalls[0].path, "examples/unformatted.nife");
  assert.equal(state.files.get("examples/unformatted.nife").text, FORMATTED);
  assert.equal(state.execCalls.length, 1);
  assert.equal(state.execCalls[0].args.at(-1), "examples/unformatted.nife");
  assert.equal(state.notifications.length, beforeNotifications);
  assert.equal(state.saveCalls.length, 0);
  await tick(80);
  assert.equal(state.editCalls.length, 1);
  assert.equal(state.execCalls.length, 1);
});

test("formatOnSave does not re-edit when onWillSave already supplied formatted content", async (t) => {
  const { api, state } = setup({
    active: "examples/unformatted.nife",
    files: { "examples/unformatted.nife": UNFORMATTED },
    config: { formatOnSave: true, diagnoseOnSave: false },
  });
  const cleanup = await activate(api);
  t.after(() => cleanup);
  await tick();

  const savedContent = await api.__emitWillSave("examples/unformatted.nife", UNFORMATTED);
  assert.equal(savedContent, FORMATTED);
  for (const handler of [...(state.editorHandlers.get("saved") ?? [])]) {
    handler({ path: "examples/unformatted.nife", content: savedContent });
  }
  await tick(30);
  assert.equal(state.editCalls.length, 0);
  assert.equal(state.files.get("examples/unformatted.nife").text, UNFORMATTED);
});

test("formatOnSave skips programmatic saves during manualSaveDepth", async (t) => {
  const { api, state } = setup({
    active: "examples/unformatted.nife",
    files: { "examples/unformatted.nife": UNFORMATTED },
    config: { formatOnSave: true, diagnoseOnSave: true },
  });
  const cleanup = await activate(api);
  t.after(() => cleanup);
  await tick();

  let willSaveDuringBuild = null;
  api.editor.save = async (path) => {
    state.saveCalls.push(path);
    willSaveDuringBuild = await api.__emitWillSave(path, state.files.get(path).text);
    api.__emitSaved(path);
    return true;
  };
  const result = await state.commands.get("arc-nife:build").run();
  assert.equal(result.ok, true);
  assert.equal(willSaveDuringBuild, UNFORMATTED);
  assert.equal(state.editCalls.length, 0);
  assert.equal(state.files.get("examples/unformatted.nife").text, UNFORMATTED);
  assert.equal(state.execCalls.length, 1);
  assert.ok(state.notifications.some((entry) => /Nife build succeeded/.test(entry.message)));
  await tick(20);
  assert.equal(state.execCalls.length, 1);
});

test("onWillSave formats when enabled and leaves disabled, unchanged or invalid content untouched", async () => {
  {
    const { api, state } = setup({
      active: "examples/unformatted.nife",
      files: { "examples/unformatted.nife": UNFORMATTED },
      config: { formatOnSave: true, diagnoseOnSave: false },
    });
    const cleanup = await activate(api);
    await tick();
    const handlers = [...(state.editorHandlers.get("willSave") ?? [])];
    assert.equal(handlers.length, 1);
    assert.equal(await api.__emitWillSave("examples/unformatted.nife", UNFORMATTED), FORMATTED);
    assert.equal(await api.__emitWillSave("README.md", "# Notes\n"), "# Notes\n");
    const handler = handlers[0];
    assert.equal(handler({ path: "examples/unformatted.nife", content: UNFORMATTED }), FORMATTED);
    assert.equal(handler({ path: "examples/unformatted.nife", content: FORMATTED }), undefined);
    assert.equal(handler({ path: "examples/invalid.nife", content: INVALID }), undefined);
    assert.equal(state.editCalls.length, 0);
    cleanup();
  }
  {
    const { api, state } = setup({
      active: "examples/unformatted.nife",
      files: { "examples/unformatted.nife": UNFORMATTED },
      config: { diagnoseOnSave: false },
    });
    const cleanup = await activate(api);
    await tick();
    const handler = [...(state.editorHandlers.get("willSave") ?? [])][0];
    assert.ok(handler);
    assert.equal(handler({ path: "examples/unformatted.nife", content: UNFORMATTED }), undefined);
    assert.equal(await api.__emitWillSave("examples/unformatted.nife", UNFORMATTED), UNFORMATTED);
    cleanup();
  }
});
