use tbx_solvers::mesh::{read_obj, read_packed, read_stl, Mesh, Plane};

/// Triangles of a box, facing outwards.
fn box_tris(lo: [f32; 3], hi: [f32; 3]) -> Vec<[[f32; 3]; 3]> {
    let c = |i: usize| [if i & 1 == 0 { lo[0] } else { hi[0] }, if i & 2 == 0 { lo[1] } else { hi[1] }, if i & 4 == 0 { lo[2] } else { hi[2] }];
    // each face as four corners, anticlockwise seen from outside
    let faces = [[0, 2, 3, 1], [4, 5, 7, 6], [0, 1, 5, 4], [2, 6, 7, 3], [0, 4, 6, 2], [1, 3, 7, 5]];
    faces.iter().flat_map(|f| [[c(f[0]), c(f[1]), c(f[2])], [c(f[0]), c(f[2]), c(f[3])]]).collect()
}

/// A tube along z: outer radius `ro`, inner `ri`, `n` sides.
fn tube_tris(ro: f32, ri: f32, len: f32, n: usize) -> Vec<[[f32; 3]; 3]> {
    let p = |r: f32, k: usize, z: f32| { let a = k as f32 / n as f32 * std::f32::consts::TAU; [r * a.cos(), r * a.sin(), z] };
    let mut t = Vec::new();
    for k in 0..n {
        let j = (k + 1) % n;
        // outside wall, inside wall (facing the axis), and the two ends
        t.push([p(ro, k, 0.0), p(ro, j, 0.0), p(ro, j, len)]);
        t.push([p(ro, k, 0.0), p(ro, j, len), p(ro, k, len)]);
        t.push([p(ri, k, 0.0), p(ri, j, len), p(ri, j, 0.0)]);
        t.push([p(ri, k, 0.0), p(ri, k, len), p(ri, j, len)]);
        t.push([p(ro, k, len), p(ro, j, len), p(ri, j, len)]);
        t.push([p(ro, k, len), p(ri, j, len), p(ri, k, len)]);
        t.push([p(ro, k, 0.0), p(ri, j, 0.0), p(ro, j, 0.0)]);
        t.push([p(ro, k, 0.0), p(ri, k, 0.0), p(ri, j, 0.0)]);
    }
    t
}

fn binary_stl(tris: &[[[f32; 3]; 3]]) -> Vec<u8> {
    let mut out = vec![0u8; 80];
    out[..5].copy_from_slice(b"solid"); // some programs start binary files this way too
    out.extend_from_slice(&(tris.len() as u32).to_le_bytes());
    for t in tris {
        out.extend_from_slice(&[0u8; 12]);
        for p in t {
            for v in p {
                out.extend_from_slice(&v.to_le_bytes());
            }
        }
        out.extend_from_slice(&[0u8; 2]);
    }
    out
}

fn text_stl(name: &str, tris: &[[[f32; 3]; 3]]) -> String {
    let mut s = format!("solid {name}\n");
    for t in tris {
        s += " facet normal 0 0 0\n  outer loop\n";
        for p in t {
            s += &format!("   vertex {:e} {} {}\n", p[0], p[1], p[2]);
        }
        s += "  endloop\n endfacet\n";
    }
    s + &format!("endsolid {name}\n")
}

fn packed(parts: &[(&str, &[[[f32; 3]; 3]])]) -> Vec<u8> {
    let mut out = b"TBXM".to_vec();
    out.extend_from_slice(&(parts.len() as u32).to_le_bytes());
    for (name, tris) in parts {
        out.extend_from_slice(&(name.len() as u32).to_le_bytes());
        out.extend_from_slice(name.as_bytes());
        out.extend_from_slice(&((tris.len() * 3) as u32).to_le_bytes());
        out.extend_from_slice(&(tris.len() as u32).to_le_bytes());
        for t in tris.iter() {
            for p in t {
                for v in p {
                    out.extend_from_slice(&v.to_le_bytes());
                }
            }
        }
        for i in 0..tris.len() * 3 {
            out.extend_from_slice(&(i as u32).to_le_bytes());
        }
    }
    out
}

