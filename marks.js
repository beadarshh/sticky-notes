// ---------------------------------------------------------------------------
// Pen marks on the text: cross-outs ("done") and red marker boxes ("important")
//
// A textarea can't style parts of its text, so marks are stored as character
// ranges and drawn as wobbly pen strokes in an SVG laid over it. A hidden copy
// of the text (the mirror) tells us where each character sits.
// ---------------------------------------------------------------------------
const SVG_NS = 'http://www.w3.org/2000/svg';
const PENS   = {
    done:      { colour: '#2c2a36', width: 1.7 },
    important: { colour: '#c4262b', width: 1.9 },
};

// Same "random" numbers for the same seed, so a stroke doesn't wriggle on redraw
function wobble(seed) {
    let state = seed >>> 0;
    return amount => {
        state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
        return (state / 4294967296 * 2 - 1) * amount;
    };
}

// Move mark ranges along with an edit that turned `before` into `after`
function remap(marks, before, after, caret) {
    let tail = 0;
    const maxTail = Math.min(before.length, after.length - caret);
    while (tail < maxTail && before[before.length - 1 - tail] === after[after.length - 1 - tail]) tail++;

    let head = 0;
    const maxHead = Math.min(before.length, after.length) - tail;
    while (head < maxHead && before[head] === after[head]) head++;

    const oldEnd = before.length - tail;
    const newEnd = after.length - tail;
    const shift  = after.length - before.length;

    return marks
        .map(m => ({
            ...m,
            // Typing just before or just after a mark does not stretch it
            start: m.start < head ? m.start : m.start >= oldEnd ? m.start + shift : head,
            end:   m.end <= head  ? m.end   : m.end >= oldEnd   ? m.end + shift   : newEnd,
        }))
        .filter(m => after.slice(m.start, m.end).trim() !== '');
}

function createMarks({ textarea, svg, onChange }) {
    let marks = [];
    let text  = '';
    let fresh = null;       // seed of the mark to animate on the next draw

    const mirror = document.createElement('div');
    mirror.id = 'mirror';
    document.body.appendChild(mirror);

    // Boxes of a character range, one per visual line, in textarea content px
    function measure(start, end) {
        const content = textarea.value + '​';
        if (mirror.textContent !== content) mirror.textContent = content;
        mirror.style.width = `${textarea.clientWidth}px`;

        const range = document.createRange();
        range.setStart(mirror.firstChild, start);
        range.setEnd(mirror.firstChild, end);
        const base = mirror.getBoundingClientRect();

        return [...range.getClientRects()]
            .filter(r => r.width >= 1)
            .map(r => ({
                left: r.left - base.left, right:  r.right - base.left,
                top:  r.top - base.top,   bottom: r.bottom - base.top,
            }));
    }

    function stroke(d, mark) {
        const path = document.createElementNS(SVG_NS, 'path');
        path.setAttribute('d', d);
        path.setAttribute('fill', 'none');
        path.setAttribute('stroke', PENS[mark.type].colour);
        path.setAttribute('stroke-width', PENS[mark.type].width);
        path.setAttribute('stroke-linecap', 'round');
        path.setAttribute('stroke-linejoin', 'round');
        svg.appendChild(path);

        if (mark.seed === fresh) {                 // watch the pen draw it
            path.setAttribute('pathLength', '1');
            path.style.strokeDasharray = '1';
            path.animate([{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }],
                { duration: 300, easing: 'ease-out' });
        }
    }

    function strikePath(r, j) {
        const y = r.top + (r.bottom - r.top) * 0.56;
        return `M ${r.left - 4} ${y + j(2)} ` +
               `Q ${(r.left + r.right) / 2} ${y + j(3)} ${r.right + 4} ${y + j(2)}`;
    }

    function boxPath(rects, j) {
        const l = Math.min(...rects.map(r => r.left))   - 6;
        const r = Math.max(...rects.map(r => r.right))  + 6;
        const t = Math.min(...rects.map(r => r.top))    - 1;
        const b = Math.max(...rects.map(r => r.bottom)) + 1;
        const mx = (l + r) / 2, my = (t + b) / 2;
        // Four slightly bowed sides, overshooting where the pen started
        return `M ${l + j(2)} ${t + j(1.5)} ` +
               `Q ${mx} ${t + j(2.5)} ${r + j(2)} ${t + j(1.5)} ` +
               `Q ${r + j(2.5)} ${my} ${r + j(2)} ${b + j(1.5)} ` +
               `Q ${mx} ${b + j(2.5)} ${l + j(2)} ${b + j(1.5)} ` +
               `Q ${l + j(2.5)} ${my} ${l + j(1.5)} ${t - 3 + j(1)}`;
    }

    function draw() {
        svg.replaceChildren();
        for (const mark of marks) {
            const rects = measure(mark.start, mark.end)
                .map(r => ({ ...r, top: r.top - textarea.scrollTop, bottom: r.bottom - textarea.scrollTop }));
            if (!rects.length) continue;
            const j = wobble(mark.seed);
            if (mark.type === 'done') rects.forEach(r => stroke(strikePath(r, j), mark));
            else stroke(boxPath(rects, j), mark);
        }
        fresh = null;
    }

    // The whole line around `position`, without surrounding spaces
    function lineAt(position) {
        const value = textarea.value;
        const start = value.lastIndexOf('\n', position - 1) + 1;
        const end   = value.indexOf('\n', position);
        return [start, end === -1 ? value.length : end];
    }

    // Add the mark, or rub it out if that text already has one of this kind
    function toggle(type, start, end) {
        if (start === end) [start, end] = lineAt(start);
        const value = textarea.value;
        while (start < end && /\s/.test(value[start]))   start++;
        while (end > start && /\s/.test(value[end - 1])) end--;
        if (start === end) return;

        const rest = marks.filter(m => !(m.type === type && m.start < end && m.end > start));
        if (rest.length === marks.length) {
            fresh = Math.floor(Math.random() * 4294967296);
            rest.push({ type, start, end, seed: fresh });
        }
        marks = rest;
        draw();
        onChange();
    }

    // Position of the bullet under the pointer, or -1
    function bulletAt(x, y) {
        for (const match of textarea.value.matchAll(/^[ \t]*•/gm)) {
            const at = match.index + match[0].length - 1;
            const [r] = measure(at, at + 1);
            const scrolled = y + textarea.scrollTop;
            if (r && x >= r.left - 6 && x <= r.right + 4 && scrolled >= r.top && scrolled <= r.bottom) return at;
        }
        return -1;
    }

    return {
        load(saved) {
            marks = saved || [];
            text  = textarea.value;
            draw();
        },
        // Call after every change to the textarea's value
        sync() {
            marks = remap(marks, text, textarea.value, textarea.selectionStart);
            text  = textarea.value;
            draw();
        },
        list: () => marks,
        toggle,
        bulletAt,
        draw,
    };
}

module.exports = { createMarks, remap };
