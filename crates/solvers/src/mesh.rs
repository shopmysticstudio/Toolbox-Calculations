//! Triangle meshes from CAD files: reading them, measuring them, and cutting them with a plane.
//!
//! A mesh is a list of parts (the bodies of an assembly, or the solids of an STL file). Corners
//! that coincide are welded within each part, so that neighbouring triangles share them: that is
//! what lets a cut be followed from triangle to triangle into closed outlines, and lets holes in
//! the surface be found.
//!
//! Lengths are whatever the file uses; nothing here knows about units.

use serde::{Deserialize, Serialize};
use std::collections::HashMap;

type V3 = [f64; 3];

fn sub(a: V3, b: V3) -> V3 {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}
fn dot(a: V3, b: V3) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}
fn cross(a: V3, b: V3) -> V3 {
    [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}
fn norm(a: V3) -> f64 {
    dot(a, a).sqrt()
}

/// One body of the model.
#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Part {
    pub name: String,
    /// Its triangles are `first .. first + count` in the index list
    pub first: usize,
    pub count: usize,
    /// Its sharp and open edges are `edge_first .. edge_first + edge_count` in the edge list
    pub edge_first: usize,
    pub edge_count: usize,
    pub min: V3,
    pub max: V3,
    pub area: f64,
    /// Enclosed volume; negative if the surface faces inwards
    pub volume: f64,
    /// Volume times the position of the centre of volume, measured from the model's reference point
    pub moment: V3,
    /// Integrals of xx, yy, zz, xy, yz, zx over the volume, about the reference point
    pub second: [f64; 6],
    /// Edges with a triangle on one side only: gaps in the surface
    pub open_edges: usize,
    /// Edges shared by more than two triangles
    pub tangled_edges: usize,
}

#[derive(Debug)]
pub struct Mesh {
    /// x, y, z of each corner
    pub positions: Vec<f32>,
    /// Three corners per triangle
    pub indices: Vec<u32>,
    /// Sharp and open edges for drawing: two points (six numbers) each
    pub edges: Vec<f32>,
    pub parts: Vec<Part>,
    /// The point the volume integrals are measured from: the middle of the bounding box
    pub reference: V3,
}

/// What `load` tells the caller about the model.
#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Summary {
    pub triangles: usize,
    pub corners: usize,
    pub min: V3,
    pub max: V3,
    pub reference: V3,
    pub parts: Vec<Part>,
}

// ---- building -------------------------------------------------------------------------------

/// Triangles of one part before welding: nine numbers each.
struct Soup {
    name: String,
    tris: Vec<f32>,
}

fn bits(v: f32) -> u32 {
    // +0 and -0 are the same place
    if v == 0.0 {
        0
    } else {
        v.to_bits()
    }
}

/// Weld one part. With `grid` > 0, corners are first snapped to a grid of that size, which
/// closes hairline gaps left by files that round shared corners differently.
fn weld(tris: &[f32], grid: f32) -> (Vec<f32>, Vec<u32>) {
    let mut seen: HashMap<[u32; 3], u32> = HashMap::with_capacity(tris.len() / 12);
    let mut positions: Vec<f32> = Vec::new();
    let mut indices: Vec<u32> = Vec::with_capacity(tris.len() / 3);
    let mut tri = [0u32; 3];
    for (k, p) in tris.chunks_exact(3).enumerate() {
        let key = if grid > 0.0 {
            [bits((p[0] / grid).round()), bits((p[1] / grid).round()), bits((p[2] / grid).round())]
        } else {
            [bits(p[0]), bits(p[1]), bits(p[2])]
        };
        let next = (positions.len() / 3) as u32;
        let id = *seen.entry(key).or_insert_with(|| {
            positions.extend_from_slice(p);
            next
        });
        tri[k % 3] = id;
        if k % 3 == 2 && tri[0] != tri[1] && tri[1] != tri[2] && tri[2] != tri[0] {
            indices.extend_from_slice(&tri);
        }
    }
    (positions, indices)
}

fn open_edge_count(indices: &[u32]) -> usize {
    let mut uses: HashMap<(u32, u32), u32> = HashMap::with_capacity(indices.len());
    for t in indices.chunks_exact(3) {
        for k in 0..3 {
            let (a, b) = (t[k], t[(k + 1) % 3]);
            *uses.entry((a.min(b), a.max(b))).or_insert(0) += 1;
        }
    }
    uses.values().filter(|&&n| n == 1).count()
}

