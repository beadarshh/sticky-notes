const { ipcRenderer } = require('electron');
const { createMarks } = require('./marks');

let noteId = null;
const textarea = document.getElementById('note-text');
const pen = createMarks({ textarea, svg: document.getElementById('marks'), onChange: triggerSave });

// ---------------------------------------------------------------------------
// Load note data from main process
// ---------------------------------------------------------------------------
const titleInput = document.getElementById('note-title');
const setPaper   = color => document.documentElement.style.setProperty('--paper', color);

ipcRenderer.on('load-note', (_, note) => {
    noteId = note.id;
    setPaper(note.color);
    // Each note sits a little crooked, the same way every time it opens
    const tilt = ((Number(note.id) % 7) - 3) * 0.35;
    document.documentElement.style.setProperty('--tilt', `${tilt}deg`);
    titleInput.value = note.title || '';
    textarea.value = note.text || '';
    textarea.selectionStart = textarea.selectionEnd = textarea.value.length;
    pen.load(note.marks);
    // For new notes: wait a tick for the window to get OS-level focus, then focus textarea
    if (note.isNew) {
        setTimeout(() => textarea.focus(), 100);
    }
});

// ---------------------------------------------------------------------------
// Save (debounced)
// ---------------------------------------------------------------------------
let saveTimer;
function triggerSave() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
        ipcRenderer.send('update-text', { id: noteId, text: textarea.value, marks: pen.list() });
    }, 400);
}
textarea.addEventListener('input', () => { pen.sync(); triggerSave(); });

let titleTimer;
titleInput.addEventListener('input', () => {
    clearTimeout(titleTimer);
    titleTimer = setTimeout(() => {
        ipcRenderer.send('update-title', { id: noteId, title: titleInput.value });
    }, 400);
});
titleInput.addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); textarea.focus(); }
});

// ---------------------------------------------------------------------------
// Smart editor — all keyboard magic lives here
// ---------------------------------------------------------------------------
const BRACKET_PAIRS = { '(': ')', '[': ']', '{': '}', '<': '>' };
const OPEN_BRACKETS  = new Set(Object.keys(BRACKET_PAIRS));
const CLOSE_BRACKETS = new Set(Object.values(BRACKET_PAIRS));

textarea.addEventListener('keydown', e => {
    const val   = textarea.value;
    const start = textarea.selectionStart;
    const end   = textarea.selectionEnd;

    // -----------------------------------------------------------------------
    // Ctrl+D → cross out, Ctrl+B → red box (selection, or the current line)
    // -----------------------------------------------------------------------
    if (e.ctrlKey && !e.altKey && !e.shiftKey) {
        const type = { d: 'done', b: 'important' }[e.key.toLowerCase()];
        if (type) {
            e.preventDefault();
            pen.toggle(type, start, end);
            return;
        }
    }

    // -----------------------------------------------------------------------
    // TAB → insert 4 spaces (never lose focus)
    // -----------------------------------------------------------------------
    if (e.key === 'Tab') {
        e.preventDefault();
        const indent = '    ';
        insert(start, end, indent, indent.length);
        return;
    }

    // -----------------------------------------------------------------------
    // "- " or "* " at the start of a line → a round bullet
    // -----------------------------------------------------------------------
    if (e.key === ' ' && start === end) {
        const lineStart = val.lastIndexOf('\n', start - 1) + 1;
        if (/^\s*[*\-]$/.test(val.substring(lineStart, start))) {
            e.preventDefault();
            insert(start - 1, end, '• ', 2);
            return;
        }
    }

    // -----------------------------------------------------------------------
    // ENTER → smart list continuation
    // -----------------------------------------------------------------------
    if (e.key === 'Enter') {
        const lineStart = val.lastIndexOf('\n', start - 1) + 1;
        const lineEnd   = val.indexOf('\n', start);
        const line      = val.substring(lineStart, lineEnd === -1 ? val.length : lineEnd);

        // Get the leading whitespace of the current line (to carry it forward)
        const leadingWS = line.match(/^(\s*)/)[1];

        // Ordered list: "   3. some text"
        const orderedMatch = line.match(/^(\s*)(\d+)\.\s+(.*)/);
        if (orderedMatch) {
            e.preventDefault();
            const [, indent, numStr, content] = orderedMatch;
            if (content.trim() === '') {
                // Empty item → exit list, no indent
                const newVal = val.substring(0, lineStart) + val.substring(start);
                setVal(newVal, lineStart);
            } else {
                const next = `\n${indent}${parseInt(numStr) + 1}. `;
                insert(start, end, next, next.length);
            }
            return;
        }

        // Bullet list: "   • some text" (older notes may use * or -)
        const bulletMatch = line.match(/^(\s*)([*\-•])\s+(.*)/);
        if (bulletMatch) {
            e.preventDefault();
            const [, indent, bullet, content] = bulletMatch;
            if (content.trim() === '') {
                // Empty item → exit list, no indent
                const newVal = val.substring(0, lineStart) + val.substring(start);
                setVal(newVal, lineStart);
            } else {
                const next = `\n${indent}${bullet} `;
                insert(start, end, next, next.length);
            }
            return;
        }

        // Plain Enter → carry forward the current line's indentation
        if (leadingWS.length > 0) {
            e.preventDefault();
            const next = `\n${leadingWS}`;
            insert(start, end, next, next.length);
            return;
        }

        // No indentation — fall through to default Enter behaviour
    }

    // -----------------------------------------------------------------------
    // AUTO-CLOSE BRACKETS  ( [ { <
    // -----------------------------------------------------------------------
    if (OPEN_BRACKETS.has(e.key) && start === end) {
        e.preventDefault();
        const close = BRACKET_PAIRS[e.key];
        insert(start, end, e.key + close, 1); // cursor between the pair
        return;
    }

    // Skip over a closing bracket if the cursor is right before it
    if (CLOSE_BRACKETS.has(e.key) && val[start] === e.key && start === end) {
        e.preventDefault();
        textarea.selectionStart = textarea.selectionEnd = start + 1;
        return;
    }

    // Backspace smart behaviour (no selection)
    if (e.key === 'Backspace' && start === end && start > 0) {
        const before = val[start - 1];
        const after  = val[start];

        // 1. Empty bracket pair → delete both
        if (OPEN_BRACKETS.has(before) && BRACKET_PAIRS[before] === after) {
            e.preventDefault();
            const newVal = val.substring(0, start - 1) + val.substring(start + 1);
            setVal(newVal, start - 1);
            triggerSave();
            return;
        }

        // 2. Smart tab-delete: if the N chars before cursor are all spaces
        //    and they form a full tab unit (up to 4), delete them all at once.
        if (before === ' ') {
            const lineStart = val.lastIndexOf('\n', start - 1) + 1;
            const charsFromLineStart = start - lineStart;
            // How many spaces sit right before the cursor?
            let spaceCount = 0;
            while (spaceCount < start && val[start - 1 - spaceCount] === ' ') spaceCount++;
            // Round down to nearest tab stop (multiples of 4)
            const deleteCount = charsFromLineStart % 4 === 0 ? 4 : charsFromLineStart % 4;
            const actualDelete = Math.min(deleteCount, spaceCount);
            if (actualDelete > 1) {
                e.preventDefault();
                const newVal = val.substring(0, start - actualDelete) + val.substring(start);
                setVal(newVal, start - actualDelete);
                triggerSave();
                return;
            }
        }
    }
});

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
function insert(start, end, text, cursorOffset) {
    const val    = textarea.value;
    const newVal = val.substring(0, start) + text + val.substring(end);
    setVal(newVal, start + cursorOffset);
    triggerSave();
}

