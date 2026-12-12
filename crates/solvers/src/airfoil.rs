//! Lift, pitching moment, surface pressure and an estimate of drag for an airfoil section in
//! attached flow.
//!
//! The outer flow is found with the Hess–Smith panel method: a source of its own strength on
//! every panel, one vortex strength shared by all, and the Kutta condition at the trailing
//! edge. Drag comes from marching the boundary layer along each surface from the stagnation
//! point: Thwaites' method while it is laminar, Michel's criterion for transition, Head's
//! entrainment method once turbulent, and the Squire–Young formula at the trailing edge.
//!
//! The boundary layer does not feed back on the outer flow, so lift is the inviscid value
//! (a few percent high for thin sections at small angles) and nothing here is valid once the
//! flow separates; the result says where it expects that to happen.

use serde::{Deserialize, Serialize};
use std::f64::consts::PI;

fn default_panels() -> usize {
    160
}

#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Request {
    /// Closed outline with the chord along +x and the nose at the left. Any winding, any scale.
    pub points: Vec<[f64; 2]>,
    /// Angles of attack, radians
    pub alphas: Vec<f64>,
    /// Chord Reynolds number
    pub reynolds: f64,
    #[serde(default = "default_panels")]
    pub panels: usize,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Surface {
    /// Where the boundary layer turns turbulent, fraction of chord
    pub transition: f64,
    /// Where it leaves the surface, if it does before the last few percent of chord
    pub separation: Option<f64>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Point {
    pub alpha: f64,
    pub cl: f64,
    /// About the quarter chord, nose-up positive
    pub cm: f64,
    /// Profile drag; None if the boundary layer could not be followed
    pub cd: Option<f64>,
    pub upper: Surface,
    pub lower: Surface,
    /// Pressure coefficient along the upper and lower surfaces: [x/c, Cp], nose to tail
    pub cp_upper: Vec<[f64; 2]>,
    pub cp_lower: Vec<[f64; 2]>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Reply {
    pub chord: f64,
    /// Greatest thickness as a fraction of chord
    pub thickness: f64,
    pub points: Vec<Point>,
}

/// Panel end points, clockwise from the trailing edge: along the lower surface to the nose,
/// back along the upper surface. Chord scaled to 1, nose at x = 0.
fn panel_nodes(raw: &[[f64; 2]], count: usize) -> Result<(Vec<[f64; 2]>, f64), String> {
    let mut pts: Vec<[f64; 2]> = Vec::with_capacity(raw.len());
    for p in raw {
        if !p[0].is_finite() || !p[1].is_finite() {
            return Err("The outline has a point that is not a number.".into());
        }
        if pts.last().map_or(true, |q: &[f64; 2]| (q[0] - p[0]).hypot(q[1] - p[1]) > 1e-12) {
            pts.push(*p);
        }
    }
    if pts.len() > 1 && (pts[0][0] - pts[pts.len() - 1][0]).hypot(pts[0][1] - pts[pts.len() - 1][1]) < 1e-12 {
        pts.pop();
    }
    if pts.len() < 8 {
        return Err("An airfoil outline needs at least eight points.".into());
    }
    let x0 = pts.iter().fold(f64::MAX, |m, p| m.min(p[0]));
    let x1 = pts.iter().fold(f64::MIN, |m, p| m.max(p[0]));
    let chord = x1 - x0;
    if !(chord > 0.0) {
        return Err("The outline has no length along the flow.".into());
    }
    for p in pts.iter_mut() {
        *p = [(p[0] - x0) / chord, p[1] / chord];
    }
    let m = pts.len();
    // clockwise, so the walk from the trailing edge starts along the lower surface
    let area: f64 = (0..m).map(|i| pts[i][0] * pts[(i + 1) % m][1] - pts[(i + 1) % m][0] * pts[i][1]).sum();
    if area > 0.0 {
        pts.reverse();
    }
    // A blunt trailing edge shows as a short, steep edge at the tail; the walk starts after it
    // and stops before it, leaving the base open. Otherwise it starts and ends on the tail point.
    let tail = (0..m).max_by(|&a, &b| pts[a][0].partial_cmp(&pts[b][0]).unwrap()).unwrap();
    let mut walk: Vec<[f64; 2]> = Vec::with_capacity(m + 1);
    let base = [(tail + m - 1) % m, tail].into_iter().find(|&a| {
        let (p, q) = (pts[a], pts[(a + 1) % m]);
        p[0] > 0.97 && q[0] > 0.97 && (q[0] - p[0]).abs() < 0.6 * (q[1] - p[1]).abs() && (q[1] - p[1]).abs() > 1e-5
    });
    match base {
        Some(a) => (0..m).for_each(|k| walk.push(pts[(a + 1 + k) % m])),
        None => (0..=m).for_each(|k| walk.push(pts[(tail + k) % m])),
    }
    let thickness = {
        let mut t: f64 = 0.0;
        for k in 1..40 {
            let x = k as f64 / 40.0;
            let (mut lo, mut hi) = (f64::MAX, f64::MIN);
            for w in walk.windows(2) {
                if (w[0][0] - x) * (w[1][0] - x) <= 0.0 && w[0][0] != w[1][0] {
                    let y = w[0][1] + (w[1][1] - w[0][1]) * (x - w[0][0]) / (w[1][0] - w[0][0]);
                    lo = lo.min(y);
                    hi = hi.max(y);
                }
            }
            if hi > lo {
                t = t.max(hi - lo);
            }
        }
        t
    };

    // arc length along the walk, and the nose as the point farthest from the tail
    let mut s = vec![0.0; walk.len()];
    for i in 1..walk.len() {
        s[i] = s[i - 1] + (walk[i][0] - walk[i - 1][0]).hypot(walk[i][1] - walk[i - 1][1]);
    }
    let tail_mid = [(walk[0][0] + walk[walk.len() - 1][0]) / 2.0, (walk[0][1] + walk[walk.len() - 1][1]) / 2.0];
    let nose = (1..walk.len() - 1).max_by(|&a, &b| {
        let d = |i: usize| (walk[i][0] - tail_mid[0]).hypot(walk[i][1] - tail_mid[1]);
        d(a).partial_cmp(&d(b)).unwrap()
    }).unwrap();
    let (s_nose, s_end) = (s[nose], s[walk.len() - 1]);

    // a smooth curve through the given points (Catmull–Rom on arc length)
    let at = |t: f64| -> [f64; 2] {
        let mut i = match s.binary_search_by(|v| v.partial_cmp(&t).unwrap()) {
            Ok(i) => i,
            Err(i) => i.saturating_sub(1),
        };
        i = i.min(walk.len() - 2);
        let (p1, p2) = (walk[i], walk[i + 1]);
        let h = s[i + 1] - s[i];
        if h <= 0.0 {
            return p1;
        }
        let u = ((t - s[i]) / h).clamp(0.0, 1.0);
        let tangent = |a: usize, b: usize| -> [f64; 2] {
            let ds = s[b] - s[a];
            if ds > 0.0 { [(walk[b][0] - walk[a][0]) / ds, (walk[b][1] - walk[a][1]) / ds] } else { [0.0, 0.0] }
        };
        let m1 = if i > 0 { tangent(i - 1, i + 1) } else { tangent(i, i + 1) };
        let m2 = if i + 2 < walk.len() { tangent(i, i + 2) } else { tangent(i, i + 1) };
        let (u2, u3) = (u * u, u * u * u);
        let (h00, h10, h01, h11) = (2.0 * u3 - 3.0 * u2 + 1.0, u3 - 2.0 * u2 + u, -2.0 * u3 + 3.0 * u2, u3 - u2);
        [h00 * p1[0] + h10 * h * m1[0] + h01 * p2[0] + h11 * h * m2[0], h00 * p1[1] + h10 * h * m1[1] + h01 * p2[1] + h11 * h * m2[1]]
    };
    // panels crowd toward the nose and the tail, where the flow changes fastest
    let half = (count.max(40) / 2).min(400);
    let mut nodes = Vec::with_capacity(2 * half + 1);
    for k in 0..=half {
        nodes.push(at(s_nose * 0.5 * (1.0 - (PI * k as f64 / half as f64).cos())));
    }
    for k in 1..=half {
        nodes.push(at(s_nose + (s_end - s_nose) * 0.5 * (1.0 - (PI * k as f64 / half as f64).cos())));
    }
    Ok((nodes, thickness))
}

/// Solve a dense system in place by Gaussian elimination with partial pivoting.
struct Lu {
    n: usize,
    a: Vec<f64>,
    perm: Vec<usize>,
}
impl Lu {
    fn new(mut a: Vec<f64>, n: usize) -> Result<Lu, String> {
        let mut perm: Vec<usize> = (0..n).collect();
        for k in 0..n {
            let p = (k..n).max_by(|&i, &j| a[i * n + k].abs().partial_cmp(&a[j * n + k].abs()).unwrap()).unwrap();
            if a[p * n + k].abs() < 1e-14 {
                return Err("The outline is too irregular to analyse as an airfoil.".into());
            }
            if p != k {
                for c in 0..n {
                    a.swap(k * n + c, p * n + c);
                }
                perm.swap(k, p);
            }
            for i in k + 1..n {
                let f = a[i * n + k] / a[k * n + k];
                a[i * n + k] = f;
                for c in k + 1..n {
                    a[i * n + c] -= f * a[k * n + c];
                }
            }
        }
        Ok(Lu { n, a, perm })
    }
    fn solve(&self, b: &[f64]) -> Vec<f64> {
        let n = self.n;
        let mut x: Vec<f64> = self.perm.iter().map(|&p| b[p]).collect();
        for i in 0..n {
            for c in 0..i {
                x[i] -= self.a[i * n + c] * x[c];
            }
        }
        for i in (0..n).rev() {
            for c in i + 1..n {
                x[i] -= self.a[i * n + c] * x[c];
            }
            x[i] /= self.a[i * n + i];
        }
        x
    }
}

/// What the boundary layer on one surface has done by the trailing edge.
pub struct Layer {
    /// Momentum thickness at the end
    pub theta: f64,
    /// Shape factor at the end
    pub shape: f64,
    /// Index of the first turbulent station
    pub transition: usize,
    /// Index of the station where the layer separates, if it does
    pub separation: Option<usize>,
}

/// March a boundary layer from a stagnation point. `s` is the distance of each station from
/// the stagnation point, `ue` the outer flow speed there, `nu` the kinematic viscosity.
/// `forced` makes the layer turbulent from the first station.
pub fn boundary_layer(s: &[f64], ue: &[f64], nu: f64, forced: bool) -> Option<Layer> {
    let n = s.len();
    if n < 3 || !(nu > 0.0) {
        return None;
    }
    let slope = |i: usize| -> f64 {
        let (a, b) = (i.saturating_sub(1), (i + 1).min(n - 1));
        (ue[b] - ue[a]) / (s[b] - s[a])
    };
    // laminar: Thwaites' integral, starting from a stagnation point where speed grows linearly
    let mut integral = ue[0].powi(5) * s[0] / 6.0;
    let mut theta = (0.45 * nu * integral / ue[0].powi(6)).sqrt();
    let mut transition = n;
    let mut separation = None;
    let mut i = 0;
    if !forced {
        loop {
            let (re_x, re_theta) = (ue[i] * s[i] / nu, ue[i] * theta / nu);
            let lambda = theta * theta * slope(i) / nu;
            // Michel's criterion, or the laminar layer lifting off and coming back turbulent
            let michel = re_x > 0.0 && re_theta > 1.174 * (1.0 + 22400.0 / re_x) * re_x.powf(0.46);
            if michel || lambda < -0.09 {
                transition = i;
                break;
            }
            if i + 1 >= n {
                break;
            }
            integral += 0.5 * (ue[i].powi(5) + ue[i + 1].powi(5)) * (s[i + 1] - s[i]);
            i += 1;
            theta = (0.45 * nu * integral / ue[i].powi(6)).sqrt();
        }
    } else {
        transition = 0;
    }
    if transition == n {
        // laminar to the end
        let lambda = (theta * theta * slope(n - 1) / nu).clamp(-0.09, 0.25);
        let shape = if lambda >= 0.0 { 2.61 - 3.75 * lambda + 5.24 * lambda * lambda } else { 2.088 + 0.0731 / (lambda + 0.14) };
        return Some(Layer { theta, shape, transition, separation });
    }

    // turbulent: Head's entrainment method, in small steps between stations
    let h1_of = |h: f64| if h <= 1.6 { 3.3 + 0.8234 * (h - 1.1).powf(-1.287) } else { 3.3 + 1.5501 * (h - 0.6778).powf(-3.064) };
    let h_of = |h1: f64| {
        let h1 = h1.max(3.32);
        if h1 >= 5.3 { 1.1 + ((h1 - 3.3) / 0.8234).powf(-1.0 / 1.287) } else { 0.6778 + ((h1 - 3.3) / 1.5501).powf(-1.0 / 3.064) }
    };
    let mut shape = 1.4;
    let mut h1 = h1_of(shape);
    for k in transition..n - 1 {
        let (ds, du) = (s[k + 1] - s[k], ue[k + 1] - ue[k]);
        let sub = 8;
        for j in 0..sub {
            let t = (j as f64 + 0.5) / sub as f64;
            let u = ue[k] + du * t;
            let dudx = du / ds;
            let re_theta = (u * theta / nu).max(20.0);
            let cf = 0.246 * 10f64.powf(-0.678 * shape) * re_theta.powf(-0.268);
            let dtheta = cf / 2.0 - (shape + 2.0) * theta / u * dudx;
            let entrain = 0.0306 * (h1 - 3.0).max(0.02).powf(-0.6169);
            // d(u θ H1)/ds = u F  →  dH1/ds = (F − H1 (dθ/ds + θ/u du/ds)) / θ
            let dh1 = (entrain - h1 * (dtheta + theta / u * dudx)) / theta;
            theta = (theta + dtheta * ds / sub as f64).max(1e-12);
            h1 = (h1 + dh1 * ds / sub as f64).max(3.32);
            shape = h_of(h1).min(3.0);
        }
        if shape >= 2.4 && separation.is_none() {
            separation = Some(k + 1);
        }
        if !theta.is_finite() {
            return None;
        }
    }
    Some(Layer { theta, shape, transition, separation })
}

pub fn analyse(req: &Request) -> Result<Reply, String> {
    if !(req.reynolds > 0.0) {
        return Err("The Reynolds number must be above zero.".into());
    }
    if req.alphas.is_empty() || req.alphas.len() > 400 {
        return Err("Give between one and 400 angles of attack.".into());
    }
    let x0 = req.points.iter().fold(f64::MAX, |m, p| m.min(p[0]));
    let x1 = req.points.iter().fold(f64::MIN, |m, p| m.max(p[0]));
    let (nodes, thickness) = panel_nodes(&req.points, req.panels)?;
    let n = nodes.len() - 1;
    let mid: Vec<[f64; 2]> = (0..n).map(|i| [(nodes[i][0] + nodes[i + 1][0]) / 2.0, (nodes[i][1] + nodes[i + 1][1]) / 2.0]).collect();
    let len: Vec<f64> = (0..n).map(|i| (nodes[i + 1][0] - nodes[i][0]).hypot(nodes[i + 1][1] - nodes[i][1])).collect();
    let theta: Vec<f64> = (0..n).map(|i| (nodes[i + 1][1] - nodes[i][1]).atan2(nodes[i + 1][0] - nodes[i][0])).collect();

    // what a unit source or vortex on panel j does at the middle of panel i
    let mut log_r = vec![0.0; n * n];
    let mut beta = vec![0.0; n * n];
    for i in 0..n {
        for j in 0..n {
            let (dx0, dy0) = (mid[i][0] - nodes[j][0], mid[i][1] - nodes[j][1]);
            let (dx1, dy1) = (mid[i][0] - nodes[j + 1][0], mid[i][1] - nodes[j + 1][1]);
            log_r[i * n + j] = (dx1.hypot(dy1) / dx0.hypot(dy0)).ln();
            beta[i * n + j] = if i == j { PI } else { (dy1 * dx0 - dx1 * dy0).atan2(dx1 * dx0 + dy1 * dy0) };
        }
    }
    let m = n + 1;
    let mut a = vec![0.0; m * m];
    // tangential speed at each panel per unit source strength on each panel, and per unit vortex strength
    let mut vt_source = vec![0.0; n * n];
    let mut vt_vortex = vec![0.0; n];
    for i in 0..n {
        for j in 0..n {
            let (sn, cs) = (theta[i] - theta[j]).sin_cos();
            let (l, b) = (log_r[i * n + j], beta[i * n + j]);
            a[i * m + j] = (sn * l + cs * b) / (2.0 * PI);
            a[i * m + n] += (cs * l - sn * b) / (2.0 * PI);
            vt_source[i * n + j] = (sn * b - cs * l) / (2.0 * PI);
            vt_vortex[i] += (sn * l + cs * b) / (2.0 * PI);
        }
    }
    // Kutta condition: the flow leaves the tail at the same speed above and below
    for j in 0..n {
        a[n * m + j] = vt_source[j] + vt_source[(n - 1) * n + j];
    }
    a[n * m + n] = vt_vortex[0] + vt_vortex[n - 1];
    let lu = Lu::new(a, m)?;

    // the nose: the node farthest forward, which splits the lower surface from the upper
    let nose = (0..=n).min_by(|&p, &q| nodes[p][0].partial_cmp(&nodes[q][0]).unwrap()).unwrap();
    let nu = 1.0 / req.reynolds; // chord and free stream speed are both 1 here

    let mut out = Vec::with_capacity(req.alphas.len());
    for &alpha in &req.alphas {
        let mut b = vec![0.0; m];
        for i in 0..n {
            b[i] = (theta[i] - alpha).sin();
        }
        b[n] = -(theta[0] - alpha).cos() - (theta[n - 1] - alpha).cos();
        let sol = lu.solve(&b);
        let gamma = sol[n];
        let vt: Vec<f64> = (0..n).map(|i| (theta[i] - alpha).cos() + (0..n).map(|j| vt_source[i * n + j] * sol[j]).sum::<f64>() + gamma * vt_vortex[i]).collect();
        let cp: Vec<f64> = vt.iter().map(|v| 1.0 - v * v).collect();

        // pressure summed round the outline; the outward normal is to the left of the walk
        let (mut fx, mut fy, mut mz) = (0.0, 0.0, 0.0);
        for i in 0..n {
            let (dfx, dfy) = (cp[i] * theta[i].sin() * len[i], -cp[i] * theta[i].cos() * len[i]);
            fx += dfx;
            fy += dfy;
            mz += (mid[i][0] - 0.25) * dfy - mid[i][1] * dfx;
        }
        let cl = fy * alpha.cos() - fx * alpha.sin();

        // boundary layers run from the stagnation point toward the tail along each surface
        let stag = (1..n).find(|&i| vt[i - 1] < 0.0 && vt[i] >= 0.0).unwrap_or(nose.clamp(1, n - 1));
        let frac = if vt[stag] != vt[stag - 1] { -vt[stag - 1] / (vt[stag] - vt[stag - 1]) } else { 0.5 };
        let gap = 0.5 * (len[stag - 1] + len[stag]);
        let side = |upper: bool| -> (Option<f64>, Surface) {
            let idx: Vec<usize> = if upper { (stag..n).collect() } else { (0..stag).rev().collect() };
            let mut s = Vec::with_capacity(idx.len());
            let mut d = if upper { (1.0 - frac) * gap } else { frac * gap };
            for (k, &i) in idx.iter().enumerate() {
                if k > 0 {
                    d += 0.5 * (len[i] + len[idx[k - 1]]);
                }
                s.push(d);
            }
            let ue: Vec<f64> = idx.iter().map(|&i| vt[i].abs().max(1e-6)).collect();
            // stop one panel short of the tail, where the inviscid speed dips to meet the other side
            let keep = idx.len().saturating_sub(1).max(3).min(idx.len());
            match boundary_layer(&s[..keep], &ue[..keep], nu, false) {
                Some(l) => {
                    let u_end = ue[keep - 1];
                    let drag = 2.0 * l.theta * u_end.powf((l.shape.min(2.5) + 5.0) / 2.0);
                    let x_of = |k: usize| mid[idx[k.min(idx.len() - 1)]][0].clamp(0.0, 1.0);
                    (Some(drag), Surface { transition: if l.transition >= keep { 1.0 } else { x_of(l.transition) }, separation: l.separation.map(x_of).filter(|&x| x < 0.97) })
                }
                None => (None, Surface { transition: 0.0, separation: None }),
            }
        };
        let (drag_up, upper) = side(true);
        let (drag_low, lower) = side(false);

        out.push(Point {
            alpha,
            cl,
            cm: -mz,
            cd: drag_up.zip(drag_low).map(|(a, b)| a + b),
            upper,
            lower,
            cp_upper: (nose..n).map(|i| [mid[i][0], cp[i]]).collect(),
            cp_lower: (0..nose).rev().map(|i| [mid[i][0], cp[i]]).collect(),
        });
    }
    Ok(Reply { chord: x1 - x0, thickness, points: out })
}
