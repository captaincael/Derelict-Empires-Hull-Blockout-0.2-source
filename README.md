# Derelict Empires Hull Blockout (source, v0.2)

Low-poly hull blockout tool for *Derelict Empires* ships, after the "Derelict Empire hull blockout tool" plan (Dec 11,
2026). Loosely modeled on FreeShip without the hydrostatics: one 3D viewport, the hull only, and hardpoints (square
sockets) placed from arcs of fire the designer defines. Turrets and engines are separate models attached in post.
Electron app; plain HTML/CSS/JS with no build step, like the Ship Designer, the Research Designer and the
Cartographer. three.js is vendored into `app/vendor` by `npm run vendor`.

## Run from source

    npm install
    npm run vendor
    npm start

## Build the Windows app

    npm run build-win
    npm run release                                 (that, zipped)
    npm run release -- --publish --notes notes.md   (and published on GitHub, where the Tool Manager installs it from:
                                                     bump the version in package.json, commit and push first)

The portable app goes to `dist/Derelict Empires Hull Blockout-win32-x64/`. The installed copy lives in
`Tools/Derelict-Empires-Hull-Blockout-0.2-win64/`, which `Derelict_Empires/HyBrazil/hull-blockout.hybrazil.json`
points the Hyperborea editor at (it opens `.dehull` files).

## Using it

- **Hulls** (left): a project (`.dehull`, one JSON file) holds a family of hulls; *Duplicate* (Ctrl+D) makes a
  variant with its own copy of everything.
