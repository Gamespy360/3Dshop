// Zero-dependency 3MF Loader for THE 3D SHOP
// Supports:
// - Standard ZIP decompression via native DecompressionStream('deflate-raw') with UTF-8 filenames
// - Bambu Studio / OrcaSlicer / PrusaSlicer multi-filament projects (filament_colour, extruder, paint_color)
// - Standard 3MF <basematerials> / <m:colorgroup> fallback
// - Fast regex vertex/triangle parsing (handles ~100k-triangle models smoothly without DOMParser bloat)
// - Groups triangles per actually-used color slot so each slot can be recolored live in WebGL!

const utf8 = new TextDecoder('utf-8');

async function inflateRaw(compressedBytes) {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('Your browser does not support compressed 3MF preview.');
  }
  const ds = new DecompressionStream('deflate-raw');
  const writer = ds.writable.getWriter();
  writer.write(compressedBytes);
  writer.close();
  const res = new Response(ds.readable);
  return new Uint8Array(await res.arrayBuffer());
}

function parseZipDirectory(buffer) {
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  // Find End of Central Directory (0x06054b50) from end
  const minPos = Math.max(0, bytes.length - 65558);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= minPos; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('Invalid 3MF archive (missing ZIP directory).');

  const count = view.getUint16(eocd + 10, true);
  const cdOffset = view.getUint32(eocd + 16, true);
  const entries = new Map();
  let off = cdOffset;
  for (let i = 0; i < count; i++) {
    if (view.getUint32(off, true) !== 0x02014b50) break;
    const method = view.getUint16(off + 10, true);
    const compSize = view.getUint32(off + 20, true);
    const nameLen = view.getUint16(off + 28, true);
    const extraLen = view.getUint16(off + 30, true);
    const commentLen = view.getUint16(off + 32, true);
    const localOff = view.getUint32(off + 42, true);
    const name = utf8.decode(bytes.subarray(off + 46, off + 46 + nameLen));
    entries.set(name, { name, method, compSize, localOff });
    off += 46 + nameLen + extraLen + commentLen;
  }

  async function readText(entryName) {
    // Support both exact path and leading-slash stripped path
    const clean = entryName.replace(/^\/+/, '');
    const e = entries.get(clean) || entries.get(entryName);
    if (!e) return null;
    const lNameLen = view.getUint16(e.localOff + 26, true);
    const lExtraLen = view.getUint16(e.localOff + 28, true);
    const dataStart = e.localOff + 30 + lNameLen + lExtraLen;
    const comp = bytes.subarray(dataStart, dataStart + e.compSize);
    const raw = e.method === 0 ? comp : (e.method === 8 ? await inflateRaw(comp) : null);
    if (!raw) throw new Error(`Unsupported ZIP method ${e.method} inside 3MF.`);
    return utf8.decode(raw);
  }

  return { entries, readText };
}

function normalizeHex(raw) {
  const s = String(raw || '').trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{8}$/.test(s)) return `#${s.slice(0, 6).toLowerCase()}`;
  if (/^[0-9a-fA-F]{6}$/.test(s)) return `#${s.toLowerCase()}`;
  if (/^[0-9a-fA-F]{3}$/.test(s)) return `#${s[0]}${s[0]}${s[1]}${s[1]}${s[2]}${s[2]}`.toLowerCase();
  return null;
}

function parseTransform(str) {
  if (!str) return [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];
  const vals = str.trim().split(/\s+/).map(Number);
  if (vals.length !== 12 || vals.some(Number.isNaN)) {
    return [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];
  }
  return vals;
}

// Compose child * parent for 3MF row-vector 4x3 affine transforms
function mulTransform(a, b) {
  // v' = (v * a) * b
  return [
    a[0] * b[0] + a[1] * b[3] + a[2] * b[6],
    a[0] * b[1] + a[1] * b[4] + a[2] * b[7],
    a[0] * b[2] + a[1] * b[5] + a[2] * b[8],
    a[3] * b[0] + a[4] * b[3] + a[5] * b[6],
    a[3] * b[1] + a[4] * b[4] + a[5] * b[7],
    a[3] * b[2] + a[4] * b[5] + a[5] * b[8],
    a[6] * b[0] + a[7] * b[3] + a[8] * b[6],
    a[6] * b[1] + a[7] * b[4] + a[8] * b[7],
    a[6] * b[2] + a[7] * b[5] + a[8] * b[8],
    a[9] * b[0] + a[10] * b[3] + a[11] * b[6] + b[9],
    a[9] * b[1] + a[10] * b[4] + a[11] * b[7] + b[10],
    a[9] * b[2] + a[10] * b[5] + a[11] * b[8] + b[11]
  ];
}

