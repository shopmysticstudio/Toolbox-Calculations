//! Steady flow of an incompressible fluid through a network of pipes, valves and pumps.
//!
//! Friction is Darcy–Weisbach with the Colebrook friction factor (Hagen–Poiseuille below
//! Re 2000, a straight blend up to Re 4000). The network is solved for link flows and node
//! heads together with the global gradient method of Todini and Pilati, the scheme EPANET uses.
//!
//! Everything is SI: m, m³/s, Pa, kg/m³, Pa·s. Heads are metres of the flowing fluid.

use crate::linalg::{rcm_order, Skyline};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::f64::consts::{LN_10, PI};

/// Head lost per unit of flow pushed backwards through a check valve or a pump, s/m². Large
/// enough to stop the flow, small enough to keep the equations well conditioned.
const R_CLOSED: f64 = 1.0e8;
/// Floor for d(head loss)/d(flow), so a link with no resistance at rest still has a slope.
const MIN_SLOPE: f64 = 1.0e-7;
const MAX_ITERATIONS: usize = 200;
const TOLERANCE: f64 = 1.0e-9;

fn standard_gravity() -> f64 {
    9.80665
}
fn yes() -> bool {
    true
}
fn one() -> f64 {
    1.0
}

#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Fluid {
    /// kg/m³
    pub density: f64,
    /// Dynamic viscosity, Pa·s
    pub viscosity: f64,
}

#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Node {
    pub id: String,
    /// m
    pub elevation: f64,
    /// Total head held at this node (a tank surface or a pressure boundary), m. None for a junction.
    #[serde(default)]
    pub fixed_head: Option<f64>,
    /// Flow taken out of the network at a junction, m³/s
    #[serde(default)]
    pub demand: f64,
}

#[derive(Deserialize, Clone, Debug)]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum LinkKind {
    Pipe {
        length: f64,
        diameter: f64,
        /// Absolute wall roughness, m
        roughness: f64,
        /// Sum of fitting loss coefficients
        #[serde(default)]
        k_loss: f64,
        /// Lets flow pass only from `from` to `to`
        #[serde(default)]
        check: bool,
    },
    Valve {
        diameter: f64,
        k_loss: f64,
        #[serde(default)]
        check: bool,
    },
    /// Head gain = speed² · shutoff_head − c · Q², through the design point at full speed.
    Pump {
        shutoff_head: f64,
        design_flow: f64,
        design_head: f64,
        /// Fraction of rated speed
        #[serde(default = "one")]
        speed: f64,
    },
}

#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Link {
    pub id: String,
    pub from: String,
    pub to: String,
    #[serde(default = "yes")]
    pub open: bool,
    #[serde(flatten)]
    pub kind: LinkKind,
}

