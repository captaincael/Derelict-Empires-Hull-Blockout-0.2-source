# Reference test: difficulties

Building `Reference Test - Long Prow Battlecruiser.dehull` from one concept render
(`Images/Ship Sets/bb28ab47a5cdebd227d17f126a452d26.jpg`) with `make_longprow_battlecruiser.js`. Built by script on the
tool's own geometry code, not by hand in the UI, then opened and viewed in the app. So this covers what the tool can
express, and says little about how it feels to use.

## Bugs / wrong text (all three fixed since)
1. **Pitch was described backwards.** README, the Hull tab hint and a code comment said + leans a section's top forward.
   It leans aft; the text now says so. The geometry is unchanged.
2. **A main-hull engine ignored the stern's height.** Its Z was measured from zero, so on this hooked stern the engine box
   hung 25 m above the hull. It is now measured from the stern's middle, as a body's engine always was.
3. **False "stations cross" warning on a hollow nozzle.** A mouth folded back inside the hull round it no longer warns;
   real folds, and mouths that break out through the hull, still do.

## What the tool couldn't express directly
4. **No image reference.** Only an OBJ can be traced. Nearly all the effort went into recovering the picture's camera
   outside the tool, then comparing overlays. An image underlay with a matched camera would help most.
5. **No recesses.** The niches, window slots, roof wells and turret wells are sunk in the picture. Without booleans they
   became raised plates, or channels made of paired stations 1 unit apart (the prow roof), which cost triangles.
6. **No hollow or oval mouth part.** Rings are circular only (a loft folded back inside itself now works, see 3). The five mouths and the split wings are bodies yawed 90
   degrees with a C-shaped port side: it works, but nobody would find it.
7. **Profile points can't cross the centreline** (0..1 a side), so a one-sided opening can only be half the section deep.
   The wings' cavities are shallower than the picture's.
8. **No wing primitive.** Fins are single tapered blades: no curve in plan, no thickness profile, no split tip.
9. **No segmented hull.** The overlapping armour shells are five separate bodies set by hand along the spine. An "array
   along the spine" for bodies, taking its size from the hull, would do it.
10. **No material or glow regions**, so the red-lit mouths are plain grey.
11. **Engines always face aft** (socket rotation is fixed), so a forward or angled drive can't be marked.
12. **Pins must lie on the surface**, and a pin has no mirror twin: the two shoulder turrets needed an arc and a pin each,
    and a ray cast to find the height.

## Budget
3,500 triangles against 3,600 for a battlecruiser, with little of the picture's fine panelling. Bent and channelled
bodies use most of it, so more surface detail would have to come from textures.

## Guesses, because the picture doesn't show them
- **Which end is the bow.** The long prow is taken as forward (masts rake away from it). If the red mouths are engines, the
  ship runs the other way, and item 11 gets in the way.
- The stern face and its engine, the underside, and the size: 431 m, from the tool's battlecruiser range (350-480 m).
