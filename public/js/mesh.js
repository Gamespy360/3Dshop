// Pure-JS Parametric Keychain 3D Mesh Engine + Binary STL & ZIP Writers
// Pipeline: Canvas2D rasterization (any font/Unicode/icon/contour) -> Subpixel Marching Squares
//           -> RDP simplification -> Signed-area containment tree -> Earcut hole-bridge triangulation
//           -> Strictly watertight manifold 3D extrusion (with optional NFC mid-print internal cavity!)

import { getFontDef, getIconDef, getNfcSpecs } from './config.js';

const POCKET_DEPTH_FLUSH = 0.6;
const POCKET_DEPTH_RECESSED = 0.8;
const BACK_TEXT_DEPTH = 0.4;

// -------------------- SMALL GEOMETRY HELPERS --------------------
function signedArea(ring) {
  let a = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    a += (ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1]);
  }
  return a * 0.5;
}

function pointInPolygon(px, py, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0], yi = ring[i][1];
    const xj = ring[j][0], yj = ring[j][1];
    const intersect = ((yi > py) !== (yj > py)) &&
      (px < (xj - xi) * (py - yi) / ((yj - yi) || 1e-12) + xi);
    if (intersect) inside = !inside;
  }
  return inside;
}

function snapCoord(v) {
  return Math.round(v * 10000) / 10000;
}

function cleanRing(pts, minDist = 0.02) {
  const out = [];
  for (let i = 0; i < pts.length; i++) {
    const p = [snapCoord(pts[i][0]), snapCoord(pts[i][1])];
    if (out.length === 0) {
      out.push(p);
    } else {
      const prev = out[out.length - 1];
      if (Math.hypot(p[0] - prev[0], p[1] - prev[1]) >= minDist) {
        out.push(p);
      }
    }
  }
  while (out.length > 2) {
    const a = out[0], b = out[out.length - 1];
    if (Math.hypot(a[0] - b[0], a[1] - b[1]) < minDist) out.pop();
    else break;
  }
  // Drop strictly collinear vertices
  let changed = true;
  let guard = 0;
  while (changed && out.length > 3 && guard++ < 8) {
    changed = false;
    const filtered = [];
    const n = out.length;
    for (let i = 0; i < n; i++) {
      const p0 = out[(i - 1 + n) % n];
      const p1 = out[i];
      const p2 = out[(i + 1) % n];
      const cross = (p1[0] - p0[0]) * (p2[1] - p0[1]) - (p1[1] - p0[1]) * (p2[0] - p0[0]);
      const segLen = Math.hypot(p2[0] - p0[0], p2[1] - p0[1]);
      if (segLen > 1e-9 && Math.abs(cross) / segLen < 0.0025) {
        changed = true;
      } else {
        filtered.push(p1);
      }
    }
    if (filtered.length >= 3) {
      out.length = 0;
      for (const p of filtered) out.push(p);
    }
  }
  return out;
}

function perpDist(p, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-12) return Math.hypot(p[0] - a[0], p[1] - a[1]);
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / lenSq));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

function rdpOpen(pts, eps) {
  if (pts.length <= 2) return pts.slice();
  const stack = [[0, pts.length - 1]];
  const keep = new Uint8Array(pts.length);
  keep[0] = 1;
  keep[pts.length - 1] = 1;
  while (stack.length > 0) {
    const [start, end] = stack.pop();
    let maxD = -1, idx = -1;
    for (let i = start + 1; i < end; i++) {
      const d = perpDist(pts[i], pts[start], pts[end]);
      if (d > maxD) { maxD = d; idx = i; }
    }
    if (maxD > eps && idx !== -1) {
      keep[idx] = 1;
      stack.push([start, idx], [idx, end]);
    }
  }
  const out = [];
  for (let i = 0; i < pts.length; i++) if (keep[i]) out.push(pts[i]);
  return out;
}

function simplifyClosed(ring, eps) {
  if (ring.length < 6) return cleanRing(ring);
  // Split at the two farthest vertices so seam never skews
  let iA = 0, maxX = -Infinity;
  for (let i = 0; i < ring.length; i++) {
    if (ring[i][0] > maxX) { maxX = ring[i][0]; iA = i; }
  }
  let iB = 0, maxD = -1;
  for (let i = 0; i < ring.length; i++) {
    const d = (ring[i][0] - ring[iA][0]) ** 2 + (ring[i][1] - ring[iA][1]) ** 2;
    if (d > maxD) { maxD = d; iB = i; }
  }
  const part1 = [], part2 = [];
  for (let i = iA; ; i = (i + 1) % ring.length) { part1.push(ring[i]); if (i === iB) break; }
  for (let i = iB; ; i = (i + 1) % ring.length) { part2.push(ring[i]); if (i === iA) break; }
  const s1 = rdpOpen(part1, eps);
  const s2 = rdpOpen(part2, eps);
  return cleanRing([...s1.slice(0, -1), ...s2.slice(0, -1)], 0.02);
}

// -------------------- SUBPIXEL MARCHING SQUARES --------------------
// field: Float32Array (0..1) of size w * h with guaranteed zero border.
// Converts pixel coordinates directly into STL print coords (+X right, +Y up).
function extractGroups(field, w, h, iso, minX, maxY, scale, simplifyEps = 0.06, minArea = 0.09) {
  const edgePts = new Map();
  const adj = new Map();

  function interp(a, b) {
    const d = b - a;
    if (Math.abs(d) < 1e-6) return 0.5;
    return Math.max(0.02, Math.min(0.98, (iso - a) / d));
  }

  function getEdge(kind, gx, gy, t) {
    const key = kind === 0 ? `h:${gy}:${gx}` : `v:${gy}:${gx}`;
    if (!edgePts.has(key)) {
      const px = kind === 0 ? gx + t : gx;
      const py = kind === 0 ? gy : gy + t;
      edgePts.set(key, [snapCoord(minX + px / scale), snapCoord(maxY - py / scale)]);
    }
    return key;
  }

  function addSeg(k1, k2) {
    if (k1 === k2) return;
    let list = adj.get(k1);
    if (!list) { list = []; adj.set(k1, list); }
    list.push(k2);
  }

  for (let y = 0; y < h - 1; y++) {
    const row = y * w;
    const nextRow = (y + 1) * w;
    for (let x = 0; x < w - 1; x++) {
      const tl = field[row + x];
      const tr = field[row + x + 1];
      const br = field[nextRow + x + 1];
      const bl = field[nextRow + x];
      const mask = (tl >= iso ? 8 : 0) | (tr >= iso ? 4 : 0) | (br >= iso ? 2 : 0) | (bl >= iso ? 1 : 0);
      if (mask === 0 || mask === 15) continue;

      const e0 = () => getEdge(0, x, y, interp(tl, tr));
      const e1 = () => getEdge(1, x + 1, y, interp(tr, br));
      const e2 = () => getEdge(0, x, y + 1, interp(bl, br));
      const e3 = () => getEdge(1, x, y, interp(tl, bl));

      switch (mask) {
        case 1: addSeg(e3(), e2()); break;
        case 2: addSeg(e2(), e1()); break;
        case 3: addSeg(e3(), e1()); break;
        case 4: addSeg(e1(), e0()); break;
        case 5: {
          const avg = (tl + tr + br + bl) * 0.25;
          if (avg >= iso) { addSeg(e3(), e0()); addSeg(e1(), e2()); }
          else { addSeg(e3(), e2()); addSeg(e1(), e0()); }
          break;
        }
        case 6: addSeg(e2(), e0()); break;
        case 7: addSeg(e3(), e0()); break;
        case 8: addSeg(e0(), e3()); break;
        case 9: addSeg(e0(), e2()); break;
        case 10: {
          const avg = (tl + tr + br + bl) * 0.25;
          if (avg >= iso) { addSeg(e0(), e1()); addSeg(e2(), e3()); }
          else { addSeg(e0(), e3()); addSeg(e2(), e1()); }
          break;
        }
        case 11: addSeg(e0(), e1()); break;
        case 12: addSeg(e1(), e3()); break;
        case 13: addSeg(e1(), e2()); break;
        case 14: addSeg(e2(), e3()); break;
      }
    }
  }

  // Stitch directed segments into closed loops
  const loops = [];
  for (const [startKey, list] of adj.entries()) {
    while (list.length > 0) {
      const loopKeys = [startKey];
      let curr = list.pop();
      let safety = 0;
      while (curr !== startKey && safety++ < 250000) {
        loopKeys.push(curr);
        const nxt = adj.get(curr);
        if (!nxt || nxt.length === 0) break;
        curr = nxt.pop();
      }
      if (curr === startKey && loopKeys.length >= 4) {
        const raw = loopKeys.map(k => edgePts.get(k));
        const simp = simplifyClosed(raw, simplifyEps);
        if (simp.length >= 3) {
          const area = Math.abs(signedArea(simp));
          if (area >= minArea) {
            loops.push({ ring: simp, area });
          }
        }
      }
    }
  }

  return buildContainmentGroups(loops);
}

