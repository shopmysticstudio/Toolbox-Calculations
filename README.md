# Toolbox Calculations

An app for engineers to set a problem up as a drawing, calculate it, and take the figures away.
It is a Windows desktop app (Tauri); during development it also runs in a browser.

## What it does today

- **Projects**: calculations live in a project with folders. Each calculation has notes and a
  version history; rewinding to a version first saves where you are. A project exports as one
  `.tbxproj` file or as a zip holding the calculation file, notes and drawing sheet of every item.
- **Beams**: supports (pin, roller, fixed, spring), point loads, distributed loads and moments on a
  beam of any standard section. Reactions, shear, moment and deflection diagrams, stress and
  deflection checks.
- **Rods, columns and shafts**: tension and compression, Euler and Johnson buckling with end
  fixings, torsion, combined stress and a Goodman fatigue check.
- **Gearboxes**: stepped shafts, spur and helical gears with ISO 54 modules, and ball, roller,
  tapered and thrust bearings, placed to scale on a section view. Shafts snap to the centre distance
  at which their gears mesh. Checks tooth bending and pitting, bearing life, and shaft fatigue and
  deflection. The end view shows true involute teeth turning in mesh, and a 3D view shows the
  whole train turning; both record to video.
- **Pipe networks**: tanks, pressure points, junctions, pipes, pumps and valves drawn as a side view
  (height is elevation) or a plan. Solves the flow in every pipe and the pressure at every point,
  with Darcy–Weisbach friction, fitting losses, pump curves, check valves and closed valves. Checks
  velocity, lowest pressure, where each pump sits on its curve and its suction head. Pipes are
  coloured by velocity or pressure and the flow is shown moving.
- **2D flow**: a wind or water tunnel seen from the side. Place cylinders, blocks and NACA wing
  sections, draw an outline corner by corner or in one stroke, or import one (airfoil `.dat`,
  lists of points, SVG, DXF). The flow is simulated as you watch and shown as speed, pressure or
  vorticity with smoke lines; lift, drag, their coefficients and the vortex shedding frequency
  are averaged for each shape. Wing sections also get airfoil theory at the real Reynolds number:
  lift, drag and moment, the pressure along the chord, and the lift curve and drag polar.
- **CAD sections**: open a model (STEP, IGES, STL, OBJ, 3MF) and cut it with a plane you drag
  along any axis or tilt, or open a drawing of a section (DXF, SVG). The cut is drawn hatched with
  its centroid, principal axes and shear centre, and gives area, second moments, elastic and
  plastic section moduli, radii of gyration, the torsion constant, and mass and stiffness per
  length in the chosen material. Parts of an assembly can be hidden. The whole model gives
  volume, surface area, mass, centre of mass and moments of inertia. A section can be handed
  straight to a new beam or rod.
- **Output**: every tool exports an A4 drawing sheet (SVG or PNG) and prints a report (save as PDF
  from the print dialog). The gearbox adds a parts list (CSV) and animation (WebM); the pipe network
  adds a results table (CSV); 2D flow adds a picture and a video of the flow and the forces over
  time (CSV); CAD sections add the outline (DXF, SVG), the properties (CSV) and a picture of the
  model.
- Metric and inch units; number fields accept typed units such as `1.5 in` or `2 kN`.

The ratings are simplified engineering checks for early sizing, not certified code calculations.
Bearing load ratings are typical catalogue values.

### What the flow simulation can and cannot say

The simulation is two-dimensional and the forces are per unit of span. A grid resolves the layer
of slowed fluid on a body only up to a Reynolds number of about 1.5 times the square of the
body's length in cells (15 000 for a wing 100 cells long). Above that the simulation runs at that
Reynolds number instead of the real one, and says so beside the results. Blunt shapes (cylinders,
plates, blocks) change little with Reynolds number, so their drag and shedding frequency carry
over; streamlined shapes show more drag and stall earlier than they would in the real stream.
For wing sections the airfoil theory beside the simulation is the figure to use: it runs at the
real Reynolds number, for attached flow.

The solver is checked against the Schäfer–Turek channel benchmarks (steady: drag within 2.1 %;
shedding at Reynolds 100: peak drag within 2.1 %, peak lift within 1 %, frequency within 1.1 %),
and the airfoil theory against thin-airfoil lift, flat-plate boundary layers and measured section
drag. See `crates/solvers/tests`.

### What a CAD section can and cannot say

