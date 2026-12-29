<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/banner-dark.png">
    <source media="(prefers-color-scheme: light)" srcset="assets/banner-light.png">
    <img src="assets/banner-dark.png" alt="Nife + Arc" width="100%">
  </picture>
</p>

# Arc Nife

Write, format, build, run, and debug [Nife](https://github.com/DauphinDM/nife) programs in [Arc](https://github.com/TibeDev/arc-editor). The plugin adds syntax highlighting, source formatting, completion, hover docs, signature help, go-to-definition, workspace symbols, compiler diagnostics, and a drag-and-drop Neat XML/CSS UI editor for `.nife` files.

## Quick start

1. [Download the plugin ZIP](https://github.com/DauphinDM/arc-nife/archive/refs/heads/main.zip). In the **Plugins** panel header, select the upload icon (**Import plugin ZIP**), choose the archive, and confirm. The plugin is prebuilt. No extraction or build is needed.
2. Install the [Nife compiler and libraries](https://github.com/DauphinDM/nife#readme) separately. Open a workspace folder in Arc. If `nifec` isn't in the workspace or on `PATH`, set `compilerPath` under **Settings → Plugins → Nife**.
3. Open a `.nife` file with a `Main` function, or run **Nife: New Project…** from the command palette and pick a preset: **Neat UI App**, **Console App**, **Data Tool**, or **Blank App**.
4. Press `Ctrl+Shift+B` to build or `Ctrl+F5` to build and run. Look for stdout and stderr in the **Nife** output channel. For keyboard input, choose **Nife: Run in Terminal**.
5. Press `Shift+Alt+F` (or run **Nife: Format Document**) to format the active `.nife` file. Enable `formatOnSave` to format automatically when saving.

## Create a project

Run **Nife: New Project…** from the command palette, or select the **New Nife project** toolbar icon. Pick a preset, enter a project name, and select a file to preview it as you type. Check the destination before creating the project.

![New Nife Project with the preset picker, project name, destination, and live file preview](assets/new-project.png)

Arc creates a new folder in the workspace and opens `src/main.nife`. It won't overwrite an existing project.

| Preset | Starting point | Requirements |
| --- | --- | --- |
| Neat UI App | Native XML + CSS desktop UI with sidebar, widgets, cards, and live Neat UI Editor support | Nife's native `Neat` runtime (GTK3 on Linux / Win32 on Windows) |
| Console App | Typed CLI with `greet`, `sum`, and `help` commands using payload enums, `Result`, and `match` | Standard library and `Result` |
| Data Tool | JSON validation and raw top-level value lookup with `Json` and `Result` | Standard library, `Json`, and `Result` |
| Blank App | Minimal `Main` with a compile-time constant | Standard library |

### Try the Neat UI App

Create a **Neat UI App** project, then run it with `Ctrl+F5`. The starter opens a native window with an XML/CSS sidebar, widgets, and cards. Use **Nife: Open UI Editor** (or the toolbar button that appears once a UI app is detected) to edit the layout visually; saved changes appear on the next Build or Run. Edit `src/app.ui.xml` and `src/app.ui.css` directly if you prefer.

Neat renders natively from `src/app.ui.xml` and `src/app.ui.css`; it does not use WebFrame (a separate Nife library), needs no asset pack, and generates no runtime asset. Nothing needs to be rebuilt before Build or Run.

## Build a UI with the Neat editor

The editor is optional and does not change existing Nife projects. Arc detects UI apps in the workspace by their `<folder>/src/app.ui.xml` layout:

- **Existing UI app detected:** the **Nife UI Editor** toolbar icon appears and opens the detected project automatically with its XML, CSS, and live preview loaded. Workspace folders and `app.ui.xml` changes are rescanned automatically.
- **No UI app detected:** no separate UI Editor toolbar button is added. Use **Nife: New Project…** and choose the **Neat UI App** preset; **Nife: Open UI Editor** also routes there. After creating the project, use **Open UI Editor** in the success banner or click the newly added toolbar button.

Editor features:

- **Preview-first layout:** the live preview is the full-height center canvas; Elements, Layers, and Inspector live in side panels. Open **Layout** in the header to move any panel between the left and right sidebars or reorder panels within a sidebar.
- Drag elements from the palette into the **live preview** or reorder them in the Layers panel, or click a palette item to add it inside the selected container. Click elements inside the live preview to select them in the inspector. Supported layout containers are row, column, grid, panel, card, and scroll; text elements are heading, text, label, and badge; controls are button, input, text area, checkbox, select, slider, and progress; media includes image, divider, spacer, and an optional embed (`<webview>`/`<webframe>`).
- Select any node to edit its attributes, text, and CSS classes. Reorder with drag-and-drop or the Up/Down buttons, duplicate or remove nodes, and edit app CSS in the inspector. The live preview updates after edits.
- Scale the live preview through the device preset dropdown: **App canvas**, desktop/laptop resolutions, tablet portrait/landscape, and phone portrait/landscape presets show their aspect ratio and resolution. The preview scales to fit the pane while preserving aspect ratio. Device presets are data-driven, leaving room for future iPhone and Android specific device groups.
- A `<webview>`/`<webframe>` element embeds an online page (or local asset path) in a sandboxed iframe with `referrerpolicy="no-referrer"` and an optional title/reload bar. Add it more than once to place several independent sites in one native Neat app; each gets its own frame name and loaded event. It requires the platform WebView when used: WebKitGTK 4.1 on Linux or WebView2 on Windows. The Neat UI App preset does not include one.
- Enter or confirm the project folder (for example `apps/dashboard`) in the header. **Save** writes `src/app.ui.xml` and `src/app.ui.css` only; it creates no `ui/` files and no runtime asset. **Create App** also writes `src/main.nife` using `Neat.Run` with the markup and stylesheet paths, adds a README when one does not exist, refreshes the workspace, and opens the main file.

Build and run the app with the normal Nife commands. The Neat UI App preset uses Nife's native `Neat` runtime and reads `src/app.ui.xml` and `src/app.ui.css` directly, so no generated runtime asset or build step sits between the editor and the app.

**Editor limits:** the editor validates safe relative image paths and references local image paths for the native runtime, but does not import binary assets from the workspace yet.

## Format code

Run **Nife: Format Document** or press `Shift+Alt+F` to format the active `.nife` file. Formatting is deterministic and idempotent: it uses 4-space indentation, normalizes braces, blanks, and spacing, keeps expression-bodied `=>` functions on one line, and formats blocks, enums, structs, interfaces, impls, and matches. String literals and comments are preserved, and unbalanced braces, strings, or block comments leave the source untouched. Enable `formatOnSave` under **Settings → Plugins → Nife** to format after saving.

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
| Nife: Format Document | `Shift+Alt+F` |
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
| `formatOnSave` | Format `.nife` files on save. Disabled by default. |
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
