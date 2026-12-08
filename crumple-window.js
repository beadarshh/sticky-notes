// ---------------------------------------------------------------------------
// Crumple-and-drop effect (main process side)
//
// A note window can't draw outside its own bounds, so we take a snapshot of it
// and animate that in a transparent click-through window reaching from the note
// down to the bottom of the screen.
//
// Creating that window takes a moment, and Windows fades a window in when it is
// first shown. So one is always kept open and empty, parked under the bottom edge
// of the screen, and is simply moved into place when a note is closed.
// ---------------------------------------------------------------------------
const { app, BrowserWindow, screen } = require('electron');
const path = require('path');

const SIDE_MARGIN = 180;    // room for the paper ball to drift sideways
const TOP_MARGIN  = 60;     // room for the little hop before it falls
const TIMEOUT_MS  = 5000;   // never leave an overlay behind
const HANDOFF_MS  = 50;     // for the moved window to actually reach the screen

let spare = null;           // { window, loaded } waiting for the next close
let quitting = false;
app.on('before-quit', () => { quitting = true; });

// All but one (empty, see-through) row of pixels below the display. Keeping that
// row on it means the window already has that display's scaling.
function parkingSpot(display) {
    return { x: display.x, y: display.y + display.height - 1 };
}

function createOverlay() {
    const window = new BrowserWindow({
        ...parkingSpot(screen.getPrimaryDisplay().bounds),
        width: 640,
        height: 800,
        frame: false,
        thickFrame: false,      // otherwise Windows fades and zooms it in
        transparent: true,
        backgroundColor: '#00000000',
        hasShadow: false,
        resizable: false,
        movable: false,
        focusable: false,
        skipTaskbar: true,
        alwaysOnTop: true,
        enableLargerThanScreen: true,
        show: false,
        webPreferences: { nodeIntegration: true, contextIsolation: false, backgroundThrottling: false },
    });
    window.setIgnoreMouseEvents(true);
    window.setAlwaysOnTop(true, 'screen-saver');   // fall in front of the taskbar
    const loaded = window.loadFile(path.join(__dirname, 'crumple.html'))
        .then(() => { window.showInactive(); });
    loaded.catch(() => {});     // reported by whoever awaits it
    return { window, loaded };
}

/** Get an overlay ready ahead of time. */
function warmUp() {
    if (!quitting && (!spare || spare.window.isDestroyed())) spare = createOverlay();
}

/**
 * Replaces `noteWin` on screen with the animation. Resolves when the paper ball
 * has left the screen. The caller still owns (and must destroy) `noteWin`.
 */
async function playCrumple(noteWin, color) {
    // A hidden window can't be captured (the call never returns): nothing to animate
    if (!noteWin.isVisible()) return;

    // Where the sheet of paper sits inside the see-through window
    const [paper, snapshot] = await Promise.all([
        noteWin.webContents.executeJavaScript(`(() => {
            const el = document.getElementById('note');
            const tilt = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--tilt')) || 0;
            return { x: el.offsetLeft, y: el.offsetTop, width: el.offsetWidth, height: el.offsetHeight,
                     tilt: tilt * Math.PI / 180 };
        })()`),
        noteWin.webContents.capturePage(),
    ]);
    if (snapshot.isEmpty()) return;

    const win  = noteWin.getBounds();
    const note = { x: win.x + paper.x, y: win.y + paper.y, width: paper.width, height: paper.height };
    const display = screen.getDisplayMatching(win).bounds;
    const area    = {
        x:      note.x - SIDE_MARGIN,
        y:      note.y - TOP_MARGIN,
        width:  note.width + SIDE_MARGIN * 2,
        height: Math.max(display.y + display.height - (note.y - TOP_MARGIN),
                         note.height + TOP_MARGIN * 2),
    };

    const ready = spare && !spare.window.isDestroyed() ? spare : createOverlay();
    spare = null;
    const overlay = ready.window;

    let timer;
    try {
        const finished = new Promise(resolve => {
            timer = setTimeout(resolve, TIMEOUT_MS);
            overlay.once('closed', resolve);
            overlay.webContents.ipc.once('crumple-done', resolve);
        });

        // First frame drawn → move it over the note; once there → remove the note
        overlay.webContents.ipc.once('crumple-ready', () => {
            overlay.setBounds(area);
            overlay.webContents.send('crumple-go');
        });
        overlay.webContents.ipc.once('crumple-shown', () => {
            setTimeout(() => { if (!noteWin.isDestroyed()) noteWin.hide(); }, HANDOFF_MS);
        });

        await ready.loaded;
        overlay.webContents.send('crumple-prepare', {
            // JPEG is far quicker to pack than PNG, and only the opaque paper is used
            image:  `data:image/jpeg;base64,${snapshot.toJPEG(95).toString('base64')}`,
            stage:  { width: area.width, height: area.height },
            x:      note.x - area.x,
            y:      note.y - area.y,
            width:  note.width,
            height: note.height,
            tilt:   paper.tilt,
            win:    { x: win.x - area.x, y: win.y - area.y, width: win.width, height: win.height },
            color,
        });
        overlay.setBounds({ ...parkingSpot(display), width: area.width, height: area.height });

        await finished;
    } finally {
        clearTimeout(timer);
        if (!overlay.isDestroyed()) overlay.destroy();
        warmUp();
    }
}

module.exports = { playCrumple, warmUp };
