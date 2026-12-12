use std::f64::consts::PI;
use tbx_solvers::pipes::{friction_factor, solve, Fluid, Link, LinkKind, Network, Node};
use tbx_solvers::solve_json;

const G: f64 = 9.80665;
fn water() -> Fluid {
    Fluid { density: 998.2, viscosity: 1.002e-3 }
}
fn tank(id: &str, head: f64) -> Node {
    Node { id: id.into(), elevation: 0.0, fixed_head: Some(head), demand: 0.0 }
}
fn junction(id: &str, elevation: f64, demand: f64) -> Node {
    Node { id: id.into(), elevation, fixed_head: None, demand }
}
fn pipe(id: &str, from: &str, to: &str, length: f64, diameter: f64) -> Link {
    Link { id: id.into(), from: from.into(), to: to.into(), open: true, kind: LinkKind::Pipe { length, diameter, roughness: 4.5e-5, k_loss: 0.0, check: false } }
}
fn valve(id: &str, from: &str, to: &str, diameter: f64, k_loss: f64) -> Link {
    Link { id: id.into(), from: from.into(), to: to.into(), open: true, kind: LinkKind::Valve { diameter, k_loss, check: false } }
}
fn net(nodes: Vec<Node>, links: Vec<Link>) -> Network {
    Network { fluid: water(), gravity: G, nodes, links }
}
fn close(a: f64, b: f64, rel: f64) -> bool {
    (a - b).abs() <= rel * a.abs().max(b.abs()).max(1e-300)
}
/// Friction head loss by the textbook formula, written independently of the solver.
fn darcy(q: f64, length: f64, d: f64, rough: f64, fluid: &Fluid) -> f64 {
    let v = q / (PI * d * d / 4.0);
    let re = fluid.density * v * d / fluid.viscosity;
    friction_factor(re, rough / d) * length / d * v * v / (2.0 * G)
}

#[test]
fn colebrook_satisfies_its_own_equation() {
    for &(re, rr) in &[(1.0e4, 0.0), (1.0e5, 1.0e-4), (3.0e6, 0.002), (5.0e3, 0.01)] {
        let f = friction_factor(re, rr);
        let lhs = 1.0 / f.sqrt();
        let rhs = -2.0 * (rr / 3.7 + 2.51 / (re * f.sqrt())).log10();
        assert!((lhs - rhs).abs() < 1e-9, "Re {re} rr {rr}");
    }
    // Moody chart values
    assert!(close(friction_factor(1.0e5, 1.0e-4), 0.0185, 0.01));
    assert!(close(friction_factor(1.0e6, 0.001), 0.0199, 0.01));
    assert!(close(friction_factor(1000.0, 0.01), 0.064, 1e-12));
}

#[test]
fn single_pipe_between_two_tanks_loses_exactly_the_head_difference() {
    let s = solve(&net(vec![tank("A", 10.0), tank("B", 0.0)], vec![pipe("P", "A", "B", 100.0, 0.1)])).unwrap();
    assert!(s.converged);
    let q = s.links[0].flow;
    assert!(q > 0.0);
    assert!(close(darcy(q, 100.0, 0.1, 4.5e-5, &water()), 10.0, 1e-7));
    // about 3.2 m/s for 100 m of DN100 steel under 10 m of head
    assert!(s.links[0].velocity > 2.8 && s.links[0].velocity < 3.6, "{}", s.links[0].velocity);
    assert_eq!(s.links[0].regime, "turbulent");
    assert!(close(s.nodes[0].inflow, q, 1e-9) && close(s.nodes[1].inflow, -q, 1e-9));
}

#[test]
fn laminar_flow_matches_hagen_poiseuille() {
    let oil = Fluid { density: 870.0, viscosity: 0.04 };
    let (l, d, dh) = (20.0, 0.02, 3.0);
    let n = Network { fluid: oil.clone(), gravity: G, nodes: vec![tank("A", dh), tank("B", 0.0)], links: vec![pipe("P", "A", "B", l, d)] };
    let s = solve(&n).unwrap();
    let expected = PI * oil.density * G * dh * d.powi(4) / (128.0 * oil.viscosity * l);
    assert!(close(s.links[0].flow, expected, 1e-9));
    assert_eq!(s.links[0].regime, "laminar");
}

#[test]
fn parallel_resistances_share_flow_by_the_square_root_rule() {
    // two valves side by side feeding one demand: h = r Q², so Q1/Q2 = sqrt(r2/r1)
    let demand = 0.004;
    let s = solve(&net(
        vec![tank("T", 20.0), junction("J", 0.0, demand)],
        vec![valve("V1", "T", "J", 0.05, 4.0), valve("V2", "T", "J", 0.05, 16.0)],
    ))
    .unwrap();
    assert!(s.converged);
    let (q1, q2) = (s.links[0].flow, s.links[1].flow);
    assert!(close(q1 + q2, demand, 1e-9));
    assert!(close(q1 / q2, 2.0, 1e-7));
    let area = PI * 0.05 * 0.05 / 4.0;
    let loss = 4.0 * (q1 / area).powi(2) / (2.0 * G);
    assert!(close(s.nodes[1].head.unwrap(), 20.0 - loss, 1e-9));
    assert!(close(s.nodes[1].pressure.unwrap(), 998.2 * G * (20.0 - loss), 1e-9));
}