function setVal(newVal, cursorPos) {
    textarea.value = newVal;
    textarea.selectionStart = textarea.selectionEnd = cursorPos;
    pen.sync();         // setting .value fires no 'input' event
    triggerSave();
}

// ---------------------------------------------------------------------------
// Pen marks: click a bullet to cross its line out, right-click it to box it
// ---------------------------------------------------------------------------
textarea.addEventListener('mousedown', e => {
    const type = { 0: 'done', 2: 'important' }[e.button];
    const at = type ? pen.bulletAt(e.offsetX, e.offsetY) : -1;
    if (at === -1) return;
    e.preventDefault();             // leave the cursor where it is
    pen.toggle(type, at, at);
});
textarea.addEventListener('mousemove', e => {
    textarea.style.cursor = pen.bulletAt(e.offsetX, e.offsetY) === -1 ? '' : 'pointer';
});
textarea.addEventListener('scroll', pen.draw);
window.addEventListener('resize', pen.draw);

for (const [button, type] of [['done-btn', 'done'], ['box-btn', 'important']]) {
    const el = document.getElementById(button);
    el.addEventListener('mousedown', e => e.preventDefault());     // keep the selection
    el.addEventListener('click', () => pen.toggle(type, textarea.selectionStart, textarea.selectionEnd));
}

// ---------------------------------------------------------------------------
// Delete button
// ---------------------------------------------------------------------------
document.getElementById('delete-btn').addEventListener('click', () => {
    ipcRenderer.send('delete-note', noteId);
});

// ---------------------------------------------------------------------------
// Color picker
// ---------------------------------------------------------------------------
document.querySelectorAll('.color-dot').forEach(dot => {
    dot.addEventListener('click', () => {
        const color = dot.dataset.color;
        setPaper(color);
        ipcRenderer.send('change-color', { id: noteId, color });
    });
});

// ---------------------------------------------------------------------------
// Resize grip — see-through windows can't be resized by their edges on Windows
// ---------------------------------------------------------------------------
const grip = document.getElementById('resize-grip');
let resizeFrom = null;

grip.addEventListener('pointerdown', e => {
    grip.setPointerCapture(e.pointerId);
    resizeFrom = {
        mouseX: e.screenX, mouseY: e.screenY,
        x: window.screenX, y: window.screenY,
        width: window.outerWidth, height: window.outerHeight,
    };
});
grip.addEventListener('pointermove', e => {
    if (!resizeFrom) return;
    ipcRenderer.send('resize-note', {
        id: noteId,
        x: resizeFrom.x,
        y: resizeFrom.y,
        width:  resizeFrom.width  + e.screenX - resizeFrom.mouseX,
        height: resizeFrom.height + e.screenY - resizeFrom.mouseY,
    });
});
grip.addEventListener('lostpointercapture', () => { resizeFrom = null; });