// Builds exact outer-with-holes groups from nesting parity (works for arbitrary depth:
// e.g. outer tag -> hole letter 'O' -> island inside 'O' -> hole inside icon!)
function buildContainmentGroups(loops) {
  // Sort largest area first so parents always precede children
  loops.sort((a, b) => b.area - a.area);
  const parent = new Array(loops.length).fill(-1);
  const depth = new Array(loops.length).fill(0);

  for (let i = 0; i < loops.length; i++) {
    const testPt = loops[i].ring[0];
    for (let j = i - 1; j >= 0; j--) {
      if (pointInPolygon(testPt[0], testPt[1], loops[j].ring)) {
        parent[i] = j;
        depth[i] = depth[j] + 1;
        break;
      }
    }
  }

  const groups = [];
  const groupIdxByLoop = new Map();

  for (let i = 0; i < loops.length; i++) {
    const ring = loops[i].ring.slice();
    const isOuter = depth[i] % 2 === 0;
    const sa = signedArea(ring);
    if (isOuter) {
      if (sa < 0) ring.reverse(); // enforce CCW outer
      groupIdxByLoop.set(i, groups.length);
      groups.push({ outer: ring, holes: [] });
    } else {
      if (sa > 0) ring.reverse(); // enforce CW hole
      const gIdx = groupIdxByLoop.get(parent[i]);
      if (gIdx !== undefined) groups[gIdx].holes.push(ring);
    }
  }
  return groups;
}

// -------------------- EAR-CLIPPING TRIANGULATOR WITH HOLE BRIDGING --------------------
function orientArea(a, b, c) {
  return (b.y - a.y) * (c.x - b.x) - (b.x - a.x) * (c.y - b.y);
}

function pointInTri(ax, ay, bx, by, cx, cy, px, py) {
  const d1 = (cx - px) * (ay - py) - (ax - px) * (cy - py);
  const d2 = (ax - px) * (by - py) - (bx - px) * (ay - py);
  const d3 = (bx - px) * (cy - py) - (cx - px) * (by - py);
  return (d1 <= 0 && d2 <= 0 && d3 <= 0) || (d1 >= 0 && d2 >= 0 && d3 >= 0);
}

function makeNode(x, y, idx) {
  return { x, y, i: idx, prev: null, next: null };
}

function insertNode(x, y, idx, last) {
  const n = makeNode(x, y, idx);
  if (!last) { n.prev = n; n.next = n; }
  else { n.next = last.next; n.prev = last; last.next.prev = n; last.next = n; }
  return n;
}

function removeNode(n) {
  n.next.prev = n.prev;
  n.prev.next = n.next;
}

function linkedListFromRing(ring, coords, wantCCW) {
  let last = null;
  const sa = signedArea(ring);
  const reverse = wantCCW ? (sa < 0) : (sa > 0);
  if (reverse) {
    for (let i = ring.length - 1; i >= 0; i--) {
      const idx = coords.length / 2;
      coords.push(ring[i][0], ring[i][1]);
      last = insertNode(ring[i][0], ring[i][1], idx, last);
    }
  } else {
    for (let i = 0; i < ring.length; i++) {
      const idx = coords.length / 2;
      coords.push(ring[i][0], ring[i][1]);
      last = insertNode(ring[i][0], ring[i][1], idx, last);
    }
  }
  return last ? last.next : null;
}

function samePt(a, b) {
  return Math.abs(a.x - b.x) < 1e-6 && Math.abs(a.y - b.y) < 1e-6;
}

// Removes ONLY exact duplicate adjacent nodes so cap boundary vertices ALWAYS stay 1:1 with wall vertices!
function removeExactDuplicates(start) {
  if (!start) return start;
  let p = start, again, guard = 0;
  do {
    again = false;
    if (samePt(p, p.next)) {
      if (p === p.next || p.next === p.prev) break;
      removeNode(p);
      p = start = p.prev;
      again = true;
    } else {
      p = p.next;
    }
  } while ((again || p !== start) && guard++ < 100000);
  return start;
}

function getLeftmost(start) {
  let p = start, leftmost = start;
  do {
    if (p.x < leftmost.x || (p.x === leftmost.x && p.y < leftmost.y)) leftmost = p;
    p = p.next;
  } while (p !== start);
  return leftmost;
}

function sectorContainsSector(m, p) {
  return orientArea(m.prev, m, p.prev) < 0 && orientArea(p.next, m, m.next) < 0;
}

function segsCrossOrTouch(ax, ay, bx, by, cx, cy, dx, dy) {
  const o = (px, py, qx, qy, rx, ry) => (qy - py) * (rx - qx) - (qx - px) * (ry - qy);
  const d1 = o(ax, ay, bx, by, cx, cy);
  const d2 = o(ax, ay, bx, by, dx, dy);
  const d3 = o(cx, cy, dx, dy, ax, ay);
  const d4 = o(cx, cy, dx, dy, bx, by);
  const eps = 1e-9;
  if (((d1 > eps && d2 < -eps) || (d1 < -eps && d2 > eps)) &&
      ((d3 > eps && d4 < -eps) || (d3 < -eps && d4 > eps))) {
    return true;
  }
  const onSeg = (px, py, qx, qy, rx, ry) =>
    qx <= Math.max(px, rx) + eps && qx >= Math.min(px, rx) - eps &&
    qy <= Math.max(py, ry) + eps && qy >= Math.min(py, ry) - eps;
  if (Math.abs(d1) <= eps && onSeg(ax, ay, cx, cy, bx, by)) return true;
  if (Math.abs(d2) <= eps && onSeg(ax, ay, dx, dy, bx, by)) return true;
  if (Math.abs(d3) <= eps && onSeg(cx, cy, ax, ay, dx, dy)) return true;
  if (Math.abs(d4) <= eps && onSeg(cx, cy, bx, by, dx, dy)) return true;
  return false;
}

function segmentClearOfLoop(a, b, loopStart) {
  let e = loopStart;
  let guard = 0;
  do {
    const e2 = e.next;
    if (!samePt(e, a) && !samePt(e2, a) && !samePt(e, b) && !samePt(e2, b)) {
      if (segsCrossOrTouch(a.x, a.y, b.x, b.y, e.x, e.y, e2.x, e2.y)) return false;
    }
    e = e2;
  } while (e !== loopStart && guard++ < 200000);
  return true;
}

function findHoleBridgeExact(hole, outerNode, remainingHoles) {
  const candidates = [];
  let p = outerNode;
  let guard = 0;
  do {
    if (!samePt(p, hole)) {
      const dx = p.x - hole.x, dy = p.y - hole.y;
      candidates.push({ node: p, d2: dx * dx + dy * dy });
    }
    p = p.next;
  } while (p !== outerNode && guard++ < 200000);

  candidates.sort((a, b) => a.d2 - b.d2);

  for (const c of candidates) {
    const cand = c.node;
    if (!locallyInside(cand, hole) || !locallyInside(hole, cand)) continue;
    if (!segmentClearOfLoop(hole, cand, outerNode)) continue;
    let clear = true;
    for (let i = 0; i < remainingHoles.length; i++) {
      if (!segmentClearOfLoop(hole, cand, remainingHoles[i])) {
        clear = false;
        break;
      }
    }
    if (clear) return cand;
  }

  return findHoleBridge(hole, outerNode);
}

function findHoleBridge(hole, outerNode) {
  let p = outerNode;
  const hx = hole.x, hy = hole.y;
  let qx = -Infinity, m = null;

  do {
    if (hy <= p.y && hy >= p.next.y && p.next.y !== p.y) {
      const x = p.x + (hy - p.y) * (p.next.x - p.x) / (p.next.y - p.y);
      if (x <= hx && x > qx) {
        qx = x;
        m = p.x < p.next.x ? p : p.next;
        if (x === hx) return m;
      }
    }
    p = p.next;
  } while (p !== outerNode);

  if (!m) return null;

  const stop = m;
  const mx = m.x, my = m.y;
  let tanMin = Infinity;
  p = m;

  do {
    if (hx >= p.x && p.x >= mx && hx !== p.x &&
        pointInTri(hy < my ? hx : qx, hy, mx, my, hy < my ? qx : hx, hy, p.x, p.y)) {
      const tan = Math.abs(hy - p.y) / (hx - p.x);
      if (locallyInside(p, hole) &&
          (tan < tanMin || (tan === tanMin && (p.x > m.x || (p.x === m.x && sectorContainsSector(m, p)))))) {
        m = p;
        tanMin = tan;
      }
    }
    p = p.next;
  } while (p !== stop);

  return m;
}

function locallyInside(a, b) {
  return orientArea(a.prev, a, a.next) < 0
    ? orientArea(a, b, a.next) >= 0 && orientArea(a, a.prev, b) >= 0
    : orientArea(a, b, a.prev) < 0 || orientArea(a, a.next, b) < 0;
}

function splitPolygon(a, b, coords) {
  const a2 = makeNode(a.x, a.y, a.i);
  const b2 = makeNode(b.x, b.y, b.i);
  const an = a.next;
  const bp = b.prev;
  a.next = b;
  b.prev = a;
  a2.next = an;
  an.prev = a2;
  b2.next = a2;
  a2.prev = b2;
  bp.next = b2;
  b2.prev = bp;
  return b2;
}

