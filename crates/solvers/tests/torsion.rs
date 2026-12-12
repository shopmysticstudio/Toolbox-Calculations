use tbx_solvers::torsion::{analyse, Reply, Request};

fn run(outer: Vec<[f64; 2]>, holes: Vec<Vec<[f64; 2]>>, elements: usize) -> Reply {
    analyse(&Request { outer, holes, elements }).unwrap()
}
fn circle(r: f64, n: usize) -> Vec<[f64; 2]> {
    (0..n).map(|k| { let a = k as f64 / n as f64 * std::f64::consts::TAU; [r * a.cos(), r * a.sin()] }).collect()
}
fn rect(x0: f64, y0: f64, x1: f64, y1: f64) -> Vec<[f64; 2]> {
    vec![[x0, y0], [x1, y0], [x1, y1], [x0, y1]]
}
fn err(got: f64, want: f64) -> f64 {
    (got - want).abs() / want.abs()
}

#[test]
fn round_sections_do_not_warp() {
    let r = run(circle(0.02, 360), vec![], 720);
    let want = std::f64::consts::PI * 0.02f64.powi(4) / 2.0;
    println!("round bar: J {:.6e} (exact {want:.6e})", r.j);
    // the outline is a polygon of 360 sides, a shade smaller than the circle
    assert!(err(r.j, want) < 5e-4 && err(r.polar, want) < 3e-4);
    let tube = run(circle(0.02, 360), vec![circle(0.015, 360)], 900);
    let want = std::f64::consts::PI * (0.02f64.powi(4) - 0.015f64.powi(4)) / 2.0;
    println!("round tube: J {:.6e} (exact {want:.6e})", tube.j);
    assert!(err(tube.j, want) < 3e-3);
    assert!(tube.shear_centre[0].abs() < 1e-6 && tube.shear_centre[1].abs() < 1e-6);
}

#[test]
fn solid_sections_match_the_series_solutions() {
    // square: J = 0.140577 a⁴; 2 by 1 rectangle: 0.228682 a b³ (Timoshenko & Goodier)
    let sq = run(rect(0.0, 0.0, 1.0, 1.0), vec![], 800);
    println!("square: J {:.6} (0.140577), {} elements", sq.j, sq.elements);
    assert!(err(sq.j, 0.140577) < 5e-4);
    let re = run(rect(0.0, 0.0, 2.0, 1.0), vec![], 800);
    println!("2:1 rectangle: J {:.6} (0.457364)", re.j);
    assert!(err(re.j, 0.457364) < 5e-4);
    // the answer does not depend on where or how large the outline is drawn
    let moved = run(rect(5.0, -3.0, 5.2, -2.9), vec![], 800);
    assert!(err(moved.j, 0.457364 * 0.1f64.powi(4)) < 5e-4);
    assert!((moved.shear_centre[0] - 5.1).abs() < 1e-5 && (moved.shear_centre[1] + 2.95).abs() < 1e-5);
    // equilateral triangle of side a: √3 a⁴ / 80; ellipse: π a³ b³ / (a² + b²)
    let tri = run(vec![[0.0, 0.0], [1.0, 0.0], [0.5, 3f64.sqrt() / 2.0]], vec![], 900);
    println!("triangle: J {:.6} ({:.6})", tri.j, 3f64.sqrt() / 80.0);
    assert!(err(tri.j, 3f64.sqrt() / 80.0) < 5e-4);
    let ell: Vec<[f64; 2]> = circle(1.0, 400).iter().map(|p| [2.0 * p[0], p[1]]).collect();
    let e = run(ell, vec![], 800);
    println!("ellipse: J {:.5} ({:.5})", e.j, std::f64::consts::PI * 8.0 / 5.0);
    assert!(err(e.j, std::f64::consts::PI * 8.0 / 5.0) < 3e-3);
}

#[test]
fn closed_thin_walls_carry_torsion_by_shear_flow() {
    // square tube, 100 outside, wall 5: Bredt on the middle line gives 4 A² t / s = 95³ × 5
    let r = run(rect(0.0, 0.0, 100.0, 100.0), vec![rect(5.0, 5.0, 95.0, 95.0)], 1200);
    let bredt = 95f64.powi(3) * 5.0;
    println!("square tube: J {:.4e} (Bredt {bredt:.4e})", r.j);
    // Bredt leaves out the walls' own twisting and the extra material in the corners: a few per cent low
    assert!(r.j > bredt && err(r.j, bredt) < 0.04);
    // slit the tube and almost all of that is lost: an open section has only Σ b t³ / 3
    let slit = vec![[0.0, 0.0], [49.5, 0.0], [49.5, 5.0], [5.0, 5.0], [5.0, 95.0], [95.0, 95.0], [95.0, 5.0], [50.5, 5.0], [50.5, 0.0], [100.0, 0.0], [100.0, 100.0], [0.0, 100.0]];
    let open = run(slit, vec![], 800);
    let strip = (4.0 * 95.0 - 1.0) * 125.0 / 3.0;
    println!("slit tube: J {:.4e} (strips {strip:.4e}); closed is {:.0} times stiffer", open.j, r.j / open.j);
    assert!(err(open.j, strip) < 0.02);
    // a thin strip, where J is a quarter of a per cent of the polar moment: b t³ / 3 less the loss at its ends
    let thin = run(rect(0.0, 0.0, 200.0, 5.0), vec![], 800);
    let exact = 200.0 * 125.0 / 3.0 * (1.0 - 0.630 * 5.0 / 200.0);
    println!("strip 200 by 5: J {:.1} (series {exact:.1})", thin.j);
    assert!(err(thin.j, exact) < 3e-3);
    // two cells side by side
    let two = run(rect(0.0, 0.0, 200.0, 100.0), vec![rect(5.0, 5.0, 97.5, 95.0), rect(102.5, 5.0, 195.0, 95.0)], 1600);
    // by symmetry the middle wall carries no shear flow, so it is one cell 195 by 95: 4 A² t / s
    let bredt = 4.0 * (195.0f64 * 95.0).powi(2) * 5.0 / (2.0 * (195.0 + 95.0));
    println!("two-cell box: J {:.4e} (Bredt, outer walls {bredt:.4e})", two.j);
    assert!(err(two.j, bredt) < 0.03);
}

