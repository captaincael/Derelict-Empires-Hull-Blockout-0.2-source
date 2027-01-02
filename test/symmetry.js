// The Symmetry tab, driving the real app. node test/symmetry.js [out dir for screenshots]
const path = require("path"), fs = require("fs"), os = require("os");
let pw; try { pw = require("playwright"); } catch (e) { pw = require(path.join(__dirname, "../../Derelict-Empires-Research-Designer-source/node_modules/playwright")); }
const profile = fs.mkdtempSync(path.join(os.tmpdir(), "hb-sym-")), out = process.argv[2] || profile; fs.mkdirSync(out, { recursive: true });
let fails = 0; const ok = (c, m) => { if (!c) fails++; console.log(c ? "ok  " : "FAIL", m); };
(async () => {
  const app = await pw._electron.launch({ executablePath: require("electron"), args: [path.join(__dirname, "..")], env: Object.assign({}, process.env, { HB_USER_DATA: profile }) });
  try {
    const page = await app.firstWindow(), errors = []; page.on("console", (m) => m.type() === "error" && errors.push(m.text())); page.on("pageerror", (e) => errors.push(e.message));
    page.setDefaultTimeout(8000);
    await page.setViewportSize({ width: 1600, height: 940 }); await page.waitForFunction(() => window.HB && window.HB.viewerReady(), null, { timeout: 15000 });
    const ev = (f, x) => page.evaluate(f, x), key = (k) => page.keyboard.press(k), shot = async (n) => { await page.waitForTimeout(400); await page.screenshot({ path: path.join(out, n + ".png") }); };
    const tab = (t) => page.click(`.tabs button:has-text("${t}")`), sym = () => ev(() => window.HB.P.hulls[0].symmetry);
    const shells = (i) => ev((i) => { const h = window.HB.P.hulls[0]; return new Set(window.Geom.buildFaces(h).filter((f) => f.part === h.parts[i].id).map((f) => f.copy + ":" + f.image)).size; }, i);
    await ev(() => { const G = window.Geom; window.HB.api.edit(() => { const h = window.HB.P.hulls[0], box = (name, Y) => Object.assign(G.newPart("box", { X: 0, Y, Z: 1800 }), { name, size: { X: 700, Y: 700, Z: 900 } }); h.parts = [box("Port box", -1600), box("Tower", 0)]; h.bodies = []; }); });
    await tab("Symmetry"); ok(await page.locator("[data-plane]").count() === 1 && await shells(0) === 2 && await shells(1) === 1, "a hull starts with its centreline; a part off it has a twin, one on it none"); await shot("sym-1-centreline");
    await page.click('[data-addpl="level"]'); ok(await page.locator("[data-plane]").count() === 2 && await shells(0) === 4, "a top / bottom plane makes it four");
    await page.click('[data-addpl="mid"]'); ok(await shells(0) === 8 && await page.locator("[data-addpl]:disabled").count() === 4, "a third, eight, and no more planes than that"); await shot("sym-2-planes");
    // the plane in the view
    const drag = (mode) => ev((mode) => { const v = window.HB.viewer; if (v.setGizmoMode) v.setGizmoMode(mode); else v.gizmoMode = mode; const t = v.dragTarget; if (!t) return null; const o = v.gizmo.object; v.cb.onDragStart(t); o.position.x += 500; v.cb.onDrag(t, [o.position.x, o.position.z, o.position.y]); v.cb.onDragEnd(t); return t.kind; }, mode);
    const o0 = (await sym()).planes[2].offset, kind = await drag("move"), o1 = (await sym()).planes[2].offset; ok(kind === "plane" && Math.abs(o1 - o0 - 500) < 2, `dragged, a plane slides (${kind} ${o0} -> ${o1})`);
    await key("Control+z"); ok(Math.abs((await sym()).planes[2].offset - o0) < 1e-6, "in one undo step");
    await page.click("#plDel"); ok((await sym()).planes.length === 2, "deleted"); await page.locator("[data-plane]").nth(1).click(); await page.click("#plDel"); ok((await sym()).planes.length === 1, "and the other");
    // on / off
    await key("m"); ok(await shells(0) === 1 && (await sym()).on === false, "M turns it all off"); await key("m"); ok(await shells(0) === 2, "and on");
    // the selection, here and from the Parts tab
    await tab("Parts"); ok(await page.locator("text=Mirror").count() === 0, "no Mirror switch on the Parts tab"); await page.locator("[data-part]").nth(0).click(); await shot("sym-3-part"); await page.locator("[data-tosym]").first().click();
    ok(await page.locator("#sySel").count() === 1, "a part's Symmetry button brings it here, still selected"); await shot("sym-4-selection");
    await page.click("#sySel [data-follow]"); ok(await shells(0) === 1 && await page.locator("[data-back]").count() === 1, "left out, and listed"); await page.click("[data-back]"); ok(await shells(0) === 2, "put back from the list");
    await page.click("#syFlip"); ok(await ev(() => window.HB.P.hulls[0].parts[0].pos.Y) === 1600, "flipped"); await key("Control+z");
    await page.locator("#syReal").click(); ok(await ev(() => window.HB.P.hulls[0].parts.length) === 3 && await shells(0) === 1, "its twin made real"); await shot("sym-5-real");
    await page.click("#plPairs"); ok(await ev(() => window.HB.P.hulls[0].parts.length) === 2, "and joined again");
    // the main hull's sides
    await page.click("#plHull"); ok(await ev(() => window.Geom.hullFree(window.HB.P.hulls[0])), "the main hull's sides may differ"); await tab("Hull"); await page.locator("#hullSym").first().scrollIntoViewIfNeeded(); await shot("sym-6-hull"); await page.click("#hullSym"); await page.click("[data-back]"); ok(!await ev(() => window.Geom.hullFree(window.HB.P.hulls[0])), "or be the same again");
    for (const t of ["Arcs", "Engines", "Bodies"]) { await tab(t); await page.waitForTimeout(150); ok(await page.locator('label:text-is("Mirror")').count() === 0, `no Mirror switch on ${t}`); } await shot("sym-7-bodies");
    ok(!errors.length, "no console errors" + (errors.length ? ": " + errors.slice(0, 3).join(" | ") : ""));
  } catch (e) { fails++; console.log("FAIL", e.message.slice(0, 600)); }
  await Promise.race([app.evaluate(({ app: x }) => x.exit(0)).catch(() => {}), new Promise((r) => setTimeout(r, 3000))]); // (not close: it would ask about unsaved changes)
  console.log(fails ? fails + " failed" : "all passed"); process.exit(fails ? 1 : 0);
})();
