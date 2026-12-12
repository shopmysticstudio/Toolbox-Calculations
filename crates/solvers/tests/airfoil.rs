use std::f64::consts::PI;
use tbx_solvers::airfoil::{analyse, boundary_layer, Request};

/// NACA four-digit section, tail to nose along the top and back along the bottom.
fn naca4(code: &str, n: usize) -> Vec<[f64; 2]> {
    let d: Vec<f64> = code.chars().map(|c| c.to_digit(10).unwrap() as f64).collect();
    let (m, p, t) = (d[0] / 100.0, d[1] / 10.0, (d[2] * 10.0 + d[3]) / 100.0);
    let at = |x: f64, upper: bool| -> [f64; 2] {
        let yt = 5.0 * t * (0.2969 * x.sqrt() - 0.1260 * x - 0.3516 * x * x + 0.2843 * x.powi(3) - 0.1036 * x.powi(4));
        let (yc, dyc) = if m == 0.0 { (0.0, 0.0) } else if x < p { (m / (p * p) * (2.0 * p * x - x * x), 2.0 * m / (p * p) * (p - x)) } else { (m / ((1.0 - p) * (1.0 - p)) * (1.0 - 2.0 * p + 2.0 * p * x - x * x), 2.0 * m / ((1.0 - p) * (1.0 - p)) * (p - x)) };
        let th = dyc.atan();
        if upper { [x - yt * th.sin(), yc + yt * th.cos()] } else { [x + yt * th.sin(), yc - yt * th.cos()] }
    };
    let mut pts = Vec::new();
    for k in 0..=n {
        let x = 0.5 * (1.0 + (PI * k as f64 / n as f64).cos());
        pts.push(at(x, true));
    }
    for k in 1..n {
        let x = 0.5 * (1.0 - (PI * k as f64 / n as f64).cos());
        pts.push(at(x, false));
    }
    pts
}
fn deg(a: f64) -> f64 {
    a * PI / 180.0
}
fn run(code: &str, alphas: &[f64], re: f64) -> tbx_solvers::airfoil::Reply {
    analyse(&Request { points: naca4(code, 100), alphas: alphas.iter().map(|a| deg(*a)).collect(), reynolds: re, panels: 160 }).unwrap()
}

#[test]
fn symmetric_section_lift_matches_theory() {
    let r = run("0012", &[0.0, 5.0, -5.0], 3.0e6);
    println!("0012: thickness {:.4}; Cl(0) {:.5} Cl(5) {:.4} Cm(5) {:.4}", r.thickness, r.points[0].cl, r.points[1].cl, r.points[1].cm);
    assert!((r.thickness - 0.12).abs() < 0.002);
    assert!(r.points[0].cl.abs() < 1e-3 && r.points[0].cm.abs() < 1e-3);
    // inviscid lift slope of a 12 % section is about 2π (1 + 0.77 t/c) = 6.86 per radian
    assert!((r.points[1].cl - 0.598).abs() < 0.02, "Cl {}", r.points[1].cl);
    assert!((r.points[1].cl + r.points[2].cl).abs() < 1e-6);
    // the centre of pressure of a symmetric section sits close to the quarter chord
    assert!(r.points[1].cm.abs() < 0.012, "Cm {}", r.points[1].cm);
}

#[test]
fn cambered_sections_lift_at_zero_angle() {
    // thin-airfoil zero-lift angles: 2412 −2.08°, 4412 −4.15°; published inviscid Cl at 0°: about 0.25 and 0.50
    let a = run("2412", &[0.0, -2.1], 3.0e6);
    let b = run("4412", &[0.0], 3.0e6);
    println!("2412: Cl(0) {:.4} Cm {:.4} Cl(-2.1) {:.4};  4412: Cl(0) {:.4} Cm {:.4}", a.points[0].cl, a.points[0].cm, a.points[1].cl, b.points[0].cl, b.points[0].cm);
    assert!((a.points[0].cl - 0.25).abs() < 0.02);
    assert!((a.points[0].cm + 0.053).abs() < 0.008);
    assert!(a.points[1].cl.abs() < 0.03);
    assert!((b.points[0].cl - 0.50).abs() < 0.04);
    assert!((b.points[0].cm + 0.105).abs() < 0.015);
}

#[test]
fn pressure_peaks_where_it_should() {
    let r = run("0012", &[0.0, 6.0], 3.0e6);
    // stagnation pressure at the nose
    let nose = r.points[0].cp_upper[0][1].max(r.points[0].cp_lower[0][1]);
    assert!(nose > 0.9 && nose <= 1.0 + 1e-9, "nose Cp {nose}");
    // lowest pressure of a 0012 at zero angle is about −0.41, a little ahead of maximum thickness
    let (x, low) = r.points[0].cp_upper.iter().fold((0.0, f64::MAX), |m, p| if p[1] < m.1 { (p[0], p[1]) } else { m });
    println!("0012 at 0°: lowest Cp {low:.3} at x/c {x:.3}");
    assert!((low + 0.41).abs() < 0.03 && x > 0.08 && x < 0.2);
    // at 6° the suction peak is on the upper surface near the nose
    let (xu, lu) = r.points[1].cp_upper.iter().fold((0.0, f64::MAX), |m, p| if p[1] < m.1 { (p[0], p[1]) } else { m });
    assert!(lu < -1.5 && xu < 0.03, "peak {lu} at {xu}");
}

