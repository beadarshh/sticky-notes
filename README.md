# 🗒️ Sticky Notes

A lightweight, context-aware desktop sticky notes app built with **Electron**. Notes are tied to the app they were created in — switch to Chrome and see your Chrome notes, switch to VS Code and see your VS Code notes. Notes persist until you manually delete them.

---

## ✨ Features

- **App-aware visibility** — notes show only when their parent app is in the foreground
- **Always-on-top** — notes float above the owning application
- **Persistent storage** — notes survive restarts; saved to disk automatically
- **Smart editor**
  - Auto ordered lists (`1. ` → press Enter → `2.` continues)
  - Auto bullet lists (`* ` or `- ` becomes a round `•` → press Enter → continues)
  - Tab inserts 4 spaces; Backspace removes a full tab stop
  - Auto-close brackets: `()` `[]` `{}` `<>`
  - Skip-over closing bracket if already typed
  - No spell-check / grammar underlines
- **Auto-focus** — cursor is ready to type the moment a new note opens
- **Paper look** — slightly crooked sheets with grain, curled corners, soft shadows and handwriting
- **Color themes** — 6 paper colors per note
- **Titles** — optional heading at the top of each note
- **Pen marks** — cross items out or box them in red marker
- **Custom icon** — system tray + `.exe` use your icon
- **Auto-start** — launches with Windows on login

---

## 🛠️ Tech Stack

| Technology | Purpose |
|---|---|
| [Electron v29](https://www.electronjs.org/) | Desktop app shell (Chromium + Node.js) |
| HTML / CSS / Vanilla JS | Note UI (`note.html`, `note.css`, `note.js`) |
| Node.js `fs` module | JSON-based note persistence |
| PowerShell + Win32 API | Foreground window / active app detection |
| [`@electron/packager`](https://github.com/electron/packager) | Building the `.exe` distributable |
| [`png-to-ico`](https://www.npmjs.com/package/png-to-ico) | Converting PNG icon to `.ico` for Windows |

---

## 📋 Prerequisites

- [Node.js](https://nodejs.org/) v18 or later
- npm (comes with Node.js)
- Windows 10 / 11 (the app uses PowerShell for app detection)

---

## 🚀 Running Locally (Development)

```bash
# 1. Clone the repo
git clone https://github.com/adarshpandey/sticky-notes.git
cd sticky-notes

# 2. Install dependencies
npm install

# 3. Start in development mode
npm start
```

The app will appear in your **system tray** (bottom-right of taskbar).

---

## 📦 Building the Windows `.exe`

```bash
# Kill any running instance first, then build
npm run build
```

The packaged app is output to:
```
dist\Sticky Notes-win32-x64\Sticky Notes.exe
```

Double-click `Sticky Notes.exe` to run. No installer needed — it's fully portable.

> **Note:** The build command uses `@electron/packager` with a custom `.ico` icon.  
> If you change the icon, re-run `node make-ico.mjs` first to regenerate the `.ico` from your `.png`.

---

## 🖱️ How to Use

| Action | How |
|---|---|
| **New note** | Right-click tray icon → **➕ New Note** |
| **New note** | Double-click tray icon |
| **New note** | `Ctrl + Shift + N` (global shortcut) |
| **Delete note** | Click **✕** on the note or press `Alt + F4` — it crumples up and drops off the screen |
| **Add a title** | Click just below the top strip |
| **Cross out a line** | Click its bullet, press `Ctrl + D`, or use the **ab** button |
| **Red box** | Right-click its bullet, press `Ctrl + B`, or use the red box button |
| **Move note** | Drag the strip at the top |
| **Resize note** | Drag the bottom-right corner |
| **Change color** | Click a color dot at the top of the note |
| **Quit app** | Right-click tray icon → **Quit** |

### Smart Editor Shortcuts

| Key | Action |
|---|---|
| `Tab` | Insert 4 spaces |
| `Backspace` | Delete full tab stop (up to 4 spaces) |
| `Enter` on `1. text` | Auto-continues `2.`, `3.`, … |
| `-` or `*` then `Space` | Starts a `•` bullet list |
| `Enter` on `• text` | Auto-continues bullet list |
| `Enter` on empty list item | Exits list mode |
| `(` `[` `{` `<` | Auto-closes the bracket pair |

---

## 📁 Project Structure

```
sticky-notes/
├── main.js               # Electron main process (app logic, tray, IPC, visibility)
├── note.html             # Note window HTML
├── note.css              # Note window styles
├── note.js               # Note window renderer (editor logic, IPC)
├── marks.js              # Hand-drawn cross-outs and red boxes
├── crumple-window.js     # Delete animation: transparent overlay window
├── crumple.html          # Delete animation: canvas page
├── crumple.js            # Delete animation: crumple and fall drawing
├── sticky-note-icon.png  # Source icon (PNG)
├── sticky-note-icon.ico  # Windows icon (ICO) — generated from PNG
├── package.json          # Project config and build scripts
└── dist/                 # Built output (generated, not committed)
```

---

## 🤝 Contributing

Contributions, issues, and feature requests are welcome!

1. **Fork** the repository
2. Create a feature branch: `git checkout -b feature/my-feature`
3. Commit your changes: `git commit -m "Add my feature"`
4. Push to the branch: `git push origin feature/my-feature`
5. Open a **Pull Request**

Please keep PRs focused — one feature or fix per PR.

---

## 📬 Contact

**Adarsh Pandey**

- GitHub: [@beadarshh](https://github.com/beadarshh)
- Email: aadarshpandey9@gmail.com

Feel free to open an issue for bugs, suggestions, or questions.

---

## 📄 License

```
MIT License

Copyright (c) 2026 Adarsh Pandey

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
