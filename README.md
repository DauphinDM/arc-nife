<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/banner-dark.png">
    <source media="(prefers-color-scheme: light)" srcset="assets/banner-light.png">
    <img src="assets/banner-dark.png" alt="Nife + Arc" width="100%">
  </picture>
</p>

# Arc Nife

Nife language support for [Arc](https://github.com/TibeDev/arc-editor): syntax highlighting, IntelliSense, compiler diagnostics, project presets, build/run, and a source-level debugger.

## Features

- `.nife` syntax highlighting, bracket matching, comments, auto-closing pairs.
- Completion with keywords, snippets, builtins, locals, and workspace functions (including namespace members after `.`).
- Hover documentation, go-to-definition, signature help, document/workspace symbols, and code folding.
- **Nife: New Project…** opens the **New Nife Project** screen in the toolbar/command palette. Pick a preset, name the project, preview the code, and create it inside the current workspace.
- **Nife: Build** (`Ctrl+Shift+B`) compiles the active file with `nifec` to `build/nife/<stem>`.
- **Nife: Run** (`Ctrl+F5`) runs the compiled program and streams stdout/stderr to the **Nife** output channel. **Run Active File with Arguments…** prompts for command-line arguments.
- **Nife: Run in Terminal** runs the compiled program in a new Arc terminal for interactive programs.
- Compiler errors are parsed into editor diagnostics and shown on save/build.
- **Nife: Start Debugging** (`F5`) opens the Nife Debugger panel with breakpoints, stepping, call stack, locals, watches, and a debug console.
- Settings under **Settings → Plugins → Nife**: compiler path, library path, target, output directory, program arguments, diagnose on save, stop on entry.

## Screenshots

| New Nife Project | Nife Debugger |
| --- | --- |
| ![New Nife Project screen](assets/new-project.png) | ![Nife Debugger paused at a breakpoint](assets/debugger.png) |

![Nife UI/UX preset app running](assets/ui-app.png)

## Install

Arc accepts a plugin folder containing `plugin.json`, `main.js`, and its icon.

1. Clone or download this repository:
   ```sh
   git clone https://github.com/DauphinDM/arc-nife.git
   cd arc-nife
   ```
2. Build the bundled plugin: `node scripts/build.mjs` (or `npm run build`).
3. In Arc open **Plugins → Install from folder** and choose `plugin/`.
4. Open a workspace containing `.nife` files (for example the Nife repository) and open a `.nife` file.

The Nife plugin reads `build/nifec` or `nifec` from the workspace or `PATH`. In the Nife repository, build the compiler first (`cmake --build build -j`). For a standalone project, install/configure the compiler and libraries, or keep `lib/` in the workspace.

## New Project presets

Open **New Nife** on the toolbar or run **Nife: New Project…** from the command palette. The screen creates a folder in the current workspace (never overwriting existing files) with `src/main.nife` and `README.md`, then opens the main file and offers Build / Run / Debug actions (the UI/UX App omits Debug because its native SDL2 calls are not supported by the interpreter debugger).

| Preset | What you get | Requirements |
| --- | --- | --- |
| Console App | Arguments, usage text, and a small CLI greeting | Standard library only |
| UI/UX App | Interactive software-rendered desktop dashboard with keyboard navigation and `--test` headless verification; use Run (`Ctrl+F5`) | SDL2 at runtime |
| Canvas App | Procedural noise artwork rendered to a BMP file | Standard library only |
| Data Tool | JSON validation and top-level key lookup CLI | Standard library + `Json` |
| Blank App | Minimal `Main` starter | Standard library only |

## Commands and shortcuts

| Command | Shortcut | Action |
| --- | --- | --- |
| Nife: New Project… | | Open the preset picker to create a project |
| Nife: Build Active File | `Ctrl+Shift+B` | Compile active `.nife` file |
| Nife: Run Active File | `Ctrl+F5` | Compile and run, capturing output |
| Nife: Run Active File with Arguments… | | Prompt for arguments, compile, and run |
| Nife: Run in Terminal | | Compile and launch in an Arc terminal |
| Nife: Start Debugging / Continue | `F5` | Start interpreter debug session, or continue |
| Nife: Step Over | `F10` | Step over the next call |
| Nife: Step Into | `F11` | Start debugging at entry or step into the next call |
| Nife: Step Out | `Shift+F11` | Run until the current function returns |
| Nife: Pause | | Pause a running debug session |
| Nife: Stop Debugging | `Shift+F5` | Stop the debug session |
| Nife: Restart Debugging | `Ctrl+Shift+F5` | Restart the debug session |
| Nife: Toggle Breakpoint | `F9` | Toggle a breakpoint on the cursor line |
| Nife: Open Debugger | | Open the Nife Debugger panel |
| Nife: Select Target | | Choose `auto`, `linux-x64`, or `windows-x64` |

Breakpoints are toggled with `F9` or from the Debugger panel; they are stored per workspace.

## Debugger

Compiled Nife binaries have no DWARF line tables, so the debugger interprets Nife source directly. That gives real source-level breakpoints, stepping, call stacks, locals, watches, and expression evaluation for the core language and pure-Nife libraries.

Limits of the debugger:

- Native `extern` calls (`Window`, `OpenGL`, `Vulkan`, SDL/GLX/ioctl-backed code, or your own `extern` declarations) cannot execute in the interpreter. Use **Run** for those programs.
- `Console.Read` is not interactive in the debugger.
- `File.Read`/`File.Write` are limited to workspace-relative paths.
- If a library source is unavailable in the workspace `lib` directory, the plugin reads it from the configured `libraryPath` or the compiler's `share/nife/lib` directory.

The Debugger panel shows the call stack, current-frame locals, editable watch expressions, breakpoint list, and a console where you can type read-only Nife expressions (for example `i + 1` or `Buffer.Length(in data)`) while paused.

## Development

```sh
node scripts/build.mjs          # regenerate plugin/main.js from src/*.js
node scripts/build.mjs --check  # verify plugin/main.js is current
node --test tests/*.test.mjs    # run parser, interpreter, language, debugger, integration tests
```

Source files are concatenated by `scripts/build.mjs`; edit `src/*.js`, never `plugin/main.js` directly. Installable files live in `plugin/` (`plugin.json`, `main.js`, `icon.png`).

Tests use the Nife checkout at `../nife` when available (`NIFE_REPO` overrides it) to run parser coverage, builtin parity against `build/nifec`, and build tests.