// Decode Bambu Studio / OrcaSlicer / PrusaSlicer mmu_segmentation paint_color hex string.
// Returns 1-based extruder slot, or 0 for object default.
function decodePaintSlot(hexStr, defaultSlot) {
  if (!hexStr) return defaultSlot;
  const len = hexStr.length;
  if (len === 1) {
    const code = parseInt(hexStr, 16);
    if ((code & 3) === 0) {
      const st = (code >> 2) & 3;
      if (st === 1 || st === 2) return st;
      return defaultSlot;
    }
  } else if (len === 2) {
    const code = parseInt(hexStr[1], 16);
    if ((code & 3) === 0 && ((code >> 2) & 3) === 3) {
      return parseInt(hexStr[0], 16) + 3;
    }
  }
  // Subdivided multi-paint triangle: walk reversed nibble stream safely & pick majority leaf slot
  const counts = new Map();
  let i = len - 1;
  const readNib = () => (i >= 0 ? parseInt(hexStr[i--], 16) : 0);
  // Iterative stack to avoid call-stack overflow on deep paint strings
  let remaining = 1;
  let guard = 0;
  while (remaining > 0 && i >= 0 && guard++ < 8192) {
    remaining--;
    const code = readNib();
    if (Number.isNaN(code)) break;
    const split = code & 3;
    const state = (code >> 2) & 3;
    if (split === 0) {
      let slot = defaultSlot;
      if (state === 1 || state === 2) slot = state;
      else if (state === 3) slot = readNib() + 3;
      counts.set(slot, (counts.get(slot) || 0) + 1);
    } else {
      // Split into split + 1 child triangles (2, 3, or 4)
      remaining += split + 1;
    }
  }
  let bestSlot = defaultSlot;
  let bestCnt = -1;
  for (const [s, c] of counts.entries()) {
    if (c > bestCnt) { bestCnt = c; bestSlot = s; }
  }
  return bestSlot;
}

class ChunkedFloat32 {
  constructor(chunkFloats = 16384 * 9) {
    this.chunks = [];
    this.chunkFloats = chunkFloats;
    this.cur = new Float32Array(chunkFloats);
    this.pos = 0;
    this.total = 0;
  }
  pushTri(x0, y0, z0, x1, y1, z1, x2, y2, z2) {
    if (this.pos + 9 > this.cur.length) {
      this.chunks.push(this.cur.subarray(0, this.pos));
      this.cur = new Float32Array(this.chunkFloats);
      this.pos = 0;
    }
    const c = this.cur;
    let p = this.pos;
    c[p++] = x0; c[p++] = y0; c[p++] = z0;
    c[p++] = x1; c[p++] = y1; c[p++] = z1;
    c[p++] = x2; c[p++] = y2; c[p++] = z2;
    this.pos = p;
    this.total += 9;
  }
  toFloat32Array() {
    const out = new Float32Array(this.total);
    let off = 0;
    for (const ch of this.chunks) {
      out.set(ch, off);
      off += ch.length;
    }
    if (this.pos > 0) out.set(this.cur.subarray(0, this.pos), off);
    return out;
  }
}

function getAttr(tag, name) {
  const m = tag.match(new RegExp(`(?:^|\\s)${name}="([^"]*)"`));
  return m ? m[1] : null;
}

