// Zero-dependency WebGL 3D Viewer for THE 3D SHOP
// Renders the EXACT STL triangles produced by mesh.js, plus:
// - Material shading (PLA Matte / PLA Silk / TPU Flex / Resin Gloss)
// - Grounded build-plate grid
// - Internal NFC tag disc preview with X-Ray translucency & Z-Slice pause plane
// - Clean PNG thumbnail capture for order folders

function hexToRGBNorm(hex) {
  const h = (hex || '#1e293b').replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map(c => c + c).join('') : h, 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

function computeFlatNormals(pos) {
  const n = new Float32Array(pos.length);
  for (let i = 0; i < pos.length; i += 9) {
    const ax = pos[i], ay = pos[i + 1], az = pos[i + 2];
    const ux = pos[i + 3] - ax, uy = pos[i + 4] - ay, uz = pos[i + 5] - az;
    const vx = pos[i + 6] - ax, vy = pos[i + 7] - ay, vz = pos[i + 8] - az;
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len; ny /= len; nz /= len;
    n[i] = nx; n[i + 1] = ny; n[i + 2] = nz;
    n[i + 3] = nx; n[i + 4] = ny; n[i + 5] = nz;
    n[i + 6] = nx; n[i + 7] = ny; n[i + 8] = nz;
  }
  return n;
}

// Matrix math (column-major 4x4 for WebGL)
function mat4Perspective(fovRad, aspect, near, far) {
  const f = 1 / Math.tan(fovRad / 2);
  const nf = 1 / (near - far);
  return new Float32Array([
    f / aspect, 0, 0, 0,
    0, f, 0, 0,
    0, 0, (far + near) * nf, -1,
    0, 0, (2 * far * near) * nf, 0
  ]);
}

function mat4LookAt(eye, target, up) {
  let zx = eye[0] - target[0], zy = eye[1] - target[1], zz = eye[2] - target[2];
  let zl = Math.hypot(zx, zy, zz) || 1;
  zx /= zl; zy /= zl; zz /= zl;

  let xx = up[1] * zz - up[2] * zy;
  let xy = up[2] * zx - up[0] * zz;
  let xz = up[0] * zy - up[1] * zx;
  let xl = Math.hypot(xx, xy, xz) || 1;
  xx /= xl; xy /= xl; xz /= xl;

  const yx = zy * xz - zz * xy;
  const yy = zz * xx - zx * xz;
  const yz = zx * xy - zy * xx;

  return new Float32Array([
    xx, yx, zx, 0,
    xy, yy, zy, 0,
    xz, yz, zz, 0,
    -(xx * eye[0] + xy * eye[1] + xz * eye[2]),
    -(yx * eye[0] + yy * eye[1] + yz * eye[2]),
    -(zx * eye[0] + zy * eye[1] + zz * eye[2]),
    1
  ]);
}

function mat4Multiply(a, b) {
  const o = new Float32Array(16);
  for (let i = 0; i < 4; i++) {
    for (let j = 0; j < 4; j++) {
      o[j * 4 + i] =
        a[0 * 4 + i] * b[j * 4 + 0] +
        a[1 * 4 + i] * b[j * 4 + 1] +
        a[2 * 4 + i] * b[j * 4 + 2] +
        a[3 * 4 + i] * b[j * 4 + 3];
    }
  }
  return o;
}

// Solid cylinder disc for visualizing the NFC tag inside the pocket
function buildDiscMesh(cx, cy, z0, z1, radius, segs = 40) {
  const out = [];
  for (let i = 0; i < segs; i++) {
    const a0 = (i / segs) * Math.PI * 2;
    const a1 = ((i + 1) / segs) * Math.PI * 2;
    const x0 = cx + Math.cos(a0) * radius, y0 = cy + Math.sin(a0) * radius;
    const x1 = cx + Math.cos(a1) * radius, y1 = cy + Math.sin(a1) * radius;
    // top (+Z)
    out.push(cx, cy, z1, x0, y0, z1, x1, y1, z1);
    // bottom (-Z)
    out.push(cx, cy, z0, x1, y1, z0, x0, y0, z0);
    // side
    out.push(x0, y0, z0, x1, y1, z0, x1, y1, z1);
    out.push(x0, y0, z0, x1, y1, z1, x0, y0, z1);
  }
  return new Float32Array(out);
}

function buildGridLines(halfSize = 130, step = 10) {
  const out = [];
  for (let p = -halfSize; p <= halfSize; p += step) {
    out.push(p, -halfSize, -0.05, p, halfSize, -0.05);
    out.push(-halfSize, p, -0.05, halfSize, p, -0.05);
  }
  return new Float32Array(out);
}

function buildPlateBorderLines(halfSize = 130, zHeight = 260) {
  const h = halfSize;
  return new Float32Array([
    // Build plate outer perimeter (260 x 260 mm)
    -h, -h, -0.03,  h, -h, -0.03,
     h, -h, -0.03,  h,  h, -0.03,
     h,  h, -0.03, -h,  h, -0.03,
    -h,  h, -0.03, -h, -h, -0.03,
    // Subtle corner tick markers showing 260 mm Z height reference
    -h, -h, -0.03, -h, -h, 12,
     h, -h, -0.03,  h, -h, 12,
     h,  h, -0.03,  h,  h, 12,
    -h,  h, -0.03, -h,  h, 12
  ]);
}

function buildSliceRingLines(cx, cy, z, radius, segs = 48) {
  const out = [];
  for (let i = 0; i < segs; i++) {
    const a0 = (i / segs) * Math.PI * 2;
    const a1 = ((i + 1) / segs) * Math.PI * 2;
    out.push(
      cx + Math.cos(a0) * radius, cy + Math.sin(a0) * radius, z + 0.06,
      cx + Math.cos(a1) * radius, cy + Math.sin(a1) * radius, z + 0.06
    );
  }
  return new Float32Array(out);
}

const VERT_MESH = `
  attribute vec3 aPos;
  attribute vec3 aNorm;
  uniform mat4 uMVP;
  varying vec3 vNorm;
  varying vec3 vPos;
  void main() {
    vPos = aPos;
    vNorm = aNorm;
    gl_Position = uMVP * vec4(aPos, 1.0);
  }
`;

const FRAG_MESH = `
  precision mediump float;
  varying vec3 vNorm;
  varying vec3 vPos;
  uniform vec3 uColor;
  uniform float uAlpha;
  uniform float uShininess;
  uniform float uSpecStrength;
  uniform float uSliceZ;
  uniform float uEnableSlice;
  uniform vec3 uEye;
  void main() {
    if (uEnableSlice > 0.5 && vPos.z > uSliceZ) discard;
    vec3 N = normalize(vNorm);
    if (!gl_FrontFacing) N = -N;
    vec3 V = normalize(uEye - vPos);
    vec3 L1 = normalize(vec3(0.48, -0.45, 0.92));
    vec3 L2 = normalize(vec3(-0.65, 0.6, 0.55));
    vec3 L3 = normalize(vec3(0.0, 0.25, -1.0));

    float d1 = max(dot(N, L1), 0.0);
    float d2 = max(dot(N, L2), 0.0);
    float d3 = max(dot(N, L3), 0.0);

    vec3 H1 = normalize(L1 + V);
    float spec = pow(max(dot(N, H1), 0.0), uShininess) * uSpecStrength;

    // Slight warm highlight near active Z-slice plane so operator sees exact cut height
    float sliceGlow = 0.0;
    if (uEnableSlice > 0.5 && abs(vPos.z - uSliceZ) < 0.14) sliceGlow = 0.42;

    float ambient = 0.40;
    vec3 lit = uColor * (ambient + d1 * 0.66 + d2 * 0.28 + d3 * 0.24) + vec3(spec);
    lit = mix(lit, vec3(0.98, 0.72, 0.16), sliceGlow);
    gl_FragColor = vec4(lit, uAlpha);
  }
`;

const VERT_LINE = `
  attribute vec3 aPos;
  uniform mat4 uMVP;
  void main() {
    gl_Position = uMVP * vec4(aPos, 1.0);
  }
`;

const FRAG_LINE = `
  precision mediump float;
  uniform vec4 uColor;
  void main() {
    gl_FragColor = uColor;
  }
`;

function compileShader(gl, type, src) {
  const s = gl.createShader(type);
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    throw new Error(gl.getShaderInfoLog(s) || 'Shader compile error');
  }
  return s;
}

