//! Speed of the flow kernel: `cargo run --release --example flowbench`
use tbx_solvers::flow2d::{Body, Collision, Config, Profile, Sim, Walls};

fn main() {
    for model in [Collision::Bgk, Collision::Regularized, Collision::Entropic] {
        for cs in [0.0f32, 0.12] {
            let body = Body { points: (0..90).map(|k| { let a = k as f64 / 90.0 * std::f64::consts::TAU; [100.0 + 20.0 * a.cos(), 100.0 + 20.0 * a.sin()] }).collect() };
            let cfg = Config { nx: 400, ny: 200, speed: 0.06, viscosity: 0.01, smagorinsky: cs, walls: Walls::Slip, profile: Profile::Uniform, ramp_steps: 500, sponge: true, collision: model, bodies: vec![body] };
            let mut sim = Sim::new(&cfg).unwrap();
            sim.run(200);
            let t = std::time::Instant::now();
            let done = sim.run(2000);
            println!("{model:?} cs {cs}: {:.0} million cell updates a second", done as f64 * sim.fluid_cells() as f64 / t.elapsed().as_secs_f64() / 1e6);
        }
    }
}
