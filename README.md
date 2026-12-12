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
  lift, drag and moment, the pressure along the chord, and the lift curve and drag polar. Sliders
  turn a shape and set the stream speed, and an angle sweep runs the simulation at one angle
  after another and plots lift and drag against angle, beside the theory for a wing section.
  Where there is a graphics card the simulation runs on it, which makes the finer grids practical
  (up to 2048 by 1024 cells) and the finest possible at all (4096 by 2048).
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
drag. See `crates/solvers/tests`. The graphics-card engine is checked against the processor one
(`scripts/flow-gpu-check.cjs`): the same tunnels marched by both agree to a few parts in a million
after 300 steps and give the same forces, and the steady benchmark comes out the same on both
(drag coefficient 5.6965 and 5.6964). That holds on a software stand-in for a card, on an NVIDIA
card and on Intel integrated graphics alike. Whole studies run to their averages on both engines
agree too: for a cylinder, drag within 0.1 % and shedding frequency within 0.01 %; for the wing
example, lift within 3 % and drag within 1 %.

A finer grid is what a graphics card buys. The Reynolds number a grid resolves goes with the
square of its fineness, so against "Fine" (640 cells along the tunnel) "Extra" (1280) resolves
four times the Reynolds number and "Max" (2048) ten times. A run is held to a pace that is easy to
watch, the stream crossing the tunnel in about five seconds, unless "Fast" is on. With it on, a
laptop's RTX 5070 Ti takes the wing example from rest to the end of its averaging in 2 seconds at
"Fine", 30 seconds at "Extra" and two minutes at "Max"; the processor alone needs about four
minutes, forty minutes and three hours (see "Graphics card" for the figures).

"Ultra" (4096 cells along the tunnel, 41 times the Reynolds number of "Fine") runs on a graphics
card only: the processor is not offered it, and the study says so. It is fine enough to run the
wing example at its real Reynolds number of 685 000 with no thickening of the fluid, and at zero
angle gave a lift coefficient of 0.24 and a drag coefficient of 0.013 part-way through its
averaging. It is slow even on the RTX: about four minutes to settle and, at the rate measured,
close to half an hour for a whole run (the run was not carried to its end).