#[test]
fn flat_plate_boundary_layers_match_the_classic_results() {
    let n = 400;
    let s: Vec<f64> = (1..=n).map(|k| k as f64 / n as f64).collect();
    let ue = vec![1.0; n];
    // laminar, Blasius: drag coefficient of one side 1.328 / √Re
    let re = 2.0e5;
    let l = boundary_layer(&s, &ue, 1.0 / re, false).unwrap();
    assert_eq!(l.transition, n);
    let cd = 2.0 * l.theta;
    println!("laminar plate Re 2e5: Cd {:.6} (Blasius {:.6})", cd, 1.328 / re.sqrt());
    assert!((cd - 1.328 / re.sqrt()).abs() < 0.02 * 1.328 / re.sqrt());
    // turbulent from the leading edge: about 0.074 / Re^0.2
    let re = 1.0e7;
    let t = boundary_layer(&s, &ue, 1.0 / re, true).unwrap();
    let cd = 2.0 * t.theta;
    println!("turbulent plate Re 1e7: Cd {:.6} (power law {:.6}), H {:.3}", cd, 0.074 / re.powf(0.2), t.shape);
    assert!((cd - 0.074 / re.powf(0.2)).abs() < 0.12 * 0.074 / re.powf(0.2));
    assert!(t.shape > 1.25 && t.shape < 1.5);
    // natural transition on a plate at Re 5e6 falls somewhere in the first half
    let m = boundary_layer(&s, &ue, 1.0 / 5.0e6, false).unwrap();
    println!("plate Re 5e6: transition at {:.3}", s[m.transition]);
    assert!(s[m.transition] > 0.2 && s[m.transition] < 0.7);
}

#[test]
fn profile_drag_is_in_the_measured_range() {
    // NACA 0012, Re 3 million, smooth: measured minimum drag coefficient about 0.0058
    let r = run("0012", &[0.0, 4.0, 8.0, 14.0], 3.0e6);
    for p in &r.points {
        println!("0012 α {:>4.1}°: Cl {:.3} Cd {:?} transition {:.2}/{:.2} separation {:?}/{:?}", p.alpha.to_degrees(), p.cl, p.cd, p.upper.transition, p.lower.transition, p.upper.separation, p.lower.separation);
    }
    let cd0 = r.points[0].cd.unwrap();
    assert!(cd0 > 0.0045 && cd0 < 0.0075, "Cd {cd0}");
    // drag rises with angle, and transition moves forward on the upper surface
    assert!(r.points[2].cd.unwrap() > cd0);
    assert!(r.points[2].upper.transition < r.points[0].upper.transition);
    assert!(r.points[0].upper.separation.is_none());
    // well past the stall angle the upper surface is predicted to separate
    assert!(r.points[3].upper.separation.is_some());
    // lower Reynolds number, more drag
    let low = run("0012", &[0.0], 5.0e5);
    assert!(low.points[0].cd.unwrap() > cd0);
}

#[test]
fn copes_with_coarse_and_blunt_outlines() {
    // 30 points a side, the way many coordinate files come
    let coarse = analyse(&Request { points: naca4("2412", 30), alphas: vec![deg(2.0)], reynolds: 1.0e6, panels: 160 }).unwrap();
    let fine = run("2412", &[2.0], 1.0e6);
    println!("2412 at 2°: coarse Cl {:.4}, fine Cl {:.4}", coarse.points[0].cl, fine.points[0].cl);
    assert!((coarse.points[0].cl - fine.points[0].cl).abs() < 0.015);
    // reversed winding and a different scale give the same answer
    let mut flipped = naca4("2412", 100);
    flipped.reverse();
    let scaled: Vec<[f64; 2]> = flipped.iter().map(|p| [p[0] * 0.3 + 2.0, p[1] * 0.3]).collect();
    let s = analyse(&Request { points: scaled, alphas: vec![deg(2.0)], reynolds: 1.0e6, panels: 160 }).unwrap();
    println!("flipped and scaled: Cl {:.8} against {:.8}, chord {}", s.points[0].cl, fine.points[0].cl, s.chord);
    assert!((s.points[0].cl - fine.points[0].cl).abs() < 1e-6 && (s.chord - 0.3 * fine.chord).abs() < 1e-9);
    // a tail cut off square at 98 % chord still analyses
    let blunt: Vec<[f64; 2]> = naca4("0012", 100).into_iter().filter(|p| p[0] <= 0.98).collect();
    let b = analyse(&Request { points: blunt, alphas: vec![deg(4.0)], reynolds: 1.0e6, panels: 160 }).unwrap();
    println!("blunt 0012 at 4°: Cl {:.4}", b.points[0].cl);
    assert!((b.points[0].cl - 0.48).abs() < 0.05);
    assert!(analyse(&Request { points: vec![[0.0, 0.0], [1.0, 0.0], [0.5, 0.1]], alphas: vec![0.0], reynolds: 1e6, panels: 160 }).is_err());
}
