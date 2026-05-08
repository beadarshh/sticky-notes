const { ipcRenderer } = require('electron');

let noteId = null;
const textarea = document.getElementById('note-text');

// ---------------------------------------------------------------------------
// Load note data from main process
// ---------------------------------------------------------------------------
ipcRenderer.on('load-note', (_, note) => {
    noteId = note.id;
    document.body.style.background = note.color;
    textarea.value = note.text || '';
    textarea.selectionStart = textarea.selectionEnd = textarea.value.length;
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
        ipcRenderer.send('update-text', { id: noteId, text: textarea.value });
    }, 400);
}
textarea.addEventListener('input', triggerSave);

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
    // TAB → insert 4 spaces (never lose focus)
    // -----------------------------------------------------------------------
    if (e.key === 'Tab') {
        e.preventDefault();
        const indent = '    ';
        insert(start, end, indent, indent.length);
        return;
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

        // Bullet list: "   * some text" or "   - some text"
        const bulletMatch = line.match(/^(\s*)([*\-])\s+(.*)/);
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
}

// ---------------------------------------------------------------------------
// Delete button
// ---------------------------------------------------------------------------
document.getElementById('delete-btn').addEventListener('click', () => {
    if (confirm('Delete this note?')) {
        ipcRenderer.send('delete-note', noteId);
    }
});

// ---------------------------------------------------------------------------
// Color picker
// ---------------------------------------------------------------------------
document.querySelectorAll('.color-dot').forEach(dot => {
    dot.addEventListener('click', () => {
        const color = dot.dataset.color;
        document.body.style.background = color;
        ipcRenderer.send('change-color', { id: noteId, color });
    });
});