An angle sweep (under a shape's forces) turns the shape through a range of angles in the open
study, runs each flat out to the end of its averaging, and puts the shape back. Eleven angles of
the wing example at "Fine" take 26 seconds on the RTX. The sweep is simulated at the Reynolds
number the grid resolves, so at coarser detail a wing section shows more drag and an earlier,
softer stall than the theory curve drawn beside it, which in turn shows no stall at all.

The fluid is treated as incompressible, in the simulation and in the airfoil theory alike. That
holds for liquids and for gases up to about Mach 0.3 (100 m/s in air); past that the study warns
that real forces will differ, and nothing here shows shock waves.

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

The flow simulation is the exception to the JSON round trip: it keeps its state between frames.
It has two engines that march the same scheme. On the processor it is the Rust solver as
WebAssembly (with SIMD), in the desktop app as well, at about 70 million cell updates a second on
one core; the interface reads its velocity and pressure fields as views of its memory. On a
graphics card it is a WebGPU compute shader (`app/src/tools/flow/gpu.ts`) that updates every cell
at once: the Rust code still lays the tunnel out, and only the forces, the smoke markers and the
coloured picture come back from the card each frame. The card is used when WebGPU offers one
(WebView2 on Windows does; the WebKit view on Linux does not) and the processor otherwise, or if
the card fails part-way. The status bar says which is running, and clicking it there switches.
A CAD model is held the same way: the solver reads the file, welds it, and hands back its corners
and triangles for the 3D view; half a million triangles read in under two seconds and cut in a
few milliseconds.

STEP, IGES and BREP files are read by OpenCascade through
[occt-import-js](https://github.com/kovacsv/occt-import-js) (LGPL-2.1), which is shipped unmodified
as its own 7.6 MB WebAssembly file and loaded in a background worker only when such a file is
opened.

## Running it

Needs Node 22 or later, pnpm 10 and Rust with the WebAssembly target (`rustup target add wasm32-unknown-unknown`).
On Windows, Rust also needs the Visual Studio C++ Build Tools ("Desktop development with C++").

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

End-to-end checks, with the dev server running. They drive a browser through Playwright, which is
not among the project's dependencies: install it where Node will find it (`npm install playwright`
in a folder named in `NODE_PATH`, then `npx playwright install chromium`).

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

## Graphics card

The 2D flow tool runs on the graphics card through WebGPU, and the 3D views draw through WebGL.
On a laptop with two graphics cards the app asks for the fast one: the WebView is started with
`--force_high_performance_gpu` (see `app/src-tauri/tauri.conf.json`), because Chromium on Windows
ignores a page's own request for the high-performance card. This was checked on a laptop with an
RTX 5070 Ti and Intel integrated graphics (Windows 11, WebView2 158): with the switch the app runs
on the NVIDIA card, without it on the Intel one, and nothing else needed setting. The flow tool's
status bar names the make of the card in use ("On the NVIDIA graphics card"); WebView2 tells a
page the make and not the model. Should it name the integrated one on some other machine, the
things to try are Windows' Settings > System > Display > Graphics set to "High performance" for
the app, or the driver's control panel; neither was needed, so neither has been tried. Keeping
the fast card at work costs battery (it draws about 130 W flat out); click the status bar entry
to move the simulation back to the processor.

Measured in the desktop app on that laptop, on the worked example "Wing section in a wind tunnel"
with "Fast" on (cell updates are steps times the cells of the grid):

| Detail | Grid        | Card, steps a second | Card, cell updates a second | Processor, steps a second | Processor, cell updates a second |
| ------ | ----------- | -------------------: | --------------------------: | ------------------------: | -------------------------------: |
| Draft  | 256 × 128   |              132 000 |                 4.3 billion |                     3 000 |                       98 million |
| Normal | 400 × 200   |              110 000 |                 8.8 billion |                     1 370 |                      110 million |
| Fine   | 640 × 320   |               57 700 |                11.8 billion |                       480 |                       98 million |
| Extra  | 1280 × 640  |                6 830 |                 5.6 billion |                        86 |                       71 million |
| Max    | 2048 × 1024 |                2 540 |                 5.3 billion |                        32 |                       67 million |
| Ultra  | 4096 × 2048 |                  380 |                 3.2 billion |                         – |                                – |

With "Fast" off a run is held to the watching pace (853, 1 333, 2 133, 4 267 and 6 827 steps a
second from Draft to Max). The card holds it up to Extra and at Max runs flat out; the processor
holds it at Draft and Normal. The integrated Intel card manages 33 800, 5 000, 1 780, 390 and 110
steps a second flat out: from Normal up about four times the processor, and a twentieth to a
thirtieth of the RTX. At Max the simulation takes about 220 MB of the card's memory. At Ultra its
buffers come to about 0.8 GB (by their sizes; not measured), the card does fewer cell updates a
second than at Max, and the odd frame is late (up to 48 ms where the others take 6): the picture
read back with each lot is 33 MB there, which is the likely cause and has not been looked into.
Ultra has not been tried on the Intel card.

Two things in how the card is fed matter for these figures (`FlowRunner.feed` in
`app/src/tools/flow/runner.ts`). The card is handed two lots of steps at a time and the next is
sent the moment results come in, not at the next frame; with one lot at a time it stood idle for
more than half the time at Extra and Max. And a lot is sized so that its steps fill about a
frame, leaving out what the lot costs whatever its size (the picture, the smoke, fetching the
answer); counting that in pinned a slow card on a fine grid at one step a lot. The picture of the
flow is coloured on the card and read back with each lot; that costs 3 % of the speed at Extra and
8 % at Max, and the window keeps drawing every frame throughout, on either card.

`node scripts/flow-gpu-check.cjs` marches the same tunnels on both engines and compares them, runs
the flow tool on the card, and with `BENCH=1` repeats the cylinder benchmark there. It starts
Chromium with WebGPU switched on. Playwright's own headless Chromium only ever gets a software
stand-in, even on a machine with a graphics card: that gives the same numbers slowly, so run this
way the script checks correctness and says nothing about speed. To run it on a real card, use an
installed browser: `TBX_BROWSER=msedge TBX_ARGS=--force_high_performance_gpu` (or
`--force_low_power_gpu` for the integrated card). It passes all three ways. Losing the card is
tested by destroying the device part-way through a run; what a real loss does (the machine
sleeping, the charger pulled, the window dragged to another display) has not been tried.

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