#[test]
fn pump_runs_where_its_curve_meets_the_system_curve() {
    let lift = 12.0;
    let s = solve(&net(
        vec![tank("LOW", 0.0), junction("S", 0.0, 0.0), junction("D", 0.0, 0.0), tank("HIGH", lift)],
        vec![
            pipe("P1", "LOW", "S", 5.0, 0.08),
            Link { id: "PU".into(), from: "S".into(), to: "D".into(), open: true, kind: LinkKind::Pump { shutoff_head: 30.0, design_flow: 0.006, design_head: 22.0, speed: 1.0 } },
            pipe("P2", "D", "HIGH", 60.0, 0.065),
        ],
    ))
    .unwrap();
    assert!(s.converged, "iterations {}", s.iterations);
    let q = s.links[1].flow;
    let pump_head = 30.0 - (30.0 - 22.0) * (q / 0.006f64).powi(2);
    let system = lift + darcy(q, 5.0, 0.08, 4.5e-5, &water()) + darcy(q, 60.0, 0.065, 4.5e-5, &water());
    assert!(close(pump_head, system, 1e-7), "{pump_head} vs {system}");
    assert!(close(-s.links[1].head_loss, pump_head, 1e-7));
    assert!(close(s.links[0].flow, q, 1e-9) && close(s.links[2].flow, q, 1e-9));
    assert!(close(s.links[1].max_flow.unwrap(), 0.006 * (30.0f64 / 8.0).sqrt(), 1e-12));
    // suction side sits below the low tank level by the suction pipe loss
    assert!(s.nodes[1].head.unwrap() < 0.0);
}

#[test]
fn slower_pump_delivers_less() {
    let build = |speed: f64| {
        net(
            vec![tank("LOW", 0.0), junction("D", 0.0, 0.0), tank("HIGH", 8.0)],
            vec![
                Link { id: "PU".into(), from: "LOW".into(), to: "D".into(), open: true, kind: LinkKind::Pump { shutoff_head: 30.0, design_flow: 0.006, design_head: 22.0, speed } },
                pipe("P", "D", "HIGH", 60.0, 0.065),
            ],
        )
    };
    let full = solve(&build(1.0)).unwrap().links[0].flow;
    let slow = solve(&build(0.7)).unwrap().links[0].flow;
    assert!(slow > 0.0 && slow < full);
    // at 50 % speed the shutoff head (7.5 m) is below the 8 m lift: nothing moves and nothing flows back
    let stalled = solve(&build(0.5)).unwrap();
    assert!(stalled.converged);
    assert_eq!(stalled.links[0].flow, 0.0);
    assert_eq!(stalled.links[0].state, "blocked");
}

#[test]
fn check_valve_stops_reverse_flow() {
    let mut uphill = valve("CV", "LOW", "HIGH", 0.05, 2.0);
    if let LinkKind::Valve { check, .. } = &mut uphill.kind {
        *check = true;
    }
    let s = solve(&net(vec![tank("LOW", 0.0), tank("HIGH", 10.0)], vec![uphill.clone()])).unwrap();
    assert!(s.converged);
    assert_eq!(s.links[0].state, "blocked");
    assert_eq!(s.links[0].flow, 0.0);
    // turned round, it passes flow
    let mut downhill = uphill;
    downhill.from = "HIGH".into();
    downhill.to = "LOW".into();
    let s = solve(&net(vec![tank("LOW", 0.0), tank("HIGH", 10.0)], vec![downhill])).unwrap();
    assert_eq!(s.links[0].state, "open");
    let v = (2.0 * G * 10.0 / 2.0f64).sqrt();
    assert!(close(s.links[0].velocity, v, 1e-7));
}

#[test]
fn closed_valve_cuts_off_what_is_behind_it() {
    let mut shut = valve("V", "A", "B", 0.05, 0.2);
    shut.open = false;
    let s = solve(&net(
        vec![tank("T", 15.0), junction("A", 0.0, 0.0), junction("B", 0.0, 0.001), junction("LONE", 0.0, 0.0)],
        vec![pipe("P", "T", "A", 10.0, 0.05), shut],
    ))
    .unwrap();
    assert!(s.converged);
    assert!(s.nodes[1].supplied && close(s.nodes[1].head.unwrap(), 15.0, 1e-9));
    assert!(!s.nodes[2].supplied && s.nodes[2].pressure.is_none());
    assert!(!s.nodes[3].supplied && s.nodes[3].head.is_none());
    assert_eq!(s.links[1].state, "closed");
    assert_eq!(s.links[1].flow, 0.0);
}

