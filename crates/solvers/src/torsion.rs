//! Torsion of a bar of any cross-section (Saint-Venant): the torsion constant and the shear centre.
//!
//! The section warps out of its plane as the bar twists. The warping function ω is harmonic
//! inside the section, and on every edge (holes included) its slope along the outward normal is
//! q = y·nx − x·ny. That is solved here with boundary elements: the outline is divided into
//! short straight pieces, ω varies linearly along each between values at its ends, and the
//! integrals of the logarithmic kernel over a piece are exact. Only the outline is ever
//! discretised, so thin walls and holes need no mesh. Then
//!
//!   J = Ip − ∮ ω q ds
//!
//! and the shear centre (the centre of twist, in Trefftz's definition) follows from the
//! moments of ω, which Green's identity also turns into integrals round the outline.
//!
//! For a thin open section J is a few thousandths of Ip, so ω has to be right to a few parts
//! in a hundred thousand. Two things get it there: the pieces crowd towards every corner, where
//! ω changes fastest, and q is carried exactly (along a straight piece it rises by one per
//! unit of length).

use serde::{Deserialize, Serialize};

type P = [f64; 2];

fn default_elements() -> usize {
    600
}

#[derive(Deserialize, Debug)]
pub struct Request {
    pub outer: Vec<P>,
    #[serde(default)]
    pub holes: Vec<Vec<P>>,
    /// About how many boundary elements to use
    #[serde(default = "default_elements")]
    pub elements: usize,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Reply {
    /// Torsion constant
    pub j: f64,
    /// Polar second moment about the centroid, which J equals only for round sections
    pub polar: f64,
    pub centroid: P,
    pub shear_centre: P,
    pub elements: usize,
}

fn signed_area(r: &[P]) -> f64 {
    (0..r.len()).map(|i| { let (p, q) = (r[i], r[(i + 1) % r.len()]); p[0] * q[1] - q[0] * p[1] }).sum::<f64>() / 2.0
}

struct Element {
    /// The nodes at its two ends
    a: usize,
    b: usize,
    /// Middle
    m: P,
    /// Unit tangent, with the material on the left
    t: P,
    len: f64,
}

/// Dense solve by elimination with row pivoting; `a` is n×n by rows and is destroyed.
fn solve_dense(a: &mut [f64], b: &mut [f64]) -> Result<(), String> {
    let n = b.len();
    for k in 0..n {
        let (mut best, mut row) = (a[k * n + k].abs(), k);
        for i in k + 1..n {
            let v = a[i * n + k].abs();
            if v > best {
                best = v;
                row = i;
            }
        }
        if !(best > 1e-300) {
            return Err("The torsion calculation did not settle for this outline.".into());
        }
        if row != k {
            for j in 0..n {
                a.swap(k * n + j, row * n + j);
            }
            b.swap(k, row);
        }
        let (above, below) = a.split_at_mut((k + 1) * n);
        let pivot_row = &above[k * n..];
        let pivot = pivot_row[k];
        for (i, r) in below.chunks_exact_mut(n).enumerate() {
            let f = r[k] / pivot;
            if f != 0.0 {
                for j in k + 1..n {
                    r[j] -= f * pivot_row[j];
                }
                b[k + 1 + i] -= f * b[k];
            }
        }
    }
    for k in (0..n).rev() {
        let mut s = b[k];
        for j in k + 1..n {
            s -= a[k * n + j] * b[j];
        }
        b[k] = s / a[k * n + k];
    }
    Ok(())
}

pub fn analyse(req: &Request) -> Result<Reply, String> {
    if req.outer.len() < 3 || req.holes.iter().any(|h| h.len() < 3) {
        return Err("An outline needs at least three corners.".into());
    }
    if req.outer.iter().chain(req.holes.iter().flatten()).any(|p| !p[0].is_finite() || !p[1].is_finite()) {
        return Err("The outline has a corner that is not a number.".into());
    }
    // material on the left all the way round: outside anticlockwise, holes clockwise
    let mut rings: Vec<Vec<P>> = Vec::with_capacity(1 + req.holes.len());
    let mut outer = req.outer.clone();
    if signed_area(&outer) < 0.0 {
        outer.reverse();
    }
    rings.push(outer);
    for h in &req.holes {
        let mut h = h.clone();
        if signed_area(&h) > 0.0 {
            h.reverse();
        }
        rings.push(h);
    }
    // area, centroid and second moments, summed round every ring (holes come out negative)
    let (mut area, mut sx, mut sy) = (0.0, 0.0, 0.0);
    for r in &rings {
        for i in 0..r.len() {
            let (p, q) = (r[i], r[(i + 1) % r.len()]);
            let a = p[0] * q[1] - q[0] * p[1];
            area += a / 2.0;
            sx += (p[0] + q[0]) * a / 6.0;
            sy += (p[1] + q[1]) * a / 6.0;
        }
    }
    if !(area > 0.0) {
        return Err("The holes are as large as the outline: there is no material left.".into());
    }
    let centroid = [sx / area, sy / area];
    // work about the centroid, in units of the section's own size
    let scale = area.sqrt();
    for r in rings.iter_mut() {
        for p in r.iter_mut() {
            *p = [(p[0] - centroid[0]) / scale, (p[1] - centroid[1]) / scale];
        }
    }
    let (mut ixx, mut iyy, mut ixy) = (0.0, 0.0, 0.0);
    let mut perimeter = 0.0;
    for r in &rings {
        for i in 0..r.len() {
            let (p, q) = (r[i], r[(i + 1) % r.len()]);
            let a = p[0] * q[1] - q[0] * p[1];
            ixx += (p[1] * p[1] + p[1] * q[1] + q[1] * q[1]) * a / 12.0;
            iyy += (p[0] * p[0] + p[0] * q[0] + q[0] * q[0]) * a / 12.0;
            ixy += (p[0] * q[1] + 2.0 * p[0] * p[1] + 2.0 * q[0] * q[1] + q[0] * p[1]) * a / 24.0;
            perimeter += (q[0] - p[0]).hypot(q[1] - p[1]);
        }
    }
    let polar = ixx + iyy;

    let target = req.elements.clamp(40, 4000);
    let size = perimeter / target as f64;
    let mut nodes: Vec<P> = Vec::with_capacity(target + 64);
    let mut els: Vec<Element> = Vec::with_capacity(target + 64);
    for r in &rings {
        let first = nodes.len();
        for i in 0..r.len() {
            let (p, q) = (r[i], r[(i + 1) % r.len()]);
            let len = (q[0] - p[0]).hypot(q[1] - p[1]);
            if !(len > 0.0) {
                continue;
            }
            let pieces = (len / size).ceil().max(1.0) as usize;
            // crowd the nodes towards both ends of a side
            let place = |k: usize| 0.5 * (1.0 - (std::f64::consts::PI * k as f64 / pieces as f64).cos());
            for k in 0..pieces {
                let f = place(k);
                nodes.push([p[0] + f * (q[0] - p[0]), p[1] + f * (q[1] - p[1])]);
            }
        }
        let count = nodes.len() - first;
        if count < 3 {
            return Err("An outline needs at least three corners.".into());
        }
        for k in 0..count {
            let (a, b) = (first + k, first + (k + 1) % count);
            let (p, q) = (nodes[a], nodes[b]);
            let len = (q[0] - p[0]).hypot(q[1] - p[1]);
            els.push(Element { a, b, m: [(p[0] + q[0]) / 2.0, (p[1] + q[1]) / 2.0], t: [(q[0] - p[0]) / len, (q[1] - p[1]) / len], len });
        }
    }
    let n = nodes.len();
    if n > 6000 {
        return Err("The outline has too many corners for the torsion calculation. Simplify it first.".into());
    }
    // outward normal is the tangent turned clockwise; q is the wanted slope of ω along it at the
    // middle of each element
    let normal = |e: &Element| [e.t[1], -e.t[0]];
    let q: Vec<f64> = els.iter().map(|e| { let nn = normal(e); e.m[1] * nn[0] - e.m[0] * nn[1] }).collect();

    // c ω + ∫ ω ∂G/∂n ds = ∫ G q ds at every node, with G = −ln r / 2π, and one more row and
    // column to pin the constant that ω is free by: ∮ ω ds = 0
    let m = n + 1;
    let mut a = vec![0.0f64; m * m];
    let mut b = vec![0.0f64; m];
    let two_pi = std::f64::consts::TAU;
    for (i, at) in nodes.iter().enumerate() {
        let row = &mut a[i * m..(i + 1) * m];
        let mut rhs = 0.0;
        for (j, e) in els.iter().enumerate() {
            let d = [at[0] - e.m[0], at[1] - e.m[1]];
            let nn = normal(e);
            // the node seen from the element: along it, and out of it
            let on_line = e.a == i || e.b == i;
            let x = if e.a == i { -e.len / 2.0 } else if e.b == i { e.len / 2.0 } else { d[0] * e.t[0] + d[1] * e.t[1] };
            let y = if on_line { 0.0 } else { d[0] * nn[0] + d[1] * nn[1] };
            let (w1, w2) = (-e.len / 2.0 - x, e.len / 2.0 - x);
            let flat = on_line || y.abs() < 1e-14;
            // ∫ ln r ds and ∫ s ln r ds over the element, s measured from its middle
            let f0 = |w: f64| {
                let r2 = w * w + y * y;
                if r2 == 0.0 { 0.0 } else { 0.5 * w * r2.ln() - w + if flat { 0.0 } else { y * (w / y).atan() } }
            };
            let f1 = |w: f64| {
                let r2 = w * w + y * y;
                if r2 == 0.0 { 0.0 } else { 0.25 * r2 * (r2.ln() - 1.0) }
            };
            let i0 = f0(w2) - f0(w1);
            let i1 = x * i0 + f1(w2) - f1(w1);
            rhs += -(i0 * q[j] + i1) / two_pi;
            if !flat {
                // ∫ ∂(ln r)/∂n ds and ∫ s ∂(ln r)/∂n ds
                let (a1, a2) = ((w1 / y).atan(), (w2 / y).atan());
                let k0 = -(a2 - a1);
                let k1 = -(0.5 * y * ((w2 * w2 + y * y).ln() - (w1 * w1 + y * y).ln()) + x * (a2 - a1));
                // shared between the two ends by the linear shape functions ½ ∓ s / L
                row[e.a] += -(k0 / 2.0 - k1 / e.len) / two_pi;
                row[e.b] += -(k0 / 2.0 + k1 / e.len) / two_pi;
            }
        }
        // a constant ω with no slope must satisfy the equation: that fixes the corner term
        let sum: f64 = row[..n].iter().sum();
        row[i] -= sum;
        row[n] = 1.0;
        b[i] = rhs;
    }
    for e in &els {
        a[n * m + e.a] += e.len / 2.0;
        a[n * m + e.b] += e.len / 2.0;
    }
    solve_dense(&mut a, &mut b)?;
    let omega = &b[..n];

    let mut twist = 0.0;
    let (mut ixw, mut iyw) = (0.0, 0.0);
    // three-point Gauss along each element for the moments of ω
    let gauss = [(-(0.6f64).sqrt(), 5.0 / 9.0), (0.0, 8.0 / 9.0), ((0.6f64).sqrt(), 5.0 / 9.0)];
    for (k, e) in els.iter().enumerate() {
        let (wa, wb) = (omega[e.a], omega[e.b]);
        twist += e.len * ((wa + wb) / 2.0 * q[k] + (wb - wa) * e.len / 12.0);
        let nn = normal(e);
        for (g, w) in gauss {
            let s = g * e.len / 2.0;
            let (x, y, qs, om) = (e.m[0] + s * e.t[0], e.m[1] + s * e.t[1], q[k] + s, (wa + wb) / 2.0 + (wb - wa) * s / e.len);
            let ds = w * e.len / 2.0;
            ixw += (om * x * x * nn[0] / 2.0 - x * x * x * qs / 6.0) * ds;
            iyw += (om * y * y * nn[1] / 2.0 - y * y * y * qs / 6.0) * ds;
        }
    }
    let j = polar - twist;
    if !(j.is_finite() && j > 0.0) {
        return Err("The torsion calculation did not settle for this outline.".into());
    }
    let det = ixx * iyy - ixy * ixy;
    let shear = if det > 1e-14 * polar * polar { [(ixy * ixw - iyy * iyw) / det, (ixx * ixw - ixy * iyw) / det] } else { [0.0, 0.0] };
    let s4 = scale.powi(4);
    Ok(Reply { j: j * s4, polar: polar * s4, centroid, shear_centre: [centroid[0] + shear[0] * scale, centroid[1] + shear[1] * scale], elements: n })
}
