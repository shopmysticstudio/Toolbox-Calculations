use tbx_solvers::flow2d::{Body, Collision, Config, Profile, Sim, Walls};

fn circle(cx: f64, cy: f64, r: f64, n: usize) -> Body {
    Body { points: (0..n).map(|k| { let a = k as f64 / n as f64 * std::f64::consts::TAU; [cx + r * a.cos(), cy + r * a.sin()] }).collect() }
}

/// Schäfer and Turek's channel benchmark: a cylinder slightly off centre between two walls.
fn benchmark(cells_per_diameter: f64, mean_speed: f32, reynolds: f32, collision: Collision) -> Sim {
    let s = cells_per_diameter / 0.1; // cells per metre: the cylinder is 0.1 m across
    let cfg = Config {
        nx: (2.2 * s).round() as usize,
        ny: (0.41 * s).round() as usize,
        speed: mean_speed,
        viscosity: mean_speed * cells_per_diameter as f32 / reynolds,
        smagorinsky: 0.0,
        walls: Walls::NoSlip,
        profile: Profile::Parabolic,
        ramp_steps: 2000,
        sponge: false,
        collision,
        bodies: vec![circle(0.2 * s, 0.2 * s, 0.05 * s, 240)],
    };
    Sim::new(&cfg).unwrap()
}

#[test]
fn steady_cylinder_in_a_channel_matches_the_benchmark() {
    // reference values: drag coefficient 5.5795, lift coefficient 0.0106 (Schäfer & Turek 1996, case 2D-1)
    // the plain scheme, and the entropic one the app runs
    for collision in [Collision::Bgk, Collision::Entropic] {
        let (d, u) = (20.0, 0.04f32);
        let mut sim = benchmark(d, u, 20.0, collision);
        sim.run(36_000);
        sim.run(2_000);
        let before = sim.force_mean[0][0];
        sim.run(2_000);
        assert!(!sim.diverged);
        let scale = 2.0 / (u as f64 * u as f64 * d);
        let (cd, cl) = (sim.force_mean[0][0] * scale, sim.force_mean[0][1] * scale);
        println!("2D-1 {collision:?}: Cd {cd:.4} (5.5795)  Cl {cl:.4} (0.0106)  settled to {:.2e}", (sim.force_mean[0][0] - before).abs() / before);
        assert!((sim.force_mean[0][0] - before).abs() < 1e-2 * before, "not steady");
        assert!((cd - 5.5795).abs() < 0.03 * 5.5795, "Cd {cd}");
        assert!((cl - 0.0106).abs() < 0.01, "Cl {cl}");
    }
}

#[test]
#[ignore = "takes about a minute; run with --ignored"]
fn shedding_cylinder_in_a_channel_matches_the_benchmark() {
    // reference: Cd max 3.22 to 3.24, Cl max 0.99 to 1.01, Strouhal 0.295 to 0.305 (case 2D-2, Re 100)
    let (d, u) = (30.0, 0.06f32);
    let mut sim = benchmark(d, u, 100.0, Collision::Entropic);
    sim.run(60_000);
    let scale = 2.0 / (u as f64 * u as f64 * d);
    let (mut cd_max, mut cl_max, mut cl_min) = (f64::MIN, f64::MIN, f64::MAX);
    let mut crossings = Vec::new();
    let mut last = 0.0;
    for k in 0..40_000u64 {
        sim.step();
        let (cd, cl) = (sim.force[0][0] * scale, sim.force[0][1] * scale);
        cd_max = cd_max.max(cd);
        cl_max = cl_max.max(cl);
        cl_min = cl_min.min(cl);
        if k > 0 && last < 0.0 && cl >= 0.0 {
            crossings.push(k as f64);
        }
        last = cl;
    }
    let period = (crossings[crossings.len() - 1] - crossings[0]) / (crossings.len() - 1) as f64;
    let st = d / (period * u as f64);
    println!("2D-2: Cd max {cd_max:.3} (3.23)  Cl max {cl_max:.3} (1.00)  Cl min {cl_min:.3}  St {st:.4} (0.30)");
    assert!(!sim.diverged);
    assert!((cd_max - 3.23).abs() < 0.06 * 3.23, "Cd max {cd_max}");
    assert!((cl_max - 1.0).abs() < 0.12, "Cl max {cl_max}");
    assert!((st - 0.30).abs() < 0.015, "St {st}");
}