function eliminateHole(hole, outerNode, coords, remainingHoles) {
  const bridge = findHoleBridgeExact(hole, outerNode, remainingHoles || []);
  if (!bridge) return outerNode;
  splitPolygon(bridge, hole, coords);
  return outerNode;
}

function isEar(ear, allowZeroArea = false) {
  const a = ear.prev, b = ear, c = ear.next;
  const area = orientArea(a, b, c);
  if (allowZeroArea ? area > 1e-10 : area >= 0) return false;
  let p = ear.next.next;
  while (p !== ear.prev) {
    if (!samePt(p, a) && !samePt(p, b) && !samePt(p, c) &&
        pointInTri(a.x, a.y, b.x, b.y, c.x, c.y, p.x, p.y)) {
      return false;
    }
    p = p.next;
  }
  // Ensure new diagonal (a -> c) never crosses any non-incident edge (handles multi-hole & duplicate bridge seams)
  if (!segmentClearOfLoop(a, c, ear)) return false;
  return true;
}

// Verify earcut orientArea sign on CCW triangle (0,0)->(1,0)->(0,1):
// orientArea(a,b,c) = (b.y-a.y)*(c.x-b.x) - (b.x-a.x)*(c.y-b.y) = 0*(-1) - 1*1 = -1 (< 0) -> EAR! Correct!
function triangulateGroup(group) {
  const coords = [];
  let outerNode = linkedListFromRing(group.outer, coords, true);
  if (!outerNode) return { coords, tris: [] };

  if (group.holes && group.holes.length > 0) {
    const queue = [];
    for (const h of group.holes) {
      const hNode = linkedListFromRing(h, coords, false);
      if (hNode) {
        queue.push(getLeftmost(hNode));
      }
    }
    queue.sort((a, b) => a.x - b.x || a.y - b.y);
    for (let qi = 0; qi < queue.length; qi++) {
      outerNode = eliminateHole(queue[qi], outerNode, coords, queue.slice(qi));
    }
  }

  outerNode = removeExactDuplicates(outerNode);
  const tris = [];
  let ear = outerNode;
  let stop = ear;
  let pass = 0;
  let guard = 0;

  while (ear && ear.prev !== ear.next && guard++ < 200000) {
    const prev = ear.prev;
    const next = ear.next;
    // Skip zero-area bridge backtrack triangles cleanly without deleting wall vertices
    if (samePt(prev, next)) {
      removeNode(ear);
      removeNode(next);
      ear = prev.next;
      stop = ear;
      pass = 0;
      continue;
    }
    if (isEar(ear, pass > 0)) {
      const oa = orientArea(prev, ear, next);
      if (oa < -1e-10) {
        tris.push(prev.i, ear.i, next.i);
      }
      removeNode(ear);
      ear = next.next;
      stop = next.next;
      pass = 0;
      continue;
    }
    ear = next;
    if (ear === stop) {
      if (pass === 0) {
        pass = 1;
        stop = ear;
      } else {
        break;
      }
    }
  }

  return { coords, tris };
}

// -------------------- 3D MESH BUILDER (WATERTIGHT TRIANGLES) --------------------
// Flat Float32 array of vertices per triangle: [ax,ay,az, bx,by,bz, cx,cy,cz, ...]
function createMeshBuilder() {
  const data = [];
  return {
    addTri(ax, ay, az, bx, by, bz, cx, cy, cz) {
      // Skip degenerate micro triangles
      const ux = bx - ax, uy = by - ay, uz = bz - az;
      const vx = cx - ax, vy = cy - ay, vz = cz - az;
      const nx = uy * vz - uz * vy;
      const ny = uz * vx - ux * vz;
      const nz = ux * vy - uy * vx;
      if (nx * nx + ny * ny + nz * nz < 1e-14) return;
      data.push(ax, ay, az, bx, by, bz, cx, cy, cz);
    },
    addCap(group, z, normalUp) {
      const { coords, tris } = triangulateGroup(group);
      for (let i = 0; i < tris.length; i += 3) {
        const i0 = tris[i] * 2, i1 = tris[i + 1] * 2, i2 = tris[i + 2] * 2;
        if (normalUp) {
          this.addTri(coords[i0], coords[i0 + 1], z, coords[i1], coords[i1 + 1], z, coords[i2], coords[i2 + 1], z);
        } else {
          this.addTri(coords[i0], coords[i0 + 1], z, coords[i2], coords[i2 + 1], z, coords[i1], coords[i1 + 1], z);
        }
      }
    },
    addWalls(ring, z0, z1) {
      const n = ring.length;
      for (let i = 0; i < n; i++) {
        const p0 = ring[i];
        const p1 = ring[(i + 1) % n];
        // Outward normal for CCW outer or CW hole: (p1-p0) x (0,0,1)
        this.addTri(p0[0], p0[1], z0, p1[0], p1[1], z0, p1[0], p1[1], z1);
        this.addTri(p0[0], p0[1], z0, p1[0], p1[1], z1, p0[0], p0[1], z1);
      }
    },
    addGroupsExtruded(groups, z0, z1) {
      if (z1 - z0 <= 1e-4) return;
      for (const g of groups) {
        this.addCap(g, z1, true);
        this.addCap(g, z0, false);
        this.addWalls(g.outer, z0, z1);
        for (const h of g.holes) this.addWalls(h, z0, z1);
      }
    },
    addCirclePocket(cx, cy, radius, z0, z1, segments = 48) {
      // Closed internal air cavity: floor (+Z), ceiling (-Z), wall pointing inward (CW loop)
      const ringCCW = [];
      for (let i = 0; i < segments; i++) {
        const a = (i / segments) * Math.PI * 2;
        ringCCW.push([snapCoord(cx + Math.cos(a) * radius), snapCoord(cy + Math.sin(a) * radius)]);
      }
      const ringCW = ringCCW.slice().reverse();
      // Floor disc at z0 facing +Z (up into pocket)
      for (let i = 0; i < segments; i++) {
        const p0 = ringCCW[i], p1 = ringCCW[(i + 1) % segments];
        this.addTri(cx, cy, z0, p0[0], p0[1], z0, p1[0], p1[1], z0);
      }
      // Ceiling disc at z1 facing -Z (down into pocket)
      for (let i = 0; i < segments; i++) {
        const p0 = ringCCW[i], p1 = ringCCW[(i + 1) % segments];
        this.addTri(cx, cy, z1, p1[0], p1[1], z1, p0[0], p0[1], z1);
      }
      // Inner cylinder walls pointing inward (CW ring)
      this.addWalls(ringCW, z0, z1);
    },
    addTopPocketFromGroups(groups, zBottom, zTop) {
      // Pocket open at zTop: bottom floor (+Z), side walls pointing inward (reversed ring winding)
      for (const g of groups) {
        this.addCap(g, zBottom, true);
        this.addWalls(g.outer.slice().reverse(), zBottom, zTop);
        for (const h of g.holes) this.addWalls(h.slice().reverse(), zBottom, zTop);
      }
    },
    addBottomPocketFromGroups(groups, zBottom, zTop) {
      // Pocket open at zBottom (for flush back engraving): ceiling (-Z), side walls pointing inward
      for (const g of groups) {
        this.addCap(g, zTop, false);
        this.addWalls(g.outer.slice().reverse(), zBottom, zTop);
        for (const h of g.holes) this.addWalls(h.slice().reverse(), zBottom, zTop);
      }
    },
    mergeFrom(other) {
      for (let i = 0; i < other.length; i++) data.push(other[i]);
    },
    build() {
      return new Float32Array(data);
    }
  };
}

// Helper: combine base outer groups with nested pocket cutout groups on a shared flat face.
// Sorts largest-first and assigns each cutout to its SMALLEST enclosing polygon so arbitrary nesting
// (e.g. Consolas/Cascadia dotted '0' -> outer ring -> eye island -> center dot!) stays 100% non-nested & watertight!
function buildGroupsWithCutouts(outerGroups, cutoutGroups) {
  const result = outerGroups.map(g => ({ outer: g.outer, holes: g.holes.slice() }));
  const sorted = cutoutGroups.slice().sort((a, b) => Math.abs(signedArea(b.outer)) - Math.abs(signedArea(a.outer)));
  for (const cg of sorted) {
    const testPt = cg.outer[0];
    let best = null, bestArea = Infinity;
    for (const rg of result) {
      const a = Math.abs(signedArea(rg.outer));
      if (a < bestArea && pointInPolygon(testPt[0], testPt[1], rg.outer)) {
        best = rg;
        bestArea = a;
      }
    }
    if (best) {
      const holeCopy = cg.outer.slice();
      if (signedArea(holeCopy) > 0) holeCopy.reverse();
      best.holes.push(holeCopy);
    }
    for (const island of cg.holes) {
      const islandCopy = island.slice();
      if (signedArea(islandCopy) < 0) islandCopy.reverse();
      result.push({ outer: islandCopy, holes: [] });
    }
  }
  return result;
}

