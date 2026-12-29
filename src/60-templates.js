const NifeTemplates = (() => {
  "use strict";

  const PANEL_ID = "new-project";
  const PANEL_TITLE = "New Nife Project";
  const MAX_PROJECT_NAME = 64;
  const RESERVED_FOLDER_NAMES = new Set([
    "build", "dist", "target", "out", "bin", "obj", "venv", ".venv",
    "node_modules", ".git", ".arc-nife", ".direnv", "__pycache__",
  ]);

  const ICONS = {
    terminal: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="m7 9 3 3-3 3M13 15h4"/></svg>',
    layout: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M3 9h18M9 9v11"/><path d="M12 13h6M12 16.5h4"/></svg>',
    image: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2.5"/><circle cx="8.5" cy="9.5" r="1.5"/><path d="m21 15-5-5L5 20"/></svg>',
    braces: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M8 3H6a2 2 0 0 0-2 2v4a2 2 0 0 1-2 2 2 2 0 0 1 2 2v4a2 2 0 0 0 2 2h2M16 3h2a2 2 0 0 1 2 2v4a2 2 0 0 0 2 2 2 2 0 0 0-2 2v4a2 2 0 0 1-2 2h-2"/></svg>',
    spark: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m12 3 1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/><path d="m19 16 .8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8z"/></svg>',
    folder: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>',
    file: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/></svg>',
    globe: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3.2 3 14.8 0 18M12 3c-3 3.2-3 14.8 0 18"/></svg>',
    check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12 4.5 4.5L19 7"/></svg>',
  };

  function escapeNifeString(value) {
    return String(value ?? "").replaceAll("\\", "\\\\").replaceAll('"', '\\"').replaceAll("\n", "\\n").replaceAll("\r", "");
  }

  function slugifyProjectName(name) {
    return String(name ?? "")
      .trim()
      .toLowerCase()
      .replaceAll(/[^a-z0-9]+/g, "-")
      .replaceAll(/^-+|-+$/g, "")
      .slice(0, 48)
      .replaceAll(/-+$/g, "");
  }

  function projectDisplayName(name) {
    const raw = String(name ?? "").trim();
    if (!raw) return "Nife App";
    const words = raw.split(/[\s_-]+/).filter(Boolean);
    if (!words.length) return raw;
    return words
      .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
      .join(" ");
  }

  function projectNamespace(name) {
    const words = String(name ?? "")
      .split(/[^a-zA-Z0-9]+/)
      .filter(Boolean);
    let value = words
      .map((word) => word.charAt(0).toUpperCase() + word.slice(1).replaceAll(/[^a-zA-Z0-9]/g, ""))
      .join("");
    value = value.replaceAll(/[^a-zA-Z0-9]/g, "");
    if (!value) value = "NifeApp";
    if (/^[0-9]/.test(value)) value = `App${value}`;
    return value.slice(0, 48) || "NifeApp";
  }

  function validateProjectName(raw) {
    const name = String(raw ?? "").trim();
    if (!name) return { ok: false, error: "Enter a project name." };
    if (name.length > MAX_PROJECT_NAME) {
      return { ok: false, error: `Keep the project name under ${MAX_PROJECT_NAME} characters.` };
    }
    if (/[\\/<>:"|?*\u0000-\u001f]/.test(name) || name === "." || name === ".." || name.includes("..")) {
      return { ok: false, error: "Use letters, numbers, spaces, dashes, or underscores. Path separators are not allowed." };
    }
    const folder = slugifyProjectName(name);
    if (!folder) {
      return { ok: false, error: "Use at least one letter or number in the project name." };
    }
    if (folder === "." || folder === ".." || folder.includes("/")) {
      return { ok: false, error: "Choose a different project name." };
    }
    if (RESERVED_FOLDER_NAMES.has(folder)) {
      return { ok: false, error: `'${folder}' is reserved for build or dependency files. Choose another project name.` };
    }
    return {
      ok: true,
      name,
      folder,
      title: projectDisplayName(name),
      namespace: projectNamespace(name),
    };
  }

  function commonReadme(preset, vars, extra) {
    const lines = [
      `# ${vars.title}`,
      "",
      `${preset.name} preset generated by Arc Nife.`,
      "",
      preset.description,
      "",
      "## Requirements",
      "",
      preset.requires,
      "",
    ];
    if (extra) {
      lines.push("## Usage", "", extra, "");
    }
    lines.push("## Run with Arc Nife", "");
    if (preset.debuggable === false) {
      lines.push(
        "Open `src/main.nife` in Arc, then use **Run** (`Ctrl+F5`) or **Build** (`Ctrl+Shift+B`).",
        "",
        preset.runtimeNote || "This preset calls native functions, so the source interpreter debugger cannot execute it. Use Run instead.",
        "",
      );
    } else {
      lines.push(
        "Open `src/main.nife` in Arc, then use **Run** (`Ctrl+F5`), **Debug** (`F5`), or **Build** (`Ctrl+Shift+B`).",
        "",
      );
    }
    lines.push(
      "## Build from a terminal",
      "",
      "```sh",
      "nifec --target linux-x64 -o build/nife/main src/main.nife",
      "./build/nife/main",
      "```",
      "",
      "Use `windows-x64` and `build/nife/main.exe` for Windows.",
      "",
    );
    return lines.join("\n");
  }

  const PRESETS = [
    {
      id: "neat-ui",
      name: "Neat UI App",
      category: "Desktop",
      tagline: "Modern XML + CSS desktop app with an embedded WebFrame page.",
      description: "A polished native window built with the optional Neat library. Design the layout in XML, style it with CSS, embed online pages with WebFrame, and edit everything visually in the Neat UI Editor. Nife source references only the markup and stylesheet; the runtime pack is generated automatically.",
      tone: "accent",
      icon: "layout",
      defaultName: "neat-app",
      requires: "Needs the optional Neat library and the WebFrame helper (WebKitGTK 4.1 on Linux, WebView2 on Windows).",
      modules: ["std", "Neat"],
      highlights: ["XML + CSS layout", "Embedded WebFrame page", "Live visual editor", "Automatic build from markup + CSS"],
      debuggable: false,
      runtimeNote: "This preset calls native WebFrame functions through \`Neat\`, so the source interpreter debugger cannot execute it. Use Run instead.",
      files(vars) {
        const title = escapeNifeString(vars.title);
        const folder = escapeNifeString(vars.folder);
        const xmlText = (value) => String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
        const css = `.shell { flex: 1; min-height: 0; }
.sidebar { flex: 0 0 300px; }
.content { flex: 1; min-height: 0; }
.content .neat-webview { flex: 1; min-height: 300px; }
button { min-width: 120px; }
`;
        const root = NifeNeat.parseXml(`<ui title="${xmlText(vars.title)}" name="${xmlText(vars.title)}" width="1120" height="720" theme="auto">
  <row class="shell">
    <panel class="sidebar">
      <badge>Neat UI</badge>
      <heading level="2">${xmlText(vars.title)}</heading>
      <text muted="true">A native window built from XML and CSS, with an online page embedded through WebFrame.</text>
      <divider />
      <label>Quick actions</label>
      <button id="primary" action="primary" kind="primary">Primary action</button>
      <button action="close" kind="ghost">Close window</button>
      <spacer />
      <text muted="true">Edit src/app.ui.xml and src/app.ui.css in the Neat UI Editor.</text>
    </panel>
    <col class="content">
      <heading level="1">${xmlText(vars.title)}</heading>
      <text muted="true">The right pane is a live WebFrame website inside the native app shell.</text>
      <webframe id="site" src="https://example.com" title="WebFrame" toolbar="true" />
    </col>
  </row>
</ui>`);
        const built = NifeNeat.compileUi(root, css);
        const pack = NifeNeat.packBytes([
          { path: "index.html", data: built.html },
          { path: "app.css", data: built.css },
          { path: "app.js", data: built.js },
          { path: "neat-frames.json", data: built.frames },
        ]);
        const markupPath = `${folder}/src/app.ui.xml`;
        const stylesheetPath = `${folder}/src/app.ui.css`;
        return {
          "src/main.nife": `using std;
using Neat;

// Neat compiles the markup + stylesheet and loads the generated runtime asset.
// Arc refreshes that asset from these source files before every Build/Run.
public i32 Main() {
    return Neat.Run("${title}", 1120, 720, "${markupPath}", "${stylesheetPath}");
}
`,
          "README.md": commonReadme(
            this,
            vars,
            `Neat UI App is a declarative desktop UI built from XML and CSS on top of Nife.WebFrame.

## Markup, stylesheet, and the generated pack

\`src/main.nife\` references only \`src/app.ui.xml\` and \`src/app.ui.css\`:

\`\`\`nife
return Neat.Run("${vars.title}", 1120, 720, "${markupPath}", "${stylesheetPath}");
\`\`\`

Arc compiles those files into the generated sidecar \`src/app.ui.nwap\` before **Build** or **Run**; the Neat UI Editor refreshes it on **Save**. The sidecar is a WebFrame runtime asset (\`index.html\`, \`app.css\`, \`app.js\`, and the \`neat-frames.json\` option marker), not a source file and never referenced from Nife. The preset ships it prebuilt so the compiled app also runs directly from a terminal.

- Edit the interface visually with **Nife: Open UI Editor**.
- Or rebuild the sidecar from the terminal (run from this folder):
  \`\`\`sh
  python3 /path/to/nife/tools/neat/neat.py build src/app.ui.xml --css src/app.ui.css -o ui --pack src/app.ui.nwap
  \`\`\`
- Compile with the command below, then run \`./build/nife/main\` from the workspace root (or \`../build/nife/main\` from this folder).`,
          ),
          "src/app.ui.xml": `${NifeNeat.serializeXml(root)}\n`,
          "src/app.ui.css": css,
          "src/app.ui.nwap": pack,
        };
      },
    },
    {
      id: "webframe",
      name: "WebFrame App",
      category: "Desktop",
      tagline: "Native WebFrame shell wrapping an online site.",
      description: "A minimal native window built directly on Nife.WebFrame. The local app.css and app.js chrome surrounds an embedded online website, with a reload action and a prebuilt app.nwap pack. Use it when you want lower-level control than Neat XML markup.",
      tone: "success",
      icon: "globe",
      defaultName: "webframe-shell",
      requires: "Needs the WebFrame helper (WebKitGTK 4.1 on Linux, WebView2 on Windows).",
      modules: ["std", "WebFrame"],
      highlights: ["Direct WebFrame host loop", "Embedded online website", "Editable web/ shell + app.nwap pack"],
      debuggable: false,
      runtimeNote: "This preset calls native WebFrame functions, so the source interpreter debugger cannot execute it. Use Run instead.",
      files(vars) {
        const title = escapeNifeString(vars.title);
        const folder = escapeNifeString(vars.folder);
        const htmlTitle = String(vars.title).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
        const css = `:root { color-scheme: dark; --bg:#10141b; --bar:#171d27; --line:#283243; --text:#e8eef7; --muted:#93a1b5; --accent:#5cc8ff; }
* { box-sizing: border-box; }
html, body { margin:0; height:100%; background:var(--bg); color:var(--text); font-family: system-ui, -apple-system, "Segoe UI", sans-serif; }
body { display:flex; flex-direction:column; }
.shell-bar { display:flex; align-items:center; gap:12px; min-height:48px; padding:0 14px; border-bottom:1px solid var(--line); background:var(--bar); }
.brand { font-weight:600; font-size:14px; }
.hint { flex:1; color:var(--muted); font-size:12px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
button { appearance:none; height:28px; padding:0 12px; border:1px solid var(--line); border-radius:6px; background:#1b2432; color:var(--text); font:inherit; font-size:12px; cursor:pointer; }
button:hover { border-color:var(--accent); }
.stage { flex:1; min-height:0; padding:12px; }
iframe { width:100%; height:100%; border:1px solid var(--line); border-radius:8px; background:#fff; }
`;
        const js = `"use strict";
const frame = document.getElementById("site");
const reload = document.getElementById("reload");
if (reload && frame) {
  reload.addEventListener("click", () => {
    const src = frame.getAttribute("src") || "https://example.com";
    frame.setAttribute("src", src);
  });
}
if (window.nife && typeof window.nife.send === "function") {
  window.nife.send(JSON.stringify({ event: "ready", app: document.title }));
}
`;
        const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${htmlTitle}</title>
<link rel="stylesheet" href="app.css">
<script src="app.js" defer></script>
</head>
<body>
<header class="shell-bar">
  <span class="brand">${htmlTitle}</span>
  <span class="hint">WebFrame shell · embedded online website</span>
  <button id="reload" type="button">Reload page</button>
</header>
<main class="stage">
  <iframe id="site" src="https://example.com" title="Embedded website" sandbox="allow-scripts allow-forms allow-same-origin allow-popups" referrerpolicy="no-referrer"></iframe>
</main>
</body>
</html>
`;
        const frames = '{"frames":true}\n';
        const manifest = `${JSON.stringify({ name: vars.title, entry: "index.html", width: 1024, height: 700 }, null, 2)}\n`;
        const pack = NifeNeat.packBytes([
          { path: "index.html", data: html },
          { path: "app.css", data: css },
          { path: "app.js", data: js },
          { path: "neat-frames.json", data: frames },
        ]);
        return {
          "src/main.nife": `using std;
using WebFrame;

// app.nwap is the WebFrame asset pack built from the web/ folder and webframe.json.
public i32 Main() {
    mut str pack = Args.Get(0);
    if (Str.Length(pack) == 0) { pack = "${folder}/app.nwap"; }
    return WebFrame.Run("${title}", 1024, 700, pack);
}
`,
          "README.md": commonReadme(
            this,
            vars,
            `WebFrame App wraps an online website in a local native shell.

## What is app.nwap?

\`app.nwap\` is the WebFrame asset pack (NWPK container) that holds \`index.html\`, \`app.css\`, \`app.js\`, and \`neat-frames.json\`. WebFrame serves those files from inside the native app using its private \`nife://app/\` scheme, so the app does not need a local HTTP server. \`neat-frames.json\` opts this pack into embedded remote iframe loading while keeping the shell's scripts and styles local.

- Edit files under \`web/\` for the local shell chrome.
- Rebuild the pack from this folder with \`nifeweb-pack pack . -o app.nwap\`.
- Run from the workspace root with \`./build/nife/main ${folder}/app.nwap\`, or from here with \`../build/nife/main app.nwap\`.`,
          ),
          "webframe.json": manifest,
          "web/index.html": html,
          "web/app.css": css,
          "web/app.js": js,
          "web/neat-frames.json": frames,
          "app.nwap": pack,
        };
      },
    },
    {
      id: "console",
      name: "Console App",
      category: "CLI",
      tagline: "Typed command-line starter with enums, Result, and match.",
      description: "A small modern CLI with greet, sum, and help commands. It showcases payload enums, Result error handling, match arms, and deterministic output without external dependencies.",
      tone: "accent",
      icon: "terminal",
      defaultName: "hello-cli",
      requires: "Runs anywhere with the standard library and opt-in Result module.",
      modules: ["std", "Result"],
      highlights: ["Payload enum commands", "Result-based number parsing", "Exhaustive match dispatch"],
      files(vars) {
        const slug = escapeNifeString(vars.folder);
        return {
          "src/main.nife": `using std;
using Result;

enum Command {
    Help,
    Greet(str),
    Sum(str, str),
    Unknown(str),
}

private void PrintUsage(str app) {
    Console.Write("usage: ");
    Console.Write(app);
    Console.WriteLine(" <greet [name] | sum <a> <b> | help>");
}

private Command ParseCommand() {
    i32 count = Args.Count();
    if (count == 0) { return Command.Greet("world"); }
    str first = Args.Get(0);
    if (first == "help" || first == "--help" || first == "-h") { return Command.Help; }
    if (first == "greet") {
        if (count >= 2) { return Command.Greet(Args.Get(1)); }
        return Command.Greet("world");
    }
    if (first == "sum") {
        if (count >= 3) { return Command.Sum(Args.Get(1), Args.Get(2)); }
        return Command.Unknown("sum needs two numbers");
    }
    return Command.Unknown(first);
}

private Result.Result<i32, str> ParseNumber(str text) {
    mut i64 value = 0;
    if (!Str.ParseI64(text, ref value)) {
        return Result.Result::<i32, str>.Err("expected an integer");
    }
    if (value < -2147483647 || value > 2147483647) {
        return Result.Result::<i32, str>.Err("integer out of range");
    }
    return Result.Result::<i32, str>.Ok(value as i32);
}

private i32 Sum(str app, str left, str right) {
    Result.Result<i32, str> a = ParseNumber(left);
    if (a.IsErr()) {
        Console.Write("error: ");
        Console.WriteLine(a.ErrOr("invalid number"));
        return 2;
    }
    Result.Result<i32, str> b = ParseNumber(right);
    if (b.IsErr()) {
        Console.Write("error: ");
        Console.WriteLine(b.ErrOr("invalid number"));
        return 2;
    }
    i64 total = (a.UnwrapOr(0) as i64) + (b.UnwrapOr(0) as i64);
    Console.Write("= ");
    Console.WriteLine(total);
    return 0;
}

public i32 Main() {
    str app = "${slug}";
    Command command = ParseCommand();
    match (command) {
        Command.Help => { PrintUsage(app); return 0; }
        Command.Greet(name) => {
            Console.Write("Hello, ");
            Console.Write(name);
            Console.WriteLine("!");
            return 0;
        }
        Command.Sum(left, right) => { return Sum(app, left, right); }
        Command.Unknown(reason) => {
            Console.Write("unknown command: ");
            Console.WriteLine(reason);
            PrintUsage(app);
            return 2;
        }
    }
}
`,
          "README.md": commonReadme(
            this,
            vars,
            "\`\`\`sh\n./build/nife/main Ada\n# Hello, Ada!\n\n./build/nife/main sum 20 22\n# = 42\n\`\`\`\n\nCommands: \`greet [name]\`, \`sum <a> <b>\`, and \`help\`. Invalid input returns exit code 2 with a clear message.",
          ),
        };
      },
    },
    {
      id: "data",
      name: "Data Tool",
      category: "CLI",
      tagline: "Validate JSON and extract top-level values with typed results.",
      description: "A compact JSON utility built around payload enums, a Result-backed lookup helper, and Json library validation. Validate documents or print raw top-level values.",
      tone: "success",
      icon: "braces",
      defaultName: "json-tool",
      requires: "Runs anywhere with the standard library, Json, and Result modules.",
      modules: ["std", "Json", "Result"],
      highlights: ["JSON validation", "Raw value extraction", "Result and match error paths"],
      files(vars) {
        const slug = escapeNifeString(vars.folder);
        return {
          "src/main.nife": `using std;
using Json;
using Result;

public struct Slice {
    public i32 Offset;
    public i32 Length;
}

enum Request {
    Validate(str),
    Lookup(str, str),
    Help,
    Invalid(str),
}

private void Usage(str app) {
    Console.Write("usage: ");
    Console.Write(app);
    Console.WriteLine(" validate <json> | get <json> <key>");
}

private Request ParseRequest() {
    i32 count = Args.Count();
    if (count == 0) { return Request.Help; }
    str command = Args.Get(0);
    if (command == "help" || command == "--help" || command == "-h") { return Request.Help; }
    if (command == "validate") {
        if (count == 2) { return Request.Validate(Args.Get(1)); }
        return Request.Invalid("validate needs one JSON argument");
    }
    if (command == "get") {
        if (count == 3) { return Request.Lookup(Args.Get(1), Args.Get(2)); }
        return Request.Invalid("get needs JSON and a key");
    }
    return Request.Invalid(command);
}

private Result.Result<Slice, str> FindKey(in buffer source, str key) {
    mut i32 offset = 0;
    mut i32 length = 0;
    if (!Json.TryGet(in source, key, ref offset, ref length)) {
        return Result.Result::<Slice, str>.Err("key not found");
    }
    return Result.Result::<Slice, str>.Ok(Slice(offset, length));
}

private i32 Lookup(str input, str key) {
    if (!Json.IsValid(input)) {
        Console.Error("invalid JSON\\n");
        return 1;
    }
    buffer source = Str.ToBuffer(input);
    Result.Result<Slice, str> found = FindKey(in source, key);
    match (found) {
        Result.Result.Ok(slice) => {
            mut buffer value = Buffer.New(slice.Length);
            if (slice.Length > 0 && !Buffer.Copy(in source, slice.Offset, ref value, 0, slice.Length)) {
                Console.Error("copy failed\\n");
                return 1;
            }
            if (!Console.WriteBytes(in value, slice.Length) || !Console.WriteLine()) {
                Console.Error("write failed\\n");
                return 1;
            }
            return 0;
        }
        Result.Result.Err(message) => {
            Console.Error(message);
            Console.Error("\\n");
            return 1;
        }
    }
}

public i32 Main() {
    str app = "${slug}";
    Request request = ParseRequest();
    match (request) {
        Request.Help => { Usage(app); return 0; }
        Request.Validate(input) => {
            if (Json.IsValid(input)) {
                Console.WriteLine("valid JSON");
                return 0;
            }
            Console.Error("invalid JSON\\n");
            return 1;
        }
        Request.Lookup(input, key) => { return Lookup(input, key); }
        Request.Invalid(reason) => {
            Console.Write("error: ");
            Console.WriteLine(reason);
            Usage(app);
            return 2;
        }
    }
}
`,
          "README.md": commonReadme(
            this,
            vars,
            "\`\`\`sh\n./build/nife/main validate '{\"name\":\"Nife\",\"version\":1}'\n# valid JSON\n\n./build/nife/main get '{\"name\":\"Nife\",\"version\":1}' name\n# \"Nife\"\n\`\`\`\n\n\`validate\` checks JSON syntax and \`get\` prints the raw top-level value for a key. Both return non-zero with a message on stderr on failure.",
          ),
        };
      },
    },
    {
      id: "blank",
      name: "Blank App",
      category: "Starter",
      tagline: "Minimal Main with a compile-time app name.",
      description: "The smallest useful Nife program: a typed compile-time constant, one entry point, and a clear place to start typing your own code.",
      tone: "secondary",
      icon: "spark",
      defaultName: "nife-app",
      requires: "Runs anywhere with the standard library only.",
      modules: ["std"],
      highlights: ["Compile-time constant", "One-file starter", "Clean slate"],
      files(vars) {
        const title = escapeNifeString(vars.title);
        return {
          "src/main.nife": `using std;

private const str AppName = "${title}";

public i32 Main() {
    Console.Write("Hello from ");
    Console.WriteLine(AppName);
    return 0;
}
`,
          "README.md": commonReadme(this, vars),
        };
      },
    },
  ];

  function getPreset(id) {
    return PRESETS.find((preset) => preset.id === id) || null;
  }

  function renderPresetFiles(presetId, projectName) {
    const preset = getPreset(presetId);
    if (!preset) throw new Error(`Unknown Nife preset '${presetId}'.`);
    const validation = validateProjectName(projectName);
    if (!validation.ok) throw new Error(validation.error);
    const generated = preset.files(validation);
    return Object.entries(generated).map(([path, content]) => ({ path, content }));
  }

  function panelPath(api, ...parts) {
    if (api && api.paths && typeof api.paths.join === "function") {
      try {
        return api.paths.join(...parts);
      } catch {
        // Fall back to simple slash joining.
      }
    }
    return parts.filter(Boolean).join("/").replaceAll(/\/+/g, "/");
  }

  async function removeArtifacts(api, files, dirs, workspaceAtStart) {
    const failures = [];
    if (!api || api.workspace !== workspaceAtStart) {
      return [...files, ...dirs];
    }
    const removeOne = async (path) => {
      try {
        if (api.files && typeof api.files.trash === "function") await api.files.trash(path);
        else if (api.files && typeof api.files.delete === "function") await api.files.delete(path);
        else throw new Error("no delete API");
      } catch {
        failures.push(path);
      }
    };
    for (const file of [...files].reverse()) await removeOne(file);
    for (const dir of [...dirs].reverse()) await removeOne(dir);
    return failures;
  }

  async function createProject(api, options = {}) {
    const preset = getPreset(options.presetId);
    if (!preset) return { ok: false, error: "Choose a project preset." };
    const validation = validateProjectName(options.projectName);
    if (!validation.ok) return { ok: false, error: validation.error };
    if (!api || !api.workspace) {
      return { ok: false, error: "Open a workspace folder before creating a project." };
    }
    const workspaceAtStart = api.workspace;
    const folder = validation.folder;
    let folderExists;
    try {
      folderExists = await api.files.exists(folder);
    } catch (error) {
      return {
        ok: false,
        folder,
        error: `Could not check destination '${folder}': ${error && error.message ? error.message : String(error)}. Nothing was written.`,
      };
    }
    if (folderExists) {
      return { ok: false, folder, error: `A folder named '${folder}' already exists in this workspace.` };
    }
    const files = renderPresetFiles(preset.id, validation.name);
    for (const file of files) {
      const target = `${folder}/${file.path}`;
      let exists;
      try {
        exists = await api.files.exists(target);
      } catch (error) {
        return {
          ok: false,
          folder,
          error: `Could not check '${target}': ${error && error.message ? error.message : String(error)}. Nothing was written.`,
        };
      }
      if (exists) {
        return { ok: false, folder, error: `'${target}' already exists. Nothing was overwritten.` };
      }
      let openText = null;
      try {
        if (api.editor && typeof api.editor.getText === "function") openText = api.editor.getText(target);
      } catch {
        openText = null;
      }
      if (openText !== null && openText !== undefined) {
        return {
          ok: false,
          folder,
          error: `'${target}' is open in the editor. Close it before creating this project. Nothing was written.`,
        };
      }
    }
    if (api.workspace !== workspaceAtStart) {
      return { ok: false, folder, error: "Workspace changed before the project was created. Nothing was written." };
    }
    const createdFiles = [];
    const createdDirs = [];
    let workspaceChanged = false;
    try {
      const dirs = new Set([folder]);
      for (const file of files) {
        const parts = `${folder}/${file.path}`.split("/");
        for (let i = 1; i < parts.length; i += 1) dirs.add(parts.slice(0, i).join("/"));
      }
      for (const dir of [...dirs].sort((a, b) => a.split("/").length - b.split("/").length || a.localeCompare(b))) {
        if (api.workspace !== workspaceAtStart) {
          workspaceChanged = true;
          throw new Error("Workspace changed");
        }
        let exists = false;
        try {
          exists = await api.files.exists(dir);
        } catch {
          exists = false;
        }
        if (exists) continue;
        if (api.workspace !== workspaceAtStart) {
          workspaceChanged = true;
          throw new Error("Workspace changed");
        }
        await api.files.createDirectory(dir);
        createdDirs.push(dir);
      }
      for (const file of files) {
        if (api.workspace !== workspaceAtStart) {
          workspaceChanged = true;
          throw new Error("Workspace changed");
        }
        const target = `${folder}/${file.path}`;
        if (file.content instanceof Uint8Array) {
          if (typeof api.files.writeBytes !== "function") throw new Error("The workspace files API does not support binary files.");
          await api.files.writeBytes(target, file.content);
        } else if (typeof api.files.create === "function") {
          await api.files.create(target, file.content);
        } else {
          await api.files.write(target, file.content);
        }
        createdFiles.push(target);
      }
    } catch (error) {
      const rollbackFailures = workspaceChanged || api.workspace !== workspaceAtStart
        ? [...createdFiles, ...createdDirs]
        : await removeArtifacts(api, createdFiles, createdDirs, workspaceAtStart);
      const detail = error && error.message ? error.message : String(error);
      let message = workspaceChanged || api.workspace !== workspaceAtStart
        ? `Workspace changed while creating the project; stopped before writing more files.`
        : `Could not create project: ${detail}`;
      if (rollbackFailures.length) {
        if (workspaceChanged || api.workspace !== workspaceAtStart) {
          message += ` Files created in the previous workspace: ${rollbackFailures.join(", ")}.`;
        } else {
          message += ` Rollback could not remove: ${rollbackFailures.join(", ")}.`;
        }
      }
      return { ok: false, folder, error: message, workspaceChanged: workspaceChanged || api.workspace !== workspaceAtStart };
    }
    if (api.workspace !== workspaceAtStart) {
      return {
        ok: false,
        folder,
        workspaceChanged: true,
        files: createdFiles,
        error: `Project files were written in '${workspaceAtStart}', but the workspace changed before the project could be opened: ${createdFiles.join(", ")}.`,
      };
    }
    const mainPath = `${folder}/src/main.nife`;
    try {
      if (typeof api.files.refresh === "function") await api.files.refresh();
    } catch {
      // Explorer refresh is best-effort.
    }
    if (api.workspace !== workspaceAtStart) {
      return {
        ok: false,
        folder,
        workspaceChanged: true,
        files: createdFiles,
        error: `Project files were written in '${workspaceAtStart}', but the workspace changed before the project could be opened: ${createdFiles.join(", ")}.`,
      };
    }
    try {
      if (api.editor && typeof api.editor.open === "function") await api.editor.open(mainPath);
      else if (api.files && typeof api.files.open === "function") await api.files.open(mainPath);
    } catch {
      // The project is already on disk; opening the main file is best-effort.
    }
    return {
      ok: true,
      preset,
      folder,
      namespace: validation.namespace,
      title: validation.title,
      mainPath,
      files: files.map((file) => `${folder}/${file.path}`),
    };
  }

  function createController(api, options = {}) {
    const opts = options || {};
    const roots = new Set();
    let disposed = false;
    let selectedId = PRESETS[0].id;
    let projectName = PRESETS[0].defaultName;
    let nameTouched = false;
    let creating = false;
    let success = null;
    let actionError = "";
    let folderExists = false;
    let folderCheckSeq = 0;
    let offWorkspaceChanged = null;

    function currentPreset() {
      return getPreset(selectedId) || PRESETS[0];
    }

    function workspace() {
      return api && typeof api.workspace === "string" ? api.workspace : "";
    }

    function stateSnapshot() {
      const validation = validateProjectName(projectName);
      const preset = currentPreset();
      return {
        selectedId,
        preset,
        projectName,
        nameTouched,
        creating,
        workspace: workspace(),
        validation,
        folderExists,
        success,
        actionError,
      };
    }

    function validationMessage() {
      if (!workspace()) return "Open a workspace folder to choose where the project will live.";
      const validation = validateProjectName(projectName);
      if (!validation.ok) return validation.error;
      if (folderExists) return `A folder named '${validation.folder}' already exists here. Choose another name.`;
      return "";
    }

    function canCreate() {
      return !disposed && !creating && Boolean(workspace()) && validateProjectName(projectName).ok && !folderExists;
    }

    async function checkFolderExists() {
      const seq = ++folderCheckSeq;
      const validation = validateProjectName(projectName);
      if (!workspace() || !validation.ok) {
        folderExists = false;
        refreshValidation();
        return;
      }
      let exists = false;
      try {
        exists = Boolean(await api.files.exists(validation.folder));
      } catch {
        exists = false;
      }
      if (disposed || seq !== folderCheckSeq) return;
      folderExists = exists;
      refreshValidation();
    }

    function scheduleFolderCheck() {
      folderCheckSeq += 1;
      folderExists = false;
      checkFolderExists();
    }

    function notify(message, notificationOptions) {
      try {
        if (notificationOptions && typeof api.ui.showNotification === "function") {
          api.ui.showNotification(message, notificationOptions);
        } else if (api.ui && typeof api.ui.notify === "function") {
          api.ui.notify(message);
        }
      } catch {
        // Notifications are best-effort.
      }
    }

    function openPanel() {
      if (disposed) return;
      try {
        if (api && api.app && typeof api.app.openPanel === "function") api.app.openPanel(PANEL_ID);
      } catch {
        // Opening the panel is best-effort.
      }
    }

    async function chooseFolder() {
      if (disposed || creating) return;
      actionError = "";
      try {
        let picked = null;
        if (api.dialogs && typeof api.dialogs.openFolder === "function") {
          picked = await api.dialogs.openFolder();
        }
        if (picked && api.app && typeof api.app.openWorkspace === "function") {
          await api.app.openWorkspace(picked);
        } else if (!picked && api.app && typeof api.app.openWorkspace === "function" && !api.dialogs?.openFolder) {
          await api.app.openWorkspace();
        }
      } catch (error) {
        actionError = `Could not open folder: ${error && error.message ? error.message : String(error)}`;
      }
      renderRoots();
    }

    function selectPreset(id) {
      if (disposed || creating || !getPreset(id)) return;
      selectedId = id;
      success = null;
      actionError = "";
      if (!nameTouched) projectName = currentPreset().defaultName;
      folderExists = false;
      renderRoots();
      scheduleFolderCheck();
    }

    function setProjectName(value) {
      if (disposed || creating) return;
      projectName = String(value ?? "");
      nameTouched = true;
      const hadSuccess = Boolean(success);
      success = null;
      actionError = "";
      if (hadSuccess) renderRoots();
      scheduleFolderCheck();
      refreshValidation();
    }

    async function create() {
      if (disposed || creating || success) return null;
      actionError = "";
      if (!workspace()) {
        actionError = "Open a workspace folder first.";
        refreshValidation();
        return null;
      }
      const validation = validateProjectName(projectName);
      if (!validation.ok) {
        actionError = validation.error;
        refreshValidation();
        return null;
      }
      const request = { presetId: selectedId, projectName };
      const startWorkspace = workspace();
      folderCheckSeq += 1;
      creating = true;
      success = null;
      actionError = "";
      refreshValidation();
      let result;
      try {
        result = await createProject(api, request);
      } catch (error) {
        result = { ok: false, error: error && error.message ? error.message : String(error) };
      }
      if (disposed) return result;
      creating = false;
      if (workspace() !== startWorkspace) {
        success = null;
        folderExists = false;
        actionError = result && !result.ok && result.error
          ? result.error
          : "Workspace changed while creating the project.";
        renderRoots();
        return result && typeof result === "object" ? { ...result, ok: false } : { ok: false, error: actionError };
      }
      if (!result || !result.ok) {
        actionError = result && result.error ? result.error : "Could not create the project.";
        renderRoots();
        await checkFolderExists();
        return result;
      }
      folderExists = false;
      success = result;
      actionError = "";
      const preset = result.preset || getPreset(request.presetId) || currentPreset();
      if (typeof opts.onCreated === "function") {
        try {
          opts.onCreated(result);
        } catch {
          // Creation already succeeded; callbacks are best-effort.
        }
      }
      renderRoots();
      const actions = [];
      if (typeof opts.onBuild === "function") actions.push({ label: "Build", run: () => opts.onBuild(result) });
      if (typeof opts.onRun === "function") actions.push({ label: "Run", run: () => opts.onRun(result) });
      if (typeof opts.onDebug === "function" && preset.debuggable !== false) {
        actions.push({ label: "Debug", run: () => opts.onDebug(result) });
      }
      if (preset.id === "neat-ui" && typeof opts.onOpenUiEditor === "function") {
        actions.unshift({ label: "Open UI Editor", run: () => opts.onOpenUiEditor(result) });
      }
      notify(`Created ${preset.name} in ${result.folder}. Opened ${result.mainPath}.`, {
        severity: "info",
        actions,
      });
      return result;
    }

    function resetSuccess() {
      if (disposed || creating) return;
      success = null;
      actionError = "";
      nameTouched = false;
      projectName = currentPreset().defaultName;
      folderExists = false;
      renderRoots();
      scheduleFolderCheck();
    }

    function invokeCallback(name) {
      const callback = opts[name];
      if (typeof callback !== "function") return;
      if (!success) return;
      actionError = "";
      try {
        const returned = callback(success);
        if (returned && typeof returned.catch === "function") {
          returned.catch((error) => {
            if (disposed) return;
            actionError = error && error.message ? error.message : String(error);
            renderRoots();
          });
        }
      } catch (error) {
        actionError = error && error.message ? error.message : String(error);
        renderRoots();
      }
    }

    // ---- DOM rendering ---------------------------------------------------

    function makeEl(documentRef, tag, className, text) {
      const element = documentRef.createElement(tag);
      if (className) element.className = className;
      if (text !== undefined && text !== null) element.textContent = String(text);
      return element;
    }

    function setAttr(element, name, value) {
      if (element && typeof element.setAttribute === "function") element.setAttribute(name, String(value));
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

    function addListener(element, type, handler) {
      if (element && typeof element.addEventListener === "function") element.addEventListener(type, handler);
    }

    function iconElement(documentRef, name, className) {
      const span = makeEl(documentRef, "span", className || "nife-projects-icon");
      span.innerHTML = ICONS[name] || ICONS.spark;
      setAttr(span, "aria-hidden", "true");
      return span;
    }

    function renderLine(documentRef, line, text, isSource) {
      if (!isSource) {
        line.textContent = text;
        return;
      }
      const spans = [];
      let offset = 0;
      for (const { kind, start, end } of NifeCore.lex(text).tokens) {
        if (kind === "ident" || kind === "eof" || !/^[a-z]/.test(kind)) continue;
        const tone = kind === "string" ? "string" : kind === "int" || kind === "float" ? "number" : "keyword";
        if (start > offset) spans.push(makeEl(documentRef, "span", null, text.slice(offset, start)));
        spans.push(makeEl(documentRef, "span", `nife-projects-${tone}`, text.slice(start, end)));
        offset = end;
      }
      if (offset < text.length) spans.push(makeEl(documentRef, "span", null, text.slice(offset)));
      replaceChildrenOf(line, spans);
    }

    function updatePreview(entry, name) {
      const { refs, document: documentRef, fileIndex } = entry;
      if (refs.previewName === name && refs.fileIndex === fileIndex) return;
      const { path, content } = renderPresetFiles(selectedId, name)[fileIndex];
      const rawLines = content.split("\n");
      if (rawLines.length > 1 && rawLines[rawLines.length - 1] === "") rawLines.pop();
      const lines = rawLines.map((text, index) => index < rawLines.length - 1 ? `${text}\n` : text);
      if (refs.fileIndex !== fileIndex || refs.lines.length !== lines.length) {
        refs.lines = [];
        refs.pre.scrollTop = refs.pre.scrollLeft = 0;
        refs.tabs.forEach((tab, index) => {
          setAttr(tab, "aria-selected", index === fileIndex);
          tab.tabIndex = index === fileIndex ? 0 : -1;
        });
        setAttr(refs.pre, "aria-label", path);
        setAttr(refs.pre, "aria-labelledby", `nife-project-tab-${fileIndex}`);
        refs.previewLines.textContent = `${lines.length} lines`;
        replaceChildrenOf(refs.previewCode, lines.map(() => makeEl(documentRef, "span", "nife-projects-line")));
      }
      lines.forEach((text, index) => {
        if (refs.lines[index] === text) return;
        renderLine(documentRef, refs.previewCode.children[index], text, path.endsWith(".nife"));
      });
      refs.lines = lines;
      refs.previewName = name;
      refs.fileIndex = fileIndex;
    }

    function updateEntryValidation(entry) {
      if (!entry || !entry.refs) return;
      const { refs } = entry;
      const validation = validateProjectName(projectName);
      const message = actionError || validationMessage();
      if (refs.validation) {
        refs.validation.textContent = message;
        refs.validation.classList.toggle("nife-projects-validation--visible", Boolean(message));
      }
      if (refs.destination) {
        const folder = validation.ok ? validation.folder : "";
        refs.destination.textContent = workspace()
          ? panelPath(api, workspace(), folder)
          : folder || "Choose a workspace folder";
      }
      if (refs.createButton) {
        refs.createButton.disabled = !creating && !success && !canCreate();
        setAttr(refs.createButton, "aria-disabled", creating || refs.createButton.disabled);
        refs.createButton.textContent = creating ? "Creating…" : success ? "Create Another" : "Create Project";
      }
      if (refs.nameInput) {
        refs.nameInput.readOnly = creating;
        setAttr(refs.nameInput, "aria-invalid", !validation.ok || folderExists);
      }
      refs.changeButton.disabled = creating;
      for (const card of refs.cards) card.disabled = creating;
      updatePreview(entry, validation.ok ? projectName : currentPreset().defaultName);
    }

    function refreshValidation() {
      for (const entry of roots) updateEntryValidation(entry);
    }

    function renderCard(documentRef, preset) {
      const button = makeEl(documentRef, "button", "nife-projects-card");
      button.type = "button";
      const selected = preset.id === selectedId;
      if (selected) button.className += " nife-projects-card--selected";
      setAttr(button, "data-preset", preset.id);
      setAttr(button, "aria-pressed", selected ? "true" : "false");
      const icon = iconElement(documentRef, preset.icon, "nife-projects-card-icon");
      const copy = makeEl(documentRef, "span", "nife-projects-card-copy");
      const title = makeEl(documentRef, "strong", "nife-projects-card-name", preset.name);
      const tagline = makeEl(documentRef, "span", "nife-projects-card-tagline", preset.tagline);
      appendAll(copy, [title, tagline]);
      const check = makeEl(documentRef, "span", "nife-projects-card-check");
      check.innerHTML = ICONS.check;
      setAttr(check, "aria-hidden", "true");
      appendAll(button, [icon, copy, check]);
      addListener(button, "click", () => selectPreset(preset.id));
      return button;
    }

    function renderDetail(documentRef, entry, preset) {
      const detail = makeEl(documentRef, "aside", "nife-projects-detail");
      setAttr(detail, "aria-label", "Preset details");
      const requirement = makeEl(documentRef, "p", "nife-projects-requirement", preset.debuggable === false
        ? `${preset.requires} Debugger unavailable for native calls; use Run (Ctrl+F5).`
        : preset.requires);
      const preview = makeEl(documentRef, "div", "nife-projects-preview");
      const previewHead = makeEl(documentRef, "div", "nife-projects-preview-head");
      const tabList = makeEl(documentRef, "div", "nife-projects-tabs");
      setAttr(tabList, "role", "tablist");
      setAttr(tabList, "aria-label", "Generated files");
      const tabs = ["src/main.nife", "README.md"].map((path, index) => {
        const tab = makeEl(documentRef, "button", "nife-projects-tab", path);
        tab.type = "button";
        setAttr(tab, "role", "tab");
        setAttr(tab, "data-role", path);
        setAttr(tab, "aria-controls", "nife-project-preview");
        tab.id = `nife-project-tab-${index}`;
        const select = (next) => {
          entry.fileIndex = next;
          updateEntryValidation(entry);
          tabs[next].focus();
        };
        addListener(tab, "click", () => select(index));
        addListener(tab, "keydown", (event) => {
          if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
          event.preventDefault();
          select(event.key === "Home" ? 0 : event.key === "End" ? 1 : 1 - index);
        });
        return tabList.appendChild(tab);
      });
      previewHead.appendChild(tabList);
      const previewLines = makeEl(documentRef, "span", "nife-projects-preview-lines");
      previewHead.appendChild(previewLines);
      const pre = makeEl(documentRef, "pre", "nife-projects-code");
      pre.id = "nife-project-preview";
      pre.tabIndex = 0;
      setAttr(pre, "role", "tabpanel");
      const code = makeEl(documentRef, "code");
      pre.appendChild(code);
      appendAll(preview, [previewHead, pre]);

      const form = makeEl(documentRef, "div", "nife-projects-form");
      const field = makeEl(documentRef, "label", "nife-projects-field");
      setAttr(field, "for", "nife-project-name");
      field.textContent = "Project name";
      const input = makeEl(documentRef, "input", "nife-projects-input");
      input.id = "nife-project-name";
      input.type = "text";
      input.value = projectName;
      input.placeholder = preset.defaultName;
      input.autocomplete = "off";
      input.spellcheck = false;
      setAttr(input, "aria-describedby", "nife-project-destination nife-project-validation");
      addListener(input, "input", () => setProjectName(input.value));
      addListener(input, "keydown", (event) => {
        if (event && event.key === "Enter") {
          if (event.preventDefault) event.preventDefault();
          if (creating) return;
          if (success) {
            resetSuccess();
            return;
          }
          if (canCreate()) void create();
        }
      });
      const destination = makeEl(documentRef, "div", "nife-projects-destination");
      destination.id = "nife-project-destination";
      const destinationLabel = makeEl(documentRef, "span", "nife-projects-destination-label", "Location");
      const destinationPath = makeEl(documentRef, "span", "nife-projects-destination-path", "");
      destinationPath.id = "nife-project-destination-path";
      appendAll(destination, [destinationLabel, destinationPath]);
      const validation = makeEl(documentRef, "div", "nife-projects-validation");
      validation.id = "nife-project-validation";
      setAttr(validation, "role", "alert");
      setAttr(validation, "aria-live", "polite");

      const createButton = makeEl(documentRef, "button", "nife-projects-create", success ? "Create Another" : "Create Project");
      createButton.type = "button";
      setAttr(createButton, "data-role", "create-project");
      addListener(createButton, "click", () => {
        if (success) {
          resetSuccess();
          return;
        }
        if (canCreate()) void create();
      });
      appendAll(form, [field, input, destination, validation, createButton]);
      if (success) detail.appendChild(renderSuccess(documentRef, entry, success));
      appendAll(detail, [form, requirement, preview]);
      entry.refs = {
        ...entry.refs,
        validation,
        destination: destinationPath,
        createButton,
        nameInput: input,
        previewCode: code,
        previewLines,
        pre,
        tabs,
      };
      return detail;
    }

    function renderSuccess(documentRef, entry, result) {
      const banner = makeEl(documentRef, "section", "nife-projects-success");
      setAttr(banner, "role", "status");
      setAttr(banner, "aria-live", "polite");
      const icon = iconElement(documentRef, "check", "nife-projects-success-icon");
      const copy = makeEl(documentRef, "div", "nife-projects-success-copy");
      copy.appendChild(makeEl(documentRef, "strong", null, `${result.preset.name} created in ${result.folder}`));
      copy.appendChild(makeEl(documentRef, "span", null, `Opened ${result.mainPath}.`));
      const actions = makeEl(documentRef, "div", "nife-projects-success-actions");
      const successActions = [["Build", "onBuild", "success-build"], ["Run", "onRun", "success-run"], ["Debug", "onDebug", "success-debug"]];
      if (result.preset.id === "neat-ui" && typeof opts.onOpenUiEditor === "function") {
        successActions.unshift(["Open UI Editor", "onOpenUiEditor", "success-ui-editor"]);
      }
      for (const [label, key, role] of successActions) {
        if (typeof opts[key] !== "function") continue;
        if (key === "onDebug" && result.preset.debuggable === false) continue;
        const button = makeEl(documentRef, "button", "nife-projects-secondary", label);
        button.type = "button";
        setAttr(button, "data-role", role);
        addListener(button, "click", () => invokeCallback(key));
        actions.appendChild(button);
      }
      appendAll(banner, [icon, copy, actions]);
      return banner;
    }

    function renderRoot(entry) {
      if (disposed) return;
      const documentRef = entry.document;
      const preset = currentPreset();
      const hasWorkspace = Boolean(workspace());
      const root = makeEl(documentRef, "div", "nife-projects-root");
      setAttr(root, "data-role", "nife-projects-root");
      entry.refs = {};

      const hero = makeEl(documentRef, "header", "nife-projects-hero");
      const heroCopy = makeEl(documentRef, "div", "nife-projects-hero-copy");
      heroCopy.appendChild(iconElement(documentRef, "folder"));
      heroCopy.appendChild(makeEl(documentRef, "h1", "nife-projects-title", PANEL_TITLE));
      const location = makeEl(documentRef, "div", "nife-projects-workspace");
      const pathEl = makeEl(documentRef, "div", "nife-projects-workspace-path", hasWorkspace ? workspace() : "No folder open");
      pathEl.title = hasWorkspace ? workspace() : "No workspace folder is open";
      location.appendChild(pathEl);
      const changeButton = makeEl(documentRef, "button", "nife-projects-secondary", hasWorkspace ? "Change folder" : "Open folder");
      changeButton.type = "button";
      entry.refs.changeButton = changeButton;
      setAttr(changeButton, "data-role", "change-folder");
      addListener(changeButton, "click", () => void chooseFolder());
      location.appendChild(changeButton);
      appendAll(hero, [heroCopy, location]);

      const layout = makeEl(documentRef, "div", "nife-projects-layout");
      const catalog = makeEl(documentRef, "section", "nife-projects-catalog");
      setAttr(catalog, "aria-label", "Project presets");
      const catalogHead = makeEl(documentRef, "h2", "nife-projects-section-title", "Presets");
      const grid = makeEl(documentRef, "div", "nife-projects-grid");
      for (const item of PRESETS) {
        grid.appendChild(renderCard(documentRef, item));
      }
      appendAll(catalog, [catalogHead, grid]);
      entry.refs.cards = grid.children;

      const detail = renderDetail(documentRef, entry, preset);
      appendAll(layout, [catalog, detail]);
      appendAll(root, [hero, layout]);
      updateEntryValidation(entry);
      const focusState = captureFocusState(entry);
      replaceChildrenOf(entry.root, [root]);
      entry.currentRoot = root;
      restoreFocus(entry, focusState);
    }

    function containsNode(root, node) {
      if (!root || !node) return false;
      if (root === node) return true;
      let current = node.parentNode;
      while (current) {
        if (current === root) return true;
        current = current.parentNode;
      }
      return false;
    }

    function captureFocusState(entry) {
      const active = entry && entry.document ? entry.document.activeElement : null;
      if (!active || !entry.currentRoot || !containsNode(entry.currentRoot, active)) return null;
      let key = null;
      if (typeof active.getAttribute === "function") {
        const preset = active.getAttribute("data-preset");
        if (preset) key = `preset:${preset}`;
        else {
          const role = active.getAttribute("data-role");
          if (role) key = `role:${role}`;
        }
      }
      if (!key && active.id) key = `id:${active.id}`;
      if (!key) return null;
      const hasSelection = typeof active.selectionStart === "number";
      return {
        key,
        selectionStart: hasSelection ? active.selectionStart : null,
        selectionEnd: hasSelection ? active.selectionEnd : null,
        selectionDirection: hasSelection ? active.selectionDirection : null,
      };
    }

    function findFocusTarget(root, key) {
      if (!root || !key) return null;
      const split = key.indexOf(":");
      const kind = key.slice(0, split);
      const value = key.slice(split + 1);
      const matches = (node) => {
        if (!node) return false;
        if (kind === "preset") return typeof node.getAttribute === "function" && node.getAttribute("data-preset") === value;
        if (kind === "role") return typeof node.getAttribute === "function" && node.getAttribute("data-role") === value;
        if (kind === "id") return node.id === value;
        return false;
      };
      const walk = (node) => {
        if (matches(node)) return node;
        for (const child of node.children || []) {
          const found = walk(child);
          if (found) return found;
        }
        return null;
      };
      return walk(root);
    }

    function restoreFocus(entry, focusState) {
      if (!focusState || !focusState.key || !entry.currentRoot) return;
      const target = findFocusTarget(entry.currentRoot, focusState.key);
      if (!target || target.disabled || typeof target.focus !== "function") return;
      try {
        target.focus();
      } catch {
        // Focus restoration is best-effort.
      }
      if (focusState.selectionStart !== null && typeof target.setSelectionRange === "function") {
        try {
          target.setSelectionRange(
            focusState.selectionStart,
            focusState.selectionEnd === null ? focusState.selectionStart : focusState.selectionEnd,
            focusState.selectionDirection || "none",
          );
        } catch {
          // Selection restoration is best-effort.
        }
      }
    }

    function renderRoots() {
      if (disposed) return;
      for (const entry of roots) renderRoot(entry);
    }


    function mount(container) {
      const ownerDocument = container && container.ownerDocument ? container.ownerDocument : (typeof document !== "undefined" ? document : null);
      if (!ownerDocument || typeof ownerDocument.createElement !== "function") {
        throw new Error("Nife project panel requires a DOM container.");
      }
      const entry = {
        container,
        document: ownerDocument,
        root: makeEl(ownerDocument, "div", "nife-projects arc-plugin-scroll"),
        fileIndex: 0,
        currentRoot: null,
        refs: {},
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
    }

    if (api && api.ui && typeof api.ui.registerPanel === "function") {
      try {
        api.ui.registerPanel({ id: PANEL_ID, title: PANEL_TITLE, mount });
      } catch {
        // Panel registration failures are isolated.
      }
    }
    if (api && api.events && typeof api.events.on === "function") {
      try {
        offWorkspaceChanged = api.events.on("workspace:changed", () => {
          if (disposed) return;
          success = null;
          actionError = "";
          folderExists = false;
          renderRoots();
          scheduleFolderCheck();
        });
      } catch {
        offWorkspaceChanged = null;
      }
    }

    void checkFolderExists();

    function dispose() {
      if (disposed) return;
      disposed = true;
      folderCheckSeq += 1;
      for (const entry of [...roots]) {
        try {
          entry.cleanup();
        } catch {
          // Ignore.
        }
      }
      roots.clear();
      if (offWorkspaceChanged) {
        try {
          offWorkspaceChanged();
        } catch {
          // Ignore.
        }
        offWorkspaceChanged = null;
      }
    }

    return {
      openPanel,
      selectPreset,
      setProjectName,
      create,
      resetSuccess,
      getState: stateSnapshot,
      checkFolderExists,
      refresh: renderRoots,
      dispose,
      mount,
    };
  }

  return {
    PANEL_ID,
    PANEL_TITLE,
    PRESETS,
    ICONS,
    getPreset,
    slugifyProjectName,
    projectDisplayName,
    projectNamespace,
    validateProjectName,
    renderPresetFiles,
    createProject,
    createController,
  };
})();
