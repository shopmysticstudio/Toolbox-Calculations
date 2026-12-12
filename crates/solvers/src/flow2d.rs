//! Two-dimensional flow around bodies in a wind tunnel, by the lattice Boltzmann method.
//!
//! D2Q9 lattice, single relaxation time with a Smagorinsky sub-grid viscosity so the scheme
//! stays stable when the grid is too coarse for the Reynolds number. Bodies are polygons; the
//! wall sits where the polygon is, not on the cell edges (Bouzidi's interpolated bounce-back),
//! and the force on each body comes from the momentum the fluid hands to it at the wall.
//!
//! What keeps it standing, from tests on plates, cylinders and wedges filling a fifth of the
//! tunnel: an inlet speed of 0.07 or less holds at any viscosity; 0.1 does not, because the
//! flow squeezing past a sharp edge then runs at more than half the speed of sound. The
//! caller picks the inlet speed, lower still when the bodies block more of the tunnel.
//!
//! Everything here is in lattice units: cell size 1, time step 1, density about 1.
//! Cell (i, j) has its centre at (i + 0.5, j + 0.5). Flow enters at the left.

use serde::Deserialize;

const CX: [i32; 9] = [0, 1, 0, -1, 0, 1, -1, -1, 1];
const CY: [i32; 9] = [0, 0, 1, 0, -1, 1, 1, -1, -1];
const W: [f32; 9] = [4.0 / 9.0, 1.0 / 9.0, 1.0 / 9.0, 1.0 / 9.0, 1.0 / 9.0, 1.0 / 36.0, 1.0 / 36.0, 1.0 / 36.0, 1.0 / 36.0];
const OPP: [usize; 9] = [0, 3, 4, 1, 2, 7, 8, 5, 6];
/// The direction with its y component reversed, for a slip wall
const MIRROR: [usize; 9] = [0, 1, 4, 3, 2, 8, 7, 6, 5];

#[derive(Deserialize, Clone, Copy, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum Walls {
    /// Top and bottom let the flow slide: an open stream
    Slip,
    /// Top and bottom are solid walls
    NoSlip,
}

#[derive(Deserialize, Clone, Copy, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum Profile {
    Uniform,
    /// Fully developed channel flow; `speed` is the mean
    Parabolic,
}

/// How each cell relaxes toward equilibrium
#[derive(Deserialize, Clone, Copy, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum Collision {
    /// One relaxation rate for everything: the textbook scheme, accurate but fragile
    Bgk,
    /// Drops the part of a cell's state that carries no stress before relaxing it
    Regularized,
    /// Relaxes the stress at the physical rate and picks the rate for everything else so the
    /// cell's entropy does not fall (Karlin, Bösch and Chikatamarla). Holds together on grids
    /// far too coarse for the Reynolds number.
    Entropic,
}

#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Body {
    /// Closed outline, any winding
    pub points: Vec<[f64; 2]>,
}

fn default_cs() -> f32 {
    0.14
}
fn default_ramp() -> u32 {
    1200
}
fn default_walls() -> Walls {
    Walls::Slip
}
fn default_profile() -> Profile {
    Profile::Uniform
}
fn default_collision() -> Collision {
    Collision::Bgk
}
fn yes() -> bool {
    true
}

#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Config {
    pub nx: usize,
    pub ny: usize,
    /// Inlet speed, cells per step. Keep at or below 0.07.
    pub speed: f32,
    /// Kinematic viscosity, cells² per step
    pub viscosity: f32,
    #[serde(default = "default_cs")]
    pub smagorinsky: f32,
    #[serde(default = "default_walls")]
    pub walls: Walls,
    #[serde(default = "default_profile")]
    pub profile: Profile,
    /// Steps over which the inlet speed is brought up from rest
    #[serde(default = "default_ramp")]
    pub ramp_steps: u32,
    /// Thicken the fluid near the outlet so vortices leave quietly
    #[serde(default = "yes")]
    pub sponge: bool,
    #[serde(default = "default_collision")]
    pub collision: Collision,
    #[serde(default)]
    pub bodies: Vec<Body>,
}

/// A lattice link from a fluid cell into a body
struct Link {
    dir: u8,
    body: u8,
    /// Fraction of the link that lies in the fluid
    q: f32,
}