A model is held as flat triangles: STL, OBJ and 3MF files already are, and STEP and IGES solids
are faceted on the way in (to within 1/2000 of the model's size). Round sections therefore come
out very slightly under their true area and stiffness. STL and OBJ files do not say what unit
they are in; the tool assumes millimetres and shows the model's size so a wrong guess is plain.
A section needs closed outlines, so a plane lying exactly along a face, or through a gap in a
surface that is not a closed solid, leaves pieces out, and the tool says how many. Where the
plane cuts several separate pieces, bending properties treat them as one section and the torsion
constant is the sum of the pieces.

Second moments are exact integrals over the outline. The torsion constant and shear centre come
from Saint-Venant's warping function, solved by boundary elements on the outline, and are
checked against closed forms for squares, rectangles, triangles, ellipses, tubes, thin strips,
channels and multi-cell boxes. See `crates/solvers/tests/torsion.rs` and `mesh.rs`.

Models are kept in the app's own storage, not inside the calculation, and are written into
project (`.tbxproj`) and calculation (`.tbx`) files so that these open elsewhere with their models.

## Layout

```
packages/core   Calculation code with no UI: units, materials, sections, beam solver, rods,
                gear geometry and rating, bearings, gearbox solver, outlines (NACA sections,
                airfoil, SVG and DXF readers), tunnel set-up, properties of cut sections.
                Tested with vitest.
crates/solvers  Numerical solvers in Rust, for the tools that simulate: a sparse linear solver,
                the pipe network solver, the 2D flow solver (lattice Boltzmann), airfoil
                theory (panel method with boundary layers), the triangle-mesh reader and
                slicer, and torsion of any section (boundary elements). Tested with cargo.
app             The interface (React, TypeScript, Vite).
app/src-tauri   Desktop shell. Links the Rust solvers in and runs them natively.
scripts         Playwright scripts that drive the running app end to end.
mockups         The three style drafts the look was chosen from.
```

Everything inside `packages/core` and `crates/solvers` works in SI units; conversion happens at the
input fields.

The simulation solvers are written in Rust and take and return JSON. The desktop app calls them
natively through a Tauri command, off the window's thread. In a browser the same crate runs as
WebAssembly (`app/public/solvers.wasm`, about 420 kB, fetched the first time a tool needs it). The
bridge is `app/src/solver/index.ts`. The closed-form calculations (beams, rods, gears) stay in
TypeScript: they take well under a millisecond and need no round trip.

The flow simulation is the exception to the JSON round trip: it keeps its state between frames
and hands the interface its velocity and pressure fields as views of its own memory, so it runs
as WebAssembly (with SIMD) in the desktop app as well, at about 70 million cell updates a second.
A CAD model is held the same way: the solver reads the file, welds it, and hands back its corners
and triangles for the 3D view; half a million triangles read in under two seconds and cut in a
few milliseconds.

STEP, IGES and BREP files are read by OpenCascade through
[occt-import-js](https://github.com/kovacsv/occt-import-js) (LGPL-2.1), which is shipped unmodified
as its own 7.6 MB WebAssembly file and loaded in a background worker only when such a file is
opened.

## Running it

Needs Node 22, pnpm 10 and Rust with the WebAssembly target (`rustup target add wasm32-unknown-unknown`).

```bash
pnpm install
```

Build the solvers for the browser (again after changing anything in `crates/solvers`):

```bash
pnpm solvers
```

```bash
pnpm dev
```

Then open http://localhost:5173.

```bash
pnpm test
```

```bash
pnpm test:solvers
```

```bash
pnpm typecheck
```

End-to-end checks, with the dev server running:

```bash
node scripts/beam-e2e.cjs
```

```bash
node scripts/project-e2e.cjs
```

```bash
node scripts/gearbox-e2e.cjs
```

```bash
node scripts/rod-e2e.cjs
```

```bash
node scripts/gb-3d.cjs
```

```bash
node scripts/pipes-e2e.cjs
```

```bash
node scripts/flow-e2e.cjs
```

```bash
node scripts/section-e2e.cjs
```

The scripts use the dev server by default. To test a production build instead, run
`pnpm --filter @tbx/app preview --port 4173` and set `TBX_URL=http://localhost:4173/`.
`node scripts/perf.cjs` reports load time and the work done per drag step on that build.

## Windows app

On Windows:

```bash
pnpm desktop:build
```

The installer is written to `app/src-tauri/target/release/bundle/nsis/` and the plain exe to
`app/src-tauri/target/release/toolbox-calculations.exe`. The exe uses the WebView2 runtime that
ships with Windows 10 and 11.

The GitHub workflow in `.github/workflows/build.yml` runs the tests and builds both files on every
push to `main`; download them from the run's artifacts.

## Planned

Nothing is queued at the moment.