- **Size**: everything shown or typed is in **metres**, here and in the Ship Designer (the files keep the game's cm).
  Length × beam × height is at the top of the panel and drawn beside the ship (*Dimensions*). **Scale…** makes the ship
  bigger or smaller, the same in every direction: type a length, beam, height or factor, or take a Star Citizen ship's
  length; for this hull or every hull in the project, with or without the project's socket sizes. *Compare* puts a Star
  Citizen ship's box (length × beam × height) beside it. The smallest ships are about 100 m: new hulls start at 136 m,
  generated classes run from 100 m (frigates) to 1.8 km (titans), and a hull well under 100 m gets a warning.
- **Hull**: spine and cross-sections, for the main hull or (the *Editing* list) any body. Stations loft in list
  order, bow first (▲ ▼ reorder them); each is a profile lofted to the next. A profile is `poly` (a regular polygon
  with a flat top), `box` (chamfered) or `custom` (drag the starboard points in the profile box, or select a point
  on the station in the view and drag it), with width, height, Z, Top / Bottom width scales and **pitch** (tilts
  the section; + leans its top aft). *Follow spine* pitches every section square to the keel, so a hooked prow
  lofts cleanly; a warning says when two rings cross (a hollow mouth, stations that
  start inside and come forward to the lip, is fine). *Symmetric* off lets a station move sideways (Y) and give the
  port side its own points. *Morph profiles* blends the stations between two. *Fit to reference* fits the selected
  station to the reference model. With *Soft* on (S), dragging a station moves its neighbours with a falloff.
- **Shape**: character knobs that reshape the whole hull without touching its stations: length, beam, height, bow
  sharpness, stern bluntness, hook (bow droop), arch, fullness (diamond to box), top and bottom pinch. They
  multiply what the stations say (parts, bodies and engines follow), so a knob back at its default undoes itself;
  *Bake* writes them in. *Variations* (V) makes 6 or 12 seeded alternatives by moving the unlocked knobs (and
  optionally the parts) within a range: *Use* or *Keep* (a new hull). *Snapshots* keep a shape; B flips between
  the selected one and the hull as it is.
- **Bodies**: lofted bodies beside the main hull, each with its own stations (pods, booms, prongs, nacelles),
  placed and rotated like parts. Each is its own closed shell. A station may move sideways (Y) and have its own port
  profile.
- **Parts**: boxes, superstructure blocks, wedges, plates, fins, curved fins (bent along an arc), sponsons,
  cylinders (cones, flared nozzles), struts (between two points), rings and arches. *Array* repeats a part along a
  line, round the hull's X axis, or along the top, side or bottom of the hull. An array along the surface can *Fit
  to the surface*: each copy is ray cast onto the real hull (and its bodies), at an angle round the spine (90 top, 0
  starboard, -90 bottom) and an offset, and turned to face out of it. *Conform to hull* (boxes, blocks, wedges,
  plates, fins, sponsons) morphs a part's underside onto the hull: each point of a grid over its bottom drops along
  the part's -Z until it meets the hull and sinks in a little, and the top follows, so plating hugs a curved hull.
  *Tidy…* sphere casts every part (and body) against the hull and each other: parts that cut into each other are
  merged into their union, one model part, and sanded (points welded, cracks closed, flat pieces joined into clean
  faces, hidden faces gone); parts that float (touching neither the hull nor anything attached to it) are moved onto
  the hull, or deleted when nothing is near. Big clusters (over 8 parts) and messy unions are left as they are; a
  merged part no longer conforms or resizes like the parts did (undo brings them back).
  Parts with the same *Group* move together; *Layer* (Structure, Detail, Greebles) lets the view hide or lock them
  (Shift+click a layer to lock). Separate closed shells, no booleans.
- **Gizmo**: *Move* (W), *Rotate* (E) and *Scale* (R), at the top of the view, for the selected parts and bodies. One
  alone turns and scales about its own place and axes (the middle handle scales it evenly); several, or a group, turn
  about their middle and scale evenly. A strut stretched one way keeps its thickness, a ring stays round, a line array
  turns and scales as one run (an array along the hull stays on the hull), and a body's engines are scaled with it.
  Stations and profile points only move. With *Snap* on (beside the buttons while rotating; 15° unless you change it)
  it turns in steps from the angle it's at; Shift, pressed during the drag, switches that for the moment.
- **Several at once**: Ctrl+click parts and bodies, in the view or the lists, adds or takes away; Shift+click takes a run
  in a list; Ctrl+A all (not hidden or locked layers). They move, duplicate (Ctrl+D), group and delete (Del) together.
- **Prefabs**: Ctrl+G bundles the selection (and what's grouped with it) into a prefab: a Library piece, also on the Parts
  and Bodies tabs. Each placed copy is a group of its own; changing one leaves the prefab and other copies alone. A mix of
  single and twinned things (a bridge and its pair of pods) stays a set and goes on the centreline.
- **Symmetry**: planes the whole hull follows, in place of a mirror switch on each thing. A hull starts with its
  centreline; add *Top / bottom*, *Fore / aft* or *Angled* ones (three at most, any yaw, pitch and offset; drag one in
  the view with Move or Rotate). Parts, bodies, engines and hardpoints off a plane get a twin; what is already its own
  mirror image stays single. Planes combine: two give four of a thing. M turns it all on or off, and *Planes* above the
  view shows them on every tab. For the selection: *Leave out* (one side only; listed under each plane, to put back),
  *Make twins real* (each side its own, to edit apart), *Flip* and *Move onto* the plane. *Join matching pairs* does the
  reverse for left-out pairs. Things lying across a plane, into their own twin, are named in a warning; dragged near a
  plane, they snap onto it. *Let the main hull's sides differ* frees the stations from the centreline. Only the
  centreline shapes the main hull's sections: other planes mirror what's on it.
- **Library**: pieces to drop onto any hull: they snap to the surface, face out of it, and follow the hull's
  symmetry (Alt: one side). Starter pieces, plus your own prefabs (Ctrl+G, or *→ Library* on a part or body), kept in
  `hull-blockout-library.json` in the app's user data, for every project. Sort your own into folders (*+ Folder*; drag pieces in, or pick a piece's *Folder*); the Parts and
  Bodies tabs show them by folder too. Deleting a folder keeps its pieces. Each has its picture in the list; pick one
  for a bigger one and its size.
- **Reference**: an OBJ to trace over (e.g. a converted EVE hull from `Pictures\Eveonline_model_ref`), shown as a
  ghost; EVE or game axes, scale, offset, yaw, flip. *Match this hull's length* lines it up; *Fit the main hull*
  replaces the stations with N cut from it (with profiles). Its cut shows in the profile box. Never exported.
- **Generate** (G, or *+ Generate…* under the hull list): whole hulls from a seed. Pick a class (it sets the length
  range, the weapons and the triangle target), an archetype (dagger, brick, needle, hammerhead, split prow, carrier,
  cathedral; *Any* picks one that suits the class), a length or none, and a detail level (how much of the class's
  triangle target goes into stations, parts and greebles). A page of 6 or 12 thumbnails, one per seed; *Keep* adds a
  hull, *Open* adds it and edits it. Each is ordinary stations, bodies, parts, engines and arcs, and the same settings
  and seed always give the same hull. Bodies and parts are seated by ray casts onto the hull (turned to its surface,
  sunk in a little); plating and other box-like parts conform to it, and plating runs as fitted arrays. Each greeble
  is sphere cast against what's already there and goes elsewhere rather than cut into it (a run of plating keeps its
  clear stretch); greebles get finer on bigger ships. With *tidy* on, what still floats is moved onto the hull and
  what still clips (a bridge sunk into its superstructure) is merged and sanded.