/// Where the bodies sit on the grid: which cells they fill, and where each lattice link from
/// a fluid cell meets a body's outline. Built once for a run, by whichever engine marches it.
pub struct Geometry {
    pub nx: usize,
    pub ny: usize,
    /// 0 for fluid, otherwise the body number plus one
    pub solid: Vec<u8>,
    /// Cells inside each body
    pub body_cells: Vec<u32>,
    /// 0 interior fluid, 1 fluid next to something, 2 solid
    kind: Vec<u8>,
    /// Runs of interior cells along a row: first cell, length
    spans: Vec<(u32, u32)>,
    /// Fluid cells next to a wall, a body or the edge of the grid
    edge_cells: Vec<u32>,
    /// For each edge cell, where its wall links start in `links`; one extra entry at the end
    edge_links: Vec<u32>,
    links: Vec<Link>,
}

pub struct Sim {
    pub nx: usize,
    pub ny: usize,
    n: usize,
    f: Vec<f32>,
    g: Vec<f32>,
    pub rho: Vec<f32>,
    pub ux: Vec<f32>,
    pub uy: Vec<f32>,
    /// 0 for fluid, otherwise the body number plus one
    pub solid: Vec<u8>,
    /// 0 interior fluid, 1 fluid next to something, 2 solid
    kind: Vec<u8>,
    /// Runs of interior cells along a row: first cell, length
    spans: Vec<(u32, u32)>,
    /// Fluid cells next to a wall, a body or the edge of the grid
    edge_cells: Vec<u32>,
    /// For each edge cell, where its wall links start in `links`; one extra entry at the end
    edge_links: Vec<u32>,
    links: Vec<Link>,
    tau_col: Vec<f32>,
    cs_term: f32,
    collision: Collision,
    speed: f32,
    walls: Walls,
    profile: Profile,
    ramp_steps: u32,
    pub steps: u64,
    pub diverged: bool,
    /// Force on each body during the last step: x, y
    pub force: Vec<[f64; 2]>,
    /// Mean force on each body over the last `run` call
    pub force_mean: Vec<[f64; 2]>,
    /// Cells inside each body
    pub body_cells: Vec<u32>,
}