#[test]
fn branched_network_balances_mass_and_energy() {
    // tank -> J1 -> (J2 with demand, J3 with demand) plus a cross link J2-J3, and an outlet to a low tank
    let n = net(
        vec![tank("T", 30.0), junction("J1", 2.0, 0.0), junction("J2", 4.0, 0.002), junction("J3", 1.0, 0.003), tank("OUT", 5.0)],
        vec![
            pipe("A", "T", "J1", 40.0, 0.08),
            pipe("B", "J1", "J2", 30.0, 0.05),
            pipe("C", "J1", "J3", 25.0, 0.05),
            pipe("D", "J2", "J3", 20.0, 0.04),
            pipe("E", "J3", "OUT", 50.0, 0.04),
        ],
    );
    let s = solve(&n).unwrap();
    assert!(s.converged);
    assert!(s.imbalance < 1e-10);
    let q = |id: &str| s.links.iter().find(|l| l.id == id).unwrap().flow;
    let h = |id: &str| s.nodes.iter().find(|x| x.id == id).unwrap().head.unwrap();
    assert!(close(q("A"), q("B") + q("C"), 1e-8));
    assert!(close(q("B"), 0.002 + q("D"), 1e-8));
    assert!(close(q("C") + q("D"), 0.003 + q("E"), 1e-8));
    // every pipe's head drop is its Darcy loss, signed with the flow
    for (id, a, b, l, d) in [("A", "T", "J1", 40.0, 0.08), ("B", "J1", "J2", 30.0, 0.05), ("C", "J1", "J3", 25.0, 0.05), ("D", "J2", "J3", 20.0, 0.04), ("E", "J3", "OUT", 50.0, 0.04)] {
        let flow = q(id);
        let loss = darcy(flow.abs(), l, d, 4.5e-5, &water()) * flow.signum();
        assert!((h(a) - h(b) - loss).abs() < 1e-6, "{id}: {} vs {loss}", h(a) - h(b));
    }
    // supply equals demands plus the outlet
    assert!(close(s.nodes[0].inflow, 0.005 + q("E"), 1e-8));
}

#[test]
fn large_grid_converges_and_conserves_mass() {
    let size = 30;
    let name = |r: usize, c: usize| format!("N{r}_{c}");
    let mut nodes = vec![tank("SRC", 60.0)];
    let mut links = vec![pipe("FEED", "SRC", &name(0, 0), 20.0, 0.3)];
    for r in 0..size {
        for c in 0..size {
            nodes.push(junction(&name(r, c), 0.0, 0.00002));
            if c + 1 < size {
                links.push(pipe(&format!("H{r}_{c}"), &name(r, c), &name(r, c + 1), 50.0, 0.1));
            }
            if r + 1 < size {
                links.push(pipe(&format!("V{r}_{c}"), &name(r, c), &name(r + 1, c), 50.0, 0.1));
            }
        }
    }
    let s = solve(&net(nodes, links)).unwrap();
    assert!(s.converged, "iterations {}", s.iterations);
    assert!(s.imbalance < 1e-9);
    assert!(close(s.nodes[0].inflow, 0.00002 * (size * size) as f64, 1e-8));
    assert!(s.nodes.iter().all(|n| n.pressure.unwrap() > 0.0));
}

#[test]
fn reports_what_is_wrong_with_the_input() {
    let no_source = solve(&net(vec![junction("A", 0.0, 0.0), junction("B", 0.0, 0.0)], vec![pipe("P", "A", "B", 1.0, 0.05)]));
    assert!(no_source.unwrap_err().contains("tank"));
    let missing = solve(&net(vec![tank("A", 1.0)], vec![pipe("P", "A", "NOPE", 1.0, 0.05)]));
    assert!(missing.unwrap_err().contains("does not exist"));
    let zero = solve(&net(vec![tank("A", 1.0), tank("B", 0.0)], vec![pipe("P", "A", "B", 1.0, 0.0)]));
    assert!(zero.unwrap_err().contains("diameter"));
}

#[test]
fn json_entry_point_round_trips() {
    let reply = solve_json(
        r#"{"tool":"pipes","input":{"fluid":{"density":998.2,"viscosity":0.001002},
        "nodes":[{"id":"A","elevation":0,"fixedHead":10},{"id":"B","elevation":0,"fixedHead":0}],
        "links":[{"id":"P","from":"A","to":"B","kind":"pipe","length":100,"diameter":0.1,"roughness":0.000045,"kLoss":0}]}}"#,
    );
    let v: serde_json::Value = serde_json::from_str(&reply).unwrap();
    assert_eq!(v["ok"], true);
    assert_eq!(v["result"]["converged"], true);
    assert!(v["result"]["links"][0]["flow"].as_f64().unwrap() > 0.02);
    assert_eq!(v["result"]["links"][0]["frictionFactor"].is_number(), true);

    let bad: serde_json::Value = serde_json::from_str(&solve_json(r#"{"tool":"nothing","input":{}}"#)).unwrap();
    assert_eq!(bad["ok"], false);
    let garbage: serde_json::Value = serde_json::from_str(&solve_json("not json")).unwrap();
    assert_eq!(garbage["ok"], false);
}
