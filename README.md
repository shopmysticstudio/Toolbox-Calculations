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
- **Output**: every tool exports an A4 drawing sheet (SVG or PNG) and prints a report (save as PDF
  from the print dialog). The gearbox adds a parts list (CSV) and animation (WebM); the pipe network
  adds a results table (CSV).
- Metric and inch units; number fields accept typed units such as `1.5 in` or `2 kN`.

The ratings are simplified engineering checks for early sizing, not certified code calculations.
Bearing load ratings are typical catalogue values.

## Layout

```
packages/core   Calculation code with no UI: units, materials, sections, beam solver, rods,
                gear geometry and rating, bearings, gearbox solver. Tested with vitest.
crates/solvers  Numerical solvers in Rust, for the tools that simulate: a sparse linear solver and
                the pipe network solver. Tested with cargo.
app             The interface (React, TypeScript, Vite).
app/src-tauri   Desktop shell. Links the Rust solvers in and runs them natively.
scripts         Playwright scripts that drive the running app end to end.
mockups         The three style drafts the look was chosen from.
```

Everything inside `packages/core` and `crates/solvers` works in SI units; conversion happens at the
input fields.

The simulation solvers are written in Rust and take and return JSON. The desktop app calls them
natively through a Tauri command, off the window's thread. In a browser the same crate runs as
WebAssembly (`app/public/solvers.wasm`, about 230 kB, fetched the first time a tool needs it). The
bridge is `app/src/solver/index.ts`. The closed-form calculations (beams, rods, gears) stay in
TypeScript: they take well under a millisecond and need no round trip.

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

Cross-sections from imported CAD (STEP, STL, DXF), and 2D flow around shapes.