#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Network {
    pub fluid: Fluid,
    #[serde(default = "standard_gravity")]
    pub gravity: f64,
    pub nodes: Vec<Node>,
    pub links: Vec<Link>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct NodeResult {
    pub id: String,
    /// False when no open path joins the node to a tank or pressure boundary
    pub supplied: bool,
    /// Total head, m
    pub head: Option<f64>,
    /// Gauge pressure, Pa
    pub pressure: Option<f64>,
    /// Net flow this node feeds into the network (fixed-head nodes), m³/s
    pub inflow: f64,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct LinkResult {
    pub id: String,
    /// "open", "closed", or "blocked" (a check valve or pump holding back reverse flow)
    pub state: &'static str,
    /// m³/s, positive from `from` to `to`
    pub flow: f64,
    /// m/s (0 for pumps)
    pub velocity: f64,
    pub reynolds: f64,
    pub friction_factor: f64,
    /// Head at `from` minus head at `to`, m. Negative across a running pump.
    pub head_loss: f64,
    /// "still", "laminar", "transitional" or "turbulent"
    pub regime: &'static str,
    /// Pumps only: flow at which the curve reaches zero head, m³/s
    #[serde(skip_serializing_if = "Option::is_none")]
    pub max_flow: Option<f64>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Solution {
    pub converged: bool,
    pub iterations: usize,
    /// Largest flow left unbalanced at any junction, m³/s
    pub imbalance: f64,
    pub nodes: Vec<NodeResult>,
    pub links: Vec<LinkResult>,
}

/// Darcy friction factor for any Reynolds number.
pub fn friction_factor(re: f64, relative_roughness: f64) -> f64 {
    if re <= 2000.0 {
        return 64.0 / re.max(1.0e-12);
    }
    if re >= 4000.0 {
        return colebrook(re, relative_roughness);
    }
    let laminar = 64.0 / 2000.0;
    let turbulent = colebrook(4000.0, relative_roughness);
    laminar + (turbulent - laminar) * (re - 2000.0) / 2000.0
}

/// Colebrook–White, solved by Newton's method on x = 1/√f from the Swamee–Jain estimate.
fn colebrook(re: f64, rr: f64) -> f64 {
    let mut x = -2.0 * (rr / 3.7 + 5.74 / re.powf(0.9)).log10();
    for _ in 0..4 {
        let a = rr / 3.7 + 2.51 * x / re;
        let g = x + 2.0 * a.log10();
        let dg = 1.0 + 2.0 * 2.51 / (re * a * LN_10);
        x -= g / dg;
    }
    1.0 / (x * x)
}

struct Conduit {
    h: f64,
    slope: f64,
    velocity: f64,
    reynolds: f64,
    friction: f64,
}

/// Head loss and its slope for flow `q` through a round conduit with fittings.
fn conduit(q: f64, length: f64, d: f64, roughness: f64, k: f64, fluid: &Fluid, g: f64) -> Conduit {
    let area = PI * d * d / 4.0;
    let v = q / area;
    let va = v.abs();
    let re = fluid.density * va * d / fluid.viscosity;
    let per_velocity_head = 1.0 / (2.0 * g);
    let (hf, dhf, f) = if length <= 0.0 {
        (0.0, 0.0, 0.0)
    } else if re < 2000.0 {
        let c = 32.0 * fluid.viscosity * length / (fluid.density * g * d * d);
        (c * v, c, if re > 0.0 { 64.0 / re } else { 0.0 })
    } else {
        let rr = roughness / d;
        let f1 = friction_factor(re, rr);
        let f2 = friction_factor(re * 1.0001, rr);
        let df_dre = (f2 - f1) / (re * 1.0e-4);
        let dre_dv = fluid.density * d / fluid.viscosity;
        (
            f1 * (length / d) * v * va * per_velocity_head,
            (length / d) * per_velocity_head * (2.0 * f1 * va + df_dre * dre_dv * va * va),
            f1,
        )
    };
    let hm = k * v * va * per_velocity_head;
    let dhm = k * 2.0 * va * per_velocity_head;
    Conduit { h: hf + hm, slope: ((dhf + dhm) / area).max(MIN_SLOPE), velocity: v, reynolds: re, friction: f }
}

/// Head loss (from − to) and its slope for a link at flow `q`.
fn characteristic(link: &Link, q: f64, fluid: &Fluid, g: f64) -> (f64, f64) {
    match &link.kind {
        LinkKind::Pipe { length, diameter, roughness, k_loss, check } => {
            if *check && q < 0.0 {
                return (R_CLOSED * q, R_CLOSED);
            }
            let c = conduit(q, *length, *diameter, *roughness, *k_loss, fluid, g);
            (c.h, c.slope)
        }
        LinkKind::Valve { diameter, k_loss, check } => {
            if *check && q < 0.0 {
                return (R_CLOSED * q, R_CLOSED);
            }
            let c = conduit(q, 0.0, *diameter, 0.0, *k_loss, fluid, g);
            (c.h, c.slope)
        }
        LinkKind::Pump { shutoff_head, design_flow, design_head, speed } => {
            let h0 = speed * speed * shutoff_head;
            if q < 0.0 {
                return (-h0 + R_CLOSED * q, R_CLOSED);
            }
            let c = (shutoff_head - design_head) / (design_flow * design_flow);
            (-h0 + c * q * q, (2.0 * c * q).max(MIN_SLOPE))
        }
    }
}

fn validate(net: &Network) -> Result<(), String> {
    if !(net.fluid.density > 0.0) || !(net.fluid.viscosity > 0.0) {
        return Err("The fluid needs a density and a viscosity above zero.".into());
    }
    if !(net.gravity > 0.0) {
        return Err("Gravity must be above zero.".into());
    }
    for n in &net.nodes {
        if !n.elevation.is_finite() || !n.demand.is_finite() || n.fixed_head.is_some_and(|h| !h.is_finite()) {
            return Err(format!("Node {} has a value that is not a number.", n.id));
        }
    }
    for l in &net.links {
        let bad = |what: &str| Err(format!("{} needs {}.", l.id, what));
        match &l.kind {
            LinkKind::Pipe { length, diameter, roughness, k_loss, .. } => {
                if !(*diameter > 0.0) {
                    return bad("a diameter above zero");
                }
                if !(*length >= 0.0) || !(*roughness >= 0.0) || !(*k_loss >= 0.0) {
                    return bad("a length, roughness and fitting loss of zero or more");
                }
                if *roughness >= 0.5 * *diameter {
                    return bad("a roughness well below its diameter");
                }
            }
            LinkKind::Valve { diameter, k_loss, .. } => {
                if !(*diameter > 0.0) {
                    return bad("a diameter above zero");
                }
                if !(*k_loss >= 0.0) {
                    return bad("a loss coefficient of zero or more");
                }
            }
            LinkKind::Pump { shutoff_head, design_flow, design_head, speed } => {
                if !(*design_flow > 0.0) || !(*shutoff_head > 0.0) {
                    return bad("a shutoff head and a design flow above zero");
                }
                if !(*design_head >= 0.0) || !(*design_head < *shutoff_head) {
                    return bad("a design head below its shutoff head");
                }
                if !(*speed > 0.0) {
                    return bad("a speed above zero");
                }
            }
        }
    }
    Ok(())
}

pub fn solve(net: &Network) -> Result<Solution, String> {
    validate(net)?;
    let n_nodes = net.nodes.len();
    let mut index: HashMap<&str, usize> = HashMap::with_capacity(n_nodes);
    for (i, n) in net.nodes.iter().enumerate() {
        if index.insert(n.id.as_str(), i).is_some() {
            return Err(format!("Two nodes share the id {}.", n.id));
        }
    }
    let mut ends: Vec<(usize, usize)> = Vec::with_capacity(net.links.len());
    for l in &net.links {
        let a = *index.get(l.from.as_str()).ok_or_else(|| format!("{} starts at a node that does not exist.", l.id))?;
        let b = *index.get(l.to.as_str()).ok_or_else(|| format!("{} ends at a node that does not exist.", l.id))?;
        if a == b {
            return Err(format!("{} starts and ends at the same node.", l.id));
        }
        ends.push((a, b));
    }
    if !net.nodes.iter().any(|n| n.fixed_head.is_some()) {
        return Err("Add a tank or a pressure boundary: the network needs one point of known pressure.".into());
    }

    // Nodes joined to a tank or pressure boundary by open links. The rest receive no fluid and
    // are left out of the equations, along with every closed link.
    let supplied: Vec<bool> = {
        let mut adj = vec![Vec::new(); n_nodes];
        for (k, &(a, b)) in ends.iter().enumerate() {
            if net.links[k].open {
                adj[a].push(b);
                adj[b].push(a);
            }
        }
        let mut seen: Vec<bool> = net.nodes.iter().map(|n| n.fixed_head.is_some()).collect();
        let mut stack: Vec<usize> = (0..n_nodes).filter(|&i| seen[i]).collect();
        while let Some(v) = stack.pop() {
            for &w in &adj[v] {
                if !seen[w] {
                    seen[w] = true;
                    stack.push(w);
                }
            }
        }
        seen
    };

    // Unknown heads: supplied junctions, renumbered to keep the matrix band narrow.
    let junctions: Vec<usize> = (0..n_nodes).filter(|&i| net.nodes[i].fixed_head.is_none() && supplied[i]).collect();
    let nj = junctions.len();
    let mut local = vec![usize::MAX; n_nodes];
    for (j, &i) in junctions.iter().enumerate() {
        local[i] = j;
    }
    let mut adj = vec![Vec::new(); nj];
    let active: Vec<bool> = ends.iter().zip(&net.links).map(|(&(a, b), l)| l.open && supplied[a] && supplied[b]).collect();
    for (k, &(a, b)) in ends.iter().enumerate() {
        if active[k] && local[a] != usize::MAX && local[b] != usize::MAX {
            adj[local[a]].push(local[b]);
            adj[local[b]].push(local[a]);
        }
    }
    let pos = rcm_order(&adj);
    let row: Vec<usize> = (0..n_nodes).map(|i| if local[i] == usize::MAX { usize::MAX } else { pos[local[i]] }).collect();
    let pairs: Vec<(usize, usize)> = ends.iter().zip(&active).filter(|&(&(a, b), &on)| on && row[a] != usize::MAX && row[b] != usize::MAX).map(|(&(a, b), _)| (row[a], row[b])).collect();
    let mut matrix = Skyline::new(nj, &pairs);

    let g = net.gravity;
    let mut q: Vec<f64> = net
        .links
        .iter()
        .zip(&active)
        .map(|(l, &on)| {
            if !on {
                return 0.0;
            }
            match &l.kind {
                LinkKind::Pipe { diameter, .. } | LinkKind::Valve { diameter, .. } => 0.3 * PI * diameter * diameter / 4.0,
                LinkKind::Pump { design_flow, speed, .. } => design_flow * speed,
            }
        })
        .collect();
    let mut head: Vec<f64> = net.nodes.iter().map(|n| n.fixed_head.unwrap_or(0.0)).collect();
    let mut rhs = vec![0.0; nj];
    let mut p = vec![0.0; q.len()];
    let mut y = vec![0.0; q.len()];
    let mut converged = false;
    let mut iterations = 0;
    let mut relax = 1.0;
    let mut last_change = f64::INFINITY;

    while iterations < MAX_ITERATIONS {
        iterations += 1;
        matrix.clear();
        rhs.iter_mut().for_each(|v| *v = 0.0);
        for (i, n) in net.nodes.iter().enumerate() {
            if row[i] != usize::MAX {
                rhs[row[i]] -= n.demand;
            }
        }
        for (k, l) in net.links.iter().enumerate() {
            if !active[k] {
                continue;
            }
            let (h, slope) = characteristic(l, q[k], &net.fluid, g);
            p[k] = 1.0 / slope;
            y[k] = p[k] * h;
            let (a, b) = ends[k];
            let through = q[k] - y[k];
            let (ra, rb) = (row[a], row[b]);
            if ra != usize::MAX {
                matrix.add(ra, ra, p[k]);
                rhs[ra] -= through;
                if rb == usize::MAX {
                    rhs[ra] += p[k] * head[b];
                }
            }
            if rb != usize::MAX {
                matrix.add(rb, rb, p[k]);
                rhs[rb] += through;
                if ra == usize::MAX {
                    rhs[rb] += p[k] * head[a];
                }
            }
            if ra != usize::MAX && rb != usize::MAX {
                matrix.add(ra, rb, -p[k]);
            }
        }
        if nj > 0 {
            matrix.factor().map_err(|_| "The network equations could not be solved. Check for parts with no resistance joined in a loop.".to_string())?;
            matrix.solve(&mut rhs);
            for (i, &r) in row.iter().enumerate() {
                if r != usize::MAX {
                    head[i] = rhs[r];
                }
            }
        }
        let (mut change, mut total) = (0.0, 0.0);
        for k in 0..q.len() {
            if !active[k] {
                continue;
            }
            let (a, b) = ends[k];
            let dq = relax * (y[k] - p[k] * (head[a] - head[b]));
            q[k] -= dq;
            change += dq.abs();
            total += q[k].abs();
        }
        if !change.is_finite() {
            return Err("The flow calculation ran away. Check the pump curves and pipe sizes.".into());
        }
        if change <= TOLERANCE * total || change < 1.0e-13 {
            // a full, undamped step that barely moved anything: flows and heads agree
            if relax == 1.0 {
                converged = true;
                break;
            }
            relax = 1.0;
        } else if iterations > 6 && change > last_change {
            // one-way parts can make the plain iteration bounce; shorter steps settle it
            relax = (relax * 0.5).max(0.125);
        } else {
            relax = (relax * 1.5).min(1.0);
        }
        last_change = change;
    }

    // rounding leftovers are not flow
    let scale = q.iter().fold(0.0_f64, |m, v| m.max(v.abs()));
    for v in q.iter_mut() {
        if v.abs() < 1.0e-9 * scale || v.abs() < 1.0e-14 {
            *v = 0.0;
        }
    }

    // Flow left over at each junction, and what each fixed-head node feeds in.
    let mut net_in = vec![0.0; n_nodes];
    for (k, &(a, b)) in ends.iter().enumerate() {
        net_in[a] -= q[k];
        net_in[b] += q[k];
    }
    let mut imbalance: f64 = 0.0;
    for (i, n) in net.nodes.iter().enumerate() {
        if row[i] != usize::MAX {
            imbalance = imbalance.max((net_in[i] - n.demand).abs());
        }
    }

    let rho_g = net.fluid.density * g;
    let nodes = net
        .nodes
        .iter()
        .enumerate()
        .map(|(i, n)| {
            let known = supplied[i];
            NodeResult {
                id: n.id.clone(),
                supplied: supplied[i],
                head: known.then_some(head[i]),
                pressure: known.then_some(rho_g * (head[i] - n.elevation)),
                inflow: if n.fixed_head.is_some() { -net_in[i] } else { 0.0 },
            }
        })
        .collect();

    let links = net
        .links
        .iter()
        .enumerate()
        .map(|(k, l)| {
            let (a, b) = ends[k];
            let one_way = match &l.kind {
                LinkKind::Pipe { check, .. } | LinkKind::Valve { check, .. } => *check,
                LinkKind::Pump { .. } => true,
            };
            let state = if !l.open {
                "closed"
            } else if one_way && active[k] && q[k] <= 0.0 {
                "blocked"
            } else {
                "open"
            };
            let flow = if state == "open" && active[k] { q[k] } else { 0.0 };
            let (velocity, reynolds, friction, max_flow) = match &l.kind {
                LinkKind::Pipe { length, diameter, roughness, k_loss, .. } => {
                    let c = conduit(flow, *length, *diameter, *roughness, *k_loss, &net.fluid, g);
                    (c.velocity, c.reynolds, c.friction, None)
                }
                LinkKind::Valve { diameter, k_loss, .. } => {
                    let c = conduit(flow, 0.0, *diameter, 0.0, *k_loss, &net.fluid, g);
                    (c.velocity, c.reynolds, 0.0, None)
                }
                LinkKind::Pump { shutoff_head, design_flow, design_head, speed } => {
                    let c = (shutoff_head - design_head) / (design_flow * design_flow);
                    (0.0, 0.0, 0.0, Some((speed * speed * shutoff_head / c).sqrt()))
                }
            };
                        LinkResult {
                id: l.id.clone(),
                state,
                flow,
                velocity,
                reynolds,
                friction_factor: friction,
                head_loss: if supplied[a] && supplied[b] { head[a] - head[b] } else { 0.0 },
                regime: if flow == 0.0 || matches!(l.kind, LinkKind::Pump { .. }) {
                    "still"
                } else if reynolds < 2000.0 {
                    "laminar"
                } else if reynolds < 4000.0 {
                    "transitional"
                } else {
                    "turbulent"
                },
                max_flow,
            }
        })
        .collect();

    Ok(Solution { converged, iterations, imbalance, nodes, links })
}
