// ---------------------------------------------------------------------------
// Crumple-and-drop effect (renderer side)
//
// The note snapshot is wrapped on a finely divided 3D sheet. Creases appear in
// it, it gathers into a lumpy ball, then hops, tumbles and falls. The folds are
// lit from the top-left so they read as real paper.
// ---------------------------------------------------------------------------
const { ipcRenderer } = require('electron');

const canvas = document.getElementById('stage');
const gl     = canvas.getContext('webgl2', { alpha: true, antialias: true });

const SEGMENTS   = 110;     // sheet subdivisions per side
const CRUMPLE_MS = 750;     // flat sheet → ball
const HOLD_MS    = 100;     // short beat before it drops
const GRAVITY    = 2600;    // px / s²
const HOP        = -300;    // px / s, initial upward toss

// Two rings of offsets, 6 px below the paper, which add up to a soft shadow
const SHADOW_OFFSETS = [3, 7].flatMap(r => Array.from({ length: 6 }, (_, i) => {
    const a = (i + r / 8) * Math.PI / 3;
    return [Math.cos(a) * r, Math.sin(a) * r + 6];
}));

const rand  = (min, max) => min + Math.random() * (max - min);
const clamp = v => Math.min(1, Math.max(0, v));
const ease  = t => t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;

let sheet = null;

// ---------------------------------------------------------------------------
// Shaders
// ---------------------------------------------------------------------------
const VERTEX = `#version 300 es
in vec2 aFlat;      // resting position, relative to the sheet's centre (px)
in vec3 aBall;      // position once rolled up
in vec3 aFold;      // crease displacement
in vec2 aUV;

uniform vec2  uViewport, uCentre;
uniform float uWrinkle, uShrink, uSpin, uTumble, uShadow;
uniform vec2  uOffset;

out vec3  vPos;
out vec2  vUV;
out float vDepth;

void main() {
    vec3 p = mix(vec3(aFlat, 0.0), aBall, uShrink) + aFold * uWrinkle * (1.0 - 0.15 * uShrink);

    float c = cos(uSpin), s = sin(uSpin);
    p.xy = mat2(c, s, -s, c) * p.xy;
    c = cos(uTumble); s = sin(uTumble);
    p.yz = mat2(c, s, -s, c) * p.yz;

    vPos   = p;
    vUV    = aUV;
    vDepth = aFold.z;

    float perspective = 1.0 / (1.0 - p.z / 1100.0);
    vec2 screen = uCentre + p.xy * perspective + uOffset;
    // The shadow is flat: one depth, so overlapping folds don't darken it twice
    gl_Position = vec4(screen.x / uViewport.x * 2.0 - 1.0,
                       1.0 - screen.y / uViewport.y * 2.0,
                       uShadow > 0.5 ? 0.5 : -p.z / 1500.0, 1.0);
}`;

const FRAGMENT = `#version 300 es
precision highp float;

in vec3  vPos;
in vec2  vUV;
in float vDepth;

uniform sampler2D uImage;
uniform vec3  uPaper;
uniform float uWrinkle, uShrink, uFoldScale, uShadow;

out vec4 colour;

void main() {
    if (uShadow > 0.5) {
        colour = vec4(0.0, 0.0, 0.0, 0.026);      // layered into a soft edge
        return;
    }

    // Flat-faceted normal → sharp creases
    vec3 n = normalize(cross(dFdx(vPos), dFdy(vPos)));
    if (n.z < 0.0) n = -n;

    vec3  sun   = normalize(vec3(-0.5, -0.65, 0.58));
    float light = (dot(n, sun) - sun.z) * uWrinkle;       // 0 on a flat sheet

    vec3 paper = gl_FrontFacing ? texture(uImage, vUV).rgb : uPaper * 0.93;

    // Warm shadows in the folds, soft highlights on the ridges
    vec3 shadow = paper * vec3(0.66, 0.48, 0.28);
    vec3 result = mix(paper, shadow, clamp(-light * 0.95, 0.0, 1.0));
    result = mix(result, vec3(1.0, 0.99, 0.92), clamp(light * 0.75, 0.0, 0.6));

    // Valleys catch less light than peaks
    result *= 1.0 + clamp(vDepth / uFoldScale, -1.0, 0.5) * 0.14 * uWrinkle;

    colour = vec4(result, 1.0);
}`;

function createProgram() {
    const program = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]]) {
        const shader = gl.createShader(type);
        gl.shaderSource(shader, source);
        gl.compileShader(shader);
        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
        gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
    return program;
}