fn inside(poly: &[[f64; 2]], x: f64, y: f64) -> bool {
    let mut hit = false;
    let mut j = poly.len() - 1;
    for i in 0..poly.len() {
        let (xi, yi, xj, yj) = (poly[i][0], poly[i][1], poly[j][0], poly[j][1]);
        if (yi > y) != (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi {
            hit = !hit;
        }
        j = i;
    }
    hit
}

/// How far along the step from `p` by `d` the outline is first crossed, as a fraction of the step.
fn first_crossing(poly: &[[f64; 2]], p: [f64; 2], d: [f64; 2]) -> Option<f64> {
    let mut best: Option<f64> = None;
    let mut j = poly.len() - 1;
    for i in 0..poly.len() {
        let a = poly[j];
        let e = [poly[i][0] - a[0], poly[i][1] - a[1]];
        let den = d[0] * e[1] - d[1] * e[0];
        if den.abs() > 1e-14 {
            let t = ((a[0] - p[0]) * e[1] - (a[1] - p[1]) * e[0]) / den;
            let s = ((a[0] - p[0]) * d[1] - (a[1] - p[1]) * d[0]) / den;
            if t > 0.0 && t <= 1.0 && (-1e-9..=1.0 + 1e-9).contains(&s) && best.map_or(true, |b| t < b) {
                best = Some(t);
            }
        }
        j = i;
    }
    best
}

#[inline(always)]
fn equilibrium(rho: f32, ux: f32, uy: f32) -> [f32; 9] {
    let usq = 1.5 * (ux * ux + uy * uy);
    let mut out = [0.0; 9];
    for q in 0..9 {
        let cu = CX[q] as f32 * ux + CY[q] as f32 * uy;
        out[q] = W[q] * rho * (1.0 + 3.0 * cu + 4.5 * cu * cu - usq);
    }
    out
}

/// Collide one cell. `M` picks the scheme: 0 single rate, 1 regularised, 2 entropic.
/// Returns what the cell sends out, and its density and velocity.
#[inline(always)]
fn relax<const M: u8>(fi: [f32; 9], tau0: f32, cs_term: f32) -> ([f32; 9], f32, f32, f32) {
    let rho = fi[0] + fi[1] + fi[2] + fi[3] + fi[4] + fi[5] + fi[6] + fi[7] + fi[8];
    let inv = 1.0 / rho;
    let ux = (fi[1] + fi[5] + fi[8] - fi[3] - fi[6] - fi[7]) * inv;
    let uy = (fi[2] + fi[5] + fi[6] - fi[4] - fi[7] - fi[8]) * inv;
    let eq = equilibrium(rho, ux, uy);
    let mut neq = [0.0f32; 9];
    for q in 0..9 {
        neq[q] = fi[q] - eq[q];
    }
    // the stress the cell carries, and the sub-grid viscosity it calls for
    let diag = neq[5] + neq[6] + neq[7] + neq[8];
    let pxx = neq[1] + neq[3] + diag;
    let pyy = neq[2] + neq[4] + diag;
    let pxy = neq[5] - neq[6] + neq[7] - neq[8];
    let stress = (pxx * pxx + pyy * pyy + 2.0 * pxy * pxy).sqrt();
    let tau = 0.5 * (tau0 + (tau0 * tau0 + cs_term * stress * inv).sqrt());
    let omega = 1.0 / tau;
    let mut out = [0.0f32; 9];
    match M {
        0 => {
            for q in 0..9 {
                out[q] = fi[q] - omega * neq[q];
            }
        }
        1 => {
            let keep = 1.0 - omega;
            for q in 0..9 {
                let (cx, cy) = (CX[q] as f32, CY[q] as f32);
                let reg = 4.5 * W[q] * ((cx * cx - 1.0 / 3.0) * pxx + (cy * cy - 1.0 / 3.0) * pyy + 2.0 * cx * cy * pxy);
                out[q] = eq[q] + keep * reg;
            }
        }
        _ => {
            // split the departure from equilibrium into the shear part and the rest
            let normal = 0.25 * (pxx - pyy);
            let shear = 0.25 * pxy;
            let ds = [0.0, normal, -normal, normal, -normal, shear, -shear, shear, -shear];
            let (mut sh, mut hh) = (0.0f32, 0.0f32);
            let mut dh = [0.0f32; 9];
            for q in 0..9 {
                dh[q] = neq[q] - ds[q];
                let w = dh[q] / eq[q];
                sh += ds[q] * w;
                hh += dh[q] * w;
            }
            let beta = 0.5 * omega;
            let gamma = if hh > 1e-24 { 2.0 * tau - (2.0 - 2.0 * tau) * sh / hh } else { 2.0 };
            for q in 0..9 {
                out[q] = fi[q] - beta * (2.0 * ds[q] + gamma * dh[q]);
            }
        }
    }
    (out, rho, ux, uy)
}

type Sweep<'a> = (&'a [f32], &'a mut [f32], &'a mut [f32], &'a mut [f32], &'a mut [f32], &'a [(u32, u32)], &'a [f32], f32, usize, usize);

/// Cells handled at a time in the open-fluid sweep
const BLOCK: usize = 64;

