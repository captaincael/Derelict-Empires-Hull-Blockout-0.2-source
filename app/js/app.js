// Controller: the hull list, the editor tabs (Hull, Shape, Bodies, Parts, Library, Reference, Arcs, Engines,
// Hardpoints, Settings), undo, files, export. Every edit rebuilds the hull (loft, solve, cut) and redraws the
// viewport; that takes milliseconds.
(function () {
  "use strict";
  const G = window.Geom, U = window.Scale;
  const $ = (s, r = document) => r.querySelector(s);
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const fmt = (v, dp = 1) => (Math.abs(v) >= 1000 ? Math.round(v).toLocaleString("en-US") : String(+(+v).toFixed(dp)));
  // Lengths: the data is the game's cm; everything shown or typed is metres.
  const m = (cm) => U.text(cm), cmOf = (v) => U.toCm(v), mOf = (cm) => U.toM(cm);
  const vec3m = (v) => `${m(v.X)}, ${m(v.Y)}, ${m(v.Z)}`;
  const SESSION = "hull-blockout-session";

  const S = {
    P: null, path: null, dirty: false, hullId: null, tab: "hull", sel: {}, heat: false, pinMode: false, placeMode: null,
    undo: [], redo: [], builds: new Map(), buildKeys: new Map(), viewer: null, heatPts: null, lastSaved: null,
    target: null,                         // the body whose stations the Hull tab edits (null: the main hull)
    soft: { on: false, radius: 3000 },    // soft selection when dragging a station (cm)
    refCache: new Map(),                  // reference path -> parsed OBJ
    library: [],                          // the user's pieces (plus the starter pieces)
    folders: [], shut: [],                // the library's folders ({ id, name }; a piece's folder is an id), and the ids of the closed ones
    var: { count: 6, range: 0.25, seed: 1, parts: false, locks: {} },
    gen: { class: "Frigate", archetype: "any", length: 0, detail: 0.5, weapons: true, tidy: true, count: 6, seed: 1 },
    pieceScale: 1,                        // a library piece's size when placed
    tidy: { merge: true, floating: "move" },
    ab: null,                             // A/B compare: { hullId, stash } while showing a snapshot
  };
  window.HB = S;
  const hull = () => S.P && (S.P.hulls.find((h) => h.id === S.hullId) || S.P.hulls[0]);
  const build = () => { const h = hull(); return h && S.builds.get(h.id); };
  // The owner of the stations being edited: the main hull or one of its bodies.
  const owner = () => { const h = hull(); if (!h) return null; return (S.target && h.bodies.find((b) => b.id === S.target)) || h; };

  // ------------------------------------------------------------------ edits and undo
  function snapshot() { return JSON.stringify({ P: S.P, hullId: S.hullId }); }
  function edit(fn, opts = {}) {
    if (!opts.noUndo) { S.undo.push(snapshot()); if (S.undo.length > 200) S.undo.shift(); S.redo = []; }
    fn();
    setDirty(true);
    rebuild(opts.keepEditor);
  }
  function undo() { if (!S.undo.length) return; S.redo.push(snapshot()); restore(S.undo.pop()); }
  function redo() { if (!S.redo.length) return; S.undo.push(snapshot()); restore(S.redo.pop()); }
  function restore(text) { const d = JSON.parse(text); S.P = d.P; S.hullId = d.hullId; setDirty(true); rebuild(); }
  function setDirty(d) {
    S.dirty = d; window.native.setDirty(d);
    const name = S.path ? S.path.split(/[\\/]/).pop() : "untitled.dehull";
    $("#docname").textContent = name + (d ? " •" : "");
    window.native.setTitle(`${name}${d ? " •" : ""} — Derelict Empires Hull Blockout`);
    // (Too big for local storage, with large models: drop the old session rather than restore a stale one.)
    try { localStorage.setItem(SESSION, JSON.stringify({ path: S.path, text: G.save(S.P), hullId: S.hullId, dirty: d })); } catch (e) { try { localStorage.removeItem(SESSION); } catch (e2) { /* nothing to do */ } }
  }

  // ------------------------------------------------------------------ rebuild
  let heatTimer = null;
  function buildHull(h, held) {
    try { return G.build(h, S.P.settings, held); } catch (e) { console.error(e); return { error: e.message, faces: [], tris: [], hardpoints: [], problems: [{ msg: "Build failed: " + e.message }], sockets: [], engines: [], engineBoxes: [] }; }
  }
  function rebuild(keepEditor) {
    // Only the hulls that changed are built again (a capital ship's solve takes a second or more).
    const settings = JSON.stringify(S.P.settings), keep = new Map();
    for (const h of S.P.hulls) {
      const key = settings + JSON.stringify(h), old = S.buildKeys.get(h.id);
      const b = old && old.key === key && S.builds.get(h.id) ? S.builds.get(h.id) : buildHull(h);
      keep.set(h.id, { key, b });
    }
    S.builds.clear(); S.buildKeys.clear();
    for (const [id, { key, b }] of keep) { S.builds.set(id, b); S.buildKeys.set(id, { key }); }
    if (!hull()) S.hullId = S.P.hulls[0] && S.P.hulls[0].id;
    if (S.target && !hull().bodies.some((b) => b.id === S.target)) S.target = null;
    renderList();
    if (!keepEditor) renderEditor(); else refreshResults();
    renderStatus();
    S.heatPts = null;
    ensureRef();
    drawView();
    if (S.heat) { clearTimeout(heatTimer); heatTimer = setTimeout(computeHeat, 60); }
  }
  // Rebuild the current hull only and redraw the mesh (live previews: sliders, drags).
  function quickRebuild() { const h = hull(); S.buildKeys.delete(h.id); S.builds.set(h.id, buildHull(h)); quickDraw(); renderStatus(); }
  function heatArc() {
    const h = hull(); if (!h) return null;
    if (S.sel.kind === "arc") return h.arcs.find((a) => a.id === S.sel.id);
    if (S.sel.kind === "hardpoint") { const hp = build().hardpoints.find((x) => x.name === S.sel.id); return hp && h.arcs.find((a) => a.id === hp.arcId); }
    return h.arcs[0];
  }
  function computeHeat() {
    const a = heatArc(), h = hull(), b = build();
    if (!a || !b || !b.faces) { S.heatPts = null; drawView(); return; }
    S.heatPts = G.heat(h, S.P.settings, a.id, b.faces);
    drawView();
    const tag = $("#heatArc"); if (tag) tag.textContent = a.name;
  }
  function viewCtx() {
    const h = hull();
    const edits = S.tab === "symmetry", pl = edits && h ? thePlane(h) : null;
    return { target: S.target, planes: edits, plane: pl && pl.id, planeEdit: !!pl && !picked().length, refTris: refTrisOf(h), stationsOn: S.tab === "hull" || S.sel.kind === "station" || S.sel.kind === "stpt" };
  }
  function drawView() { if (S.viewer) { S.viewer.ctx = viewCtx(); S.viewer.show(hull(), build(), selShown(), S.heat ? S.heatPts : null); } }

  // ------------------------------------------------------------------ selecting several parts and bodies
  // S.sel is the one clicked last ({ kind, id }, which carries the gizmo); its `more` are the rest.
  const ITEM = new Set(["part", "body"]);
  function picked() {
    if (!ITEM.has(S.sel.kind)) return [];
    const h = hull(), kinds = new Map(h.parts.map((x) => [x.id, "part"]).concat(h.bodies.map((x) => [x.id, "body"])));
    return [S.sel, ...(S.sel.more || [])].filter((x) => kinds.get(x.id) === x.kind).map((x) => ({ kind: x.kind, id: x.id }));
  }
  const pickedIds = () => picked().map((x) => x.id);
  const selShown = () => (ITEM.has(S.sel.kind) ? Object.assign({ ids: pickedIds() }, picked()[0]) : S.sel);
  const pickItems = (list) => { S.sel = list.length ? Object.assign({}, list[0], { more: list.slice(1) }) : {}; };
  const asSel = (xs) => xs.map((x) => ({ kind: x.stations ? "body" : "part", id: x.id }));
  const reselect = () => { renderEditor(); drawView(); };
  function toggleItem(o) {
    const l = picked(), on = l.some((x) => x.id === o.id);
    pickItems(on ? l.filter((x) => x.id !== o.id) : [o, ...l]); S.anchor = o.id; reselect();
  }
  // A row clicked: Ctrl adds or takes away, Shift takes the run from the last one clicked.
  function clickRow(e, kind, id, list) {
    const add = e.ctrlKey || e.metaKey;
    if (e.shiftKey) {
      const j = list.findIndex((x) => x.id === id), a = list.findIndex((x) => x.id === S.anchor), i = a < 0 ? j : a;
      const run = list.slice(Math.min(i, j), Math.max(i, j) + 1).filter((x) => x.id !== id).map((x) => ({ kind, id: x.id })), has = new Set(run.map((x) => x.id).concat(id));
      if (a < 0) S.anchor = id;
      pickItems([{ kind, id }, ...run, ...(add ? picked().filter((x) => !has.has(x.id)) : [])]); return reselect();
    }
    if (add) return toggleItem({ kind, id });
    S.anchor = id; S.sel = { kind, id }; reselect();
  }
  function selectAll() { // of the tab's kind, else both; not what's on a hidden or locked layer
    const h = hull(), o = S.viewer ? S.viewer.opts : { hidden: {}, locked: {} }, all = S.tab === "parts" ? h.parts : S.tab === "bodies" ? h.bodies : G.itemsOf(h);
    if (S.tab !== "bodies" && S.tab !== "symmetry") S.tab = "parts";
    pickItems(asSel(all.filter((x) => !o.hidden[x.layer] && !o.locked[x.layer]))); reselect();
  }
  function removePicked() { const ids = pickedIds(); if (ids.length) edit(() => { G.removeItems(hull(), ids); S.sel = {}; }); }
  function duplicatePicked() { const h = hull(), ids = pickedIds(); if (ids.length) edit(() => pickItems(asSel(G.duplicateItems(h, ids, [-Math.round(100 * G.templateScale(h)), 0, 0])))); }
  function setGroup(name) { const h = hull(), q = new Set(pickedIds()); edit(() => { for (const x of G.itemsOf(h)) if (q.has(x.id)) x.group = name; }); }
  const newGroupName = (base) => uniq(G.itemsOf(hull()).map((x) => x.group).filter(Boolean), base);
  // The selection's own box, above the lists, once there's more than one thing in it.
  function selBox() {
    const l = picked(); if (l.length < 2) return "";
    const h = hull(), n = (k) => l.filter((x) => x.kind === k).length, q = new Set(pickedIds()), grouped = G.itemsOf(h).some((x) => q.has(x.id) && x.group);
    const say = [n("part") && `${n("part")} part${n("part") > 1 ? "s" : ""}`, n("body") && `${n("body")} bod${n("body") > 1 ? "ies" : "y"}`].filter(Boolean).join(", ");
    return `<div class="derived" id="selBox"><h4>Selected: ${say}</h4><div class="row"><button class="primary" id="sBundle" title="Ctrl+G">Make prefab…</button><button id="sDup" title="Ctrl+D">Duplicate</button><button id="sGroup" title="So they move together from now on">Group</button>${grouped ? `<button id="sUngroup">Ungroup</button>` : ""}<button id="sDel" class="danger" title="Del">Delete</button></div><div class="note">Move (W), rotate (E) or scale (R) them together in the view. Esc lets go.</div></div>`;
  }
  // Your prefabs, to place from the Parts and Bodies tabs (they're the library's own pieces).
  const prefabRow = () => `<div class="prefabs"><h4><span>Prefabs</span><button class="mini" id="pfNew" title="Bundle the selection (Ctrl+G)" ${picked().length ? "" : "disabled"}>From selection…</button></h4>${S.library.length ? shelves().filter((f) => f.pieces.length).map((f) => `${f.id ? foldButton(f) : ""}${isShut(f.id) ? "" : `<div class="addrow">${f.pieces.map((p) => `<button data-place="${p.id}" class="${S.placeMode === p.id ? "on" : ""}" title="Then click the hull where it goes">+ ${esc(p.name)}</button>`).join("")}</div>`}`).join("") : `<div class="hint">Ctrl+click parts and bodies, in the view or the lists, then Ctrl+G bundles them to place on any hull.</div>`}</div>`;
  function bindSel(root) {
    const on = (id, fn) => { const el = $(id, root); if (el) el.onclick = fn; };
    on("#sBundle", bundle); on("#pfNew", bundle); on("#sDup", duplicatePicked); on("#sDel", removePicked);
    on("#sGroup", () => setGroup(newGroupName("Group"))); on("#sUngroup", () => setGroup("")); on("#selGroup", () => { pickItems(asSel(G.withMates(hull(), pickedIds()))); reselect(); });
    bindFolds(root);
    root.querySelectorAll("[data-place]").forEach((b) => b.onclick = () => setPlaceMode(S.placeMode === b.dataset.place ? null : b.dataset.place));
  }
  function bundle() {
    const h = hull(), own = G.withMates(h, pickedIds());
    if (!own.length) return toast("Select what to bundle first: Ctrl+click adds parts and bodies to the selection.", true);
    savePieceDialog(h, own);
  }

  // ------------------------------------------------------------------ the reference underlay
  // Each hull may carry a reference OBJ (ref.path); it's read once per session and kept parsed.
  function ensureRef() {
    const h = hull(); const r = h && h.ref;
    if (!r || !r.path || S.refCache.has(r.path)) return;
    S.refCache.set(r.path, null);
    window.native.readFile(r.path).then((res) => {
      if (!res || res.error) { S.refCache.delete(r.path); toast("Couldn't read the reference: " + ((res && res.error) || r.path), true); return; }
      S.refCache.set(r.path, G.parseOBJ(res.text));
      drawView(); if (S.tab === "reference" || S.tab === "hull") renderEditor();
    });
  }
  function refTrisOf(h) {
    const r = h && h.ref; if (!r || !r.path) return null;
    const obj = S.refCache.get(r.path); if (!obj) return null;
    const key = JSON.stringify([r.path, r.scale, r.offset, r.yaw, r.flip, r.axes]);
    if (S._refKey !== key) { S._refKey = key; S._refTris = G.refTris(obj, r); }
    return Object.assign(S._refTris, { opacity: r.opacity ?? 0.25, visible: r.visible !== false });
  }

  // ------------------------------------------------------------------ hull list
  function renderList() {
    const el = $("#list");
    const b = (h) => S.builds.get(h.id);
    el.innerHTML = `<div class="lhead"><b>Hulls</b><div class="hint">One project holds a family: duplicate a hull to make a variant.</div></div>
      <div class="items">${S.P.hulls.map((h) => {
        const bb = b(h), n = bb ? bb.hardpoints.length : 0, want = h.arcs.filter((a) => a.enabled !== false).length;
        const probs = bb ? bb.problems.length : 0;
        return `<div class="item ${h.id === S.hullId ? "on" : ""}" data-hull="${h.id}"><div class="nm"><span>${esc(h.name)}</span>${probs ? `<span class="badge w">${probs}</span>` : ""}</div>
          <div class="sub">${esc(h.class || "")} · ${G.baseOf(h) ? "model" : h.stations.length + " st"} · ${h.bodies.length ? h.bodies.length + " bodies · " : ""}${h.parts.length} parts · ${n} hp${bb && bb.bounds ? ` · ${m(bb.bounds.max[0] - bb.bounds.min[0])} m` : ""}</div></div>`;
      }).join("")}</div>
      <div class="lfoot"><button data-l="new">+ New</button><button data-l="gen" title="New hulls made from a seed: class, archetype, length, detail (G)">+ Generate…</button><button data-l="model" title="A new hull built on a model from Blender (GLB or glTF)">+ From model…</button><button data-l="dup" title="Ctrl+D">Duplicate</button><button class="danger" data-l="del">Delete</button></div>`;
    el.querySelectorAll("[data-hull]").forEach((d) => d.onclick = () => { S.hullId = d.dataset.hull; S.sel = {}; S.target = null; S.ab = null; renderList(); renderEditor(); renderStatus(); ensureRef(); drawView(); if (S.heat) computeHeat(); setTimeout(() => S.viewer && S.viewer.view("persp"), 0); });
    el.querySelector('[data-l="new"]').onclick = () => edit(() => { const h = G.fullScaleHull(G.uniqueName(S.P, "Hull")); S.P.hulls.push(h); S.hullId = h.id; S.sel = {}; S.target = null; });
    el.querySelector('[data-l="dup"]').onclick = duplicateHull;
    el.querySelector('[data-l="model"]').onclick = () => importDialog("newHull");
    el.querySelector('[data-l="gen"]').onclick = generateDialog;
    el.querySelector('[data-l="del"]').onclick = () => {
      if (S.P.hulls.length < 2) return toast("A project keeps at least one hull.", true);
      const h = hull();
      confirmBox(`Delete ${esc(h.name)}?`, "Delete", () => edit(() => { S.P.hulls = S.P.hulls.filter((x) => x !== h); S.hullId = S.P.hulls[0].id; S.sel = {}; S.target = null; }));
    };
  }
  function duplicateHull() { edit(() => { const c = G.duplicateHull(S.P, hull()); S.P.hulls.splice(S.P.hulls.indexOf(hull()) + 1, 0, c); S.hullId = c.id; S.sel = {}; S.target = null; }); }

  // ------------------------------------------------------------------ editor
  const TABS = [["hull", "Hull"], ["shape", "Shape"], ["bodies", "Bodies"], ["parts", "Parts"], ["symmetry", "Symmetry"], ["library", "Library"], ["reference", "Reference"], ["arcs", "Arcs"], ["engines", "Engines"], ["hardpoints", "Hardpoints"], ["settings", "Settings"]];
  function renderEditor() {
    const h = hull(), el = $("#editor");
    if (!h) { el.innerHTML = ""; return; }
    const b = build();
    const probs = b ? b.problems.length : 0;
    const over = b && b.tris && b.budget ? b.tris.length / b.budget : 0;
    el.innerHTML = `<div class="ehead"><div class="title"><input id="hullName" value="${esc(h.name)}"></div>
      <div class="sizebar" title="Length × beam × height of the whole ship, in metres"><span>Length × beam × height</span> <b id="shipSize">${b && b.tris && b.tris.length ? U.sizeText(U.sizeOf(b.bounds.min, b.bounds.max)) : "—"}</b> <button class="mini" id="scaleBtn" title="Make the ship bigger or smaller, the same in every direction">Scale…</button></div>
      <div class="file">${b && b.tris ? `<span class="tri ${over > 2 ? "e" : over > 1 ? "w" : ""}" title="Triangles against the ${esc(h.class)} target (Settings)">${b.tris.length.toLocaleString("en-US")} / ${b.budget.toLocaleString("en-US")} triangles</span> · ${b.shells} shells · ${b.hardpoints.length} hardpoints` : ""}${S.ab ? ` · <b style="color:#ffd166">showing snapshot (B to go back)</b>` : ""}${h.exportPath ? ` · exports to ${esc(h.exportPath)}` : ""}</div>
      <div class="tabs">${TABS.map(([k, l]) => `<button data-tab="${k}" class="${S.tab === k ? "on" : ""}">${l}${k === "arcs" && probs ? ` <span class="badge w">${probs}</span>` : ""}</button>`).join("")}</div></div>
      <div class="ebody" id="ebody"></div>`;
    $("#hullName").onchange = (e) => edit(() => { h.name = e.target.value.trim() || h.name; });
    $("#scaleBtn").onclick = scaleDialog;
    el.querySelectorAll("[data-tab]").forEach((t) => t.onclick = () => { S.tab = t.dataset.tab; renderEditor(); drawView(); });
    ({ hull: tabHull, shape: tabShape, bodies: tabBodies, parts: tabParts, symmetry: tabSymmetry, library: tabLibrary, reference: tabReference, arcs: tabArcs, engines: tabEngines, hardpoints: tabHardpoints, settings: tabSettings })[S.tab](h, $("#ebody"), b);
  }
  // Uniform scale: type any one of length, beam, height or the factor and the rest follow; or take a reference ship's
  // length. This hull or every hull in the project by the same factor, with or without the project's socket sizes.
  function scaleDialog() {
    if (S.ab) toggleAB();
    const h = hull(), b = build();
    if (!b || b.error || !b.tris.length) return toast("The hull doesn't build, so it has no size to scale.", true);
    const D = U.sizeOf(b.bounds.min, b.bounds.max), many = S.P.hulls.length > 1, z = S.P.settings;
    const names = ["Length", "Beam", "Height"];
    let f = 1;
    modal(`<h3>Scale ${esc(h.name)}</h3><p class="muted">Every direction by the same factor: type any one and the others follow.</p>
      ${names.map((n, i) => `<div class="f"><label for="sc${i}">${n} (m)</label><input type="number" id="sc${i}" min="0" step="1"></div>`).join("")}
      <div class="f"><label for="scF">Factor (×)</label><input type="number" id="scF" min="0" step="0.1"></div>
      <div class="f"><label for="scRef">As long as</label><select id="scRef"><option value="">A Star Citizen ship…</option>${U.SHIPS.map((r) => `<option value="${r.length}">${esc(r.name)} (${r.length} × ${r.beam} × ${r.height} m)</option>`).join("")}</select></div>
      ${many ? `<div class="f"><label for="scAll">Scale</label><select id="scAll"><option value="0">This hull only</option><option value="1">All ${S.P.hulls.length} hulls, by the same factor</option></select></div>` : ""}
      <div class="f" title="Socket sides, spacing and sample step (Settings). Every hull in the project shares them"><label for="scSock">Sockets too</label><input type="checkbox" id="scSock" ${many ? "" : "checked"}></div>
      <div class="hint" id="scInfo"></div>
      <div class="btns"><button data-close>Cancel</button><button class="primary" id="scGo">Scale</button></div>`);
    const show = (skip) => {
      names.forEach((_, i) => { const el = $("#sc" + i); if (el !== skip) el.value = +(D[i] * f / U.CM).toFixed(2); });
      if ($("#scF") !== skip) $("#scF").value = +f.toPrecision(6);
      const side = G.sideOf(z, "Small_Weapon"), on = $("#scSock").checked;
      $("#scInfo").textContent = `Small socket: ${m(side)} m${on ? ` → ${m(side * f)} m` : ", unchanged"}.` + (many && on && $("#scAll").value === "0" ? " The project's other hulls share the socket sizes, so theirs change too." : "") + (D[0] * f < 0.9 * U.MIN_SHIP * U.CM ? ` The smallest ships are about ${U.MIN_SHIP} m long.` : "");
      $("#scGo").disabled = !(f > 0) || !Number.isFinite(f) || Math.abs(f - 1) < 1e-9;
    };
    names.forEach((_, i) => { $("#sc" + i).oninput = (e) => { f = D[i] > 0 ? (+e.target.value * U.CM) / D[i] : 0; $("#scRef").value = ""; show(e.target); }; });
    $("#scF").oninput = (e) => { f = +e.target.value; $("#scRef").value = ""; show(e.target); };
    $("#scRef").onchange = (e) => { if (e.target.value) { f = (+e.target.value * U.CM) / D[0]; show(); } };
    $("#scSock").onchange = () => show();
    if (many) $("#scAll").onchange = (e) => { $("#scSock").checked = e.target.value === "1"; show(); };
    show();
    $("#scGo").onclick = () => {
      const all = many && $("#scAll").value === "1", sockets = $("#scSock").checked;
      closeModal();
      edit(() => { for (const x of all ? S.P.hulls : [h]) G.scaleHull(x, f); if (sockets) G.scaleSettings(z, f); });
      if (S.viewer) S.viewer.view("persp");
      toast(`Scaled ${all ? `${S.P.hulls.length} hulls` : h.name} × ${+f.toPrecision(4)}.`);
    };
  }
  // A labelled field bound to obj[key] (number, text, select, check). opts: { step, min, max, options, hint, after,
  // m: true for a length (kept in cm; shown, typed, stepped and limited in metres) }
  function field(label, obj, key, type, opts = {}) {
    const id = "f" + Math.random().toString(36).slice(2, 8);
    let input;
    const v = opts.m ? mOf(obj[key]) : obj[key];
    if (type === "select") input = `<select id="${id}">${opts.options.map((o) => { const [val, lab] = Array.isArray(o) ? o : [o, o]; return `<option value="${esc(val)}" ${String(v ?? "") === String(val) ? "selected" : ""}>${esc(lab)}</option>`; }).join("")}</select>`;
    else if (type === "check") input = `<input type="checkbox" id="${id}" ${v ? "checked" : ""}>`;
    else if (type === "text") input = `<input type="text" id="${id}" value="${esc(v)}">`;
    else input = `<input type="number" id="${id}" value="${esc(v)}" step="${opts.step ?? 1}" ${opts.min !== undefined ? `min="${opts.min}"` : ""} ${opts.max !== undefined ? `max="${opts.max}"` : ""}>`;
    const html = `<div class="f" title="${esc(opts.hint || "")}"><label for="${id}">${esc(label)}</label>${input}</div>`;
    const bind = (root) => {
      const inp = root.querySelector("#" + id);
      inp.onchange = () => {
        let nv = type === "check" ? inp.checked : type === "number" ? parseFloat(inp.value) : inp.value;
        if (type === "number") { if (!Number.isFinite(nv)) { inp.value = v; return; } if (opts.min !== undefined) nv = Math.max(opts.min, nv); if (opts.max !== undefined) nv = Math.min(opts.max, nv); }
        if (type === "select" && opts.numeric) nv = +nv;
        if (type === "select" && opts.nullable && nv === "") nv = null;
        if (opts.m) nv = cmOf(nv);
        edit(() => { obj[key] = nv; opts.after && opts.after(nv); }, { keepEditor: !opts.rerender });
      };
    };
    return { html, bind };
  }
  function vecField(label, obj, key, opts = {}) {
    const id = "v" + Math.random().toString(36).slice(2, 8), v = obj[key] || {}, keys = opts.keys || ["X", "Y", "Z"];
    const html = `<div class="f" title="${esc(opts.hint || "")}"><label>${esc(label)}</label><div class="vec" id="${id}">${keys.map((k) => `<input type="number" data-k="${k}" value="${esc(opts.m ? mOf(v[k]) : v[k] ?? 0)}" step="${opts.step ?? 1}" title="${k}">`).join("")}</div></div>`;
    const bind = (root) => root.querySelectorAll(`#${id} input`).forEach((inp) => inp.onchange = () => {
      const nv = parseFloat(inp.value); if (!Number.isFinite(nv)) return;
      edit(() => { obj[key] = Object.assign({}, obj[key], { [inp.dataset.k]: opts.m ? cmOf(nv) : nv }); }, { keepEditor: true });
    });
    return { html, bind };
  }
  const mount = (root, parts) => { root.insertAdjacentHTML("beforeend", parts.map((p) => (typeof p === "string" ? p : p.html)).join("")); parts.forEach((p) => p.bind && p.bind(root)); };
  const group = (title, extra = "") => `<div class="group"><h4><span>${esc(title)}</span>${extra}</h4></div>`;

  // --- Hull: spine stations and their profiles (of the main hull, or of a body)
  function tabHull(h, root) {
    const o = owner(), isBody = o !== h;
    if (!isBody && h.base && h.base.mesh) return tabModelHull(h, root);
    const asym = isBody || G.hullFree(h); // may the sides differ? (a body's always)
    const st = o.stations;
    const selSt = S.sel.kind === "station" && st.find((s) => s.id === S.sel.id) || (S.sel.kind === "stpt" && st.find((s) => s.id === S.sel.id));
    mount(root, [
      `<div class="f"><label>Editing</label><select id="tgt"><option value="">Main hull</option>${h.bodies.map((b) => `<option value="${b.id}" ${S.target === b.id ? "selected" : ""}>Body: ${esc(b.name)}</option>`).join("")}</select></div>`,
      group(isBody ? `Body ${o.name}` : "Hull"),
      isBody ? "" : field("Class", h, "class", "select", { options: G.CLASSES, rerender: true, hint: "Sets the triangle target (Settings)" }),
      field("Sides", o, "sides", "select", { options: [4, 6, 8, 10, 12, 16].map((n) => [n, n + " (every station)"]), numeric: true, hint: "Points round every station's profile. A custom profile keeps its points only at the count it was drawn with.", rerender: true }),
      isBody ? "" : { html: `<div class="f" title="Where the sides may differ, each station can move sideways (Y) and have a port profile of its own"><label>Port and starboard</label><span>${asym ? "May differ" : "The same"} <button class="link" id="hullSym">Symmetry…</button></span></div>`, bind: (r) => { r.querySelector("#hullSym").onclick = toSymmetry; } },
      field("Follow spine", o, "followSpine", "check", { rerender: true, hint: "Pitch every section square to the keel (the line between its neighbours), so a curved or hooked keel lofts cleanly" }),
      isBody ? "" : `<div class="f" title="Loft the main hull from stations, or use a model made in Blender"><label>Built from</label><span><b>Stations</b> <button class="mini" id="useModel">Use a model…</button>${h.lastBase && G.meshOf(h, h.lastBase.mesh) ? ` <button class="mini" id="backModel" title="Use the model this hull was built from before">Back to the model</button>` : ""}</span></div>`,
      `<div class="hint">Stations are cross-sections along the spine, lofted in list order, bow first (X forward, metres). Pitch tilts a section (+ leans its top aft, - forward), so a prow can hook down past vertical. A station with zero width and height is a point.</div>`,
      group("Stations", `<span><button class="mini" data-st="up" title="Move the selected station toward the bow" ${selSt && st.indexOf(selSt) > 0 ? "" : "disabled"}>▲</button> <button class="mini" data-st="down" title="Move it toward the stern" ${selSt && st.indexOf(selSt) < st.length - 1 ? "" : "disabled"}>▼</button> <button class="mini" data-st="add" title="Insert a station after the selected one (or at the stern)">+ Station</button> <button class="mini danger" data-st="del" ${selSt && st.length > 2 ? "" : "disabled"}>Delete</button></span>`),
      `<table class="tbl st"><tr><th>#</th><th>X (m)</th><th>Z (m)</th>${asym ? "<th>Y (m)</th>" : ""}<th>Width</th><th>Height</th><th>Top</th><th>Bot</th><th>Pitch</th><th>Shape</th></tr>${st.map((s, i) => `<tr data-row="${s.id}" class="${selSt === s ? "on" : ""}"><td class="muted">${i + 1}</td>${["x", "z"].concat(asym ? ["y"] : []).concat(["w", "h"]).map((k) => `<td><input type="number" data-k="${k}" value="${mOf(s[k])}" step="1"></td>`).join("")}${["top", "bottom"].map((k) => `<td><input type="number" data-k="${k}" value="${s[k]}" step="0.05" min="0"></td>`).join("")}<td><input type="number" data-k="pitch" value="${s.pitch ?? 0}" step="5" ${o.followSpine ? "disabled title='Set by Follow spine'" : ""}></td><td><select data-k="shape">${["poly", "box", "custom"].map((x) => `<option ${s.shape === x ? "selected" : ""}>${x}</option>`).join("")}</select></td></tr>`).join("")}</table>
      <div class="hint">Top / Bot scale the profile's width at its top and bottom (a wedge, a keel). poly is a regular polygon with a flat top; box a chamfered box; custom, points you drag below or on the station in the view.</div>
      <div class="row"><button id="morphBtn" ${selSt ? "" : "disabled"} title="Blend the profiles of the stations between the selected one and another">Morph profiles…</button>${isBody ? "" : `<button id="fitSel" ${selSt && refTrisOf(h) ? "" : "disabled"} title="Fit the selected station's width, height, centre and profile to the reference at its X">Fit to reference</button>`}</div>`,
    ]);
    $("#tgt", root).onchange = (e) => { S.target = e.target.value || null; S.sel = {}; renderEditor(); drawView(); };
    const um = $("#useModel", root); if (um) um.onclick = () => importDialog("hull");
    const bm = $("#backModel", root); if (bm) bm.onclick = () => edit(() => { h.base = h.lastBase; delete h.lastBase; S.sel = {}; });
    root.querySelectorAll("[data-row]").forEach((tr) => {
      const s = st.find((x) => x.id === tr.dataset.row);
      tr.onclick = () => {
        if (S.sel.id === s.id) return;
        S.sel = { kind: "station", id: s.id, owner: S.target };
        renderEditor(); drawView();
      };
      tr.querySelectorAll("[data-k]").forEach((inp) => inp.onchange = () => {
        const k = inp.dataset.k;
        let v = k === "shape" ? inp.value : parseFloat(inp.value);
        if (k !== "shape" && !Number.isFinite(v)) return;
        if (["w", "h", "top", "bottom"].includes(k)) v = Math.max(0, v);
        if (["x", "y", "z", "w", "h"].includes(k)) v = cmOf(v);
        edit(() => {
          s[k] = v;
          if (k === "shape" && v === "custom" && (!s.pts || s.pts.length !== o.sides / 2)) s.pts = G.halfProfile(Object.assign({}, s, { shape: "poly" }), o.sides).map((p) => p.map((x) => +x.toFixed(3)));
          S.sel = { kind: "station", id: s.id, owner: S.target };
        }, { keepEditor: k !== "shape" });
      });
    });
    const sb = (k) => root.querySelector(`[data-st="${k}"]`);
    sb("add").onclick = () => edit(() => {
      const i = selSt ? st.indexOf(selSt) : st.length - 1;
      const a = st[i], nb = st[i + 1];
      const ns = nb ? Object.assign(G.clone(a), { id: G.newId("st"), x: Math.round((a.x + nb.x) / 2), z: Math.round((a.z + nb.z) / 2), w: Math.round((a.w + nb.w) / 2), h: Math.round((a.h + nb.h) / 2), pitch: Math.round(((a.pitch || 0) + (nb.pitch || 0)) / 2) })
        : Object.assign(G.clone(a), { id: G.newId("st"), x: Math.round(a.x - 200 * G.templateScale(h)) });
      st.splice(i + 1, 0, ns); S.sel = { kind: "station", id: ns.id, owner: S.target };
    });
    sb("del").onclick = () => edit(() => { const i = st.indexOf(selSt); if (i >= 0) st.splice(i, 1); S.sel = {}; });
    sb("up").onclick = () => edit(() => { const i = st.indexOf(selSt); if (i > 0) { st.splice(i, 1); st.splice(i - 1, 0, selSt); } });
    sb("down").onclick = () => edit(() => { const i = st.indexOf(selSt); if (i >= 0 && i < st.length - 1) { st.splice(i, 1); st.splice(i + 1, 0, selSt); } });
    $("#morphBtn", root).onclick = () => morphDialog(o, selSt);
    const fs = $("#fitSel", root); if (fs) fs.onclick = () => fitSelected(h, selSt);
    root.insertAdjacentHTML("beforeend", `<div id="profBox"></div>`);
    if (selSt) profileEditor(o, selSt, root.querySelector("#profBox"), isBody ? null : refTrisOf(h));
  }
  // The main hull as a model (hull.base): where it sits, its stretch, the model's facts; or back to the stations.
  function tabModelHull(h, root) {
    const B = h.base, m = G.meshOf(h, B.mesh);
    mount(root, [
      `<div class="f"><label>Editing</label><select id="tgt"><option value="">Main hull</option>${h.bodies.map((b) => `<option value="${b.id}">Body: ${esc(b.name)}</option>`).join("")}</select></div>`,
      group("Hull"),
      field("Class", h, "class", "select", { options: G.CLASSES, rerender: true, hint: "Sets the triangle target (Settings)" }),
      `<div class="f"><label>Built from</label><span><b>Model</b> <button class="mini" id="toStations" title="Loft the main hull from its stations again (the model stays in the project: switch back any time)">Back to stations</button> <button class="mini" id="otherModel">Other model…</button></span></div>`,
      `<div class="hint">The main hull is a model imported from a file, in place of the lofted stations. Hardpoints are cut into its flat faces; the Shape tab's Length, Beam, Height, Hook and Arch knobs still reshape it. Bodies, parts and engines work as on any hull.</div>`,
      vecField("Position (centre, m)", B, "pos", { m: true, hint: "Where the model's box centre sits, metres" }),
      vecField("Rotation", B, "rot", { keys: ["Pitch", "Yaw", "Roll"], step: 5, hint: "Degrees, about the model's centre" }),
      vecField("Size (m)", B, "size", { m: true, hint: "The model's box: length (X), width (Y), height (Z). Each axis stretches it" }),
      meshInfo(h, m, "hm"),
    ]);
    $("#tgt", root).onchange = (e) => { S.target = e.target.value || null; S.sel = {}; renderEditor(); drawView(); };
    $("#toStations", root).onclick = () => edit(() => { h.lastBase = G.clone(h.base); h.base = null; S.sel = {}; });
    $("#otherModel", root).onclick = () => importDialog("hull");
    const rl = $("#hmReload", root); if (rl) rl.onclick = () => reloadMesh(h, B.mesh);
    const rs = $("#hmReset", root); if (rs) rs.onclick = () => m && edit(() => { B.size = G.clone(m.size); }, { keepEditor: true });
  }
  function morphDialog(o, from) {
    const others = o.stations.filter((s) => Math.abs(o.stations.indexOf(s) - o.stations.indexOf(from)) >= 2);
    if (!others.length) return toast("Morph needs another station at least two along.", true);
    modal(`<h3>Morph profiles</h3><p class="muted">Blend the profiles of the stations between station ${o.stations.indexOf(from) + 1} and:</p>
      <div class="f"><label>To station</label><select id="mTo">${others.map((s) => `<option value="${s.id}">${o.stations.indexOf(s) + 1} (X ${m(s.x)} m)</option>`).join("")}</select></div>
      <div class="hint">The stations between become custom profiles, each a step of the way from one shape to the other. Their widths and heights stay.</div>
      <div class="btns"><button data-close>Cancel</button><button class="primary" id="mGo">Morph</button></div>`);
    $("#mGo").onclick = () => { const to = $("#mTo").value; closeModal(); edit(() => { const n = G.morphProfiles(o, from.id, to, o.sides); toast(`Blended ${n} station${n === 1 ? "" : "s"}.`); }); };
  }
  function fitSelected(h, s) {
    const rt = refTrisOf(h); if (!rt) return;
    const K = Math.max(4, Math.round(h.sides / 2) * 2);
    const st = h.style || G.STYLE_NEUTRAL;
    const eff = G.effectiveStations(h)[h.stations.indexOf(s)];
    const f = G.fitStation(rt, eff.x, K, { profile: true, symmetric: !G.hullFree(h) });
    if (!f) return toast("The reference doesn't reach this station's X.", true);
    edit(() => {
      // into the designer's space (undo the style's scales and keel shift)
      s.w = Math.round(f.w / (st.beam || 1)); s.h = Math.round(f.h / (st.height || 1));
      s.z = Math.round((f.z - G.keelShift(h, s.x)) / (st.height || 1)); if (G.hullFree(h)) s.y = Math.round(f.y / (st.beam || 1));
      s.top = 1; s.bottom = 1; s.shape = "custom"; s.pts = f.pts; if (f.ptsPort) s.ptsPort = f.ptsPort;
    });
  }
  // The selected station's profile: its outline, the reference cut at its X (grey), and draggable points (custom).
  function profileEditor(o, s, root, rt) {
    const W = 260, pad = 26, K = Math.max(4, Math.round(o.sides / 2) * 2), asym = o !== hull() || G.hullFree(o);
    const fullness = o === hull() ? (hull().style || {}).fullness || 0 : 0;
    const half = G.halfProfile(s, K, fullness), port = asym ? G.portHalf(s, K, fullness) : half;
    const sx = (y) => W / 2 + y * (W / 2 - pad), sy = (z) => W / 2 - z * (W / 2 - pad);
    const ringPts = () => { const hh = G.halfProfile(s, K, fullness), pp = asym ? G.portHalf(s, K, fullness) : hh; return hh.concat(pp.slice().reverse().map(([y, z]) => [-y, z])); };
    const custom = s.shape === "custom";
    // the reference slice, in this station's normalised box (main hull only; the effective station's width / height)
    let refSvg = "";
    if (rt && o === hull()) {
      const i = o.stations.indexOf(s), e = G.effectiveStations(o)[i];
      if (e && e.w > 0 && e.h > 0) {
        const segs = G.refSlice(rt, e.x);
        refSvg = segs.map(([a, b]) => `<line class="refseg" x1="${sx((a[0] - (asym ? e.y : 0)) / (e.w / 2))}" y1="${sy((a[1] - e.z) / (e.h / 2))}" x2="${sx((b[0] - (asym ? e.y : 0)) / (e.w / 2))}" y2="${sy((b[1] - e.z) / (e.h / 2))}"/>`).join("");
      }
    }
    root.innerHTML = "";
    root.insertAdjacentHTML("beforeend", `${group(`Profile at X ${m(s.x)} m`)}
      <svg class="prof" width="${W}" height="${W}" viewBox="0 0 ${W} ${W}">
        <rect x="${pad}" y="${pad}" width="${W - 2 * pad}" height="${W - 2 * pad}" fill="none" stroke="#3a3a3a" stroke-dasharray="4 4"/>
        <line class="axis" x1="${W / 2}" y1="6" x2="${W / 2}" y2="${W - 6}"/><line class="axis" x1="6" y1="${W / 2}" x2="${W - 6}" y2="${W / 2}"/>
        <g class="refslice">${refSvg}</g>
        <polygon class="outline" points="${ringPts().map(([y, z]) => `${sx(y)},${sy(z)}`).join(" ")}"/>
        ${half.map(([y, z], i) => `<circle class="pt" data-i="${i}" data-side="1" cx="${sx(y)}" cy="${sy(z)}" r="${custom ? 6 : 3.5}"/>`).join("")}
        ${port.map(([y, z], i) => `<circle class="pt ${asym && s.ptsPort ? "" : "mir"}" ${asym && s.ptsPort && custom ? `data-i="${i}" data-side="-1"` : ""} cx="${sx(-y)}" cy="${sy(z)}" r="${asym && s.ptsPort && custom ? 6 : 3}"/>`).join("")}
      </svg>
      <div class="hint">${custom ? `Drag the starboard points${asym && s.ptsPort ? " and the port points" : " (port mirrors them)"}. The dashed square is the station's width × height.${rt ? " Grey: the reference cut here." : ""}` : `A ${s.shape} profile. <button class="link" id="mkCustom">Make it custom</button> to drag its points.`}
        ${asym && custom && !s.ptsPort ? ` <button class="link" id="mkPort">Give the port side its own points</button>` : ""}${asym && s.ptsPort ? ` <button class="link" id="rmPort">Mirror the starboard side again</button>` : ""}</div>`);
    const mk = root.querySelector("#mkCustom");
    if (mk) mk.onclick = () => edit(() => { s.pts = half.map((p) => p.map((x) => +x.toFixed(3))); s.shape = "custom"; });
    const mp = root.querySelector("#mkPort"); if (mp) mp.onclick = () => edit(() => { s.ptsPort = G.clone(s.pts); });
    const rp = root.querySelector("#rmPort"); if (rp) rp.onclick = () => edit(() => { delete s.ptsPort; });
    if (!custom) return;
    const svg = root.querySelector(".prof");
    let drag = null, snap = null;
    svg.querySelectorAll(".pt[data-i]").forEach((c) => c.onpointerdown = (e) => { drag = { i: +c.dataset.i, side: +c.dataset.side, el: c }; snap = snapshot(); svg.setPointerCapture(e.pointerId); });
    svg.onpointermove = (e) => {
      if (!drag) return;
      const r = svg.getBoundingClientRect();
      const y = Math.max(0, Math.min(1, drag.side * (e.clientX - r.left - W / 2) / (W / 2 - pad))), z = Math.max(-1, Math.min(1, -(e.clientY - r.top - W / 2) / (W / 2 - pad)));
      (drag.side > 0 ? s.pts : s.ptsPort)[drag.i] = [+y.toFixed(3), +z.toFixed(3)];
      svg.querySelector(".outline").setAttribute("points", ringPts().map(([a, b2]) => `${sx(a)},${sy(b2)}`).join(" "));
      drag.el.setAttribute("cx", sx(drag.side * y)); drag.el.setAttribute("cy", sy(z));
      quickRebuild();
    };
    svg.onpointerup = () => { if (!drag) return; drag = null; S.undo.push(snap); S.redo = []; setDirty(true); rebuild(true); };
  }

  // --- Shape: character knobs, variations, snapshots
  const KNOBS = [
    ["Overall", [["length", "Length", 0.01], ["beam", "Beam", 0.01], ["height", "Height", 0.01]]],
    ["Bow and stern", [["bowSharp", "Bow sharpness", 0.01], ["sternBlunt", "Stern bluntness", 0.01]]],
    ["Keel", [["hook", "Hook (bow droop)", 0.01], ["sag", "Arch", 0.01]]],
    ["Section", [["fullness", "Fullness (diamond ↔ box)", 0.01], ["pinchTop", "Pinch top", 0.01], ["pinchBottom", "Pinch bottom", 0.01]]],
  ];
  function tabShape(h, root) {
    const st = Object.assign({}, G.STYLE_NEUTRAL, h.style || {});
    h.style = h.style || Object.assign({}, G.STYLE_NEUTRAL);
    const changed = Object.keys(G.STYLE_NEUTRAL).some((k) => st[k] !== G.STYLE_NEUTRAL[k]);
    root.insertAdjacentHTML("beforeend", `${group("Character", `<span><button class="mini" id="kReset" ${changed ? "" : "disabled"}>Reset all</button> <button class="mini" id="kBake" ${changed ? "" : "disabled"} title="Write the knobs into the stations, parts and bodies, and set the knobs back to neutral">Bake</button></span>`)}
      <div class="hint">Reshape the whole hull without touching its stations: the knobs multiply what the stations say. Back at its default, a knob undoes itself exactly. The lock keeps a knob fixed when you make variations.</div>
      ${G.baseOf(h) ? `<div class="hint" style="color:#f3d27a">This hull is a model: Length, Beam, Height, Hook and Arch reshape it; the bow, stern and section knobs only shape stations.</div>` : ""}
      ${KNOBS.map(([g, ks]) => `<div class="kgroup"><div class="kg">${g}</div>${ks.map(([k, label, step]) => {
        const [lo, hi] = G.STYLE_RANGE[k], neutral = G.STYLE_NEUTRAL[k];
        return `<div class="knob" data-knob="${k}"><label>${esc(label)}</label><input type="range" min="${lo}" max="${hi}" step="${step}" value="${st[k]}"><output>${(+st[k]).toFixed(2)}</output><button class="mini ${st[k] === neutral ? "dim" : ""}" data-reset="${k}" title="Back to ${neutral}">↺</button><label class="lock" title="Lock for variations"><input type="checkbox" data-lock="${k}" ${S.var.locks[k] ? "checked" : ""}>🔒</label></div>`;
      }).join("")}</div>`).join("")}
      ${group("Variations")}
      <div class="hint">Make alternatives from this hull by moving the unlocked knobs (and, if you like, the parts) at random within a range. The same seed gives the same results.</div>
      <div class="row"><label>Count <select id="vCount">${[6, 12].map((n) => `<option ${S.var.count === n ? "selected" : ""}>${n}</option>`).join("")}</select></label>
        <label>Range <input type="range" id="vRange" min="0.05" max="0.6" step="0.05" value="${S.var.range}"> <span id="vRangeOut">±${Math.round(S.var.range * 100)}%</span></label></div>
      <div class="row"><label><input type="checkbox" id="vParts" ${S.var.parts ? "checked" : ""}> parts too</label><label>Seed <input type="number" id="vSeed" value="${S.var.seed}" style="width:70px"></label><button class="primary" id="vGo" title="V">Make variations…</button></div>
      ${group("Snapshots", `<button class="mini" id="snTake">+ Snapshot</button>`)}
      <div class="hint">Name the hull's current shape to come back to it. Select one and press <kbd>B</kbd> to flip between it and the hull as it is now.</div>
      <table class="tbl">${(h.snapshots || []).map((sn) => `<tr data-snap="${sn.id}" class="${S.sel.kind === "snap" && S.sel.id === sn.id ? "on" : ""}"><td>${esc(sn.name)}</td><td class="c"><button class="mini" data-restore="${sn.id}">Restore</button> <button class="mini danger" data-sdel="${sn.id}">✕</button></td></tr>`).join("") || `<tr><td class="muted">No snapshots.</td></tr>`}</table>`);
    let before = null;
    root.querySelectorAll("[data-knob]").forEach((row) => {
      const k = row.dataset.knob, inp = row.querySelector("input[type=range]"), out = row.querySelector("output");
      inp.onpointerdown = () => { before = snapshot(); };
      inp.oninput = () => { h.style[k] = +inp.value; out.textContent = (+inp.value).toFixed(2); quickRebuild(); };
      inp.onchange = () => { S.undo.push(before || snapshot()); S.redo = []; before = null; setDirty(true); rebuild(); };
      row.querySelector("[data-reset]").onclick = () => edit(() => { h.style[k] = G.STYLE_NEUTRAL[k]; });
      row.querySelector("[data-lock]").onchange = (e) => { S.var.locks[k] = e.target.checked; };
    });
    $("#kReset", root).onclick = () => edit(() => { h.style = Object.assign({}, G.STYLE_NEUTRAL); });
    $("#kBake", root).onclick = () => edit(() => { G.bakeStyle(h); toast("Baked the knobs into the hull."); });
    $("#vCount", root).onchange = (e) => { S.var.count = +e.target.value; };
    $("#vRange", root).oninput = (e) => { S.var.range = +e.target.value; $("#vRangeOut").textContent = `±${Math.round(S.var.range * 100)}%`; };
    $("#vParts", root).onchange = (e) => { S.var.parts = e.target.checked; };
    $("#vSeed", root).onchange = (e) => { S.var.seed = Math.max(1, Math.round(+e.target.value || 1)); };
    $("#vGo", root).onclick = variationsDialog;
    $("#snTake", root).onclick = () => edit(() => { const sn = G.takeSnapshot(h, `Snapshot ${(h.snapshots || []).length + 1}`); S.sel = { kind: "snap", id: sn.id }; });
    root.querySelectorAll("[data-snap]").forEach((tr) => tr.onclick = (e) => { if (e.target.closest("button")) return; S.sel = { kind: "snap", id: tr.dataset.snap }; renderEditor(); });
    root.querySelectorAll("[data-restore]").forEach((b) => b.onclick = () => edit(() => { G.restoreSnapshot(h, b.dataset.restore); S.ab = null; }));
    root.querySelectorAll("[data-sdel]").forEach((b) => b.onclick = () => edit(() => { h.snapshots = h.snapshots.filter((x) => x.id !== b.dataset.sdel); }));
  }
  // A/B: flip the hull between its current shape and the selected snapshot (not an edit: B again goes back).
  function applyShape(h, data) {
    const keep = { id: h.id, name: h.name, snapshots: h.snapshots, exportPath: h.exportPath, shipDesigner: h.shipDesigner, meshes: h.meshes };
    for (const k of Object.keys(h)) delete h[k];
    Object.assign(h, G.clone(data), keep);
    for (const k of ["exportPath", "shipDesigner"]) if (h[k] === undefined) delete h[k];
    G.upgradeHull(h, G.VERSION);
  }
  function toggleAB() {
    const h = hull(); if (!h) return;
    if (S.ab) { const t = S.P.hulls.find((x) => x.id === S.ab.hullId); if (t) applyShape(t, S.ab.stash); S.ab = null; rebuild(); toast("Back to the current shape."); return; }
    const snap = (S.sel.kind === "snap" && h.snapshots.find((x) => x.id === S.sel.id)) || h.snapshots[h.snapshots.length - 1];
    if (!snap) return toast("Take a snapshot first (Shape tab).", true);
    const stash = G.clone(Object.assign({}, h, { snapshots: undefined, meshes: undefined }));
    applyShape(h, snap.data);
    S.ab = { hullId: h.id, stash };
    rebuild(); toast(`Showing ${snap.name}. B to go back.`);
  }
  function variationsDialog() {
    const h = hull();
    const vs = G.variations(h, { count: S.var.count, range: S.var.range, seed: S.var.seed, parts: S.var.parts, locks: S.var.locks });
    const thumbs = vs.map((v) => { const b = buildHull(v); return S.viewer ? S.viewer.thumbnail(v, b, 220, 150) : ""; });
    modal(`<h3>Variations of ${esc(h.name)}</h3><p class="muted">Seed ${S.var.seed} · range ±${Math.round(S.var.range * 100)}% · ${Object.keys(S.var.locks).filter((k) => S.var.locks[k]).length} locked. Use replaces this hull's knobs${S.var.parts ? " and parts" : ""}; Keep adds a new hull.</p>
      <div class="vgrid">${vs.map((v, i) => `<div class="vcell"><img src="${thumbs[i]}" alt=""><div class="row"><span class="muted">#${i + 1}</span><button class="mini" data-use="${i}">Use</button><button class="mini" data-keep="${i}">Keep</button></div></div>`).join("")}</div>
      <div class="btns"><button id="vPrev">◀ Seed ${Math.max(1, S.var.seed - 1)}</button><button id="vNext">Seed ${S.var.seed + 1} ▶</button><span style="flex:1"></span><button data-close>Close</button></div>`);
    document.querySelectorAll("[data-use]").forEach((b) => b.onclick = () => { const v = vs[+b.dataset.use]; closeModal(); edit(() => { h.style = v.style; if (S.var.parts) h.parts = v.parts; }); toast(`Using variation #${+b.dataset.use + 1}.`); });
    document.querySelectorAll("[data-keep]").forEach((b) => b.onclick = () => { const i = +b.dataset.keep, v = vs[i]; edit(() => { const c = G.duplicateHull(S.P, Object.assign(G.clone(h), { style: v.style, parts: S.var.parts ? v.parts : h.parts })); c.name = G.uniqueName(S.P, `${h.name}_V${S.var.seed}-${i + 1}`); S.P.hulls.push(c); }, { keepEditor: true }); toast(`Kept variation #${i + 1} as a new hull.`); });
    $("#vPrev").onclick = () => { S.var.seed = Math.max(1, S.var.seed - 1); variationsDialog(); };
    $("#vNext").onclick = () => { S.var.seed += 1; variationsDialog(); };
  }

  // --- Generate: whole hulls from a seed (class, archetype, length, detail), shown as a page of thumbnails to keep
  function generateDialog() {
    const g = S.gen;
    const opts = (seed) => ({ seed, class: g.class, archetype: g.archetype, length: g.length > 0 ? Math.round(g.length * 100) : 0, detail: g.detail, weapons: g.weapons, tidy: g.tidy !== false, settings: S.P.settings });
    const seeds = Array.from({ length: g.count }, (_, i) => g.seed + i);
    const hulls = seeds.map((sd) => G.generateHull(opts(sd)));
    // thumbnails without the solve (only the hull is drawn; a capital ship's solve takes a second or more)
    const thumbs = hulls.map((v) => { const c = G.clone(v); c.arcs = []; c.pins = []; return S.viewer ? S.viewer.thumbnail(c, buildHull(c), 220, 150) : ""; });
    modal(`<h3>Generate hulls</h3>
      <div class="genrow">
        <label>Class <select id="gClass">${G.CLASSES.map((c) => `<option ${g.class === c ? "selected" : ""}>${c}</option>`).join("")}</select></label>
        <label>Archetype <select id="gArch"><option value="any">Any (suits the class)</option>${Object.entries(G.ARCHETYPES).map(([k, a]) => `<option value="${k}" ${g.archetype === k ? "selected" : ""}>${esc(a.label)}</option>`).join("")}</select></label>
        <label title="0: anywhere in the class's range (${m(G.CLASS_GEN[g.class].len[0])}–${m(G.CLASS_GEN[g.class].len[1])} m)">Length <input type="number" id="gLen" value="${g.length}" min="0" step="5" style="width:64px"> m</label>
      </div>
      <div class="genrow">
        <label title="Stations, parts and greebles: how much of the class's triangle target to use">Detail <input type="range" id="gDetail" min="0" max="1" step="0.05" value="${g.detail}"> <span id="gDetailOut">${Math.round(g.detail * 100)}%</span></label>
        <label title="Arcs for the class's usual weapons (Arcs tab)"><input type="checkbox" id="gWeap" ${g.weapons ? "checked" : ""}> weapons</label>
        <label title="Parts left floating move onto the hull (or go); parts that still cut into each other (a bridge sunk into its superstructure) merge into one sanded solid"><input type="checkbox" id="gTidy" ${g.tidy !== false ? "checked" : ""}> tidy</label>
        <label>Count <select id="gCount">${[6, 12].map((n) => `<option ${g.count === n ? "selected" : ""}>${n}</option>`).join("")}</select></label>
        <label>Seed <input type="number" id="gSeed" value="${g.seed}" min="1" style="width:70px"></label>
      </div>
      <div class="vgrid">${hulls.map((v, i) => `<div class="vcell"><img src="${thumbs[i]}" alt=""><div class="row"><span class="muted lbl" title="${esc(G.ARCHETYPES[v.generated.archetype].label)}, ${m(v.generated.length)} m, seed ${seeds[i]}">${esc(G.ARCHETYPES[v.generated.archetype].label.split(" ")[0])} · ${m(v.generated.length)} m · #${seeds[i]}</span><span class="nowrap"><button class="mini" data-gkeep="${i}" title="Add it to the project">Keep</button> <button class="mini" data-gopen="${i}" title="Add it and edit it">Open</button></span></div></div>`).join("")}</div>
      <div class="hint">Every hull is ordinary stations, bodies, parts, engines and arcs: edit it like any other. The same settings and seed always give the same hull. Hardpoints are placed when you keep one.</div>
      <div class="btns"><button id="gPrev" ${g.seed > 1 ? "" : "disabled"}>◀ Seeds ${Math.max(1, g.seed - g.count)}–${Math.max(1, g.seed - g.count) + g.count - 1}</button><button id="gNext">Seeds ${g.seed + g.count}–${g.seed + 2 * g.count - 1} ▶</button><span style="flex:1"></span><button data-close>Close</button></div>`);
    const again = () => generateDialog();
    $("#gClass").onchange = (e) => { g.class = e.target.value; again(); };
    $("#gArch").onchange = (e) => { g.archetype = e.target.value; again(); };
    $("#gLen").onchange = (e) => { g.length = Math.max(0, +e.target.value || 0); again(); };
    $("#gDetail").oninput = (e) => { $("#gDetailOut").textContent = Math.round(+e.target.value * 100) + "%"; };
    $("#gDetail").onchange = (e) => { g.detail = +e.target.value; again(); };
    $("#gWeap").onchange = (e) => { g.weapons = e.target.checked; again(); };
    $("#gTidy").onchange = (e) => { g.tidy = e.target.checked; again(); };
    $("#gCount").onchange = (e) => { g.count = +e.target.value; again(); };
    $("#gSeed").onchange = (e) => { g.seed = Math.max(1, Math.round(+e.target.value || 1)); again(); };
    $("#gPrev").onclick = () => { g.seed = Math.max(1, g.seed - g.count); again(); };
    $("#gNext").onclick = () => { g.seed += g.count; again(); };
    const keep = (i, open) => {
      const v = hulls[i];
      edit(() => { v.name = G.uniqueName(S.P, v.name); S.P.hulls.push(v); if (open) { S.hullId = v.id; S.sel = {}; S.target = null; S.tab = "hull"; } }, { keepEditor: !open });
      hulls[i] = G.generateHull(opts(seeds[i])); // a fresh copy, so Keep twice gives two hulls
      if (open) { closeModal(); setTimeout(() => S.viewer && S.viewer.view("persp"), 0); }
      toast(`${open ? "Opened" : "Kept"} ${v.name}.`);
    };
    document.querySelectorAll("[data-gkeep]").forEach((b) => b.onclick = () => keep(+b.dataset.gkeep, false));
    document.querySelectorAll("[data-gopen]").forEach((b) => b.onclick = () => keep(+b.dataset.gopen, true));
  }

  // --- Tidy: sphere cast the parts; merge (and sand) the ones that cut into each other, move or delete floating ones
  function tidyDialog(h) {
    const t = S.tidy;
    modal(`<h3>Tidy parts</h3>
      <div class="hint">Every part (and body) is sphere cast against the hull and the other parts.</div>
      <div class="f"><label><input type="checkbox" id="tMerge" ${t.merge ? "checked" : ""}> Merge parts that cut into each other</label></div>
      <div class="hint">Their union becomes one model part, sanded: points welded, cracks closed, flat pieces joined, hidden faces gone. It no longer conforms or resizes like the parts did (undo brings them back). Clusters of more than 8 parts, or unions that come out messy, are left alone.</div>
      <div class="f"><label>Floating parts</label><select id="tFloat">${[["move", "Move onto the hull (delete if nothing's near)"], ["delete", "Delete"], ["keep", "Leave"]].map(([v, l]) => `<option value="${v}" ${t.floating === v ? "selected" : ""}>${l}</option>`).join("")}</select></div>
      <div class="hint">A part floats when it touches neither the hull nor anything attached to it (a bridge on a superstructure is attached).</div>
      <div class="btns"><button id="tRun" class="primary">Tidy</button><button data-close>Cancel</button></div>`);
    $("#tMerge").onchange = (e) => { t.merge = e.target.checked; };
    $("#tFloat").onchange = (e) => { t.floating = e.target.value; };
    $("#tRun").onclick = () => {
      let r = null;
      closeModal();
      edit(() => { r = G.tidyParts(h, { merge: t.merge, floating: t.floating }); G.pruneMeshes(h); if (S.sel.kind === "part" && !h.parts.some((p) => p.id === S.sel.id)) S.sel = {}; });
      const bits = [];
      if (r.merged.length) bits.push(`merged ${r.merged.length} cluster${r.merged.length > 1 ? "s" : ""} (${r.merged.reduce((n, m) => n + m.length, 0)} parts)`);
      if (r.moved.length) bits.push(`moved ${r.moved.length} onto the hull`);
      if (r.deleted.length) bits.push(`deleted ${r.deleted.length} (${r.deleted.join(", ")})`);
      if (r.skipped.length) bits.push(`left ${r.skipped.length} cluster${r.skipped.length > 1 ? "s" : ""} too big to merge`);
      toast(bits.length ? "Tidied: " + bits.join("; ") + "." : "Nothing to tidy: no part clips another or floats.");
    };
  }

  // --- Symmetry: the hull's planes, what's left out of them, and what can be done with the selection's twins
  const thePlane = (h) => { const l = G.symmetryOf(h).planes; return l.find((p) => p.id === S.plane) || l[0] || null; };
  const planeNames = (l) => l.map((p) => p.name).join(" and ");
  const twinIds = (b) => new Set(((b && b.faces) || []).filter((f) => f.mirrored).map((f) => f.part || f.body).concat(((b && b.engineBoxes) || []).filter((e) => e.twin).map((e) => e.id)));
  const symMark = (h, x, twins) => (twins.has(x.id) ? `<span title="Has a twin">⇔</span>` : G.activePlanes(h).some((p) => p.skip.includes(x.id)) ? `<span class="muted" title="Left out of the symmetry">one</span>` : "");
  const toSymmetry = () => { S.tab = "symmetry"; renderEditor(); drawView(); };
  // What the symmetry does with one thing, in words, for its own panel.
  function symField(h, id, b) {
    const on = G.activePlanes(h), in_ = G.planesFor(h, id), arc = h.arcs.find((a) => a.id === id);
    const text = !on.length ? "Off for this hull" : !in_.length ? "Left out" : arc ? `Hardpoints paired across ${esc(planeNames(in_))}` : twinIds(b).has(id) ? `Twinned across ${esc(planeNames(in_))}` : "Its own mirror image";
    return { html: `<div class="f" title="Everything follows the hull's planes (Symmetry tab)"><label>Symmetry</label><span>${text} <button class="link" data-tosym>Symmetry…</button></span></div>`, bind: (root) => { root.querySelector("[data-tosym]").onclick = toSymmetry; } };
  }
  function addPlane(h, preset) {
    const b = build(), list = G.symmetryOf(h).planes; if (list.length >= G.MAX_PLANES) return toast(`A hull has ${G.MAX_PLANES} planes at most.`, true);
    const pl = G.newPlane(preset); pl.name = uniq(list.map((p) => p.name), pl.name);
    if (preset === "mid" && b && b.bounds) pl.offset = Math.round((b.bounds.min[0] + b.bounds.max[0]) / 2);
    edit(() => { list.push(pl); S.plane = pl.id; S.sel = {}; });
  }
  function toggleSymmetry() { if (!hull()) return; const sy = G.symmetryOf(hull()); edit(() => { sy.on = sy.on === false; }); toast(sy.on ? "Symmetry on." : "Symmetry off: nothing has a twin."); }
  function tabSymmetry(h, root, b) {
    const sy = G.symmetryOf(h), pl = thePlane(h), model = !!G.baseOf(h);
    const things = new Map([...h.parts.map((x) => [x.id, [x.name, "part"]]), ...h.bodies.map((x) => [x.id, [x.name, "body"]]), ...h.engines.map((x) => [x.id, [x.name, "engine"]]), ...h.arcs.map((x) => [x.id, [x.name, "arc"]]), ...h.pins.map((x) => [x.id, [`Pin: ${(h.arcs.find((a) => a.id === x.arcId) || {}).name || "?"}`, "pin"]])]);
    if (!model) things.set(G.HULL_ID, ["Main hull's sections", "hull"]);
    const items = pickedIds(), ids = items.length ? items : ["arc", "engine"].includes(S.sel.kind) && things.has(S.sel.id) ? [S.sel.id] : [];
    const cross = G.straddling(h, (b && b.faces) || []);
    mount(root, [
      group("Symmetry", `<label class="muted" title="M"><input type="checkbox" id="syOn" ${sy.on !== false ? "checked" : ""}> On</label>`),
      `<div class="hint">Everything on the hull follows its planes: parts, bodies, engines and hardpoints off a plane get a twin on the other side, and the main hull's sections are the same both sides of the centreline. What is already its own mirror image stays single. Planes combine: two give four of a thing.</div>
      <table class="tbl"><tr><th class="c">On</th><th>Plane</th><th>Faces (yaw, pitch)</th><th>Offset (m)</th><th class="c">Left out</th></tr>${sy.planes.map((p) => `<tr data-plane="${p.id}" class="${pl === p ? "on" : ""}"><td class="c"><input type="checkbox" data-pon="${p.id}" ${p.on !== false ? "checked" : ""}></td><td>${esc(p.name)}</td><td class="muted">${fmt(p.yaw)}°, ${fmt(p.pitch)}°</td><td class="muted">${m(p.offset)}</td><td class="c">${p.skip.filter((id) => things.has(id)).length || ""}</td></tr>`).join("") || `<tr><td colspan="5" class="muted">No planes: nothing is mirrored.</td></tr>`}</table>
      <div class="addrow">${Object.entries(G.PLANE_PRESETS).map(([k, p]) => `<button data-addpl="${k}" ${sy.planes.length >= G.MAX_PLANES ? "disabled" : ""}>+ ${p.name}</button>`).join("")}</div>`,
      cross.length ? `<div class="note" style="color:#f3d27a">⚠ Lying across a plane, so running into ${cross.length > 1 ? "their own twins" : "its own twin"}: ${esc(cross.slice(0, 8).join(", "))}${cross.length > 8 ? ` and ${cross.length - 8} more` : ""}. Move them onto the plane, off it, or leave them out.</div>` : "",
      `<label class="hint" style="display:block"><input type="checkbox" id="sySnap" ${sy.snap !== false ? "checked" : ""}> Parts and bodies dragged near a plane snap onto it</label>`,
    ]);
    $("#syOn", root).onchange = toggleSymmetry;
    $("#sySnap", root).onchange = (e) => edit(() => { sy.snap = e.target.checked; }, { keepEditor: true });
    root.querySelectorAll("[data-plane]").forEach((tr) => tr.onclick = (e) => { if (e.target.closest("input")) return; S.plane = tr.dataset.plane; S.sel = {}; renderEditor(); drawView(); });
    root.querySelectorAll("[data-pon]").forEach((c) => c.onchange = () => edit(() => { sy.planes.find((p) => p.id === c.dataset.pon).on = c.checked; }));
    root.querySelectorAll("[data-addpl]").forEach((x) => x.onclick = () => addPlane(h, x.dataset.addpl));
    // --- the selection
    if (ids.length) {
      const parts = items.length > 0, say = ids.length === 1 ? things.get(ids[0])[0] : `${ids.length} selected`;
      root.insertAdjacentHTML("beforeend", `<div class="derived" id="sySel"><h4>${esc(say)}</h4>
        ${sy.planes.map((p) => { const n = ids.filter((id) => !p.skip.includes(id)).length; return `<div class="r"><span>${esc(p.name)}</span><b>${n === ids.length ? "follows it" : n ? `${n} of ${ids.length} follow it` : "left out"} <button class="mini" data-follow="${p.id}" data-to="${n ? "" : "1"}">${n ? "Leave out" : "Put back"}</button></b></div>`; }).join("")}
        <div class="row" style="margin-top:6px"><button id="syReal" title="The twins become things of their own, to change one side without the other">Make twins real</button>${parts && pl ? `<button id="syFlip" title="Move to the other side of the plane">Flip across ${esc(pl.name)}</button><button id="syOnto" title="Move square onto the plane">Move onto ${esc(pl.name)}</button>` : ""}</div></div>`);
      root.querySelectorAll("[data-follow]").forEach((x) => x.onclick = () => edit(() => G.setFollow(h, ids, !!x.dataset.to, x.dataset.follow)));
      $("#syReal", root).onclick = () => {
        const c = G.clone(h), had = JSON.stringify(c), r = G.makeReal(c, ids); // (tried on a copy first, so nothing to do is no edit)
        if (JSON.stringify(c) === had) return toast(r.kept.length ? `An engine on a body or facing another way can't be made real by itself: ${r.kept.join(", ")}.` : "No twins to make real.", true);
        edit(() => { const q = G.makeReal(h, ids); if (q.made.length) pickItems(asSel(q.made)); });
        toast("Both sides are their own now." + (r.kept.length ? ` Not ${r.kept.join(", ")}.` : ""));
      };
      if (parts && pl) {
        $("#syFlip", root).onclick = () => edit(() => { const got = new Set(G.flipItems(h, ids, pl)); pickItems(asSel(G.itemsOf(h).filter((x) => got.has(x.id)))); });
        $("#syOnto", root).onclick = () => edit(() => G.ontoPlane(h, ids, pl));
      }
    }
    if (!pl) return;
    // --- the plane
    const out = pl.skip.filter((id) => things.has(id));
    mount(root, [
      group(pl.name, `<button class="mini danger" id="plDel">Delete</button>`),
      field("Name", pl, "name", "text", { rerender: true }),
      field("Yaw (°)", pl, "yaw", "number", { step: 5, min: -180, max: 180, rerender: true, hint: "Which way the plane faces, about Z: 90 (starboard) is the centreline, 0 (forward) fore / aft" }),
      field("Pitch (°)", pl, "pitch", "number", { step: 5, min: -90, max: 90, rerender: true, hint: "How far it faces up: 90 mirrors top and bottom" }),
      field("Offset (m)", pl, "offset", "number", { m: true, rerender: true, hint: "How far along its facing the plane stands from the hull's origin" }),
      `<div class="row"><button id="plMid" title="Move the plane to the middle of the hull as built">To the hull's middle</button><button id="plPairs" title="Parts and bodies left out of this plane that mirror each other: keep one of each pair, and let it follow the plane">Join matching pairs</button></div>
      <div class="hint">With nothing selected, drag the plane in the view: Move (W) slides it, Rotate (E) turns it. Only the centreline shapes the main hull's sections; the other planes mirror what's on the hull, and a hardpoint's twin goes to the nearest face there.</div>`,
      group("Left out of it", out.length > 1 ? `<button class="mini" id="plAll">Put all back</button>` : ""),
      `<div class="chips">${out.map((id) => `<span class="chip"><button data-pick="${id}" title="Select">${esc(things.get(id)[0])}</button><button data-back="${id}" title="Put back under the symmetry">✕</button></span>`).join("") || `<span class="muted">Nothing.</span>`}</div>`,
      G.isCentre(pl) && !model && !pl.skip.includes(G.HULL_ID) ? `<div class="row" style="margin-top:8px"><button id="plHull" title="Stations may then move sideways (Y) and have a port profile of their own">Let the main hull's sides differ</button></div>` : "",
    ]);
    $("#plDel", root).onclick = () => edit(() => { sy.planes = sy.planes.filter((p) => p !== pl); S.plane = null; });
    $("#plMid", root).onclick = () => b && b.bounds && edit(() => { pl.offset = Math.round(G.dot(G.planeNormal(pl), G.mul(G.add(b.bounds.min, b.bounds.max), 0.5))) + 0; });
    $("#plPairs", root).onclick = () => { const n = G.pairUp(G.clone(h), pl.id).length; if (!n) return toast("No matching pairs among what's left out of this plane."); edit(() => { G.pairUp(h, pl.id); S.sel = {}; }); toast(`Joined ${n} pair${n === 1 ? "" : "s"}.`); };
    const all = $("#plAll", root); if (all) all.onclick = () => edit(() => { pl.skip = []; });
    const ph = $("#plHull", root); if (ph) ph.onclick = () => edit(() => G.setFollow(h, [G.HULL_ID], false, pl.id));
    root.querySelectorAll("[data-back]").forEach((x) => x.onclick = () => edit(() => G.setFollow(h, [x.dataset.back], true, pl.id)));
    root.querySelectorAll("[data-pick]").forEach((x) => x.onclick = () => { const k = things.get(x.dataset.pick)[1]; if (["part", "body", "arc", "engine"].includes(k)) { S.sel = { kind: k, id: x.dataset.pick }; renderEditor(); drawView(); } });
  }

  // --- Bodies: pods, booms, prongs, nacelles (their own lofts)
  function tabBodies(h, root, b0) {
    const twins = twinIds(b0);
    const sels = new Set(pickedIds()), mates = new Set(G.withMates(h, [...sels]).map((x) => x.id)), bd = sels.size === 1 && S.sel.kind === "body" && h.bodies.find((x) => sels.has(x.id));
    root.insertAdjacentHTML("beforeend", `${selBox()}${group("Bodies")}
      <div class="hint">Lofted bodies beside the main hull, each with its own stations: split prows, twin booms, side pods, nacelles. Place and rotate them like parts; edit their stations in the Hull tab.</div>
      <div class="addrow">${[["pod", "Pod"], ["boom", "Boom"], ["prong", "Prong"], ["nacelle", "Nacelle"]].map(([k, l]) => `<button data-addb="${k}">+ ${l}</button>`).join("")}</div>${prefabRow()}
      <table class="tbl"><tr><th>Name</th><th>Stations</th><th>Position (m)</th><th class="c">Sym</th></tr>${h.bodies.map((x) => `<tr data-body="${x.id}" class="${sels.has(x.id) ? "on" : mates.has(x.id) ? "mate" : ""}"><td>${esc(x.name)}</td><td>${x.stations.length}</td><td class="muted">${vec3m(x.pos)}</td><td class="c">${symMark(h, x, twins)}</td></tr>`).join("") || `<tr><td colspan="4" class="muted">No bodies.</td></tr>`}</table>`);
    root.querySelectorAll("[data-addb]").forEach((b) => b.onclick = () => edit(() => {
      const kind = b.dataset.addb;
      const k = G.templateScale(h), front = Math.max(...h.stations.map((s) => s.x)) / k;
      const at = { pod: { X: -100, Y: 260, Z: 0 }, boom: { X: -300, Y: 240, Z: 0 }, prong: { X: front - 60, Y: 70, Z: 0 }, nacelle: { X: -400, Y: 280, Z: -40 } }[kind];
      const nb = G.scaleBody(G.newBody(kind, at), k); nb.name = uniq(h.bodies.map((x) => x.name), nb.name);
      h.bodies.push(nb); S.sel = { kind: "body", id: nb.id };
    }));
    root.querySelectorAll("[data-body]").forEach((tr) => tr.onclick = (e) => clickRow(e, "body", tr.dataset.body, h.bodies));
    bindSel(root);
    if (!bd) return;
    mount(root, [
      group(bd.name, `<span><button class="mini" id="bStations">Edit stations</button> <button class="mini" id="bDup" title="Ctrl+D">Duplicate</button> <button class="mini" id="bLib" title="Save this body (and its group) in the library">→ Library</button> <button class="mini danger" id="bDel">Delete</button></span>`),
      field("Name", bd, "name", "text", { rerender: true }),
      field("Layer", bd, "layer", "select", { options: G.LAYERS, rerender: true }),
      field("Group", bd, "group", "text", { rerender: true, hint: "Parts and bodies with the same group move together in the view" }),
      vecField("Position (m)", bd, "pos", { m: true, hint: "Where the body's origin (station X 0) sits, metres. Drag the gizmo in the view too." }),
      vecField("Rotation", bd, "rot", { keys: ["Pitch", "Yaw", "Roll"], step: 5, hint: "Degrees, about the body's origin" }),
      symField(h, bd.id, b0),
      field("Sides", bd, "sides", "select", { options: [4, 6, 8, 10, 12, 16], numeric: true, rerender: true }),
    ]);
    $("#bStations", root).onclick = () => { S.target = bd.id; S.tab = "hull"; S.sel = {}; renderEditor(); drawView(); };
    $("#bDup", root).onclick = () => edit(() => { const c = G.clone(bd); c.id = G.newId("bd"); G.inheritPlanes(h, bd.id, c.id); c.name = uniq(h.bodies.map((x) => x.name), bd.name); c.pos = Object.assign({}, c.pos, { X: c.pos.X - Math.round(150 * G.templateScale(h)) }); for (const s of c.stations) s.id = G.newId("st"); h.bodies.push(c); S.sel = { kind: "body", id: c.id }; });
    $("#bDel", root).onclick = removePicked;
    $("#bLib", root).onclick = bundle;
  }
  const uniq = (names, base) => { const t = new Set(names); let n = base, i = 2; while (t.has(n)) n = base + " " + i++; return n; };

  // --- Parts: blocks, fins, sponsons, wedges, cylinders, curved fins, struts, rings, plates; arrays, layers, groups
  const PART_ADD = [["block", "Superstructure"], ["box", "Box"], ["wedge", "Wedge"], ["plate", "Plate"], ["fin", "Fin"], ["curvedFin", "Curved fin"], ["sponson", "Sponson"], ["cylinder", "Cylinder"], ["strut", "Strut"], ["ring", "Ring / arch"]];
  function tabParts(h, root, b0) {
    const twins = twinIds(b0);
    const sels = new Set(pickedIds()), mates = new Set(G.withMates(h, [...sels]).map((x) => x.id)), p = sels.size === 1 && S.sel.kind === "part" && h.parts.find((x) => sels.has(x.id));
    root.insertAdjacentHTML("beforeend", `${selBox()}${group("Parts")}
      <div class="hint">Pieces on the hull, each a separate closed shell (no booleans); hardpoints can go on them. Parts in a group move together. Arrays repeat a part along a line, round the hull, or along its top or side.</div>
      <div class="addrow">${PART_ADD.map(([k, l]) => `<button data-add="${k}">+ ${l}</button>`).join("")}<button id="addModel" title="Import a GLB or glTF (from Blender) as parts">+ Model…</button><button id="tidyParts" title="Sphere cast every part: merge parts that cut into each other, move floating ones onto the hull">Tidy…</button></div>${prefabRow()}
      <table class="tbl"><tr><th>Name</th><th>Kind</th><th>Layer</th><th>Group</th><th class="c">×</th><th class="c">Sym</th></tr>${h.parts.map((x) => `<tr data-part="${x.id}" class="${sels.has(x.id) ? "on" : mates.has(x.id) ? "mate" : ""}"><td>${esc(x.name)}</td><td>${x.kind}</td><td class="muted">${esc(x.layer || "")}</td><td class="muted">${esc(x.group || "")}</td><td class="c">${x.array && x.array.count > 1 ? x.array.count : ""}</td><td class="c">${symMark(h, x, twins)}</td></tr>`).join("") || `<tr><td colspan="6" class="muted">No parts.</td></tr>`}</table>`);
    root.querySelectorAll("[data-add]").forEach((bt) => bt.onclick = () => edit(() => {
      // the templates' numbers, brought to this hull's size (top: the hull's highest point, in those numbers)
      const k = G.templateScale(h), bb = build(), top = bb && bb.faces.length ? Math.max(...bb.faces.filter((f) => f.src === "hull").flatMap((f) => f.pts.map((q) => q[2]))) / k : 100;
      const kind = bt.dataset.add;
      const at = { block: { X: -100, Y: 0, Z: top }, fin: { X: -400, Y: 0, Z: top + 40 }, curvedFin: { X: -400, Y: 0, Z: top + 80 }, sponson: { X: 0, Y: 160, Z: 0 }, ring: { X: -200, Y: 0, Z: 0 } }[kind] || { X: 0, Y: 0, Z: top };
      const np = G.scalePart(G.newPart(kind, at), k);
      np.name = uniq(h.parts.map((x) => x.name), np.name);
      h.parts.push(np); S.sel = { kind: "part", id: np.id };
    }));
    root.querySelectorAll("[data-part]").forEach((tr) => tr.onclick = (e) => clickRow(e, "part", tr.dataset.part, h.parts));
    bindSel(root);
    $("#addModel", root).onclick = () => importDialog("parts");
    $("#tidyParts", root).onclick = () => tidyDialog(h);
    if (!p) return;
    const k = p.kind, boxy = ["box", "block", "fin", "sponson", "wedge", "plate"].includes(k);
    const groups = [...new Set(G.itemsOf(h).map((x) => x.group).filter(Boolean))];
    mount(root, [
      group(p.name, `<span><button class="mini" id="dupPart" title="Ctrl+D">Duplicate</button> <button class="mini" id="libPart" title="Save this part (and its group) in the library">→ Library</button> <button class="mini danger" id="delPart">Delete</button></span>`),
      field("Name", p, "name", "text", { rerender: true }),
      k === "mesh" ? `<div class="f"><label>Kind</label><span class="muted">model (imported)</span></div>` : field("Kind", p, "kind", "select", { options: G.PART_KINDS, rerender: true, after: (v) => { const d = G.scalePart(G.newPart(v), G.templateScale(h)); for (const key of ["radius2", "segments", "bend", "arc", "from", "to"]) if (d[key] !== undefined && p[key] === undefined) p[key] = G.clone(d[key]); } }),
      field("Layer", p, "layer", "select", { options: G.LAYERS, rerender: true, hint: "Hide or lock a whole layer in the view (it still counts for hardpoints and export)" }),
      `<div class="f" title="Parts with the same group move together in the view"><label>Group</label><input type="text" id="pGroup" list="pGroups" value="${esc(p.group || "")}"><datalist id="pGroups">${groups.map((g) => `<option value="${esc(g)}">`).join("")}</datalist>${mates.size > 1 ? `<button class="mini" id="selGroup" title="Select everything in this group">All</button>` : ""}</div>`,
      k === "strut" ? vecField("From (m)", p, "from", { m: true }) : vecField("Position (centre, m)", p, "pos", { m: true, hint: "Metres, game axes: X forward, Y right, Z up. Drag the gizmo in the view too." }),
      k === "strut" ? vecField("To (m)", p, "to", { m: true }) : "",
      k === "strut" ? vecField("Thickness (m)", p, "size", { m: true, keys: ["Y", "Z"], step: 0.2, hint: "Width and depth of the strut" }) : vecField(k === "ring" ? "Tube length, diameter, depth (m)" : k === "cylinder" ? "Length, diameter Y, Z (m)" : "Size (m)", p, "size", { m: true, hint: k === "mesh" ? "The model's box: length (X), width (Y), height (Z), before rotation. Each axis stretches it" : "Length (X), width (Y), height (Z), before taper and rotation" }),
      boxy || k === "curvedFin" ? field("Top taper X", p, "taperX", "number", { step: 0.05, min: 0, hint: "The top's (or tip's) length as a share of the bottom's" }) : "",
      boxy ? field("Top taper Y", p, "taperY", "number", { step: 0.05, min: 0, hint: "The top face's width as a share of the bottom's (0: a wedge)" }) : "",
      boxy || k === "curvedFin" ? field("Sweep (m)", p, "sweep", "number", { m: true, hint: "Metres the top shifts along X (negative: raked back)" }) : "",
      k === "curvedFin" ? field("Bend (°)", p, "bend", "number", { step: 5, hint: "How far the fin curls back along its height" }) : "",
      k === "cylinder" ? field("End radius (× start)", p, "radius2", "number", { step: 0.05, min: 0, hint: "0: a cone, 1: a cylinder, over 1: a flared nozzle" }) : "",
      k === "ring" ? field("Arc (°)", p, "arc", "number", { step: 10, min: 10, max: 360, hint: "360 a full ring; less, an arch centred on the top" }) : "",
      ["cylinder", "curvedFin", "strut", "ring"].includes(k) ? field("Segments", p, "segments", "number", { step: 1, min: 3, max: 64 }) : "",
      k === "strut" ? "" : vecField("Rotation", p, "rot", { keys: ["Pitch", "Yaw", "Roll"], step: 5, hint: "Degrees, Unreal rotator about the part's centre" }),
      symField(h, p.id, b0),
      boxy ? field("Conform to hull", p, "conform", "check", { hint: "Morph its underside onto the hull: each point of its bottom drops along the part's -Z until it meets the hull (and sinks in a little), and the top follows so it keeps its height" }) : "",
      k === "mesh" ? meshInfo(h, G.meshOf(h, p.mesh), "pm") : "",
      group("Array"),
      arrayFields(h, p),
    ]);
    if (k === "mesh") {
      const m = G.meshOf(h, p.mesh);
      const rl = $("#pmReload", root); if (rl) rl.onclick = () => reloadMesh(h, p.mesh);
      const rs = $("#pmReset", root); if (rs) rs.onclick = () => m && edit(() => { p.size = G.clone(m.size); }, { keepEditor: true });
    }
    $("#pGroup", root).onchange = (e) => edit(() => { p.group = e.target.value.trim(); }, { keepEditor: true });
    root.querySelector("#delPart").onclick = removePicked;
    root.querySelector("#dupPart").onclick = () => edit(() => { const c = G.clone(p); c.id = G.newId("pt"); G.inheritPlanes(h, p.id, c.id); c.name = uniq(h.parts.map((x) => x.name), p.name); c.pos = Object.assign({}, c.pos, { X: c.pos.X - Math.round(100 * G.templateScale(h)) }); h.parts.push(c); S.sel = { kind: "part", id: c.id }; });
    root.querySelector("#libPart").onclick = bundle;
    bindArray(root, h, p);
  }
  function arrayFields(h, p) {
    const A = p.array || { kind: "none", count: 1 };
    const kind = p.array && p.array.count > 1 ? A.kind : "none";
    return `<div class="f"><label>Repeat</label><select id="arKind">${[["none", "No array"], ["line", "Along a line"], ["ring", "Round the hull (X axis)"], ["spine", "Along the hull's surface"]].map(([v, l]) => `<option value="${v}" ${kind === v ? "selected" : ""}>${l}</option>`).join("")}</select></div>
      ${kind === "none" ? "" : `<div class="f"><label>Count</label><input type="number" id="arCount" min="2" max="64" value="${A.count}"></div>`}
      ${kind === "line" ? `<div class="f"><label>Step (m)</label><div class="vec">${["X", "Y", "Z"].map((a) => `<input type="number" data-ar="${a}" value="${mOf((A.step || {})[a])}" step="1">`).join("")}</div></div>
        <div class="f"><label>Turn each (°)</label><input type="number" id="arRot" value="${A.rotStep || 0}" step="5"></div>` : ""}
      ${kind === "ring" ? `<div class="f" title="The Z of the axis the copies go round (X runs through it)"><label>Axis Z (m)</label><input type="number" id="arAxis" value="${mOf(A.axisZ)}" step="1"></div>` : ""}
      ${kind === "spine" ? `<div class="f"><label>From X → to X (m)</label><div class="vec"><input type="number" id="arFrom" value="${mOf(A.from ?? p.pos.X)}" step="1"><input type="number" id="arTo" value="${mOf(A.to ?? p.pos.X - 400 * G.unitOf(h))}" step="1"></div></div>
        <div class="f"><label>Surface</label><select id="arSurf">${["top", "side", "bottom"].map((s) => `<option ${A.surface === s ? "selected" : ""}>${s}</option>`).join("")}</select></div>
        <div class="f" title="Ray cast each copy onto the real surface (the hull and its bodies) and turn it to face out of it; off, copies follow the stations' top, widest point or bottom"><label>Fit to the surface</label><input type="checkbox" id="arFit" ${A.fit ? "checked" : ""}></div>
        ${A.fit ? `<div class="f" title="Where round the spine the copies sit: 90 the top, 0 the starboard side, -90 the bottom (blank: from Surface). Turn and Rotation then apply in the surface's frame"><label>Angle round the spine (°)</label><input type="number" id="arAngle" value="${A.angle ?? ""}" step="5" placeholder="${{ top: 90, side: 0, bottom: -90 }[A.surface || "top"]}"></div>
        <div class="f" title="Slide the copies sideways off the line (m): on top, toward starboard; on the side, down"><label>Offset (m)</label><input type="number" id="arOff" value="${mOf(A.offset)}" step="1"></div>
        <div class="f"><label>Turn each (°)</label><input type="number" id="arRot" value="${A.rotStep || 0}" step="5"></div>` : ""}` : ""}
      ${kind === "none" ? "" : `<div class="f" title="Each copy is this much bigger (+) or smaller (-) than the last"><label>Scale step</label><input type="number" id="arScale" value="${A.scaleStep || 0}" step="0.05"></div>`}`;
  }
  function bindArray(root, h, p) {
    const set = (fn) => edit(() => { p.array = Object.assign({ kind: "line", count: 3, step: { X: -Math.round(100 * G.templateScale(h)), Y: 0, Z: 0 } }, p.array || {}); fn(p.array); }, { keepEditor: true });
    const kEl = $("#arKind", root);
    kEl.onchange = () => edit(() => {
      if (kEl.value === "none") { delete p.array; return; }
      const prev = p.array || {};
      p.array = Object.assign({ count: Math.max(3, prev.count || 3), step: prev.step || { X: -Math.max(60, Math.round((p.size?.X || 100) * 1.2)), Y: 0, Z: 0 }, axisZ: 0, from: p.pos.X, to: p.pos.X - Math.round(400 * G.templateScale(h)), surface: "top", scaleStep: 0, rotStep: 0 }, prev, { kind: kEl.value });
      if (kEl.value === "spine" && prev.kind !== "spine" && prev.fit === undefined) p.array.fit = true; // new along-the-surface arrays fit by default
    });
    const n = (id, fn) => { const el = $(id, root); if (el) el.onchange = () => { const v = parseFloat(el.value); if (Number.isFinite(v)) set((A) => fn(A, v)); }; };
    n("#arCount", (A, v) => { A.count = Math.max(1, Math.min(64, Math.round(v))); });
    n("#arRot", (A, v) => { A.rotStep = v; });
    n("#arAxis", (A, v) => { A.axisZ = cmOf(v); });
    n("#arFrom", (A, v) => { A.from = cmOf(v); });
    n("#arTo", (A, v) => { A.to = cmOf(v); });
    n("#arScale", (A, v) => { A.scaleStep = v; });
    root.querySelectorAll("[data-ar]").forEach((el) => el.onchange = () => { const v = parseFloat(el.value); if (Number.isFinite(v)) set((A) => { A.step = Object.assign({}, A.step, { [el.dataset.ar]: cmOf(v) }); }); });
    const sf = $("#arSurf", root); if (sf) sf.onchange = () => set((A) => { A.surface = sf.value; });
    n("#arOff", (A, v) => { A.offset = cmOf(v); });
    const fit = $("#arFit", root); if (fit) fit.onchange = () => edit(() => { p.array.fit = fit.checked; }); // re-render: the fit's fields come and go
    const ang = $("#arAngle", root); if (ang) ang.onchange = () => set((A) => { const v = parseFloat(ang.value); if (Number.isFinite(v)) A.angle = v; else delete A.angle; });
  }

  // --- Library: pieces to drop onto any hull
  function allPieces() { return G.starterPieces().map((p) => Object.assign(p, { starter: true, id: "starter-" + G.safeName(p.name) })).concat(S.library); }
  // A library piece on its own, built as it would be placed (a set about the centreline with both its sides).
  function pieceBuild(p) {
    const on = (piece) => { const h = Object.assign(G.newHull("piece"), { stations: [], bodies: [], parts: [], arcs: [], pins: [], engines: [] }); G.placePiece(h, piece, [0, 0, 0], [0, 0, 1]); return G.build(h, S.P.settings); };
    const b = on(p); if (b.tris.length) return b;
    const c = G.clone(p); for (const x of c.parts) delete x.array; // (a run along a hull has nothing to lie on here: show one of it)
    return on(c);
  }
  const pieceArt = new Map(); // piece id -> { img, big, size }: a piece's shape never changes, only its name
  function artOf(p, big) {
    let a = pieceArt.get(p.id); if (!a) pieceArt.set(p.id, a = {});
    const k = big ? "big" : "img";
    if (a[k] === undefined && S.viewer) {
      try { const b = pieceBuild(p); a.size = b.tris.length ? U.sizeOf(b.bounds.min, b.bounds.max) : null; a[k] = b.tris.length ? S.viewer.thumbnail(null, b, ...(big ? [880, 360] : [192, 128]), true) : ""; }
      catch (e) { console.warn("No picture of " + p.name, e); a[k] = ""; }
    }
    return a;
  }
  // Pictures still to be made are filled in one a frame, so a long library opens at once.
  function fillArt(root, pieces) {
    const todo = [...root.querySelectorAll("img[data-art]:not([src])")];
    const next = () => { const im = todo.shift(); if (!im || !im.isConnected) return; const p = pieces.find((x) => x.id === im.dataset.art), a = p && artOf(p); if (a && a.img) im.src = a.img; requestAnimationFrame(next); };
    if (todo.length) requestAnimationFrame(next);
  }
  // --- its folders
  const STARTERS = "starters";
  const isShut = (id) => !!id && S.shut.includes(id);
  const folderOf = (p) => (S.folders.some((f) => f.id === p.folder) ? p.folder : "");
  // Your pieces by folder, then those in none (id "").
  const shelves = () => [...S.folders, { id: "", name: "Not in a folder" }].map((f) => ({ id: f.id, name: f.name, pieces: S.library.filter((p) => folderOf(p) === f.id) }));
  const foldButton = (f) => `<button class="fold" data-fold="${f.id}" title="${isShut(f.id) ? "Open" : "Close"}"><span>${isShut(f.id) ? "▸" : "▾"}</span> ${esc(f.name)} <span class="muted">${f.pieces.length}</span></button>`;
  function bindFolds(root) { root.querySelectorAll("[data-fold]").forEach((b) => b.onclick = () => { const id = b.dataset.fold; S.shut = isShut(id) ? S.shut.filter((x) => x !== id) : S.shut.concat(id); saveLibrary(); renderEditor(); }); }
  function newFolder(then) {
    nameDialog("<h3>New folder</h3>", uniq(S.folders.map((f) => f.name), "Folder"), "Make folder", (v) => { const f = { id: G.newId("fd"), name: uniq(S.folders.map((x) => x.name), v) }; S.folders.push(f); if (then) then(f.id); saveLibrary(); renderEditor(); });
  }
  function movePiece(id, folder) { const p = S.library.find((x) => x.id === id); if (!p || folderOf(p) === folder) return; if (folder) p.folder = folder; else delete p.folder; saveLibrary(); renderEditor(); }
  const folderOptions = (at) => `<option value="">Not in a folder</option>${S.folders.map((f) => `<option value="${f.id}" ${f.id === at ? "selected" : ""}>${esc(f.name)}</option>`).join("")}`;
  function tabLibrary(h, root) {
    const pieces = allPieces();
    const sel = S.sel.kind === "piece" && pieces.find((p) => p.id === S.sel.id);
    const row = (p) => `<tr data-piece="${p.id}" ${p.starter ? "" : `draggable="true" data-drop="${folderOf(p)}"`} class="${sel === p ? "on" : ""}"><td class="art"><img data-art="${p.id}" alt="" ${(pieceArt.get(p.id) || {}).img ? `src="${pieceArt.get(p.id).img}"` : ""}></td><td>${esc(p.name)}</td><td class="muted">${p.parts.length} part${p.parts.length === 1 ? "" : "s"}${p.bodies.length ? `, ${p.bodies.length} bod${p.bodies.length === 1 ? "y" : "ies"}` : ""}${(p.meshes || []).length ? `, ${p.meshes.length} model${p.meshes.length === 1 ? "" : "s"}` : ""}</td><td class="c">${p.starter ? "" : `<button class="mini" data-pren="${p.id}" title="Rename">✎</button> <button class="mini danger" data-pdel="${p.id}" title="Delete the prefab. Copies already placed stay">✕</button>`}</td></tr>`;
    const starters = { id: STARTERS, name: "Starter pieces", pieces: pieces.filter((p) => p.starter) };
    const shelf = (f) => `${f.id || S.folders.length ? `<tr class="foldrow" ${f.id === STARTERS ? "" : `data-drop="${f.id}"`}><td colspan="3">${f.id ? foldButton(f) : `<span class="muted">${esc(f.name)}</span>`}</td><td class="c">${f.id && f.id !== STARTERS ? `<button class="mini" data-fren="${f.id}" title="Rename the folder">✎</button> <button class="mini danger" data-fdel="${f.id}" title="Delete the folder. Its pieces stay, in no folder">✕</button>` : ""}</td></tr>` : ""}${isShut(f.id) ? "" : f.pieces.map(row).join("") || (f.id ? `<tr class="foldrow" data-drop="${f.id}"><td colspan="4" class="muted">Empty: drag pieces here.</td></tr>` : "")}`;
    root.insertAdjacentHTML("beforeend", `${group("Library", `<button class="mini" id="foldNew">+ Folder</button>`)}
      <div class="hint">Pieces you can drop onto any hull: pick one, then click the hull where it goes. It snaps to the surface and turns to face out of it; the hull's symmetry gives it its twin (hold <kbd>Alt</kbd> while clicking to place one side only). Make your own prefabs from the Parts or Bodies tab: select parts and bodies, then <kbd>Ctrl+G</kbd>. A prefab made of single things and twinned ones together goes on the centreline. Your pieces are kept for every project; drag them into folders to sort them.</div>
      <table class="tbl lib"><tr><th></th><th>Piece</th><th>Contents</th><th></th></tr>${shelf(starters)}${shelves().map((f) => (f.id || f.pieces.length || S.folders.length ? shelf(f) : "")).join("")}</table>
      <div class="placebar">${sel && artOf(sel, true).big ? `<div class="piecebig"><img src="${artOf(sel, true).big}" alt="${esc(sel.name)}"><div class="row"><b>${esc(sel.name)}</b><span class="muted" id="pieceSize" title="Length × beam × height, as it will be placed"></span></div>${sel.starter ? "" : `<div class="row"><label>Folder <select id="pieceFolder">${folderOptions(folderOf(sel))}<option value="+">New folder…</option></select></label></div>`}</div>` : ""}
      <div class="row" style="margin-top:8px"><label title="Starter pieces already suit this hull's size; your own go on at the size they were saved. This makes either bigger or smaller">Size × <input type="number" id="pieceScale" value="${S.pieceScale}" min="0.05" step="0.25" style="width:70px"></label><button id="placeBtn" class="${S.placeMode ? "on" : ""}" ${sel ? "" : "disabled"}>${S.placeMode ? "Click the hull… (Esc)" : "Place on the hull"}</button></div></div>`);
    root.querySelectorAll("[data-piece]").forEach((tr) => tr.onclick = (e) => { if (e.target.closest("button")) return; S.sel = { kind: "piece", id: tr.dataset.piece }; renderEditor(); const on = $("#editor tr[data-piece].on"), bar = $("#editor .placebar"); if (on && bar) $("#editor").scrollTop += Math.max(0, on.getBoundingClientRect().bottom - bar.getBoundingClientRect().top + 4); }); // (not left under the picture)
    const saySize = () => { const el = $("#pieceSize", root), z = sel && artOf(sel).size; if (el && z) el.textContent = U.sizeText(z.map((v) => v * S.pieceScale * (sel.starter ? G.templateScale(h) : 1))); };
    saySize(); fillArt(root, pieces); bindFolds(root);
    $("#foldNew", root).onclick = () => newFolder();
    root.querySelectorAll("[data-fren]").forEach((b) => b.onclick = () => { const f = S.folders.find((x) => x.id === b.dataset.fren); nameDialog(`<h3>Rename ${esc(f.name)}</h3>`, f.name, "Rename", (v) => { f.name = uniq(S.folders.filter((x) => x !== f).map((x) => x.name), v); saveLibrary(); renderEditor(); }); });
    root.querySelectorAll("[data-fdel]").forEach((b) => b.onclick = () => { const id = b.dataset.fdel, f = S.folders.find((x) => x.id === id), own = S.library.filter((p) => p.folder === id); for (const p of own) delete p.folder; S.folders = S.folders.filter((x) => x !== f); S.shut = S.shut.filter((x) => x !== id); saveLibrary(); renderEditor(); toast(`Deleted the folder ${f.name}.` + (own.length ? " Its pieces are still here, in no folder." : "")); });
    const mv = $("#pieceFolder", root); if (mv) mv.onchange = () => { const go = (id) => { S.shut = S.shut.filter((x) => x !== id); movePiece(sel.id, id); }; if (mv.value === "+") { mv.value = folderOf(sel); newFolder(go); } else go(mv.value); };
    // dragging a piece onto a folder, or onto any piece in it
    let held = null; const mark = (id) => root.querySelectorAll("[data-drop]").forEach((tr) => tr.classList.toggle("drop", id !== null && tr.dataset.drop === id));
    root.querySelectorAll("tr[draggable]").forEach((tr) => { tr.ondragstart = (e) => { held = tr.dataset.piece; e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", held); }; tr.ondragend = () => { held = null; mark(null); }; });
    root.querySelectorAll("[data-drop]").forEach((tr) => {
      tr.ondragover = (e) => { if (!held) return; e.preventDefault(); e.dataTransfer.dropEffect = "move"; mark(tr.dataset.drop); };
      tr.ondrop = (e) => { if (!held) return; e.preventDefault(); const id = held; held = null; mark(null); movePiece(id, tr.dataset.drop); };
    });
    root.querySelectorAll("[data-pdel]").forEach((b) => b.onclick = () => { S.library = S.library.filter((p) => p.id !== b.dataset.pdel); saveLibrary(); renderEditor(); });
    root.querySelectorAll("[data-pren]").forEach((b) => b.onclick = () => {
      const p = S.library.find((x) => x.id === b.dataset.pren);
      nameDialog(`<h3>Rename ${esc(p.name)}</h3>`, p.name, "Rename", (v) => { p.name = v; saveLibrary(); renderEditor(); });
    });
    $("#pieceScale", root).onchange = (e) => { S.pieceScale = +e.target.value > 0 ? +e.target.value : 1; e.target.value = S.pieceScale; saySize(); };
    $("#placeBtn", root).onclick = () => setPlaceMode(S.placeMode ? null : sel.id);
  }
  function setPlaceMode(id) { S.placeMode = id; S.viewer && S.viewer.setPlacing(!!id); vmsg(id ? "Click the hull where the piece goes (Alt: one side only). Esc to stop." : null); if (["library", "parts", "bodies"].includes(S.tab)) renderEditor(); }
  // Bundle parts and bodies into a prefab: a library piece. Several become a group here too, its first copy.
  function savePieceDialog(h, own) {
    const np = own.filter((x) => !x.stations).length, nb = own.length - np, one = own.length === 1, g = own[0].group;
    const sameGroup = !one && g && own.every((x) => x.group === g), n = [np && `${np} part${np === 1 ? "" : "s"}`, nb && `${nb} bod${nb === 1 ? "y" : "ies"}`].filter(Boolean).join(", ");
    let into = S.folders.some((f) => f.id === S.lastFolder) ? S.lastFolder : ""; // (the folder the last one went into)
    nameDialog(`<h3>Make a prefab</h3><p class="muted">${n}${sameGroup ? ` (group ${esc(g)})` : ""}. Its origin is ${one ? "its" : "their"} bottom centre. It's kept in the Library for every project; place it on any hull from there or the Parts and Bodies tabs.</p>${S.folders.length ? `<div class="f"><label for="pcFolder">Folder</label><select id="pcFolder">${folderOptions(into)}</select></div>` : ""}`, one ? own[0].name : g || "Prefab", "Make prefab", (v) => {
      const ids = own.map((x) => x.id), pc = G.bundlePiece(h, uniq(S.library.map((x) => x.name), v), ids);
      if (into) pc.folder = into; S.lastFolder = into;
      S.library.push(pc); saveLibrary();
      if (!one && !sameGroup) { const name = newGroupName(pc.name); edit(() => { const q = new Set(ids); for (const x of G.itemsOf(h)) if (q.has(x.id)) x.group = name; }); } else renderEditor();
      toast(`Made ${pc.name}. It's in the Library.`);
    });
    const fs = $("#pcFolder"); if (fs) fs.onchange = () => { into = fs.value; };
  }
  function nameDialog(html, was, okText, fn) {
    modal(`${html}<div class="f"><label for="pcName">Name</label><input type="text" id="pcName" value="${esc(was)}"></div>
      <div class="btns"><button data-close>Cancel</button><button class="primary" id="pcSave">${esc(okText)}</button></div>`);
    const go = () => { const v = $("#pcName").value.trim(); if (!v) return; closeModal(); fn(v); };
    $("#pcSave").onclick = go; $("#pcName").onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); go(); } }; $("#pcName").select();
  }
  async function loadLibrary() { try { const r = await window.native.libLoad(); S.library = (r && Array.isArray(r.pieces)) ? r.pieces.map(G.adoptPiece) : []; S.folders = r && Array.isArray(r.folders) ? r.folders : []; S.shut = r && Array.isArray(r.shut) ? r.shut : []; } catch (e) { S.library = []; } }
  async function saveLibrary() { const r = await window.native.libSave({ format: "de-hull-blockout-library", version: 1, folders: S.folders, shut: S.shut, pieces: S.library }); if (r && r.error) toast("Couldn't save the library: " + r.error, true); }

  // --- Reference: an OBJ underlay to trace over and fit stations to
  function tabReference(h, root) {
    const r = h.ref;
    const rt = refTrisOf(h);
    root.insertAdjacentHTML("beforeend", `${group("Reference", r ? `<button class="mini danger" id="refClear">Remove</button>` : "")}
      <div class="hint">A model to trace over, shown as a ghost: an OBJ, such as a converted EVE hull from <code>Pictures\\Eveonline_model_ref</code>. It's only a guide: it never goes into the export, and fitting sets values you can change.</div>
      <div class="row"><button id="refPick">${r ? "Change…" : "Load an OBJ…"}</button>${r ? `<span class="muted" title="${esc(r.path)}">${esc(r.path.split(/[\\/]/).pop())}</span>` : ""}</div>`);
    $("#refPick", root).onclick = async () => {
      const p = await window.native.pickPath({ title: "Reference model (OBJ)", defaultPath: (r && r.path) || (await window.native.refDir()) || undefined, filters: [{ name: "Wavefront OBJ", extensions: ["obj"] }] });
      if (!p) return;
      edit(() => { h.ref = Object.assign({ scale: 1, offset: { X: 0, Y: 0, Z: 0 }, yaw: 0, flip: false, axes: "eve", opacity: 0.25, visible: true }, r || {}, { path: p }); });
    };
    if (!r) return;
    $("#refClear", root).onclick = () => edit(() => { h.ref = null; });
    const bnd = rt ? G.refBounds(rt) : null;
    const hullLen = (() => { const e = G.effectiveStations(h); return e.length ? Math.max(...e.map((s) => s.x)) - Math.min(...e.map((s) => s.x)) : 0; })();
    mount(root, [
      field("Show", r, "visible", "check"),
      field("Opacity", r, "opacity", "number", { step: 0.05, min: 0.05, max: 1 }),
      field("Axes", r, "axes", "select", { options: [["eve", "EVE (Y up, length along Z, metres)"], ["game", "Game (X forward, Z up, 1 unit = 1 cm)"]], rerender: true }),
      field("Scale", r, "scale", "number", { step: 0.05, min: 0.001, rerender: true, hint: "On top of the axes' units (EVE: 1 unit = 1 m)" }),
      vecField("Offset (m)", r, "offset", { m: true }),
      field("Yaw (°)", r, "yaw", "number", { step: 90 }),
      field("Flip end for end", r, "flip", "check", { rerender: true, hint: "If the reference's bow points aft" }),
      bnd ? `<div class="derived"><h4>Reference</h4><div class="r"><span>Length × beam × height</span><b>${U.sizeText(U.sizeOf(bnd.min, bnd.max))}</b></div><div class="r"><span>Triangles</span><b>${(rt.F.length / 3).toLocaleString("en-US")}</b></div><div class="r"><span>This hull's length</span><b>${m(hullLen)} m</b></div></div>` : `<div class="hint">Reading…</div>`,
      group("Fit"),
      `<div class="row"><button id="refMatch" ${bnd ? "" : "disabled"} title="Scale the reference so it's as long as this hull, its bow at the hull's bow">Match this hull's length</button></div>
       <div class="row"><label>Stations <input type="number" id="fitN" value="${Math.max(5, h.stations.length)}" min="2" max="40" style="width:60px"></label><label><input type="checkbox" id="fitProf" checked> profiles too</label><button class="primary" id="fitAll" ${bnd ? "" : "disabled"}>Fit the main hull</button></div>
       <div class="hint">Fitting replaces the main hull's stations with ones cut from the reference (evenly spaced, bow first) and sets the character knobs back to neutral. Undo puts them back. To fit one station, select it in the Hull tab.</div>`,
    ]);
    $("#refMatch", root).onclick = () => edit(() => {
      const L = bnd.max[0] - bnd.min[0]; if (L <= 0 || hullLen <= 0) return;
      r.scale = +(r.scale * hullLen / L).toFixed(4);
      const e = G.effectiveStations(h), bow = Math.max(...e.map((s) => s.x));
      const rt2 = G.refTris(S.refCache.get(r.path), Object.assign({}, r, { offset: { X: 0, Y: 0, Z: 0 } })), b2 = G.refBounds(rt2);
      r.offset = { X: Math.round(bow - b2.max[0]), Y: 0, Z: Math.round(-(b2.min[2] + b2.max[2]) / 2) };
    });
    $("#fitAll", root).onclick = () => {
      const n = Math.max(2, Math.min(40, Math.round(+$("#fitN").value || 5))), prof = $("#fitProf").checked;
      const K = Math.max(4, Math.round(h.sides / 2) * 2);
      const st = G.fitStations(rt, n, K, { profile: prof, symmetric: !G.hullFree(h) });
      if (st.length < 2) return toast("The reference didn't give two stations.", true);
      edit(() => { h.stations = st; h.style = Object.assign({}, G.STYLE_NEUTRAL); S.target = null; if (h.base) { h.lastBase = h.base; h.base = null; } });
      toast(`Fitted ${st.length} stations.`);
    };
  }

  // --- Imported models (GLB / glTF from Blender): as parts, as the main hull, or as a new hull
  const MODEL_FILTER = [{ name: "glTF model", extensions: ["glb", "gltf"] }];
  const importOpts = () => Object.assign({ forward: "+X", units: "m", scale: 1, merge: false, layer: "Detail" }, S.P.settings.importOpts || {});
  // purpose: "parts" (mesh parts on this hull), "hull" (this hull's main hull), "newHull" (a new hull built on it).
  // file: a file already read (Open on a GLB that isn't ours), else one is picked.
  async function importDialog(purpose, file) {
    if (!file) {
      const p = await window.native.pickPath({ title: purpose === "parts" ? "Import a model as parts" : "Import a model as the main hull", defaultPath: S.P.settings.lastModelDir || undefined, filters: MODEL_FILTER });
      if (!p) return;
      file = await window.native.readModel(p);
      if (!file || file.error) return toast((file && file.error) || "Couldn't read the model.", true);
    }
    let objs;
    try { objs = G.readModel(file); } catch (e) { return toast("Couldn't read the model: " + e.message, true); }
    if (!objs.length) return toast("The file has no triangle meshes in it.", true);
    const o = importOpts(), asHull = purpose !== "parts";
    const tris = objs.reduce((s, x) => s + x.F.length / 3, 0);
    const title = { parts: "Import as parts", hull: "Use a model as the main hull", newHull: "New hull from a model" }[purpose];
    modal(`<h3>${title}</h3><p class="muted"><code>${esc(file.name)}</code>: ${objs.length} object${objs.length === 1 ? "" : "s"}, ${tris.toLocaleString("en-US")} triangles.</p>
      <div class="f" title="Which of Blender's axes the model's bow points along (Blender is Z up). +X matches this tool's own GLB export"><label>Bow faces</label><select id="imFwd">${[["+X", "Blender +X (as this tool exports)"], ["-Y", "Blender -Y (Blender's Front view)"], ["+Y", "Blender +Y"], ["-X", "Blender -X"]].map(([v, l]) => `<option value="${v}" ${o.forward === v ? "selected" : ""}>${l}</option>`).join("")}</select></div>
      <div class="f"><label>Units</label><select id="imUnits"><option value="m" ${o.units === "m" ? "selected" : ""}>Metres (Blender's default: 1 unit = 1 m)</option><option value="cm" ${o.units === "cm" ? "selected" : ""}>Centimetres (1 unit = 1 cm)</option></select></div>
      <div class="f"><label>Scale</label><input type="number" id="imScale" value="${o.scale}" step="0.1" min="0.001"></div>
      ${asHull ? "" : `<div class="f"><label>Objects</label><select id="imMerge" ${objs.length > 1 ? "" : "disabled"}><option value="0" ${o.merge ? "" : "selected"}>Each its own part (grouped)</option><option value="1" ${o.merge ? "selected" : ""}>Merged into one part</option></select></div>
      <div class="f"><label>Layer</label><select id="imLayer">${G.LAYERS.map((l) => `<option ${o.layer === l ? "selected" : ""}>${l}</option>`).join("")}</select></div>`}
      <div class="derived" id="imInfo"></div>
      <div class="hint">${asHull ? "Every object in the file becomes one model hull, in place of the lofted stations (they're kept: switch back any time). Hardpoints are cut into its flat faces like any hull." : "Each part keeps the place it had in Blender and can be moved, rotated, stretched and arrayed like any part; hardpoints can go on it. They follow the hull's symmetry, but objects that already come as both halves of a pair aren't doubled."} The model is stored in the project; <i>Reload</i> on it reads the file again after you change it in Blender. Close the mesh in Blender (no holes) for the hardpoint solver to see it as solid.</div>
      <div class="btns"><button data-close>Cancel</button><button class="primary" id="imGo">Import</button></div>`);
    const read = () => ({ forward: $("#imFwd").value, units: $("#imUnits").value, scale: Math.max(0.001, +$("#imScale").value || 1), merge: asHull || ($("#imMerge") ? $("#imMerge").value === "1" : false), layer: $("#imLayer") ? $("#imLayer").value : o.layer });
    let got = null;
    const preview = () => {
      const q = read();
      try { got = G.importModel(file, q); } catch (e) { got = null; $("#imInfo").innerHTML = `<div class="note" style="color:#f3d27a">${esc(e.message)}</div>`; return; }
      const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
      for (const g of got) for (const [a, k] of [[0, "X"], [1, "Y"], [2, "Z"]]) { mn[a] = Math.min(mn[a], g.centre[a] - g.mesh.size[k] / 2); mx[a] = Math.max(mx[a], g.centre[a] + g.mesh.size[k] / 2); }
      const faces = got.reduce((s, g) => s + g.mesh.faces.length, 0), open = got.reduce((s, g) => s + g.mesh.open, 0);
      $("#imInfo").innerHTML = `<h4>Result</h4><div class="r"><span>Length × beam × height</span><b>${U.sizeText(U.sizeOf(mn, mx))}</b></div>
        <div class="r"><span>Bow (front) at X</span><b>${m(mx[0])} m</b></div>
        <div class="r"><span>${got.length === 1 ? "Model" : got.length + " models"}</span><b>${faces.toLocaleString("en-US")} faces (flat triangles merged)</b></div>
        ${open ? `<div class="note" style="color:#f3d27a">⚠ ${open} open edge${open === 1 ? "" : "s"}: the mesh has holes, so the hardpoint solver may misjudge what's inside it.</div>` : `<div class="note">Closed: a solid the solver can work with.</div>`}`;
    };
    ["#imFwd", "#imUnits", "#imScale", "#imMerge"].forEach((id) => { const el = $(id); if (el) el.onchange = preview; });
    preview();
    $("#imGo").onclick = () => {
      if (!got) return;
      const q = read();
      const dir = file.path ? file.path.replace(/[\\/][^\\/]+$/, "") : null;
      const src = (g) => ({ path: file.path || null, file: file.name, object: q.merge ? null : g.name, merged: !!q.merge, opts: { forward: q.forward, units: q.units, scale: q.scale } });
      closeModal();
      edit(() => {
        S.P.settings.importOpts = { forward: q.forward, units: q.units, scale: q.scale, merge: purpose === "parts" ? q.merge : importOpts().merge, layer: q.layer };
        if (dir) S.P.settings.lastModelDir = dir;
        let h = hull();
        if (purpose === "newHull") {
          h = G.fullScaleHull(G.uniqueName(S.P, G.safeName(file.name.replace(/\.(glb|gltf)$/i, "")) || "Hull"));
          S.P.hulls.push(h); S.hullId = h.id;
        }
        h.meshes = h.meshes || [];
        if (asHull) {
          const g = got[0];
          g.mesh.src = src(g); g.mesh.name = file.name.replace(/\.(glb|gltf)$/i, "");
          h.meshes.push(g.mesh);
          h.base = { mesh: g.mesh.id, pos: { X: g.centre[0], Y: g.centre[1], Z: g.centre[2] }, rot: { Pitch: 0, Yaw: 0, Roll: 0 }, size: G.clone(g.mesh.size) };
          G.pruneMeshes(h);
          S.target = null; S.tab = "hull"; S.sel = {};
        } else {
          const grp = got.length > 1 ? uniq(h.parts.map((x) => x.group).filter(Boolean), G.safeName(file.name.replace(/\.(glb|gltf)$/i, ""))) : "";
          const added = got.map((g) => {
            g.mesh.src = src(g); h.meshes.push(g.mesh);
            const p = G.newMeshPart(g.mesh, g.centre, { layer: q.layer, group: grp });
            p.name = uniq(h.parts.map((x) => x.name), p.name);
            h.parts.push(p); return p;
          });
          G.settlePairs(h, added);
          S.tab = "parts"; S.sel = { kind: "part", id: added[0].id };
        }
      });
      toast(asHull ? `${hull().name} is now built from ${file.name}.` : `Imported ${got.length} part${got.length === 1 ? "" : "s"} from ${file.name}.`);
      if (purpose !== "parts") setTimeout(() => S.viewer && S.viewer.view("persp"), 0);
    };
  }
  // Read a model's file again (after changing it in Blender): its shape is replaced; the parts and main hull that use it
  // keep their place, rotation and stretch.
  async function reloadMesh(h, id) {
    const m = G.meshOf(h, id);
    if (!m || !m.src || !m.src.path) return toast("This model doesn't know its file: import it again.", true);
    const file = await window.native.readModel(m.src.path);
    if (!file || file.error) return toast((file && file.error) || "Couldn't read " + m.src.path, true);
    let got;
    try { got = G.importModel(file, Object.assign({}, m.src.opts, m.src.merged ? { merge: true } : { only: m.src.object })); } catch (e) { return toast("Couldn't reload: " + e.message, true); }
    const nm = got[0].mesh;
    edit(() => {
      const ratio = (sz) => ({ X: G.tidy(G.num(sz.X) * (nm.size.X / (m.size.X || 1)), 2), Y: G.tidy(G.num(sz.Y) * (nm.size.Y / (m.size.Y || 1)), 2), Z: G.tidy(G.num(sz.Z) * (nm.size.Z / (m.size.Z || 1)), 2) });
      const users = h.parts.filter((p) => p.kind === "mesh" && p.mesh === id).concat(h.base && h.base.mesh === id ? [h.base] : []);
      for (const u of users) u.size = m.size.X || m.size.Y || m.size.Z ? ratio(u.size || m.size) : G.clone(nm.size);
      Object.assign(m, { V: nm.V, faces: nm.faces, size: nm.size, tris: nm.tris, open: nm.open });
    });
    toast(`Reloaded ${m.name} from ${m.src.file}.`);
  }
  // A model's facts, for the Parts and Hull tabs.
  function meshInfo(h, m, holder) {
    if (!m) return `<div class="note" style="color:#f3d27a">Its model is missing from the project.</div>`;
    const users = h.parts.filter((p) => p.kind === "mesh" && p.mesh === m.id).length + (h.base && h.base.mesh === m.id ? 1 : 0);
    return `<div class="derived"><h4>Model</h4>
      <div class="r"><span>${esc(m.name)}</span><b>${m.faces.length.toLocaleString("en-US")} faces, from ${(m.tris || 0).toLocaleString("en-US")} triangles</b></div>
      <div class="r"><span>Model's own size</span><b>${U.sizeText([m.size.X, m.size.Y, m.size.Z])}</b></div>
      ${m.src ? `<div class="r"><span>File</span><b title="${esc(m.src.path || "")}">${esc(m.src.file)}${m.src.object ? ` · ${esc(m.src.object)}` : ""}</b></div>` : ""}
      ${users > 1 ? `<div class="r"><span>Used by</span><b>${users} parts</b></div>` : ""}
      ${m.open ? `<div class="note" style="color:#f3d27a">⚠ ${m.open} open edge${m.open === 1 ? "" : "s"}: not a closed solid.</div>` : ""}
      <div class="row" style="margin-top:6px"><button id="${holder}Reload" ${m.src && m.src.path ? "" : "disabled"} title="Read the file again after changing it in Blender; placement, rotation and stretch stay">Reload from file</button><button id="${holder}Reset" title="Back to the model's own size">Reset size</button></div></div>`;
  }

  // --- Arcs of fire
  function tabArcs(h, root, b) {
    const a = S.sel.kind === "arc" && h.arcs.find((x) => x.id === S.sel.id);
    const placedOf = (arc) => b.hardpoints.filter((x) => x.arcId === arc.id);
    root.insertAdjacentHTML("beforeend", `${group("Arcs of fire", `<button class="mini" id="addArc">+ Arc</button>`)}
      <div class="hint">Each arc asks for hardpoints that can fire across it. The solver puts each where the hull blocks the least of the arc, then cuts a square socket there (or raises a platform when no face is flat and big enough). Off a symmetry plane they come in pairs.</div>
      <table class="tbl"><tr><th>Name</th><th>Dir</th><th>Spread</th><th>Size</th><th class="c">Placed</th></tr>${h.arcs.map((x) => {
        const pl = placedOf(x), cov = pl.length ? pl.reduce((s, q) => s + q.coverage, 0) / pl.length : 0, want = G.arcWant(h, x);
        return `<tr data-arc="${x.id}" class="${a === x ? "on" : ""} ${x.enabled !== false && pl.length < want ? "err" : ""}"><td>${x.enabled === false ? "<s>" : ""}${esc(x.name)}${x.enabled === false ? "</s>" : ""}</td><td>${esc(x.dir)}</td><td>${x.h}° × ${x.v}°</td><td>${G.SIZE_SHORT[x.size]} ${esc(x.type.replace("_Hardpoint", ""))}</td><td class="c">${pl.length}/${want}${pl.length ? ` <span class="muted">${Math.round(cov * 100)}%</span>` : ""}</td></tr>`;
      }).join("") || `<tr><td colspan="5" class="muted">No arcs: add one.</td></tr>`}</table>`);
    root.querySelector("#addArc").onclick = () => edit(() => { const na = G.newArc(uniqueArcName(h, "Turret"), "Dorsal"); h.arcs.push(na); S.sel = { kind: "arc", id: na.id }; });
    root.querySelectorAll("[data-arc]").forEach((tr) => tr.onclick = () => { S.sel = { kind: "arc", id: tr.dataset.arc }; renderEditor(); drawView(); if (S.heat) computeHeat(); });
    if (!a) return;
    const side = G.sideOf(S.P.settings, a.size);
    mount(root, [
      group(a.name, `<span><button class="mini" id="dupArc">Duplicate</button> <button class="mini danger" id="delArc">Delete</button></span>`),
      field("Name", a, "name", "text", { rerender: true, hint: "Socket names are <Arc>_<Type><NN>; a Port arc's twin is named Starboard" }),
      field("Enabled", a, "enabled", "check", { rerender: true }),
      field("Direction", a, "dir", "select", { options: Object.keys(G.DIRECTIONS).concat(["Custom"]), rerender: true, after: (v) => { if (G.DIRECTIONS[v]) [a.yaw, a.pitch] = G.DIRECTIONS[v]; } }),
      field("Yaw (centre)", a, "yaw", "number", { step: 5, min: -180, max: 180, hint: "Degrees about Z: 0 forward, 90 starboard, -90 port, 180 aft", after: () => { a.dir = "Custom"; }, rerender: true }),
      field("Pitch (centre)", a, "pitch", "number", { step: 5, min: -90, max: 90, hint: "Degrees of elevation: a dorsal turret's 0-90 degree arc is centred at 45", after: () => { a.dir = "Custom"; }, rerender: true }),
      field("Horizontal spread", a, "h", "number", { step: 5, min: 0, max: 360, hint: "Degrees round (yaw), e.g. 270 for a dorsal turret, 15 for a spinal mount" }),
      field("Vertical spread", a, "v", "number", { step: 5, min: 0, max: 180, hint: "Degrees of elevation" }),
      field("Size class", a, "size", "select", { options: G.SIZES.map((z) => [z, `${z.replace("_Weapon", "")} (${m(G.sideOf(S.P.settings, z))} m socket)`]), rerender: true, hint: "The game's weapon size: sets the square socket's side (Settings: grid unit × size units) and the hardpoint's max weapon size" }),
      field("Hardpoint type", a, "type", "select", { options: G.TYPES.map((t) => [t, t.replace("_Hardpoint", "")]), rerender: true }),
      field("Count", a, "count", "number", { min: 0, max: 32, rerender: true, hint: "Hardpoints on this arc. A sided arc's (Port...) each get a twin on the other side: Count is per side" }),
      field("Priority", a, "priority", "number", { hint: "Higher places first and gets the better spots; ties go to the bigger size" }),
      symField(h, a.id, b),
      `<div class="derived"><h4>Placement</h4>
        <div class="r"><span>Socket</span><b>${m(side)} × ${m(side)} m, ${m(side * S.P.settings.socketDepth)} m deep</b></div>
        ${placedOf(a).map((x) => `<div class="r"><span><button class="link" data-hp="${esc(x.name)}">${esc(x.name)}</button> <span class="pill ${x.mode}">${x.mode}</span>${x.pinned ? ' <span class="pill">pinned</span>' : ""}</span><b><span class="cov ${x.coverage < 0.5 ? "lo" : ""}" style="width:${Math.round(x.coverage * 50)}px"></span>${Math.round(x.coverage * 100)}%</b></div>`).join("") || `<div class="note">Nothing placed.</div>`}
        ${b.problems.filter((p) => p.arcId === a.id).map((p) => `<div class="note" style="color:#f3d27a">${esc(p.msg)}</div>`).join("")}
        <div class="row" style="margin-top:8px"><button id="pinBtn" class="${S.pinMode ? "on" : ""}" title="Click the hull to put one of this arc's hardpoints there; the solver places the rest round it">${S.pinMode ? "Click the hull… (Esc)" : "Pin by clicking the hull"}</button>
        ${h.pins.some((p) => p.arcId === a.id) ? `<button id="clearPins" class="danger">Clear pins (${h.pins.filter((p) => p.arcId === a.id).length})</button>` : ""}</div>
      </div>`,
    ]);
    root.querySelector("#delArc").onclick = () => edit(() => { h.arcs = h.arcs.filter((x) => x !== a); h.pins = h.pins.filter((p) => p.arcId !== a.id); G.pruneSkips(h); S.sel = {}; });
    root.querySelector("#dupArc").onclick = () => edit(() => { const c = Object.assign(G.clone(a), { id: G.newId("arc"), name: uniqueArcName(h, a.name) }); G.inheritPlanes(h, a.id, c.id); h.arcs.push(c); S.sel = { kind: "arc", id: c.id }; });
    root.querySelector("#pinBtn").onclick = () => setPinMode(!S.pinMode);
    const cp = root.querySelector("#clearPins"); if (cp) cp.onclick = () => edit(() => { h.pins = h.pins.filter((p) => p.arcId !== a.id); G.pruneSkips(h); });
    root.querySelectorAll("[data-hp]").forEach((x) => x.onclick = () => { S.sel = { kind: "hardpoint", id: x.dataset.hp }; S.tab = "hardpoints"; renderEditor(); drawView(); });
  }
  function uniqueArcName(h, base) { const t = new Set(h.arcs.map((a) => a.name)); let n = base, i = 2; while (t.has(n)) n = base + i++; return n; }
  function setPinMode(on) { S.pinMode = on; S.viewer && S.viewer.setPlacing(on); vmsg(on ? "Click the hull where this arc's hardpoint should go (Alt: one side only). Esc to stop." : null); if (S.tab === "arcs") renderEditor(); }

  // --- Engines: keep-out boxes and engine sockets
  function tabEngines(h, root, b) {
    const e = (S.sel.kind === "engine" && h.engines.find((x) => x.id === S.sel.id)) || h.engines[0], twins = twinIds(b);
    root.insertAdjacentHTML("beforeend", `${group("Engines", `<button class="mini" id="addEng">+ Engine</button>`)}
      <div class="hint">Engines are separate models attached in post at their sockets: the first is <b>EngineSocket</b>, the rest EngineSocket_02, _03 and so on. Each sits at the stern of the main hull or of a body, and its box is kept clear of hardpoints. An engine off a symmetry plane gets a twin.</div>
      <table class="tbl"><tr><th>Name</th><th>On</th><th>Y, Z (m)</th><th>W × H (m)</th><th class="c">Sym</th></tr>${h.engines.map((x) => `<tr data-eng="${x.id}" class="${e === x ? "on" : ""}"><td>${x.enabled ? "" : "<s>"}${esc(x.name)}${x.enabled ? "" : "</s>"}</td><td class="muted">${x.body ? esc((h.bodies.find((bd) => bd.id === x.body) || {}).name || "?") : "Main hull"}</td><td class="muted">${m(x.Y)}, ${m(x.Z)}</td><td class="muted">${m(x.width)} × ${m(x.height)}</td><td class="c">${symMark(h, x, twins)}</td></tr>`).join("") || `<tr><td colspan="5" class="muted">No engines.</td></tr>`}</table>`);
    $("#addEng", root).onclick = () => edit(() => { const ne = G.scaleEngine(G.newEngine({ name: uniq(h.engines.map((x) => x.name), "Engine"), Y: 120, width: 80, height: 80 }), G.templateScale(h)); h.engines.push(ne); S.sel = { kind: "engine", id: ne.id }; });
    root.querySelectorAll("[data-eng]").forEach((tr) => tr.onclick = () => { S.sel = { kind: "engine", id: tr.dataset.eng }; renderEditor(); drawView(); });
    if (!e) return;
    mount(root, [
      group(e.name, `<button class="mini danger" id="delEng">Delete</button>`),
      field("Name", e, "name", "text", { rerender: true }),
      field("Enabled", e, "enabled", "check", { rerender: true }),
      field("On", e, "body", "select", { options: [["", "Main hull"]].concat(h.bodies.map((bd) => [bd.id, bd.name])), nullable: true, rerender: true }),
      field("Y (offset, m)", e, "Y", "number", { m: true }),
      field("Z (offset, m)", e, "Z", "number", { m: true, hint: "Up from the middle of the stern it sits on" }),
      field("Length (from the stern, m)", e, "length", "number", { m: true, min: 0 }),
      field("Width (m)", e, "width", "number", { m: true, min: 0 }),
      field("Height (m)", e, "height", "number", { m: true, min: 0 }),
      symField(h, e.id, b),
      `<div class="row" style="margin-top:8px"><button id="fitEngine" ${e.body || G.baseOf(h) ? "disabled" : ""}>Fit to the stern station</button></div>`,
      `<div class="derived"><h4>Sockets (m)</h4>${(b.engines || []).map((s) => `<div class="r"><span>${esc(s.Name)}</span><b>${vec3m(s.Location)}</b></div>`).join("") || `<div class="note">None.</div>`}</div>`,
    ]);
    $("#delEng", root).onclick = () => edit(() => { h.engines = h.engines.filter((x) => x !== e); G.pruneSkips(h); S.sel = {}; });
    $("#fitEngine", root).onclick = () => edit(() => {
      const st = h.stations.slice().sort((a, c) => a.x - c.x)[0];
      if (!st) return;
      e.width = Math.round(st.w * 0.9); e.height = Math.round(st.h * 0.9); e.Z = 0; e.Y = 0; e.enabled = true;
    });
  }

  // --- Placed hardpoints (what the export carries)
  function tabHardpoints(h, root, b) {
    const sel = S.sel.kind === "hardpoint" && b.hardpoints.find((x) => x.name === S.sel.id);
    root.insertAdjacentHTML("beforeend", `${group("Hardpoints", `<button class="mini" id="copySockets" title="The Sockets and WeaponHardpoints arrays, ready to paste into a DE::ShipClass">Copy for ShipClass</button>`)}
      <table class="tbl"><tr><th>Socket</th><th>Size</th><th>Type</th><th>Mount</th><th class="c">Cover</th></tr>${b.hardpoints.map((x) => `<tr data-hp="${esc(x.name)}" class="${sel === x ? "on" : ""}"><td>${esc(x.name)}</td><td>${G.SIZE_SHORT[x.size]}</td><td>${esc(x.type.replace("_Hardpoint", ""))}</td><td><span class="pill ${x.mode}">${x.mode}</span></td><td class="c">${Math.round(x.coverage * 100)}%</td></tr>`).join("") || `<tr><td colspan="5" class="muted">None placed: add arcs.</td></tr>`}</table>
      ${(b.engines || []).length ? `<div class="hint">Plus ${b.engines.map((s) => `<b>${esc(s.Name)}</b>`).join(", ")}.</div>` : ""}`);
    root.querySelectorAll("[data-hp]").forEach((tr) => tr.onclick = () => { S.sel = { kind: "hardpoint", id: tr.dataset.hp }; renderEditor(); drawView(); });
    root.querySelector("#copySockets").onclick = () => {
      const sc = G.sidecar(h, b, S.P.settings);
      navigator.clipboard.writeText(JSON.stringify({ Sockets: sc.Sockets, WeaponHardpoints: sc.WeaponHardpoints }, null, 2)).then(() => toast("Copied the Sockets and WeaponHardpoints arrays."));
    };
    if (!sel) return;
    const L = sel.socket.Location, R = sel.socket.Rotation;
    root.insertAdjacentHTML("beforeend", `<div class="derived"><h4>${esc(sel.name)}</h4>
      <div class="r"><span>Arc</span><b>${esc(sel.arc)}${sel.mirrored ? " (mirrored)" : ""}</b></div>
      <div class="r"><span>Location (m)</span><b>${vec3m(L)}</b></div>
      <div class="r"><span>Rotation (P, Y, R)</span><b>${fmt(R.Pitch)}, ${fmt(R.Yaw)}, ${fmt(R.Roll)}</b></div>
      <div class="r"><span>Socket</span><b>${m(sel.side)} m, ${sel.mode === "platform" ? "on a raised platform" : "cut into the face"}</b></div>
      <div class="r"><span>Coverage</span><b>${Math.round(sel.coverage * 100)}% of the arc</b></div>
      <div class="note">The socket's Z points out of the hull, X toward the arc's centre.</div>
      <div class="row" style="margin-top:6px"><button id="pinThis" ${sel.pinned ? "disabled" : ""} title="Keep this spot when the hull or other arcs change">Pin here</button></div></div>`);
    root.querySelector("#pinThis").onclick = () => edit(() => { const pin = G.newPin(sel.arcId, sel.base); h.pins.push(pin); if (sel.mirrored) G.setFollow(h, [pin.id], false); });
  }

  // --- Project settings (all hulls)
  function tabSettings(h, root) {
    const s = S.P.settings;
    mount(root, [
      group("Size classes"),
      `<div class="hint">Socket sides are fixed per size so every equipment model of a class fits every socket of it: side = grid unit × units.</div>`,
      field("Grid unit (m)", s, "gridUnit", "number", { m: true, min: 0.01, step: 0.5, rerender: true }),
      ...G.SIZES.map((z) => field(`${z.replace("_Weapon", "")} (units)`, s.sizeUnits, z, "number", { min: 0.25, step: 0.25, rerender: true })),
      field("Socket depth (× side)", s, "socketDepth", "number", { min: 0.05, step: 0.05 }),
      field("Rim (× side)", s, "rim", "number", { min: 0, step: 0.05, hint: "The flat margin a flush socket needs round it, and a platform's lip" }),
      group("Placement"),
      field("Spacing (m)", s, "spacing", "number", { m: true, min: 0, step: 0.5, hint: "Between socket rims" }),
      field("Max tilt (°)", s, "maxTilt", "number", { min: 5, max: 90, step: 5, hint: "How far a socket may face away from its arc's centre" }),
      field("Flatness (× side)", s, "flatness", "number", { min: 0, step: 0.01, hint: "How far a face may bend and still take a flush socket" }),
      field("Sample step (m)", s, "sampleStep", "number", { m: true, min: 0.05, step: 0.5, hint: "Candidate spots on the hull; smaller is finer and slower" }),
      field("Ray step (°)", s, "rayStep", "number", { min: 3, step: 1, hint: "Coverage rays across an arc" }),
      field("Min coverage", s, "minCoverage", "number", { min: 0, max: 1, step: 0.05, hint: "A spot that sees less of its arc than this isn't used" }),
      field("Platform penalty", s, "platformPenalty", "number", { min: 0, max: 1, step: 0.01, hint: "Coverage the solver gives up to keep a socket flush rather than raised" }),
      field("Turret height (× side)", s, "turretHeight", "number", { min: 0, step: 0.05, hint: "Where coverage rays start, above the socket" }),
      field("Turret radius (× side)", s, "turretRadius", "number", { min: 0, step: 0.05, hint: "The rough turret volume other hardpoints' rays hit" }),
      field("Hardpoints block each other", s, "blockByHardpoints", "check"),
      group("Triangle targets"),
      `<div class="hint">Per hull class: the count turns amber over the target and red over twice it. The defaults are the detailed EVE low-detail references' medians, rounded; change them to suit your LODs.</div>`,
      ...G.CLASSES.map((c) => field(c, s.triBudget, c, "number", { min: 50, step: 100, rerender: true })),
    ]);
  }
  // Re-render after an edit made in a field, keeping focus on the same field (by its place in the panel).
  function refreshResults() {
    const all = () => [...document.querySelectorAll("#ebody input, #ebody select, #hullName")];
    const i = all().indexOf(document.activeElement);
    const scroll = $("#editor").scrollTop;
    renderEditor();
    $("#editor").scrollTop = scroll;
    if (i >= 0) { const el = all()[i]; if (el) el.focus(); }
  }

  // ------------------------------------------------------------------ status, view tools
  function renderStatus() {
    const v = G.validate(S.P, S.builds);
    const e = v.filter((x) => x.level === "error").length, w = v.filter((x) => x.level === "warn").length;
    const b = build();
    const over = b && b.tris && b.budget ? b.tris.length / b.budget : 0;
    $("#status").innerHTML = `<span>${S.P.hulls.length} hull${S.P.hulls.length === 1 ? "" : "s"}</span>${b && b.tris ? `<span class="${over > 2 ? "e" : over > 1 ? "w" : ""}">${b.tris.length.toLocaleString("en-US")} / ${(b.budget || 0).toLocaleString("en-US")} triangles</span><span>${b.shells || 0} shells</span><span>${b.hardpoints.length} hardpoints, ${b.hardpoints.filter((x) => x.mode === "platform").length} on platforms</span>` : ""}
      ${S.soft.on ? `<span style="color:#7fc4ff">Soft selection ${m(S.soft.radius)} m</span>` : ""}
      ${e ? `<span class="e">✕ ${e} error${e > 1 ? "s" : ""}</span>` : ""}${w ? `<span class="w">⚠ ${w} warning${w > 1 ? "s" : ""}</span>` : ""}${!e && !w ? `<span>No problems</span>` : ""}`;
    $("#status").onclick = () => modal(`<h3>Problems</h3>${v.length ? v.map((x) => `<div class="prob"><span class="lv ${x.level}">${x.level === "error" ? "✕" : "⚠"}</span><span class="tx">${esc(x.msg)}</span></div>`).join("") : "<p class='muted'>None.</p>"}<div class="btns"><button data-close>Close</button></div>`);
  }
  function setGizmo(mode) { if (drag) return; S.viewer.gizmoMode = mode; renderTools(); drawView(); }
  function renderTools() {
    const o = S.viewer.opts;
    $("#vtools").innerHTML = `<div class="seg">${[["move", "Move", "W", "Drag parts and bodies about"], ["rotate", "Rotate", "E", "Turn parts and bodies: one about its own axes, several about their middle"], ["scale", "Scale", "R", "Resize parts and bodies: one along its own axes (the middle handle: evenly), several evenly"]].map(([k, l, key, t]) => `<button data-gizmo="${k}" class="${S.viewer.gizmoMode === k ? "on" : ""}" title="${t} (${key}). Stations only move">${l}</button>`).join("")}</div>
      ${S.viewer.gizmoMode === "rotate" ? `<label title="Turn in steps of this many degrees, from the angle it's at. Hold Shift during a drag to switch this for the moment"><input type="checkbox" id="snapToggle" ${S.viewer.snap.on ? "checked" : ""}> Snap <input type="number" id="snapDeg" value="${S.viewer.snap.deg}" step="5" min="0.5" max="180" style="width:56px"> °</label>` : ""}
      <div class="seg">${[["persp", "3D", 1], ["top", "Top", 2], ["side", "Side", 3], ["front", "Front", 4], ["aft", "Aft", 5], ["under", "Under", 6]].map(([k, l, n]) => `<button data-view="${k}" title="${n}">${l}</button>`).join("")}</div>
      <button id="orthoBtn" class="${o.ortho ? "on" : ""}" title="Orthographic / perspective (O)">${o.ortho ? "Ortho" : "Persp"}</button>
      <label>Look <select id="lookSel">${[["shaded", "Shaded"], ["clay", "Clay"], ["silhouette", "Silhouette"], ["tint", "Tint"]].map(([v, l]) => `<option value="${v}" ${o.look === v ? "selected" : ""}>${l}</option>`).join("")}</select>${o.look === "tint" ? `<select id="tintSel">${["Gold", "Steel", "Verdigris", "Rust", "Bone"].map((t) => `<option ${o.tint === t ? "selected" : ""}>${t}</option>`).join("")}</select>` : ""}</label>
      <label><input type="checkbox" data-opt="wire" ${o.wire ? "checked" : ""}> Wire</label>
      <label><input type="checkbox" data-opt="stations" ${o.stations ? "checked" : ""}> Stations</label>
      <label title="Sockets, arcs and labels"><input type="checkbox" data-opt="hardpoints" ${o.hardpoints ? "checked" : ""}> Hardpoints</label>
      <label><input type="checkbox" data-opt="arcs" ${o.arcs ? "checked" : ""}> Arcs</label>
      <label class="layers" title="Show a layer (click) — Shift+click locks it (can't be picked in the view)">Layers ${G.LAYERS.map((l) => `<button class="mini ${o.hidden[l] ? "" : "on"} ${o.locked[l] ? "locked" : ""}" data-layer="${l}">${l}${o.locked[l] ? " 🔒" : ""}</button>`).join("")}</label>
      <label title="The hull's symmetry planes (always shown on the Symmetry tab)"><input type="checkbox" data-opt="planes" ${o.planes ? "checked" : ""}> Planes</label>
      <label title="The reference OBJ as a ghost (Reference tab)"><input type="checkbox" data-opt="ref" ${o.ref ? "checked" : ""}> Reference</label>
      <label title="Colour the hull by how much of the selected arc each spot would see"><input type="checkbox" id="heatToggle" ${S.heat ? "checked" : ""}> Heatmap <span class="heatlegend"><i></i><span id="heatArc" class="muted"></span></span></label>
      <label title="Soft selection: dragging a station moves its neighbours too, falling off over the radius (S)"><input type="checkbox" id="softToggle" ${S.soft.on ? "checked" : ""}> Soft <input type="number" id="softR" value="${mOf(S.soft.radius)}" step="5" min="0.5" style="width:64px"> m</label>
      <label title="Length, beam and height beside the ship, in metres"><input type="checkbox" data-opt="dims" ${o.dims ? "checked" : ""}> Dimensions</label>
      <label title="A Star Citizen ship's length × beam × height as a box beside this one">Compare <select id="cmpSel"><option value="">Nothing</option>${U.SHIPS.map((x) => `<option value="${esc(x.name)}" ${o.compare === x.name ? "selected" : ""}>${esc(x.name)} · ${x.length} m</option>`).join("")}</select></label>
      <button id="shotBtn" title="Save the view as a PNG">📷</button>`;
    $("#vtools").querySelectorAll("[data-gizmo]").forEach((b) => b.onclick = () => setGizmo(b.dataset.gizmo));
    if ($("#snapToggle")) {
      $("#snapToggle").onchange = (e) => { S.viewer.snap.on = e.target.checked; };
      $("#snapDeg").onchange = (e) => { const v = Number(e.target.value); if (v > 0) S.viewer.snap.deg = Math.min(180, Math.max(0.5, v)); e.target.value = S.viewer.snap.deg; };
    }
    $("#vtools").querySelectorAll("[data-view]").forEach((b) => b.onclick = () => S.viewer.view(b.dataset.view));
    $("#vtools").querySelectorAll("[data-opt]").forEach((c) => c.onchange = () => { S.viewer.set(c.dataset.opt, c.checked); drawView(); });
    $("#lookSel").onchange = (e) => { S.viewer.set("look", e.target.value); renderTools(); drawView(); };
    const ts = $("#tintSel"); if (ts) ts.onchange = (e) => { S.viewer.set("tint", e.target.value); drawView(); };
    $("#cmpSel").onchange = (e) => { S.viewer.set("compare", e.target.value); drawView(); S.viewer.view("persp"); };
    $("#orthoBtn").onclick = () => { S.viewer.setOrtho(!S.viewer.opts.ortho); renderTools(); };
    $("#vtools").querySelectorAll("[data-layer]").forEach((b) => b.onclick = (e) => { const l = b.dataset.layer; if (e.shiftKey) S.viewer.opts.locked[l] = !S.viewer.opts.locked[l]; else S.viewer.opts.hidden[l] = !S.viewer.opts.hidden[l]; renderTools(); drawView(); });
    $("#heatToggle").onchange = (e) => { S.heat = e.target.checked; if (S.heat) computeHeat(); else drawView(); };
    $("#softToggle").onchange = (e) => { S.soft.on = e.target.checked; renderStatus(); };
    $("#softR").onchange = (e) => { S.soft.radius = Math.max(50, cmOf(e.target.value) || 3000); renderStatus(); };
    $("#shotBtn").onclick = async () => { const r = await window.native.savePng({ name: G.safeName(hull().name) + ".png", data: S.viewer.snapshot() }); if (r && !r.error) toast("Saved " + r.split(/[\\/]/).pop()); };
  }
  function vmsg(t) { const m = $("#vmsg"); m.classList.toggle("hidden", !t); m.textContent = t || ""; }

  // ------------------------------------------------------------------ viewer callbacks
  let drag = null;
  const ownerOf = (h, id) => (id ? h.bodies.find((b) => b.id === id) : h);
  const viewerCb = {
    onPick(o) {
      const h = hull();
      if (S.placeMode) {
        if (o.kind !== "surface") return;
        const found = allPieces().find((p) => p.id === S.placeMode); if (!found) return setPlaceMode(null);
        const piece = G.scalePiece(found, S.pieceScale * (found.starter ? G.templateScale(h) : 1));
        const f = build().faces[o.face];
        edit(() => { const r = G.placePiece(h, piece, o.point, f ? f.n : [0, 0, 1], o.alt ? { single: true } : { tris: build().tris }); pickItems(asSel(r.parts.concat(r.bodies))); });
        if (["parts", "bodies"].includes(S.tab)) { // show it: the tab of what was placed
          if (!picked().some((x) => x.kind === (S.tab === "bodies" ? "body" : "part"))) S.tab = S.sel.kind === "body" ? "bodies" : "parts";
          renderEditor();
        }
        toast(`Placed ${piece.name}. Click again for another, Esc to stop.`);
        return;
      }
      if (S.pinMode) {
        if (o.kind !== "surface") return;
        const a = S.sel.kind === "arc" && h.arcs.find((x) => x.id === S.sel.id);
        if (!a) return setPinMode(false);
        edit(() => { const pin = G.newPin(a.id, o.point); h.pins.push(pin); if (o.alt) G.setFollow(h, [pin.id], false); });
        return;
      }
      if (o.more) { // adding: parts and bodies only; a miss leaves the selection be
        const it = o.part ? { kind: "part", id: o.part } : o.body ? { kind: "body", id: o.body } : null; if (!it) return;
        if (!["parts", "bodies", "symmetry"].includes(S.tab)) S.tab = it.kind === "body" ? "bodies" : "parts";
        return toggleItem(it);
      }
      S.anchor = o.part || o.body || null;
      if (o.kind === "station") { S.sel = { kind: "station", id: o.id, owner: o.owner }; S.target = o.owner; S.tab = "hull"; }
      else if (o.kind === "stpt") { S.sel = { kind: "stpt", id: o.id, owner: o.owner, i: o.i, side: o.side }; S.target = o.owner; S.tab = "hull"; }
      else if (o.kind === "hardpoint") { S.sel = { kind: "hardpoint", id: o.id }; S.tab = S.tab === "arcs" ? "arcs" : "hardpoints"; if (S.tab === "arcs") { const hp = build().hardpoints.find((x) => x.name === o.id); if (hp) S.sel = { kind: "arc", id: hp.arcId }; } }
      else if (o.kind === "surface" && o.part) { S.sel = { kind: "part", id: o.part }; if (S.tab !== "symmetry") S.tab = "parts"; }
      else if (o.kind === "surface" && o.body) { S.sel = { kind: "body", id: o.body }; if (S.tab !== "symmetry") S.tab = "bodies"; }
      else S.sel = {};
      renderEditor(); drawView(); if (S.heat) computeHeat();
    },
    onDragStart(t) {
      const h = hull();
      drag = { snap: snapshot(), held: build(), t, pos: S.viewer.gizmo.object ? [S.viewer.gizmo.object.position.x, S.viewer.gizmo.object.position.z, S.viewer.gizmo.object.position.y] : null, h0: G.clone(h), pose: S.viewer.gizmoPose() };
      if (ITEM.has(t.kind)) { const ids = pickedIds(); drag.ids = new Set(G.withMates(h, ids.includes(t.id) ? ids : [t.id]).map((x) => x.id)); }
    },
    onDrag(t, p, g) { // g: the gizmo's pose (viewer.gizmoPose), for a turn or a scale
      if (!drag) return;
      const h = hull(), h0 = drag.h0, st = Object.assign({}, G.STYLE_NEUTRAL, h.style || {});
      let d = G.sub(p, drag.pos);
      if (t.kind === "plane") {
        const pl = G.symmetryOf(h).planes.find((x) => x.id === t.id); if (!pl) return;
        if (g && g.mode === "rotate") { const n = [g.R[0][0], g.R[1][0], g.R[2][0]]; pl.pitch = G.tidy((Math.asin(Math.max(-1, Math.min(1, n[2]))) * 180) / Math.PI, 1); if (Math.hypot(n[0], n[1]) > 1e-3) pl.yaw = G.tidy((Math.atan2(n[1], n[0]) * 180) / Math.PI, 1); pl.offset = G.tidy(G.dot(G.planeNormal(pl), p)); }
        else pl.offset = Math.round(G.dot(G.planeNormal(pl), p)) + 0;
      } else if (t.kind === "station") {
        const o = ownerOf(h, t.owner), o0 = ownerOf(h0, t.owner);
        const s = o.stations.find((x) => x.id === t.id), s0 = o0.stations.find((x) => x.id === t.id); if (!s) return;
        // the drag into the owner's frame (a body's rotation), then out of the style's scales
        let dl = d;
        if (t.owner) dl = G.matApply(G.matT(G.Axes.rotatorToMatrix(o.rot || {})), d);
        const dx = dl[0] / (st.length || 1), dz = dl[2] / (st.height || 1);
        s.x = Math.round(s0.x + dx); s.z = Math.round(s0.z + dz);
        if (S.soft.on) {
          o.stations.forEach((q, i) => {
            if (q === s) return;
            const q0 = o0.stations[i], dist = Math.abs(q0.x - s0.x) / Math.max(1, S.soft.radius);
            if (dist >= 1) { q.x = q0.x; q.z = q0.z; return; }
            const w = (1 - dist * dist) ** 2;
            q.x = Math.round(q0.x + dx * w); q.z = Math.round(q0.z + dz * w);
          });
        }
      } else if (t.kind === "stpt") {
        const o = ownerOf(h, t.owner), s = o.stations.find((x) => x.id === t.id); if (!s || s.shape !== "custom") return;
        const ring = G.stationRings(h).find((r) => r.id === t.id);
        if (!ring) return;
        // world -> the owner's frame -> profile coordinates of the effective station
        let q = p;
        if (ring.rot) q = G.add([0, 0, 0], G.matApply(G.matT(ring.rot), G.sub(p, ring.origin)));
        const pc = G.profileCoords(ring.station, q, t.side, !!ring.asymmetric);
        const arr = t.side > 0 ? s.pts : (s.ptsPort || (s.ptsPort = G.clone(s.pts)));
        arr[t.i] = pc;
      } else if (ITEM.has(t.kind) && g && g.mode !== "translate") { // turned or scaled, about the gizmo
        const was = new Map(G.itemsOf(h0).map((x) => [x.id, x])), at = drag.pose, own = G.itemsOf(h).filter((x) => drag.ids.has(x.id) && was.has(x.id));
        const R = G.matMul(g.R, G.matT(at.R)); let k = g.k.map((v, i) => v / (at.k[i] || 1));
        if (own.length > 1) { const f = k.reduce((a, b) => (Math.abs(b - 1) > Math.abs(a - 1) ? b : a), 1); k = [f, f, f]; } // several keep their shapes: every handle scales them evenly
        for (const x of own) { if (g.mode === "rotate") G.turnItem(h, x, was.get(x.id), R, at.p); else G.stretchItem(h, x, was.get(x.id), k, at.R, at.p, h0.engines); }
      } else if (ITEM.has(t.kind)) { // everything selected, with whatever is grouped with it
        // near a plane it follows, what's dragged snaps onto it
        let snapped = false;
        const sy = G.symmetryOf(h), x0 = sy.snap !== false && G.itemsOf(h0).find((x) => x.id === t.id);
        if (x0 && x0.kind !== "strut") for (const pl of G.planesFor(h, t.id)) {
          const n = G.planeNormal(pl), off = G.planeDist(pl, G.add(drag.pos, d));
          if (Math.abs(off) < 12 * G.unitOf(h) && Math.abs(G.dot(d, n)) > 1) { d = G.sub(d, G.mul(n, off)); snapped = true; }
        }
        const r = snapped ? G.tidy : Math.round, ds = [r(d[0] / (st.length || 1)), r(d[1] / (st.beam || 1)), r(d[2] / (st.height || 1))], was = new Map(G.itemsOf(h0).map((x) => [x.id, x]));
        for (const x of G.itemsOf(h)) if (drag.ids.has(x.id) && was.has(x.id)) G.moveItem(x, was.get(x.id), ds);
      }
      // live: rebuild just this hull's mesh, once a frame, keep the gizmo; its hardpoints are placed again at the end
      S.buildKeys.delete(h.id); drag.live = h;
      S.viewer.dragging = true;
      quickDraw();
    },
    onDragEnd() {
      if (!drag) return;
      S.undo.push(drag.snap); S.redo = []; drag = null;
      setDirty(true); rebuild();
    },
    isLocked(layer) { return !!(S.viewer && S.viewer.opts.locked[layer]); },
  };
  let qd = null;
  function quickDraw() { if (qd) return; qd = requestAnimationFrame(() => { qd = null; if (!S.viewer) return; if (drag && drag.live) { S.builds.set(drag.live.id, buildHull(drag.live, drag.held)); drag.live = null; } S.viewer.ctx = viewCtx(); S.viewer.show(hull(), build(), selShown(), null, true); }); }

  // ------------------------------------------------------------------ files
  async function save(as) {
    if (S.ab) toggleAB();
    for (const x of S.P.hulls) { G.pruneSkips(x); G.pruneMeshes(x); } // models nothing uses any more (a deleted part's)
    const r = await window.native.saveFile({ path: as ? null : S.path, defaultName: (hull()?.name || "hulls") + ".dehull", data: G.save(S.P) });
    if (!r) return false;
    if (r.error) { toast(r.error, true); return false; }
    S.path = r; setDirty(false); toast("Saved " + r.split(/[\\/]/).pop());
    return true;
  }
  async function open() {
    if (S.dirty && !(await ask("Discard unsaved changes?", "Discard"))) return;
    const r = await window.native.openFile();
    if (!r) return;
    if (r.error) return toast(r.error, true);
    if (r.bytes) return openGLB(r);
    loadText(r.text, r.path);
  }
  function loadText(text, p) {
    let P;
    try { P = G.load(text); } catch (e) { return toast(e.message, true); }
    S.P = P; S.path = p; S.hullId = S.P.hulls[0]?.id; S.sel = {}; S.undo = []; S.redo = []; S.target = null; S.ab = null;
    setDirty(false); rebuild(); setTimeout(() => S.viewer && S.viewer.view("persp"), 0);
  }
  // A GLB this tool exported carries its hull: add it to the project (or start one with it).
  function openGLB(r) {
    let got;
    try { got = G.fromGLB(r.bytes); } catch (e) { return toast("Not a GLB: " + e.message, true); }
    if (!got) return importDialog("newHull", r); // a model from elsewhere (Blender): build a new hull on it
    edit(() => {
      const h = got.hull;
      const same = S.P.hulls.find((x) => x.id === h.id);
      if (same) { h.id = G.newId("hull"); h.name = G.uniqueName(S.P, h.name); }
      h.exportPath = r.path;
      S.P.hulls.push(h); S.hullId = h.id; S.sel = {};
    });
    toast(`Added ${got.hull.name} from ${r.name}.` + (JSON.stringify(got.settings) !== JSON.stringify(S.P.settings) ? " It was solved with other settings; this project's apply." : ""));
    setTimeout(() => S.viewer && S.viewer.view("persp"), 0);
  }
  async function newProject() {
    if (S.dirty && !(await ask("Discard unsaved changes?", "Discard"))) return;
    S.P = G.fullScaleProject(); S.path = null; S.hullId = S.P.hulls[0].id; S.sel = {}; S.undo = []; S.redo = []; S.target = null; S.ab = null;
    setDirty(false); rebuild(); setTimeout(() => S.viewer && S.viewer.view("persp"), 0);
  }
  // ------------------------------------------------------------------ export
  // One dialog: the file (a GLB that holds everything, and optionally the sockets as JSON) and the Ship Designer
  // (add or update this hull's ship in a .deships, the GLB as its model).
  function readyBuild() {
    const h = hull(), b = build();
    if (!b || b.error) { toast("The hull doesn't build: " + (b && b.error), true); return null; }
    const errs = G.validate(S.P, S.builds).filter((x) => x.level === "error" && x.hull === h.id);
    if (errs.length) { toast(errs[0].msg, true); return null; }
    return { h, b };
  }
  async function writeGLB(h, b, p, withSockets) {
    const glb = G.toGLB(h, b, S.P.settings);
    const sockets = withSockets ? JSON.stringify(G.sidecar(h, b, S.P.settings), null, 2) : null;
    const r = await window.native.exportHull({ path: p, ask: !p, name: G.safeName(h.name), glb, sockets });
    if (r && r.error) { toast(r.error, true); return null; }
    if (r && h.exportPath !== r.glb) edit(() => { h.exportPath = r.glb; }, { noUndo: true, keepEditor: true });
    return r;
  }
  async function exportDialog() {
    if (S.ab) toggleAB();
    const rb = readyBuild(); if (!rb) return;
    const { h, b } = rb;
    const sdo = Object.assign({ deships: S.P.settings.lastDeships || "", ship: G.safeName(h.name), open: true, sidecar: false }, h.shipDesigner || {});
    const glbPath = h.exportPath || (await window.native.defaultExportPath(G.safeName(h.name)));
    const info = await window.native.sdInfo(S.P.settings.designerDir || null);
    const probs = b.problems.length;
    modal(`<h3>Export ${esc(h.name)}</h3>
      <p class="muted">${b.tris.length} triangles · ${b.hardpoints.length} hardpoint sockets${(b.engines || []).length ? ` + ${b.engines.length} engine socket${b.engines.length > 1 ? "s" : ""}` : ""}${probs ? ` · <span style="color:#f3d27a">⚠ ${probs} arc${probs > 1 ? "s" : ""} not fully placed</span>` : ""}</p>
      <div class="group"><h4><span>File</span></h4></div>
      <div class="f"><label>GLB</label><span class="asset"><input id="exGlb" type="text" value="${esc(glbPath)}"><button class="mini" id="exGlbPick">Browse…</button></span></div>
      <div class="f"><label>Sockets JSON</label><label class="muted"><input type="checkbox" id="exSide" ${sdo.sidecar ? "checked" : ""}> also write <code>${esc(G.safeName(h.name))}.sockets.json</code> beside it</label></div>
      <div class="hint">The GLB holds everything: the mesh, a locator (empty) on every socket carrying its game socket, the ship's Sockets, WeaponHardpoints and bounds, each socket's arc, and the hull itself (<i>Open</i> reads a hull back from it).</div>
      <div class="row"><button class="primary" id="exFile">Export file</button></div>
      <div class="group" style="margin-top:18px"><h4><span>Ship Designer</span></h4></div>
      <div class="f"><label>Project (.deships)</label><span class="asset"><input id="exDs" type="text" value="${esc(sdo.deships)}" placeholder="Pick or make a .deships"><button class="mini" id="exDsPick">Browse…</button><button class="mini" id="exDsNew">New…</button></span></div>
      <div class="f"><label>Ship</label><input id="exShip" type="text" value="${esc(sdo.ship)}"></div>
      <div class="f"><label>Afterwards</label><label class="muted"><input type="checkbox" id="exOpen" ${sdo.open ? "checked" : ""}> open the project in the Ship Designer</label></div>
      <div class="hint">Writes the GLB above, then adds this hull's ship to the project, or updates it if it's there: its model (the GLB, in place), sockets, hardpoints (weapons already chosen on a socket are kept; sockets you added by hand stay), mesh bounds and engine socket. The project is backed up to <code>.deships.bak</code> first. Close the project in the Ship Designer before exporting into it, or it keeps its own copy.</div>
      <div class="hint">Ship Designer: ${info && !info.error ? `<code>${esc(info.exe || info.dir)}</code>` : `<span style="color:#f3d27a">not found next to this tool</span>`} <button class="link" id="exSdDir">${info && !info.error ? "change…" : "pick its folder…"}</button></div>
      <div class="btns"><button data-close>Cancel</button><button class="primary" id="exSd">Export to Ship Designer</button></div>`);
    const val = (id) => $(id).value.trim();
    const remember = () => edit(() => { h.shipDesigner = { deships: val("#exDs"), ship: val("#exShip"), open: $("#exOpen").checked, sidecar: $("#exSide").checked }; if (val("#exDs")) S.P.settings.lastDeships = val("#exDs"); }, { noUndo: true, keepEditor: true });
    $("#exGlbPick").onclick = async () => { const p = await window.native.pickPath({ save: true, title: "Export hull (GLB)", defaultPath: val("#exGlb"), filters: [{ name: "glTF binary", extensions: ["glb"] }] }); if (p) $("#exGlb").value = p; };
    $("#exDsPick").onclick = async () => { const p = await window.native.pickPath({ title: "Ship Designer project", defaultPath: val("#exDs") || undefined, filters: [{ name: "Ship Designer project", extensions: ["deships"] }] }); if (p) $("#exDs").value = p; };
    $("#exDsNew").onclick = async () => { const p = await window.native.pickPath({ save: true, title: "New Ship Designer project", defaultPath: val("#exDs") || "Ships.deships", filters: [{ name: "Ship Designer project", extensions: ["deships"] }] }); if (p) $("#exDs").value = p; };
    $("#exSdDir").onclick = async () => {
      const p = await window.native.pickPath({ title: "The Ship Designer's .exe (or its folder's model.js)", filters: [{ name: "Ship Designer", extensions: ["exe", "js"] }] });
      if (!p) return;
      const dir = p.replace(/[\\/][^\\/]+$/, "").replace(/[\\/]app[\\/]js$/i, "").replace(/[\\/]resources[\\/]app$/i, "");
      const r = await window.native.sdInfo(dir);
      if (!r || r.error) return toast("No Ship Designer there.", true);
      edit(() => { S.P.settings.designerDir = dir; }, { noUndo: true, keepEditor: true });
      closeModal(); exportDialog();
    };
    $("#exFile").onclick = async () => {
      remember();
      const r = await writeGLB(h, b, val("#exGlb") || null, $("#exSide").checked);
      if (!r) return;
      modal(`<h3>Exported ${esc(h.name)}</h3><ul><li><code>${esc(r.glb)}</code></li>${r.sockets ? `<li><code>${esc(r.sockets)}</code></li>` : ""}</ul>
        <p class="hint">The Hyperborea editor builds the .mesh when it imports the GLB.</p>
        <div class="btns"><button id="exShow">Show in folder</button><button data-close class="primary">OK</button></div>`);
      $("#exShow").onclick = () => window.native.showItem(r.glb);
    };
    $("#exSd").onclick = async () => {
      const ds = val("#exDs");
      if (!ds) return toast("Pick a .deships project (or New… for one).", true);
      if (!val("#exShip")) return toast("Name the ship.", true);
      remember();
      const r = await writeGLB(h, b, val("#exGlb") || null, $("#exSide").checked);
      if (!r) return;
      const res = await window.native.sdExport({ deships: ds, create: true, ship: val("#exShip"), hullId: h.id, hullName: h.name, glb: r.glb, data: G.shipData(h, b), unit: G.unitOf(h), open: $("#exOpen").checked, designerDir: S.P.settings.designerDir || null });
      if (!res || res.error) return toast((res && res.error) || "Export failed.", true);
      modal(`<h3>${res.created ? "Added" : "Updated"} ${esc(res.ship)} in the Ship Designer</h3>
        <ul><li>Project: <code>${esc(ds)}</code>${res.createdProject ? " (new)" : ` (backup: <code>.deships.bak</code>)`}</li>
        <li>Model: <code>${esc(r.glb)}</code></li>
        <li>${res.sockets} sockets written${res.keptSockets ? `, ${res.keptSockets} hand-made kept` : ""}; ${res.keptWeapons} hardpoint weapon${res.keptWeapons === 1 ? "" : "s"} kept${res.keptHardpoints ? `, ${res.keptHardpoints} other hardpoints kept` : ""}</li>
        <li>Its game file will be <code>${esc(res.file)}</code> when you export from the Ship Designer.</li></ul>
        ${res.scaled ? `<p class="hint">The hull is ×${+res.scaled.toPrecision(4)} since its last export, so the ship's collision box, engine mesh and hand-made sockets were scaled with it.</p>` : ""}
        ${res.openError ? `<p style="color:#f3d27a">${esc(res.openError)}</p>` : ""}
        <div class="btns"><button id="exShow">Show GLB</button><button data-close class="primary">OK</button></div>`);
      $("#exShow").onclick = () => window.native.showItem(r.glb);
    };
  }

  // ------------------------------------------------------------------ modal, toast
  function modal(html) { $("#modal").innerHTML = html; $("#modalBack").classList.remove("hidden"); $("#modal").querySelectorAll("[data-close]").forEach((b) => b.onclick = closeModal); }
  function closeModal() { $("#modalBack").classList.add("hidden"); }
  function ask(msg, ok) { return new Promise((res) => { modal(`<p>${esc(msg)}</p><div class="btns"><button id="mNo">Cancel</button><button id="mYes" class="primary">${esc(ok)}</button></div>`); $("#mNo").onclick = () => { closeModal(); res(false); }; $("#mYes").onclick = () => { closeModal(); res(true); }; }); }
  function confirmBox(msg, ok, fn) { ask(msg.replace(/<[^>]+>/g, ""), ok).then((y) => y && fn()); }
  let toastT = null;
  function toast(t, bad) { const el = $("#toast"); el.textContent = t; el.className = bad ? "bad" : ""; clearTimeout(toastT); toastT = setTimeout(() => el.classList.add("hidden"), bad ? 5000 : 2500); }
  function help() {
    modal(`<div class="help"><h3>Hull Blockout 0.2</h3>
      <p>Block out a low-poly hull, say where its guns must be able to fire, and the tool finds the spots and cuts square sockets for them. The export is the hull as a GLB with a locator (an empty) on every socket, for the Ship Designer and the Hyperborea editor; turrets and engines are separate models attached in post.</p>
      <h4>Shaping</h4><ol><li><b>Hull</b>: stations along the spine, bow first, each a profile (poly, box or custom) with width, height, top / bottom scale and pitch. <i>Follow spine</i> tilts every section square to a curved keel. Drag a station's handle in the view; with <i>Soft</i> on (S) its neighbours follow. Select a custom station and drag its points in the view or the profile box.</li>
      <li><b>Shape</b>: character knobs reshape the whole hull without touching the stations (Bake writes them in). <i>Variations</i> (V) makes alternatives; snapshots keep a shape to come back to (B flips to the selected one and back).</li>
      <li><b>Bodies</b>: pods, booms, prongs, nacelles, each a loft of its own, placed like parts.</li>
      <li><b>Parts</b>: boxes, wedges, plates, fins, curved fins, cylinders, struts, rings and arches; arrays repeat them; groups move together; layers hide or lock.</li>
      <li><b>Symmetry</b>: planes the whole hull follows: the centreline to begin with; add top / bottom, fore / aft or angled ones, and slide or turn them in the view. Anything off a plane gets a twin. Leave things out to have them on one side only, or make their twins real to change each side by itself.</li>
      <li><b>Library</b>: pieces to drop onto the hull: they snap to the surface and face out of it. Your own prefabs go here: select parts and bodies (Ctrl+click), then Ctrl+G.</li>
      <li><b>Reference</b>: an OBJ to trace over (a converted EVE hull, say); fit one station or the whole hull to it.</li>
      <li><b>Models</b>: GLB or glTF from Blender. <i>+ Model…</i> (Parts) imports parts; <i>Use a model…</i> (Hull) or <i>+ From model…</i> (the hull list) makes a model the main hull. Bow along Blender's +X, metres, matches this tool's own export. <i>Reload from file</i> picks up changes made in Blender.</li></ol>
      <p><b>Generate</b> (G, or <i>+ Generate…</i> under the hull list): whole hulls from a seed, by class, archetype (dagger, brick, needle, hammerhead, split prow, carrier, cathedral), length and detail, with the class's weapons. Keep the ones you like; they're ordinary hulls.</p>
      <h4>Weapons and engines</h4><ol><li><b>Arcs</b>: direction, spread, size class, type, count. Hardpoints follow every edit; <i>Heatmap</i> shows how much of the selected arc each spot sees. Pin a hardpoint to keep it where you want.</li>
      <li><b>Engines</b>: one or more, at the stern of the hull or of a body: EngineSocket, EngineSocket_02 ...</li>
      <li><b>Export</b> (Ctrl+E): one GLB holding everything, or straight into a Ship Designer project.</li></ol>
      <h4>Units</h4><p>Metres everywhere, here and in the Ship Designer: X forward, Y right (starboard), Z up; rotators in degrees. The files keep the game's own cm (1 m = 100). <i>Scale…</i> at the top of the panel makes the whole ship bigger or smaller, the same in every direction; <i>Dimensions</i> shows length, beam and height beside it, and <i>Compare</i> puts a Star Citizen ship's box next to it. The smallest ships are about 100 m long.</p>
      <h4>Keys</h4><p><kbd>Ctrl+Z</kbd> / <kbd>Ctrl+Y</kbd> undo, redo · <kbd>Ctrl+S</kbd> save · <kbd>Ctrl+O</kbd> open · <kbd>Ctrl+E</kbd> export · <kbd>Ctrl</kbd>+click add a part or body to the selection, or take it away · <kbd>Shift</kbd>+click select a run in a list · <kbd>Ctrl+A</kbd> all · <kbd>Ctrl+G</kbd> bundle the selection into a prefab · <kbd>Del</kbd> delete it · <kbd>Ctrl+D</kbd> duplicate it, or the hull with no part or body selected · <kbd>W</kbd> move, <kbd>E</kbd> rotate (<kbd>Shift</kbd> during the drag: snap off, or on), <kbd>R</kbd> scale with the gizmo · <kbd>1</kbd>–<kbd>6</kbd> views · <kbd>O</kbd> ortho · <kbd>S</kbd> soft selection · <kbd>V</kbd> variations · <kbd>G</kbd> generate · <kbd>B</kbd> snapshot A/B · <kbd>H</kbd> heatmap · <kbd>M</kbd> symmetry on or off · <kbd>F</kbd> frame · <kbd>Esc</kbd> stop pinning or placing, deselect</p>
      <div class="btns"><button data-close class="primary">Close</button></div></div>`);
  }


  // ------------------------------------------------------------------ start
  function wire() {
    const acts = { new: newProject, open, save: () => save(false), saveas: () => save(true), undo, redo, export: exportDialog, help };
    document.querySelectorAll("[data-act]").forEach((b) => b.onclick = () => acts[b.dataset.act]());
    document.addEventListener("keydown", (e) => {
      const typing = /INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName || "") && document.activeElement.type !== "range" && document.activeElement.type !== "checkbox";
      const k = e.key.toLowerCase();
      const modalOpen = !$("#modalBack").classList.contains("hidden");
      if (e.ctrlKey && k === "s") { e.preventDefault(); save(e.shiftKey); }
      else if (e.ctrlKey && k === "o") { e.preventDefault(); open(); }
      else if (e.ctrlKey && k === "e") { e.preventDefault(); exportDialog(); }
      else if (e.ctrlKey && k === "d") { e.preventDefault(); if (modalOpen) return; if (picked().length) duplicatePicked(); else duplicateHull(); }
      else if (e.ctrlKey && k === "g") { e.preventDefault(); if (!modalOpen) bundle(); }
      else if (e.ctrlKey && k === "a" && !typing && !modalOpen) { e.preventDefault(); selectAll(); }
      else if (e.ctrlKey && k === "z" && !typing) { e.preventDefault(); undo(); }
      else if (e.ctrlKey && k === "y" && !typing) { e.preventDefault(); redo(); }
      else if (k === "escape") { if (modalOpen) closeModal(); else if (S.placeMode) setPlaceMode(null); else if (S.pinMode) setPinMode(false); else if (!typing) { S.sel = {}; renderEditor(); drawView(); } }
      else if (typing || e.ctrlKey || e.altKey || modalOpen) return;
      else if (k === "delete") removePicked();
      else if (k === "w" || k === "e" || k === "r") setGizmo({ w: "move", e: "rotate", r: "scale" }[k]);
      else if (k === "h") { const t = $("#heatToggle"); t.checked = !t.checked; t.onchange({ target: t }); }
      else if (k === "f") S.viewer.view("persp");
      else if (k >= "1" && k <= "6") S.viewer.view(["persp", "top", "side", "front", "aft", "under"][+k - 1]);
      else if (k === "o") { S.viewer.setOrtho(!S.viewer.opts.ortho); renderTools(); }
      else if (k === "s") { S.soft.on = !S.soft.on; renderTools(); renderStatus(); }
      else if (k === "v") variationsDialog();
      else if (k === "g") generateDialog();
      else if (k === "b") toggleAB();
      else if (k === "m") toggleSymmetry();
    });
    $("#modalBack").addEventListener("pointerdown", (e) => { if (e.target.id === "modalBack") closeModal(); });
  }
  async function start() {
    wire();
    await loadLibrary();
    const arg = await window.native.argFile();
    let restored = false;
    if (arg) { loadText(arg.text, arg.path); restored = true; }
    else {
      try {
        const s = JSON.parse(localStorage.getItem(SESSION) || "null");
        if (s && s.text) { S.P = G.load(s.text); S.path = s.path; S.hullId = s.hullId; restored = true; setDirty(!!s.dirty); rebuild(); }
      } catch (e) { /* a bad session: start fresh */ }
    }
    if (!restored) { S.P = G.fullScaleProject(); S.hullId = S.P.hulls[0].id; setDirty(false); rebuild(); }
    const boot = () => {
      S.viewer = new window.HBViewer($("#vhost"), viewerCb);
      renderTools(); drawView(); S.viewer.view("persp");
    };
    if (window.HBViewer) boot(); else window.addEventListener("viewer-ready", boot, { once: true });
  }
  S.viewerReady = () => !!S.viewer;
  S.api = { picked, scaleDialog, edit, rebuild, renderEditor, drawView, toggleAB, variationsDialog, generateDialog, setPlaceMode, allPieces, importDialog, reloadMesh, tidyDialog };
  window.addEventListener("DOMContentLoaded", start);
})();
