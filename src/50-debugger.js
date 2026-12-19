const NifeDebugger = (() => {
  "use strict";

  const YIELD_EVERY = 750;
  const MAX_CONSOLE_LINES = 1000;
  const MAX_CONSOLE_CHARS = 100 * 1024;
  const STORAGE_BREAKPOINTS = "breakpoints";
  const STORAGE_WATCHES = "watches";
  const CURRENT_LINE_CLASS = "nife-debugger-current-line";

  function errorMessage(error) {
    if (error && typeof error.message === "string" && error.message) return error.message;
    return String(error == null ? "Unknown error" : error);
  }

  function normalizePath(value) {
    if (value == null) return "";
    return String(value).replace(/\\/g, "/").replace(/^\.\//, "").replace(/\/+/g, "/");
  }

  function positiveInt(value, fallback = 1) {
    const number = Number(value);
    if (!Number.isFinite(number)) return fallback;
    const integer = Math.trunc(number);
    return integer > 0 ? integer : fallback;
  }

  function functionDisplayName(fn, fallbackName, fallbackNamespace) {
    if (fn) {
      const name = fn.name || "";
      const namespaceName = fn.namespaceName || "";
      if (namespaceName && name) return `${namespaceName}.${name}`;
      if (name) return name;
    }
    if (fallbackNamespace && fallbackName) return `${fallbackNamespace}.${fallbackName}`;
    return fallbackName || "<function>";
  }

  function frameDisplayPath(frame) {
    const fn = frame && frame.fn ? frame.fn : null;
    if (fn && typeof fn.filePath === "string" && fn.filePath) return fn.filePath;
    if (frame && typeof frame.path === "string" && frame.path) return frame.path;
    return null;
  }

  function frameOpenPath(frame) {
    const fn = frame && frame.fn ? frame.fn : null;
    if (fn) {
      if (Object.prototype.hasOwnProperty.call(fn, "openPath")) {
        return fn.openPath == null ? null : String(fn.openPath);
      }
      if (typeof fn.filePath === "string" && fn.filePath) return fn.filePath;
      return null;
    }
    if (frame && typeof frame.path === "string" && frame.path) return frame.path;
    return null;
  }

  function summarizeFrame(frame, index) {
    const fn = frame && frame.fn ? frame.fn : null;
    const name = functionDisplayName(
      fn,
      frame && frame.name ? frame.name : null,
      frame && frame.namespaceName ? frame.namespaceName : null,
    );
    return {
      index,
      name,
      path: frameDisplayPath(frame),
      openPath: frameOpenPath(frame),
      line: frame && Number.isFinite(frame.line) ? frame.line : 1,
      col: frame && Number.isFinite(frame.col) ? frame.col : 1,
      depth: frame && Number.isFinite(frame.depth) ? frame.depth : 0,
    };
  }

  function formatFrame(frame, index) {
    if (!frame) return "";
    const summary = typeof frame.index === "number" && typeof frame.name === "string"
      ? frame
      : summarizeFrame(frame, Number.isFinite(index) ? index : 0);
    const location = summary.path
      ? `${summary.path}:${summary.line}:${summary.col}`
      : `${summary.line}:${summary.col}`;
    return `${summary.name} (${location})`;
  }

  function frameEventKey(frame) {
    if (!frame) return "";
    const path = frame.path == null ? "" : String(frame.path);
    return `${path}:${Number.isFinite(frame.line) ? frame.line : 0}`;
  }

  function executableLinesFrom(input) {
    if (input == null) return [];
    if (input instanceof Set) {
      return [...input].map((value) => Number(value)).filter((value) => Number.isFinite(value) && value > 0)
        .map((value) => Math.trunc(value)).sort((left, right) => left - right);
    }
    if (Array.isArray(input)) {
      return input.map((value) => Number(value)).filter((value) => Number.isFinite(value) && value > 0)
        .map((value) => Math.trunc(value)).sort((left, right) => left - right);
    }
    if (typeof input === "string") {
      try {
        return NifeCore.collectExecutableLines(NifeCore.parse(input));
      } catch {
        return [];
      }
    }
    if (typeof input === "object") {
      if (typeof input.text === "string") {
        try {
          return NifeCore.collectExecutableLines(NifeCore.parse(input.text));
        } catch {
          return [];
        }
      }
      if (typeof input.kind === "string" || Array.isArray(input.functions)) {
        try {
          return NifeCore.collectExecutableLines(input);
        } catch {
          return [];
        }
      }
    }
    return [];
  }

  function normalizeBreakpointLine(first, second) {
    let source = first;
    let target = second;

    if (typeof first === "number") {
      if (second === undefined) return positiveInt(first, 1);
      if (typeof second === "number") return positiveInt(first, 1);
      target = first;
      source = second;
    } else if (typeof first === "string" && /^\s*\d+\s*$/.test(first)) {
      if (second === undefined) return positiveInt(first, 1);
      if (typeof second === "number") return positiveInt(first, 1);
      target = first;
      source = second;
    }

    let line = positiveInt(target, 1);
    const lines = executableLinesFrom(source);
    if (!lines.length) return line;
    let previous = null;
    for (const candidate of lines) {
      if (candidate === line) return candidate;
      if (candidate < line) previous = candidate;
      else if (candidate > line) return candidate;
    }
    if (previous !== null) return previous;
    return line;
  }

  function getDecorationClass(typeId, suffix = "") {
    const safe = String(typeId == null ? "" : typeId).replace(/[^a-zA-Z0-9_-]+/g, "-");
    const base = `arc-plugin-decoration-${safe}`;
    if (!suffix) return base;
    const extra = String(suffix);
    return extra.startsWith("-") ? `${base}${extra}` : `${base}-${extra}`;
  }

  function lineStartOffset(text, line) {
    const value = typeof text === "string" ? text : String(text == null ? "" : text);
    const target = positiveInt(line, 1);
    let current = 1;
    let offset = 0;
    while (current < target) {
      const next = value.indexOf("\n", offset);
      if (next < 0) return value.length;
      offset = next + 1;
      current += 1;
    }
    return Math.min(offset, value.length);
  }

  function lineEndOffset(text, line) {
    const value = typeof text === "string" ? text : String(text == null ? "" : text);
    const start = lineStartOffset(value, line);
    if (start >= value.length) return start;
    const next = value.indexOf("\n", start);
    if (next < 0) return value.length;
    if (next === start) return Math.min(value.length, next + 1);
    if (next === start + 1 && value[start] === "\r") return Math.min(value.length, next + 1);
    return next;
  }

  function splitArgs(text, platform = "linux") {
    const source = typeof text === "string" ? text : String(text == null ? "" : text);
    const windows = String(platform || "").toLowerCase() === "windows";
    const args = [];
    let current = "";
    let quote = null;
    let hasToken = false;
    for (let index = 0; index < source.length; index += 1) {
      const char = source[index];
      const next = index + 1 < source.length ? source[index + 1] : "";
      if (quote === "'") {
        if (char === "'") quote = null;
        else current += char;
        hasToken = true;
        continue;
      }
      if (quote === '"') {
        if (char === '"') {
          quote = null;
        } else if (char === "\\" && next) {
          if (next === '"' || (!windows && (next === "\\" || next === "$" || next === "`" || next === "\n"))) {
            index += 1;
            if (next !== "\n") current += next;
          } else {
            current += "\\";
          }
        } else {
          current += char;
        }
        hasToken = true;
        continue;
      }
      if (char === '"' || char === "'") {
        quote = char;
        hasToken = true;
        continue;
      }
      if (/\s/.test(char)) {
        if (hasToken) {
          args.push(current);
          current = "";
          hasToken = false;
        }
        continue;
      }
      if (char === "\\" && next) {
        if (/\s/.test(next) || next === '"' || next === "'" || (!windows && (next === "$" || next === "`" || next === "\\"))) {
          index += 1;
          current += next;
        } else {
          current += "\\";
        }
        hasToken = true;
        continue;
      }
      current += char;
      hasToken = true;
    }
    if (hasToken) args.push(current);
    return args;
  }

  function scheduleYield() {
    if (typeof setTimeout !== "function") return Promise.resolve();
    return new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
  }

  function normalizeBreakpoints(input) {
    const map = new Map();
    if (!input) return map;
    let entries;
    if (input instanceof Map) entries = input.entries();
    else if (typeof input === "object") entries = Object.entries(input);
    else return map;
    for (const [rawPath, rawLines] of entries) {
      const path = normalizePath(rawPath);
      if (!path) continue;
      const set = new Set();
      let values = [];
      if (rawLines instanceof Set) values = [...rawLines];
      else if (Array.isArray(rawLines)) values = rawLines;
      for (const value of values) {
        const number = Number(value);
        if (Number.isFinite(number) && number > 0) set.add(Math.trunc(number));
      }
      if (set.size) map.set(path, set);
    }
    return map;
  }

  function cloneBreakpoints(map) {
    const copy = new Map();
    for (const [path, lines] of map) copy.set(path, new Set(lines));
    return copy;
  }

  // -------------------------------------------------------------------------
  // Pure debug session
  // -------------------------------------------------------------------------

  class NifeDebugSession {
    constructor(options = {}) {
      const opts = options || {};
      this.program = opts.program || { functions: [], functionsByKey: new Map(), main: null };
      this.args = Array.isArray(opts.args) ? opts.args.map((value) => String(value)) : [];
      this.breakpoints = normalizeBreakpoints(opts.breakpoints);
      this.stopOnEntry = Boolean(opts.stopOnEntry);
      this.host = opts.host || {};
      this.maxSteps = Number.isFinite(opts.maxSteps) ? opts.maxSteps : null;
      this.onOutput = typeof opts.onOutput === "function" ? opts.onOutput : null;

      this._listeners = new Set();
      this._selectedFrame = 0;
      this._rawFrames = [];
      this._status = "idle";
      this._reason = null;
      this._exitCode = null;
      this._error = null;
      this._output = "";

      this._paused = false;
      this._resumePausedHook = null;
      this._pauseRequested = false;
      this._stopRequested = false;
      this._entryPending = this.stopOnEntry;
      this._mode = "running";
      this._stepDepth = 0;
      this._stepTarget = -1;
      this._skipBreakpointKey = null;
      this._pauseKey = null;
      this._hookCount = 0;
      this._startPromise = null;

      this.interpreter = null;
      this._createInterpreter();
    }

    _createInterpreter() {
      const hooks = {
        beforeCall: (frame) => this._handleHook(frame, true),
        beforeStatement: (frame) => this._handleHook(frame, false),
      };
      const onOutput = (text, stream) => {
        const value = text == null ? "" : String(text);
        if (value) this._output += value;
        if (this.onOutput) {
          try {
            this.onOutput(value, stream || "stdout");
          } catch {
            // Output listeners must never break execution.
          }
        }
      };
      this.interpreter = new NifeRuntime.Interpreter(this.program, {
        args: this.args,
        host: this.host,
        maxSteps: this.maxSteps,
        hooks,
        onOutput,
      });
    }

    on(event, handler) {
      if (event !== "state" || typeof handler !== "function") return () => {};
      this._listeners.add(handler);
      return () => {
        this._listeners.delete(handler);
      };
    }

    _emitState() {
      const state = this.getState();
      for (const handler of [...this._listeners]) {
        try {
          handler(state);
        } catch {
          // Listener failures are isolated from session state.
        }
      }
      return state;
    }

    _syncFrames(fallbackFrame) {
      const stack = this.interpreter && Array.isArray(this.interpreter.callStack) ? this.interpreter.callStack : [];
      if (stack.length) this._rawFrames = stack.slice().reverse();
      else if (fallbackFrame) this._rawFrames = [fallbackFrame];
    }

    _hasBreakpoint(path, line) {
      if (path == null || !Number.isFinite(line)) return false;
      const set = this.breakpoints.get(normalizePath(path));
      return Boolean(set && set.has(Math.trunc(line)));
    }

    _consumeSkipKey(frame) {
      if (this._skipBreakpointKey === null) return false;
      const key = frameEventKey(frame);
      const matches = key === this._skipBreakpointKey;
      this._skipBreakpointKey = null;
      return matches;
    }

    _decidePause(frame, isCall, skipThisEvent) {
      if (this._entryPending && isCall) {
        this._entryPending = false;
        return "entry";
      }
      if (this._pauseRequested) {
        this._pauseRequested = false;
        return "pause";
      }
      if (this._mode === "stepInto") return "step";
      if (this._mode === "stepOver" && frame.depth <= this._stepDepth) return "step";
      if (this._mode === "stepOut" && frame.depth <= this._stepTarget) return "step";
      if (this._mode === "running" && !skipThisEvent && this._hasBreakpoint(frame.path, frame.line)) {
        return "breakpoint";
      }
      return null;
    }

    _waitPaused(reason, frame) {
      return new Promise((resolve, reject) => {
        this._paused = true;
        this._status = "paused";
        this._reason = reason;
        this._selectedFrame = 0;
        this._pauseKey = frameEventKey(frame);
        this._resumePausedHook = () => {
          this._resumePausedHook = null;
          this._paused = false;
          if (this._stopRequested) reject(new NifeRuntime.StopSignal());
          else resolve();
        };
        this._emitState();
      });
    }

    async _yieldAndRecheck(frame, isCall, skipThisEvent) {
      await scheduleYield();
      if (this._stopRequested) throw new NifeRuntime.StopSignal();
      const decision = this._decidePause(frame, isCall, skipThisEvent);
      if (decision) {
        await this._waitPaused(decision, frame);
        if (this._stopRequested) throw new NifeRuntime.StopSignal();
      }
    }

    _handleHook(frame, isCall) {
      if (this._stopRequested) throw new NifeRuntime.StopSignal();
      this._syncFrames(frame);
      const activeFrame = this._rawFrames[0] || frame;
      const skipThisEvent = this._consumeSkipKey(activeFrame);
      const decision = this._decidePause(activeFrame, isCall, skipThisEvent);
      if (decision) return this._waitPaused(decision, activeFrame);
      this._hookCount += 1;
      if (this._hookCount % YIELD_EVERY === 0) {
        return this._yieldAndRecheck(activeFrame, isCall, skipThisEvent);
      }
      return undefined;
    }

    _resumePaused() {
      const resolver = this._resumePausedHook;
      this._resumePausedHook = null;
      if (resolver) resolver();
    }

    _canEvaluateFrames() {
      if (this._status === "paused") return true;
      return this._status === "error" && this._rawFrames.length > 0;
    }

    getLocals(frameIndex) {
      const index = frameIndex === undefined || frameIndex === null ? this._selectedFrame : frameIndex;
      const frame = this._rawFrames[index];
      if (!frame) return [];
      try {
        return NifeRuntime.collectLocals(frame);
      } catch {
        return [];
      }
    }

    getFrames() {
      return this.getState().frames;
    }

    getState() {
      const hasStack = this._status === "paused" || this._status === "error";
      const frames = hasStack ? this._rawFrames.map((frame, index) => summarizeFrame(frame, index)) : [];
      if (this._status === "error" && this._error && frames.length) {
        if (Number.isFinite(this._error.line)) frames[0].line = this._error.line;
        if (Number.isFinite(this._error.col)) frames[0].col = this._error.col;
      }
      let selectedFrame = Number.isFinite(this._selectedFrame) ? Math.trunc(this._selectedFrame) : 0;
      if (!frames.length) selectedFrame = 0;
      else if (selectedFrame < 0) selectedFrame = 0;
      else if (selectedFrame >= frames.length) selectedFrame = frames.length - 1;
      const locals = frames.length ? this.getLocals(selectedFrame) : [];
      return {
        status: this._status,
        reason: this._reason,
        frames,
        selectedFrame,
        locals,
        exitCode: this._exitCode,
        error: this._error,
        output: this._output,
      };
    }

    start() {
      if (this._startPromise) return this._startPromise;
      this._startPromise = this._run();
      return this._startPromise;
    }

    async _run() {
      this._status = "running";
      this._reason = null;
      this._error = null;
      this._exitCode = null;
      this._rawFrames = [];
      this._selectedFrame = 0;
      this._entryPending = this.stopOnEntry;
      this._mode = "running";
      this._hookCount = 0;
      this._emitState();
      try {
        const result = await this.interpreter.run();
        const numeric = Number(result);
        const exitCode = Number.isFinite(numeric)
          ? numeric
          : Number.isFinite(this.interpreter.exitCode)
            ? this.interpreter.exitCode
            : 0;
        this._paused = false;
        this._rawFrames = [];
        this._selectedFrame = 0;
        this._status = "exited";
        this._reason = null;
        this._exitCode = exitCode;
        this._error = null;
        this._emitState();
        return this.getState();
      } catch (error) {
        if (error instanceof NifeRuntime.StopSignal || this._stopRequested) {
          this._paused = false;
          this._rawFrames = [];
          this._selectedFrame = 0;
          this._status = "stopped";
          this._reason = "stopped";
          this._exitCode = null;
          this._error = null;
          this._emitState();
          return this.getState();
        }
        let framesTopFirst = [];
        if (error && Array.isArray(error.frames) && error.frames.length) {
          framesTopFirst = error.frames.slice().reverse();
        } else if (this.interpreter && Array.isArray(this.interpreter.callStack) && this.interpreter.callStack.length) {
          framesTopFirst = this.interpreter.callStack.slice().reverse();
        } else {
          framesTopFirst = this._rawFrames.slice();
        }
        const top = framesTopFirst[0] || null;
        const path = error && error.path != null
          ? error.path
          : top
            ? (top.path != null ? top.path : frameOpenPath(top))
            : this._error && this._error.path != null
              ? this._error.path
              : null;
        const line = error && Number.isFinite(error.line) ? error.line : top && Number.isFinite(top.line) ? top.line : 1;
        const col = error && Number.isFinite(error.col) ? error.col : top && Number.isFinite(top.col) ? top.col : 1;
        this._paused = false;
        this._rawFrames = framesTopFirst;
        this._selectedFrame = 0;
        this._status = "error";
        this._reason = "exception";
        this._exitCode = error && Number.isFinite(error.exitCode) ? error.exitCode : null;
        this._error = {
          message: errorMessage(error),
          line,
          col,
          path: path == null ? null : String(path),
        };
        this._emitState();
        return this.getState();
      }
    }

    continue() {
      if (!this._paused || this._resumePausedHook === null) return this.getState();
      if (this._reason === "breakpoint" && this._pauseKey) {
        this._skipBreakpointKey = this._pauseKey;
      }
      this._mode = "running";
      this._pauseRequested = false;
      this._paused = false;
      this._status = "running";
      this._reason = null;
      this._rawFrames = [];
      this._selectedFrame = 0;
      this._emitState();
      this._resumePaused();
      return this.getState();
    }

    _resumeWithMode(mode, depth, target) {
      if (!this._paused || this._resumePausedHook === null) return this.getState();
      this._mode = mode;
      if (depth !== undefined) this._stepDepth = depth;
      if (target !== undefined) this._stepTarget = target;
      this._pauseRequested = false;
      this._paused = false;
      this._status = "running";
      this._reason = null;
      this._rawFrames = [];
      this._selectedFrame = 0;
      this._emitState();
      this._resumePaused();
      return this.getState();
    }

    stepInto() {
      if (!this._paused || this._resumePausedHook === null) return this.getState();
      return this._resumeWithMode("stepInto");
    }

    stepOver() {
      if (!this._paused || this._resumePausedHook === null) return this.getState();
      const top = this._rawFrames[0];
      const depth = top && Number.isFinite(top.depth) ? top.depth : 0;
      return this._resumeWithMode("stepOver", depth);
    }

    stepOut() {
      if (!this._paused || this._resumePausedHook === null) return this.getState();
      const top = this._rawFrames[0];
      const depth = top && Number.isFinite(top.depth) ? top.depth : 0;
      return this._resumeWithMode("stepOut", undefined, depth - 1);
    }

    pause() {
      if (this._status === "running") {
        this._pauseRequested = true;
      }
      return this.getState();
    }

    stop() {
      if (this._status === "exited" || this._status === "error" || this._status === "stopped") {
        return Promise.resolve(this.getState());
      }
      this._stopRequested = true;
      if (this._paused && this._resumePausedHook) {
        this._resumePaused();
      }
      if (!this._startPromise) {
        this._status = "stopped";
        this._reason = "stopped";
        this._rawFrames = [];
        this._selectedFrame = 0;
        this._emitState();
        return Promise.resolve(this.getState());
      }
      return this._startPromise;
    }

    async restart() {
      if (this._status === "running" || this._status === "paused") {
        await this.stop();
      }
      this._stopRequested = false;
      this._pauseRequested = false;
      this._paused = false;
      this._resumePausedHook = null;
      this._skipBreakpointKey = null;
      this._pauseKey = null;
      this._mode = "running";
      this._stepDepth = 0;
      this._stepTarget = -1;
      this._hookCount = 0;
      this._entryPending = this.stopOnEntry;
      this._status = "idle";
      this._reason = null;
      this._exitCode = null;
      this._error = null;
      this._rawFrames = [];
      this._selectedFrame = 0;
      this._output = "";
      this._startPromise = null;
      this._createInterpreter();
      return this.start();
    }

    selectFrame(index) {
      const number = Number(index);
      if (!Number.isFinite(number)) return false;
      const target = Math.trunc(number);
      if (target < 0 || target >= this._rawFrames.length) return false;
      if (!this._canEvaluateFrames()) return false;
      this._selectedFrame = target;
      this._emitState();
      return true;
    }

    async evaluate(expression, options = {}) {
      try {
        if (!this._canEvaluateFrames()) {
          return {
            ok: false,
            error: this._status === "error" ? "No stack frames available for evaluation." : "Execution is not paused.",
          };
        }
        const frameIndex = options && Number.isFinite(options.frameIndex) ? Math.trunc(options.frameIndex) : this._selectedFrame;
        const frame = this._rawFrames[frameIndex];
        if (!frame) {
          return { ok: false, error: `No frame at index ${frameIndex}.` };
        }
        if (typeof expression !== "string" || expression.trim() === "") {
          return { ok: false, error: "Expression is empty." };
        }
        let result;
        try {
          result = this.interpreter.evaluateInFrame(expression, frame, { readOnly: true });
          if (result && typeof result.then === "function") result = await result;
        } catch (error) {
          return { ok: false, error: errorMessage(error) };
        }
        if (!result || typeof result !== "object" || !("value" in result)) {
          return { ok: false, error: "Expression did not return a value." };
        }
        const type = typeof result.type === "string" && result.type ? result.type : "error";
        let text;
        try {
          text = NifeRuntime.formatValue(result);
        } catch {
          text = String(result.value);
        }
        return { ok: true, type, value: result.value, text };
      } catch (error) {
        return { ok: false, error: errorMessage(error) };
      }
    }

    setBreakpoints(input) {
      this.breakpoints = normalizeBreakpoints(input);
    }
  }

  // -------------------------------------------------------------------------
  // Arc controller and debugger panel
  // -------------------------------------------------------------------------

  function createController(api, options = {}) {
    const opts = options || {};
    const stopOnEntrySetting = opts.defaultStopOnEntry ?? opts.stopOnEntry ?? false;
    const doc = typeof document !== "undefined" ? document : null;
    const outputChannel = opts.output || null;

    function shouldStopOnEntry() {
      if (typeof stopOnEntrySetting === "function") {
        try {
          return Boolean(stopOnEntrySetting());
        } catch {
          return false;
        }
      }
      return Boolean(stopOnEntrySetting);
    }

    let disposed = false;
    let session = null;
    let sessionUnsubscribe = null;
    let lastError = null;
    let lastStateSignature = null;
    let lastActivePath = null;
    let watchGeneration = 0;
    let startGeneration = 0;
    let watchResults = new Map();
    let watches = [];
    let breakpoints = new Map();
    let stylesRemove = null;
    let breakpointType = null;
    let currentLineType = null;
    const roots = new Set();
    const editorUnsubscribers = [];
    const lastBreakpointDecorated = new Set();
    const lastCurrentLineDecorated = new Set();

    // ---- console model ----------------------------------------------------

    const consoleLines = [];
    let consoleChars = 0;
    let openOutputLineKind = null;
    let outputChannelLineOpen = false;

    function trimConsole() {
      while (consoleLines.length > MAX_CONSOLE_LINES) {
        const removed = consoleLines.shift();
        consoleChars -= removed.text.length + 1;
      }
      while (consoleChars > MAX_CONSOLE_CHARS && consoleLines.length > 1) {
        const removed = consoleLines.shift();
        consoleChars -= removed.text.length + 1;
      }
      if (consoleChars > MAX_CONSOLE_CHARS && consoleLines.length === 1) {
        const line = consoleLines[0];
        line.text = line.text.slice(line.text.length - MAX_CONSOLE_CHARS);
        consoleChars = line.text.length + 1;
      }
      if (consoleChars < 0) consoleChars = 0;
    }

    function pushConsoleLine(text, kind) {
      const value = String(text == null ? "" : text);
      if (value.length > MAX_CONSOLE_CHARS) {
        const clipped = value.slice(value.length - MAX_CONSOLE_CHARS);
        consoleLines.push({ text: clipped, kind: kind || "log" });
        consoleChars += clipped.length + 1;
      } else {
        consoleLines.push({ text: value, kind: kind || "log" });
        consoleChars += value.length + 1;
      }
      trimConsole();
    }

    function mirrorOutputLine(text) {
      if (!outputChannel || typeof outputChannel.appendLine !== "function") return;
      try {
        if (outputChannelLineOpen && typeof outputChannel.append === "function") {
          outputChannel.append("\n");
        }
        outputChannelLineOpen = false;
        outputChannel.appendLine(String(text));
      } catch {
        // Output channel failures are ignored.
      }
    }

    function mirrorOutputChunk(text) {
      if (!outputChannel || typeof outputChannel.append !== "function") return;
      const value = String(text);
      if (!value) return;
      try {
        outputChannel.append(value);
        outputChannelLineOpen = !value.endsWith("\n");
      } catch {
        // Output channel failures are ignored.
      }
    }

    function appendConsoleLine(text, kind = "log") {
      openOutputLineKind = null;
      const value = String(text == null ? "" : text);
      const parts = value.split("\n");
      for (let index = 0; index < parts.length; index += 1) {
        if (parts[index].length) pushConsoleLine(parts[index], kind);
      }
      if (value.length) mirrorOutputLine(value);
    }

    function appendConsoleOutput(chunk, stream) {
      const kind = stream === "stderr" ? "stderr" : "stdout";
      const value = chunk == null ? "" : String(chunk);
      if (!value) return;
      mirrorOutputChunk(value);
      const parts = value.split("\n");
      for (let index = 0; index < parts.length; index += 1) {
        const part = parts[index];
        if (part.length > 0) {
          const last = consoleLines[consoleLines.length - 1];
          if (index === 0 && openOutputLineKind === kind && last && last.kind === kind) {
            last.text += part;
            consoleChars += part.length;
            trimConsole();
          } else {
            pushConsoleLine(part, kind);
          }
          openOutputLineKind = kind;
        } else if (index < parts.length - 1) {
          pushConsoleLine("", kind);
          openOutputLineKind = null;
        }
        if (index < parts.length - 1) openOutputLineKind = null;
      }
    }

    function consoleText() {
      return consoleLines.map((line) => line.text).join("\n");
    }

    // ---- storage ----------------------------------------------------------

    function storageGet(key, fallback) {
      try {
        const workspaceStorage = api && api.storage && api.storage.workspace;
        if (workspaceStorage && typeof workspaceStorage.get === "function") {
          const value = workspaceStorage.get(key, fallback);
          return value === undefined ? fallback : value;
        }
      } catch {
        // Ignore storage read failures.
      }
      return fallback;
    }

    function storageSet(key, value) {
      try {
        const workspaceStorage = api && api.storage && api.storage.workspace;
        if (workspaceStorage && typeof workspaceStorage.set === "function") {
          workspaceStorage.set(key, value);
        }
      } catch {
        // Ignore storage write failures.
      }
    }

    function serializeBreakpoints() {
      const result = {};
      const paths = [...breakpoints.keys()].sort((left, right) => left.localeCompare(right));
      for (const path of paths) {
        const lines = [...(breakpoints.get(path) || new Set())].filter((line) => Number.isFinite(line) && line > 0)
          .map((line) => Math.trunc(line)).sort((left, right) => left - right);
        if (lines.length) result[path] = lines;
      }
      return result;
    }

    function saveBreakpoints() {
      storageSet(STORAGE_BREAKPOINTS, serializeBreakpoints());
    }

    function loadBreakpoints() {
      breakpoints = new Map();
      const stored = storageGet(STORAGE_BREAKPOINTS, {});
      if (!stored || typeof stored !== "object" || Array.isArray(stored)) return;
      for (const [rawPath, rawLines] of Object.entries(stored)) {
        const path = normalizePath(rawPath);
        if (!path || !Array.isArray(rawLines)) continue;
        const set = new Set();
        for (const value of rawLines) {
          const line = Number(value);
          if (Number.isFinite(line) && line > 0) set.add(Math.trunc(line));
        }
        if (set.size) breakpoints.set(path, set);
      }
    }

    function saveWatches() {
      storageSet(STORAGE_WATCHES, watches.slice());
    }

    function loadWatches() {
      const stored = storageGet(STORAGE_WATCHES, []);
      if (!Array.isArray(stored)) {
        watches = [];
        return;
      }
      const seen = new Set();
      watches = [];
      for (const value of stored) {
        if (typeof value !== "string") continue;
        const expression = value.trim();
        if (!expression || seen.has(expression)) continue;
        seen.add(expression);
        watches.push(expression);
      }
    }

    // ---- decorations ------------------------------------------------------

    if (api && api.editor && typeof api.editor.registerDecorationType === "function") {
      try {
        breakpointType = api.editor.registerDecorationType({ gutter: true });
      } catch {
        breakpointType = null;
      }
      try {
        currentLineType = api.editor.registerDecorationType({ className: CURRENT_LINE_CLASS });
      } catch {
        currentLineType = null;
      }
    }

    const breakpointGutterClass = breakpointType
      ? `${getDecorationClass(breakpointType)}-gutter`
      : "";
    const currentLineComputedClass = currentLineType ? getDecorationClass(currentLineType) : "";

    function safeSetDecorations(type, ranges, path) {
      if (!type || !path) return;
      if (disposed && Array.isArray(ranges) && ranges.length > 0) return;
      if (!api || !api.editor || typeof api.editor.setDecorations !== "function") return;
      try {
        api.editor.setDecorations(type, ranges, path);
      } catch {
        // Decorations only apply to open documents; closed or missing docs are ignored.
      }
    }

    function readOpenText(path) {
      if (!path || !api || !api.editor) return null;
      try {
        if (typeof api.editor.getText === "function") {
          const text = api.editor.getText(path);
          if (typeof text === "string") return text;
        }
      } catch {
        // Fall through to the active snapshot.
      }
      try {
        if (typeof api.editor.getActive === "function") {
          const active = api.editor.getActive();
          if (active && normalizePath(active.path) === normalizePath(path) && typeof active.text === "string") {
            return active.text;
          }
        }
      } catch {
        // Ignore.
      }
      return null;
    }

    function rangesForLines(text, lines) {
      const ranges = [];
      for (const line of lines) {
        const from = lineStartOffset(text, line);
        const to = lineEndOffset(text, line);
        if (to > from) ranges.push({ from, to });
      }
      return ranges;
    }

    function clearDecorationSets() {
      for (const path of lastBreakpointDecorated) safeSetDecorations(breakpointType, [], path);
      for (const path of lastCurrentLineDecorated) safeSetDecorations(currentLineType, [], path);
      lastBreakpointDecorated.clear();
      lastCurrentLineDecorated.clear();
    }

    function refreshDecorations() {
      if (disposed) return;
      // Breakpoints
      const nextBreakpointPaths = new Set();
      if (breakpointType) {
        for (const [path, lines] of breakpoints) {
          if (!lines || !lines.size) continue;
          const text = readOpenText(path);
          if (text === null) continue;
          const ranges = rangesForLines(text, [...lines].sort((left, right) => left - right));
          safeSetDecorations(breakpointType, ranges, path);
          nextBreakpointPaths.add(path);
        }
        for (const oldPath of [...lastBreakpointDecorated]) {
          if (!nextBreakpointPaths.has(oldPath)) safeSetDecorations(breakpointType, [], oldPath);
        }
      }
      lastBreakpointDecorated.clear();
      for (const path of nextBreakpointPaths) lastBreakpointDecorated.add(path);

      // Current line
      const nextCurrentPaths = new Set();
      if (currentLineType) {
        const state = controller.getState();
        let frame = null;
        if (state && (state.status === "paused" || (state.status === "error" && state.frames.length))) {
          frame = state.frames[state.selectedFrame] || state.frames[0] || null;
        }
        if (frame && frame.openPath) {
          const path = normalizePath(frame.openPath);
          const text = readOpenText(path);
          if (text !== null) {
            const ranges = rangesForLines(text, [frame.line]);
            safeSetDecorations(currentLineType, ranges, path);
            nextCurrentPaths.add(path);
          }
        }
        for (const oldPath of [...lastCurrentLineDecorated]) {
          if (!nextCurrentPaths.has(oldPath)) safeSetDecorations(currentLineType, [], oldPath);
        }
      }
      lastCurrentLineDecorated.clear();
      for (const path of nextCurrentPaths) lastCurrentLineDecorated.add(path);
    }

    // ---- session breakpoints ---------------------------------------------

    function syncSessionBreakpoints() {
      if (!session) return;
      try {
        if (typeof session.setBreakpoints === "function") session.setBreakpoints(cloneBreakpoints(breakpoints));
      } catch {
        // Ignore.
      }
    }

    function getBreakpoints() {
      return cloneBreakpoints(breakpoints);
    }

    function setBreakpoint(path, line, enabled = true) {
      const normalized = normalizePath(path);
      const number = Number(line);
      if (!normalized || !Number.isFinite(number) || number <= 0) return false;
      const targetLine = Math.trunc(number);
      if (enabled) {
        if (!breakpoints.has(normalized)) breakpoints.set(normalized, new Set());
        breakpoints.get(normalized).add(targetLine);
      } else {
        const set = breakpoints.get(normalized);
        if (set) {
          set.delete(targetLine);
          if (!set.size) breakpoints.delete(normalized);
        }
      }
      saveBreakpoints();
      syncSessionBreakpoints();
      refreshDecorations();
      renderRoots();
      return true;
    }

    function removeBreakpoint(path, line) {
      const normalized = normalizePath(path);
      const number = Number(line);
      if (!normalized || !Number.isFinite(number)) return false;
      const set = breakpoints.get(normalized);
      if (!set) return false;
      const removed = set.delete(Math.trunc(number));
      if (!set.size) breakpoints.delete(normalized);
      if (removed) {
        saveBreakpoints();
        syncSessionBreakpoints();
        refreshDecorations();
        renderRoots();
      }
      return removed;
    }

    function toggleBreakpoint(pathArg, lineArg) {
      let context = null;
      try {
        if (api && api.editor && typeof api.editor.getContext === "function") context = api.editor.getContext();
      } catch {
        context = null;
      }
      if (!context) {
        try {
          if (api && api.editor && typeof api.editor.getLastActive === "function") context = api.editor.getLastActive();
        } catch {
          context = null;
        }
      }
      let path = pathArg;
      if (!path) path = context && context.path ? context.path : null;
      path = normalizePath(path);
      if (!path || !/\.nife$/i.test(path)) return null;

      let line = lineArg;
      if (!Number.isFinite(Number(line))) {
        if (context && normalizePath(context.path) === path && context.cursor && Number.isFinite(context.cursor.line)) {
          line = context.cursor.line;
        } else {
          try {
            if (api && api.editor && typeof api.editor.getCursor === "function") {
              const cursor = api.editor.getCursor(path);
              if (cursor && Number.isFinite(cursor.line)) line = cursor.line;
            }
          } catch {
            // Ignore.
          }
        }
      }
      if (!Number.isFinite(Number(line))) return null;
      let targetLine = positiveInt(line, 1);

      let text = null;
      try {
        if (api && api.editor && typeof api.editor.getText === "function") {
          const value = api.editor.getText(path);
          if (typeof value === "string") text = value;
        }
      } catch {
        text = null;
      }
      if (text === null) {
        try {
          if (api && api.editor && typeof api.editor.getActive === "function") {
            const active = api.editor.getActive();
            if (active && normalizePath(active.path) === path && typeof active.text === "string") text = active.text;
          }
        } catch {
          text = null;
        }
      }
      if (text !== null) {
        try {
          const parsed = NifeCore.parse(text, path);
          const executable = NifeCore.collectExecutableLines(parsed);
          targetLine = normalizeBreakpointLine(executable, targetLine);
        } catch {
          // Keep raw line when parsing fails.
        }
      }

      const existing = breakpoints.get(path);
      const has = Boolean(existing && existing.has(targetLine));
      if (has) {
        existing.delete(targetLine);
        if (!existing.size) breakpoints.delete(path);
      } else {
        if (!breakpoints.has(path)) breakpoints.set(path, new Set());
        breakpoints.get(path).add(targetLine);
      }
      saveBreakpoints();
      syncSessionBreakpoints();
      refreshDecorations();
      renderRoots();
      return { path, line: targetLine, enabled: !has };
    }

    // ---- panel rendering --------------------------------------------------

    function makeEl(documentRef, tag, className, text) {
      const element = documentRef.createElement(tag);
      if (className) element.className = className;
      if (text !== undefined && text !== null) element.textContent = String(text);
      return element;
    }

    function setAttr(element, name, value) {
      if (element && typeof element.setAttribute === "function") element.setAttribute(name, String(value));
    }

    function addListener(element, type, handler) {
      if (element && typeof element.addEventListener === "function") element.addEventListener(type, handler);
    }

    function appendAll(parent, children) {
      for (const child of children) {
        if (child) parent.appendChild(child);
      }
    }

    function replaceChildrenOf(parent, children) {
      if (typeof parent.replaceChildren === "function") {
        parent.replaceChildren(...children);
        return;
      }
      while (parent.firstChild) parent.removeChild(parent.firstChild);
      for (const child of children) parent.appendChild(child);
    }

    function invokeQuietly(fn) {
      try {
        const result = fn();
        if (result && typeof result.catch === "function") result.catch(() => {});
      } catch {
        // UI actions should never throw out of event handlers.
      }
    }

    function describeStatus(state) {
      if (!state) return "Idle";
      if (state.status === "idle") return "Idle";
      if (state.status === "running") return "Running";
      if (state.status === "stopped") return "Stopped";
      if (state.status === "exited") return `Exited with code ${state.exitCode == null ? 0 : state.exitCode}`;
      if (state.status === "error") {
        const error = state.error || { message: "Error" };
        const location = error.path || error.line
          ? ` (${error.path ? `${error.path}:` : ""}${error.line || 1}:${error.col || 1})`
          : "";
        return `Error: ${error.message}${location}`;
      }
      if (state.status === "paused") return state.reason && state.reason !== "pause" ? `Paused (${state.reason})` : "Paused";
      return state.status;
    }

    function statusClass(state) {
      if (!state) return "nife-debugger-status";
      return `nife-debugger-status nife-debugger-status--${state.status}`;
    }

    function sessionStateSignature(state) {
      if (!state) return "";
      const frame = state.frames && state.frames.length ? state.frames[0] : null;
      const location = frame ? `${frame.path || ""}:${frame.line}:${frame.col}` : "";
      const error = state.error ? `${state.error.message}|${state.error.path || ""}:${state.error.line}:${state.error.col}` : "";
      return `${state.status}|${state.reason || ""}|${location}|${error}`;
    }

    function stateTransitionLine(state) {
      if (!state) return "";
      if (state.status === "running") return "Running";
      if (state.status === "stopped") return "Execution stopped";
      if (state.status === "exited") return `Program exited with code ${state.exitCode == null ? 0 : state.exitCode}`;
      if (state.status === "paused") {
        const frame = state.frames[0];
        const location = frame ? ` at ${frame.path || frame.openPath || "<unknown>"}:${frame.line}:${frame.col}` : "";
        return `Paused (${state.reason || "paused"})${location}`;
      }
      if (state.status === "error") {
        const error = state.error || { message: "Error" };
        const location = error.path || error.line
          ? ` (${error.path ? `${error.path}:` : ""}${error.line || 1}:${error.col || 1})`
          : "";
        return `Error: ${error.message}${location}`;
      }
      return "";
    }

    function renderSource(documentRef, state, body) {
      const frame = state.frames[state.selectedFrame];
      if (!frame) {
        const guidance = state.status === "running" ? "Pause to inspect the current line and variables."
          : state.status === "error" ? "Check the console for details, then press F5 to try again."
          : "Open a .nife file and press F5 to run. Use F11 to pause at entry.";
        body.appendChild(makeEl(documentRef, "div", "nife-debugger-placeholder", guidance));
        return;
      }
      const program = session.program;
      const fn = program.functionsByKey?.get(frame.name) || null;
      const file = fn && program.files?.find((item) => Array.isArray(item.functions) && item.functions.includes(fn));
      const activePath = program.activePath || lastActivePath;
      const matchesActive = Boolean(fn && frame.openPath && activePath
        && normalizePath(frame.openPath) === normalizePath(activePath)
        && normalizePath(frame.path || frame.openPath) === normalizePath(activePath));
      const text = file && fn.filePath === frame.path && fn.openPath === frame.openPath && typeof file.sourceText === "string"
        ? file.sourceText
        : matchesActive && typeof program.sourceText === "string" ? program.sourceText : null;
      const lines = typeof text === "string" ? text.split(/\r?\n/) : [];
      if (lines[frame.line - 1] === undefined) {
        body.appendChild(makeEl(documentRef, "div", "nife-debugger-placeholder", "No source snapshot for this frame."));
        return;
      }
      const start = Math.max(1, Math.min(frame.line - 3, lines.length - 6));
      for (let line = start; line <= Math.min(lines.length, start + 6); line++) {
        const row = makeEl(documentRef, "div", "nife-debugger-source-line");
        if (line === frame.line) setAttr(row, "aria-current", "location");
        appendAll(row, [
          makeEl(documentRef, "span", "nife-debugger-line-number", line),
          makeEl(documentRef, "span", null, lines[line - 1]),
        ]);
        body.appendChild(row);
      }
    }

    function renderCallStack(documentRef, state, body) {
      if (!state || !state.frames.length) {
        body.appendChild(makeEl(documentRef, "div", "nife-debugger-placeholder", "Pause to see the sequence of calls."));
        return;
      }
      for (const frame of state.frames) {
        const row = makeEl(documentRef, "button", "nife-debugger-row");
        row.type = "button";
        if (frame.index === state.selectedFrame) row.className += " nife-debugger-row--selected";
        setAttr(row, "aria-pressed", frame.index === state.selectedFrame);
        setAttr(row, "data-role", "frame");
        const name = makeEl(documentRef, "span", "nife-debugger-frame-name", frame.name);
        const location = makeEl(
          documentRef,
          "span",
          "nife-debugger-frame-location",
          `${frame.path || frame.openPath || "<external>"}:${frame.line}:${frame.col}`,
        );
        appendAll(row, [name, location]);
        addListener(row, "click", () => {
          invokeQuietly(() => controller.selectFrame(frame.index));
          if (frame.openPath) {
            invokeQuietly(() => {
              if (api && api.editor && typeof api.editor.openAt === "function") {
                return api.editor.openAt(frame.openPath, frame.line, frame.col);
              }
              return undefined;
            });
          }
        });
        body.appendChild(row);
      }
    }

    function renderLocals(documentRef, state, body) {
      if (!state || !state.frames.length) {
        body.appendChild(makeEl(documentRef, "div", "nife-debugger-placeholder", "Local variables appear when execution pauses."));
        return;
      }
      if (!state.locals.length) {
        body.appendChild(makeEl(documentRef, "div", "nife-debugger-placeholder", "No locals in this frame."));
        return;
      }
      const table = makeEl(documentRef, "table", "nife-debugger-locals");
      const head = makeEl(documentRef, "thead");
      const headRow = makeEl(documentRef, "tr");
      appendAll(headRow, [
        makeEl(documentRef, "th", null, "Name"),
        makeEl(documentRef, "th", null, "Value"),
        makeEl(documentRef, "th", null, "Type"),
      ]);
      head.appendChild(headRow);
      const tbody = makeEl(documentRef, "tbody");
      for (const local of state.locals) {
        const row = makeEl(documentRef, "tr");
        let formatted;
        try {
          formatted = NifeRuntime.formatValue({ type: local.type, value: local.value });
        } catch {
          formatted = String(local.value);
        }
        appendAll(row, [
          makeEl(documentRef, "td", "nife-debugger-local-name", local.name),
          makeEl(documentRef, "td", "nife-debugger-local-value", formatted),
          makeEl(documentRef, "td", "nife-debugger-local-type", local.type),
        ]);
        tbody.appendChild(row);
      }
      appendAll(table, [head, tbody]);
      body.appendChild(table);
    }

    function addWatch(expression) {
      const value = String(expression == null ? "" : expression).trim();
      if (!value) return false;
      if (!watches.includes(value)) watches.push(value);
      saveWatches();
      renderRoots();
      evaluateWatches();
      return true;
    }

    function removeWatch(expression) {
      const index = watches.indexOf(expression);
      if (index < 0) return false;
      watches.splice(index, 1);
      watchResults.delete(expression);
      saveWatches();
      renderRoots();
      evaluateWatches();
      return true;
    }

    function renderWatches(documentRef, state, body, entry) {
      const form = makeEl(documentRef, "form", "nife-debugger-form");
      const input = makeEl(documentRef, "input", "nife-debugger-input");
      input.type = "text";
      input.value = entry.inputs.watch;
      input.placeholder = "Add watch expression";
      setAttr(input, "data-role", "watch-input");
      setAttr(input, "aria-label", "Watch expression");
      addListener(input, "input", () => {
        entry.inputs.watch = input.value;
      });
      const addButton = makeEl(documentRef, "button", "nife-debugger-button", "Add");
      setAttr(addButton, "data-role", "add-watch");
      addButton.type = "submit";
      appendAll(form, [input, addButton]);
      addListener(form, "submit", (event) => {
        if (event && typeof event.preventDefault === "function") event.preventDefault();
        const value = input.value.trim();
        entry.inputs.watch = "";
        addWatch(value);
      });
      body.appendChild(form);

      if (!watches.length) {
        body.appendChild(makeEl(documentRef, "div", "nife-debugger-placeholder", "Track an expression each time execution pauses."));
        return;
      }
      const paused = state && (state.status === "paused" || (state.status === "error" && state.frames.length));
      for (const expression of watches) {
        const row = makeEl(documentRef, "div", "nife-debugger-watch-row");
        setAttr(row, "data-watch", expression);
        const name = makeEl(documentRef, "span", "nife-debugger-watch-expression", expression);
        const result = watchResults.get(expression);
        let text;
        let resultClass = "nife-debugger-watch-value";
        if (!paused) {
          text = "Not paused";
          resultClass += " nife-debugger-placeholder-inline";
        } else if (!result) {
          text = "…";
        } else if (result.ok) {
          text = result.text;
        } else {
          text = result.error;
          resultClass += " nife-debugger-error";
        }
        const value = makeEl(documentRef, "span", resultClass, text);
        const remove = makeEl(documentRef, "button", "nife-debugger-icon-button", "×");
        remove.type = "button";
        remove.title = "Remove watch";
        setAttr(remove, "aria-label", `Remove watch ${expression}`);
        setAttr(remove, "data-role", "remove-watch");
        addListener(remove, "click", () => {
          removeWatch(expression);
        });
        appendAll(row, [name, value, remove]);
        body.appendChild(row);
      }
    }

    function renderBreakpoints(documentRef, body) {
      if (!breakpoints.size) {
        body.appendChild(makeEl(documentRef, "div", "nife-debugger-placeholder", "Press F9 on a line in the editor to set a breakpoint."));
        return;
      }
      const paths = [...breakpoints.keys()].sort((left, right) => left.localeCompare(right));
      for (const path of paths) {
        const lines = [...(breakpoints.get(path) || new Set())].sort((left, right) => left - right);
        for (const line of lines) {
          const row = makeEl(documentRef, "div", "nife-debugger-breakpoint-row");
          setAttr(row, "data-path", path);
          setAttr(row, "data-line", line);
          const checkbox = makeEl(documentRef, "input", "nife-debugger-checkbox");
          checkbox.type = "checkbox";
          checkbox.checked = true;
          setAttr(checkbox, "data-role", "breakpoint");
          setAttr(checkbox, "aria-label", `Breakpoint ${path}:${line}`);
          addListener(checkbox, "change", () => {
            setBreakpoint(path, line, Boolean(checkbox.checked));
          });
          const open = makeEl(documentRef, "button", "nife-debugger-breakpoint-open");
          open.type = "button";
          setAttr(open, "data-role", "open-breakpoint");
          open.textContent = `${path}:${line}`;
          open.title = `${path}:${line}`;
          addListener(open, "click", () => {
            invokeQuietly(() => {
              if (api && api.editor && typeof api.editor.openAt === "function") {
                return api.editor.openAt(path, line, 1);
              }
              return undefined;
            });
          });
          const remove = makeEl(documentRef, "button", "nife-debugger-icon-button", "×");
          remove.type = "button";
          remove.title = "Remove breakpoint";
          setAttr(remove, "aria-label", `Remove breakpoint ${path}:${line}`);
          setAttr(remove, "data-role", "remove-breakpoint");
          addListener(remove, "click", () => {
            removeBreakpoint(path, line);
          });
          appendAll(row, [checkbox, open, remove]);
          body.appendChild(row);
        }
      }
    }

    function renderConsole(documentRef, body, entry) {
      const pre = makeEl(documentRef, "pre", "nife-debugger-console-output", consoleText());
      setAttr(pre, "data-role", "console-output");
      body.appendChild(pre);
      const form = makeEl(documentRef, "form", "nife-debugger-form");
      const input = makeEl(documentRef, "input", "nife-debugger-input");
      input.type = "text";
      input.value = entry.inputs.console;
      input.placeholder = "Evaluate expression (read-only)";
      setAttr(input, "data-role", "console-input");
      setAttr(input, "aria-label", "Debug console expression");
      addListener(input, "input", () => {
        entry.inputs.console = input.value;
      });
      const button = makeEl(documentRef, "button", "nife-debugger-button", "Evaluate");
      setAttr(button, "data-role", "evaluate");
      button.type = "submit";
      appendAll(form, [input, button]);
      addListener(form, "submit", (event) => {
        if (event && typeof event.preventDefault === "function") event.preventDefault();
        const expression = input.value.trim();
        if (!expression) return;
        entry.inputs.console = "";
        input.value = "";
        appendConsoleLine(`> ${expression}`, "input");
        syncConsoleRoots();
        invokeQuietly(async () => {
          let result;
          try {
            result = await controller.evaluate(expression);
          } catch (error) {
            result = { ok: false, error: errorMessage(error) };
          }
          if (disposed) return;
          if (result && result.ok) appendConsoleLine(result.text, "eval");
          else appendConsoleLine(result && result.error ? result.error : "Evaluation failed.", "error");
          syncConsoleRoots();
        });
      });
      body.appendChild(form);
    }

    function renderSection(documentRef, title, modifier) {
      const section = makeEl(documentRef, "section", `nife-debugger-section${modifier ? ` ${modifier}` : ""}`);
      const header = makeEl(documentRef, "h3", "nife-debugger-section-title", title);
      const body = makeEl(documentRef, "div", "nife-debugger-section-body");
      setAttr(body, "data-scroll-key", modifier ? modifier.slice(modifier.lastIndexOf("--") + 2) : title.toLowerCase());
      appendAll(section, [header, body]);
      return { section, body };
    }

    function collectScrollPositions(root) {
      const positions = new Map();
      const visit = (node) => {
        if (!node) return;
        const key = typeof node.getAttribute === "function" ? node.getAttribute("data-scroll-key") : null;
        if (key) positions.set(key, { top: node.scrollTop || 0, left: node.scrollLeft || 0 });
        for (const child of node.children || []) visit(child);
      };
      visit(root);
      return positions;
    }

    function restoreScrollPositions(root, positions) {
      if (!positions || !positions.size) return;
      const visit = (node) => {
        if (!node) return;
        const key = typeof node.getAttribute === "function" ? node.getAttribute("data-scroll-key") : null;
        const position = key ? positions.get(key) : null;
        if (position) {
          node.scrollTop = position.top;
          node.scrollLeft = position.left;
        }
        for (const child of node.children || []) visit(child);
      };
      visit(root);
    }

    function actionIcon(documentRef, path) {
      const ns = "http://www.w3.org/2000/svg";
      const svg = documentRef.createElementNS(ns, "svg");
      setAttr(svg, "viewBox", "0 0 24 24");
      setAttr(svg, "aria-hidden", true);
      const shape = documentRef.createElementNS(ns, "path");
      setAttr(shape, "d", path);
      svg.appendChild(shape);
      return svg;
    }

    function renderRoot(entry) {
      if (disposed) return;
      const documentRef = entry.document;
      const state = controller.getState();
      const active = documentRef.activeElement;
      const inside = Boolean(active && typeof entry.root.contains === "function" && entry.root.contains(active));
      const focusRole = inside && active.getAttribute("data-role");
      const selector = focusRole && `[data-role="${focusRole}"]`;
      const focusIndex = selector && typeof entry.root.querySelectorAll === "function"
        ? [...entry.root.querySelectorAll(selector)].indexOf(active)
        : -1;

      const root = makeEl(documentRef, "div", "nife-debugger");
      setAttr(root, "data-role", "nife-debugger-root");

      const toolbar = makeEl(documentRef, "div", "nife-debugger-toolbar");
      const status = state ? state.status : "idle";
      const paused = status === "paused";
      const running = status === "running";
      const groups = [
        [
          { action: paused || running ? "continue" : "start", label: paused || running ? "Continue" : "Start Debugging",
            disabled: running, run: () => controller.start(), primary: true, key: "F5", icon: "M6 4l13 8-13 8Z" },
          { action: "pause", label: "Pause", disabled: !running, run: () => controller.pause(), icon: "M8 5v14M16 5v14" },
        ],
        [
          { action: "step-over", label: "Step Over", disabled: !paused, run: () => controller.stepOver(), key: "F10", icon: "M3 12a9 9 0 0 1 17-3l1 3m0-6v6h-6M10 18a2 2 0 1 0 4 0a2 2 0 1 0-4 0" },
          { action: "step-into", label: "Step Into", disabled: running, run: () => controller.stepInto(), key: "F11", icon: "M12 3v10m-5-5 5 5 5-5M10 19a2 2 0 1 0 4 0a2 2 0 1 0-4 0" },
          { action: "step-out", label: "Step Out", disabled: !paused, run: () => controller.stepOut(), key: "Shift+F11", icon: "M12 13V3M7 8l5-5 5 5M10 19a2 2 0 1 0 4 0a2 2 0 1 0-4 0" },
        ],
        [
          { action: "restart", label: "Restart", disabled: false, run: () => controller.restart(), key: "Ctrl+Shift+F5", icon: "M3 4v6h6M3 10a9 9 0 1 1 1 7" },
          { action: "stop", label: "Stop", disabled: !(paused || running), run: () => controller.stop(), key: "Shift+F5", icon: "M5 5h14v14H5Z" },
        ],
      ];
      for (const actions of groups) {
        const group = makeEl(documentRef, "div", "nife-debugger-group");
        for (const action of actions) {
          const button = makeEl(documentRef, "button", `nife-debugger-button${action.primary ? " nife-debugger-button--primary" : ""}`);
          button.type = "button";
          button.disabled = action.disabled;
          button.title = action.key ? `${action.label} (${action.key})` : action.label;
          if (action.key) setAttr(button, "data-key", action.key);
          setAttr(button, "data-action", action.action);
          setAttr(button, "data-role", action.primary ? "primary" : action.action);
          appendAll(button, [actionIcon(documentRef, action.icon), makeEl(documentRef, "span", null, action.label)]);
          addListener(button, "click", () => invokeQuietly(action.run));
          group.appendChild(button);
        }
        toolbar.appendChild(group);
      }
      const statusEl = makeEl(documentRef, "div", statusClass(state), describeStatus(state));
      setAttr(statusEl, "data-role", "status");
      setAttr(statusEl, "role", "status");
      const summary = makeEl(documentRef, "div", "nife-debugger-summary");
      summary.appendChild(statusEl);
      const frame = state.frames[state.selectedFrame];
      if (frame) {
        const locationText = formatFrame(frame);
        const location = makeEl(documentRef, "span", "nife-debugger-location", locationText);
        location.title = locationText;
        summary.appendChild(location);
      }
      appendAll(root, [toolbar, summary]);

      const sections = makeEl(documentRef, "div", "nife-debugger-sections");
      setAttr(sections, "data-scroll-key", "sections");
      const source = renderSection(documentRef, "Source", "nife-debugger-section--source");
      renderSource(documentRef, state, source.body);
      const callStack = renderSection(documentRef, "Call Stack", "nife-debugger-section--stack");
      renderCallStack(documentRef, state, callStack.body);
      const locals = renderSection(documentRef, "Locals", "nife-debugger-section--locals");
      renderLocals(documentRef, state, locals.body);
      const watch = renderSection(documentRef, "Watch", "nife-debugger-section--watch");
      renderWatches(documentRef, state, watch.body, entry);
      const breakpointSection = renderSection(documentRef, "Breakpoints", "nife-debugger-section--breakpoints");
      renderBreakpoints(documentRef, breakpointSection.body);
      const consoleSection = renderSection(documentRef, "Console", "nife-debugger-section--console");
      renderConsole(documentRef, consoleSection.body, entry);
      appendAll(sections, [
        source.section,
        callStack.section,
        locals.section,
        watch.section,
        breakpointSection.section,
        consoleSection.section,
      ]);
      root.appendChild(sections);

      const scrollPositions = collectScrollPositions(entry.currentRoot);
      replaceChildrenOf(entry.root, [root]);
      entry.currentRoot = root;
      restoreScrollPositions(root, scrollPositions);
      const output = consoleSection.body.firstChild;
      if (output) output.scrollTop = output.scrollHeight;
      if (focusIndex >= 0 && typeof root.querySelectorAll === "function") {
        const matches = root.querySelectorAll(selector);
        const next = matches[Math.min(focusIndex, matches.length - 1)];
        next?.focus({ preventScroll: true });
        if (next && active.selectionStart != null) {
          next.setSelectionRange(active.selectionStart, active.selectionEnd, active.selectionDirection);
        }
      }
    }

    function renderRoots() {
      if (disposed) return;
      for (const entry of roots) renderRoot(entry);
    }

    function syncConsoleRoots() {
      if (disposed) return;
      const text = consoleText();
      for (const entry of roots) {
        const root = entry.currentRoot;
        const pre = root && typeof root.querySelector === "function"
          ? root.querySelector('[data-role="console-output"]')
          : null;
        if (!pre) {
          renderRoot(entry);
          continue;
        }
        pre.textContent = text;
        try {
          pre.scrollTop = typeof pre.scrollHeight === "number" ? pre.scrollHeight : 0;
        } catch {
          // Scrolling is best-effort.
        }
      }
    }

    async function evaluateWatches() {
      const generation = ++watchGeneration;
      const activeSession = session;
      if (!activeSession) {
        watchResults = new Map();
        renderRoots();
        return;
      }
      const state = activeSession.getState();
      const canEvaluate = state.status === "paused" || (state.status === "error" && state.frames.length > 0);
      if (!canEvaluate) {
        watchResults = new Map();
        renderRoots();
        return;
      }
      const results = new Map();
      for (const expression of watches) {
        let result;
        try {
          result = await activeSession.evaluate(expression);
        } catch (error) {
          result = { ok: false, error: errorMessage(error) };
        }
        if (generation !== watchGeneration || activeSession !== session || disposed) return;
        results.set(expression, result);
      }
      if (generation !== watchGeneration || activeSession !== session || disposed) return;
      watchResults = results;
      renderRoots();
    }

    function handleSessionState(activeSession, state) {
      if (disposed || activeSession !== session) return;
      const signature = sessionStateSignature(state);
      if (signature !== lastStateSignature) {
        lastStateSignature = signature;
        const line = stateTransitionLine(state);
        if (line) {
          const kind = state.status === "error" ? "error" : state.status === "exited" ? "success" : state.status === "paused" ? "paused" : "log";
          appendConsoleLine(line, kind);
        }
      }
      renderRoots();
      refreshDecorations();
      evaluateWatches();
    }

    function detachSession(activeSession) {
      if (sessionUnsubscribe) {
        try {
          sessionUnsubscribe();
        } catch {
          // Ignore.
        }
        sessionUnsubscribe = null;
      }
      if (activeSession) {
        try {
          if (typeof activeSession.setBreakpoints === "function") activeSession.setBreakpoints(cloneBreakpoints(breakpoints));
        } catch {
          // Ignore.
        }
      }
    }

    function makeHost() {
      return {
        readFile: async (relativePath) => {
          try {
            if (api && api.files && typeof api.files.readBytes === "function") {
              const bytes = await api.files.readBytes(relativePath);
              return bytes == null ? null : bytes;
            }
          } catch {
            return null;
          }
          return null;
        },
        writeFile: async (relativePath, bytes) => {
          try {
            if (api && api.files && typeof api.files.writeBytes === "function") {
              await api.files.writeBytes(relativePath, bytes);
              return true;
            }
          } catch {
            return false;
          }
          return false;
        },
      };
    }

    function openPanel() {
      try {
        if (api && api.app && typeof api.app.openPanel === "function") {
          api.app.openPanel("debugger");
        }
      } catch {
        // Ignore.
      }
    }

    function notify(message) {
      try {
        if (api && api.ui && typeof api.ui.notify === "function") api.ui.notify(message);
      } catch {
        // Ignore notification failures.
      }
    }

    function idleState() {
      if (lastError) {
        return {
          status: "error",
          reason: "exception",
          frames: [],
          selectedFrame: 0,
          locals: [],
          exitCode: null,
          error: lastError,
          output: "",
        };
      }
      return {
        status: "idle",
        reason: null,
        frames: [],
        selectedFrame: 0,
        locals: [],
        exitCode: null,
        error: null,
        output: "",
      };
    }

    function getState() {
      if (session) return session.getState();
      return idleState();
    }

    function getSession() {
      return session;
    }

    function selectFrame(index) {
      if (!session) return false;
      const changed = session.selectFrame(index);
      if (changed) {
        renderRoots();
        refreshDecorations();
        evaluateWatches();
      }
      return changed;
    }

    async function start(startOptions = {}) {
      if (disposed) return null;
      const generation = ++startGeneration;
      const pauseAtEntry = startOptions && startOptions.pauseAtEntry !== undefined
        ? Boolean(startOptions.pauseAtEntry)
        : shouldStopOnEntry();

      if (session) {
        const existingState = session.getState();
        if (existingState.status === "paused") {
          session.continue();
          return session;
        }
        if (existingState.status === "running") {
          return session;
        }
        const old = session;
        session = null;
        detachSession(old);
      }

      let loaded;
      try {
        if (typeof opts.loadProgram !== "function") {
          throw new Error("Debugger is not configured.");
        }
        loaded = await opts.loadProgram();
        if (!loaded || !loaded.program) throw new Error("No debug program was loaded.");
      } catch (error) {
        if (disposed || generation !== startGeneration) return null;
        const message = errorMessage(error);
        lastError = {
          message,
          line: error && Number.isFinite(error.line) ? error.line : 1,
          col: error && Number.isFinite(error.column)
            ? error.column
            : error && Number.isFinite(error.col)
              ? error.col
              : 1,
          path: error && error.path != null ? String(error.path) : null,
        };
        appendConsoleLine(`Nife debugger: ${message}`, "error");
        notify(`Nife debugger: ${message}`);
        openPanel();
        renderRoots();
        refreshDecorations();
        return null;
      }
      if (disposed || generation !== startGeneration) return null;

      lastError = null;
      lastStateSignature = null;
      watchResults = new Map();
      watchGeneration += 1;
      lastActivePath = loaded.activePath || (loaded.program && loaded.program.activePath) || null;

      let newSession = null;
      newSession = new NifeDebugSession({
        program: loaded.program,
        args: Array.isArray(loaded.args) ? loaded.args : [],
        breakpoints: cloneBreakpoints(breakpoints),
        stopOnEntry: pauseAtEntry,
        host: makeHost(),
        onOutput: (text, stream) => {
          if (disposed || session !== newSession) return;
          appendConsoleOutput(text, stream);
          syncConsoleRoots();
        },
      });
      session = newSession;
      sessionUnsubscribe = newSession.on("state", (state) => handleSessionState(newSession, state));
      openPanel();
      invokeQuietly(() => {
        const run = newSession.start();
        if (run && typeof run.catch === "function") run.catch(() => {});
      });
      renderRoots();
      refreshDecorations();
      return newSession;
    }

    async function continueDebugging() {
      if (!session) return getState();
      if (session.getState().status === "paused") session.continue();
      return getState();
    }

    async function pause() {
      if (!session) return getState();
      if (session.getState().status === "running") session.pause();
      return getState();
    }

    async function stepOver() {
      if (!session) return getState();
      if (session.getState().status === "paused") session.stepOver();
      return getState();
    }

    async function stepInto() {
      if (session) {
        const state = session.getState();
        if (state.status === "paused") {
          session.stepInto();
          return getState();
        }
        if (state.status === "running") return getState();
      }
      await start({ pauseAtEntry: true });
      return getState();
    }

    async function stepOut() {
      if (!session) return getState();
      if (session.getState().status === "paused") session.stepOut();
      return getState();
    }

    async function stop() {
      startGeneration += 1;
      if (!session) return getState();
      try {
        await session.stop();
      } catch {
        // Ignore.
      }
      return getState();
    }

    async function restart(restartOptions = {}) {
      const old = session;
      if (old) {
        session = null;
        detachSession(old);
        try {
          await old.stop();
        } catch {
          // Ignore.
        }
      }
      lastError = null;
      lastStateSignature = null;
      watchResults = new Map();
      watchGeneration += 1;
      const pauseAtEntry = restartOptions && restartOptions.pauseAtEntry !== undefined
        ? Boolean(restartOptions.pauseAtEntry)
        : shouldStopOnEntry();
      return start({ pauseAtEntry });
    }

    async function evaluate(expression) {
      if (!session) return { ok: false, error: "No active debug session." };
      try {
        return await session.evaluate(expression);
      } catch (error) {
        return { ok: false, error: errorMessage(error) };
      }
    }

    function refresh() {
      renderRoots();
      refreshDecorations();
      evaluateWatches();
    }

    function reloadFromStorage() {
      loadBreakpoints();
      loadWatches();
      syncSessionBreakpoints();
      watchResults = new Map();
      watchGeneration += 1;
      refreshDecorations();
      renderRoots();
      evaluateWatches();
    }

    function handleWorkspaceChanged() {
      if (disposed) return;
      startGeneration += 1;
      const old = session;
      if (old) {
        session = null;
        detachSession(old);
        try {
          const stopped = old.stop();
          if (stopped && typeof stopped.catch === "function") stopped.catch(() => {});
        } catch {
          // Ignore.
        }
      }
      lastError = null;
      lastStateSignature = null;
      watchResults = new Map();
      watchGeneration += 1;
      clearDecorationSets();
      loadBreakpoints();
      loadWatches();
      appendConsoleLine("Workspace changed", "log");
      renderRoots();
      refreshDecorations();
      evaluateWatches();
    }

    const controller = {
      openPanel,
      toggleBreakpoint,
      setBreakpoint,
      removeBreakpoint,
      getBreakpoints,
      start,
      continue: continueDebugging,
      pause,
      stepOver,
      stepInto,
      stepOut,
      stop,
      restart,
      getSession,
      getState,
      evaluate,
      refresh,
      dispose,
      selectFrame,
      getLocals(frameIndex) {
        return session ? session.getLocals(frameIndex) : [];
      },
      getWatches() {
        return watches.slice();
      },
      getConsoleText() {
        return consoleText();
      },
      getActivePath() {
        return lastActivePath;
      },
    };

    function dispose() {
      if (disposed) return;
      disposed = true;
      startGeneration += 1;
      watchGeneration += 1;
      for (const entry of [...roots]) {
        try {
          entry.cleanup();
        } catch {
          // Ignore.
        }
      }
      roots.clear();
      if (sessionUnsubscribe) {
        try {
          sessionUnsubscribe();
        } catch {
          // Ignore.
        }
        sessionUnsubscribe = null;
      }
      if (session) {
        try {
          const stopping = session.stop();
          if (stopping && typeof stopping.catch === "function") stopping.catch(() => {});
        } catch {
          // Ignore.
        }
      }
      session = null;
      clearDecorationSets();
      for (const unsubscribe of editorUnsubscribers) {
        try {
          unsubscribe();
        } catch {
          // Ignore.
        }
      }
      editorUnsubscribers.length = 0;
      if (offWorkspaceChanged) {
        try {
          offWorkspaceChanged();
        } catch {
          // Ignore.
        }
        offWorkspaceChanged = null;
      }
      if (stylesRemove) {
        try {
          stylesRemove();
        } catch {
          // Ignore.
        }
        stylesRemove = null;
      }
    }

    // ---- panel registration, styles, listeners ----------------------------

    let offWorkspaceChanged = null;

    if (api && api.ui && typeof api.ui.registerPanel === "function") {
      try {
        api.ui.registerPanel({
          id: "debugger",
          title: "Nife Debugger",
          mount(container) {
            const ownerDocument = container && container.ownerDocument ? container.ownerDocument : doc;
            if (!ownerDocument || typeof ownerDocument.createElement !== "function") {
              throw new Error("Nife debugger panel requires a DOM container.");
            }
            const entry = {
              container,
              document: ownerDocument,
              root: makeEl(ownerDocument, "div", "nife-debugger-mount"),
              currentRoot: null,
              inputs: { watch: "", console: "" },
              cleanup: null,
            };
            replaceChildrenOf(container, [entry.root]);
            roots.add(entry);
            renderRoot(entry);
            const cleanup = () => {
              if (!roots.has(entry)) return;
              roots.delete(entry);
              try {
                replaceChildrenOf(container, []);
              } catch {
                // Ignore.
              }
              try {
                replaceChildrenOf(entry.root, []);
              } catch {
                // Ignore.
              }
            };
            entry.cleanup = cleanup;
            return cleanup;
          },
        });
      } catch {
        // Panel registration failures are isolated.
      }
    }

    let css = `
.nife-debugger-mount {
  container: nife-debugger / inline-size;
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  height: 100%;
  min-width: 0;
  min-height: 0;
}
.nife-debugger {
  box-sizing: border-box;
  border: 1px solid var(--app-border);
  overflow: auto;
  display: flex;
  flex-direction: column;
  flex: 1 1 0;
  height: 100%;
  min-height: 0;
  color: var(--app-text);
  background: var(--app-surface);
  font-family: var(--font-ui);
  font-size: var(--font-md);
  line-height: var(--leading-normal);
}
.nife-debugger * { box-sizing: border-box; }
.nife-debugger :is(button,input):focus-visible {
  outline: 2px solid var(--app-focus-ring);
  outline-offset: -2px;
}
.nife-debugger-toolbar {
  flex: 0 0 auto;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-sm);
  padding: var(--space-sm) var(--space-lg);
  min-height: 48px;
  border-bottom: 1px solid var(--app-border);
  background: var(--app-surface);
}
.nife-debugger-group {
  display: flex;
  align-items: center;
  gap: var(--space-xs);
}
.nife-debugger-group + .nife-debugger-group {
  border-left: 1px solid var(--app-border);
  padding-left: var(--space-sm);
}
.nife-debugger-group svg {
  width: 15px;
  height: 15px;
  stroke: currentColor;
  fill: none;
  stroke-width: 1.8;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.nife-debugger [data-action="stop"]:enabled svg { color: var(--app-error); }
.nife-debugger [data-action="restart"] svg { color: var(--app-success); }
.nife-debugger-button {
  display: inline-flex;
  align-items: center;
  gap: var(--space-xs);
  height: 28px;
  padding: 0 var(--space-sm);
  border: 1px solid var(--app-border);
  border-radius: var(--radius-sm);
  background: var(--app-raised);
  color: var(--app-text);
  font-family: var(--font-ui);
  font-size: var(--font-md);
  font-weight: 500;
  white-space: nowrap;
  cursor: pointer;
}
.nife-debugger-button:hover:not(:disabled) { background: var(--app-hover); }
.nife-debugger-group .nife-debugger-button:not(.nife-debugger-button--primary):not(:hover),
.nife-debugger-group .nife-debugger-button:disabled { background: transparent; border-color: transparent; }
.nife-debugger-button:disabled { color: var(--app-muted); cursor: default; }
@container nife-debugger (min-width: 1060px) {
  .nife-debugger-button[data-key]::after {
    content: attr(data-key);
    font: var(--font-sm) var(--font-code);
    opacity: 0.8;
  }
}
.nife-debugger-button--primary {
  border-color: var(--app-accent);
  background: var(--app-accent);
  color: var(--app-accent-text);
}
.nife-debugger-button--primary:hover:not(:disabled) { background: var(--app-accent-strong); }
.nife-debugger-summary {
  display: flex;
  flex: none;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-xs) var(--space-lg);
  padding: var(--space-sm) var(--space-lg);
  border-bottom: 1px solid var(--app-border);
  background: var(--app-canvas);
  min-width: 0;
  overflow-wrap: anywhere;
}
.nife-debugger-status { color: var(--app-secondary); font-weight: 500; min-width: 0; }
.nife-debugger-status::before {
  content: "";
  display: inline-block;
  width: var(--space-sm);
  height: var(--space-sm);
  margin-right: var(--space-sm);
  border-radius: var(--radius-circle, 50%);
  background: currentColor;
}
.nife-debugger-location {
  flex: 1 1 16em;
  min-width: 0;
  overflow: hidden;
  color: var(--app-secondary);
  font-family: var(--font-code);
  text-overflow: ellipsis;
  white-space: nowrap;
}
.nife-debugger-status--running { color: var(--app-success); }
.nife-debugger-status--error { color: var(--app-error); }
.nife-debugger-status--paused { color: var(--app-warning); }
.nife-debugger-status--exited { color: var(--app-success); }
.nife-debugger-status--stopped { color: var(--app-muted); }
.nife-debugger-sections {
  flex: 1 1 0;
  min-height: 180px;
  display: grid;
  grid-template-columns: minmax(0, 1.6fr) minmax(0, 1fr) minmax(0, 1fr);
  grid-template-rows: minmax(220px, 1fr) minmax(180px, 1fr);
  grid-template-areas: "source locals stack" "console watch breakpoints";
  gap: 1px;
  background: var(--app-border);
  overflow: auto;
}
.nife-debugger-section {
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  background: var(--app-canvas);
  overflow: hidden;
}
.nife-debugger-section--source { grid-area: source; }
.nife-debugger-section--stack { grid-area: stack; }
.nife-debugger-section--locals { grid-area: locals; }
.nife-debugger-section--breakpoints { grid-area: breakpoints; }
.nife-debugger-section--watch { grid-area: watch; }
.nife-debugger-section--console { grid-area: console; }
@container nife-debugger (max-width: 979px) {
  .nife-debugger-sections {
    grid-template-columns: minmax(0, 1.2fr) minmax(0, 1fr);
    grid-template-rows: minmax(0, 1.15fr) minmax(0, 0.9fr) minmax(0, 1fr);
    grid-template-areas: "source stack" "locals watch" "console breakpoints";
  }
}
@container nife-debugger (max-width: 759px) {
  .nife-debugger-toolbar { padding: var(--space-sm); gap: var(--space-xs); }
  .nife-debugger-group { flex-wrap: wrap; }
  .nife-debugger-group + .nife-debugger-group { padding-left: 0; border-left: 0; }
  .nife-debugger-group .nife-debugger-button { padding: 0 var(--space-xs); }
}
@container nife-debugger (max-width: 569px) {
  .nife-debugger-sections {
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: minmax(220px, 1fr) minmax(180px, 1fr) repeat(4, minmax(145px, 1fr));
    grid-template-areas: "source" "console" "stack" "locals" "watch" "breakpoints";
  }
}
.nife-debugger-section--source .nife-debugger-section-body {
  padding: var(--space-sm) 0;
}
.nife-debugger-section--source .nife-debugger-placeholder { padding-inline: var(--space-lg); }
.nife-debugger-source-line {
  display: flex;
  gap: var(--space-lg);
  padding-right: var(--space-sm);
  font-family: var(--font-code);
  font-size: var(--font-md);
  line-height: var(--leading-normal);
  white-space: pre;
  tab-size: 4;
  min-width: 100%;
  width: max-content;
}
.nife-debugger-line-number {
  min-width: 5ch;
  color: var(--app-secondary);
  text-align: right;
  user-select: none;
}
.nife-debugger-source-line[aria-current] {
  background: var(--app-selected);
  background: color-mix(in srgb, var(--app-warning) 14%, var(--app-canvas));
  box-shadow: inset 3px 0 var(--app-warning);
}
.nife-debugger-source-line[aria-current] .nife-debugger-line-number { color: var(--app-warning); }
.nife-debugger-section-title {
  margin: 0;
  padding: var(--space-sm) var(--space-lg);
  border-bottom: 1px solid var(--app-border);
  background: var(--app-surface);
  color: var(--app-text);
  font-family: var(--font-ui);
  font-size: var(--font-lg);
  font-weight: 500;
}
.nife-debugger-section-body {
  flex: 1 1 auto;
  min-height: 0;
  overflow: auto;
  padding: var(--space-sm);
  color: var(--app-text);
  font-size: var(--font-md);
}
.nife-debugger-placeholder {
  padding: var(--space-xs);
  color: var(--app-secondary);
}
.nife-debugger-row {
  width: 100%;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 1px;
  padding: var(--space-xs) var(--space-sm);
  border: 0;
  border-radius: var(--radius-xs);
  background: transparent;
  color: var(--app-text);
  font-family: var(--font-ui);
  font-size: var(--font-md);
  overflow-wrap: anywhere;
  text-align: left;
  cursor: pointer;
}
.nife-debugger-row:hover { background: var(--app-hover); }
.nife-debugger-row--selected { background: var(--app-selected); box-shadow: inset 2px 0 var(--app-accent); }
.nife-debugger-frame-name { color: var(--app-text); font-weight: 500; }
.nife-debugger-frame-location {
  color: var(--app-secondary);
  font-family: var(--font-code);
  font-size: var(--font-md);
  overflow-wrap: anywhere;
}
.nife-debugger-locals {
  width: 100%;
  border-collapse: collapse;
  font-family: var(--font-code);
  font-size: var(--font-md);
}
.nife-debugger-locals th {
  padding: var(--space-xs);
  border-bottom: 1px solid var(--app-border);
  color: var(--app-secondary);
  font-family: var(--font-ui);
  font-size: var(--font-md);
  font-weight: 500;
  text-align: left;
}
.nife-debugger-locals td {
  padding: var(--space-xs);
  vertical-align: top;
  overflow-wrap: anywhere;
}
.nife-debugger-local-name { color: var(--app-accent); }
.nife-debugger-local-type { color: var(--app-secondary); }
.nife-debugger-local-value, .nife-debugger-watch-value { white-space: pre-wrap; }
.nife-debugger-form {
  display: flex;
  gap: var(--space-sm);
  margin: 0 0 var(--space-sm);
}
.nife-debugger-input {
  flex: 1 1 auto;
  min-width: 0;
  height: 28px;
  padding: 0 var(--space-sm);
  border: 1px solid var(--app-border);
  border-radius: var(--radius-sm);
  background: var(--app-input);
  color: var(--app-text);
  font-family: var(--font-code);
  font-size: var(--font-md);
}
.nife-debugger-input:focus {
  outline: 1px solid var(--app-focus-ring);
  outline-offset: -1px;
}
.nife-debugger-watch-row,
.nife-debugger-breakpoint-row {
  align-items: center;
  gap: var(--space-sm);
  padding: var(--space-xs);
  border-radius: var(--radius-xs);
}
.nife-debugger-watch-row {
  display: grid;
  grid-template-columns: minmax(0, 2.2fr) minmax(0, 1fr) auto;
}
.nife-debugger-breakpoint-row { display: flex; }
.nife-debugger-watch-row:hover,
.nife-debugger-breakpoint-row:hover { background: var(--app-hover); }
.nife-debugger-watch-expression {
  min-width: 0;
  color: var(--app-text);
  font-family: var(--font-code);
  overflow-wrap: anywhere;
}
.nife-debugger-watch-value {
  min-width: 0;
  color: var(--app-accent);
  font-family: var(--font-code);
  overflow-wrap: anywhere;
  text-align: right;
  font-variant-numeric: tabular-nums;
}
.nife-debugger-placeholder-inline {
  color: var(--app-muted);
  font-family: var(--font-ui);
}
.nife-debugger-error { color: var(--app-error); }
.nife-debugger-icon-button {
  flex: 0 0 auto;
  width: 22px;
  height: 22px;
  padding: 0;
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--app-muted);
  font-family: var(--font-ui);
  font-size: var(--font-md);
  line-height: 1;
  cursor: pointer;
}
.nife-debugger-icon-button:hover {
  border-color: var(--app-border);
  background: var(--app-selected);
  color: var(--app-text);
}
.nife-debugger-checkbox {
  flex: 0 0 auto;
  margin: 0;
  accent-color: var(--app-accent);
}
.nife-debugger-breakpoint-open {
  flex: 1 1 auto;
  min-width: 0;
  padding: var(--space-xs);
  border: 0;
  background: transparent;
  color: var(--app-text);
  font-family: var(--font-code);
  font-size: var(--font-md);
  text-align: left;
  cursor: pointer;
  overflow-wrap: anywhere;
}
.nife-debugger-breakpoint-open:hover { color: var(--app-accent); }
.nife-debugger-console-output {
  flex: 1 1 auto;
  min-height: 0;
  margin: 0;
  padding: var(--space-sm) var(--space-lg);
  overflow: auto;
  border-bottom: 1px solid var(--app-border);
  background: var(--app-canvas);
  color: var(--app-text);
  font-family: var(--font-code);
  font-size: var(--font-md);
  line-height: var(--leading-normal);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.nife-debugger-console-output:empty::before {
  content: "Program output and expression results appear here.";
  color: var(--app-secondary);
  font-family: var(--font-ui);
}
.nife-debugger-section--console .nife-debugger-form {
  margin: 0;
  padding: var(--space-sm);
}
.nife-debugger-section--console .nife-debugger-section-body {
  display: flex;
  flex-direction: column;
  padding: 0;
  overflow: hidden;
}
`.trim();

    if (breakpointGutterClass) {
      css += `
.${breakpointGutterClass} {
  width: 8px;
  height: 8px;
  margin: 5px auto 0;
  border-radius: var(--radius-circle, 50%);
  background: var(--app-error);
}
`;
    }
    if (currentLineComputedClass) {
      css += `
.${currentLineComputedClass},
.${CURRENT_LINE_CLASS} {
  background: var(--app-selected);
  background: color-mix(in srgb, var(--app-accent) 18%, transparent);
}
`;
    } else {
      css += `
.${CURRENT_LINE_CLASS} {
  background: var(--app-selected);
  background: color-mix(in srgb, var(--app-accent) 18%, transparent);
}
`;
    }

    if (api && api.ui && typeof api.ui.addStyles === "function") {
      try {
        stylesRemove = api.ui.addStyles(css);
      } catch {
        stylesRemove = null;
      }
    }

    loadBreakpoints();
    loadWatches();

    const refreshEditorDecorations = () => {
      refreshDecorations();
    };
    try {
      if (api && api.editor) {
        for (const eventName of ["onDocumentOpened", "onDocumentSaved", "onActiveChanged", "onSelectionChanged"]) {
          if (typeof api.editor[eventName] === "function") {
            const unsubscribe = api.editor[eventName](refreshEditorDecorations);
            if (typeof unsubscribe === "function") editorUnsubscribers.push(unsubscribe);
          }
        }
      }
    } catch {
      // Ignore editor subscription failures.
    }

    try {
      if (api && api.events && typeof api.events.on === "function") {
        offWorkspaceChanged = api.events.on("workspace:changed", handleWorkspaceChanged);
      }
    } catch {
      offWorkspaceChanged = null;
    }

    refreshDecorations();

    return controller;
  }

  return {
    NifeDebugSession,
    createController,
    createDebugPanel: createController,
    normalizeBreakpointLine,
    getDecorationClass,
    formatFrame,
    splitArgs,
    lineStartOffset,
    lineEndOffset,
  };
})();