/// Stream and collide every run of open-fluid cells.
///
/// Results go to a small local buffer first and are copied out a block at a time: the
/// compiler can then see that nothing it writes overlaps what it reads, and turns the
/// arithmetic into vector instructions.
fn interior<const M: u8>((f, g, rho, ux, uy, spans, tau_col, cs_term, nx, n): Sweep) {
    let mut planes = g.chunks_exact_mut(n);
    let dst: [&mut [f32]; 9] = std::array::from_fn(|_| planes.next().unwrap());
    let mut out = [[0.0f32; BLOCK]; 12];
    for &(start, len) in spans {
        let (mut s, end) = (start as usize, (start + len) as usize);
        while s < end {
            let m = BLOCK.min(end - s);
            let src: [&[f32]; 9] = std::array::from_fn(|q| {
                let o = ((q * n + s) as isize - CX[q] as isize - CY[q] as isize * nx as isize) as usize;
                &f[o..o + m]
            });
            let tau = &tau_col[s % nx..s % nx + m];
            let [s0, s1, s2, s3, s4, s5, s6, s7, s8] = src;
            let [o0, o1, o2, o3, o4, o5, o6, o7, o8, o9, o10, o11] = &mut out;
            for k in 0..m {
                let fi = [s0[k], s1[k], s2[k], s3[k], s4[k], s5[k], s6[k], s7[k], s8[k]];
                let (post, rr, uu, vv) = relax::<M>(fi, tau[k], cs_term);
                o0[k] = post[0];
                o1[k] = post[1];
                o2[k] = post[2];
                o3[k] = post[3];
                o4[k] = post[4];
                o5[k] = post[5];
                o6[k] = post[6];
                o7[k] = post[7];
                o8[k] = post[8];
                o9[k] = rr;
                o10[k] = uu;
                o11[k] = vv;
            }
            for q in 0..9 {
                dst[q][s..s + m].copy_from_slice(&out[q][..m]);
            }
            rho[s..s + m].copy_from_slice(&out[9][..m]);
            ux[s..s + m].copy_from_slice(&out[10][..m]);
            uy[s..s + m].copy_from_slice(&out[11][..m]);
            s += m;
        }
    }
}

impl Geometry {
    pub fn new(cfg: &Config) -> Result<Geometry, String> {
        let (nx, ny) = (cfg.nx, cfg.ny);
        // the layout alone is light, and a graphics card carries far finer grids than `Sim` can
        if nx < 16 || ny < 8 || nx * ny > 17_000_000 {
            return Err("The grid must be at least 16 by 8 cells and no more than seventeen million.".into());
        }
        if !(cfg.speed > 0.0 && cfg.speed <= 0.2) {
            return Err("The lattice speed must be above zero and no more than 0.2.".into());
        }
        if !(cfg.viscosity > 0.0) {
            return Err("The lattice viscosity must be above zero.".into());
        }
        if cfg.bodies.len() > 250 {
            return Err("No more than 250 bodies.".into());
        }
        let n = nx * ny;
        let mut solid = vec![0u8; n];
        let mut body_cells = vec![0u32; cfg.bodies.len()];
        for (k, b) in cfg.bodies.iter().enumerate() {
            if b.points.len() < 3 {
                return Err("Every body needs at least three points.".into());
            }
            let (mut x0, mut x1, mut y0, mut y1) = (f64::MAX, f64::MIN, f64::MAX, f64::MIN);
            for p in &b.points {
                if !p[0].is_finite() || !p[1].is_finite() {
                    return Err("A body has a point that is not a number.".into());
                }
                x0 = x0.min(p[0]);
                x1 = x1.max(p[0]);
                y0 = y0.min(p[1]);
                y1 = y1.max(p[1]);
            }
            // keep a clear column at each end for the inlet and outlet
            let i0 = (x0.floor().max(2.0)) as usize;
            let i1 = (x1.ceil().min(nx as f64 - 2.0)).max(0.0) as usize;
            let j0 = (y0.floor().max(0.0)) as usize;
            let j1 = (y1.ceil().min(ny as f64)).max(0.0) as usize;
            for j in j0..j1.min(ny) {
                for i in i0..i1.min(nx) {
                    if solid[j * nx + i] == 0 && inside(&b.points, i as f64 + 0.5, j as f64 + 0.5) {
                        solid[j * nx + i] = (k + 1) as u8;
                        body_cells[k] += 1;
                    }
                }
            }
        }

        let mut kind = vec![0u8; n];
        let mut links = Vec::new();
        let mut edge_cells = Vec::new();
        let mut edge_links = Vec::new();
        let mut spans: Vec<(u32, u32)> = Vec::new();
        for j in 0..ny {
            let mut open: Option<usize> = None;
            for i in 0..nx {
                let idx = j * nx + i;
                if solid[idx] != 0 {
                    kind[idx] = 2;
                    open = None;
                    continue;
                }
                let mut near = i == 0 || i == nx - 1 || j == 0 || j == ny - 1;
                let first_link = links.len();
                for q in 1..9 {
                    let (a, b) = (i as i32 + CX[q], j as i32 + CY[q]);
                    if a < 0 || b < 0 || a >= nx as i32 || b >= ny as i32 {
                        continue;
                    }
                    let other = solid[b as usize * nx + a as usize];
                    if other != 0 {
                        near = true;
                        let poly = &cfg.bodies[other as usize - 1].points;
                        let t = first_crossing(poly, [i as f64 + 0.5, j as f64 + 0.5], [CX[q] as f64, CY[q] as f64]).unwrap_or(0.5);
                        links.push(Link { dir: q as u8, body: other - 1, q: t.clamp(0.02, 1.0) as f32 });
                    }
                }
                kind[idx] = near as u8;
                if near {
                    // the first and last columns are set by the inlet and outlet alone
                    if i != 0 && i != nx - 1 {
                        edge_cells.push(idx as u32);
                        edge_links.push(first_link as u32);
                    }
                    open = None;
                } else if let Some(k) = open {
                    spans[k].1 += 1;
                } else {
                    open = Some(spans.len());
                    spans.push((idx as u32, 1));
                }
            }
        }
        edge_links.push(links.len() as u32);

        Ok(Geometry { nx, ny, solid, body_cells, kind, spans, edge_cells, edge_links, links })
    }