fn area(l: &[[f64; 2]]) -> f64 {
    (0..l.len()).map(|i| { let (p, q) = (l[i], l[(i + 1) % l.len()]); p[0] * q[1] - q[0] * p[1] }).sum::<f64>() / 2.0
}

fn plane(origin: [f64; 3], normal: [f64; 3], u: [f64; 3]) -> Plane {
    Plane { origin, normal, u }
}

fn close(a: f64, b: f64, rel: f64) -> bool {
    (a - b).abs() <= rel * b.abs().max(1e-12)
}

#[test]
fn measures_a_box() {
    let mesh = read_stl(&binary_stl(&box_tris([1.0, 2.0, 3.0], [5.0, 4.0, 9.0]))).unwrap();
    let s = mesh.summary();
    assert_eq!((s.triangles, s.corners, s.parts.len()), (12, 8, 1));
    let p = &s.parts[0];
    assert_eq!((p.open_edges, p.tangled_edges), (0, 0));
    assert!(close(p.volume, 4.0 * 2.0 * 6.0, 1e-12) && close(p.area, 2.0 * (8.0 + 24.0 + 12.0), 1e-12));
    // centre of volume, from the reference point at the middle of the box
    assert!(p.moment.iter().all(|m| m.abs() < 1e-9));
    assert_eq!(s.reference, [3.0, 3.0, 6.0]);
    // second moments of a box about its centre: V a² / 12 on each axis, no products
    let v = p.volume;
    assert!(close(p.second[0], v * 16.0 / 12.0, 1e-12) && close(p.second[1], v * 4.0 / 12.0, 1e-12) && close(p.second[2], v * 36.0 / 12.0, 1e-12));
    assert!(p.second[3..].iter().all(|m| m.abs() < 1e-9));
    // twelve edges of a box are sharp; the diagonals across its faces are not
    assert_eq!(p.edge_count, 12);
    assert_eq!(mesh.edges.len(), 72);
}

#[test]
fn cuts_a_box_into_a_rectangle() {
    let mesh = read_stl(&binary_stl(&box_tris([0.0, 0.0, 0.0], [4.0, 2.0, 6.0]))).unwrap();
    let cut = mesh.slice(&plane([0.0, 0.0, 2.5], [0.0, 0.0, 1.0], [1.0, 0.0, 0.0]), &[]).unwrap();
    assert_eq!((cut.loops.len(), cut.open, cut.crossed), (1, 0, 8));
    // the points in the middle of the sides, where the plane meets the diagonals, are gone
    assert_eq!(cut.loops[0].len(), 4);
    assert!(close(area(&cut.loops[0]).abs(), 8.0, 1e-12));
    // a tilted plane through the middle: a longer rectangle
    let cut = mesh.slice(&plane([2.0, 1.0, 3.0], [1.0, 0.0, 1.0], [0.0, 1.0, 0.0]), &[]).unwrap();
    assert_eq!((cut.loops.len(), cut.open), (1, 0));
    assert!(close(area(&cut.loops[0]).abs(), 2.0 * 4.0 * 2f64.sqrt(), 1e-9));
    // a plane that misses
    let cut = mesh.slice(&plane([0.0, 0.0, 7.0], [0.0, 0.0, 1.0], [1.0, 0.0, 0.0]), &[]).unwrap();
    assert!(cut.loops.is_empty() && cut.open == 0);
    assert!(mesh.slice(&plane([0.0; 3], [0.0; 3], [1.0, 0.0, 0.0]), &[]).is_err());
    assert!(mesh.slice(&plane([0.0; 3], [0.0, 0.0, 1.0], [0.0, 0.0, 2.0]), &[]).is_err());
}