// -------------------- LAYOUT & PARAMETRIC DIMENSIONS (in mm) --------------------
function measureTextMetrics(ctx, text, fontSizePx, fontDef) {
  if (!text) return { w: 0, h: 0, asc: 0, desc: 0, left: 0, right: 0, cxOffset: 0 };
  ctx.font = `${fontDef.weight} ${fontSizePx}px ${fontDef.css}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  if ('letterSpacing' in ctx) ctx.letterSpacing = `${fontSizePx * fontDef.ls}px`;
  const m = ctx.measureText(text);
  const asc = Number.isFinite(m.actualBoundingBoxAscent) && m.actualBoundingBoxAscent > 0
    ? m.actualBoundingBoxAscent
    : fontSizePx * 0.72;
  const desc = Number.isFinite(m.actualBoundingBoxDescent)
    ? Math.max(0, m.actualBoundingBoxDescent)
    : fontSizePx * 0.08;
  const left = Number.isFinite(m.actualBoundingBoxLeft)
    ? m.actualBoundingBoxLeft
    : m.width / 2;
  const right = Number.isFinite(m.actualBoundingBoxRight)
    ? m.actualBoundingBoxRight
    : m.width / 2;
  const w = Math.max(left + right, fontSizePx * 0.28);
  const h = Math.max(asc + desc, fontSizePx * 0.55);
  return { w, h, asc, desc, left, right, cxOffset: (left - right) / 2 };
}

export function computeLayout(state) {
  const dummy = document.createElement('canvas');
  const ctx = dummy.getContext('2d');
  const mScale = 10;

  const fontDef = getFontDef(state.font);
  const nameStr = (state.name || 'NAME').trim() || 'NAME';
  const subStr = (state.line2 || '').trim();
  const hasIcon = state.icon !== 'none' && Boolean(getIconDef(state.icon).src || getIconDef(state.icon).path || getIconDef(state.icon).svg);

  const mainM = measureTextMetrics(ctx, nameStr, state.fontSize * mScale, fontDef);
  const mainW = mainM.w / mScale;
  const mainH = mainM.h / mScale;
  const mainAsc = mainM.asc / mScale;
  const mainDesc = mainM.desc / mScale;
  const mainCxOffset = mainM.cxOffset / mScale;

  const iconDef = hasIcon ? getIconDef(state.icon) : null;
  const iconEntry = (iconDef && iconDef.src) ? iconImageCache.get(iconDef.src) : null;
  const iconAspect = iconEntry ? iconEntry.aspect : 1;
  // Lock icon's visible height identically to the measured optical text height
  const iconH = hasIcon ? mainH : 0;
  const iconW = hasIcon ? iconH * iconAspect : 0;

  const subSize = Math.max(4.4, state.fontSize * 0.36);
  const subFont = { ...fontDef, ls: 0.08, weight: '800' };
  const subM = subStr ? measureTextMetrics(ctx, subStr, subSize * mScale, subFont) : { w: 0, h: 0, asc: 0, desc: 0, cxOffset: 0 };
  const subW = subM.w / mScale;
  const subCxOffset = subM.cxOffset / mScale;

  const textBlockW = Math.max(mainW, subW);
  const lineGap = subStr ? 1.8 : 0;
  const textBlockH = mainH + (subStr ? subM.h / mScale + lineGap : 0);

  const gap = hasIcon ? +Math.max(1.8, Math.min(3.4, mainH * 0.24)).toFixed(2) : 0;
  let contentW = textBlockW, contentH = textBlockH;
  let iconCx = 0, iconCy = 0, textCx = 0, textCy = 0;

  if (hasIcon) {
    if (state.iconPos === 'left') {
      contentW = iconW + gap + textBlockW;
      contentH = Math.max(iconH, textBlockH);
      iconCx = -contentW / 2 + iconW / 2;
      textCx = -contentW / 2 + iconW + gap + textBlockW / 2;
    } else if (state.iconPos === 'right') {
      contentW = textBlockW + gap + iconW;
      contentH = Math.max(iconH, textBlockH);
      textCx = -contentW / 2 + textBlockW / 2;
      iconCx = contentW / 2 - iconW / 2;
    } else {
      contentW = Math.max(iconW, textBlockW);
      contentH = iconH + 2.0 + textBlockH;
      iconCy = -contentH / 2 + iconH / 2;
      textCy = contentH / 2 - textBlockH / 2;
    }
  }

  const pad = state.padding;
  const holeR = state.holeDia / 2;
  const tabR = holeR + 2.8;
  const hasHole = state.holePos !== 'none';
  // Pill & Rounded keep side holes cleanly inside; top hole uses a snug blended ear so the name stays vertically centered
  const effectiveMount = ((state.shape === 'pill' || state.shape === 'rounded') && !state.holePos.startsWith('top'))
    ? 'inside'
    : state.holeMount;

  // NFC mid-print slot guardrails
  const nfcEnabled = Boolean(state.nfc && state.nfc.enabled);
  const nfcSpec = getNfcSpecs(state.nfc || {});
  const minNfcWall = 2.4;
  const nfcMinBodyD = nfcEnabled ? nfcSpec.cavityDia + minNfcWall * 2 : 0;

  let extraLeft = 0, extraRight = 0, extraTop = 0;
  if (hasHole && effectiveMount === 'inside') {
    const extra = Math.max(2.0, state.holeDia - 0.3);
    if (state.holePos === 'left') extraLeft = extra;
    if (state.holePos === 'right') extraRight = extra;
    if (state.holePos.startsWith('top')) extraTop = extra;
  }

  let bodyW = Math.max(30, contentW + pad * 2 + extraLeft + extraRight);
  let bodyH = Math.max(19, contentH + pad * 2 + extraTop);
  let expandedForNfc = false;
  if (nfcEnabled) {
    if (bodyW < nfcMinBodyD + extraLeft + extraRight) {
      bodyW = nfcMinBodyD + extraLeft + extraRight;
      expandedForNfc = true;
    }
    if (bodyH < nfcMinBodyD + extraTop) {
      bodyH = nfcMinBodyD + extraTop;
      expandedForNfc = true;
    }
  }

  const shiftX = (extraLeft - extraRight) / 2;
  const shiftY = extraTop / 2;

  // Hole center in canvas-centered coords (Y down), inverted to print Y when creating STL
  let hcx = 0, hcy = 0;
  if (hasHole) {
    if (effectiveMount === 'tab') {
      // Snug blended hole tucked right next to the content edge (no detached lollipop gap)
      const tuck = Math.min(1.2, pad * 0.25);
      if (state.holePos === 'left') { hcx = -bodyW / 2 + tuck; hcy = 0; }
      if (state.holePos === 'right') { hcx = bodyW / 2 - tuck; hcy = 0; }
      if (state.holePos === 'top-center') { hcx = 0; hcy = -bodyH / 2 + tuck; }
      if (state.holePos === 'top-left') { hcx = -bodyW / 2 + Math.min(bodyW * 0.22, 12); hcy = -bodyH / 2 + tuck; }
      if (state.holePos === 'top-right') { hcx = bodyW / 2 - Math.min(bodyW * 0.22, 12); hcy = -bodyH / 2 + tuck; }
    } else {
      const inset = holeR + 2.8;
      if (state.holePos === 'left') { hcx = -bodyW / 2 + inset; hcy = 0; }
      if (state.holePos === 'right') { hcx = bodyW / 2 - inset; hcy = 0; }
      if (state.holePos === 'top-center') { hcx = 0; hcy = -bodyH / 2 + inset; }
      if (state.holePos === 'top-left') { hcx = -bodyW / 2 + inset + 2; hcy = -bodyH / 2 + inset; }
      if (state.holePos === 'top-right') { hcx = bodyW / 2 - inset - 2; hcy = -bodyH / 2 + inset; }
    }
  }

  // NFC cavity center (canvas Y-down coordinates -> print Y = -nfcCy)
  const nfcCx = shiftX;
  const nfcCy = shiftY;

  // Keep solid >= 2.2 mm wall between keyring hole and NFC cavity
  if (hasHole && nfcEnabled) {
    const minDist = nfcSpec.cavityDia / 2 + holeR + 2.2;
    const dx = hcx - nfcCx;
    const dy = hcy - nfcCy;
    const dist = Math.hypot(dx, dy);
    if (dist < minDist) {
      if (state.holePos === 'left') hcx = nfcCx - minDist;
      else if (state.holePos === 'right') hcx = nfcCx + minDist;
      else if (state.holePos.startsWith('top')) hcy = nfcCy - Math.sqrt(Math.max(0, minDist * minDist - dx * dx));
    }
  }

  // Enforce baseThick >= minBaseThick when NFC is enabled (and floor >= 1.0 if backText)
  let baseThick = state.baseThick;
  let floorH = nfcSpec.floor;
  if (nfcEnabled) {
    if (state.backText && state.backText.trim() && floorH < 1.0) floorH = 1.0;
    const minNeeded = +(floorH + nfcSpec.cavityHeight + nfcSpec.cover).toFixed(2);
    if (baseThick < minNeeded) baseThick = minNeeded;
  }

  const totalZ = +(baseThick + (state.textStyle === 'raised' ? state.raiseHeight : 0)).toFixed(2);

  // Full bounding box in mm (canvas centered)
  const padBox = 3.5;
  const minX = Math.min(-bodyW / 2, hasHole ? hcx - tabR : 0, nfcEnabled ? nfcCx - nfcMinBodyD / 2 : 0) - padBox;
  const maxX = Math.max(bodyW / 2, hasHole ? hcx + tabR : 0, nfcEnabled ? nfcCx + nfcMinBodyD / 2 : 0) + padBox;
  const minY = Math.min(-bodyH / 2, hasHole ? hcy - tabR : 0, nfcEnabled ? nfcCy - nfcMinBodyD / 2 : 0) - padBox;
  const maxY = Math.max(bodyH / 2, hasHole ? hcy + tabR : 0, nfcEnabled ? nfcCy + nfcMinBodyD / 2 : 0) + padBox;

  const totalW = +(maxX - minX - padBox * 2).toFixed(2);
  const totalH = +(maxY - minY - padBox * 2).toFixed(2);

  // Exact optical ink centering using real Canvas glyph metrics (works across all script/condensed/display fonts!)
  const textCenterX = textCx + shiftX;
  const textDrawX = textCenterX + mainCxOffset;
  const subDrawX = textCenterX + subCxOffset;
  const mainBaselineY = subStr
    ? textCy + shiftY - textBlockH / 2 + mainAsc
    : textCy + shiftY + (mainAsc - mainDesc) / 2;
  const subBaselineY = mainBaselineY + mainDesc + lineGap + (subM.asc / mScale);

  return {
    nameStr, subStr, fontDef, hasIcon, iconW, iconH, iconGap: gap, subSize,
    bodyW, bodyH, totalW, totalH, totalZ, baseThick,
    shiftX, shiftY,
    iconCx: iconCx + shiftX, iconCy: iconCy + shiftY,
    textCx: textCenterX, textDrawX, subDrawX, mainBaselineY, subBaselineY,
    hasHole, hcx, hcy, holeR, tabR, effectiveMount,
    nfcEnabled, nfcCx, nfcCy, nfcMinBodyD, expandedForNfc,
    nfcSpec: { ...nfcSpec, floor: floorH, pauseZ: +(floorH + nfcSpec.cavityHeight).toFixed(2) },
    minX, maxX, minY, maxY,
    printHole: { x: hcx, y: -hcy },
    printNfc: { x: nfcCx, y: -nfcCy }
  };
}

// -------------------- RASTER FIELD GENERATORS --------------------
function makeFieldFromCanvas(w, h, drawFn) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = '#000000';
  ctx.strokeStyle = '#000000';
  drawFn(ctx);
  const img = ctx.getImageData(0, 0, w, h).data;
  const field = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) field[i] = img[i * 4 + 3] / 255;
  // Guarantee closed zero border
  for (let x = 0; x < w; x++) { field[x] = 0; field[(h - 1) * w + x] = 0; }
  for (let y = 0; y < h; y++) { field[y * w] = 0; field[y * w + (w - 1)] = 0; }
  return field;
}

const iconImageCache = new Map();
const iconLoadPromises = new Map();

function cropIconToAlphaBounds(img) {
  const tw = Math.max(1, img.naturalWidth || img.width || 512);
  const th = Math.max(1, img.naturalHeight || img.height || 512);
  const tmp = document.createElement('canvas');
  tmp.width = tw;
  tmp.height = th;
  const tctx = tmp.getContext('2d', { willReadFrequently: true });
  tctx.drawImage(img, 0, 0, tw, th);
  const data = tctx.getImageData(0, 0, tw, th).data;
  let x0 = tw, y0 = th, x1 = -1, y1 = -1;
  for (let y = 0; y < th; y++) {
    for (let x = 0; x < tw; x++) {
      if (data[(y * tw + x) * 4 + 3] > 24) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  if (x1 < x0 || y1 < y0) {
    return { canvas: tmp, aspect: 1 };
  }
  const cw = x1 - x0 + 1;
  const ch = y1 - y0 + 1;
  const cropped = document.createElement('canvas');
  cropped.width = cw;
  cropped.height = ch;
  cropped.getContext('2d').drawImage(tmp, x0, y0, cw, ch, 0, 0, cw, ch);
  return { canvas: cropped, aspect: cw / ch };
}

function buildFilledSilhouetteCanvas(croppedCanvas) {
  const N = 96;
  const maxInner = N - 4;
  const cw = croppedCanvas.width;
  const ch = croppedCanvas.height;
  const fitScale = maxInner / Math.max(cw, ch);
  const innerW = cw * fitScale;
  const innerH = ch * fitScale;
  const ox = (N - innerW) / 2;
  const oy = (N - innerH) / 2;

  const c = document.createElement('canvas');
  c.width = N;
  c.height = N;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.clearRect(0, 0, N, N);
  ctx.drawImage(croppedCanvas, ox, oy, innerW, innerH);
  const id = ctx.getImageData(0, 0, N, N);
  const px = id.data;
  const solid = new Uint8Array(N * N);
  for (let i = 0; i < N * N; i++) {
    if (px[i * 4 + 3] > 100) solid[i] = 1;
  }
  // Flood-fill outside transparent region so closed shapes (cloud, flower, bow, bear) become solid in base.stl
  const outside = new Uint8Array(N * N);
  const queue = new Int32Array(N * N);
  let head = 0, tail = 0;
  const push = idx => {
    if (!solid[idx] && !outside[idx]) {
      outside[idx] = 1;
      queue[tail++] = idx;
    }
  };
  for (let x = 0; x < N; x++) { push(x); push((N - 1) * N + x); }
  for (let y = 0; y < N; y++) { push(y * N); push(y * N + N - 1); }
  while (head < tail) {
    const idx = queue[head++];
    const x = idx % N;
    const y = (idx - x) / N;
    if (x > 0) push(idx - 1);
    if (x < N - 1) push(idx + 1);
    if (y > 0) push(idx - N);
    if (y < N - 1) push(idx + N);
  }
  for (let i = 0; i < N * N; i++) {
    if (outside[i]) {
      px[i * 4 + 3] = 0;
    } else {
      px[i * 4] = 0;
      px[i * 4 + 1] = 0;
      px[i * 4 + 2] = 0;
      px[i * 4 + 3] = 255;
    }
  }
  ctx.putImageData(id, 0, 0);
  // Save binary solid mask (N x N) for exact Euclidean distance-transform dilation
  const mask = new Uint8Array(N * N);
  for (let i = 0; i < N * N; i++) mask[i] = outside[i] ? 0 : 1;
  return { canvas: c, mask, size: N, innerW, innerH };
}

// Exact 1D squared Euclidean distance transform (Felzenszwalb & Huttenlocher)
function dt1d(f, n, out, v, z) {
  let k = 0;
  v[0] = 0;
  z[0] = -1e20;
  z[1] = 1e20;
  for (let q = 1; q < n; q++) {
    let s;
    while (true) {
      const r = v[k];
      s = ((f[q] + q * q) - (f[r] + r * r)) / (2 * (q - r));
      if (s <= z[k]) {
        k--;
        if (k < 0) { k = 0; break; }
      } else {
        break;
      }
    }
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = 1e20;
  }
  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) k++;
    const r = v[k];
    const diff = q - r;
    out[q] = diff * diff + f[r];
  }
}

const dilatedCache = new Map();

function getDilatedIconCanvas(iconSrc, filled, rGrid) {
  const rKey = Math.round(rGrid * 2) / 2;
  const cacheKey = `${iconSrc}:${rKey}`;
  if (dilatedCache.has(cacheKey)) return dilatedCache.get(cacheKey);
  if (dilatedCache.size > 48) dilatedCache.clear();

  const N = filled.size;
  const pad = Math.max(2, Math.ceil(rKey) + 3);
  const W = N + pad * 2;
  const INF = 1e12;
  const grid = new Float32Array(W * W);
  grid.fill(INF);
  for (let y = 0; y < N; y++) {
    const srcOff = y * N;
    const dstOff = (y + pad) * W + pad;
    for (let x = 0; x < N; x++) {
      if (filled.mask[srcOff + x]) grid[dstOff + x] = 0;
    }
  }

  const f = new Float32Array(W);
  const out = new Float32Array(W);
  const v = new Int32Array(W);
  const z = new Float32Array(W + 1);
  // Columns
  for (let x = 0; x < W; x++) {
    for (let y = 0; y < W; y++) f[y] = grid[y * W + x];
    dt1d(f, W, out, v, z);
    for (let y = 0; y < W; y++) grid[y * W + x] = out[y];
  }
  // Rows
  for (let y = 0; y < W; y++) {
    const off = y * W;
    for (let x = 0; x < W; x++) f[x] = grid[off + x];
    dt1d(f, W, out, v, z);
    for (let x = 0; x < W; x++) grid[off + x] = out[x];
  }

  const c = document.createElement('canvas');
  c.width = W;
  c.height = W;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(W, W);
  const px = img.data;
  for (let i = 0; i < W * W; i++) {
    const d = Math.sqrt(grid[i]);
    const a = Math.max(0, Math.min(1, rKey - d + 0.5));
    if (a > 0) {
      px[i * 4 + 3] = Math.round(a * 255);
    }
  }
  ctx.putImageData(img, 0, 0);
  const result = { canvas: c, size: W };
  dilatedCache.set(cacheKey, result);
  return result;
}

export function loadIconImage(iconDef) {
  if (!iconDef || !iconDef.src) return Promise.resolve(null);
  if (iconImageCache.has(iconDef.src)) return Promise.resolve(iconImageCache.get(iconDef.src));
  if (iconLoadPromises.has(iconDef.src)) return iconLoadPromises.get(iconDef.src);
  const p = new Promise(resolve => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      const { canvas: croppedCanvas, aspect } = cropIconToAlphaBounds(img);
      const entry = { img, croppedCanvas, aspect, filled: buildFilledSilhouetteCanvas(croppedCanvas) };
      iconImageCache.set(iconDef.src, entry);
      resolve(entry);
    };
    img.onerror = () => resolve(null);
    img.src = iconDef.src;
  });
  iconLoadPromises.set(iconDef.src, p);
  return p;
}

export function preloadIcons(iconsList) {
  return Promise.all((iconsList || []).filter(i => i.src).map(loadIconImage));
}

function drawIconPath2D(ctx, iconDef, cx, cy, wPx, hPx = wPx) {
  if (iconDef.src) {
    const entry = iconImageCache.get(iconDef.src);
    if (!entry) return;
    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(entry.croppedCanvas, cx - wPx / 2, cy - hPx / 2, wPx, hPx);
    ctx.restore();
    return;
  }
  ctx.save();
  ctx.translate(cx - sizePx / 2, cy - sizePx / 2);
  ctx.scale(sizePx / 24, sizePx / 24);
  if (iconDef.path) {
    const p = new Path2D(iconDef.path);
    ctx.fill(p);
    if (ctx.lineWidth > 0 && ctx.strokeStyle && ctx.strokeStyle !== 'transparent') {
      // Optional caller stroke
    }
  } else if (iconDef.svg) {
    // Parse primitive <path d="...">, <circle>, <ellipse> without external DOMParser overhead
    const pathMatches = iconDef.svg.matchAll(/<path[^>]*d="([^"]+)"[^>]*\/?>/g);
    for (const m of pathMatches) ctx.fill(new Path2D(m[1]));
    const circMatches = iconDef.svg.matchAll(/<circle[^>]*cx="([^"]+)"[^>]*cy="([^"]+)"[^>]*r="([^"]+)"[^>]*\/?>/g);
    for (const m of circMatches) {
      ctx.beginPath();
      ctx.arc(+m[1], +m[2], +m[3], 0, Math.PI * 2);
      ctx.fill();
    }
    const ellMatches = iconDef.svg.matchAll(/<ellipse[^>]*cx="([^"]+)"[^>]*cy="([^"]+)"[^>]*rx="([^"]+)"[^>]*ry="([^"]+)"[^>]*\/?>/g);
    for (const m of ellMatches) {
      ctx.beginPath();
      ctx.ellipse(+m[1], +m[2], +m[3], +m[4], 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}

function strokeIconPath2D(ctx, iconDef, cx, cy, wPx, hPx, strokePx) {
  if (iconDef.src) {
    const entry = iconImageCache.get(iconDef.src);
    if (!entry) return;
    const filled = entry.filled;
    const r = Math.max(0, strokePx * 0.5);
    const gridToWorld = hPx / Math.max(1e-6, filled.innerH);
    const rGrid = r / Math.max(1e-6, gridToWorld);
    const dilated = getDilatedIconCanvas(iconDef.src, filled, rGrid);
    const drawSide = dilated.size * gridToWorld;
    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(dilated.canvas, cx - drawSide / 2, cy - drawSide / 2, drawSide, drawSide);
    ctx.restore();
    return;
  }
  const sizePx = hPx;
  ctx.save();
  ctx.translate(cx - sizePx / 2, cy - sizePx / 2);
  ctx.scale(sizePx / 24, sizePx / 24);
  ctx.lineWidth = strokePx / (sizePx / 24);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  if (iconDef.path) {
    const p = new Path2D(iconDef.path);
    ctx.stroke(p);
    ctx.fill(p);
  } else if (iconDef.svg) {
    const pathMatches = iconDef.svg.matchAll(/<path[^>]*d="([^"]+)"[^>]*\/?>/g);
    for (const m of pathMatches) { const p = new Path2D(m[1]); ctx.stroke(p); ctx.fill(p); }
    const circMatches = iconDef.svg.matchAll(/<circle[^>]*cx="([^"]+)"[^>]*cy="([^"]+)"[^>]*r="([^"]+)"[^>]*\/?>/g);
    for (const m of circMatches) {
      ctx.beginPath(); ctx.arc(+m[1], +m[2], +m[3], 0, Math.PI * 2); ctx.stroke(); ctx.fill();
    }
    const ellMatches = iconDef.svg.matchAll(/<ellipse[^>]*cx="([^"]+)"[^>]*cy="([^"]+)"[^>]*rx="([^"]+)"[^>]*ry="([^"]+)"[^>]*\/?>/g);
    for (const m of ellMatches) {
      ctx.beginPath(); ctx.ellipse(+m[1], +m[2], +m[3], +m[4], 0, 0, Math.PI * 2); ctx.stroke(); ctx.fill();
    }
  }
  ctx.restore();
}

function drawRoundedRect(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
  ctx.lineTo(x + w, y + h - rr);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
  ctx.lineTo(x + rr, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
  ctx.lineTo(x, y + rr);
  ctx.quadraticCurveTo(x, y, x + rr, y);
  ctx.closePath();
  ctx.fill();
}

function drawShapeSilhouette(ctx, state, L, scale, insetMM = 0) {
  const toX = mm => (mm - L.minX) * scale;
  const toY = mm => (mm - L.minY) * scale;

  const w = Math.max(4, L.bodyW - insetMM * 2);
  const h = Math.max(4, L.bodyH - insetMM * 2);
  const x = toX(-w / 2);
  const y = toY(-h / 2);
  const wp = w * scale;
  const hp = h * scale;

  ctx.fillStyle = '#000';
  ctx.strokeStyle = '#000';

  const rndNum = typeof state.roundness === 'number'
    ? state.roundness
    : (state.roundness === 'sharp' ? 0 : (state.roundness === 'soft' ? 100 : 50));
  const t = Math.max(0, Math.min(1, rndNum / 100));

  if (state.shape === 'pill') {
    const rFactor = 0.22 + t * 0.28;
    drawRoundedRect(ctx, x, y, wp, hp, hp * rFactor);
  } else if (state.shape === 'rounded') {
    const rMM = Math.min(h * (0.04 + t * 0.42), 1.0 + t * 9.0);
    drawRoundedRect(ctx, x, y, wp, hp, rMM * scale);
  } else if (state.shape === 'tag') {
    const c = Math.min(6.2, h * 0.32) * scale;
    ctx.beginPath();
    ctx.moveTo(x + c, y); ctx.lineTo(x + wp, y); ctx.lineTo(x + wp, y + hp);
    ctx.lineTo(x + c, y + hp); ctx.lineTo(x, y + hp - c); ctx.lineTo(x, y + c);
    ctx.closePath(); ctx.fill();
  } else if (state.shape === 'hex') {
    const c = Math.min(8, h * 0.42) * scale;
    ctx.beginPath();
    ctx.moveTo(x + c, y); ctx.lineTo(x + wp - c, y); ctx.lineTo(x + wp, y + hp / 2);
    ctx.lineTo(x + wp - c, y + hp); ctx.lineTo(x + c, y + hp); ctx.lineTo(x, y + hp / 2);
    ctx.closePath(); ctx.fill();
  } else if (state.shape === 'cloud') {
    const rad = Math.max(5.5, h * 0.33) * scale;
    const cols = Math.max(3, Math.round(w / Math.max(5.5, h * 0.38)));
    for (let i = 0; i <= cols; i++) {
      const bx = x + rad * 0.8 + (i / cols) * Math.max(0, wp - rad * 1.6);
      ctx.beginPath(); ctx.arc(bx, y + rad * 0.84, rad, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(bx, y + hp - rad * 0.84, rad, 0, Math.PI * 2); ctx.fill();
    }
    drawRoundedRect(ctx, x + rad * 0.2, y + rad * 0.65, Math.max(2, wp - rad * 0.4), Math.max(2, hp - rad * 1.3), rad * 0.5);
  } else {
    // 'contour': bold offset silhouette wrapping text + icon + connector bar
    const padMul = 1.55 + t * 0.90;
    const sw = Math.max(2.2, state.padding * padMul - insetMM * 2) * scale;
    ctx.lineJoin = t < 0.25 ? 'bevel' : 'round';
    ctx.lineCap = t < 0.25 ? 'butt' : 'round';
    ctx.lineWidth = sw;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.font = `${L.fontDef.weight} ${state.fontSize * scale}px ${L.fontDef.css}`;
    if ('letterSpacing' in ctx) ctx.letterSpacing = `${state.fontSize * scale * L.fontDef.ls}px`;
    ctx.strokeText(L.nameStr, toX(L.textDrawX), toY(L.mainBaselineY));
    ctx.fillText(L.nameStr, toX(L.textDrawX), toY(L.mainBaselineY));
    if (L.subStr) {
      ctx.font = `800 ${L.subSize * scale}px ${L.fontDef.css}`;
      if ('letterSpacing' in ctx) ctx.letterSpacing = `${L.subSize * scale * 0.08}px`;
      ctx.strokeText(L.subStr, toX(L.subDrawX), toY(L.subBaselineY));
      ctx.fillText(L.subStr, toX(L.subDrawX), toY(L.subBaselineY));
    }
    if (L.hasIcon) {
      strokeIconPath2D(ctx, getIconDef(state.icon), toX(L.iconCx), toY(L.iconCy), L.iconW * scale, L.iconH * scale, sw);
    }
    const barH = Math.max(4, h * (0.46 + t * 0.14)) * scale;
    const barW = Math.max(4, wp - sw * 0.55);
    const barR = barH * (0.08 + t * 0.42);
    drawRoundedRect(ctx, toX(0) - barW / 2, toY(L.shiftY) - barH / 2, barW, barH, barR);
  }

  // NFC protective boss housing so the pocket is always completely enclosed
  if (L.nfcEnabled) {
    const rNfc = Math.max(2, L.nfcMinBodyD / 2 - insetMM) * scale;
    ctx.beginPath();
    ctx.arc(toX(L.nfcCx), toY(L.nfcCy), rNfc, 0, Math.PI * 2);
    ctx.fill();
  }

  // Integrated smoothly blended ear/lug tab with wide fillet neck (or auto-boss if NFC pushed hole outward)
  const needOuterBoss = L.effectiveMount === 'tab' ||
    Math.abs(L.hcx) + L.tabR > L.bodyW / 2 + 0.1 ||
    Math.abs(L.hcy) + L.tabR > L.bodyH / 2 + 0.1;
  if (L.hasHole && needOuterBoss) {
    const r = Math.max(2.0, L.tabR - insetMM) * scale;
    const cx = toX(L.hcx);
    const cy = toY(L.hcy);
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();

    // Smooth thick connecting bridge from hole boss into main body so there is no pinched neck
    const targetX = toX(Math.max(-L.bodyW / 2 + 5, Math.min(L.bodyW / 2 - 5, L.hcx)));
    const targetY = toY(Math.max(-L.bodyH / 2 + 5, Math.min(L.bodyH / 2 - 5, L.hcy)));
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineWidth = r * 2;
    ctx.strokeStyle = '#000';
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(targetX, targetY);
    ctx.stroke();
    ctx.restore();
  }
}

function drawTextOnly(ctx, state, L, scale, mirrorX = false) {
  const toX = mm => (mm - L.minX) * scale;
  const toY = mm => (mm - L.minY) * scale;
  ctx.fillStyle = '#000';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  if (mirrorX) {
    // Back face text (flush at z = 0, readable when flipping keychain horizontally)
    const backStr = (state.backText || '').trim();
    if (!backStr) return;
    const fs = Math.min(6.0, Math.max(3.6, (L.bodyW - 10) / Math.max(5, backStr.length * 0.62)));
    ctx.save();
    ctx.translate(toX(0), toY(0));
    ctx.scale(-1, 1);
    ctx.font = `700 ${fs * scale}px 'Cascadia Code', Consolas, ui-monospace, monospace`;
    if ('letterSpacing' in ctx) ctx.letterSpacing = `${fs * scale * 0.04}px`;
    ctx.fillText(backStr, 0, fs * scale * 0.34);
    ctx.restore();
    return;
  }
  ctx.font = `${L.fontDef.weight} ${state.fontSize * scale}px ${L.fontDef.css}`;
  if ('letterSpacing' in ctx) ctx.letterSpacing = `${state.fontSize * scale * L.fontDef.ls}px`;
  ctx.fillText(L.nameStr, toX(L.textDrawX), toY(L.mainBaselineY));
  if (L.subStr) {
    ctx.font = `800 ${L.subSize * scale}px ${L.fontDef.css}`;
    if ('letterSpacing' in ctx) ctx.letterSpacing = `${L.subSize * scale * 0.08}px`;
    ctx.fillText(L.subStr, toX(L.subDrawX), toY(L.subBaselineY));
  }
}

function subtractCircle(field, w, h, L, scale, cxMM, cyMM, rMM) {
  const px = (cxMM - L.minX) * scale;
  const py = (cyMM - L.minY) * scale;
  const r = rMM * scale;
  const x0 = Math.max(1, Math.floor(px - r - 2));
  const x1 = Math.min(w - 2, Math.ceil(px + r + 2));
  const y0 = Math.max(1, Math.floor(py - r - 2));
  const y1 = Math.min(h - 2, Math.ceil(py + r + 2));
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const dist = Math.hypot(x - px, y - py);
      const alpha = Math.max(0, Math.min(1, dist - r + 0.5));
      const idx = y * w + x;
      if (alpha < field[idx]) field[idx] = alpha;
    }
  }
}

function erodeByInsetField(outerField, innerField, w, h) {
  const out = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    out[i] = Math.max(0, outerField[i] - innerField[i]);
  }
  return out;
}

function maskIntersect(a, b, w, h) {
  const out = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) out[i] = Math.min(a[i], b[i]);
  return out;
}

function maskUnion(a, b, w, h) {
  const out = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) out[i] = Math.max(a[i], b[i]);
  return out;
}

// -------------------- PUBLIC: BUILD ALL KEYCHAIN PARTS --------------------
export function generateKeychainParts(state, options = {}) {
  const L = computeLayout(state);
  const mmW = L.maxX - L.minX;
  const mmH = L.maxY - L.minY;
  // High-res raster scale for crisp STLs (11 px/mm default -> ~0.09 mm cell; fast preview uses 8 px/mm)
  const targetScale = options.highRes ? 11 : 7.5;
  const maxDimPx = options.highRes ? 1200 : 760;
  const scale = Math.min(targetScale, maxDimPx / Math.max(mmW, mmH));
  const w = Math.max(32, Math.ceil(mmW * scale));
  const h = Math.max(32, Math.ceil(mmH * scale));
  const simpEps = options.highRes ? 0.055 : 0.095;
  const printMaxY = -L.minY; // canvas y=minY maps to print +Y = -minY

  // 1) Base outer silhouette field (with NFC housing boss + tab if enabled)
  const baseOuterField = makeFieldFromCanvas(w, h, ctx => drawShapeSilhouette(ctx, state, L, scale, 0));
  const baseCutField = baseOuterField.slice();
  if (L.hasHole) subtractCircle(baseCutField, w, h, L, scale, L.hcx, L.hcy, L.holeR);
  const baseGroups = extractGroups(baseCutField, w, h, 0.5, L.minX, printMaxY, scale, simpEps, 0.1);

  // 2) Inner shrunk silhouette for rim band
  const rimWidth = 1.65;
  const rimInnerField = makeFieldFromCanvas(w, h, ctx => drawShapeSilhouette(ctx, state, L, scale, rimWidth));
  const rimField = erodeByInsetField(baseCutField, rimInnerField, w, h);
  if (L.hasHole) subtractCircle(rimField, w, h, L, scale, L.hcx, L.hcy, L.holeR + 0.1);
  const rimGroups = state.rimEnabled
    ? extractGroups(rimField, w, h, 0.5, L.minX, printMaxY, scale, simpEps, 0.12)
    : [];

  // 3) Text & Icon masks clipped safely inside the rim-eroded interior (so cutouts never break outer wall)
  const safeInteriorField = state.rimEnabled ? rimInnerField : makeFieldFromCanvas(w, h, ctx => drawShapeSilhouette(ctx, state, L, scale, 0.9));
  const rawTextField = makeFieldFromCanvas(w, h, ctx => drawTextOnly(ctx, state, L, scale, false));
  const textGroups = extractGroups(rawTextField, w, h, 0.5, L.minX, printMaxY, scale, simpEps * 0.85, 0.05);

  const rawIconField = L.hasIcon
    ? makeFieldFromCanvas(w, h, ctx => {
        ctx.fillStyle = '#000';
        drawIconPath2D(ctx, getIconDef(state.icon), (L.iconCx - L.minX) * scale, (L.iconCy - L.minY) * scale, L.iconW * scale, L.iconH * scale);
      })
    : null;
  const iconGroups = rawIconField
    ? extractGroups(rawIconField, w, h, 0.5, L.minX, printMaxY, scale, simpEps * 0.85, 0.06)
    : [];

  // 4) Back engraving (flush inlay facing down at Z = 0..0.4 mm)
  const hasBackText = Boolean((state.backText || '').trim());
  const backField = hasBackText
    ? maskIntersect(makeFieldFromCanvas(w, h, ctx => drawTextOnly(ctx, state, L, scale, true)), safeInteriorField, w, h)
    : null;
  if (backField && L.hasHole) subtractCircle(backField, w, h, L, scale, L.hcx, L.hcy, L.holeR + 1.1);
  const backGroups = backField
    ? extractGroups(backField, w, h, 0.5, L.minX, printMaxY, scale, simpEps * 0.9, 0.04)
    : [];

  // 5) Build strictly watertight 3D triangle arrays per part!
  const baseB = createMeshBuilder();
  const textB = createMeshBuilder();
  const iconB = createMeshBuilder();
  const rimB = createMeshBuilder();
  const backB = createMeshBuilder();

  const zTop = L.baseThick;
  const raiseZ = zTop + (state.textStyle === 'raised' ? state.raiseHeight : 0);

  // Determine top pocket groups if textStyle is 'flush' or 'recessed'
  let topCutGroups = [];
  let pocketD = 0;
  if (state.textStyle === 'flush' || state.textStyle === 'recessed') {
    pocketD = state.textStyle === 'flush' ? POCKET_DEPTH_FLUSH : POCKET_DEPTH_RECESSED;
    let combinedInlay = maskIntersect(rawTextField, safeInteriorField, w, h);
    if (rawIconField) combinedInlay = maskUnion(combinedInlay, maskIntersect(rawIconField, safeInteriorField, w, h), w, h);
    if (L.hasHole) subtractCircle(combinedInlay, w, h, L, scale, L.hcx, L.hcy, L.holeR + 1.0);
    topCutGroups = extractGroups(combinedInlay, w, h, 0.5, L.minX, printMaxY, scale, simpEps * 0.9, 0.06);
  }

  // BASE TOP & BOTTOM CAPS (watertight single shell including pockets + NFC cavity!)
  const baseTopGroups = topCutGroups.length > 0 ? buildGroupsWithCutouts(baseGroups, topCutGroups) : baseGroups;
  const baseBotGroups = backGroups.length > 0 ? buildGroupsWithCutouts(baseGroups, backGroups) : baseGroups;

  for (const g of baseTopGroups) baseB.addCap(g, zTop, true);
  for (const g of baseBotGroups) baseB.addCap(g, 0, false);
  for (const g of baseGroups) {
    baseB.addWalls(g.outer, 0, zTop);
    for (const hRing of g.holes) baseB.addWalls(hRing, 0, zTop);
  }

  if (topCutGroups.length > 0) {
    baseB.addTopPocketFromGroups(topCutGroups, zTop - pocketD, zTop);
  }
  if (backGroups.length > 0) {
    baseB.addBottomPocketFromGroups(backGroups, 0, BACK_TEXT_DEPTH);
    backB.addGroupsExtruded(backGroups, 0, BACK_TEXT_DEPTH);
  }

  // NFC INTERNAL MID-PRINT INSERT POCKET (completely enclosed hollow cylinder inside base!)
  if (L.nfcEnabled) {
    const rNfc = L.nfcSpec.cavityDia / 2;
    const zNfc0 = L.nfcSpec.floor;
    const zNfc1 = zNfc0 + L.nfcSpec.cavityHeight;
    baseB.addCirclePocket(L.printNfc.x, L.printNfc.y, rNfc, zNfc0, zNfc1, options.highRes ? 64 : 40);
  }

  // TEXT & ICON PARTS
  if (state.textStyle === 'raised') {
    textB.addGroupsExtruded(textGroups, zTop, raiseZ);
    iconB.addGroupsExtruded(iconGroups, zTop, raiseZ);
  } else if (state.textStyle === 'flush') {
    const tSafe = extractGroups(maskIntersect(rawTextField, safeInteriorField, w, h), w, h, 0.5, L.minX, printMaxY, scale, simpEps * 0.9, 0.05);
    textB.addGroupsExtruded(tSafe, zTop - pocketD, zTop);
    if (rawIconField) {
      const iSafe = extractGroups(maskIntersect(rawIconField, safeInteriorField, w, h), w, h, 0.5, L.minX, printMaxY, scale, simpEps * 0.9, 0.05);
      iconB.addGroupsExtruded(iSafe, zTop - pocketD, zTop);
    }
  } else {
    // recessed deboss with thin colored inlay at pocket floor
    const tSafe = extractGroups(maskIntersect(rawTextField, safeInteriorField, w, h), w, h, 0.5, L.minX, printMaxY, scale, simpEps * 0.9, 0.05);
    textB.addGroupsExtruded(tSafe, zTop - pocketD, zTop - pocketD + 0.35);
    if (rawIconField) {
      const iSafe = extractGroups(maskIntersect(rawIconField, safeInteriorField, w, h), w, h, 0.5, L.minX, printMaxY, scale, simpEps * 0.9, 0.05);
      iconB.addGroupsExtruded(iSafe, zTop - pocketD, zTop - pocketD + 0.35);
    }
  }

  // RIM PART
  if (state.rimEnabled && rimGroups.length > 0) {
    const rimTop = state.textStyle === 'raised' ? raiseZ : zTop + 0.7;
    rimB.addGroupsExtruded(rimGroups, zTop, rimTop);
  }

  const baseTris = baseB.build();
  const textTris = textB.build();
  const iconTris = iconB.build();
  const rimTris = rimB.build();
  const backTris = backB.build();

  // Combined reference mesh
  const comb = createMeshBuilder();
  comb.mergeFrom(baseTris);
  comb.mergeFrom(textTris);
  comb.mergeFrom(iconTris);
  comb.mergeFrom(rimTris);
  comb.mergeFrom(backTris);

  return {
    layout: L,
    parts: {
      base: baseTris,
      text: textTris,
      icon: iconTris,
      rim: rimTris,
      back_text: backTris,
      combined_all: comb.build()
    }
  };
}

// -------------------- BINARY STL & VOLUME HELPERS --------------------
export function meshToBinarySTL(tris, headerText = 'KeyForge Custom Keychain STL') {
  const triCount = Math.floor(tris.length / 9);
  const buf = new ArrayBuffer(84 + triCount * 50);
  const view = new DataView(buf);

  const enc = new TextEncoder();
  const hdr = enc.encode(headerText.slice(0, 79));
  for (let i = 0; i < hdr.length; i++) view.setUint8(80 > i ? i : 0, hdr[i]);
  view.setUint32(80, triCount, true);

  let off = 84;
  for (let t = 0; t < triCount; t++) {
    const k = t * 9;
    const ax = tris[k], ay = tris[k + 1], az = tris[k + 2];
    const bx = tris[k + 3], by = tris[k + 4], bz = tris[k + 5];
    const cx = tris[k + 6], cy = tris[k + 7], cz = tris[k + 8];
    const ux = bx - ax, uy = by - ay, uz = bz - az;
    const vx = cx - ax, vy = cy - ay, vz = cz - az;
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len; ny /= len; nz /= len;

    view.setFloat32(off, nx, true); off += 4;
    view.setFloat32(off, ny, true); off += 4;
    view.setFloat32(off, nz, true); off += 4;
    view.setFloat32(off, ax, true); off += 4;
    view.setFloat32(off, ay, true); off += 4;
    view.setFloat32(off, az, true); off += 4;
    view.setFloat32(off, bx, true); off += 4;
    view.setFloat32(off, by, true); off += 4;
    view.setFloat32(off, bz, true); off += 4;
    view.setFloat32(off, cx, true); off += 4;
    view.setFloat32(off, cy, true); off += 4;
    view.setFloat32(off, cz, true); off += 4;
    view.setUint16(off, 0, true); off += 2;
  }
  return new Uint8Array(buf);
}

export function estimateVolumeCm3(tris) {
  let vol = 0;
  for (let i = 0; i < tris.length; i += 9) {
    const ax = tris[i], ay = tris[i + 1], az = tris[i + 2];
    const bx = tris[i + 3], by = tris[i + 4], bz = tris[i + 5];
    const cx = tris[i + 6], cy = tris[i + 7], cz = tris[i + 8];
    vol += (ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx)) / 6;
  }
  return Math.max(0, vol / 1000); // mm^3 -> cm^3
}

export function bytesToBase64(bytes) {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

// -------------------- PURE-JS STORE-MODE ZIP WRITER --------------------
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export function buildZipBlob(entries) {
  // entries: [{ name: 'folder/file.stl', data: Uint8Array }]
  const enc = new TextEncoder();
  const locals = [];
  const centrals = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = enc.encode(entry.name);
    const data = entry.data;
    const crc = crc32(data);

    const lh = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(lh.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0, true);
    lv.setUint16(8, 0, true);
    lv.setUint16(10, 0, true);
    lv.setUint16(12, 0x5421, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    lh.set(nameBytes, 30);
    locals.push(lh, data);

    const ch = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(ch.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0x5421, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    ch.set(nameBytes, 46);
    centrals.push(ch);

    offset += lh.length + data.length;
  }

  const centralSize = centrals.reduce((s, a) => s + a.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  return new Blob([...locals, ...centrals, end], { type: 'application/zip' });
}