function parseMaterialColorGroups(xml) {
  const groups = new Map();
  // <basematerials id="..."> <base name="..." displaycolor="#RRGGBB"/> </basematerials>
  const bmRe = /<basematerials\b[^>]*id="([^"]+)"[^>]*>([\s\S]*?)<\/basematerials>/g;
  let m;
  while ((m = bmRe.exec(xml)) !== null) {
    const list = [];
    const baseRe = /<base\b[^>]*>/g;
    let bm;
    while ((bm = baseRe.exec(m[2])) !== null) {
      list.push(normalizeHex(getAttr(bm[0], 'displaycolor')) || '#94a3b8');
    }
    groups.set(m[1], list);
  }
  // <m:colorgroup id="..."> <m:color color="#RRGGBBAA"/> </m:colorgroup>
  const cgRe = /<(?:m:)?colorgroup\b[^>]*id="([^"]+)"[^>]*>([\s\S]*?)<\/(?:m:)?colorgroup>/g;
  while ((m = cgRe.exec(xml)) !== null) {
    const list = [];
    const cRe = /<(?:m:)?color\b[^>]*>/g;
    let cm;
    while ((cm = cRe.exec(m[2])) !== null) {
      list.push(normalizeHex(getAttr(cm[0], 'color')) || '#94a3b8');
    }
    groups.set(m[1], list);
  }
  return groups;
}

function parseModelSettings(xml) {
  const objMeta = new Map(); // objId -> { extruder, name, parts: Map(partId -> { extruder, name }) }
  if (!xml) return objMeta;
  const objRe = /<object\b[^>]*id="([^"]+)"[^>]*>([\s\S]*?)<\/object>/g;
  let m;
  while ((m = objRe.exec(xml)) !== null) {
    const id = m[1];
    const body = m[2];
    // Top-level object metadata before first <part
    const headEnd = body.indexOf('<part');
    const head = headEnd >= 0 ? body.slice(0, headEnd) : body;
    const extM = head.match(/<metadata\s+key="extruder"\s+value="(\d+)"/);
    const nameM = head.match(/<metadata\s+key="name"\s+value="([^"]*)"/);
    const parts = new Map();
    const partRe = /<part\b[^>]*id="([^"]+)"[^>]*>([\s\S]*?)<\/part>/g;
    let pm;
    while ((pm = partRe.exec(body)) !== null) {
      const pExt = pm[2].match(/<metadata\s+key="extruder"\s+value="(\d+)"/);
      const pName = pm[2].match(/<metadata\s+key="name"\s+value="([^"]*)"/);
      parts.set(pm[1], {
        extruder: pExt ? parseInt(pExt[1], 10) : 0,
        name: pName ? pName[1] : ''
      });
    }
    objMeta.set(id, {
      extruder: extM ? parseInt(extM[1], 10) : 1,
      name: nameM ? nameM[1] : '',
      parts
    });
  }
  return objMeta;
}

function parseMeshObjects(xml) {
  const objects = new Map(); // id -> { xmlSlice, components, pid, pindex }
  const objRe = /<object\b([^>]*)>([\s\S]*?)<\/object>/g;
  let m;
  while ((m = objRe.exec(xml)) !== null) {
    const tag = m[1];
    const body = m[2];
    const id = getAttr(tag, 'id');
    if (!id) continue;
    const pid = getAttr(tag, 'pid');
    const pindex = getAttr(tag, 'pindex');
    const components = [];
    const compRe = /<component\b([^>]*)\/?>/g;
    let cm;
    while ((cm = compRe.exec(body)) !== null) {
      components.push({
        path: getAttr(cm[1], 'p:path') || null,
        objectId: getAttr(cm[1], 'objectid'),
        transform: parseTransform(getAttr(cm[1], 'transform'))
      });
    }
    objects.set(id, {
      id,
      pid,
      pindex: pindex != null ? parseInt(pindex, 10) : 0,
      hasMesh: body.includes('<mesh'),
      body,
      components
    });
  }
  return objects;
}