function linkProgram(gl, vs, fs) {
  const p = gl.createProgram();
  gl.attachShader(p, compileShader(gl, gl.VERTEX_SHADER, vs));
  gl.attachShader(p, compileShader(gl, gl.FRAGMENT_SHADER, fs));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
    throw new Error(gl.getProgramInfoLog(p) || 'Program link error');
  }
  return p;
}

export class KeychainViewer3D {
  constructor(canvas) {
    this.canvas = canvas;
    this.gl = canvas.getContext('webgl', { antialias: true, alpha: true, preserveDrawingBuffer: true });
    this.supported = Boolean(this.gl);

    this.yaw = -0.35;      // radians around Z
    this.pitch = 0.92;     // radians from +Z axis (0 = top view, ~1.55 = edge, >PI/2 = underside)
    this.distance = 135;
    this.target = [0, 0, 2];

    this.xray = false;
    this.showGrid = true;
    this.sliceEnabled = false;
    this.sliceZ = 10;
    this.isLight = false;
    this.material = 'pla-matte';
    this.buffers = [];
    this.nfcInfo = null;
    this.totalZ = 5;
    this.sceneRadius = 45;

    if (!this.supported) return;
    const gl = this.gl;
    this.meshProg = linkProgram(gl, VERT_MESH, FRAG_MESH);
    this.lineProg = linkProgram(gl, VERT_LINE, FRAG_LINE);

    this.mLoc = {
      aPos: gl.getAttribLocation(this.meshProg, 'aPos'),
      aNorm: gl.getAttribLocation(this.meshProg, 'aNorm'),
      uMVP: gl.getUniformLocation(this.meshProg, 'uMVP'),
      uColor: gl.getUniformLocation(this.meshProg, 'uColor'),
      uAlpha: gl.getUniformLocation(this.meshProg, 'uAlpha'),
      uShininess: gl.getUniformLocation(this.meshProg, 'uShininess'),
      uSpecStrength: gl.getUniformLocation(this.meshProg, 'uSpecStrength'),
      uSliceZ: gl.getUniformLocation(this.meshProg, 'uSliceZ'),
      uEnableSlice: gl.getUniformLocation(this.meshProg, 'uEnableSlice'),
      uEye: gl.getUniformLocation(this.meshProg, 'uEye')
    };
    this.lLoc = {
      aPos: gl.getAttribLocation(this.lineProg, 'aPos'),
      uMVP: gl.getUniformLocation(this.lineProg, 'uMVP'),
      uColor: gl.getUniformLocation(this.lineProg, 'uColor')
    };

    this.gridBuf = gl.createBuffer();
    this.gridVerts = buildGridLines(130, 10);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.gridBuf);
    gl.bufferData(gl.ARRAY_BUFFER, this.gridVerts, gl.STATIC_DRAW);