#[test]
fn cut_through_corners_still_closes() {
    // the plane x = y passes exactly through four corners and two face diagonals of a cube
    let mesh = read_stl(&binary_stl(&box_tris([0.0, 0.0, 0.0], [1.0, 1.0, 1.0]))).unwrap();
    let cut = mesh.slice(&plane([0.0; 3], [1.0, -1.0, 0.0], [0.0, 0.0, 1.0]), &[]).unwrap();
    assert_eq!((cut.loops.len(), cut.open), (1, 0), "{cut:?}");
    assert!(close(area(&cut.loops[0]).abs(), 2f64.sqrt(), 1e-9));
    // and a plane lying on a face gives that face or nothing, never loose ends
    for z in [0.0, 1.0] {
        let cut = mesh.slice(&plane([0.0, 0.0, z], [0.0, 0.0, 1.0], [1.0, 0.0, 0.0]), &[]).unwrap();
        assert_eq!(cut.open, 0);
        assert!(cut.loops.iter().all(|l| close(area(l).abs(), 1.0, 1e-9)));
    }
}

#[test]
fn tube_gives_two_outlines_and_the_right_volume() {
    let (ro, ri, len, n) = (2.0f32, 1.5f32, 10.0f32, 180);
    let mesh = read_stl(text_stl("tube", &tube_tris(ro, ri, len, n)).as_bytes()).unwrap();
    let p = &mesh.summary().parts[0];
    assert_eq!(p.name, "tube");
    assert_eq!((p.open_edges, p.tangled_edges), (0, 0));
    let ring = |r: f64| 0.5 * n as f64 * r * r * (std::f64::consts::TAU / n as f64).sin(); // area of the polygon
    let section = ring(ro as f64) - ring(ri as f64);
    assert!(close(p.volume, section * len as f64, 1e-5), "{}", p.volume);
    let cut = mesh.slice(&plane([0.0, 0.0, 3.3], [0.0, 0.0, 1.0], [1.0, 0.0, 0.0]), &[]).unwrap();
    assert_eq!((cut.loops.len(), cut.open), (2, 0));
    let mut areas: Vec<f64> = cut.loops.iter().map(|l| area(l).abs()).collect();
    areas.sort_by(|a, b| a.partial_cmp(b).unwrap());
    assert!(close(areas[1] - areas[0], section, 1e-5));
    // lengthways: two rectangles, the walls
    let cut = mesh.slice(&plane([0.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]), &[]).unwrap();
    assert_eq!((cut.loops.len(), cut.open), (2, 0), "{cut:?}");
    assert!(cut.loops.iter().all(|l| close(area(l).abs(), 0.5 * 10.0, 1e-4)));
}

#[test]
fn reads_the_same_model_from_every_format() {
    let tris = box_tris([0.0, 0.0, 0.0], [1.0, 2.0, 3.0]);
    let obj = "# a box\no crate\nv 0 0 0\nv 1 0 0\nv 1 2 0\nv 0 2 0\nv 0 0 3\nv 1 0 3\nv 1 2 3\nv 0 2 3\nf 1 4 3 2\nf 5/1/1 6/2/1 7/3/1 8/4/1\nf 1 2 6 5\nf -6 -5 -1 -2\nf 2 3 7 6\nf 1 5 8 4\n";
    let models: Vec<Mesh> = vec![
        read_stl(&binary_stl(&tris)).unwrap(),
        read_stl(text_stl("", &tris).as_bytes()).unwrap(),
        read_obj(obj.as_bytes()).unwrap(),
        read_packed(&packed(&[("crate", &tris)])).unwrap(),
    ];
    for m in &models {
        let s = m.summary();
        assert_eq!((s.triangles, s.corners), (12, 8));
        assert!(close(s.parts[0].volume, 6.0, 1e-12), "{}", s.parts[0].volume);
        assert_eq!(s.parts[0].open_edges, 0);
        assert_eq!((s.min, s.max), ([0.0; 3], [1.0, 2.0, 3.0]));
    }
    assert_eq!(models[2].summary().parts[0].name, "crate");
    assert_eq!(models[3].summary().parts[0].name, "crate");
    assert_eq!(models[1].summary().parts[0].name, "Body");
}

