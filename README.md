# Pixy — High-Performance Photo Editor & Instagram Framer

Built with **Tauri v2**, **Svelte 5**, **TypeScript**, **Tailwind CSS**, **WebGL2**, and **Rust** (`fast_image_resize` SIMD + `rayon` multi-threading).

## Performance Architecture

- **60–120fps Interactive Editing (WebGL2)**: Uploaded once to a GPU texture; every slider drag updates shader uniforms and draws a single fullscreen pass (including a 2-pass ping-pong Gaussian blur FBO for Instagram blurred backdrops).
- **Zero-Base64 Native IPC**: Rust decodes full-res photos with EXIF auto-orientation, caches them in memory, and streams binary preview bytes via Tauri v2 `ipc::Response`.
- **Full-Resolution Multi-Core Rust Export**: Uses SIMD Lanczos3 resampling (`fast_image_resize`) and parallel pixel processing (`rayon`) matching the WebGL2 color pipeline 1:1.
- **Instant Web Fallback**: Also runs directly in the browser (`npm run dev`) with GPU WebGL2 full-resolution export.

## Development

### Run Frontend Preview Immediately (Node.js only)
```powershell
npm install
npm run dev
```
Open `http://localhost:1420` (click **Try Sample Set** or drop photos directly onto the window).

### Run Native Tauri Desktop App (requires Rust + MSVC Build Tools)
If Rust / Visual Studio C++ Build Tools are not installed yet on Windows:
```powershell
winget install Rustlang.Rustup
winget install Microsoft.VisualStudio.2022.BuildTools --override "--wait --quiet --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended"
```
Then restart your terminal and run:
```powershell
npm run tauri dev
```
Build a release installer:
```powershell
npm run tauri build
```

## Keyboard Shortcuts

| Shortcut | Action |
| --- | --- |
| `Ctrl+O` | Open photos |
| `Ctrl+E` | Export current photo |
| `←` / `→` | Previous / Next photo in queue |
| `C` | Toggle interactive crop box |
| `Hold \` | Compare original colors |
| `0` | Fit canvas to viewport |
| `Ctrl+Z` / `Ctrl+Shift+Z` | Undo / Redo |
| `Ctrl+Shift+C` / `Ctrl+Shift+V` | Copy / Paste edits |