impl Mesh {
    fn build(soups: Vec<Soup>) -> Result<Mesh, String> {
        let (mut lo, mut hi) = ([f64::MAX; 3], [f64::MIN; 3]);
        for s in &soups {
            for p in s.tris.chunks_exact(3) {
                for k in 0..3 {
                    if !p[k].is_finite() {
                        return Err("The file holds a coordinate that is not a number.".into());
                    }
                    lo[k] = lo[k].min(p[k] as f64);
                    hi[k] = hi[k].max(p[k] as f64);
                }
            }
        }
        if soups.iter().all(|s| s.tris.len() < 9) {
            return Err("No triangles were found in the file.".into());
        }
        let diagonal = norm(sub(hi, lo));
        if !(diagonal > 0.0) {
            return Err("Every point in the file is in the same place.".into());
        }
        let reference = [(lo[0] + hi[0]) / 2.0, (lo[1] + hi[1]) / 2.0, (lo[2] + hi[2]) / 2.0];
        let mut mesh = Mesh { positions: Vec::new(), indices: Vec::new(), edges: Vec::new(), parts: Vec::new(), reference };
        for s in soups {
            if s.tris.len() < 9 {
                continue;
            }
            let (mut positions, mut indices) = weld(&s.tris, 0.0);
            let gaps = open_edge_count(&indices);
            if gaps > 0 {
                // corners that ought to coincide but differ in the last digits: snap and try again
                let (p2, i2) = weld(&s.tris, (diagonal * 2e-6) as f32);
                if open_edge_count(&i2) < gaps {
                    positions = p2;
                    indices = i2;
                }
            }
            if indices.is_empty() {
                continue;
            }
            mesh.add_part(s.name, &positions, &indices);
        }
        if mesh.parts.is_empty() {
            return Err("No triangles with any area were found in the file.".into());
        }
        Ok(mesh)
    }

    fn add_part(&mut self, name: String, positions: &[f32], indices: &[u32]) {
        let base = (self.positions.len() / 3) as u32;
        let at = |i: u32| -> V3 {
            let k = 3 * i as usize;
            [positions[k] as f64 - self.reference[0], positions[k + 1] as f64 - self.reference[1], positions[k + 2] as f64 - self.reference[2]]
        };
        let (mut lo, mut hi) = ([f64::MAX; 3], [f64::MIN; 3]);
        for p in positions.chunks_exact(3) {
            for k in 0..3 {
                lo[k] = lo[k].min(p[k] as f64);
                hi[k] = hi[k].max(p[k] as f64);
            }
        }
        let (mut area, mut volume, mut moment, mut second) = (0.0, 0.0, [0.0; 3], [0.0; 6]);
        // each edge: how many triangles use it, and the first two of them
        let mut edges: HashMap<(u32, u32), (u32, u32, u32)> = HashMap::with_capacity(indices.len() * 3 / 2);
        let mut normals: Vec<V3> = Vec::with_capacity(indices.len() / 3);
        for (t, tri) in indices.chunks_exact(3).enumerate() {
            let (a, b, c) = (at(tri[0]), at(tri[1]), at(tri[2]));
            let n = cross(sub(b, a), sub(c, a));
            let len = norm(n);
            area += len / 2.0;
            normals.push(if len > 0.0 { [n[0] / len, n[1] / len, n[2] / len] } else { [0.0; 3] });
            // the tetrahedron from the reference point to this triangle
            let det = dot(a, cross(b, c));
            volume += det / 6.0;
            let s = [a[0] + b[0] + c[0], a[1] + b[1] + c[1], a[2] + b[2] + c[2]];
            for k in 0..3 {
                moment[k] += det / 24.0 * s[k];
            }
            for (k, (i, j)) in [(0, 0), (1, 1), (2, 2), (0, 1), (1, 2), (2, 0)].into_iter().enumerate() {
                second[k] += det / 120.0 * (a[i] * a[j] + b[i] * b[j] + c[i] * c[j] + s[i] * s[j]);
            }
            for k in 0..3 {
                let (p, q) = (tri[k], tri[(k + 1) % 3]);
                let e = edges.entry((p.min(q), p.max(q))).or_insert((0, t as u32, t as u32));
                if e.0 == 1 {
                    e.2 = t as u32;
                }
                e.0 += 1;
            }
        }
        let edge_first = self.edges.len() / 6;
        let (mut open_edges, mut tangled_edges) = (0, 0);
        for (&(p, q), &(uses, t0, t1)) in &edges {
            let sharp = match uses {
                1 => {
                    open_edges += 1;
                    true
                }
                2 => dot(normals[t0 as usize], normals[t1 as usize]) < 0.88, // more than about 28° between the faces
                _ => {
                    tangled_edges += 1;
                    true
                }
            };
            if sharp {
                let (i, j) = (3 * p as usize, 3 * q as usize);
                self.edges.extend_from_slice(&positions[i..i + 3]);
                self.edges.extend_from_slice(&positions[j..j + 3]);
            }
        }
        self.parts.push(Part {
            name,
            first: self.indices.len() / 3,
            count: indices.len() / 3,
            edge_first,
            edge_count: self.edges.len() / 6 - edge_first,
            min: lo,
            max: hi,
            area,
            volume,
            moment,
            second,
            open_edges,
            tangled_edges,
        });
        self.positions.extend_from_slice(positions);
        self.indices.extend(indices.iter().map(|i| i + base));
    }