function appendObjectMesh(obj, transform, defaultSlot, colorGroups, filamentPalette, slotBuckets, slotColors) {
  const vStart = obj.body.indexOf('<vertices>');
  const vEnd = obj.body.indexOf('</vertices>');
  const tStart = obj.body.indexOf('<triangles>');
  const tEnd = obj.body.indexOf('</triangles>');
  if (vStart < 0 || vEnd < 0 || tStart < 0 || tEnd < 0) return;

  const vSlice = obj.body.slice(vStart, vEnd);
  const tSlice = obj.body.slice(tStart, tEnd);

  // Transform all vertices once into flat Float32Array
  const tmpV = [];
  const vRe = /<vertex\s+x="([^"]+)"\s+y="([^"]+)"\s+z="([^"]+)"/g;
  const [m00, m01, m02, m10, m11, m12, m20, m21, m22, tx, ty, tz] = transform;
  let m;
  while ((m = vRe.exec(vSlice)) !== null) {
    const x = parseFloat(m[1]);
    const y = parseFloat(m[2]);
    const z = parseFloat(m[3]);
    tmpV.push(
      x * m00 + y * m10 + z * m20 + tx,
      x * m01 + y * m11 + z * m21 + ty,
      x * m02 + y * m12 + z * m22 + tz
    );
  }
  const verts = Float32Array.from(tmpV);

  const ensureBucket = (slotNum, fallbackHex) => {
    const key = `slot_${slotNum}`;
    let b = slotBuckets.get(key);
    if (!b) {
      b = new ChunkedFloat32();
      slotBuckets.set(key, b);
      const col = fallbackHex || filamentPalette[slotNum - 1] || '#94a3b8';
      slotColors.set(key, { slot: slotNum, defaultColor: col });
    }
    return b;
  };

  // Standard 3MF object-level fallback color
  let objFallbackHex = filamentPalette[defaultSlot - 1] || null;
  if (!objFallbackHex && obj.pid && colorGroups.has(obj.pid)) {
    objFallbackHex = colorGroups.get(obj.pid)[obj.pindex] || null;
  }

  // Fast triangle scan
  const tRe = /<triangle\s+([^>]*?)\/?\s*>/g;
  const hexSlotMap = new Map();
  let nextCustomSlot = Math.max(filamentPalette.length, 10) + 1;

  while ((m = tRe.exec(tSlice)) !== null) {
    const attrs = m[1];
    const v1m = attrs.match(/v1="(\d+)"/);
    const v2m = attrs.match(/v2="(\d+)"/);
    const v3m = attrs.match(/v3="(\d+)"/);
    if (!v1m || !v2m || !v3m) continue;
    const i1 = parseInt(v1m[1], 10) * 3;
    const i2 = parseInt(v2m[1], 10) * 3;
    const i3 = parseInt(v3m[1], 10) * 3;

    let slot = defaultSlot;
    let hexOverride = objFallbackHex;

    const paintM = attrs.match(/paint_color="([^"]+)"/);
    if (paintM) {
      slot = decodePaintSlot(paintM[1], defaultSlot);
      hexOverride = filamentPalette[slot - 1] || hexOverride;
    } else {
      const pidM = attrs.match(/\bpid="([^"]+)"/);
      const p1M = attrs.match(/\bp1="(\d+)"/);
      const pid = pidM ? pidM[1] : obj.pid;
      if (pid && colorGroups.has(pid)) {
        const idx = p1M ? parseInt(p1M[1], 10) : obj.pindex;
        const cHex = colorGroups.get(pid)[idx];
        if (cHex) {
          if (!hexSlotMap.has(cHex)) {
            const matchIdx = filamentPalette.findIndex(h => h === cHex);
            hexSlotMap.set(cHex, matchIdx >= 0 ? matchIdx + 1 : nextCustomSlot++);
          }
          slot = hexSlotMap.get(cHex);
          hexOverride = cHex;
        }
      }
    }

    const bucket = ensureBucket(slot, hexOverride);
    bucket.pushTri(
      verts[i1], verts[i1 + 1], verts[i1 + 2],
      verts[i2], verts[i2 + 1], verts[i2 + 2],
      verts[i3], verts[i3 + 1], verts[i3 + 2]
    );
  }
}