#[test]
fn shear_centre_of_open_sections() {
    // channel: web 200 high, flanges 100, wall 10 (middle-line sizes 190 and 95): e = 3 b² / (6 b + h) outside the web
    let ch = vec![[0.0, 0.0], [100.0, 0.0], [100.0, 10.0], [10.0, 10.0], [10.0, 190.0], [100.0, 190.0], [100.0, 200.0], [0.0, 200.0]];
    let r = run(ch, vec![], 1500);
    let (b, h) = (95.0f64, 190.0f64);
    let e = 3.0 * b * b / (6.0 * b + h);
    println!("channel: shear centre x {:.2} (thin-wall {:.2}), y {:.2}; J {:.4e} (strips {:.4e})", r.shear_centre[0], 5.0 - e, r.shear_centre[1], r.j, (h + 2.0 * b) * 1000.0 / 3.0);
    assert!((r.shear_centre[0] - (5.0 - e)).abs() < 1.5, "{}", r.shear_centre[0]);
    assert!((r.shear_centre[1] - 100.0).abs() < 1e-3);
    assert!(err(r.j, (h + 2.0 * b) * 1000.0 / 3.0) < 0.02);
    // equal angle: where the middle lines of the legs meet
    let an = vec![[0.0, 0.0], [100.0, 0.0], [100.0, 8.0], [8.0, 8.0], [8.0, 100.0], [0.0, 100.0]];
    let r = run(an, vec![], 1500);
    println!("angle: shear centre {:.2}, {:.2} (legs meet at 4, 4)", r.shear_centre[0], r.shear_centre[1]);
    assert!((r.shear_centre[0] - 4.0).abs() < 2.0 && (r.shear_centre[1] - 4.0).abs() < 2.0);
    // doubly symmetric: at the centroid
    let i = vec![[0.0, 0.0], [100.0, 0.0], [100.0, 10.0], [55.0, 10.0], [55.0, 190.0], [100.0, 190.0], [100.0, 200.0], [0.0, 200.0], [0.0, 190.0], [45.0, 190.0], [45.0, 10.0], [0.0, 10.0]];
    let r = run(i, vec![], 1500);
    println!("I-beam: J {:.4e} (strips {:.4e})", r.j, (2.0 * 100.0 + 190.0) * 1000.0 / 3.0);
    assert!((r.shear_centre[0] - 50.0).abs() < 1e-3 && (r.shear_centre[1] - 100.0).abs() < 1e-3);
    assert!(err(r.j, (2.0 * 100.0 + 190.0) * 1000.0 / 3.0) < 0.06);
}

#[test]
fn settles_as_elements_are_added_and_copes_with_either_winding() {
    let coarse = run(rect(0.0, 0.0, 1.0, 1.0), vec![], 200).j;
    let fine = run(rect(0.0, 0.0, 1.0, 1.0), vec![], 1600).j;
    println!("square: {coarse:.6} with 200 elements, {fine:.6} with 1600");
    assert!(err(coarse, 0.140577) < 2e-3 && err(fine, 0.140577) < 1e-4);
    let mut back = rect(0.0, 0.0, 100.0, 100.0);
    back.reverse();
    let a = run(back, vec![rect(5.0, 5.0, 95.0, 95.0)], 800).j;
    let mut hole = rect(5.0, 5.0, 95.0, 95.0);
    hole.reverse();
    let b = run(rect(0.0, 0.0, 100.0, 100.0), vec![hole], 800).j;
    assert!(err(a, b) < 1e-9);
    assert!(analyse(&Request { outer: vec![[0.0, 0.0], [1.0, 0.0]], holes: vec![], elements: 100 }).is_err());
    assert!(analyse(&Request { outer: rect(0.0, 0.0, 1.0, 1.0), holes: vec![rect(-1.0, -1.0, 2.0, 2.0)], elements: 100 }).is_err());
}