#[test]
fn parts_are_kept_apart_and_can_be_left_out() {
    // a bar inside a sleeve, touching nowhere: two parts of an assembly
    let (sleeve, bar) = (tube_tris(2.0, 1.5, 4.0, 48), box_tris([-0.5, -0.5, -1.0], [0.5, 0.5, 5.0]));
    let mesh = read_packed(&packed(&[("sleeve", &sleeve), ("bar", &bar)])).unwrap();
    let s = mesh.summary();
    assert_eq!(s.parts.len(), 2);
    assert_eq!(s.parts[1].first, s.parts[0].count);
    assert_eq!((s.min[2], s.max[2]), (-1.0, 5.0));
    let p = plane([0.0, 0.0, 2.0], [0.0, 0.0, 1.0], [1.0, 0.0, 0.0]);
    assert_eq!(mesh.slice(&p, &[]).unwrap().loops.len(), 3);
    let only_bar = mesh.slice(&p, &[true, false]).unwrap();
    assert_eq!(only_bar.loops.len(), 1);
    assert!(close(area(&only_bar.loops[0]).abs(), 1.0, 1e-9));
    // text STL with two solids
    let two = text_stl("a", &box_tris([0.0; 3], [1.0; 3])) + &text_stl("b", &box_tris([2.0; 3], [3.0; 3]));
    let names: Vec<String> = read_stl(two.as_bytes()).unwrap().summary().parts.iter().map(|p| p.name.clone()).collect();
    assert_eq!(names, ["a", "b"]);
}

#[test]
fn finds_gaps_and_mends_hairline_ones() {
    // a box with one triangle missing
    let mut tris = box_tris([0.0; 3], [1.0; 3]);
    tris.pop();
    let mesh = read_stl(&binary_stl(&tris)).unwrap();
    assert_eq!(mesh.summary().parts[0].open_edges, 3);
    // corners that differ in the last digit, as some programs write them: welded all the same
    let mut tris = box_tris([0.0; 3], [100.0, 50.0, 25.0]);
    for (k, t) in tris.iter_mut().enumerate() {
        for p in t.iter_mut() {
            p[k % 3] += 1e-5 * (k as f32 % 2.0);
        }
    }
    let mesh = read_stl(&binary_stl(&tris)).unwrap();
    let s = mesh.summary();
    assert_eq!((s.corners, s.parts[0].open_edges), (8, 0));
    let cut = mesh.slice(&plane([0.0, 0.0, 10.0], [0.0, 0.0, 1.0], [1.0, 0.0, 0.0]), &[]).unwrap();
    assert_eq!((cut.loops.len(), cut.open), (1, 0));
}

#[test]
fn says_what_is_wrong_with_a_file() {
    assert!(read_stl(b"hello").unwrap_err().contains("STL"));
    assert!(read_obj(b"v 0 0 0\nv 1 0 0\nf 1 2 9\n").unwrap_err().contains("corner"));
    assert!(read_obj(b"# nothing\n").unwrap_err().contains("No triangles"));
    assert!(read_packed(b"TBXM\x01\x00\x00\x00").unwrap_err().contains("damaged"));
    assert!(read_packed(b"nope").is_err());
    // a flat sheet has no volume but is still a model; one point repeated is not
    let flat = [[[0.0f32, 0.0, 0.0], [0.0, 0.0, 0.0], [0.0, 0.0, 0.0]]];
    assert!(read_stl(&binary_stl(&flat)).is_err());
}

#[test]
#[ignore = "speed: a million triangles"]
fn large_model_speed() {
    let tris = tube_tris(2.0, 1.5, 10.0, 125_000);
    let bytes = binary_stl(&tris);
    let t = std::time::Instant::now();
    let mesh = read_stl(&bytes).unwrap();
    let load = t.elapsed();
    let t = std::time::Instant::now();
    let cut = mesh.slice(&plane([0.0, 0.0, 3.3], [0.0, 0.0, 1.0], [1.0, 0.0, 0.0]), &[]).unwrap();
    println!("{} triangles: read in {load:?}, cut in {:?} ({} points)", tris.len(), t.elapsed(), cut.loops.iter().map(|l| l.len()).sum::<usize>());
}