// Compiled as soon as the page loads, so closing a note doesn't wait for it
let compiled = null;
try { compiled = createProgram(); }
catch (err) { console.error(err); }

// ---------------------------------------------------------------------------
// Creases: random values on a coarse lattice, joined by flat triangles.
// Each layer is turned a different way so the fold lines never look like a grid.
// ---------------------------------------------------------------------------
function creaseLayer(cells) {
    const angle = rand(0, Math.PI);
    const cos = Math.cos(angle), sin = Math.sin(angle);
    const lattice = new Map();
    const corner = (i, j) => {
        const key = `${i},${j}`;
        if (!lattice.has(key)) lattice.set(key, [rand(-1, 1), rand(-1, 1), rand(-1, 1)]);
        return lattice.get(key);
    };

    return (u, v) => {                  // u, v in -1 … 1
        const x = (u * cos - v * sin) * cells / 2;
        const y = (u * sin + v * cos) * cells / 2;
        const i = Math.floor(x), j = Math.floor(y);
        const fx = x - i, fy = y - j;
        const [a, b, c, wa, wb, wc] = fx > fy
            ? [corner(i, j), corner(i + 1, j), corner(i + 1, j + 1), 1 - fx, fx - fy, fy]
            : [corner(i, j), corner(i + 1, j + 1), corner(i, j + 1), 1 - fy, fx, fy - fx];
        return [0, 1, 2].map(k => a[k] * wa + b[k] * wb + c[k] * wc);
    };
}

// ---------------------------------------------------------------------------
// The creases don't depend on the note's size, so they are worked out while the
// window waits. Closing a note then only has to scale them.
// ---------------------------------------------------------------------------
const mesh = (() => {
    const big = creaseLayer(2.6), medium = creaseLayer(5), small = creaseLayer(11);
    const lumps = creaseLayer(4);
    const points = [], index = [];

    for (let row = 0; row <= SEGMENTS; row++) {
        for (let col = 0; col <= SEGMENTS; col++) {
            const u = col / SEGMENTS * 2 - 1;
            const v = row / SEGMENTS * 2 - 1;
            const a = big(u, v), b = medium(u, v), c = small(u, v);
            points.push({
                u, v,
                fold: [0, 1, 2].map(k => a[k] + b[k] * 0.45 + c[k] * 0.14),
                lump: lumps(u, v),
            });
        }
    }

    for (let row = 0; row < SEGMENTS; row++) {
        for (let col = 0; col < SEGMENTS; col++) {
            const a = row * (SEGMENTS + 1) + col, b = a + 1;
            const c = a + SEGMENTS + 1,           d = c + 1;
            index.push(a, c, d, a, d, b);       // counter-clockwise = printed side
        }
    }

    return { points, index: new Uint16Array(index) };
})();

// ---------------------------------------------------------------------------
// Build the sheet
// ---------------------------------------------------------------------------
function buildSheet(img, data) {
    const { stage, x, y, width, height, tilt, win, color } = data;
    const size   = Math.min(width, height);
    const radius = size * 0.2;
    const cx = x + width / 2;
    const cy = y + height / 2;
    const cos = Math.cos(tilt), sin = Math.sin(tilt);
    const turn = (px, py) => [px * cos - py * sin, px * sin + py * cos];

    const flat = [], ball = [], fold = [], uv = [];

    for (const { u, v, fold: f, lump: l } of mesh.points) {
        const [fx, fy] = turn(u * width / 2, v * height / 2);
        flat.push(fx, fy);
        uv.push((cx + fx - win.x) / win.width, (cy + fy - win.y) / win.height);
        fold.push(f[0] * size * 0.062, f[1] * size * 0.062, f[2] * size * 0.115);

        // Square → disc, then bulged and dented into an uneven ball
        const dx = u * Math.sqrt(1 - v * v / 2);
        const dy = v * Math.sqrt(1 - u * u / 2);
        const [bx, by] = turn(dx * radius * (1 + 0.2 * l[2]) + l[0] * radius * 0.32,
                              dy * radius * (1 + 0.2 * l[2]) + l[1] * radius * 0.32);
        ball.push(bx, by, (1 - Math.min(1, dx * dx + dy * dy)) * radius * 0.9 + l[2] * radius * 0.3);
    }

    const program = compiled;
    gl.useProgram(program);

    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    for (const [name, values, count] of [['aFlat', flat, 2], ['aBall', ball, 3], ['aFold', fold, 3], ['aUV', uv, 2]]) {
        const location = gl.getAttribLocation(program, name);
        gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(values), gl.STATIC_DRAW);
        gl.enableVertexAttribArray(location);
        gl.vertexAttribPointer(location, count, gl.FLOAT, false, 0, 0);
    }
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.index, gl.STATIC_DRAW);

    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    const uniform = name => gl.getUniformLocation(program, name);
    const rgb = [1, 3, 5].map(i => parseInt((color || '#f9ee74').slice(i, i + 2), 16) / 255);
    gl.uniform3fv(uniform('uPaper'), rgb);
    gl.uniform1f(uniform('uFoldScale'), size * 0.1);
    gl.uniform2f(uniform('uViewport'), stage.width, stage.height);

    return {
        cx, cy, radius,
        floor: stage.height,
        count: mesh.index.length,
        uShadow:  uniform('uShadow'),
        uOffset:  uniform('uOffset'),
        uCentre:  uniform('uCentre'),
        uWrinkle: uniform('uWrinkle'),
        uShrink:  uniform('uShrink'),
        uSpin:    uniform('uSpin'),
        uTumble:  uniform('uTumble'),
        driftX: rand(40, 100) * (Math.random() < 0.5 ? -1 : 1),
        spin:   rand(3, 6)    * (Math.random() < 0.5 ? -1 : 1),
    };
}