    pub fn summary(&self) -> Summary {
        let (mut lo, mut hi) = ([f64::MAX; 3], [f64::MIN; 3]);
        for p in &self.parts {
            for k in 0..3 {
                lo[k] = lo[k].min(p.min[k]);
                hi[k] = hi[k].max(p.max[k]);
            }
        }
        Summary { triangles: self.indices.len() / 3, corners: self.positions.len() / 3, min: lo, max: hi, reference: self.reference, parts: self.parts.clone() }
    }

    fn corner(&self, i: u32) -> V3 {
        let k = 3 * i as usize;
        [self.positions[k] as f64, self.positions[k + 1] as f64, self.positions[k + 2] as f64]
    }
}

// ---- reading files --------------------------------------------------------------------------

/// STL, in either of its forms. A text file may hold several solids; each becomes a part.
pub fn read_stl(bytes: &[u8]) -> Result<Mesh, String> {
    let count = if bytes.len() >= 84 { u32::from_le_bytes([bytes[80], bytes[81], bytes[82], bytes[83]]) as usize } else { 0 };
    let binary = bytes.len() >= 84 && bytes.len() >= 84 + 50 * count && count > 0 && (bytes.len() - 84 - 50 * count) < 1024;
    let text_like = bytes.iter().take(512).all(|&b| b == b'\n' || b == b'\r' || b == b'\t' || (32..127).contains(&b));
    if binary && !(text_like && bytes.starts_with(b"solid") && find(bytes, b"facet").is_some()) {
        let mut tris = Vec::with_capacity(9 * count);
        for t in 0..count {
            let at = 84 + 50 * t + 12; // skip the stored normal
            for k in 0..9 {
                let o = at + 4 * k;
                tris.push(f32::from_le_bytes([bytes[o], bytes[o + 1], bytes[o + 2], bytes[o + 3]]));
            }
        }
        return Mesh::build(vec![Soup { name: "Body".into(), tris }]);
    }
    let text = std::str::from_utf8(bytes).map_err(|_| "This does not look like an STL file.".to_string())?;
    let mut soups: Vec<Soup> = Vec::new();
    let mut words = text.split_ascii_whitespace();
    while let Some(w) = words.next() {
        match w {
            "solid" => soups.push(Soup { name: String::new(), tris: Vec::new() }),
            "vertex" => {
                if soups.is_empty() {
                    soups.push(Soup { name: String::new(), tris: Vec::new() });
                }
                let s = soups.last_mut().unwrap();
                for _ in 0..3 {
                    let v = words.next().and_then(|x| x.parse::<f32>().ok()).ok_or("The STL file has a corner that could not be read.")?;
                    s.tris.push(v);
                }
            }
            _ => {}
        }
    }
    // names: the rest of each "solid" line
    let mut names = text.lines().filter_map(|l| l.trim_start().strip_prefix("solid").map(|n| n.trim().to_string()));
    let many = soups.len() > 1;
    for (k, s) in soups.iter_mut().enumerate() {
        let n = names.next().unwrap_or_default();
        s.name = if !n.is_empty() { n } else if many { format!("Body {}", k + 1) } else { "Body".into() };
        s.tris.truncate(s.tris.len() / 9 * 9);
    }
    if soups.iter().all(|s| s.tris.is_empty()) {
        return Err("This does not look like an STL file.".into());
    }
    Mesh::build(soups)
}

