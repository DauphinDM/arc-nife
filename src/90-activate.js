async function NifeActivate(api) {
  const rawOutput = api.ui.createOutputChannel("Nife");
  let outputLineOpen = false;
  const output = {
    append(chunk) {
      const text = String(chunk ?? "");
      if (!text) return;
      try {
        rawOutput.append(text);
        outputLineOpen = !text.endsWith("\n");
      } catch {
        // output is best-effort
      }
    },
    appendLine(line) {
      try {
        if (outputLineOpen) {
          rawOutput.append("\n");
          outputLineOpen = false;
        }
        rawOutput.appendLine(line);
      } catch {
        // output is best-effort
      }
    },
    show() {
      try {
        rawOutput.show();
      } catch {
        // output is best-effort
      }
    },
    clear() {
      try {
        rawOutput.clear();
      } catch {
        // output is best-effort
      }
      outputLineOpen = false;
    },
  };
  const diagnosticsCollection = api.diagnostics.createCollection("nife");
  const index = new NifeWorkspace.WorkspaceIndex(api);
  const cleanupFns = [];
  let disposed = false;
  let buildBusy = false;
  let runProcess = null;
  let runInfo = null;
  let lastBuild = null;
  let refreshTimer = null;
  let status = "Nife: Idle";
  let lastNifePath = null;
  let debugTargetPath = null;
  let manualSaveDepth = 0;
  const formattingPaths = new Set();

  const config = (key, fallback) => {
    try {
      return api.configuration.get(key, fallback);
    } catch {
      return fallback;
    }
  };
  const configBool = (key, fallback) => {
    const value = config(key, fallback);
    return typeof value === "boolean" ? value : fallback;
  };
  const configString = (key, fallback) => {
    const value = config(key, fallback);
    return value === undefined || value === null ? fallback : String(value);
  };
  const setStatus = (text) => {
    status = text;
    try {
      api.ui.updateStatusItem("status", { text });
    } catch {
      // status updates are best-effort
    }
  };
  const notify = (message, options) => {
    try {
      if (options && typeof api.ui.showNotification === "function") {
        api.ui.showNotification(message, options);
      } else {
        api.ui.notify(message);
      }
    } catch {
      // notifications are best-effort
    }
  };
  const logLine = (line) => {
    try {
      output.appendLine(line);
    } catch {
      // output is best-effort
    }
  };
  const errorMessage = (error) => (error instanceof Error ? error.message : String(error));
  const normalizePath = (path) => NifeWorkspace.normalizeRelative(path);

  async function saveIfOpen(path) {
    manualSaveDepth += 1;
    try {
      await api.editor.save(path);
    } catch {
      // saving a non-open or read-only target is not fatal
    } finally {
      setTimeout(() => {
        manualSaveDepth = Math.max(0, manualSaveDepth - 1);
      }, 0);
    }
  }

  function activeNifePath(target) {
    let path = null;
    if (target !== undefined && target !== null) {
      if (target.kind !== "file" || !target.path || !/\.nife$/i.test(String(target.path))) return null;
      path = target.path;
    } else {
      try {
        path = api.editor.getContext()?.path ?? null;
      } catch {
        path = null;
      }
      if (!path) {
        try {
          path = api.app.getState()?.activeFile ?? null;
        } catch {
          path = null;
        }
      }
      if (!path) path = lastNifePath;
    }
    if (!path || !/\.nife$/i.test(String(path))) return null;
    try {
      const normalized = normalizePath(path);
      lastNifePath = normalized;
      return normalized;
    } catch {
      return null;
    }
  }

  async function refreshIndex() {
    if (disposed || !api.workspace) return;
    try {
      await index.refresh();
    } catch {
      // the index recovers on the next refresh
    }
  }

  function scheduleIndexRefresh(delay = 180) {
    if (disposed) return;
    if (refreshTimer !== null) {
      try {
        api.timers.clearTimeout(refreshTimer);
      } catch {
        // ignore
      }
    }
    refreshTimer = api.timers.setTimeout(() => {
      refreshTimer = null;
      void refreshIndex();
    }, delay);
  }

  api.configuration.register({
    id: "nife",
    title: "Nife",
    properties: {
      compilerPath: {
        type: "string",
        default: "",
        description: "Path to nifec. Empty auto-detects build/nifec in the workspace, then PATH.",
      },
      libraryPath: {
        type: "string",
        default: "",
        description: "Nife library directory. Empty uses workspace lib/ when present, otherwise the compiler default.",
      },
      target: {
        type: "string",
        enum: ["auto", "linux-x64", "windows-x64"],
        default: "auto",
        description: "Default nifec target. Auto selects linux-x64 (or windows-x64 on Windows).",
      },
      outputDirectory: {
        type: "string",
        default: NifeWorkspace.DEFAULT_OUTPUT_DIR,
        description: "Workspace-relative folder for compiled Nife binaries.",
      },
      programArgs: {
        type: "string",
        default: "",
        description: "Command-line arguments passed to Nife programs on Run.",
      },
      diagnoseOnSave: {
        type: "boolean",
        default: true,
        description: "Compile .nife files on save and update editor diagnostics.",
      },
      formatOnSave: {
        type: "boolean",
        default: false,
        description: "Format .nife files when saved.",
      },
      stopOnEntry: {
        type: "boolean",
        default: false,
        description: "Pause at Main when the debugger starts.",
      },
    },
  });

  async function compileFor(path, options = {}) {
    if (!api.workspace) {
      notify("Open a folder before building Nife code.");
      return null;
    }
    if (buildBusy) {
      if (!options.quietBusy) notify("A Nife build is already running.");
      return null;
    }
    buildBusy = true;
    const showCommand = options.showCommand !== false;
    const openOutputOnError = options.openOutputOnError !== false;
    const notifySuccess = options.notifySuccess === true;
    const notifyFailure = options.notifyFailure !== false;
    let activeText;
    try {
      activeText = api.editor.getText(path);
    } catch {
      activeText = null;
    }
    if (activeText === null || activeText === undefined) {
      try {
        activeText = await api.files.read(path);
      } catch {
        activeText = undefined;
      }
    }
    let activeProgram = null;
    if (activeText !== undefined && activeText !== null) {
      try {
        activeProgram = NifeCore.parse(activeText, path);
      } catch {
        activeProgram = null;
      }
    }
    const parseClean = Boolean(
      activeProgram &&
      (activeProgram.diagnostics || []).every((item) => item.severity === "warning"),
    );
    const hasPublicMain = Boolean(
      activeProgram &&
      activeProgram.functions.some((fn) => fn.name === "Main" && fn.isPublic && !fn.isExternal),
    );
    if (parseClean && !hasPublicMain) {
      buildBusy = false;
      try {
        diagnosticsCollection.delete(path);
      } catch {
        // ignore
      }
      if (options.silentNoMain) {
        return { ok: true, skipped: true, diagnostics: [], unlocated: [], outputRel: null, outputPath: null };
      }
      const message = `No public Main function in ${path}. Libraries are compiled as part of a program.`;
      setStatus("Nife: No Main");
      logLine(message);
      if (notifyFailure) notify(message, { severity: "error" });
      return { ok: false, skipped: true, error: message, diagnostics: [], unlocated: [], outputRel: null, outputPath: null };
    }
    setStatus("Nife: Building…");
    try {
      const result = await NifeWorkspace.compileNife(api, {
        activePath: path,
        index,
        collection: diagnosticsCollection,
        output,
        activeText: activeText === undefined ? undefined : activeText,
        activeProgram: activeProgram || undefined,
        showCommand,
        updateDiagnostics: true,
      });
      lastBuild = { path, result, time: Date.now() };
      if (result.ok) {
        setStatus("Nife: Build succeeded");
        if (notifySuccess) {
          logLine(`Build succeeded: ${result.outputRel}`);
          notify(`Nife build succeeded: ${result.outputRel}`, {
            severity: "info",
            actions: [{ label: "Open Output", run: () => output.show() }],
          });
        }
      } else {
        const count = result.diagnostics.length + (result.unlocated && result.unlocated.length ? 1 : 0);
        setStatus(`Nife: ${count || 1} error${count === 1 ? "" : "s"}`);
        logLine(`Build failed${count ? ` (${count} error${count === 1 ? "" : "s"})` : ""}.`);
        if (notifyFailure) {
          if (openOutputOnError) output.show();
          notify(`Nife build failed: ${result.error || "compilation error"}`, {
            severity: "error",
            actions: [{ label: "Open Output", run: () => output.show() }],
          });
        }
      }
      return result;
    } catch (error) {
      const message = errorMessage(error);
      setStatus("Nife: Build failed");
      logLine(`Build failed: ${message}`);
      if (notifyFailure) {
        if (openOutputOnError) output.show();
        notify(`Nife build failed: ${message}`, { severity: "error" });
      }
      return { ok: false, error: message, diagnostics: [], unlocated: [], outputRel: null, outputPath: null };
    } finally {
      buildBusy = false;
    }
  }

  async function resolveActiveForCommand(target) {
    const path = activeNifePath(target);
    if (!path) {
      notify("Open a .nife file first.");
      return null;
    }
    return path;
  }

  async function buildCommand(target) {
    const path = await resolveActiveForCommand(target);
    if (!path) return null;
    await stopIfOutputInUse(path);
    await saveIfOpen(path);
    await refreshIndex();
    return compileFor(path, { showCommand: true, notifySuccess: true, notifyFailure: true, openOutputOnError: true });
  }

  async function diagnoseSaved(path) {
    if (!configBool("diagnoseOnSave", true)) return;
    if (manualSaveDepth > 0 || buildBusy || runProcess || !api.workspace || !/\.nife$/i.test(path)) return;
    try {
      if (api.workspaceTrust && typeof api.workspaceTrust.isTrusted === "function" && !api.workspaceTrust.isTrusted()) return;
    } catch {
      // older Arc builds may not expose workspace trust
    }
    await compileFor(path, {
      showCommand: false,
      notifySuccess: false,
      notifyFailure: false,
      openOutputOnError: false,
      quietBusy: true,
      silentNoMain: true,
    });
  }

  const formatSourceText = (text) => {
    try {
      if (NifeFormatter && typeof NifeFormatter.formatDetailed === "function") {
        const result = NifeFormatter.formatDetailed(text);
        if (result && typeof result === "object") {
          const ok = result.ok !== false;
          const formatted = typeof result.text === "string" ? result.text : text;
          return { ok, text: formatted, error: ok ? null : result.error || "Formatting failed" };
        }
      }
      const formatted = NifeFormatter.format(text);
      return { ok: true, text: typeof formatted === "string" ? formatted : text, error: null };
    } catch (error) {
      return { ok: false, text, error: errorMessage(error) };
    }
  };

  const isReadOnlyContext = (context) => Boolean(context) &&
    (context.readOnly === true || context.readonly === true || context.isReadOnly === true);

  const isReadOnlyError = (error) => {
    const message = errorMessage(error);
    return /read[-_ ]?only/i.test(message) || /read[-_ ]?only/i.test(String(error?.code ?? ""));
  };

  function editorContextFor(path) {
    try {
      if (typeof api.editor?.getContext === "function") {
        const context = api.editor.getContext(path);
        if (context) return context;
      }
    } catch {}
    try {
      const active = api.editor?.getActive?.();
      if (active && (!active.path || active.path === path)) return active;
    } catch {}
    return null;
  }

  function editorTextFor(path, fallbackText) {
    try {
      if (typeof api.editor?.getText === "function") {
        const text = api.editor.getText(path);
        if (typeof text === "string") return text;
      }
    } catch {}
    try {
      const active = api.editor?.getActive?.();
      if (active && active.path === path && typeof active.text === "string") return active.text;
    } catch {}
    return typeof fallbackText === "string" ? fallbackText : null;
  }

  function isReadOnlyPath(path, context) {
    if (isReadOnlyContext(context)) return true;
    try {
      const active = api.editor?.getActive?.();
      if (active && active.path === path && isReadOnlyContext(active)) return true;
    } catch {}
    return false;
  }

  function captureSelection(context) {
    if (!context) return null;
    const selection = context.selection;
    if (selection && typeof selection.from === "number" && typeof selection.to === "number") {
      return { from: selection.from, to: selection.to };
    }
    if (context.cursor && typeof context.cursor.offset === "number") {
      return { from: context.cursor.offset, to: context.cursor.offset };
    }
    return null;
  }

  function mapOffsetThroughEdit(offset, oldText, newText) {
    if (typeof offset !== "number" || !Number.isFinite(offset)) return null;
    const oldLength = oldText.length;
    const newLength = newText.length;
    const clamped = Math.max(0, Math.min(oldLength, Math.trunc(offset)));
    let prefix = 0;
    const limit = Math.min(oldLength, newLength);
    while (prefix < limit && oldText.charCodeAt(prefix) === newText.charCodeAt(prefix)) prefix += 1;
    if (clamped <= prefix) return Math.min(newLength, clamped);
    let suffix = 0;
    const maxSuffix = limit - prefix;
    while (
      suffix < maxSuffix &&
      oldText.charCodeAt(oldLength - 1 - suffix) === newText.charCodeAt(newLength - 1 - suffix)
    ) suffix += 1;
    const oldTail = oldLength - suffix;
    if (clamped >= oldTail) return newLength - (oldLength - clamped);
    const oldMiddle = oldTail - prefix;
    const newMiddle = newLength - suffix - prefix;
    if (oldMiddle <= 0 || newMiddle <= 0) return newLength - suffix;
    const relative = (clamped - prefix) / oldMiddle;
    return Math.max(0, Math.min(newLength, prefix + Math.round(relative * newMiddle)));
  }

  function restoreSelection(path, selection, oldText, newText) {
    if (!selection || typeof api.editor?.setSelection !== "function") return;
    try {
      const from = mapOffsetThroughEdit(selection.from, oldText, newText);
      const to = mapOffsetThroughEdit(selection.to, oldText, newText);
      if (typeof from !== "number" || typeof to !== "number") return;
      const start = Math.max(0, Math.min(newText.length, Math.min(from, to)));
      const end = Math.max(0, Math.min(newText.length, Math.max(from, to)));
      const result = api.editor.setSelection(start, end, path);
      if (result && typeof result.then === "function") void Promise.resolve(result).catch(() => undefined);
    } catch {}
  }

  async function applyDocumentEdit(path, oldText, newText, context) {
    const range = { from: 0, to: oldText.length };
    const edits = [{ range, text: newText }];
    if (typeof api.editor?.applyEdits === "function") {
      const version = context && typeof context.version === "number" ? context.version : undefined;
      const result = version !== undefined
        ? api.editor.applyEdits(edits, path, version)
        : api.editor.applyEdits(edits, path);
      if (result && typeof result.then === "function") await result;
      return;
    }
    if (typeof api.editor?.replaceRange === "function") {
      const result = api.editor.replaceRange(range, newText, path);
      if (result && typeof result.then === "function") await result;
      return;
    }
    if (typeof api.editor?.applyWorkspaceEdit === "function") {
      await api.editor.applyWorkspaceEdit({ changes: { [path]: edits } });
      return;
    }
    throw new Error("Editor does not support applying edits.");
  }

  async function formatDocument(path, options = {}) {
    const command = options.command === true;
    const fallbackText = typeof options.fallbackText === "string" ? options.fallbackText : undefined;
    if (!path || !/\.nife$/i.test(String(path))) {
      if (command) notify("Open a .nife file first.");
      return { applied: false, path: path ?? null, reason: "inactive" };
    }
    const context = editorContextFor(path);
    const text = editorTextFor(path, fallbackText);
    if (typeof text !== "string") {
      logLine(`Could not read editor text: ${path}`);
      return { applied: false, path, reason: "unavailable" };
    }
    if (isReadOnlyPath(path, context)) {
      logLine(`Cannot format read-only file: ${path}`);
      if (command) {
        setStatus("Nife: Format failed");
        notify("Cannot format a read-only file.", { severity: "warning" });
      }
      return { applied: false, path, reason: "readonly" };
    }
    const result = formatSourceText(text);
    if (!result.ok) {
      const message = result.error || "Formatting failed";
      logLine(`Format skipped: ${path}: ${message}`);
      if (command) setStatus("Nife: Format failed");
      return { applied: false, path, reason: "invalid", error: message };
    }
    const formatted = result.text;
    if (formatted === text) {
      if (command) {
        setStatus("Nife: Already formatted");
        logLine(`Already formatted: ${path}`);
      }
      return { applied: false, path, reason: "unchanged" };
    }
    const selection = captureSelection(context);
    try {
      await applyDocumentEdit(path, text, formatted, context);
    } catch (error) {
      if (isReadOnlyError(error)) {
        logLine(`Cannot format read-only file: ${path}`);
        if (command) {
          setStatus("Nife: Format failed");
          notify("Cannot format a read-only file.", { severity: "warning" });
        }
        return { applied: false, path, reason: "readonly" };
      }
      const message = errorMessage(error);
      logLine(`Format failed: ${message}`);
      if (command) {
        setStatus("Nife: Format failed");
        notify(`Format failed: ${message}`, { severity: "error" });
      }
      return { applied: false, path, reason: "error", error: message };
    }
    restoreSelection(path, selection, text, formatted);
    setStatus("Nife: Formatted");
    logLine(`Formatted ${path}`);
    return { applied: true, path, text: formatted };
  }

  async function formatCommand(target) {
    const path = await resolveActiveForCommand(target);
    if (!path) return null;
    return formatDocument(path, { command: true });
  }

  async function formatSavedPath(path, content) {
    if (disposed || manualSaveDepth > 0) return null;
    if (!path || !/\.nife$/i.test(String(path))) return null;
    if (!configBool("formatOnSave", false)) return null;
    if (formattingPaths.has(path)) return null;
    formattingPaths.add(path);
    let result = null;
    try {
      result = await formatDocument(path, { fallbackText: typeof content === "string" ? content : undefined });
    } catch (error) {
      logLine(`Format failed: ${errorMessage(error)}`);
      result = { applied: false, path, reason: "error", error: errorMessage(error) };
    } finally {
      formattingPaths.delete(path);
    }
    if (!disposed) await diagnoseSaved(path);
    return result;
  }

  function formatWillSaveContent(path, content) {
    if (disposed || manualSaveDepth > 0) return undefined;
    if (!path || !/\.nife$/i.test(String(path))) return undefined;
    if (!configBool("formatOnSave", false)) return undefined;
    if (typeof content !== "string") return undefined;
    const result = formatSourceText(content);
    if (!result.ok || result.text === content) return undefined;
    return result.text;
  }

  function splitArgs(input, platform = "linux") {
    const text = String(input ?? "");
    const windows = String(platform || "").toLowerCase() === "windows";
    const args = [];
    let current = "";
    let quote = null;
    let started = false;
    for (let i = 0; i < text.length; i += 1) {
      const ch = text[i];
      const next = i + 1 < text.length ? text[i + 1] : "";
      if (quote === "'") {
        if (ch === "'") quote = null;
        else current += ch;
        started = true;
        continue;
      }
      if (quote === '"') {
        if (ch === '"') {
          quote = null;
        } else if (ch === "\\" && next) {
          if (next === '"' || (!windows && (next === "\\" || next === "$" || next === "`" || next === "\n"))) {
            i += 1;
            if (next !== "\n") current += next;
          } else {
            current += "\\";
          }
        } else {
          current += ch;
        }
        started = true;
        continue;
      }
      if (ch === '"' || ch === "'") {
        quote = ch;
        started = true;
        continue;
      }
      if (/\s/.test(ch)) {
        if (started) {
          args.push(current);
          current = "";
          started = false;
        }
        continue;
      }
      if (ch === "\\" && next) {
        if (/\s/.test(next) || next === '"' || next === "'" || (!windows && (next === "$" || next === "`" || next === "\\"))) {
          i += 1;
          current += next;
        } else {
          current += "\\";
        }
        started = true;
        continue;
      }
      current += ch;
      started = true;
    }
    if (started) args.push(current);
    return args;
  }

  function powerShellQuote(value) {
    return `'${String(value).replaceAll("'", "''")}'`;
  }

  function encodePowerShellCommand(script) {
    const text = String(script);
    const bytes = [];
    for (let i = 0; i < text.length; i += 1) {
      const code = text.charCodeAt(i);
      bytes.push(code & 255, code >> 8);
    }
    let binary = "";
    for (let i = 0; i < bytes.length; i += 0x8000) {
      binary += String.fromCharCode(...bytes.slice(i, i + 0x8000));
    }
    return btoa(binary);
  }

  function shellQuote(value, platform) {
    const text = String(value);
    if (platform === "windows") return powerShellQuote(text);
    return `'${text.replaceAll("'", "'\\''")}'`;
  }

  function buildTerminalCommand(executable, args, platform) {
    if (platform === "windows") {
      const script = `$ErrorActionPreference='Stop'; & ${powerShellQuote(executable)}${args.map((arg) => ` ${powerShellQuote(arg)}`).join("")}`;
      return `powershell.exe -NoProfile -ExecutionPolicy Bypass -EncodedCommand ${encodePowerShellCommand(script)}`;
    }
    return [shellQuote(executable, platform), ...args.map((arg) => shellQuote(arg, platform))].join(" ");
  }

  async function stopIfOutputInUse(path) {
    if (!runProcess || !runInfo || !runInfo.result) return;
    try {
      const target = NifeWorkspace.resolveTarget(api);
      const outputDir = NifeWorkspace.resolveOutputDir(api);
      const stem = NifeWorkspace.basename(path).replace(/\.nife$/i, "");
      const extension = target === "windows-x64" ? ".exe" : "";
      const predicted = `${outputDir}/${stem}${extension}`;
      if (runInfo.result.outputRel === predicted) await stopRun(true);
    } catch {
      // Path prediction is best-effort.
    }
  }

  async function stopRun(silent = false) {
    const process = runProcess;
    runProcess = null;
    runInfo = null;
    if (!process) return false;
    try {
      await process.stop();
    } catch {
      // already exited
    }
    if (!silent) {
      logLine("Nife program stopped.");
      setStatus("Nife: Stopped");
      notify("Nife program stopped.");
    }
    return true;
  }

  async function startProgram(result, args, { terminal = false } = {}) {
    if (!result || !result.ok || !result.outputPath) return false;
    if (terminal) {
      const executable = api.platform === "windows"
        ? `.\\${result.outputRel.replaceAll("/", "\\")}`
        : `./${result.outputRel}`;
      const command = buildTerminalCommand(executable, args, api.platform);
      logLine(`Starting in terminal: ${command}`);
      try {
        const id = api.terminal.open(command);
        if (!id) {
          notify("Could not open an Arc terminal.");
          return false;
        }
      } catch (error) {
        notify(`Could not open an Arc terminal: ${errorMessage(error)}`);
        return false;
      }
      setStatus("Nife: Running in terminal");
      return true;
    }
    if (runProcess) await stopRun(true);
    logLine(`> Running ${result.outputRel}${args.length ? ` ${args.map((arg) => JSON.stringify(arg)).join(" ")}` : ""}`);
    let process;
    try {
      process = await api.process.spawn(result.outputPath, args, { cwd: api.workspace });
    } catch (error) {
      const message = errorMessage(error);
      logLine(`Could not start ${result.outputRel}: ${message}`);
      setStatus("Nife: Run failed");
      output.show();
      notify(`Nife run failed: ${message}`, { severity: "error" });
      return false;
    }
    runProcess = process;
    runInfo = { result, args, terminal: false };
    output.show();
    setStatus("Nife: Running");
    try {
      const listenerOffs = [];
      let settled = false;
      let offExit = null;
      const cleanupListeners = () => {
        while (listenerOffs.length) {
          const off = listenerOffs.pop();
          try {
            if (typeof off === "function") off();
          } catch {
            // ignore
          }
        }
        if (offExit) {
          const off = offExit;
          offExit = null;
          try {
            off();
          } catch {
            // ignore
          }
        }
      };
      listenerOffs.push(process.onStdout((chunk) => output.append(chunk)));
      listenerOffs.push(process.onStderr((chunk) => output.append(chunk)));
      listenerOffs.push(process.onError((error) => {
        if (runProcess !== process) return;
        logLine(`Process error: ${typeof error === "string" ? error : errorMessage(error)}`);
      }));
      const exitHandle = process.onExit(({ code, signal }) => {
        if (settled) return;
        settled = true;
        cleanupListeners();
        if (runProcess !== process) return;
        runProcess = null;
        runInfo = null;
        const shown = code === null || code === undefined ? (signal || "?") : code;
        logLine(`Process exited with code ${shown}${signal ? ` (signal ${signal})` : ""}.`);
        setStatus(`Nife: Exited (${shown})`);
        if (code !== 0) {
          notify(`Nife program exited with ${shown}.`, { severity: "warning", actions: [{ label: "Open Output", run: () => output.show() }] });
        }
        try {
          if (typeof process.stop === "function") void Promise.resolve(process.stop()).catch(() => undefined);
        } catch {
          // ignore
        }
      });
      if (settled) {
        if (typeof exitHandle === "function") {
          try {
            exitHandle();
          } catch {
            // ignore
          }
        }
      } else {
        offExit = exitHandle;
      }
    } catch (error) {
      logLine(`Could not attach to process output: ${errorMessage(error)}`);
    }
    return true;
  }

  async function runPath(path, args, options = {}) {
    await stopIfOutputInUse(path);
    await saveIfOpen(path);
    await refreshIndex();
    const result = await compileFor(path, {
      showCommand: false,
      notifySuccess: false,
      notifyFailure: true,
      openOutputOnError: true,
    });
    if (!result || !result.ok) return false;
    return startProgram(result, args, options);
  }

  async function runCommand(target) {
    const path = await resolveActiveForCommand(target);
    if (!path) return false;
    return runPath(path, splitArgs(configString("programArgs", ""), api.platform), { terminal: false });
  }

  async function runWithArgsCommand() {
    const path = await resolveActiveForCommand();
    if (!path) return false;
    let value;
    try {
      value = await api.ui.showInputBox({
        prompt: "Arguments passed to the Nife program",
        value: configString("programArgs", ""),
        placeHolder: "Ada 'two words'",
      });
    } catch {
      value = null;
    }
    if (value === null || value === undefined) return false;
    return runPath(path, splitArgs(value, api.platform), { terminal: false });
  }

  async function runInTerminalCommand(target) {
    const path = await resolveActiveForCommand(target);
    if (!path) return false;
    return runPath(path, splitArgs(configString("programArgs", ""), api.platform), { terminal: true });
  }

  const language = NifeLanguage.register(api, { index });
  try {
    if (typeof api.languages?.registerFormattingProvider === "function") {
      const off = api.languages.registerFormattingProvider(
        { language: NifeLanguage.LANGUAGE_ID || "nife" },
        { provideFormatting: ({ text }) => NifeFormatter.format(text) },
      );
      if (typeof off === "function") cleanupFns.push(off);
    }
  } catch {}
  const debuggerController = NifeDebugger.createController(api, {
    output,
    stopOnEntry: () => configBool("stopOnEntry", false),
    loadProgram: async () => {
      const path = debugTargetPath || activeNifePath();
      if (!path) throw new Error("Open a .nife file first.");
      lastNifePath = path;
      await saveIfOpen(path);
      await refreshIndex();
      const compilerPath = await NifeWorkspace.resolveCompiler(api);
      const loaded = await NifeWorkspace.loadDebugProgram(api, {
        activePath: path,
        index,
        compilerPath,
      });
      return {
        program: loaded.program,
        args: splitArgs(configString("programArgs", ""), api.platform),
        activePath: path,
      };
    },
  });

  const sessionState = () => {
    try {
      return debuggerController.getSession()?.getState() ?? null;
    } catch {
      return null;
    }
  };

  const targetForPath = (path) => ({ kind: "file", path });
  const templateController = NifeTemplates.createController(api, {
    onBuild: (result) => buildCommand(targetForPath(result.mainPath)),
    onRun: (result) => runCommand(targetForPath(result.mainPath)),
    onDebug: (result) => debugStart(result.mainPath),
    onCreated: () => {
      scheduleIndexRefresh(40);
      void uiEditorController.refreshProjectDetection().then(() => syncUiEditorAction());
    },
    onOpenUiEditor: (result) => openUiEditor(result && result.folder ? result.folder : null),
  });
  const uiEditorController = NifeNeat.createController(api);
  await uiEditorController.refreshProjectDetection();

  async function openUiEditor(projectPath = null) {
    if (projectPath !== null && projectPath !== undefined) {
      return uiEditorController.openProject(projectPath);
    }
    if (uiEditorController.hasUiProject()) {
      return uiEditorController.openProject();
    }
    templateController.selectPreset("neat-ui");
    templateController.openPanel();
    return null;
  }

  async function debugStart(targetPath = null) {
    if (targetPath) {
      debugTargetPath = targetPath;
      if (debuggerController.getSession()) {
        try {
          await debuggerController.stop();
        } catch {
          // A stale session should not block starting the selected file.
        }
      }
    }
    try {
      return await debuggerController.start({ pauseAtEntry: configBool("stopOnEntry", false) });
    } catch (error) {
      notify(`Nife debugger: ${errorMessage(error)}`, { severity: "error" });
      return null;
    } finally {
      debugTargetPath = null;
    }
  }

  async function debugStepInto() {
    const state = sessionState();
    if (state?.status === "paused") return debuggerController.stepInto();
    if (state?.status === "running") {
      notify("Pause the Nife debugger before stepping.");
      return;
    }
    return debuggerController.start({ pauseAtEntry: true });
  }

  async function debugStepOver() {
    const state = sessionState();
    if (state?.status !== "paused") {
      notify("Start debugging and pause before stepping over.");
      return;
    }
    return debuggerController.stepOver();
  }

  async function debugStepOut() {
    const state = sessionState();
    if (state?.status !== "paused") {
      notify("Start debugging and pause before stepping out.");
      return;
    }
    return debuggerController.stepOut();
  }

  async function debugStop() {
    try {
      await debuggerController.stop();
    } catch {
      // ignore
    }
    setStatus("Nife: Idle");
  }

  async function debugRestart() {
    try {
      return await debuggerController.restart({ pauseAtEntry: configBool("stopOnEntry", false) });
    } catch (error) {
      notify(`Nife debugger: ${errorMessage(error)}`, { severity: "error" });
      return null;
    }
  }

  function debugToggleBreakpoint() {
    try {
      return debuggerController.toggleBreakpoint();
    } catch (error) {
      notify(`Nife debugger: ${errorMessage(error)}`, { severity: "error" });
      return null;
    }
  }

  function registerCommand(id, title, description, run) {
    api.ui.registerCommand({
      id,
      title,
      description,
      run: async () => {
        try {
          return await run();
        } catch (error) {
          const message = errorMessage(error);
          logLine(`Command failed: ${message}`);
          notify(message, { severity: "error" });
          return null;
        }
      },
    });
  }

  registerCommand("new-project", "Nife: New Project…", "Choose a Nife preset and create a project in the workspace.", () => templateController.openPanel());
  registerCommand("build", "Nife: Build Active File", "Compile the active .nife file with nifec.", () => buildCommand());
  registerCommand("format", "Nife: Format Document", "Format the active .nife document.", () => formatCommand());
  registerCommand("run", "Nife: Run Active File", "Compile and run the active Nife program.", () => runCommand());
  registerCommand("run-with-args", "Nife: Run Active File with Arguments…", "Prompt for arguments, compile, and run.", () => runWithArgsCommand());
  registerCommand("run-in-terminal", "Nife: Run in Terminal", "Compile and launch the Nife program in an Arc terminal.", () => runInTerminalCommand());
  registerCommand("stop-run", "Nife: Stop Running Program", "Stop the program started by Nife: Run.", () => stopRun(false));
  registerCommand("debug.start", "Nife: Start Debugging / Continue", "Start a Nife debug session or continue to the next breakpoint.", () => debugStart());
  registerCommand("debug.pause", "Nife: Pause", "Pause the running Nife debugger.", () => debuggerController.pause());
  registerCommand("debug.step-over", "Nife: Step Over", "Step over the next call in the Nife debugger.", () => debugStepOver());
  registerCommand("debug.step-into", "Nife: Step Into", "Start debugging at entry or step into the next call.", () => debugStepInto());
  registerCommand("debug.step-out", "Nife: Step Out", "Run until the current Nife function returns.", () => debugStepOut());
  registerCommand("debug.stop", "Nife: Stop Debugging", "Stop the active Nife debug session.", () => debugStop());
  registerCommand("debug.restart", "Nife: Restart Debugging", "Restart the active Nife debug session.", () => debugRestart());
  registerCommand("debug.toggle-breakpoint", "Nife: Toggle Breakpoint", "Toggle a breakpoint on the current line.", () => debugToggleBreakpoint());
  registerCommand("debug.open", "Nife: Open Debugger", "Open the Nife Debugger panel.", () => debuggerController.openPanel());
  registerCommand("ui-editor", "Nife: Open UI Editor", "Open the Neat UI editor for the detected UI app, or create one.", () => openUiEditor());
  registerCommand("select-target", "Nife: Select Target…", "Choose the Nife compile target.", async () => {
    const current = configString("target", "auto");
    const choice = await api.ui.showQuickPick(
      [
        { label: "Auto", description: "linux-x64 on Linux/macOS, windows-x64 on Windows", value: "auto" },
        { label: "linux-x64", description: "Linux ELF64 executable", value: "linux-x64" },
        { label: "windows-x64", description: "Windows PE32+ executable", value: "windows-x64" },
      ],
      { placeHolder: "Nife target" },
    );
    if (typeof choice === "string") {
      api.configuration.update("target", choice);
      notify(`Nife target set to ${choice}.`);
    } else if (current) {
      notify(`Nife target: ${current}.`);
    }
  });

  const addKeybinding = (commandId, shortcut, condition = "arc-nife.enabled") => {
    try {
      const off = api.keybindings.register(commandId, shortcut, condition);
      if (typeof off === "function") cleanupFns.push(off);
    } catch {
      // keybinding registration is best-effort
    }
  };
  addKeybinding("build", "Ctrl+Shift+B");
  addKeybinding("format", "Shift+Alt+F");
  addKeybinding("run", "Ctrl+F5");
  addKeybinding("debug.start", "F5");
  addKeybinding("debug.step-over", "F10");
  addKeybinding("debug.step-into", "F11");
  addKeybinding("debug.step-out", "Shift+F11");
  addKeybinding("debug.stop", "Shift+F5");
  addKeybinding("debug.restart", "Ctrl+Shift+F5");
  addKeybinding("debug.toggle-breakpoint", "F9");

  try {
    api.ui.registerStatusItem({
      id: "status",
      text: status,
      tooltip: "Nife build and debugger status. Click to open the Nife Debugger.",
      position: "right",
      onClick: () => debuggerController.openPanel(),
    });
    api.ui.setContext("arc-nife.enabled", true);
  } catch {
    // status registration is best-effort
  }

  const toolbarIcon = (name, path, fallback) => {
    try {
      if (typeof api.icons?.register !== "function") return fallback;
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path fill="none" d="${path}"/></svg>`;
      const off = api.icons.register(name, svg);
      if (typeof off === "function") cleanupFns.push(off);
      return name;
    } catch {
      return fallback;
    }
  };
  api.ui.registerAction({
    id: "new-project",
    label: "New Nife project",
    title: "New Nife project from a preset",
    icon: toolbarIcon("new-project", "M2 6a2 2 0 0 1 2-2h5l3 3h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2ZM9 13h6m-3-3v6", "puzzle"),
    onClick: () => templateController.openPanel(),
  });
  api.ui.registerAction({
    id: "build",
    label: "Build Nife file",
    title: "Build active Nife file (Ctrl+Shift+B)",
    icon: toolbarIcon("build", "M8 5q5-5 10 0l4 4-4 4-3-3-3 3-3-3 3-3ZM9 10l-6 6 3 3 6-6", "puzzle"),
    onClick: () => void buildCommand(),
  });
  api.ui.registerAction({
    id: "run",
    label: "Run Nife file",
    title: "Build and run active Nife file (Ctrl+F5)",
    icon: toolbarIcon("run", "M6 3l15 9-15 9Z", "globe"),
    onClick: () => void runCommand(),
  });
  api.ui.registerAction({
    id: "debug",
    label: "Debug Nife",
    title: "Start or continue Nife debugging (F5)",
    icon: toolbarIcon("debug", "M6 9h12v6a6 6 0 0 1-12 0ZM8 9V8a4 4 0 0 1 8 0v1M9 5 7 3m8 2 2-2M6 10 3 7m15 3 3-3M6 14H2m16 0h4M7 18l-3 3m13-3 3 3M12 14v7", "server"),
    onClick: () => void debugStart(),
  });
  const uiEditorActionDefinition = {
    id: "ui-editor",
    label: "Nife UI Editor",
    title: "Open the Neat XML/CSS UI editor for this UI app",
    icon: toolbarIcon("ui-editor", "M3 5h18v14H3zM3 9h18M9 9v10M12 13h6M12 16h4", "layout"),
    onClick: () => void openUiEditor(),
  };
  let uiEditorActionRegistered = false;
  let uiEditorHideStyle = null;
  function syncUiEditorAction() {
    const hasProject = uiEditorController.hasUiProject();
    if (hasProject) {
      if (!uiEditorActionRegistered) {
        try {
          api.ui.registerAction(uiEditorActionDefinition);
          uiEditorActionRegistered = true;
        } catch {
          // Toolbar registration is best-effort.
        }
      }
      if (uiEditorHideStyle) {
        try { uiEditorHideStyle(); } catch {
          // ignore
        }
        uiEditorHideStyle = null;
      }
    } else if (uiEditorActionRegistered && !uiEditorHideStyle && typeof api.ui?.addStyles === "function") {
      try {
        // Arc has no unregisterAction API; hide the stale toolbar button when no UI app remains.
        uiEditorHideStyle = api.ui.addStyles('[data-toolbar-id="arc-nife:ui-editor"] { display: none !important; }');
      } catch {
        uiEditorHideStyle = "unsupported";
      }
    }
  }
  syncUiEditorAction();

  try {
    if (typeof api.files?.registerIcon === "function") {
      const fileIconSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 50 50"><defs><linearGradient id="g" x1="0%" y1="0%" x2="100%" y2="100%"><stop offset="0%" stop-color="#00E5FF"/><stop offset="100%" stop-color="#007BFF"/></linearGradient></defs><path fill="url(#g)" d="M0 2Q0 0 2 0H14V13L27 0H36L50 14V48Q50 50 48 50H36V14H14V50H2Q0 50 0 48V27L13 14H0Z"/></svg>`;
      const off = api.files.registerIcon({ extensions: ["nife"], svg: fileIconSvg });
      if (typeof off === "function") cleanupFns.push(off);
    }
  } catch {
    // file icons are optional on older Arc builds
  }

  const registerContextItem = (definition) => {
    api.ui.registerContextMenuItem(definition);
  };
  registerContextItem({
    id: "nife-build",
    label: "Build with Nife",
    onClick: ({ target } = {}) => buildCommand(target),
  });
  registerContextItem({
    id: "nife-run",
    label: "Run with Nife",
    onClick: ({ target } = {}) => runCommand(target),
  });
  registerContextItem({
    id: "nife-debug",
    label: "Debug with Nife",
    onClick: ({ target } = {}) => {
      const path = activeNifePath(target);
      if (!path) {
        notify("Select a .nife file to debug.");
        return Promise.resolve(null);
      }
      return debugStart(path);
    },
  });

  const unsubscribe = (off) => {
    if (typeof off === "function") cleanupFns.push(off);
  };
  try {
    unsubscribe(api.events.on("workspace:changed", () => {
      lastBuild = null;
      lastNifePath = null;
      setStatus("Nife: Idle");
      if (runProcess) {
        const process = runProcess;
        runProcess = null;
        runInfo = null;
        void process.stop().catch(() => undefined);
      }
      scheduleIndexRefresh(0);
      void uiEditorController.refreshProjectDetection().then(() => syncUiEditorAction());
    }));
  } catch {
    // events are optional in older Arc builds
  }
  try {
    unsubscribe(api.editor.onActiveChanged((context) => {
      if (context && context.path && /\.nife$/i.test(context.path)) {
        try {
          lastNifePath = normalizePath(context.path);
        } catch {
          // ignore
        }
      }
    }));
  } catch {
    // ignore
  }
  try {
    if (typeof api.editor.onWillSave === "function") {
      unsubscribe(api.editor.onWillSave((event) => {
        if (!event || typeof event.path !== "string") return undefined;
        return formatWillSaveContent(event.path, event.content);
      }));
    }
  } catch {}
  try {
    unsubscribe(api.editor.onDocumentSaved((event) => {
      const path = event && typeof event === "object" ? event.path : event;
      if (!path || !/\.nife$/i.test(path)) return;
      const content = event && typeof event === "object" && typeof event.content === "string"
        ? event.content
        : undefined;
      scheduleIndexRefresh(80);
      if (configBool("formatOnSave", false) && manualSaveDepth === 0) {
        if (disposed || formattingPaths.has(path)) return;
        void formatSavedPath(path, content);
      } else {
        void diagnoseSaved(path);
      }
    }));
  } catch {
    // ignore
  }
  try {
    unsubscribe(api.editor.onDocumentChanged(({ path }) => {
      if (path && /\.nife$/i.test(path)) scheduleIndexRefresh();
    }));
  } catch {
    // ignore
  }
  try {
    if (typeof api.files.watch === "function") {
      unsubscribe(api.files.watch("**/*.nife", () => scheduleIndexRefresh(), {
        ignore: ["build/**", "dist/**", "node_modules/**", "target/**"],
      }));
      unsubscribe(api.files.watch("**/app.ui.xml", () => {
        void uiEditorController.refreshProjectDetection().then(() => syncUiEditorAction());
      }, { ignore: ["build/**", "dist/**", "node_modules/**", "target/**"] }));
    }
  } catch {
    // watching is optional
  }
  try {
    unsubscribe(api.editor.onDocumentOpened(({ path }) => {
      if (path && /\.nife$/i.test(path)) scheduleIndexRefresh(50);
    }));
  } catch {
    // ignore
  }

  void refreshIndex();

  return () => {
    if (disposed) return;
    disposed = true;
    if (refreshTimer !== null) {
      try {
        api.timers.clearTimeout(refreshTimer);
      } catch {
        // ignore
      }
      refreshTimer = null;
    }
    if (runProcess) {
      const process = runProcess;
      runProcess = null;
      void process.stop().catch(() => undefined);
    }
    while (cleanupFns.length) {
      const fn = cleanupFns.pop();
      try {
        fn();
      } catch {
        // best-effort cleanup
      }
    }
    try {
      debuggerController.dispose();
    } catch {
      // ignore
    }
    try {
      templateController.dispose();
    } catch {
      // ignore
    }
    try {
      if (typeof uiEditorHideStyle === "function") uiEditorHideStyle();
      uiEditorHideStyle = null;
    } catch {
      // ignore
    }
    try {
      uiEditorController.dispose();
    } catch {
      // ignore
    }
    try {
      language.dispose();
    } catch {
      // ignore
    }
    try {
      diagnosticsCollection.dispose();
    } catch {
      // ignore
    }
    try {
      api.ui.setContext("arc-nife.enabled", false);
    } catch {
      // ignore
    }
  };
}