export async function parse3MF(arrayBuffer, colorLabels = {}, itemLabels = {}, itemOrder = []) {
  const zip = parseZipDirectory(arrayBuffer);
  const rootXml = await zip.readText('3D/3dmodel.model');
  if (!rootXml) throw new Error('3MF file is missing 3D/3dmodel.model.');

  // Optional Bambu/Orca filament palette
  let filamentPalette = [];
  const projJson = await zip.readText('Metadata/project_settings.config');
  if (projJson) {
    try {
      const proj = JSON.parse(projJson);
      if (Array.isArray(proj.filament_colour)) {
        filamentPalette = proj.filament_colour.map(c => normalizeHex(c) || '#94a3b8');
      }
    } catch { /* ignore non-JSON config */ }
  }

  const modelSettingsXml = await zip.readText('Metadata/model_settings.config');
  const objMeta = parseModelSettings(modelSettingsXml);

  const rootColorGroups = parseMaterialColorGroups(rootXml);
  const rootObjects = parseMeshObjects(rootXml);
  const subModelCache = new Map();

  async function loadSubModel(path) {
    const clean = path.replace(/^\/+/, '');
    if (subModelCache.has(clean)) return subModelCache.get(clean);
    const xml = await zip.readText(clean);
    if (!xml) return null;
    const parsed = {
      objects: parseMeshObjects(xml),
      colorGroups: parseMaterialColorGroups(xml)
    };
    subModelCache.set(clean, parsed);
    return parsed;
  }

  const slotBuckets = new Map();
  const slotColors = new Map();

  const buildStart = rootXml.indexOf('<build');
  const buildEnd = rootXml.indexOf('</build>');
  const buildSlice = buildStart >= 0 && buildEnd >= 0 ? rootXml.slice(buildStart, buildEnd) : '';
  const itemRe = /<item\b([^>]*)\/?>/g;
  const items = [];
  let im;
  while ((im = itemRe.exec(buildSlice)) !== null) {
    const oid = getAttr(im[1], 'objectid');
    if (oid) items.push({ objectId: oid, transform: parseTransform(getAttr(im[1], 'transform')) });
  }

  async function walkObject(objectId, modelPath, accTransform, inheritedSlot, parentMeta, targetBuckets) {
    let obj;
    let colorGroups = rootColorGroups;
    if (modelPath) {
      const sub = await loadSubModel(modelPath);
      if (!sub) return;
      obj = sub.objects.get(objectId);
      colorGroups = sub.colorGroups.size ? sub.colorGroups : rootColorGroups;
    } else {
      obj = rootObjects.get(objectId);
    }
    if (!obj) return;

    const myMeta = objMeta.get(objectId);
    let slot = inheritedSlot;
    if (parentMeta && parentMeta.parts && parentMeta.parts.has(objectId)) {
      const pExt = parentMeta.parts.get(objectId).extruder;
      if (pExt > 0) slot = pExt;
    } else if (myMeta && myMeta.extruder > 0) {
      slot = myMeta.extruder;
    }

    if (obj.hasMesh) {
      appendObjectMesh(obj, accTransform, slot || 1, colorGroups, filamentPalette, targetBuckets, slotColors);
    }
    for (const comp of obj.components) {
      const nextT = mulTransform(comp.transform, accTransform);
      await walkObject(comp.objectId, comp.path || modelPath, nextT, slot, myMeta || parentMeta, targetBuckets);
    }
  }

  // Gather geometry per build item so multi-plate Bambu models can be auto-packed side-by-side!
  const itemGroups = [];
  for (const item of items) {
    const iBuckets = new Map();
    const meta = objMeta.get(item.objectId);
    const shouldFlipX = item.transform[8] < 0; // face-down on bed (e.g. SnoopyV2) -> flip right-side-up
    await walkObject(item.objectId, null, item.transform, meta ? meta.extruder : 1, meta, iBuckets);
    if (iBuckets.size === 0) continue;

    let ix0 = Infinity, iy0 = Infinity, iz0 = Infinity;
    let ix1 = -Infinity, iy1 = -Infinity, iz1 = -Infinity;
    const arrays = [];
    for (const [key, bucket] of iBuckets.entries()) {
      const pos = bucket.toFloat32Array();
      if (shouldFlipX) {
        // Proper rigid 180-deg rotation around X axis keeps outward normals intact
        for (let i = 0; i < pos.length; i += 3) {
          pos[i + 1] = -pos[i + 1];
          pos[i + 2] = -pos[i + 2];
        }
      }
      for (let i = 0; i < pos.length; i += 3) {
        const x = pos[i], y = pos[i + 1], z = pos[i + 2];
        if (x < ix0) ix0 = x;
        if (x > ix1) ix1 = x;
        if (y < iy0) iy0 = y;
        if (y > iy1) iy1 = y;
        if (z < iz0) iz0 = z;
        if (z > iz1) iz1 = z;
      }
      arrays.push({ key, pos });
    }
    itemGroups.push({
      objectId: item.objectId,
      name: (objMeta.get(item.objectId) && objMeta.get(item.objectId).name) || '',
      ix0, iy0, iz0, ix1, iy1, iz1,
      w: ix1 - ix0,
      d: iy1 - iy0,
      h: iz1 - iz0,
      arrays
    });
  }

  // Fallback if no <build><item> entries exist
  if (itemGroups.length === 0) {
    const iBuckets = new Map();
    for (const obj of rootObjects.values()) {
      if (obj.hasMesh) {
        appendObjectMesh(obj, parseTransform(null), 1, rootColorGroups, filamentPalette, iBuckets, slotColors);
      }
    }
    if (iBuckets.size > 0) {
      let ix0 = Infinity, iy0 = Infinity, iz0 = Infinity;
      let ix1 = -Infinity, iy1 = -Infinity, iz1 = -Infinity;
      const arrays = [];
      for (const [key, bucket] of iBuckets.entries()) {
        const pos = bucket.toFloat32Array();
        for (let i = 0; i < pos.length; i += 3) {
          const x = pos[i], y = pos[i + 1], z = pos[i + 2];
          if (x < ix0) ix0 = x;
          if (x > ix1) ix1 = x;
          if (y < iy0) iy0 = y;
          if (y > iy1) iy1 = y;
          if (z < iz0) iz0 = z;
          if (z > iz1) iz1 = z;
        }
        arrays.push({ key, pos });
      }
      itemGroups.push({ ix0, iy0, iz0, ix1, iy1, iz1, w: ix1 - ix0, d: iy1 - iy0, h: iz1 - iz0, arrays });
    }
  }

  if (itemGroups.length === 0) {
    throw new Error('3MF file contains no printable mesh triangles.');
  }

  // Auto-pack multi-plate items if they are scattered across multiple Bambu build plates (>25 mm apart)
  if (itemGroups.length > 1) {
    // Detect multi-plate Bambu gaps (any empty corridor > 35 mm along X or Y between item groups)
    const sortedX = itemGroups.slice().sort((a, b) => a.ix0 - b.ix0);
    let maxRight = sortedX[0].ix1;
    let hasGapX = false;
    for (let i = 1; i < sortedX.length; i++) {
      if (sortedX[i].ix0 - maxRight > 35) { hasGapX = true; break; }
      if (sortedX[i].ix1 > maxRight) maxRight = sortedX[i].ix1;
    }
    const sortedY = itemGroups.slice().sort((a, b) => a.iy0 - b.iy0);
    let maxTop = sortedY[0].iy1;
    let hasGapY = false;
    for (let i = 1; i < sortedY.length; i++) {
      if (sortedY[i].iy0 - maxTop > 35) { hasGapY = true; break; }
      if (sortedY[i].iy1 > maxTop) maxTop = sortedY[i].iy1;
    }
    const maxW = Math.max(...itemGroups.map(g => g.w));
    const scattered = hasGapX || hasGapY;
    if (scattered) {
      const gap = Math.max(6, Math.min(14, maxW * 0.14));
      const cols = itemGroups.length <= 3 ? itemGroups.length : Math.ceil(Math.sqrt(itemGroups.length * 1.4));
      const rows = [];
      for (let i = 0; i < itemGroups.length; i += cols) rows.push(itemGroups.slice(i, i + cols));
      let curY = 0;
      for (let r = rows.length - 1; r >= 0; r--) {
        const row = rows[r];
        const rowW = row.reduce((s, g) => s + g.w, 0) + gap * (row.length - 1);
        const rowD = Math.max(...row.map(g => g.d));
        let curX = -rowW / 2;
        for (const g of row) {
          const targetCx = curX + g.w / 2;
          const targetCy = curY + rowD / 2;
          const dx = targetCx - (g.ix0 + g.ix1) * 0.5;
          const dy = targetCy - (g.iy0 + g.iy1) * 0.5;
          const dz = -g.iz0; // rest every part cleanly on build plate Z = 0
          for (const a of g.arrays) {
            const p = a.pos;
            for (let i = 0; i < p.length; i += 3) {
              p[i] += dx; p[i + 1] += dy; p[i + 2] += dz;
            }
          }
          g.ix0 += dx; g.ix1 += dx; g.iy0 += dy; g.iy1 += dy; g.iz0 += dz; g.iz1 += dz;
          curX += g.w + gap;
        }
        curY += rowD + gap;
      }
    }
  }

  // Merge all item arrays by color slot & compute global bounding box centered at X/Y=0, Z>=0
  const merged = new Map();
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (const g of itemGroups) {
    if (g.ix0 < minX) minX = g.ix0;
    if (g.ix1 > maxX) maxX = g.ix1;
    if (g.iy0 < minY) minY = g.iy0;
    if (g.iy1 > maxY) maxY = g.iy1;
    if (g.iz0 < minZ) minZ = g.iz0;
    if (g.iz1 > maxZ) maxZ = g.iz1;
    for (const a of g.arrays) {
      let list = merged.get(a.key);
      if (!list) { list = []; merged.set(a.key, list); }
      list.push(a.pos);
    }
  }

  const cx = (minX + maxX) * 0.5;
  const cy = (minY + maxY) * 0.5;
  const finalized = [];
  for (const [key, list] of merged.entries()) {
    const totalLen = list.reduce((s, arr) => s + arr.length, 0);
    const pos = new Float32Array(totalLen);
    let off = 0;
    for (const arr of list) {
      pos.set(arr, off);
      off += arr.length;
    }
    for (let i = 0; i < pos.length; i += 3) {
      pos[i] -= cx;
      pos[i + 1] -= cy;
      pos[i + 2] -= minZ;
    }
    const meta = slotColors.get(key);
    finalized.push({ key, slot: meta.slot, defaultColor: meta.defaultColor, positions: pos });
  }

  finalized.sort((a, b) => a.slot - b.slot);
  finalized.forEach((part, idx) => {
    part.label = colorLabels[String(part.slot)] || `Color ${idx + 1}`;
  });

  // Also export individual centered items so multi-piece 3MFs (like Chess) can be inspected one by one!
  const itemViews = itemGroups.map((g, idx) => {
    const icx = (g.ix0 + g.ix1) * 0.5;
    const icy = (g.iy0 + g.iy1) * 0.5;
    const iz0 = g.iz0;
    const parts = g.arrays.map(a => {
      const pCopy = new Float32Array(a.pos.length);
      for (let i = 0; i < a.pos.length; i += 3) {
        pCopy[i] = a.pos[i] - icx;
        pCopy[i + 1] = a.pos[i + 1] - icy;
        pCopy[i + 2] = a.pos[i + 2] - iz0;
      }
      const meta = slotColors.get(a.key);
      const matchPart = finalized.find(fp => fp.key === a.key);
      return {
        key: a.key,
        slot: meta ? meta.slot : 1,
        label: matchPart ? matchPart.label : 'Color 1',
        defaultColor: meta ? meta.defaultColor : '#94a3b8',
        positions: pCopy
      };
    }).sort((a, b) => a.slot - b.slot);
    return {
      id: String(g.objectId || idx + 1),
      label: itemLabels[String(g.objectId)] || g.name || `Piece ${idx + 1}`,
      dimensions_mm: { width: +g.w.toFixed(1), depth: +g.d.toFixed(1), height: +g.h.toFixed(1) },
      parts
    };
  });
  if (Array.isArray(itemOrder) && itemOrder.length) {
    const rank = new Map(itemOrder.map((id, i) => [String(id), i]));
    itemViews.sort((a, b) => (rank.has(a.id) ? rank.get(a.id) : 999) - (rank.has(b.id) ? rank.get(b.id) : 999));
  }

  return {
    parts: finalized,
    items: itemViews,
    dimensions_mm: {
      width: +(maxX - minX).toFixed(1),
      depth: +(maxY - minY).toFixed(1),
      height: +(maxZ - minZ).toFixed(1)
    }
  };
}