fn find(hay: &[u8], needle: &[u8]) -> Option<usize> {
    hay.windows(needle.len()).take(4096).position(|w| w == needle)
}

/// Wavefront OBJ: corners and faces; faces with more than three corners are split into
/// triangles. Each object or group becomes a part.
pub fn read_obj(bytes: &[u8]) -> Result<Mesh, String> {
    let text = String::from_utf8_lossy(bytes);
    let mut points: Vec<f32> = Vec::new();
    let mut soups: Vec<Soup> = vec![Soup { name: "Body".into(), tris: Vec::new() }];
    for line in text.lines() {
        let mut words = line.split_ascii_whitespace();
        match words.next() {
            Some("v") => {
                for _ in 0..3 {
                    points.push(words.next().and_then(|x| x.parse::<f32>().ok()).ok_or("The OBJ file has a corner that could not be read.")?);
                }
            }
            Some("o") | Some("g") => {
                let name = words.collect::<Vec<_>>().join(" ");
                if soups.last().map(|s| s.tris.is_empty()).unwrap_or(false) {
                    soups.pop();
                }
                soups.push(Soup { name: if name.is_empty() { format!("Body {}", soups.len() + 1) } else { name }, tris: Vec::new() });
            }
            Some("f") => {
                let n = (points.len() / 3) as i64;
                let mut ids: Vec<usize> = Vec::new();
                for w in words {
                    let i: i64 = w.split('/').next().and_then(|x| x.parse().ok()).ok_or("The OBJ file has a face that could not be read.")?;
                    let k = if i < 0 { n + i } else { i - 1 };
                    if k < 0 || k >= n {
                        return Err("The OBJ file has a face that points at a corner which is not there.".into());
                    }
                    ids.push(k as usize);
                }
                let s = soups.last_mut().unwrap();
                for k in 1..ids.len().saturating_sub(1) {
                    for i in [ids[0], ids[k], ids[k + 1]] {
                        s.tris.extend_from_slice(&points[3 * i..3 * i + 3]);
                    }
                }
            }
            _ => {}
        }
    }
    Mesh::build(soups)
}

/// Parts handed over already as corners and triangles (what the page makes of STEP and 3MF
/// files). Little endian: "TBXM", the number of parts, then for each part the length of its
/// name and the name, the numbers of corners and triangles, the corners (three f32 each) and
/// the triangles (three u32 each).
pub fn read_packed(bytes: &[u8]) -> Result<Mesh, String> {
    let bad = || "The stored model is damaged.".to_string();
    let mut at = 0usize;
    let mut take = |n: usize| -> Result<std::ops::Range<usize>, String> {
        let end = at.checked_add(n).filter(|&e| e <= bytes.len()).ok_or_else(bad)?;
        let r = at..end;
        at = end;
        Ok(r)
    };
    let u32_at = |o: usize| u32::from_le_bytes([bytes[o], bytes[o + 1], bytes[o + 2], bytes[o + 3]]) as usize;
    if &bytes[take(4)?] != b"TBXM" {
        return Err(bad());
    }
    let parts = u32_at(take(4)?.start);
    let mut soups = Vec::new();
    for k in 0..parts {
        let name_len = u32_at(take(4)?.start);
        let name = String::from_utf8_lossy(&bytes[take(name_len)?]).into_owned();
        let (corners, triangles) = (u32_at(take(4)?.start), u32_at(take(4)?.start));
        let p = take(corners.checked_mul(12).ok_or_else(bad)?)?.start;
        let t = take(triangles.checked_mul(12).ok_or_else(bad)?)?;
        let mut tris = Vec::with_capacity(9 * triangles);
        for i in t.step_by(4) {
            let c = u32_at(i);
            if c >= corners {
                return Err(bad());
            }
            for j in 0..3 {
                let o = p + 12 * c + 4 * j;
                tris.push(f32::from_le_bytes([bytes[o], bytes[o + 1], bytes[o + 2], bytes[o + 3]]));
            }
        }
        soups.push(Soup { name: if name.is_empty() { format!("Body {}", k + 1) } else { name }, tris });
    }
    Mesh::build(soups)
}

