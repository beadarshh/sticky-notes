const {
    app, BrowserWindow, globalShortcut,
    ipcMain, Tray, Menu, nativeImage,
} = require('electron');
const path = require('path');
const fs   = require('fs');
const { exec } = require('child_process');

// ---------------------------------------------------------------------------
// Storage
// ---------------------------------------------------------------------------
const NOTES_FILE = path.join(app.getPath('userData'), 'notes.json');

function loadNotes() {
    if (!fs.existsSync(NOTES_FILE)) return [];
    try { return JSON.parse(fs.readFileSync(NOTES_FILE, 'utf-8')); }
    catch { return []; }
}
function saveNotes(notes) {
    fs.writeFileSync(NOTES_FILE, JSON.stringify(notes, null, 2));
}
function updateNote(id, changes) {
    const notes = loadNotes();
    const idx   = notes.findIndex(n => n.id === id);
    if (idx !== -1) { notes[idx] = { ...notes[idx], ...changes }; saveNotes(notes); }
}

// ---------------------------------------------------------------------------
// Self-process detection
// We must recognise our own exe in both dev mode ("electron") and packaged
// mode ("Sticky Notes") so we never treat our own windows as external apps.
// ---------------------------------------------------------------------------
// Build a set of every possible form of our own process name
const OWN_NAMES = new Set([
    'electron',
    app.name.toLowerCase(),                                            // "sticky-notes"
    path.basename(process.execPath, '.exe').toLowerCase(),             // "sticky notes"
    path.basename(process.execPath, '.exe').toLowerCase()
        .replace(/[\s\-_]/g, ''),                                      // "stickynotes"
]);

function isOwnProcess(rawName) {
    if (!rawName) return false;
    const n = rawName.toLowerCase();
    return n.includes('electron') ||
           OWN_NAMES.has(n) ||
           OWN_NAMES.has(n.replace(/[\s\-_]/g, ''));
}

// ---------------------------------------------------------------------------
// App detection via PowerShell (foreground window → process name)
// ---------------------------------------------------------------------------
const PS_PATH = path.join(app.getPath('temp'), 'sn-fgwin.ps1');
const PS_SRC  = `
add-type @"
  using System; using System.Runtime.InteropServices;
  public class FW {
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern uint   GetWindowThreadProcessId(IntPtr h, out uint p);
  }
"@ -EA SilentlyContinue
$h = [FW]::GetForegroundWindow()
$p = [uint32]0
[FW]::GetWindowThreadProcessId($h, [ref]$p) | Out-Null
(Get-Process -Id $p -EA SilentlyContinue).ProcessName
`;

let psRunning = false;

/**
 * Resolves to:
 *   null            → foreground window is OUR app  → caller must NOT change state
 *   "desktop"       → no real app (Explorer / empty)
 *   "SomeAppName"   → a real external app is in the foreground
 */
function detectForegroundApp() {
    if (psRunning) return Promise.resolve(null);
    psRunning = true;
    return new Promise(resolve => {
        exec(
            `powershell -NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File "${PS_PATH}"`,
            { timeout: 3000, windowsHide: true },
            (err, stdout) => {
                psRunning = false;
                if (err) return resolve(null);
                const raw  = stdout.trim();
                const name = raw.toLowerCase();
                if (!name || name === 'explorer') return resolve('desktop');
                if (isOwnProcess(name))           return resolve(null);   // ← our window → freeze
                resolve(raw);
            }
        );
    });
}

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------
const openWindows  = new Map();   // noteId → BrowserWindow
let lastExternalApp = '__init__'; // last EXTERNAL app that had focus

// ---------------------------------------------------------------------------
// Visibility — show notes that belong to the current app, hide the rest.
// Only called when we KNOW an external app changed focus.
// ---------------------------------------------------------------------------
function applyVisibility() {
    if (lastExternalApp === '__init__') return;
    const notes = loadNotes();

    for (const [noteId, win] of openWindows) {
        if (win.isDestroyed()) continue;
        const note = notes.find(n => n.id === noteId);
        if (!note) continue;

        if (note.ownerApp === lastExternalApp) {
            win.setAlwaysOnTop(true, 'floating');
            if (!win.isVisible()) win.showInactive();
        } else {
            win.hide();
        }
    }
}

// Poll every 750 ms.
// CRITICAL: when detectForegroundApp returns null (our own window is focused)
// we do NOTHING — notes keep their current visible/hidden state.
setInterval(async () => {
    const current = await detectForegroundApp();
    if (current !== null && current !== lastExternalApp) {
        lastExternalApp = current;
        applyVisibility();
    }
}, 750);

