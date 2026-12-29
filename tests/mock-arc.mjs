export function createMockArc(options = {}) {
  const workspace = options.workspace ?? "/workspace";
  const platform = options.platform ?? "linux";
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  const fileMap = new Map();
  for (const [path, value] of Object.entries(options.files ?? {})) {
    fileMap.set(path, typeof value === "string" ? { text: value, mtime: 1 } : { text: value.text, mtime: value.mtime ?? 1 });
  }
  const state = {
    workspace,
    platform,
    files: fileMap,
    config: new Map(Object.entries(options.config ?? {})),
    outputChannels: [],
    notifications: [],
    statusItems: new Map(),
    commands: new Map(),
    actions: [],
    contextMenuItems: [],
    keybindings: [],
    context: new Map(),
    languages: [],
    providers: [],
    commandsExecuted: [],
    diagnostics: new Map(),
    execCalls: [],
    spawnCalls: [],
    processes: [],
    openedPanels: [],
    panels: new Map(),
    openedTerminals: [],
    openedAt: [],
    decorations: new Map(),
    decorationTypes: [],
    styles: [],
    watched: [],
    saveCalls: [],
    editCalls: [],
    selectionCalls: [],
    readOnlyPaths: new Set(),
    editorSelections: new Map(),
    editorCursorOffsets: new Map(),
    editorTextOverrides: new Map(),
    createdDirectories: [],
    trashed: [],
    eventHandlers: new Map(),
    editorHandlers: new Map(),
    disposers: [],
    cleanupCallbacks: [],
  };
  const assertContributionId = (id, kind) => {
    if (typeof id !== "string" || !/^[a-z0-9][a-z0-9._-]{0,63}$/.test(id)) {
      throw new Error(`Plugin Nife registered an invalid ${kind} ID: ${String(id)}`);
    }
  };
  const outputChannel = {
    id: "arc-nife:output-nife",
    chunks: [],
    showCount: 0,
    append(text) {
      this.chunks.push(String(text));
    },
    appendLine(text) {
      this.chunks.push(`${text}\n`);
    },
    show() {
      this.showCount += 1;
    },
    clear() {
      this.chunks.length = 0;
    },
    dispose() {},
  };
  state.outputChannels.push(outputChannel);

  const fileStat = async (path) => {
    if (path === "") return directoryStat();
    const value = fileMap.get(path);
    if (value) return { isFile: true, isDirectory: false, isSymlink: false, size: encoder.encode(value.text).length, mtime: value.mtime, atime: value.mtime, birthtime: value.mtime };
    const prefix = path.replace(/\/+$/, "") + "/";
    if ([...fileMap.keys()].some((file) => file.startsWith(prefix))) return directoryStat();
    throw new Error(`missing ${path}`);
  };
  const directoryStat = () => ({ isFile: false, isDirectory: true, isSymlink: false, size: 0, mtime: 1, atime: 1, birthtime: 1 });

  const addHandler = (map, event, handler) => {
    if (!map.has(event)) map.set(event, new Set());
    map.get(event).add(handler);
    return () => map.get(event)?.delete(handler);
  };
  const emit = (map, event, payload) => {
    for (const handler of [...(map.get(event) ?? [])]) handler(payload);
  };

  const currentTextFor = (path) => {
    const target = path ?? state.activeEditorPath;
    if (!target) return null;
    if (state.editorTextOverrides?.has(target)) return state.editorTextOverrides.get(target);
    const entry = fileMap.get(target);
    return entry ? entry.text : null;
  };
  const writeDocumentText = (path, text) => {
    const target = path ?? state.activeEditorPath;
    if (!target) throw new Error("No open editor matches that path.");
    fileMap.set(target, { text, mtime: Date.now() });
    if (state.editorTextOverrides?.has(target)) state.editorTextOverrides.set(target, text);
    return text;
  };
  const ensureWritable = (target) => {
    if (!target) throw new Error("No open editor matches that path.");
    if (state.readOnlyPaths.has(target)) throw new Error(`Cannot edit read-only file: ${target}`);
  };
  const applyTextEdits = (text, edits) => {
    const list = Array.isArray(edits) ? edits : [];
    const normalized = list.map((edit) => {
      const rawFrom = Number(edit?.range?.from);
      const rawTo = Number(edit?.range?.to);
      const from = Math.max(0, Math.min(text.length, Number.isFinite(rawFrom) ? rawFrom : 0));
      const to = Math.max(from, Math.min(text.length, Number.isFinite(rawTo) ? rawTo : from));
      return { from, to, text: String(edit?.text ?? "") };
    }).sort((a, b) => b.from - a.from || b.to - a.to);
    let next = text;
    for (const edit of normalized) next = next.slice(0, edit.from) + edit.text + next.slice(edit.to);
    return next;
  };
  const selectionFor = (path) => {
    const target = path ?? state.activeEditorPath;
    const stored = target ? state.editorSelections.get(target) : null;
    return stored ? { from: stored.from, to: stored.to } : { from: 0, to: 0 };
  };

  const api = {
    plugin: { id: "arc-nife", name: "Nife", version: "0.1.0" },
    workspace,
    platform,
    supports() {
      return true;
    },
    disposables: { add(resource) { state.disposers.push(resource); return () => {}; } },
    lifecycle: { onDeactivate: () => () => {}, onShutdown: () => () => {} },
    timers: {
      setTimeout(handler, delay) {
        return setTimeout(handler, delay);
      },
      clearTimeout(id) {
        clearTimeout(id);
      },
      setInterval(handler, interval) {
        return setInterval(handler, interval);
      },
      clearInterval(id) {
        clearInterval(id);
      },
    },
    configuration: {
      register(schema) {
        state.configSchema = schema;
        for (const [key, definition] of Object.entries(schema.properties ?? {})) {
          if (!state.config.has(key) && definition.default !== undefined) state.config.set(key, definition.default);
        }
        const off = () => {};
        state.disposers.push(off);
        return off;
      },
      get(key, fallback) {
        return state.config.has(key) ? state.config.get(key) : fallback;
      },
      update(key, value) {
        state.config.set(key, value);
      },
      onChanged() {
        return () => {};
      },
    },
    ui: {
      notify(message) {
        state.notifications.push({ message: String(message), options: null });
      },
      showNotification(message, opts) {
        state.notifications.push({ message: String(message), options: opts ?? null });
        return `notification-${state.notifications.length}`;
      },
      confirm: () => true,
      prompt: () => null,
      createOutputChannel() {
        return outputChannel;
      },
      updateStatusItem(id, changes) {
        state.statusItems.set(id, { ...(state.statusItems.get(id) ?? {}), ...changes });
      },
      registerStatusItem(def) {
        assertContributionId(def.id, "status item");
        state.statusItems.set(def.id, def);
      },
      registerCommand(def) {
        assertContributionId(def.id, "command");
        const id = def.id.includes(":") ? def.id : `arc-nife:${def.id}`;
        state.commands.set(id, { ...def, id });
        return () => state.commands.delete(id);
      },
      registerAction(def) {
        assertContributionId(def.id, "action");
        state.actions.push(def);
      },
      registerContextMenuItem(def) {
        assertContributionId(def.id, "context menu item");
        state.contextMenuItems.push(def);
      },
      registerPanel(def) {
        assertContributionId(def.id, "panel");
        state.panels.set(def.id, def);
        state.panel = def;
      },
      registerSidebarView(def) {
        assertContributionId(def.id, "view");
        state.panels.set(def.id, def);
        state.panel = def;
        return () => {};
      },
      registerBottomView(def) {
        assertContributionId(def.id, "view");
        state.panels.set(def.id, def);
        state.panel = def;
        return () => {};
      },
      registerTreeView(def) {
        assertContributionId(def.id, "view");
        return () => {};
      },
      registerCustomTab(def) {
        assertContributionId(def.id, "view");
        return () => {};
      },
      setContext(key, value) {
        state.context.set(key, value);
      },
      setViewBadge() {},
      focusView() {},
      closeView() {},
      showQuickPick: options.showQuickPick ?? (async () => null),
      showInputBox: options.showInputBox ?? (async () => null),
      async showProgress(_options, task) {
        return task(() => {});
      },
      addStyles(css) {
        state.styles.push(css);
        const off = () => {};
        state.disposers.push(off);
        return off;
      },
      controls: {
        select: () => ({ update() {}, dispose() {} }),
        colorPicker: () => ({ update() {}, dispose() {} }),
        shortcut: () => ({ update() {}, dispose() {} }),
      },
    },
    app: {
      getState() {
        return {
          workspace,
          activeFile: state.activeEditorPath ?? "",
          openFiles: state.activeEditorPath ? [{ path: state.activeEditorPath, name: state.activeEditorPath.split("/").pop(), dirty: false }] : [],
          terminals: [],
          settings: {},
          theme: { colors: {} },
        };
      },
      views: () => ({}),
      setView() {},
      openWorkspace: async (path) => {
        if (typeof path === "string" && path) {
          api.workspace = path;
          state.workspace = path;
          emit(state.eventHandlers, "workspace:changed", { path });
        }
      },
      openSettings() {},
      openGithub() {},
      openPlugins() {},
      openPanel(id) {
        state.openedPanels.push(id);
      },
      async openAgents() {},
      async creationGuide() {
        return "";
      },
      setTitle() {},
    },
    languages: {
      register(def) {
        assertContributionId(def.id, "language");
        state.languages.push(def);
        return () => {};
      },
      registerCompletionProvider(selector, provider) {
        return recordProvider("completion", selector, provider);
      },
      registerHoverProvider(selector, provider) {
        return recordProvider("hover", selector, provider);
      },
      registerDefinitionProvider(selector, provider) {
        return recordProvider("definition", selector, provider);
      },
      registerReferenceProvider(selector, provider) {
        return recordProvider("reference", selector, provider);
      },
      registerRenameProvider(selector, provider) {
        return recordProvider("rename", selector, provider);
      },
      registerFormattingProvider(selector, provider) {
        return recordProvider("formatting", selector, provider);
      },
      registerCodeActionProvider(selector, provider) {
        return recordProvider("codeAction", selector, provider);
      },
      registerCodeLensProvider(selector, provider) {
        return recordProvider("codeLens", selector, provider);
      },
      registerInlayHintsProvider(selector, provider) {
        return recordProvider("inlayHints", selector, provider);
      },
      registerSignatureHelpProvider(selector, provider) {
        return recordProvider("signatureHelp", selector, provider);
      },
      registerDocumentSymbolProvider(selector, provider) {
        return recordProvider("documentSymbol", selector, provider);
      },
      registerWorkspaceSymbolProvider(provider) {
        return recordProvider("workspaceSymbol", "*", provider);
      },
      registerSemanticTokensProvider(selector, provider, providerOptions) {
        return recordProvider("semanticTokens", selector, provider, providerOptions);
      },
      registerFoldingProvider(selector, provider) {
        return recordProvider("folding", selector, provider);
      },
      registerSelectionRangeProvider(selector, provider) {
        return recordProvider("selectionRange", selector, provider);
      },
      async startServer() {
        throw new Error("startServer not mocked");
      },
    },
    diagnostics: {
      createCollection(name) {
        const markers = new Map();
        const collection = {
          name,
          markers,
          set(uri, items) {
            markers.set(uri, items);
          },
          delete(uri) {
            markers.delete(uri);
          },
          clear() {
            markers.clear();
          },
          dispose() {},
        };
        state.diagnostics.set(name, collection);
        state.disposers.push(() => collection.clear());
        return collection;
      },
    },
    editor: {
      getActive() {
        const path = state.activeEditorPath;
        if (!path) return null;
        return {
          path,
          text: currentTextFor(path) ?? "",
          dirty: false,
          selection: selectionFor(path),
          readOnly: state.readOnlyPaths.has(path),
        };
      },
      getContext(path) {
        const target = path ?? state.activeEditorPath;
        if (!target) return null;
        const text = currentTextFor(target) ?? "";
        const selection = selectionFor(target);
        const offset = state.editorCursorOffsets.has(target) ? state.editorCursorOffsets.get(target) : selection.from;
        return {
          path: target,
          uri: `file://${target}`,
          name: target.split("/").pop(),
          language: "arc-nife:nife",
          version: 1,
          cursor: { line: state.cursorLine ?? 1, column: 1, offset },
          selection,
          selections: [selection],
          dirty: false,
          focused: true,
          readOnly: state.readOnlyPaths.has(target),
          visibleRanges: [{ from: 0, to: text.length }],
        };
      },
      getLastActive() {
        return this.getContext();
      },
      getLanguage() {
        return "arc-nife:nife";
      },
      getCursor(path) {
        const target = path ?? state.activeEditorPath;
        const selection = selectionFor(target);
        const offset = target && state.editorCursorOffsets.has(target) ? state.editorCursorOffsets.get(target) : selection.from;
        return { line: state.cursorLine ?? 1, column: 1, offset };
      },
      getSelections(path) {
        return [selectionFor(path)];
      },
      getVisibleRanges() {
        return [{ from: 0, to: 0 }];
      },
      getText(path) {
        return currentTextFor(path);
      },
      setText(text, path) {
        const target = path ?? state.activeEditorPath;
        ensureWritable(target);
        const value = String(text ?? "");
        state.editCalls.push({ kind: "setText", path: target, text: value });
        writeDocumentText(target, value);
      },
      insertText() {},
      getSelection(path) {
        return selectionFor(path);
      },
      setSelection(from, to = from, path) {
        const target = path ?? state.activeEditorPath;
        if (!target || !fileMap.has(target)) throw new Error("No open editor matches that path.");
        const start = Math.max(0, Number(from) || 0);
        const end = Math.max(start, Number(to) || start);
        state.selectionCalls.push({ path: target, from: start, to: end });
        state.editorSelections.set(target, { from: start, to: end });
        state.editorCursorOffsets.set(target, start);
      },
      replaceRange(range, text, path) {
        const target = path ?? state.activeEditorPath;
        ensureWritable(target);
        const current = currentTextFor(target) ?? "";
        const value = String(text ?? "");
        state.editCalls.push({ kind: "replaceRange", path: target, range: { ...(range ?? {}) }, text: value });
        writeDocumentText(target, applyTextEdits(current, [{ range, text: value }]));
      },
      applyEdits(edits, path, expectedVersion) {
        const target = path ?? state.activeEditorPath;
        ensureWritable(target);
        const current = currentTextFor(target) ?? "";
        state.editCalls.push({ kind: "applyEdits", path: target, edits, version: expectedVersion });
        writeDocumentText(target, applyTextEdits(current, edits));
      },
      async applyWorkspaceEdit(edit) {
        const entries = [];
        if (edit?.changes) {
          for (const [path, edits] of Object.entries(edit.changes)) entries.push({ path, edits });
        }
        for (const change of Array.isArray(edit?.documentChanges) ? edit.documentChanges : []) {
          entries.push({ path: String(change?.uri ?? "").replace(/^file:\/\//, ""), edits: change?.edits });
        }
        for (const entry of entries) {
          if (!fileMap.has(entry.path)) throw new Error(`No open editor matches ${entry.path}.`);
          ensureWritable(entry.path);
        }
        state.editCalls.push({ kind: "applyWorkspaceEdit", edit });
        for (const entry of entries) {
          writeDocumentText(entry.path, applyTextEdits(currentTextFor(entry.path) ?? "", entry.edits));
        }
      },
      insertSnippet() {},
      revealRange() {},
      async openAt(path, line, column) {
        state.openedAt.push({ path, line, column });
        state.activeEditorPath = path;
        await api.files.open(path);
      },
      setLanguage() {},
      registerDecorationType(def) {
        const id = `arc-nife:decoration-${state.decorationTypes.length + 1}`;
        state.decorationTypes.push({ id, ...def });
        return id;
      },
      setDecorations(type, ranges, path) {
        state.decorations.set(`${path ?? state.activeEditorPath}\0${type}`, ranges);
      },
      openDiff: async () => {},
      registerContentProvider: () => () => {},
      registerCustomEditor: () => () => {},
      onWillSave: (handler) => addHandler(state.editorHandlers, "willSave", handler),
      onActiveChanged: (handler) => addHandler(state.editorHandlers, "active", handler),
      onContextChanged: (handler) => addHandler(state.editorHandlers, "context", handler),
      onSelectionChanged: (handler) => addHandler(state.editorHandlers, "selection", handler),
      onDocumentOpened: (handler) => {
        state.onDocumentOpened = handler;
        return addHandler(state.editorHandlers, "opened", handler);
      },
      onDocumentClosed: (handler) => addHandler(state.editorHandlers, "closed", handler),
      onDocumentChanged: (handler) => {
        state.onDocumentChanged = handler;
        return addHandler(state.editorHandlers, "changed", handler);
      },
      onDocumentSaved: (handler) => {
        state.onDocumentSaved = handler;
        return addHandler(state.editorHandlers, "saved", handler);
      },
      focus() {},
      async open(path) {
        state.activeEditorPath = path;
      },
      async save(path) {
        state.saveCalls.push(path ?? state.activeEditorPath);
        return true;
      },
      async saveAll() {
        return 1;
      },
      async format() {},
      async close() {
        return true;
      },
      split() {},
    },
    files: {
      async list(path = "") {
        const prefix = path ? path.replace(/\/+$/, "") + "/" : "";
        const entries = new Map();
        for (const file of fileMap.keys()) {
          if (!file.startsWith(prefix)) continue;
          const rest = file.slice(prefix.length);
          const [name, ...more] = rest.split("/");
          entries.set(name, { path: `${prefix}${name}`, name, kind: more.length ? "directory" : "file" });
        }
        return [...entries.values()];
      },
      async find(pattern, opts) {
        if (state.files.findOverride) return state.files.findOverride(pattern, opts);
        return [...fileMap.keys()].filter((path) => pattern === "**/*.nife" ? path.endsWith(".nife") : true);
      },
      async listRecursive() {
        return this.list("");
      },
      watch(pattern, handler, opts) {
        state.watched.push({ pattern, handler, opts });
        return () => {
          state.watched = state.watched.filter((entry) => entry.handler !== handler);
        };
      },
      async searchText() {
        return [];
      },
      async read(path) {
        const value = fileMap.get(path);
        if (!value) throw new Error(`missing ${path}`);
        return value.text;
      },
      async readBytes(path) {
        const text = await this.read(path);
        return encoder.encode(text);
      },
      async write(path, content) {
        fileMap.set(path, { text: String(content), mtime: Date.now() });
        return this.refresh();
      },
      async writeBytes(path, bytes) {
        fileMap.set(path, { text: decoder.decode(bytes), mtime: Date.now() });
        return this.refresh();
      },
      async writeAtomic(path, content) {
        return this.write(path, content);
      },
      async openReadStream() {
        return { read: async () => null, close: async () => {} };
      },
      async openWriteStream() {
        return { write: async () => {}, close: async () => {} };
      },
      stat: fileStat,
      async exists(path) {
        return fileMap.has(path) || (await fileStat(path).then(() => true, () => false));
      },
      async create(path, content = "") {
        if (fileMap.has(path)) throw new Error(`File already exists: ${path}`);
        fileMap.set(path, { text: content, mtime: Date.now() });
      },
      async createDirectory(path) {
        state.createdDirectories.push(path);
      },
      async delete(path) {
        fileMap.delete(path);
      },
      async rename(path, nextPath) {
        const value = fileMap.get(path);
        if (value) {
          fileMap.delete(path);
          fileMap.set(nextPath, value);
        }
      },
      async copy(path, destination) {
        const value = fileMap.get(path);
        if (value) fileMap.set(destination, { ...value });
      },
      async move(source, destination) {
        return this.rename(source, destination);
      },
      async trash(path) {
        state.trashed.push(path);
        for (const key of [...fileMap.keys()]) {
          if (key === path || key.startsWith(`${path}/`)) fileMap.delete(key);
        }
      },
      async open(path) {
        state.activeEditorPath = path;
      },
      async refresh() {
        state.refreshCount = (state.refreshCount ?? 0) + 1;
      },
      registerProvider() {
        return () => {};
      },
    },
    paths: {
      join: (...parts) => parts.filter((part) => part !== undefined && part !== null && part !== "").map((part, index) => index ? String(part).replace(/^\/+/, "") : String(part)).join("/").replaceAll(/\/+/g, "/"),
      resolve: (...parts) => parts.filter(Boolean).join("/").replaceAll(/\/+/g, "/"),
      relative: (from, to) => String(to).startsWith(`${String(from).replace(/\/+$/, "")}/`) ? String(to).slice(String(from).replace(/\/+$/, "").length + 1) : String(to),
      toUri: (path) => `file://${path}`,
      fromUri: (uri) => String(uri).replace(/^file:\/\//, ""),
      basename: (path) => String(path).split("/").pop() ?? "",
      dirname: (path) => String(path).split("/").slice(0, -1).join("/"),
      extname: (path) => {
        const name = String(path).split("/").pop() ?? "";
        const index = name.lastIndexOf(".");
        return index < 0 ? "" : name.slice(index);
      },
      normalize: (path) => String(path).replaceAll(/\/+/g, "/"),
    },
    terminal: {
      open(command) {
        state.openedTerminals.push(command);
        return "term-1";
      },
      list() {
        return [];
      },
      async write() {},
      async resize() {},
      async close() {},
    },
    keybindings: {
      register(commandId, shortcut, condition) {
        const entry = { commandId, shortcut, condition };
        state.keybindings.push(entry);
        return () => {
          state.keybindings = state.keybindings.filter((item) => item !== entry);
        };
      },
      unregister(commandId, shortcut) {
        state.keybindings = state.keybindings.filter((item) => !(item.commandId === commandId && item.shortcut === shortcut));
      },
      matches: () => false,
      releases: () => false,
      format: (shortcut) => shortcut,
    },
    events: {
      on(event, handler) {
        return addHandler(state.eventHandlers, event, handler);
      },
      emit(event, payload) {
        emit(state.eventHandlers, event, payload);
      },
    },
    storage: {
      data: new Map(),
      get(key, fallback) {
        return this.data.has(key) ? this.data.get(key) : fallback;
      },
      set(key, value) {
        this.data.set(key, value);
      },
      remove(key) {
        this.data.delete(key);
      },
      clear() {
        this.data.clear();
      },
      workspace: {
        data: new Map(),
        get(key, fallback) {
          const keyWithWorkspace = `${workspace}\0${key}`;
          return this.data.has(keyWithWorkspace) ? this.data.get(keyWithWorkspace) : fallback;
        },
        set(key, value) {
          this.data.set(`${workspace}\0${key}`, value);
        },
        remove(key) {
          this.data.delete(`${workspace}\0${key}`);
        },
        clear() {
          this.data.clear();
        },
      },
    },
    process: {
      async which(name) {
        return options.which?.[name] ?? null;
      },
      async exec(executable, args = [], opts = {}) {
        state.execCalls.push({ executable, args, opts });
        if (options.exec) return options.exec(executable, args, opts);
        return { stdout: "", stderr: "", code: 0 };
      },
      async spawn(executable, args = [], opts = {}) {
        const call = { executable, args, opts };
        state.spawnCalls.push(call);
        if (options.spawn) return options.spawn(executable, args, opts);
        const listeners = { stdout: new Set(), stderr: new Set(), exit: new Set(), error: new Set() };
        const handle = {
          call,
          stopped: false,
          stdout: (text) => {
            for (const handler of [...listeners.stdout]) handler(text);
          },
          stderr: (text) => {
            for (const handler of [...listeners.stderr]) handler(text);
          },
          exit: (code = 0, signal = null) => {
            for (const handler of [...listeners.exit]) handler({ code, signal });
          },
          error: (message) => {
            for (const handler of [...listeners.error]) handler(message);
          },
          onStdout: (handler) => {
            listeners.stdout.add(handler);
            return () => listeners.stdout.delete(handler);
          },
          onStderr: (handler) => {
            listeners.stderr.add(handler);
            return () => listeners.stderr.delete(handler);
          },
          onExit: (handler) => {
            listeners.exit.add(handler);
            return () => listeners.exit.delete(handler);
          },
          onError: (handler) => {
            listeners.error.add(handler);
            return () => listeners.error.delete(handler);
          },
          write: async () => {},
          closeStdin: async () => {},
          stop: async () => {
            handle.stopped = true;
            handle.exit(0, "SIGTERM");
          },
        };
        state.processes.push(handle);
        return handle;
      },
    },
    clipboard: {
      async readText() {
        return "";
      },
      async writeText() {},
      async writeHtml() {},
    },
    window: {
      async minimize() {},
      async toggleMaximize() {},
      async close() {},
      async setSize() {},
      async setFullscreen() {},
      async setAlwaysOnTop() {},
      async center() {},
      async isFocused() {
        return true;
      },
      onFocusChanged: () => () => {},
      getVisibility: () => ({ visible: true, minimized: false, hidden: false }),
      onVisibilityChanged: () => () => {},
      getIdleTime: () => 0,
    },
    dialogs: {
      openFile: async () => null,
      openFolder: options.openFolder ?? (async () => null),
      saveFile: async () => null,
    },
    secrets: { get: async () => null, set: async () => {}, delete: async () => {} },
    workspaceFolders: {
      get: async () => [{ path: workspace, name: workspace.split("/").pop() ?? "workspace", index: 0 }],
      onChanged: () => () => {},
    },
    workspaceTrust: { isTrusted: () => true, onChanged: () => () => {} },
    icons: { register: () => () => {}, unregister() {}, get: () => null },
    assets: { url: async () => "", readText: async () => "", readBytes: async () => new Uint8Array(), resolvePath: async () => "" },
    plugins: { list: () => [], get: () => null, whenAvailable: async () => {}, onChanged: () => () => {}, setEnabled: async () => {}, install: async () => null },
    services: { register: () => () => {}, get: () => null, whenAvailable: async () => null },
    themes: { list: () => [], set: () => false, install: async () => "", installAppTheme: async () => "", getColors: () => ({}), onChanged: () => () => {} },
    agents: {},
    speech: {},
    commandList: [],
  };

  function recordProvider(kind, selector, provider, providerOptions) {
    const entry = { kind, selector, provider, options: providerOptions };
    state.providers.push(entry);
    const dispose = () => {
      const index = state.providers.indexOf(entry);
      if (index >= 0) state.providers.splice(index, 1);
    };
    state.disposers.push(dispose);
    return dispose;
  }

  api.__state = state;
  api.__setActiveEditor = (path, cursorLine = 1) => {
    state.activeEditorPath = path;
    state.cursorLine = cursorLine;
  };
  api.__setEditorText = (path, text) => {
    fileMap.set(path, { text, mtime: Date.now() });
  };
  api.__outputText = () => outputChannel.chunks.join("");
  api.__cleanup = () => {
    for (const disposer of state.disposers.splice(0)) {
      try {
        if (typeof disposer === "function") disposer();
        else if (typeof disposer.dispose === "function") disposer.dispose();
      } catch {
        // ignore
      }
    }
  };
  // Expose internal handlers for tests
  api.__emitWillSave = async (path, content) => {
    let next = typeof content === "string" ? content : currentTextFor(path) ?? "";
    for (const handler of [...(state.editorHandlers.get("willSave") ?? [])]) {
      const result = await handler({ path, content: next });
      if (typeof result === "string") next = result;
    }
    return next;
  };
  api.__emitSaved = (path) => {
    const text = currentTextFor(path) ?? "";
    emit(state.editorHandlers, "saved", { path, content: text });
    return text;
  };
  return { api, state };
}
