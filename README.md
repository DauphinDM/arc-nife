<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/banner-dark.png">
    <source media="(prefers-color-scheme: light)" srcset="assets/banner-light.png">
    <img src="assets/banner-dark.png" alt="Nife + Arc" width="100%">
  </picture>
</p>

# Arc Nife

Write, build, run, and debug [Nife](https://github.com/DauphinDM/nife) programs in [Arc](https://github.com/TibeDev/arc-editor). The plugin adds syntax highlighting, completion, hover docs, signature help, go-to-definition, workspace symbols, and compiler diagnostics for `.nife` files.

## Quick start

1. [Download the plugin ZIP](https://github.com/DauphinDM/arc-nife/archive/refs/heads/main.zip). In the **Plugins** panel header, select the upload icon (**Import plugin ZIP**), choose the archive, and confirm. The plugin is prebuilt. No extraction or build is needed.
2. Install the [Nife compiler and libraries](https://github.com/DauphinDM/nife#readme) separately. Open a workspace folder in Arc. If `nifec` isn't in the workspace or on `PATH`, set `compilerPath` under **Settings → Plugins → Nife**.
3. Open a `.nife` file with a `Main` function, or run **Nife: New Project…** from the command palette and create a **Console App**.
4. Press `Ctrl+Shift+B` to build or `Ctrl+F5` to build and run. Look for stdout and stderr in the **Nife** output channel. For keyboard input, choose **Nife: Run in Terminal**.

## Create a project

Run **Nife: New Project…** from the command palette, or select the **New Nife project** toolbar icon. Pick a preset, enter a project name, and select a file to preview it as you type. Check the destination before creating the project.

![New Nife Project with the preset picker, project name, destination, and live file preview](assets/new-project.png)

Arc creates a new folder in the workspace with `src/main.nife` and `README.md`, then opens the main file. It won't overwrite an existing project.

| Preset | Starting point | Requirements |
| --- | --- | --- |
| Console App | Command-line greeting with arguments and usage text | Standard library |
| UI/UX App | Pulse, a keyboard-controlled developer activity dashboard | SDL2 at runtime |
| Canvas App | Procedural noise artwork saved as a BMP | Standard library |
| Data Tool | JSON validation and top-level key lookup | Standard library and `Json` |
| Blank App | Minimal `Main` function | Standard library |

### Try the UI/UX App

Press `Ctrl+F5` to run Pulse, a sample developer activity dashboard. Use `↑` and `↓` or `1`–`5` to choose a metric. Press `Enter` or `Space` to switch between this week and last week and `Esc` to quit.

![Pulse developer activity dashboard with labeled navigation, weekly metrics, and a daily bar chart](assets/ui-app.png)

For a headless check, choose **Nife: Run Active File with Arguments…** and enter `--test`. The preset omits the **Debug** action because the interpreter can't execute native SDL2 calls.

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
