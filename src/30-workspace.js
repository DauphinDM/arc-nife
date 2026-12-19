const NifeWorkspace = (() => {
  const EXCLUDED_SEGMENTS = new Set([".git", "build", "dist", ".arc-nife", "node_modules", "target", ".direnv", "__pycache__"]);
  const DEFAULT_OUTPUT_DIR = "build/nife";

  const slash = (value) => String(value ?? "").replaceAll("\\", "/");
  const trimSlashes = (value) => slash(value).replace(/\/+$/, "");
  const isAbsolutePath = (value) => /^([a-zA-Z]:\/|\/|\\\\)/.test(slash(value));

  function dirname(value) {
    const text = slash(value);
    const index = text.lastIndexOf("/");
    if (index < 0) return "";
    if (index === 0) return "/";
    return text.slice(0, index);
  }

  function basename(value) {
    const text = slash(value).replace(/\/+$/, "");
    const index = text.lastIndexOf("/");
    return index < 0 ? text : text.slice(index + 1);
  }

  function parentPath(value) {
    return dirname(value);
  }

  function stripLeadingDotSlash(value) {
    return slash(value).replace(/^\.\//, "");
  }

  function normalizeRelative(value) {
    const parts = [];
    for (const part of slash(value).split("/")) {
      if (!part || part === ".") continue;
      if (part === "..") {
        if (!parts.length) throw new Error("Path must stay inside the workspace.");
        parts.pop();
      } else {
        parts.push(part);
      }
    }
    return parts.join("/");
  }

  function workspaceRelative(workspace, absolutePath) {
    const root = trimSlashes(workspace);
    const candidate = slash(absolutePath);
    if (!root) return null;
    if (candidate === root) return "";
    const prefix = `${root}/`;
    return candidate.startsWith(prefix) ? candidate.slice(prefix.length) : null;
  }

  function joinPath(...parts) {
    const values = parts.filter((part) => part !== undefined && part !== null && String(part) !== "");
    if (!values.length) return "";
    let result = slash(values[0]);
    for (let index = 1; index < values.length; index += 1) {
      const part = slash(values[index]).replace(/^\/+/, "");
      if (!part) continue;
      result = result.replace(/\/+$/, "");
      result += `/${part}`;
    }
    return result;
  }

  function displayPath(path) {
    return slash(path).replace(/^\.\//, "");
  }

  function utf8ByteColumnToUtf16Index(lineText, byteCol) {
    const target = Math.max(0, (Number(byteCol) || 1) - 1);
    const text = String(lineText ?? "");
    if (target === 0) return 0;
    let bytes = 0;
    let offset = 0;
    for (const ch of text) {
      if (bytes >= target) return offset;
      const code = ch.codePointAt(0);
      const length = code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
      if (bytes + length > target) return offset;
      bytes += length;
      offset += ch.length;
    }
    return offset;
  }

  function lineColToOffset(text, line, col) {
    const value = String(text ?? "");
    const lines = value.split("\n");
    const targetLine = Math.max(1, Math.min(Number(line) || 1, lines.length));
    let offset = 0;
    for (let index = 0; index < targetLine - 1; index += 1) {
      offset += lines[index].length + 1;
    }
    const lineText = lines[targetLine - 1] ?? "";
    return Math.max(0, Math.min(value.length, offset + utf8ByteColumnToUtf16Index(lineText, col)));
  }

  function offsetToLineCol(text, offset) {
    const value = String(text ?? "");
    const clamped = Math.max(0, Math.min(Number(offset) || 0, value.length));
    let line = 1;
    let lineStart = 0;
    for (let index = 0; index < clamped; index += 1) {
      if (value.charCodeAt(index) === 10) {
        line += 1;
        lineStart = index + 1;
      }
    }
    return { line, col: clamped - lineStart + 1 };
  }

  function isExcludedPath(path) {
    return slash(path).split("/").some((part) => EXCLUDED_SEGMENTS.has(part));
  }

  class WorkspaceIndex {
    constructor(api) {
      this.api = api;
      this.files = new Map();
      this.namespaces = new Map();
      this.namespaceFiles = new Map();
      this.indexedWorkspace = null;
      this.ready = false;
      this.refreshing = null;
      this.pendingRefresh = null;
      this.lastError = null;
      this.generation = 0;
    }

    async refresh(options = {}) {
      const requestedForce = Boolean(options.force);
      if (!this.api.workspace) {
        this.files.clear();
        this.namespaces.clear();
        this.namespaceFiles.clear();
        this.indexedWorkspace = null;
        this.ready = true;
        this.lastError = null;
        return this;
      }
      if (this.refreshing) {
        if (!this.pendingRefresh) this.pendingRefresh = { force: false };
        this.pendingRefresh.force = this.pendingRefresh.force || requestedForce;
        return this.refreshing;
      }
      const runner = (async () => {
        let force = requestedForce;
        do {
          this.pendingRefresh = null;
          await this.refreshInternal({ force });
          if (this.pendingRefresh) force = force || this.pendingRefresh.force;
        } while (this.pendingRefresh);
        return this;
      })();
      const tracked = runner.finally(() => {
        if (this.refreshing === tracked) this.refreshing = null;
      });
      this.refreshing = tracked;
      return tracked;
    }

    async refreshInternal(options = {}) {
      const force = Boolean(options.force);
      const api = this.api;
      const workspace = api.workspace;
      if (!workspace) {
        this.files.clear();
        this.namespaces.clear();
        this.namespaceFiles.clear();
        this.indexedWorkspace = null;
        this.ready = true;
        return this;
      }
      if (this.indexedWorkspace && this.indexedWorkspace !== workspace) {
        this.files.clear();
        this.namespaces.clear();
        this.namespaceFiles.clear();
        this.ready = false;
      }
      let paths;
      try {
        paths = await api.files.find("**/*.nife", {
          exclude: ["node_modules", ".git", "build", "dist", ".arc-nife", "target"],
          maxResults: 4000,
        });
      } catch (error) {
        if (api.workspace !== workspace) return this;
        this.lastError = error instanceof Error ? error.message : String(error);
        this.ready = true;
        return this;
      }
      if (api.workspace !== workspace) return this;
      const unique = [...new Set((paths || []).map((path) => stripLeadingDotSlash(path)))]
        .filter((path) => path.endsWith(".nife") && !isExcludedPath(path))
        .sort();
      const previousFiles = this.files;
      const nextFiles = new Map();
      const limit = 12;
      let cursor = 0;
      const worker = async () => {
        while (cursor < unique.length) {
          if (api.workspace !== workspace) return;
          const index = cursor;
          cursor += 1;
          const path = unique[index];
          try {
            const stat = await api.files.stat(path);
            if (api.workspace !== workspace) return;
            const previous = previousFiles.get(path);
            if (!force && previous && previous.mtime === stat.mtime && previous.size === stat.size) {
              nextFiles.set(path, previous);
              continue;
            }
            const text = await api.files.read(path);
            if (api.workspace !== workspace) return;
            const program = NifeCore.parse(text, path);
            nextFiles.set(path, {
              path,
              text,
              program,
              namespaceName: program.namespaceName || "",
              usings: program.usings.map((entry) => entry.name),
              functions: program.functions,
              diagnostics: program.diagnostics || [],
              mtime: stat.mtime,
              size: stat.size,
            });
          } catch (error) {
            if (api.workspace !== workspace) return;
            this.lastError = error instanceof Error ? error.message : String(error);
          }
        }
      };
      await Promise.all(Array.from({ length: Math.min(limit, unique.length) }, () => worker()));
      if (api.workspace !== workspace) return this;
      const namespaces = new Map();
      const namespaceFiles = new Map();
      const sortedPaths = [...nextFiles.keys()].sort((left, right) => {
        const leftLib = left.startsWith("lib/") ? 1 : 0;
        const rightLib = right.startsWith("lib/") ? 1 : 0;
        return leftLib - rightLib || left.localeCompare(right);
      });
      for (const path of sortedPaths) {
        const entry = nextFiles.get(path);
        const name = entry.namespaceName;
        if (!name) continue;
        if (!namespaceFiles.has(name)) namespaceFiles.set(name, []);
        namespaceFiles.get(name).push(entry);
        if (!namespaces.has(name)) namespaces.set(name, entry);
      }
      this.files = nextFiles;
      this.namespaces = namespaces;
      this.namespaceFiles = namespaceFiles;
      this.indexedWorkspace = workspace;
      this.ready = true;
      this.lastError = null;
      this.generation += 1;
      return this;
    }

    getFile(path) {
      return this.files.get(stripLeadingDotSlash(path)) ?? null;
    }

    getNamespace(name) {
      return this.namespaces.get(name) ?? null;
    }

    getNamespaceFiles(name) {
      return [...(this.namespaceFiles.get(name) ?? [])];
    }

    allFiles() {
      return [...this.files.values()];
    }

    findFunctions(query = "") {
      const needle = String(query || "").toLowerCase();
      const results = [];
      for (const entry of this.files.values()) {
        for (const fn of entry.functions) {
          if (fn.isExternal) continue;
          const qualified = fn.namespaceName ? `${fn.namespaceName}.${fn.name}` : fn.name;
          if (needle && !qualified.toLowerCase().includes(needle) && !fn.name.toLowerCase().includes(needle)) continue;
          results.push({ entry, fn, qualified });
        }
      }
      results.sort((left, right) => left.qualified.localeCompare(right.qualified));
      return results;
    }
  }

  function apiConfig(api, key, fallback) {
    try {
      return api.configuration.get(key, fallback);
    } catch {
      return fallback;
    }
  }

  async function hostReadTextFile(api, absolutePath) {
    try {
      if (api.platform === "windows") {
        const result = await api.process.exec(
          "powershell.exe",
          [
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            "[Console]::Out.Write([IO.File]::ReadAllText($env:ARC_NIFE_READ_PATH))",
          ],
          { cwd: api.workspace || undefined, env: { ARC_NIFE_READ_PATH: absolutePath }, timeoutMs: 15000 },
        );
        return result && result.code === 0 ? result.stdout : null;
      }
      const result = await api.process.exec("cat", [absolutePath], {
        cwd: api.workspace || undefined,
        timeoutMs: 15000,
      });
      return result && result.code === 0 ? result.stdout : null;
    } catch {
      return null;
    }
  }

  async function workspaceDirectoryExists(api, relativePath) {
    if (!api.workspace) return false;
    try {
      const stat = await api.files.stat(relativePath);
      return Boolean(stat && stat.isDirectory);
    } catch {
      return false;
    }
  }

  async function workspaceFileExists(api, relativePath) {
    if (!api.workspace) return false;
    try {
      return await api.files.exists(relativePath);
    } catch {
      return false;
    }
  }

  async function resolveCompiler(api) {
    const configured = String(apiConfig(api, "compilerPath", "") || "").trim();
    if (configured) {
      return isAbsolutePath(configured)
        ? slash(configured)
        : joinPath(api.workspace, normalizeRelative(configured));
    }
    if (!api.workspace) throw new Error("Open a folder before building Nife code.");
    const executableNames = api.platform === "windows" ? ["nifec.exe", "nifec"] : ["nifec"];
    const candidates = [];
    for (const name of executableNames) {
      candidates.push(`build/${name}`, `build/Release/${name}`, `build/bin/${name}`, name);
    }
    for (const candidate of candidates) {
      if (await workspaceFileExists(api, candidate)) {
        const absolute = joinPath(api.workspace, candidate);
        if (api.platform !== "windows" && candidate.startsWith("build/") && candidate !== "build/nifec") {
          const plain = `build/${basename(candidate)}`;
          if (await workspaceFileExists(api, plain)) return joinPath(api.workspace, plain);
        }
        return absolute;
      }
    }
    for (const name of executableNames) {
      try {
        const found = await api.process.which(name);
        if (found) return found;
      } catch {
        // keep looking
      }
    }
    throw new Error(
      "Could not find nifec. Build the Nife compiler or set compilerPath in Settings → Plugins → Nife.",
    );
  }

  function resolveTarget(api) {
    const configured = String(apiConfig(api, "target", "auto") || "auto");
    if (configured === "linux-x64" || configured === "windows-x64") return configured;
    return api.platform === "windows" ? "windows-x64" : "linux-x64";
  }

  function resolveOutputDir(api) {
    const configured = String(apiConfig(api, "outputDirectory", DEFAULT_OUTPUT_DIR) || DEFAULT_OUTPUT_DIR).trim();
    if (!configured) return DEFAULT_OUTPUT_DIR;
    if (isAbsolutePath(configured)) throw new Error("outputDirectory must be relative to the workspace.");
    return normalizeRelative(configured) || DEFAULT_OUTPUT_DIR;
  }

  function resolveExplorerLibraryPath(api) {
    const configured = String(apiConfig(api, "libraryPath", "") || "").trim();
    if (!configured) return null;
    return isAbsolutePath(configured) ? slash(configured) : joinPath(api.workspace, normalizeRelative(configured));
  }

  async function resolveLibraryDir(api, compilerPath) {
    const configured = resolveExplorerLibraryPath(api);
    if (configured) return configured;
    if (api.workspace && await workspaceDirectoryExists(api, "lib")) {
      return joinPath(api.workspace, "lib");
    }
    return null;
  }

  async function resolveLibraryDirs(api, compilerPath) {
    const dirs = [];
    const push = (dir) => {
      if (!dir) return;
      const value = trimSlashes(dir);
      if (value && !dirs.includes(value)) dirs.push(value);
    };
    push(resolveExplorerLibraryPath(api));
    if (api.workspace) push(joinPath(api.workspace, "lib"));
    if (compilerPath) {
      const compilerDir = dirname(compilerPath);
      if (compilerDir) {
        if (basename(compilerDir) !== "bin" || !(await workspaceDirectoryExists(api, "lib"))) {
          push(joinPath(compilerDir, "share/nife/lib"));
        }
        if (basename(compilerDir) === "bin") {
          const root = parentPath(compilerDir);
          if (root) {
            const marker = await hostReadTextFile(api, joinPath(root, ".default"));
            const version = marker ? marker.trim() : "";
            if (version) push(joinPath(root, version, "share/nife/lib"));
            push(joinPath(root, "share/nife/lib"));
          }
        } else {
          const root = parentPath(compilerDir);
          if (root) push(joinPath(root, "share/nife/lib"));
        }
      }
    }
    if (api.platform !== "windows") {
      push("/usr/local/share/nife/lib");
      push("/usr/share/nife/lib");
    }
    return dirs;
  }

  function parseCompilerDiagnostics(output, workspace, cwd) {
    const lines = String(output ?? "").split(/\r?\n/);
    const diagnostics = [];
    const pattern = /^(.*):(\d+):(\d+): (error|warning)(?:\[([^\]]+)\])?: (.*)$/;
    for (const rawLine of lines) {
      const line = rawLine.trimEnd();
      if (!line) continue;
      const match = pattern.exec(line);
      if (!match) continue;
      const rawPath = slash(match[1]);
      let absPath = rawPath;
      if (!isAbsolutePath(rawPath)) absPath = joinPath(cwd || workspace || "", rawPath);
      let relativePath = workspace ? workspaceRelative(workspace, absPath) : null;
      if (relativePath === null && workspace && !isAbsolutePath(rawPath)) {
        try {
          relativePath = normalizeRelative(rawPath);
        } catch {
          relativePath = null;
        }
      }
      diagnostics.push({
        rawPath,
        absPath,
        path: relativePath,
        line: Number(match[2]),
        col: Number(match[3]),
        severity: match[4] === "warning" ? "warning" : "error",
        code: match[5] || "E0000",
        message: match[6] || "",
      });
    }
    return diagnostics;
  }

  function unlocatedErrors(output) {
    return String(output ?? "")
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line && /^(nifec:|error:|.*error:)/.test(line) && !/^(.*):\d+:\d+: (error|warning)/.test(line));
  }

  async function extraWorkspaceSources(api, activePath, activeProgram, index, libraryDir) {
    const sources = [];
    if (!activeProgram) return sources;
    const active = normalizeRelative(activePath);
    const libPrefix = libraryDir
      ? (() => {
          const rel = workspaceRelative(api.workspace, libraryDir);
          return rel ? `${normalizeRelative(rel)}/` : null;
        })()
      : null;
    const byNamespace = new Map();
    if (index) {
      for (const entry of index.allFiles()) {
        if (!entry.namespaceName) continue;
        if (libPrefix && entry.path.startsWith(libPrefix)) continue;
        if (!byNamespace.has(entry.namespaceName)) byNamespace.set(entry.namespaceName, []);
        byNamespace.get(entry.namespaceName).push(entry.path);
      }
    }
    const seen = new Set([active]);
    const processedNamespaces = new Set(["std"]);
    const queue = [];
    const processNamespace = (name) => {
      if (!name || processedNamespaces.has(name)) return;
      processedNamespaces.add(name);
      for (const path of byNamespace.get(name) || []) {
        if (seen.has(path)) continue;
        seen.add(path);
        sources.push(path);
        const entry = index ? index.getFile(path) : null;
        if (entry) {
          for (const using of entry.usings) queue.push(using);
        }
      }
    };
    if (activeProgram.namespaceName) processNamespace(activeProgram.namespaceName);
    for (const entry of activeProgram.usings) queue.push(entry.name);
    while (queue.length) {
      const name = queue.shift();
      if (!name) continue;
      processNamespace(name);
    }
    return sources;
  }

  async function updateDiagnosticsCollection(api, collection, diagnostics, activePath, activeText, extraWarnings = []) {
    if (!collection) return;
    collection.clear();
    const grouped = new Map();
    for (const diagnostic of diagnostics) {
      if (!diagnostic.path) continue;
      if (!grouped.has(diagnostic.path)) grouped.set(diagnostic.path, []);
      grouped.get(diagnostic.path).push(diagnostic);
    }
    for (const [path, items] of grouped) {
      let text = null;
      try {
        text = api.editor.getText(path);
      } catch {
        text = null;
      }
      if (text === null || text === undefined) {
        try {
          text = await api.files.read(path);
        } catch {
          text = null;
        }
      }
      if (text === null || text === undefined) continue;
      const markers = items.map((item) => {
        const from = lineColToOffset(text, item.line, item.col);
        const lineEnd = text.indexOf("\n", from);
        const maxEnd = lineEnd < 0 ? text.length : lineEnd;
        const to = Math.min(maxEnd, Math.max(from + 1, from + 1));
        return {
          severity: item.severity,
          message: item.message,
          from,
          to: to > from ? to : from,
          code: item.code,
          source: "nifec",
        };
      });
      collection.set(path, markers);
    }
    if (extraWarnings.length && activePath) {
      const rel = normalizeRelative(activePath);
      let text = activeText;
      if (text === null || text === undefined) {
        try {
          text = await api.files.read(rel);
        } catch {
          text = "";
        }
      }
      const message = extraWarnings.join("\n");
      collection.set(rel, [
        {
          severity: "error",
          message,
          from: 0,
          to: Math.min(1, Math.max(1, String(text || "").length)),
          code: "nifec",
          source: "nifec",
        },
      ]);
    }
  }

  async function compileNife(api, options = {}) {
    const activePath = normalizeRelative(options.activePath);
    const compilerPath = options.compilerPath || (await resolveCompiler(api));
    const target = options.target || resolveTarget(api);
    const outputDir = options.outputDirectory || resolveOutputDir(api);
    const stem = basename(activePath).replace(/\.nife$/i, "");
    const extension = target === "windows-x64" ? ".exe" : "";
    const outputRel = `${outputDir}/${stem}${extension}`;
    const libraryDir = options.libraryDir !== undefined
      ? options.libraryDir
      : await resolveLibraryDir(api, compilerPath);
    let activeText = options.activeText;
    if (activeText === undefined) {
      try {
        activeText = api.editor.getText(activePath) ?? (await api.files.read(activePath));
      } catch {
        activeText = await api.files.read(activePath);
      }
    }
    let activeProgram = options.activeProgram;
    if (!activeProgram) activeProgram = NifeCore.parse(activeText, activePath);
    let extraSources = options.extraSources;
    if (!extraSources) {
      extraSources = await extraWorkspaceSources(api, activePath, activeProgram, options.index || null, libraryDir);
    }
    await api.files.createDirectory(outputDir);
    const args = ["--target", target, "-o", outputRel];
    if (libraryDir) args.push("--lib-dir", libraryDir);
    args.push(...extraSources, activePath);
    const command = [compilerPath, ...args];
    if (options.output && options.showCommand !== false) {
      options.output.appendLine(`> ${command.map((part) => (/\s/.test(part) ? JSON.stringify(part) : part)).join(" ")}`);
    }
    let result;
    try {
      result = await api.process.exec(compilerPath, args, {
        cwd: api.workspace,
        timeoutMs: options.timeoutMs ?? 120000,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const diagnostics = [];
      if (options.collection) {
        await updateDiagnosticsCollection(api, options.collection, diagnostics, activePath, activeText, [`Could not run nifec: ${message}`]);
      }
      if (options.output) options.output.appendLine(`Could not run nifec: ${message}`);
      return {
        ok: false,
        code: null,
        stdout: "",
        stderr: message,
        outputRel,
        outputPath: joinPath(api.workspace, outputRel),
        diagnostics,
        error: message,
        command,
        target,
      };
    }
    const stdout = result.stdout ?? "";
    const stderr = result.stderr ?? "";
    const code = result.code;
    const ok = code === 0;
    const diagnostics = parseCompilerDiagnostics(stderr, api.workspace, api.workspace);
    const unlocated = unlocatedErrors(stderr);
    if (options.output && stdout.trim()) options.output.append(stdout.trimEnd());
    if (options.output && stderr.trim()) options.output.append(stderr.trimEnd());
    if (options.collection && options.updateDiagnostics !== false) {
      await updateDiagnosticsCollection(api, options.collection, diagnostics, activePath, activeText, ok ? [] : unlocated);
    }
    return {
      ok,
      code,
      stdout,
      stderr,
      outputRel,
      outputPath: joinPath(api.workspace, outputRel),
      diagnostics,
      unlocated,
      error: ok ? null : stderr.trim() || unlocated.join("\n") || `nifec exited with status ${code}`,
      command,
      target,
      compilerPath,
      libraryDir,
      extraSources,
    };
  }

  function attachDebugSource(fn, filePath, openPath, moduleName) {
    fn.filePath = filePath;
    fn.openPath = openPath;
    fn.moduleName = moduleName || fn.namespaceName || "";
    return fn;
  }

  function parseForDebug(text, filePath, displayPathValue, openPath, moduleName) {
    const parsed = NifeCore.parse(text, filePath);
    const errors = (parsed.diagnostics || []).filter((item) => item.severity !== "warning");
    if (errors.length) {
      const first = errors[0];
      const error = new Error(
        `${displayPathValue}:${first.line}:${first.column ?? first.col}: ${first.message}`,
      );
      error.diagnostics = errors;
      error.path = openPath ?? displayPathValue;
      error.line = first.line;
      error.column = first.column ?? first.col ?? 1;
      throw error;
    }
    for (const fn of parsed.functions) attachDebugSource(fn, displayPathValue, openPath, moduleName);
    parsed.sourceText = text;
    return parsed;
  }

  async function readExternalModule(api, moduleName, libraryDirs) {
    for (const dir of libraryDirs || []) {
      const absolute = joinPath(dir, `${moduleName}.nife`);
      const text = await hostReadTextFile(api, absolute);
      if (text !== null && text !== undefined) return { text, absolute };
    }
    return null;
  }

  async function loadDebugProgram(api, options = {}) {
    if (!api.workspace) throw new Error("Open a folder before debugging Nife code.");
    const index = options.index || null;
    if (index && !index.ready) await index.refresh();
    const activePath = normalizeRelative(options.activePath);
    let activeText = options.activeText;
    if (activeText === undefined || activeText === null) {
      try {
        activeText = api.editor.getText(activePath) ?? (await api.files.read(activePath));
      } catch {
        activeText = await api.files.read(activePath);
      }
    }
    const compilerPath = options.compilerPath || (await resolveCompiler(api));
    const libraryDirs = options.libraryDirs || (await resolveLibraryDirs(api, compilerPath));
    const active = parseForDebug(activeText, activePath, activePath, activePath, "");
    const functions = [...active.functions];
    const functionsByKey = new Map();
    for (const fn of functions) {
      const key = fn.namespaceName ? `${fn.namespaceName}.${fn.name}` : fn.name;
      if (functionsByKey.has(key)) throw new Error(`Duplicate function '${key}'.`);
      functionsByKey.set(key, fn);
    }
    const main = active.functions.find((fn) => fn.name === "Main") || null;
    if (!main) {
      throw new Error(`No Main function found in ${activePath}. Debugging requires a Main entry point.`);
    }
    const provided = new Set(["std", active.namespaceName || ""]);
    const queue = active.usings.map((entry) => entry.name);
    const files = [active];
    const addParsed = (parsed, label) => {
      files.push(parsed);
      for (const fn of parsed.functions) {
        const key = fn.namespaceName ? `${fn.namespaceName}.${fn.name}` : fn.name;
        if (functionsByKey.has(key)) {
          throw new Error(`Duplicate function '${key}' while loading '${label}'.`);
        }
        functionsByKey.set(key, fn);
        functions.push(fn);
      }
      for (const entry of parsed.usings) queue.push(entry.name);
    };
    if (index && active.namespaceName) {
      for (const entry of index.getNamespaceFiles(active.namespaceName)) {
        if (entry.path === activePath) continue;
        addParsed(parseForDebug(entry.text, entry.path, entry.path, entry.path, active.namespaceName), active.namespaceName);
      }
    }
    while (queue.length) {
      const name = queue.shift();
      if (!name || provided.has(name)) continue;
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) {
        throw new Error(`Unsupported using '${name}' in debugger.`);
      }
      provided.add(name);
      const indexedEntries = index
        ? index.getNamespaceFiles(name).filter((entry) => entry.path !== activePath)
        : [];
      if (indexedEntries.length) {
        for (const entry of indexedEntries) {
          addParsed(parseForDebug(entry.text, entry.path, entry.path, entry.path, name), name);
        }
        continue;
      }
      const external = await readExternalModule(api, name, libraryDirs);
      if (!external) {
        throw new Error(
          `Library '${name}' was not found for debugging. Set libraryPath or open a workspace containing lib/${name}.nife.`,
        );
      }
      const display = `lib/${name}.nife`;
      addParsed(parseForDebug(external.text, external.absolute, display, null, name), name);
    }
    return {
      program: {
        functions,
        functionsByKey,
        files,
        main,
        activePath,
        activeNamespace: active.namespaceName || "",
        sourceText: activeText,
      },
      index,
      libraryDirs,
      compilerPath,
    };
  }

  async function ensureLibraryList(api, compilerPath) {
    try {
      const result = await api.process.exec(compilerPath, ["--list-libs"], {
        cwd: api.workspace || undefined,
        timeoutMs: 15000,
      });
      if (!result || result.code !== 0) return [];
      return String(result.stdout || "")
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean);
    } catch {
      return [];
    }
  }

  return {
    WorkspaceIndex,
    DEFAULT_OUTPUT_DIR,
    EXCLUDED_SEGMENTS,
    normalizeRelative,
    workspaceRelative,
    isExcludedPath,
    lineColToOffset,
    offsetToLineCol,
    dirname,
    basename,
    joinPath,
    slash,
    isAbsolutePath,
    hostReadTextFile,
    resolveCompiler,
    resolveTarget,
    resolveOutputDir,
    resolveLibraryDir,
    resolveLibraryDirs,
    parseCompilerDiagnostics,
    compileNife,
    extraWorkspaceSources,
    loadDebugProgram,
    readExternalModule,
    ensureLibraryList,
  };
})();
