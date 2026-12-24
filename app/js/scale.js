// Units and size, shared by the Hull Blockout and the Ship Designer: the same file sits in both (app/js/scale.js), so
// change them together.
//
// One rule: people read and type METRES; the data stays in the game's cm (Unreal's units, which DE::ShipClass, the
// sockets and the mesh bounds are in). 1 m = 100 cm; only the screens convert. Length is along X (bow to stern), beam
// along Y, height along Z. Bounds here are game space cm, [X, Y, Z].
(function (root) {
  const CM = 100, MIN_SHIP = 100; // cm in a metre; about how long (m) the smallest ships are
  // Star Citizen ships to size against: length, beam, height in metres. From citizen-starter-guide.com's ship
  // comparison table (the Kraken from starcitizen.tools), read December 2026.
  const SHIPS = [
    ["Aegis Gladius", 21.4, 17.4, 5.2], ["RSI Constellation Andromeda", 61.4, 26.5, 14.1], ["RSI Perseus", 100.6, 56.8, 25.9],
    ["Aegis Hammerhead", 116.3, 67.9, 16.7], ["Anvil Liberator", 123.5, 68.8, 24.2], ["RSI Polaris", 165.8, 82.8, 47.7],
    ["Origin 890 Jump", 205.6, 71.1, 37.3], ["Aegis Idris-P", 233.2, 126.8, 46.7], ["Aegis Idris-M", 238.4, 126.8, 51.6],
    ["Drake Kraken", 260, 104, 60], ["Aegis Javelin", 469.9, 217.5, 88.6],
  ].map(([name, length, beam, height]) => ({ name, length, beam, height }));

  const round = (v, dp) => { const r = Math.round(v * 10 ** dp) / 10 ** dp; return Object.is(r, -0) ? 0 : r; };
  const toM = (cm) => round((Number(cm) || 0) / CM, 5);
  const toCm = (m) => round((Number(m) || 0) * CM, 3);
  // A length in cm as text in metres, without the unit: 1,320 / 132.0 / 4.25
  const text = (cm) => { const m = (Number(cm) || 0) / CM, a = Math.abs(m); return a >= 1000 ? Math.round(m).toLocaleString("en-US") : a >= 10 ? m.toFixed(1) : String(round(m, 2)); };
  const sizeOf = (min, max) => [0, 1, 2].map((a) => max[a] - min[a]);
  const sizeText = (s) => `${s.map(text).join(" × ")} m`;

  // The dimension lines beside a ship: length along its starboard side, beam ahead of its bow, height at its stern.
  // near -1 (a camera that starts behind and to port): along its port side, behind its stern, and at its bow.
  // { gap, lines: [{ key, text, a, b, ticks: [[p, q], ...] }] }
  function dimensions(min, max, near = 1) {
    const s = sizeOf(min, max), gap = Math.max(...s) * 0.05, t = gap * 0.35;
    const x0 = min[0], x1 = max[0], y0 = min[1], y1 = max[1], z0 = min[2], z1 = max[2], z = z0 - gap * 0.5;
    const side = near > 0 ? y1 + gap : y0 - gap, ahead = near > 0 ? x1 + gap : x0 - gap, end = near > 0 ? x0 - gap : x1 + gap, sideH = near > 0 ? y1 : y0;
    const line = (key, name, cm, a, b, ax) => {
      const off = (p, k) => { const q = p.slice(); q[ax] += k; return q; };
      return { key, text: `${name} ${text(cm)} m`, a, b, ticks: [[off(a, -t), off(a, t)], [off(b, -t), off(b, t)]] };
    };
    return { gap, lines: [
      line("length", "Length", s[0], [x0, side, z], [x1, side, z], 1),
      line("beam", "Beam", s[1], [ahead, y0, z], [ahead, y1, z], 0),
      line("height", "Height", s[2], [end, sideH, z0], [end, sideH, z1], 0),
    ] };
  }
  // A reference ship's box beside the ship: on its far side (to port; near -1: to starboard),
  // middles level along X, on the same floor.
  function compareBox(name, min, max, near = 1) {
    const r = SHIPS.find((s) => s.name === name);
    if (!r) return null;
    const L = r.length * CM, B = r.beam * CM, H = r.height * CM, x = (min[0] + max[0]) / 2;
    const gap = Math.max(...sizeOf(min, max), L) * 0.06, y = near > 0 ? min[1] - gap : max[1] + gap + B;
    return { min: [x - L / 2, y - B, min[2]], max: [x + L / 2, y, min[2] + H], text: `${r.name} ${sizeText([L, B, H])}` };
  }
  const boxEdges = (a, b) => {
    const c = (i) => [i & 1 ? b[0] : a[0], i & 2 ? b[1] : a[1], i & 4 ? b[2] : a[2]], out = [];
    for (let i = 0; i < 8; i++) for (const k of [1, 2, 4]) if (!(i & k)) out.push([c(i), c(i | k)]);
    return out;
  };

  const Scale = { CM, MIN_SHIP, SHIPS, toM, toCm, text, sizeOf, sizeText, dimensions, compareBox, boxEdges };
  root.Scale = Scale;
  if (typeof module !== "undefined" && module.exports) module.exports = Scale;
})(typeof window !== "undefined" ? window : globalThis);