// ---- cutting --------------------------------------------------------------------------------

/// A cutting plane, with the direction that is "across the page" in the section drawing.
#[derive(Deserialize, Clone, Copy, Debug)]
pub struct Plane {
    pub origin: V3,
    pub normal: V3,
    /// The section's x axis. Need not be exact: its part along the normal is removed.
    pub u: V3,
}

#[derive(Serialize, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct Cut {
    /// Closed outlines in the plane, as [x, y] from the plane's origin. Which are holes is for the caller to work out.
    pub loops: Vec<Vec<[f64; 2]>>,
    /// Outlines that did not close, because the surface has gaps where the plane meets it
    pub open: usize,
    /// Triangles the plane passes through
    pub crossed: usize,
}

impl Mesh {
    /// Cut the parts not listed as hidden.
    pub fn slice(&self, plane: &Plane, hidden: &[bool]) -> Result<Cut, String> {
        let len = norm(plane.normal);
        if !(len > 0.0) {
            return Err("The cutting plane has no direction.".into());
        }
        let n = [plane.normal[0] / len, plane.normal[1] / len, plane.normal[2] / len];
        let along = dot(plane.u, n);
        let mut u = [plane.u[0] - along * n[0], plane.u[1] - along * n[1], plane.u[2] - along * n[2]];
        let ul = norm(u);
        if !(ul > 1e-9) {
            return Err("The section's x axis cannot point along the plane's normal.".into());
        }
        u = [u[0] / ul, u[1] / ul, u[2] / ul];
        let v = cross(n, u);
        let mut cut = Cut::default();
        let size = self.parts.iter().fold(0.0f64, |m, p| m.max(norm(sub(p.max, p.min))));
        // which side of the plane each corner is on, worked out once
        let height: Vec<f64> = (0..self.positions.len() / 3).map(|i| dot(sub(self.corner(i as u32), plane.origin), n)).collect();

        for (k, part) in self.parts.iter().enumerate() {
            if hidden.get(k).copied().unwrap_or(false) {
                continue;
            }
            // points where the plane crosses an edge, numbered as they are met
            let mut ids: HashMap<(u32, u32), u32> = HashMap::new();
            let mut points: Vec<[f64; 2]> = Vec::new();
            // the (up to two) points each point is joined to
            let mut joins: Vec<[u32; 2]> = Vec::new();
            let mut tangled = 0usize;
            for tri in self.indices[3 * part.first..3 * (part.first + part.count)].chunks_exact(3) {
                let up = [height[tri[0] as usize] >= 0.0, height[tri[1] as usize] >= 0.0, height[tri[2] as usize] >= 0.0];
                if up[0] == up[1] && up[1] == up[2] {
                    continue;
                }
                cut.crossed += 1;
                let mut ends = [0u32; 2];
                let mut found = 0;
                for e in 0..3 {
                    let (a, b) = (tri[e], tri[(e + 1) % 3]);
                    if up[e] == up[(e + 1) % 3] {
                        continue;
                    }
                    // always from the lower-numbered corner, so both triangles on an edge find the same point
                    let (a, b) = (a.min(b), a.max(b));
                    let next = points.len() as u32;
                    let id = *ids.entry((a, b)).or_insert_with(|| {
                        let (ha, hb) = (height[a as usize], height[b as usize]);
                        let t = ha / (ha - hb);
                        let (pa, pb) = (self.corner(a), self.corner(b));
                        let p = sub([pa[0] + t * (pb[0] - pa[0]), pa[1] + t * (pb[1] - pa[1]), pa[2] + t * (pb[2] - pa[2])], plane.origin);
                        points.push([dot(p, u), dot(p, v)]);
                        joins.push([u32::MAX; 2]);
                        next
                    });
                    ends[found] = id;
                    found += 1;
                }
                let mut link = |from: u32, to: u32| {
                    let j = &mut joins[from as usize];
                    if j[0] == u32::MAX {
                        j[0] = to;
                    } else if j[1] == u32::MAX {
                        j[1] = to;
                    } else {
                        tangled += 1;
                    }
                };
                link(ends[0], ends[1]);
                link(ends[1], ends[0]);
            }
            let mut seen = vec![false; points.len()];
            let walk = |start: u32, seen: &mut Vec<bool>| -> (Vec<[f64; 2]>, bool) {
                let mut line = vec![points[start as usize]];
                seen[start as usize] = true;
                let (mut before, mut here) = (u32::MAX, start);
                loop {
                    let j = joins[here as usize];
                    let next = if j[0] != before || before == u32::MAX { j[0] } else { j[1] };
                    if next == u32::MAX {
                        return (line, false);
                    }
                    if next == start {
                        return (line, true);
                    }
                    if seen[next as usize] {
                        return (line, false);
                    }
                    seen[next as usize] = true;
                    line.push(points[next as usize]);
                    before = here;
                    here = next;
                }
            };
            // lines with loose ends first, from their ends; then what is left are closed loops
            for start in 0..points.len() as u32 {
                if !seen[start as usize] && joins[start as usize][1] == u32::MAX {
                    let (line, _) = walk(start, &mut seen);
                    let gap = line.first().zip(line.last()).map(|(a, b)| (a[0] - b[0]).hypot(a[1] - b[1])).unwrap_or(0.0);
                    if line.len() >= 3 && gap < 1e-4 * size {
                        cut.loops.push(line);
                    } else {
                        cut.open += 1;
                    }
                }
            }
            for start in 0..points.len() as u32 {
                if !seen[start as usize] {
                    let (line, closed) = walk(start, &mut seen);
                    if closed && line.len() >= 3 {
                        cut.loops.push(line);
                    } else {
                        cut.open += 1;
                    }
                }
            }
            cut.open += tangled;
        }
        cut.loops = cut.loops.into_iter().filter_map(|l| tidy(l, size)).collect();
        Ok(cut)
    }
}

