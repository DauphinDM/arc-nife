<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/banner-dark.png">
    <source media="(prefers-color-scheme: light)" srcset="assets/banner-light.png">
    <img src="assets/banner-dark.png" alt="Nife + Arc" width="100%">
  </picture>
</p>

# Arc Nife

Write, build, run, and debug [Nife](https://github.com/DauphinDM/nife) programs in [Arc](https://github.com/TibeDev/arc-editor). The plugin adds syntax highlighting, completion, hover docs, signature help, go-to-definition, workspace symbols, compiler diagnostics, and a drag-and-drop Neat XML/CSS UI editor for `.nife` files.

## Quick start

1. [Download the plugin ZIP](https://github.com/DauphinDM/arc-nife/archive/refs/heads/main.zip). In the **Plugins** panel header, select the upload icon (**Import plugin ZIP**), choose the archive, and confirm. The plugin is prebuilt. No extraction or build is needed.
2. Install the [Nife compiler and libraries](https://github.com/DauphinDM/nife#readme) separately. Open a workspace folder in Arc. If `nifec` isn't in the workspace or on `PATH`, set `compilerPath` under **Settings → Plugins → Nife**.
3. Open a `.nife` file with a `Main` function, or run **Nife: New Project…** from the command palette and create a **Neat UI App**, **WebFrame App**, or **Console App**.
4. Press `Ctrl+Shift+B` to build or `Ctrl+F5` to build and run. Look for stdout and stderr in the **Nife** output channel. For keyboard input, choose **Nife: Run in Terminal**.

## Create a project

Run **Nife: New Project…** from the command palette, or select the **New Nife project** toolbar icon. Pick a preset, enter a project name, and select a file to preview it as you type. Check the destination before creating the project.

![New Nife Project with the preset picker, project name, destination, and live file preview](assets/new-project.png)

Arc creates a new folder in the workspace and opens `src/main.nife`. It won't overwrite an existing project.

| Preset | Starting point | Requirements |
| --- | --- | --- |
| Neat UI App | Modern XML + CSS desktop UI with an embedded WebFrame page and live Neat UI Editor support | `Neat` library and WebFrame helper |
| WebFrame App | Native WebFrame shell wrapping an online site with local chrome and reload action | WebFrame helper |
| Console App | Typed CLI with `greet`, `sum`, and `help` commands using payload enums, `Result`, and `match` | Standard library and `Result` |
| Data Tool | JSON validation and raw top-level value lookup with `Json` and `Result` | Standard library, `Json`, and `Result` |
| Blank App | Minimal `Main` with a compile-time constant | Standard library |

### What is the generated `.nwap` pack?

A `.nwap` file is a **Nife WebFrame asset pack** (NWPK v1 container): a read-only archive holding compiled web assets such as `index.html`, `app.css`, `app.js`, and the `neat-frames.json` option marker. It is not an executable and not Nife bytecode. WebFrame maps the pack and serves its files through the private `nife://app/` scheme, so apps need no local HTTP server and no loose web files at runtime.

**Neat UI App:** `src/main.nife` references only your markup and stylesheet:

```nife
using Neat;

public i32 Main() {
    return Neat.Run("My App", 1120, 720, "my-app/src/app.ui.xml", "my-app/src/app.ui.css");
}
```

Arc compiles those two files into the generated sidecar pack **`src/app.ui.nwap`** beside the markup before every Build and Run; the Neat UI Editor refreshes it on Save. The preset ships the sidecar prebuilt so the compiled binary also runs directly. You never reference the pack in Nife source. To rebuild it outside Arc, run `python3 /path/to/nife/tools/neat/neat.py build src/app.ui.xml --css src/app.ui.css -o ui --pack src/app.ui.nwap`.

**WebFrame App:** direct `WebFrame` projects have no XML/CSS compiler layer, so their `src/main.nife` calls `WebFrame.Run(..., "app.nwap")` against the pack built from `webframe.json` and `web/`. Rebuild that pack from the project folder with `nifeweb-pack pack . -o app.nwap`.

### Try the Neat UI App

Create a **Neat UI App** project, then run it with `Ctrl+F5`. The starter opens a native window with an XML/CSS sidebar and an embedded WebFrame website. Use **Nife: Open UI Editor** (or the toolbar button that appears once a UI app is detected) to edit the layout visually. Edit `src/app.ui.xml` and `src/app.ui.css`; Arc rebuilds the generated runtime asset from them automatically.

## Build a UI with the Neat editor

The editor is optional and does not change existing Nife projects. Arc detects UI apps in the workspace by their `<folder>/src/app.ui.xml` layout:

- **Existing UI app detected:** the **Nife UI Editor** toolbar icon appears and opens the detected project automatically with its XML, CSS, and live preview loaded. Workspace folders and `app.ui.xml` changes are rescanned automatically.
- **No UI app detected:** no separate UI Editor toolbar button is added. Use **Nife: New Project…** and choose the **Neat UI App** preset; **Nife: Open UI Editor** also routes there. After creating the project, use **Open UI Editor** in the success banner or click the newly added toolbar button.

Editor features:

- **Preview-first layout:** the live preview is the full-height center canvas; Elements, Layers, and Inspector live in side panels. Open **Layout** in the header to move any panel between the left and right sidebars or reorder panels within a sidebar.
- Drag elements from the palette into the **live preview** or reorder them in the Layers panel, or click a palette item to add it inside the selected container. Click elements inside the live preview to select them in the inspector. Supported layout containers are row, column, grid, panel, card, and scroll; text elements are heading, text, label, and badge; controls are button, input, text area, checkbox, select, slider, and progress; media includes image, divider, spacer, and **WebFrame** (`webview`/`webframe`).
- Select any node to edit its attributes, text, and CSS classes. Reorder with drag-and-drop or the Up/Down buttons, duplicate or remove nodes, and edit app CSS in the inspector. The live preview updates after edits.
- Scale the live preview through the device preset dropdown: **App canvas**, desktop/laptop resolutions, tablet portrait/landscape, and phone portrait/landscape presets show their aspect ratio and resolution. The preview scales to fit the pane while preserving aspect ratio. Device presets are data-driven, leaving room for future iPhone and Android specific device groups.
- A **WebFrame** element embeds an online page (or local asset path) in a sandboxed iframe with `referrerpolicy="no-referrer"` and an optional title/reload bar. Add it more than once to place several independent sites in one native Neat app; each gets its own frame name and loaded event.
- Enter or confirm the project folder (for example `apps/dashboard`) in the header. **Save** writes `src/app.ui.xml`, `src/app.ui.css`, generated `ui/webframe.json`, `ui/web/{index.html,app.css,app.js,neat-frames.json}`, and the generated sidecar `src/app.ui.nwap`. **Create App** also writes `src/main.nife` using `Neat.Run` with only the markup and stylesheet paths, adds a README when one does not exist, refreshes the workspace, and opens the main file.

Build and run the generated app with the normal Nife commands once the Nife compiler/toolchain includes the optional `Neat` library and WebFrame helper. Before every Build or Run, Arc compiles the markup and stylesheet pairs referenced by `Neat.Run`/`Neat.Open` into their sidecar packs (`src/app.ui.xml` -> `src/app.ui.nwap`). The generated pack contains the compiled HTML/CSS/JS and the `neat-frames.json` marker that opts the WebFrame helper into remote iframe loading while keeping parent `connect-src` and other WebFrame protections strict.

**Editor limits:** the Arc packer includes the generated UI files only. To bundle local images (`<image src="assets/...">`), copy them into the UI project with the Nife CLI `python3 tools/neat/neat.py build ... --assets assets --pack src/app.ui.nwap` or run `nifeweb-pack pack ui -o src/app.ui.nwap` after copying files into `ui/web/`. The editor validates safe relative image paths but does not import binary assets from the workspace yet.

## Debug a program

Place the cursor on an executable line and press `F9` to set a breakpoint. Press `F5` to start, or `F11` to pause at entry. Arc saves breakpoints per workspace.

![Nife Debugger paused with source context, call stack, locals, watches, and console](assets/debugger.png)

While paused, select a stack frame to inspect its locals and see the matching source when available. Add a watch or enter a read-only expression such as `i + 1` in the console. Use the toolbar to step through calls, continue, restart, or stop.

**Debugger limits:** Nife binaries lack DWARF line tables, so the debugger interprets source rather than stepping through the compiled binary. It supports the core language and pure-Nife libraries.

- Use **Run** for native `extern` calls, including `Window`, `OpenGL`, `Vulkan`, and code backed by SDL, GLX, or ioctl.
- `Console.Read` isn't interactive in the debugger. Use **Run in Terminal** for input.
- `File.Read` and `File.Write` accept only workspace-relative paths in the debugger.

## Commands and shortcuts

Search for `Nife:` in the command palette. Commands without a default shortcut are marked with a dash.

| Command | Shortcut |
| --- | --- |
| Nife: New Project… | — |
| Nife: Build Active File | `Ctrl+Shift+B` |
| Nife: Run Active File | `Ctrl+F5` |
| Nife: Run Active File with Arguments… | — |
| Nife: Run in Terminal | — |
| Nife: Stop Running Program | — |
| Nife: Select Target… | — |
| Nife: Open UI Editor | — |
| Nife: Open Debugger | — |
| Nife: Toggle Breakpoint | `F9` |
| Nife: Start Debugging / Continue | `F5` |
| Nife: Pause | — |
| Nife: Step Over | `F10` |
| Nife: Step Into | `F11` |
| Nife: Step Out | `Shift+F11` |
| Nife: Stop Debugging | `Shift+F5` |
| Nife: Restart Debugging | `Ctrl+Shift+F5` |

## Compiler and settings

Open **Settings → Plugins → Nife**. Both `compilerPath` and `libraryPath` accept absolute or workspace-relative paths.

| Setting | Default behavior |
| --- | --- |
| `compilerPath` | Search the workspace for `nifec` in `build/`, `build/Release/`, `build/bin/`, then the workspace root. Search `PATH` last. On Windows, try all workspace locations for `nifec.exe` before `nifec`, then check `PATH` in the same name order. |
| `libraryPath` | Builds use the workspace `lib/` if present, otherwise the compiler default. Set this to override both. |
| `target` | `auto` selects `windows-x64` on Windows and `linux-x64` elsewhere. You can also select either target explicitly. |
| `outputDirectory` | Write binaries to `build/nife/<stem>` (`.exe` for Windows). The directory must be workspace-relative. |
| `programArgs` | No arguments on Run. |
| `diagnoseOnSave` | Compile on save and update diagnostics. Enabled by default. |
| `stopOnEntry` | Pause at `Main` when debugging. Disabled by default. |

The debugger looks for modules in the workspace index first, then checks `libraryPath`, workspace `lib/`, and `share/nife/lib` locations near the compiler.

<details>
<summary>Develop the plugin</summary>

```sh
git clone https://github.com/DauphinDM/arc-nife.git
cd arc-nife
node scripts/build.mjs          # regenerate plugin modules and stylesheets (or use npm run build)
node scripts/build.mjs --check  # check that generated outputs match the source
npm test                        # build and run the test suite
```

Edit `src/*.js` and `src/*.css`, not the generated files under `plugin/`. The build emits `main.js`, one JavaScript module per source file, and separate CSS files. To import a local build, zip the contents of `plugin/` (including all generated JavaScript and CSS files) and import that archive in Arc.

Integration tests look for a Nife checkout at `../nife` or `NIFE_REPO`. For compiler tests, build `build/nifec` in that checkout with `cmake -S . -B build -DCMAKE_BUILD_TYPE=Release` followed by `cmake --build build -j`.

</details>