    /// Number of wall links on each body, a measure of how well the grid resolves it.
    pub fn wall_links(&self) -> Vec<u32> {
        let mut out = vec![0; self.body_cells.len()];
        for l in &self.links {
            out[l.body as usize] += 1;
        }
        out
    }

    /// Every wall link as three numbers: the fluid cell it starts from, its direction (low
    /// byte) and body (next byte), and the bits of the fraction of the link that lies in the fluid.
    pub fn packed_links(&self) -> Vec<u32> {
        let mut out = Vec::with_capacity(3 * self.links.len());
        for (k, &cell) in self.edge_cells.iter().enumerate() {
            for l in &self.links[self.edge_links[k] as usize..self.edge_links[k + 1] as usize] {
                out.extend_from_slice(&[cell, l.dir as u32 | (l.body as u32) << 8, l.q.to_bits()]);
            }
        }
        out
    }
}

impl Sim {
    pub fn new(cfg: &Config) -> Result<Sim, String> {
        if cfg.nx * cfg.ny > 4_000_000 {
            return Err("The grid must be no more than four million cells to run on the processor.".into());
        }
        let Geometry { nx, ny, solid, body_cells, kind, spans, edge_cells, edge_links, links } = Geometry::new(cfg)?;
        let n = nx * ny;
        let tau = 3.0 * cfg.viscosity + 0.5;
        let sponge_from = (nx as f32 * 0.9) as usize;
        let tau_col: Vec<f32> = (0..nx)
            .map(|i| {
                if cfg.sponge && i > sponge_from {
                    let t = (i - sponge_from) as f32 / (nx - sponge_from) as f32;
                    tau + 0.5 * t * t
                } else {
                    tau
                }
            })
            .collect();

        let rest = equilibrium(1.0, 0.0, 0.0);
        let mut f = vec![0.0f32; 9 * n];
        for q in 0..9 {
            f[q * n..(q + 1) * n].fill(rest[q]);
        }
        Ok(Sim {
            nx,
            ny,
            n,
            g: f.clone(),
            f,
            rho: vec![1.0; n],
            ux: vec![0.0; n],
            uy: vec![0.0; n],
            solid,
            kind,
            spans,
            edge_cells,
            edge_links,
            links,
            tau_col,
            cs_term: 18.0 * std::f32::consts::SQRT_2 * cfg.smagorinsky * cfg.smagorinsky,
            collision: cfg.collision,
            speed: cfg.speed,
            walls: cfg.walls,
            profile: cfg.profile,
            ramp_steps: cfg.ramp_steps,
            steps: 0,
            diverged: false,
            force: vec![[0.0; 2]; cfg.bodies.len()],
            force_mean: vec![[0.0; 2]; cfg.bodies.len()],
            body_cells,
        })
    }

    fn inlet_speed(&self, j: usize) -> f32 {
        let ramp = if self.steps >= self.ramp_steps as u64 {
            1.0
        } else {
            0.5 * (1.0 - (std::f32::consts::PI * self.steps as f32 / self.ramp_steps as f32).cos())
        };
        match self.profile {
            Profile::Uniform => self.speed * ramp,
            Profile::Parabolic => {
                let (y, h) = (j as f32 + 0.5, self.ny as f32);
                6.0 * self.speed * ramp * y * (h - y) / (h * h)
            }
        }
    }

