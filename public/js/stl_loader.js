// Zero-dependency Binary & ASCII STL parser for THE 3D SHOP
// Centers X/Y at 0 and rests bottom flush at Z = 0 for grounded WebGL preview.

export function parseSTL(arrayBuffer) {
  const bytes = new Uint8Array(arrayBuffer);
  let tris = null;

  if (bytes.byteLength >= 84) {
    const view = new DataView(arrayBuffer);
    const triCount = view.getUint32(80, true);
    const expected = 84 + triCount * 50;
    if (expected === bytes.byteLength && triCount > 0) {
      tris = new Float32Array(triCount * 9);
      let off = 84;
      let o = 0;
      for (let i = 0; i < triCount; i++) {
        // skip 12-byte normal
        tris[o++] = view.getFloat32(off + 12, true);
        tris[o++] = view.getFloat32(off + 16, true);
        tris[o++] = view.getFloat32(off + 20, true);
        tris[o++] = view.getFloat32(off + 24, true);
        tris[o++] = view.getFloat32(off + 28, true);
        tris[o++] = view.getFloat32(off + 32, true);
        tris[o++] = view.getFloat32(off + 36, true);
        tris[o++] = view.getFloat32(off + 40, true);
        tris[o++] = view.getFloat32(off + 44, true);
        off += 50;
      }
    }
  }

  if (!tris) {
    // ASCII STL fallback
    const text = new TextDecoder('utf-8').decode(bytes);
    const out = [];
    const re = /vertex\s+([-+]?\d*\.?\d+(?:[eE][-+]?\d+)?)\s+([-+]?\d*\.?\d+(?:[eE][-+]?\d+)?)\s+([-+]?\d*\.?\d+(?:[eE][-+]?\d+)?)/g;
    let m;
    while ((m = re.exec(text)) !== null) {
      out.push(parseFloat(m[1]), parseFloat(m[2]), parseFloat(m[3]));
    }
    const usable = out.length - (out.length % 9);
    tris = new Float32Array(out.slice(0, usable));
  }

  if (!tris.length) {
    throw new Error('STL file contains no triangles.');
  }

  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < tris.length; i += 3) {
    const x = tris[i], y = tris[i + 1], z = tris[i + 2];
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }

  const cx = (minX + maxX) * 0.5;
  const cy = (minY + maxY) * 0.5;
  for (let i = 0; i < tris.length; i += 3) {
    tris[i] -= cx;
    tris[i + 1] -= cy;
    tris[i + 2] -= minZ;
  }

  return {
    positions: tris,
    dimensions_mm: {
      width: +(maxX - minX).toFixed(1),
      depth: +(maxY - minY).toFixed(1),
      height: +(maxZ - minZ).toFixed(1)
    }
  };
}