    this.plateBorderBuf = gl.createBuffer();
    this.plateBorderVerts = buildPlateBorderLines(130, 260);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.plateBorderBuf);
    gl.bufferData(gl.ARRAY_BUFFER, this.plateBorderVerts, gl.STATIC_DRAW);

    this.nfcRingBuf = gl.createBuffer();
    this.nfcRingCount = 0;

    this._bindInteractions();
    this.resize();
  }

  _bindInteractions() {
    let dragging = false, lastX = 0, lastY = 0;
    let pinchDist = 0;
    const activePointers = new Map();

    this.canvas.addEventListener('pointerdown', e => {
      activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (activePointers.size === 1) {
        dragging = true;
        lastX = e.clientX;
        lastY = e.clientY;
      } else if (activePointers.size === 2) {
        const pts = [...activePointers.values()];
        pinchDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      }
      this.canvas.setPointerCapture(e.pointerId);
    });

    this.canvas.addEventListener('pointermove', e => {
      if (!activePointers.has(e.pointerId)) return;
      activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (activePointers.size === 2) {
        const pts = [...activePointers.values()];
        const d = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
        if (pinchDist > 1) {
          this.distance = Math.max(40, Math.min(1100, this.distance * (pinchDist / d)));
          this.render();
        }
        pinchDist = d;
        return;
      }
      if (!dragging) return;
      const dx = e.clientX - lastX;
      const dy = e.clientY - lastY;
      lastX = e.clientX;
      lastY = e.clientY;
      this.yaw -= dx * 0.011;
      this.pitch = Math.max(0.05, Math.min(Math.PI - 0.06, this.pitch - dy * 0.010));
      this.render();
    });

    const release = e => {
      activePointers.delete(e.pointerId);
      if (activePointers.size < 2) pinchDist = 0;
      if (activePointers.size === 0) dragging = false;
    };
    this.canvas.addEventListener('pointerup', release);
    this.canvas.addEventListener('pointercancel', release);

    this.canvas.addEventListener('wheel', e => {
      e.preventDefault();
      this.distance = Math.max(40, Math.min(1100, this.distance + e.deltaY * 0.22));
      this.render();
    }, { passive: false });
  }

  _clearBuffers() {
    if (!this.gl) return;
    for (const b of this.buffers) {
      this.gl.deleteBuffer(b.posBuf);
      this.gl.deleteBuffer(b.normBuf);
    }
    this.buffers = [];
  }

  _uploadPart(name, tris, hex, alpha = 1, alwaysSolid = false) {
    if (!tris || tris.length === 0) return;
    const gl = this.gl;
    const posBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
    gl.bufferData(gl.ARRAY_BUFFER, tris, gl.STATIC_DRAW);

    const norms = computeFlatNormals(tris);
    const normBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, normBuf);
    gl.bufferData(gl.ARRAY_BUFFER, norms, gl.STATIC_DRAW);

    this.buffers.push({
      name,
      posBuf,
      normBuf,
      count: tris.length / 3,
      color: hexToRGBNorm(hex),
      alpha,
      alwaysSolid
    });
  }

  setScene(generated, state, hardwareCfg) {
    if (!this.supported) return;
    this._clearBuffers();

    const { layout: L, parts } = generated;
    this.material = state.material || 'pla-matte';
    this.totalZ = L.totalZ;
    this.target = [0, 0, L.totalZ * 0.45];
    this.sceneRadius = Math.max(L.totalW, L.totalH) * 0.65;

    // Auto-frame slightly if first load
    if (!this._hasFramed) {
      this._hasFramed = true;
      this.fitCamera();
    }

    // Upload real printable parts
    this._uploadPart('base', parts.base, state.baseColor, 1.0, false);
    this._uploadPart('text', parts.text, state.textColor, 1.0, false);
    if (parts.icon && parts.icon.length) this._uploadPart('icon', parts.icon, state.iconColor, 1.0, false);
    if (parts.rim && parts.rim.length) this._uploadPart('rim', parts.rim, state.rimColor, 1.0, false);
    if (parts.back_text && parts.back_text.length) this._uploadPart('back_text', parts.back_text, state.textColor, 1.0, false);

    // NFC tag disc inside cavity (shown glowing copper/orange during X-Ray or Z-Slice!)
    this.nfcInfo = L.nfcEnabled ? L.nfcSpec : null;
    if (L.nfcEnabled) {
      const tagTris = buildDiscMesh(
        L.printNfc.x, L.printNfc.y,
        L.nfcSpec.floor + 0.08,
        L.nfcSpec.floor + Math.min(L.nfcSpec.cavityHeight - 0.12, state.nfc.tagThick || 0.8),
        (state.nfc.tagDia || 25) / 2,
        44
      );
      this._uploadPart('nfc_tag', tagTris, '#f97316', 0.96, true);
      const ring = buildSliceRingLines(L.printNfc.x, L.printNfc.y, L.nfcSpec.pauseZ, L.nfcSpec.cavityDia / 2, 52);
      const gl = this.gl;
      gl.bindBuffer(gl.ARRAY_BUFFER, this.nfcRingBuf);
      gl.bufferData(gl.ARRAY_BUFFER, ring, gl.STATIC_DRAW);
      this.nfcRingCount = ring.length / 3;
    } else {
      this.nfcRingCount = 0;
    }

    this.render();
  }

  setMultiPartMesh(parts, dims, { refit = true } = {}) {
    if (!this.supported) return;
    this._clearBuffers();
    this.material = 'pla-matte';
    this.xray = false;
    this.sliceEnabled = false;
    this.nfcInfo = null;
    this.nfcRingCount = 0;

    const w = Number(dims?.width || 40);
    const d = Number(dims?.depth || 40);
    const h = Number(dims?.height || 20);
    this.totalZ = h;
    this.target = [0, 0, h * 0.45];
    this.sceneRadius = Math.max(24, Math.hypot(w, d, h) * 0.54);

    for (const part of parts) {
      if (part.positions && part.positions.length) {
        this._uploadPart(part.key, part.positions, part.color || part.defaultColor || '#1e293b', 1.0, false);
      }
    }
    if (refit) {
      this.yaw = -0.35;
      this.pitch = 0.88;
      this.fitCamera();
    }
    this.render();
  }

  setSingleMesh(positions, colorHex, dims, { refit = true } = {}) {
    this.setMultiPartMesh(
      [{ key: 'product', positions, color: colorHex || '#1e293b' }],
      dims,
      { refit }
    );
  }

  updatePartColor(name, colorHex) {
    const part = this.buffers.find(b => b.name === name);
    if (!part) return;
    part.color = hexToRGBNorm(colorHex);
    this.render();
  }

  fitCamera() {
    this.distance = Math.max(62, Math.min(980, this.sceneRadius * 2.85));
  }

  setCameraPreset(preset) {
    if (preset === 'iso') { this.yaw = -0.34; this.pitch = 0.72; }
    else if (preset === 'front') { this.yaw = 0; this.pitch = 0.06; }
    else if (preset === 'side') { this.yaw = -0.45; this.pitch = 1.38; }
    else if (preset === 'back') { this.yaw = 0; this.pitch = Math.PI - 0.18; }
    else if (preset === 'nfc') { this.yaw = -0.22; this.pitch = 0.56; }
    this.fitCamera();
    this.render();
  }

  zoomBy(delta) {
    this.distance = Math.max(40, Math.min(1100, this.distance + delta));
    this.render();
  }

  resize() {
    if (!this.supported) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(100, this.canvas.clientWidth);
    const h = Math.max(100, this.canvas.clientHeight);
    if (this.canvas.width !== Math.round(w * dpr) || this.canvas.height !== Math.round(h * dpr)) {
      this.canvas.width = Math.round(w * dpr);
      this.canvas.height = Math.round(h * dpr);
    }
    this.gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    this.render();
  }

  render() {
    if (!this.supported) return;
    const gl = this.gl;
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

    const aspect = this.canvas.width / Math.max(1, this.canvas.height);
    const proj = mat4Perspective(38 * Math.PI / 180, aspect, 1, 2500);

    const sinP = Math.sin(this.pitch), cosP = Math.cos(this.pitch);
    const eye = [
      this.target[0] + this.distance * sinP * Math.sin(this.yaw),
      this.target[1] - this.distance * sinP * Math.cos(this.yaw),
      this.target[2] + this.distance * cosP
    ];
    // Handle polar gimbal cleanly
    const up = cosP > 0.995 ? [0, 1, 0] : (cosP < -0.995 ? [0, -1, 0] : [0, 0, 1]);
    const view = mat4LookAt(eye, this.target, up);
    const mvp = mat4Multiply(proj, view);

    // 1) Draw 260 x 260 mm build plate grid + outer border
    if (this.showGrid) {
      gl.useProgram(this.lineProg);
      gl.uniformMatrix4fv(this.lLoc.uMVP, false, mvp);
      gl.uniform4f(this.lLoc.uColor, this.isLight ? 0.35 : 0.58, this.isLight ? 0.42 : 0.64, this.isLight ? 0.55 : 0.74, this.isLight ? 0.24 : 0.18);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.gridBuf);
      gl.enableVertexAttribArray(this.lLoc.aPos);
      gl.vertexAttribPointer(this.lLoc.aPos, 3, gl.FLOAT, false, 0, 0);
      gl.drawArrays(gl.LINES, 0, this.gridVerts.length / 3);

      gl.uniform4f(this.lLoc.uColor, this.isLight ? 0.15 : 1.0, this.isLight ? 0.25 : 0.35, this.isLight ? 0.42 : 0.12, this.isLight ? 0.42 : 0.48);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.plateBorderBuf);
      gl.vertexAttribPointer(this.lLoc.aPos, 3, gl.FLOAT, false, 0, 0);
      gl.drawArrays(gl.LINES, 0, this.plateBorderVerts.length / 3);
    }

    // Material gloss settings
    let shininess = 18, specStrength = 0.08;
    if (this.material === 'pla-silk') { shininess = 46; specStrength = 0.36; }
    else if (this.material === 'resin-gloss') { shininess = 90; specStrength = 0.55; }
    else if (this.material === 'tpu-flex') { shininess = 10; specStrength = 0.05; }

    gl.useProgram(this.meshProg);
    gl.uniformMatrix4fv(this.mLoc.uMVP, false, mvp);
    gl.uniform3f(this.mLoc.uEye, eye[0], eye[1], eye[2]);
    gl.uniform1f(this.mLoc.uSliceZ, this.sliceZ);
    gl.uniform1f(this.mLoc.uEnableSlice, this.sliceEnabled ? 1.0 : 0.0);

    // Pass 1: Opaque parts (skip nfc_tag unless xray or slice enabled, so it stays properly hidden inside)
    const showNfcDisc = Boolean(this.nfcInfo && (this.xray || this.sliceEnabled));
    for (const b of this.buffers) {
      if (b.name === 'nfc_tag' && !showNfcDisc) continue;
      if (this.xray && b.name === 'base') continue;
      const isHw = b.name === 'hardware';
      const isNfc = b.name === 'nfc_tag';
      gl.uniform3fv(this.mLoc.uColor, b.color);
      gl.uniform1f(this.mLoc.uAlpha, isNfc ? 0.96 : b.alpha);
      gl.uniform1f(this.mLoc.uShininess, isHw ? 96 : (isNfc ? 40 : shininess));
      gl.uniform1f(this.mLoc.uSpecStrength, isHw ? 0.65 : (isNfc ? 0.32 : specStrength));
      if (b.alwaysSolid) gl.uniform1f(this.mLoc.uEnableSlice, 0.0);
      else gl.uniform1f(this.mLoc.uEnableSlice, this.sliceEnabled ? 1.0 : 0.0);

      gl.bindBuffer(gl.ARRAY_BUFFER, b.posBuf);
      gl.enableVertexAttribArray(this.mLoc.aPos);
      gl.vertexAttribPointer(this.mLoc.aPos, 3, gl.FLOAT, false, 0, 0);

      gl.bindBuffer(gl.ARRAY_BUFFER, b.normBuf);
      gl.enableVertexAttribArray(this.mLoc.aNorm);
      gl.vertexAttribPointer(this.mLoc.aNorm, 3, gl.FLOAT, false, 0, 0);
      gl.drawArrays(gl.TRIANGLES, 0, b.count);
    }

    // Pass 2: Translucent X-Ray base drawn over NFC disc
    if (this.xray) {
      const base = this.buffers.find(b => b.name === 'base');
      if (base) {
        gl.depthMask(false);
        gl.uniform3fv(this.mLoc.uColor, base.color);
        gl.uniform1f(this.mLoc.uAlpha, 0.30);
        gl.uniform1f(this.mLoc.uShininess, 28);
        gl.uniform1f(this.mLoc.uSpecStrength, 0.12);
        gl.uniform1f(this.mLoc.uEnableSlice, this.sliceEnabled ? 1.0 : 0.0);
        gl.bindBuffer(gl.ARRAY_BUFFER, base.posBuf);
        gl.enableVertexAttribArray(this.mLoc.aPos);
        gl.vertexAttribPointer(this.mLoc.aPos, 3, gl.FLOAT, false, 0, 0);
        gl.bindBuffer(gl.ARRAY_BUFFER, base.normBuf);
        gl.enableVertexAttribArray(this.mLoc.aNorm);
        gl.vertexAttribPointer(this.mLoc.aNorm, 3, gl.FLOAT, false, 0, 0);
        gl.drawArrays(gl.TRIANGLES, 0, base.count);
        gl.depthMask(true);
      }
    }

    // Highlight NFC pause ring outline when xray/slice active
    if (showNfcDisc && this.nfcRingCount > 0) {
      gl.useProgram(this.lineProg);
      gl.uniformMatrix4fv(this.lLoc.uMVP, false, mvp);
      gl.uniform4f(this.lLoc.uColor, 0.98, 0.52, 0.12, 0.95);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.nfcRingBuf);
      gl.enableVertexAttribArray(this.lLoc.aPos);
      gl.vertexAttribPointer(this.lLoc.aPos, 3, gl.FLOAT, false, 0, 0);
      gl.drawArrays(gl.LINES, 0, this.nfcRingCount);
    }
  }

  capturePNG() {
    try {
      this.render();
      return this.canvas.toDataURL('image/png');
    } catch {
      return null;
    }
  }
}