    /// A brief sideways sway of the incoming stream while it is brought up to speed. A perfectly
    /// even start leaves the wake of a blunt body balanced for a long time before it begins to
    /// shed vortices; real streams are never that even, and this sets the shedding off at once.
    fn inlet_sway(&self, j: usize) -> f32 {
        if self.profile != Profile::Uniform || self.steps >= self.ramp_steps as u64 {
            return 0.0;
        }
        let t = self.steps as f32 / self.ramp_steps as f32;
        let across = (std::f32::consts::PI * (j as f32 + 0.5) / self.ny as f32).sin();
        0.05 * self.speed * across * (std::f32::consts::TAU * t).sin() * (std::f32::consts::PI * t).sin()
    }

    /// Advance one time step. `f` holds what each cell sent out after its last collision; a
    /// cell gathers what its neighbours sent toward it, collides, and writes the result to `g`.
    pub fn step(&mut self) {
        let (nx, ny, n) = (self.nx, self.ny, self.n);

        // open fluid: nothing but neighbours, so the loop is straight arithmetic
        {
            let args = (&self.f[..], &mut self.g[..], &mut self.rho[..], &mut self.ux[..], &mut self.uy[..], &self.spans[..], &self.tau_col[..], self.cs_term, nx, n);
            match self.collision {
                Collision::Bgk => interior::<0>(args),
                Collision::Regularized => interior::<1>(args),
                Collision::Entropic => interior::<2>(args),
            }
        }

        // cells beside a wall, a body or the edge of the grid
        for fo in self.force.iter_mut() {
            *fo = [0.0; 2];
        }
        for (k, &cell) in self.edge_cells.iter().enumerate() {
            let idx = cell as usize;
            let (i, j) = (idx % nx, idx / nx);
            let row = j * nx;
            let mut fi = [0.0f32; 9];
            for q in 0..9 {
                let (a, b) = (i as i32 - CX[q], j as i32 - CY[q]);
                fi[q] = if b < 0 || b >= ny as i32 {
                    // top or bottom of the tunnel
                    if self.walls == Walls::Slip && a >= 0 && a < nx as i32 && self.kind[row + a as usize] != 2 {
                        self.f[MIRROR[q] * n + row + a as usize]
                    } else {
                        self.f[OPP[q] * n + idx]
                    }
                } else if a < 0 || a >= nx as i32 {
                    self.f[q * n + idx] // replaced by the inlet or outlet below
                } else {
                    let src = b as usize * nx + a as usize;
                    if self.kind[src] == 2 {
                        self.f[OPP[q] * n + idx] // bounced back off a body; refined just below
                    } else {
                        self.f[q * n + src]
                    }
                };
            }
            // the body's wall, placed where the outline really is; and the push on the body
            for l in &self.links[self.edge_links[k] as usize..self.edge_links[k + 1] as usize] {
                let d = l.dir as usize;
                let back = OPP[d];
                let out = self.f[d * n + idx];
                let q = l.q;
                let returned = if q < 0.5 {
                    let (bi, bj) = (i as i32 - CX[d], j as i32 - CY[d]);
                    let behind = bj * nx as i32 + bi;
                    if bi >= 0 && bj >= 0 && bi < nx as i32 && bj < ny as i32 && self.kind[behind as usize] != 2 {
                        2.0 * q * out + (1.0 - 2.0 * q) * self.f[d * n + behind as usize]
                    } else {
                        out
                    }
                } else {
                    out / (2.0 * q) + (2.0 * q - 1.0) / (2.0 * q) * self.f[back * n + idx]
                };
                fi[back] = returned;
                let push = (out + returned) as f64;
                let fo = &mut self.force[l.body as usize];
                fo[0] += CX[d] as f64 * push;
                fo[1] += CY[d] as f64 * push;
            }
            let tau0 = self.tau_col[i];
            let (out, rho, ux, uy) = match self.collision {
                Collision::Bgk => relax::<0>(fi, tau0, self.cs_term),
                Collision::Regularized => relax::<1>(fi, tau0, self.cs_term),
                Collision::Entropic => relax::<2>(fi, tau0, self.cs_term),
            };
            for q in 0..9 {
                self.g[q * n + idx] = out[q];
            }
            self.rho[idx] = rho;
            self.ux[idx] = ux;
            self.uy[idx] = uy;
        }

        // inlet: the set velocity, at the density of the fluid next to it. Outlet: lets pressure
        // waves leave instead of bouncing them back (a characteristic condition: only the wave
        // travelling out of the tunnel is taken from inside; the one that would come in is
        // replaced by a gentle pull toward ambient pressure). Both carry over the neighbour's
        // departure from equilibrium.
        const CS: f32 = 0.577_350_3;
        let pull = 0.6 * CS / nx as f32;
        for j in 0..ny {
            for (edge, inner) in [(0usize, 1usize), (nx - 1, nx - 2)] {
                let (e, m) = (j * nx + edge, j * nx + inner);
                if self.kind[e] == 2 || self.kind[m] == 2 {
                    continue;
                }
                let (rho, ux, uy) = (self.rho[m], self.ux[m], self.uy[m]);
                let eq_m = equilibrium(rho, ux, uy);
                let (re, ue, ve) = if edge == 0 {
                    (rho, self.inlet_speed(j), self.inlet_sway(j))
                } else {
                    let (r0, u0, v0) = (self.rho[e], self.ux[e], self.uy[e]);
                    let out = (u0 + CS) * (CS * CS * (r0 - rho) + r0 * CS * (u0 - ux));
                    let back = pull * CS * CS * (r0 - 1.0);
                    let r1 = r0 - (out + back) / (2.0 * CS * CS);
                    let u1 = u0 - (out - back) / (2.0 * r0 * CS);
                    // the cross-stream speed is carried out with the flow; if the flow turns back in, it comes in square
                    let v1 = if u0 > 0.0 { v0 - u0 * (v0 - uy) } else { 0.9 * v0 };
                    (r1.clamp(0.5, 2.0), u1.clamp(-0.4, 0.4), v1.clamp(-0.4, 0.4))
                };
                let eq_e = equilibrium(re, ue, ve);
                for q in 0..9 {
                    self.g[q * n + e] = eq_e[q] + self.g[q * n + m] - eq_m[q];
                }
                self.rho[e] = re;
                self.ux[e] = ue;
                self.uy[e] = ve;
            }
        }

        std::mem::swap(&mut self.f, &mut self.g);
        self.steps += 1;
    }