// ---------------------------------------------------------------------------
// Create a note window
// ---------------------------------------------------------------------------
function createNoteWindow(note, showNow = false) {
    const win = new BrowserWindow({
        width:  note.width  || 280,
        height: note.height || 280,
        x: note.x ?? Math.round(100 + Math.random() * 500),
        y: note.y ?? Math.round(100 + Math.random() * 400),
        frame: false,
        alwaysOnTop: true,
        resizable: true,
        skipTaskbar: true,
        show: false,
        webPreferences: { nodeIntegration: true, contextIsolation: false },
    });

    win.setAlwaysOnTop(true, 'floating');
    win.loadFile(path.join(__dirname, 'note.html'));

    win.webContents.on('did-finish-load', () => {
        win.webContents.send('load-note', { ...note, isNew: showNow });
        if (showNow) {
            // New note: use show() + focus() so textarea can receive OS-level focus
            win.show();
            win.focus();
            win.webContents.focus();
        } else if (note.ownerApp === lastExternalApp) {
            win.showInactive();
        }
    });

    win.on('move',   () => { if (!win.isDestroyed()) { const [x, y]         = win.getPosition(); updateNote(note.id, { x, y }); } });
    win.on('resize', () => { if (!win.isDestroyed()) { const [width, height] = win.getSize();     updateNote(note.id, { width, height }); } });

    openWindows.set(note.id, win);
    win.on('closed', () => openWindows.delete(note.id));
    return win;
}

// ---------------------------------------------------------------------------
// Create a new note tagged to the current external app
// ---------------------------------------------------------------------------
function createNewNote() {
    const ownerApp = (lastExternalApp === '__init__') ? 'desktop' : lastExternalApp;
    const colors   = ['#fff9a3', '#ffcf77', '#b5ead7', '#c7ceea', '#ffc8dd'];
    const note = {
        id:       Date.now().toString(),
        text:     '',
        color:    colors[Math.floor(Math.random() * colors.length)],
        ownerApp,
        x:      Math.round(150 + Math.random() * 500),
        y:      Math.round(150 + Math.random() * 400),
        width:  280,
        height: 280,
    };
    const notes = loadNotes();
    notes.push(note);
    saveNotes(notes);
    createNoteWindow(note, true);
}

// ---------------------------------------------------------------------------
// IPC
// ---------------------------------------------------------------------------
ipcMain.on('update-text',   (_, { id, text })  => updateNote(id, { text }));
ipcMain.on('change-color',  (_, { id, color }) => updateNote(id, { color }));
ipcMain.on('delete-note',   (_, id) => {
    saveNotes(loadNotes().filter(n => n.id !== id));
    const win = openWindows.get(id);
    if (win && !win.isDestroyed()) win.close();
});

// ---------------------------------------------------------------------------
// Tray
// ---------------------------------------------------------------------------
function makeTrayIcon() {
    try {
        const p = path.join(__dirname, 'sticky-note-icon.ico');
        if (fs.existsSync(p)) {
            const img = nativeImage.createFromPath(p);
            if (!img.isEmpty()) return img.resize({ width: 16, height: 16 });
        }
    } catch {}
    return nativeImage.createFromDataURL(
        'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAMAAAAoLQ9TAAAAB3RJTUUH6AQWEhkFG4G2NgAAABl0RVh0Q29tbWVudABDcmVhdGVkIHdpdGggR0lNUFeBDhcAAAAMUExURf/5AP/yAP8AAAD///8dhOEAAAABdFJOUwBA5thmAAAAHUlEQVQY02NgIAqQIKhihAEqGUaqRMGgBgMKAABLAAFuGbIUbgAAAABJRU5ErkJggg=='
    );
}

// ---------------------------------------------------------------------------
// Startup
// ---------------------------------------------------------------------------
let tray;

app.whenReady().then(async () => {
    try {
        fs.writeFileSync(PS_PATH, PS_SRC);
        try { app.setLoginItemSettings({ openAtLogin: true }); } catch {}

        // Detect real foreground app before showing anything
        const initial = await detectForegroundApp();
        if (initial !== null) lastExternalApp = initial;
        console.log('[StickyNotes] initial app:', lastExternalApp);

        // Tray
        tray = new Tray(makeTrayIcon());
        tray.setToolTip('Sticky Notes — right-click for menu');
        tray.setContextMenu(Menu.buildFromTemplate([
            { label: '➕  New Note  (Ctrl+Shift+N)', click: createNewNote },
            { type: 'separator' },
            { label: 'Quit', click: () => app.quit() },
        ]));
        tray.on('double-click', createNewNote);

        globalShortcut.register('CommandOrControl+Shift+N', createNewNote);

        // Load or create welcome note
        const saved = loadNotes();
        if (saved.length === 0) {
            const welcome = {
                id:       Date.now().toString(),
                text:     '👋 Welcome to Sticky Notes!\n\nNotes are app-specific.\nOpen an app, then press\nCtrl+Shift+N to add a note.',
                color:    '#fff9a3',
                ownerApp: lastExternalApp === '__init__' ? 'desktop' : lastExternalApp,
                x: 200, y: 150, width: 280, height: 240,
            };
            saveNotes([welcome]);
            createNoteWindow(welcome, true);
        } else {
            saved.forEach(note => createNoteWindow(note));
        }

        console.log('[StickyNotes] ready. Notes:', loadNotes().length);
    } catch (err) {
        const { dialog } = require('electron');
        dialog.showErrorBox('Sticky Notes — startup error', String(err));
    }
});

app.on('will-quit', () => globalShortcut.unregisterAll());
app.on('window-all-closed', e => e.preventDefault());