- **Models** (GLB or glTF, e.g. from Blender): *+ Model…* in Parts imports a file's objects as **mesh parts** (one
  each, grouped, or merged into one), each where it was in Blender; they move, rotate, stretch (Size), array,
  layer and go to the Library like any part. *Use a model…* in the Hull tab (or *+ From model…* under the hull list,
  or *Open* on any GLB that isn't one of ours) makes a model the **main hull** in place of the lofted stations, which
  are kept (*Back to stations* / *Back to the model*); Length, Beam, Height, Hook and Arch still reshape it. On
  import: the axis the bow faces (Blender +X matches this tool's own export; -Y is Blender's Front view), units
  (metres: 1 unit = 100 cm) and a scale. Points are welded and flat neighbouring triangles merged into polygons, so a
  flat panel is one face a flush socket can be cut into. Models live in the project (and the exported GLB);
  *Reload from file* reads the file again after a change in Blender, keeping placement and stretch. A mesh with
  holes is flagged (open edges): close it for the solver to see it as solid. Draco / meshopt compressed files are
  refused: export with compression off.
- **Arcs**: as before. An arc left out of the symmetry has its hardpoints placed one by one, not in mirrored pairs.
- **Engines**: one or more, each at the stern of the main hull or of a body, offset in Y and Z from the stern's
  middle; the symmetry gives one off a plane its twin (through a fore / aft plane, facing the other way).
  Sockets `EngineSocket` (the ShipClass's `EngineSocketName`), then `EngineSocket_02`, `_03` ...
- **Hardpoints**, **Settings**: as before; Settings adds a triangle target per hull class (*Class* in the Hull tab).
  The header and status bar show triangles against it (amber over, red over twice) and the shell count.
- **View**: 1–6 views, O orthographic, looks (shaded, clay, silhouette, tint), layers, hardpoint overlay on or off,
  reference on or off, and a screenshot button.

Files from 0.1 (format 1) open as they were: stations are put bow first and the engine becomes the engines list;
they save as format 4. Format 2 files open with their engines where they were (a main hull engine's Z is now measured
from the stern, not from zero); and format 3's mirror
switches become the centreline plane, with what had no mirror left out of it, so hulls look the same. Older builds of
the tool can't open format 4.

### How hardpoints are placed

Every edit re-solves (a few ms to tens of ms):

1. **Candidates**: points on every face on a grid (*Sample step*), plus the centreline.
   On a large hull the step widens, and past 6,000 candidates they're thinned evenly, so a capital ship solves in
   seconds (a titan at 40 cm would have millions).
2. **Facing**: a candidate's face must be within *Max tilt* of the arc's centre.
3. **Coverage**: rays from the turret pivot (*Turret height* above the socket) across the arc (*Ray step*),
   weighted by cos(pitch); the share not blocked by the hull, its parts, platforms already placed, and (optionally)
   other hardpoints' turret volumes (a sphere of *Turret radius*).
4. **Constraints**: spacing between socket rims, the engine box, socket depth (the hull must be thick enough
   under a flush socket).
5. **Symmetry**: a hardpoint on a plane its arc follows is its own mirror; one off it is placed with its twins, or not
   at all (for an arc on the centreline, e.g. Dorsal, the twin counts toward the arc; for a sided arc, e.g. Port, the
   twin is on the mirrored arc, named Starboard, and Count is per side). A twin goes to the matching spot, or through
   planes the hull isn't the same about, to the nearest face there. A pin has its twins too, unless it's left out.
6. **Order**: pins first, then arcs by priority, then size; each hardpoint takes the best spot left.

The socket is **flush** (the face inset and extruded inward: a square hole with walls and a floor, no booleans)
when a face is flat enough (*Flatness*) and big enough for the socket plus its rim; otherwise a **platform**
(a barbette block, sunk into the hull) is raised under it, at a small *Platform penalty* in the score.
Parts and bodies overlap, so a socket never goes where another shell covers the face, and a pocket deeper than the
part it's on carries on into the hull beneath: every shell it passes through is opened, and stays closed as a solid.

A socket's frame: Z out of the hull, X toward the arc's centre (in the socket's plane), Y = Z × X; written as an
Unreal rotator like the game's sockets. Names are `<Arc>_<Type><NN>` (e.g. `DorsalTurret_Ballistic01`), so the
Ship Designer's name-vs-type check agrees.

## Export (Ctrl+E)

One dialog, two ways out.

**File**: one GLB that holds everything, and optionally a `<Name>.sockets.json` beside it.

| In the GLB | What |
|---|---|
| mesh | one mesh (primitives *Hull* and *Socket*, flat normals) |
| socket nodes | a child node (an empty) per socket and `EngineSocket`, its transform the socket's; `extras.de_socket` is the game's `MeshSocket` (Name, Location cm, Rotation), `extras.de_hardpoint` the type, size, side, mount, coverage and arc |
| `extras.de_ship` (file level) | what a `DE::ShipClass` needs: `Sockets`, `WeaponHardpoints`, `MeshBoundsOrigin` / `Extent`, `EngineSocketName`, and each socket's arc |
| `extras.de_hull_blockout` | the hull itself and the settings it was solved with: **Open** reads a hull back from the GLB |

The default place is `Content/assets/Meshes/Ship_Meshes/<Name>/` in the Hyperborea project next to the tool; the
hull remembers where it last exported. glTF is metres, Y up: game (X, Y, Z) cm -> glTF (X, Z, Y) / 100, the same
mapping as the Ship Designer, which reads a glTF model at scale 100 (a file unit of 1 m) with no rotation, so the hull lands in place.

**Ship Designer**: writes the GLB, then adds this hull's ship to a `.deships` project (an existing one, or *New…*),
or updates it if it's already there (found by the hull it came from, else by name), and can open the project in
the Ship Designer. The ship is made with the Ship Designer's own model code (`shipdesigner.js` loads its
`app/js/model.js` and `schema.js` from the installed copy next to this tool, else its source), so every other field
is at the designer's defaults in the game's key order. Written: `Sockets` (the blockout's replace the ones it wrote
last time; hand-made sockets stay, and if the hull was scaled since the last export they, the collision box and the
engine mesh are scaled with it), `WeaponHardpoints` (a weapon already chosen on a socket is kept), `Mesh`
(`<glb name>.mesh`), the mesh bounds (and the collision box, for a new ship only), `Pawn.EngineSocketName`, and the
model (the GLB at scale 100). The project is backed up to `.deships.bak` first. Close the project in the Ship
Designer before exporting into it, or it keeps its own copy. Then pick weapons there and *Export to game*.

## Layout

| File | What it does |
|---|---|
| `main.js` | Electron main process: window, file dialogs, export (GLB + sidecar), the `.dehull` passed by the editor |
| `shipdesigner.js` | Export to the Ship Designer: find it, add / update the ship in a `.deships`, launch it |
| `preload.js` | Safe bridge (`window.native`) |
| `app/js/scale.js` | cm to metres, the dimension lines, the Star Citizen sizes. The same file in both tools: change both |
| `app/js/geom.js` | Everything without a DOM: project model, loft, parts, model import (glTF reader, weld, flat-face merge), ray casting, solver, heatmap, socket cutting, GLB |
| `app/js/viewer.js` | three.js viewport: mesh, edges, stations, gizmo, locators, arc fans, heat dots |
| `app/js/app.js` | Controller: hull list, tabs, profile editor, undo, files, export |
| `test/geom.js` | Core tests (`npm test`): triangulation, closed shells, solver rules, socket frames, GLB, model import, generated hulls |
| `test/shipdesigner.js` | Ship Designer export (`npm test`): new project, update keeping weapons and hand-made sockets, no data errors |
| `test/gltf-fixture.js` | Writes small GLB / glTF files the way Blender's exporter does, for the import tests |
| `test/ui.js` | Drives the real app with Playwright (borrowed from the Research Designer's node_modules), exports to a temp folder |
| `test/symmetry.js` | The Symmetry tab in the real app: planes, leaving out, making real, flipping, pairs |
| `test/gizmo.js` | Drags the gizmo in the real app: move, rotate, scale, one thing or several, undo |
| `test/make_icon.js` | Draws `icon.png` / `icon.ico` |

Stored units and axes are the game's (Unreal's): cm, degrees; X forward, Y right, Z up. The app shows metres.