    /// Advance `count` steps and average the forces over them. Stops early if the flow blows up.
    pub fn run(&mut self, count: u32) -> u32 {
        let mut sum = vec![[0.0f64; 2]; self.force.len()];
        let mut done = 0;
        for _ in 0..count {
            if self.diverged {
                break;
            }
            self.step();
            done += 1;
            for (s, f) in sum.iter_mut().zip(&self.force) {
                s[0] += f[0];
                s[1] += f[1];
            }
            if self.steps % 16 == 0 {
                self.check();
            }
        }
        self.check();
        if done > 0 {
            for (m, s) in self.force_mean.iter_mut().zip(&sum) {
                *m = [s[0] / done as f64, s[1] / done as f64];
            }
        }
        done
    }

    fn check(&mut self) {
        let stride = (self.n / 4096).max(1);
        let mut i = 0;
        while i < self.n {
            let (r, u, v) = (self.rho[i], self.ux[i], self.uy[i]);
            if !(r.is_finite() && r > 0.2 && r < 5.0) || !(u.abs() < 0.6 && v.abs() < 0.6) {
                self.diverged = true;
                return;
            }
            i += stride;
        }
    }

    /// Number of wall links on each body, a measure of how well the grid resolves it.
    pub fn wall_links(&self) -> Vec<u32> {
        let mut out = vec![0; self.force.len()];
        for l in &self.links {
            out[l.body as usize] += 1;
        }
        out
    }

    /// Cells that hold fluid
    pub fn fluid_cells(&self) -> usize {
        2 * self.ny + self.edge_cells.len() + self.spans.iter().map(|s| s.1 as usize).sum::<usize>()
    }
}