/// Drop repeated points and points in the middle of a straight run; None if nothing is left.
fn tidy(line: Vec<[f64; 2]>, size: f64) -> Option<Vec<[f64; 2]>> {
    let near = 1e-10 * size.max(1e-300);
    let mut pts: Vec<[f64; 2]> = Vec::with_capacity(line.len());
    for p in line {
        if pts.last().map(|q| (p[0] - q[0]).hypot(p[1] - q[1]) > near).unwrap_or(true) {
            pts.push(p);
        }
    }
    while pts.len() > 1 && (pts[0][0] - pts[pts.len() - 1][0]).hypot(pts[0][1] - pts[pts.len() - 1][1]) <= near {
        pts.pop();
    }
    // straight runs: flat faces are cut along the diagonals of their triangles too
    let straight = |a: [f64; 2], b: [f64; 2], c: [f64; 2]| {
        let (d1, d2) = ([b[0] - a[0], b[1] - a[1]], [c[0] - b[0], c[1] - b[1]]);
        let (l1, l2) = (d1[0].hypot(d1[1]), d2[0].hypot(d2[1]));
        (d1[0] * d2[1] - d1[1] * d2[0]).abs() <= 1e-9 * l1 * l2 && d1[0] * d2[0] + d1[1] * d2[1] > 0.0
    };
    let mut out: Vec<[f64; 2]> = Vec::with_capacity(pts.len());
    for p in pts {
        while out.len() >= 2 && straight(out[out.len() - 2], out[out.len() - 1], p) {
            out.pop();
        }
        out.push(p);
    }
    // and across the place where the loop was started
    loop {
        let m = out.len();
        if m > 3 && straight(out[m - 2], out[m - 1], out[0]) {
            out.pop();
        } else if m > 3 && straight(out[m - 1], out[0], out[1]) {
            out.remove(0);
        } else {
            break;
        }
    }
    let pts = out;
    let area: f64 = (0..pts.len()).map(|i| { let (p, q) = (pts[i], pts[(i + 1) % pts.len()]); p[0] * q[1] - q[0] * p[1] }).sum::<f64>() / 2.0;
    if pts.len() >= 3 && area.abs() > 1e-14 * size * size {
        Some(pts)
    } else {
        None
    }
}