// ---------------------------------------------------------------------------
// Drawing and timeline
// ---------------------------------------------------------------------------
function draw(progress, offsetX, offsetY, fall) {
    const wrinkle = 1 - Math.pow(1 - clamp(progress / 0.5), 2);    // creases first…
    const shrink  = ease(clamp((progress - 0.2) / 0.8));           // …then it gathers

    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    gl.uniform2f(sheet.uCentre, sheet.cx + offsetX, sheet.cy + offsetY);
    gl.uniform1f(sheet.uWrinkle, wrinkle);
    gl.uniform1f(sheet.uShrink, shrink);
    gl.uniform1f(sheet.uSpin, sheet.spin * fall);
    gl.uniform1f(sheet.uTumble, Math.sin(fall * 6) * 0.45);

    // Shadow first, then the paper on top of it
    gl.uniform1f(sheet.uShadow, 1);
    for (const [x, y] of SHADOW_OFFSETS) {
        gl.clear(gl.DEPTH_BUFFER_BIT);
        gl.uniform2f(sheet.uOffset, x, y);
        gl.drawElements(gl.TRIANGLES, sheet.count, gl.UNSIGNED_SHORT, 0);
    }
    gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.uniform1f(sheet.uShadow, 0);
    gl.uniform2f(sheet.uOffset, 0, 0);
    gl.drawElements(gl.TRIANGLES, sheet.count, gl.UNSIGNED_SHORT, 0);
}

function animate() {
    let start = null;

    function frame(now) {
        if (start === null) start = now;
        const elapsed = now - start;
        const fall    = Math.max(0, elapsed - CRUMPLE_MS - HOLD_MS) / 1000;   // seconds
        const offsetX = sheet.driftX * fall;
        const offsetY = HOP * fall + 0.5 * GRAVITY * fall * fall;

        draw(clamp(elapsed / CRUMPLE_MS), offsetX, offsetY, fall);

        if (sheet.cy + offsetY - sheet.radius * 2 > sheet.floor) {
            ipcRenderer.send('crumple-done');
        } else {
            requestAnimationFrame(frame);
        }
    }

    requestAnimationFrame(frame);
}

// ---------------------------------------------------------------------------
// IPC
// ---------------------------------------------------------------------------
ipcRenderer.on('crumple-prepare', (_, data) => {
    const img = new Image();
    img.onload = () => {
        const dpr = window.devicePixelRatio || 1;
        canvas.style.width  = `${data.stage.width}px`;
        canvas.style.height = `${data.stage.height}px`;
        canvas.width  = Math.round(data.stage.width  * dpr);
        canvas.height = Math.round(data.stage.height * dpr);
        try {
            sheet = buildSheet(img, data);
        } catch (err) {
            console.error(err);
            ipcRenderer.send('crumple-done');       // no WebGL: just close the note
            return;
        }
        draw(0, 0, 0, 0);
        ipcRenderer.send('crumple-ready');
    };
    img.src = data.image;
});

// The window is now over the note: let the flat sheet reach the screen before the real
// note is taken away, then start moving
ipcRenderer.on('crumple-go', () => {
    requestAnimationFrame(() => {
        draw(0, 0, 0, 0);
        requestAnimationFrame(() => {
            draw(0, 0, 0, 0);
            ipcRenderer.send('crumple-shown');
            animate();
        });
    });
});