#[test]
fn symmetric_body_in_an_open_stream_has_no_lift_and_positive_drag() {
    let cfg = Config { nx: 240, ny: 121, speed: 0.08, viscosity: 0.08 * 16.0 / 30.0, smagorinsky: 0.14, walls: Walls::Slip, profile: Profile::Uniform, ramp_steps: 600, sponge: true, collision: Collision::Bgk, bodies: vec![circle(70.0, 60.5, 8.0, 120)] };
    let mut sim = Sim::new(&cfg).unwrap();
    sim.run(7000);
    sim.run(1000);
    assert!(!sim.diverged);
    let scale = 2.0 / (0.08f64 * 0.08 * 16.0);
    let (cd, cl) = (sim.force_mean[0][0] * scale, sim.force_mean[0][1] * scale);
    println!("open stream, Re 30: Cd {cd:.3}  Cl {cl:.5}");
    assert!(cl.abs() < 1e-3, "Cl {cl}");
    // unbounded value at Re 30 is about 1.7; the tunnel's blockage raises it
    assert!(cd > 1.8 && cd < 2.4, "Cd {cd}");
    // the undisturbed stream far above the body runs at about the inlet speed
    let far = sim.ux[115 * 240 + 30];
    assert!((far - 0.08).abs() < 0.008, "free stream {far}");
}

#[test]
fn stays_stable_far_beyond_what_the_grid_resolves() {
    // a flat plate square to the flow, filling a third of the tunnel, at a Reynolds number of a million:
    // the sub-grid model has to hold it together
    let plate = Body { points: vec![[100.0, 40.0], [104.0, 40.0], [104.0, 80.0], [100.0, 80.0]] };
    let u = 0.047f32;
    let cfg = Config { nx: 360, ny: 120, speed: u, viscosity: u * 40.0 / 1.0e6, smagorinsky: 0.14, walls: Walls::Slip, profile: Profile::Uniform, ramp_steps: 800, sponge: true, collision: Collision::Bgk, bodies: vec![plate] };
    let mut sim = Sim::new(&cfg).unwrap();
    let done = sim.run(30_000);
    println!("plate: {} steps, diverged {}, drag coefficient {:.2}", done, sim.diverged, sim.force_mean[0][0] * 2.0 / ((u * u) as f64 * 40.0));
    assert!(!sim.diverged && done == 30_000);
    let peak = sim.ux.iter().fold(0.0f32, |m, v| m.max(v.abs()));
    assert!(peak < 0.4, "peak speed {peak}");
}

#[test]
fn rejects_bad_input() {
    let base = Config { nx: 100, ny: 40, speed: 0.08, viscosity: 0.01, smagorinsky: 0.1, walls: Walls::Slip, profile: Profile::Uniform, ramp_steps: 100, sponge: true, collision: Collision::Entropic, bodies: vec![] };
    assert!(Sim::new(&Config { nx: 4, ..base.clone() }).is_err());
    assert!(Sim::new(&Config { speed: 0.5, ..base.clone() }).is_err());
    assert!(Sim::new(&Config { bodies: vec![Body { points: vec![[1.0, 1.0], [2.0, 2.0]] }], ..base.clone() }).is_err());
    assert!(Sim::new(&base).is_ok());
}

#[test]
#[ignore = "exploration: how low the viscosity can go, and how fast the kernel is"]
fn explore_stability() {
    use std::io::Write;
    let pick = std::env::var("MODEL").unwrap_or_default();
    let cs: f32 = std::env::var("CS").ok().and_then(|v| v.parse().ok()).unwrap_or(0.0);
    let steps: u32 = std::env::var("STEPS").ok().and_then(|v| v.parse().ok()).unwrap_or(20_000);
    let model = match pick.as_str() { "bgk" => Collision::Bgk, "reg" => Collision::Regularized, _ => Collision::Entropic };
    let wedge = Body { points: vec![[100.0, 100.0], [160.0, 80.0], [160.0, 82.0], [104.0, 101.0], [160.0, 118.0], [160.0, 120.0]] };
    for (name, body, len) in [
        ("plate", Body { points: vec![[100.0, 80.0], [104.0, 80.0], [104.0, 120.0], [100.0, 120.0]] }, 40.0f32),
        ("cylinder", circle(100.0, 100.0, 20.0, 120), 40.0),
        ("wedge", wedge, 40.0),
    ] {
        for speed in [0.07f32, 0.1, 0.14] {
            for nu in [2e-3f32, 2e-4, 1e-6] {
                let cfg = Config { nx: 400, ny: 200, speed, viscosity: nu, smagorinsky: cs, walls: Walls::Slip, profile: Profile::Uniform, ramp_steps: 1500, sponge: true, collision: model, bodies: vec![body.clone()] };
                let mut sim = Sim::new(&cfg).unwrap();
                let t = std::time::Instant::now();
                let done = sim.run(steps);
                let rate = done as f64 * sim.fluid_cells() as f64 / t.elapsed().as_secs_f64() / 1e6;
                let peak = sim.ux.iter().zip(&sim.uy).fold(0.0f32, |m, (a, b)| m.max((a * a + b * b).sqrt()));
                println!("{name:9} {model:?} cs {cs} u {speed} nu {nu:.0e} Re {:>9.0}: {:>5} steps {:8} peak {:.3} Cd {:.2}  {rate:.0} M cells/s", speed * len / nu, done, if sim.diverged { "DIVERGED" } else { "ok" }, peak, sim.force_mean[0][0] * 2.0 / ((speed * speed * len) as f64));
                std::io::stdout().flush().ok();
            }
        }
    }
}
