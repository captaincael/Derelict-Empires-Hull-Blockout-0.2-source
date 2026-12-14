// Small glTF files for the tests, written the way Blender's exporter writes them (no Blender needed).
// A GLB from objects { name, pos (flat, glTF metres, Y up), idx (flat triangles, or null), node: { translation, scale,
// rotation, matrix } }, written as Blender's exporter does (indexed, vertices split per face).
function makeGLB(objs, opts = {}) {
  const chunks = []; let off = 0; const views = [], accessors = [], meshes = [], nodes = [];
  const view = (arr) => { const b = new Uint8Array(arr.buffer); views.push({ buffer: 0, byteOffset: off, byteLength: b.length }); chunks.push(b); off += b.length; const pad = (4 - (off % 4)) % 4; if (pad) { chunks.push(new Uint8Array(pad)); off += pad; } return views.length - 1; };
  for (const o of objs) {
    const pv = view(Float32Array.from(o.pos));
    accessors.push({ bufferView: pv, componentType: 5126, count: o.pos.length / 3, type: "VEC3" });
    const prim = { attributes: { POSITION: accessors.length - 1 } };
    if (o.idx) { const small = o.pos.length / 3 < 256 && opts.u8; const iv = view(small ? Uint8Array.from(o.idx) : Uint16Array.from(o.idx)); accessors.push({ bufferView: iv, componentType: small ? 5121 : 5123, count: o.idx.length, type: "SCALAR" }); prim.indices = accessors.length - 1; }
    meshes.push({ name: o.name, primitives: [prim] });
    nodes.push(Object.assign({ name: o.name, mesh: meshes.length - 1 }, o.node || {}));
  }
  const bin = new Uint8Array(off); let p = 0; for (const c of chunks) { bin.set(c, p); p += c.length; }
  const json = { asset: { version: "2.0" }, scene: 0, scenes: [{ nodes: nodes.map((_, i) => i) }], nodes, meshes, accessors, bufferViews: views, buffers: [{ byteLength: bin.length }] };
  if (opts.gltf) { json.buffers[0].uri = "data:application/octet-stream;base64," + Buffer.from(bin).toString("base64"); return { text: JSON.stringify(json) }; }
  const jr = Buffer.from(JSON.stringify(json)); const jl = jr.length + ((4 - (jr.length % 4)) % 4);
  const out = Buffer.alloc(12 + 8 + jl + 8 + bin.length, 0);
  out.writeUInt32LE(0x46546c67, 0); out.writeUInt32LE(2, 4); out.writeUInt32LE(out.length, 8);
  out.writeUInt32LE(jl, 12); out.writeUInt32LE(0x4e4f534a, 16); jr.copy(out, 20); out.fill(0x20, 20 + jr.length, 20 + jl);
  out.writeUInt32LE(bin.length, 20 + jl); out.writeUInt32LE(0x004e4942, 24 + jl); Buffer.from(bin).copy(out, 28 + jl);
  return { bytes: new Uint8Array(out) };
}
// A box from -h to +h in glTF space, 24 vertices (4 per face, as an exporter splits them for normals), wound out.
function boxObj(name, hx, hy, hz, node) {
  const pos = [], idx = [];
  const face = (c) => { const b = pos.length / 3; for (const v of c) pos.push(v[0] * hx, v[1] * hy, v[2] * hz); idx.push(b, b + 1, b + 2, b, b + 2, b + 3); };
  face([[1, -1, -1], [1, 1, -1], [1, 1, 1], [1, -1, 1]]); face([[-1, -1, -1], [-1, -1, 1], [-1, 1, 1], [-1, 1, -1]]);
  face([[-1, 1, -1], [-1, 1, 1], [1, 1, 1], [1, 1, -1]]); face([[-1, -1, -1], [1, -1, -1], [1, -1, 1], [-1, -1, 1]]);
  face([[-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]]); face([[-1, -1, -1], [-1, 1, -1], [1, 1, -1], [1, -1, -1]]);
  return { name, pos, idx, node };
}
module.exports = { makeGLB, boxObj };
