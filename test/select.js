// Several parts and bodies at once, and prefabs, driving the real app with a library of its own.
// node test/select.js [out dir for screenshots]
const path = require("path"), fs = require("fs"), os = require("os");
let pw; try { pw = require("playwright"); } catch (e) { pw = require(path.join(__dirname, "../../Derelict-Empires-Research-Designer-source/node_modules/playwright")); }
const profile = fs.mkdtempSync(path.join(os.tmpdir(), "hb-select-")), out = process.argv[2] || profile; fs.mkdirSync(out, { recursive: true });
let fails = 0; const ok = (c, m) => { if (!c) fails++; console.log(c ? "ok  " : "FAIL", m); };
(async () => {
  const app = await pw._electron.launch({ executablePath: require("electron"), args: [path.join(__dirname, "..")], env: Object.assign({}, process.env, { HB_USER_DATA: profile }) });
  try {
    const page = await app.firstWindow(), errors = []; page.on("console", (m) => m.type() === "error" && errors.push(m.text())); page.on("pageerror", (e) => errors.push(e.message));
    await page.setViewportSize({ width: 1600, height: 940 }); await page.waitForFunction(() => window.HB && window.HB.viewerReady(), null, { timeout: 15000 });
    const ev = (f, x) => page.evaluate(f, x), key = (k) => page.keyboard.press(k), shot = async (n) => { await page.waitForTimeout(300); await page.screenshot({ path: path.join(out, n + ".png") }); };
    const tab = (t) => page.click(`.tabs button:has-text("${t}")`), S = () => ev(() => window.HB.api.picked().length), count = () => ev(() => { const h = window.HB.P.hulls.find((x) => x.id === window.HB.hullId); return [h.parts.length, h.bodies.length]; }), ctrl = { modifiers: ["Control"] };
    // four boxes standing on the hull and a mirrored pod beside it
    await ev(() => { const G = window.Geom; window.HB.api.edit(() => { const h = window.HB.P.hulls[0]; h.parts = [0, 1, 2, 3].map((i) => Object.assign(G.newPart("box", { X: 2000 - i * 1500, Y: 0, Z: 1800 }), { name: "Box" + i, size: { X: 700, Y: 700, Z: 900 } })); h.bodies = [G.scaleBody(G.newBody("pod", { X: 0, Y: 300, Z: 0 }), G.templateScale(h))]; }); window.HB.viewer.set("arcs", false); window.HB.viewer.view("persp"); });
    await tab("Parts"); const row = (i) => page.locator("[data-part]").nth(i);
    await row(0).click(); await row(2).click(ctrl); ok(await S() === 2, "Ctrl+click adds a part"); await row(2).click(ctrl); ok(await S() === 1, "and takes it away");
    await row(0).click(); await row(2).click({ modifiers: ["Shift"] }); ok(await S() === 3, "Shift+click takes the run"); await key("Control+a"); ok(await S() === 4, "Ctrl+A takes them all"); await key("Escape"); ok(await S() === 0, "Esc lets go");
    // in the view: a part, then a pod, with the real mouse, at a spot where that part or pod is what's seen
    const aim = (kind, id) => ev(([kind, id]) => { const v = window.HB.viewer, r = v.renderer.domElement.getBoundingClientRect(), pick = v.cb.onPick; let got = null, at = null; v.scene.updateMatrixWorld(true); v.cb.onPick = (o) => { got = o; };
      for (let y = 0.15; y < 0.85 && !at; y += 0.015) for (let x = 0.15; x < 0.85; x += 0.015) { const c = { clientX: r.left + x * r.width, clientY: r.top + y * r.height, ctrlKey: true }; got = null; v.click(c); if (got && got[kind] === id) { at = [c.clientX, c.clientY]; break; } } v.cb.onPick = pick; return at; }, [kind, id]);
    const ids = await ev(() => { const h = window.HB.P.hulls[0]; return [h.parts[1].id, h.bodies[0].id]; }); await page.waitForTimeout(300); const p0 = await aim("part", ids[0]), p1 = await aim("body", ids[1]), cc = async (p) => { await page.keyboard.down("Control"); await page.mouse.click(...p); await page.keyboard.up("Control"); };
    await cc(p0); await cc(p1); ok(await S() === 2 && await ev(() => new Set(window.HB.api.picked().map((x) => x.kind)).size === 2), "Ctrl+click in the view takes a part and a body"); await cc(p1); ok(await S() === 1, "and takes one away, though the gizmo is on it"); await cc(p1); await shot("40-two");
    // dragged together, one undo
    const mv = await ev(() => { const v = window.HB.viewer, t = v.dragTarget, h = window.HB.P.hulls[0], at = () => [h.parts[1].pos.X, h.bodies[0].pos.X, h.parts[0].pos.X], a = at(), o = v.gizmo.object; v.cb.onDragStart(t); o.position.x += 300; v.cb.onDrag(t, [o.position.x, o.position.z, o.position.y]); v.cb.onDragEnd(t); return at().map((x, i) => x - a[i]); }); ok(mv.join() === "300,300,0", "they're dragged together (" + mv + ")"); await key("Control+z"); ok(await S() === 2, "undo keeps the selection");
    // bundle
    await key("Control+g"); await page.fill("#pcName", "Bridge and pods"); await key("Enter"); await page.waitForTimeout(200); const pc = await ev(() => window.HB.library[0]); ok(pc && pc.name === "Bridge and pods" && pc.parts.length === 1 && pc.bodies.length === 1 && pc.symmetric, "Ctrl+G bundles them");
    const lib = path.join(profile, "hull-blockout-library.json"); ok(fs.existsSync(lib) && JSON.parse(fs.readFileSync(lib, "utf8")).pieces.length === 1, "kept in the library file"); ok(await ev(() => { const h = window.HB.P.hulls[0]; return h.parts[1].group === "Bridge and pods" && h.bodies[0].group === h.parts[1].group; }), "and what it was made of is a group"); await shot("41-prefab");
    // place it on a new hull with a click
    await page.click('[data-l="new"]'); await tab("Parts"); await page.click("[data-place]"); await ev(() => window.HB.viewer.view("top")); await page.waitForTimeout(400); const c0 = await count(), bx = await page.locator("#vhost canvas").boundingBox(); await page.mouse.click(bx.x + bx.width / 2, bx.y + bx.height / 2 + 6); await page.waitForTimeout(300); const c1 = await count(); ok(c1[0] === c0[0] + 1 && c1[1] === c0[1] + 1 && await S() === 2, "a click on another hull puts it there, selected");
    ok(await ev(() => { const h = window.HB.P.hulls.find((x) => x.id === window.HB.hullId), p = h.parts.at(-1), b = h.bodies.at(-1); return Math.abs(p.pos.Y) < 1 && !p.mirror && b.mirror && Math.abs(b.pos.Y) > 100; }), "on the centreline, a pod each side"); await key("Escape"); await ev(() => window.HB.viewer.view("persp")); await shot("42-placed");
    const hulls = await ev(() => window.HB.P.hulls.length); await key("Control+d"); const c2 = await count(); ok(c2[0] === c1[0] + 1 && c2[1] === c1[1] + 1 && await ev(() => window.HB.P.hulls.length) === hulls, "Ctrl+D duplicates the selection, not the hull"); await key("Delete"); ok((await count()).join() === c1.join(), "Del deletes it");
    await key("Escape"); await key("Control+d"); ok(await ev(() => window.HB.P.hulls.length) === hulls + 1, "with nothing selected Ctrl+D duplicates the hull");
    await tab("Library"); await page.click("[data-pren]"); await page.fill("#pcName", "Renamed"); await key("Enter"); ok(await ev(() => window.HB.library[0].name) === "Renamed", "a prefab is renamed"); await shot("43-library"); await page.click("[data-pdel]"); ok(await ev(() => window.HB.library.length) === 0, "and deleted"); ok(!errors.length, "no errors in the page " + errors.join(" | "));
  } catch (e) { fails++; console.log("FAIL", e.message); } finally { await Promise.race([app.evaluate(({ app: x }) => x.exit(0)).catch(() => {}), new Promise((r) => setTimeout(r, 3000))]); }
  console.log(fails ? fails + " failed" : "all passed", "->", out); process.exit(fails ? 1 : 0);
})();
