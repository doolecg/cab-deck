//! Checks every prefab with fuel pumps, parking or a service shop in the installed game: whether the game's GPS way
//! between each two of its nodes (and round from a single node and back) is found in its lanes.
//! `cargo run --release -p cabdeck-mapdata --example service_lanes -- "<ETS2 folder>"`
use cabdeck_mapdata::{files::GameFiles, prefab::SpawnKind, world};
use std::path::PathBuf;

fn main() {
    let dir = std::env::args().nth(1).map(PathBuf::from).expect("the game's folder");
    let files = GameFiles::open(&dir).unwrap();
    let defs = world::load_definitions(&files).unwrap();
    let mut prefabs = world::Prefabs::new(&files, &defs);
    let (mut total, mut bad_pairs, mut one_node, mut one_node_bad, mut no_curves) = (0, 0, 0, 0, 0);
    let mut examples = Vec::new();
    let models: Vec<u64> = defs.prefab_paths.keys().copied().collect();
    for model in models {
        let path = defs.prefab_paths[&model].clone();
        let Some(p) = prefabs.get(model) else { continue };
        if !p.spawn_points.iter().any(|s| matches!(s.kind, SpawnKind::Fuel | SpawnKind::Parking | SpawnKind::Service)) {
            continue;
        }
        total += 1;
        if p.curves.is_empty() {
            no_curves += 1;
            continue;
        }
        let n = p.nodes.len();
        for a in 0..n {
            let node = &p.nodes[a];
            if !node.curves_in.is_empty() && !node.curves_out.is_empty() {
                match p.path(a, a) {
                    None => {
                        one_node_bad += 1;
                        examples.push(format!("{a}->{a} no way round: {path} ({n} nodes)"));
                    }
                    Some(points) => {
                        examples.push(format!("{a}->{a} round, {} points: {path} ({n} nodes)", points.len()))
                    }
                }
            }
        }
        if n == 1 {
            one_node += 1;
        }
        let through =
            (0..n).flat_map(|a| (0..n).map(move |b| (a, b))).filter(|&(a, b)| a != b && p.path(a, b).is_some()).count();
        let round = (0..n).filter(|&a| p.path(a, a).is_some()).count();
        println!("WAYS {through} through, {round} round: {path} ({n} nodes)");
        for a in 0..n {
            for b in 0..n {
                if a != b && p.path(a, b).is_none() {
                    bad_pairs += 1;
                    examples.push(format!(
                        "{a}->{b} none: {path} ({n} nodes, in {} out {})",
                        p.nodes[a].curves_in.len(),
                        p.nodes[b].curves_out.len()
                    ));
                }
            }
        }
    }
    println!(
        "service prefabs {total}, no curves {no_curves}, one-node {one_node} (no way round {one_node_bad}), node pairs with no way {bad_pairs}"
    );
    for e in examples.iter().take(60) {
        println!("{e}");
    }
}
