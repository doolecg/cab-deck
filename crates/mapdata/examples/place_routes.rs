//! For each fuel station and parking place of an exported map, how far the route to it ends from it: its node's distance
//! (and, with `also`, the further end's), so places whose route stops short of them show.
//! `cargo run --release -p cabdeck-mapdata --example place_routes -- <tiles folder>`
use cabdeck_mapdata::area::METRES_PER_DEGREE;
use cabdeck_mapdata::routing::Graph;
use std::path::PathBuf;

fn main() {
    let dir = std::env::args().nth(1).map(PathBuf::from).expect("the tiles folder");
    let graph =
        Graph::read(&mut std::io::BufReader::new(std::fs::File::open(dir.join("route-graph.bin")).unwrap())).unwrap();
    let places: serde_json::Value = serde_json::from_slice(&std::fs::read(dir.join("places.json")).unwrap()).unwrap();
    let mut far = Vec::new();
    let mut counts = std::collections::BTreeMap::<String, (usize, usize)>::new();
    for place in places.as_array().unwrap() {
        let kind = place["kind"].as_str().unwrap();
        if !matches!(kind, "fuel" | "parking" | "service") {
            continue;
        }
        let at = &place["at"];
        let (x, z) = (at[0].as_f64().unwrap() * METRES_PER_DEGREE, -at[1].as_f64().unwrap() * METRES_PER_DEGREE);
        let node_at = |key: &str| {
            let uid = u64::from_str_radix(place[key].as_str()?, 16).ok()?;
            let n = &graph.nodes[graph.node(uid)? as usize];
            Some(((n.x as f64 - x).hypot(n.z as f64 - z), uid))
        };
        let Some((d, _)) = node_at("node") else { continue };
        let d = node_at("also").map_or(d, |(also, _)| d.min(also));
        let entry = counts.entry(kind.to_owned()).or_default();
        entry.0 += 1;
        if d > 60.0 {
            entry.1 += 1;
            far.push((d, kind.to_owned(), x, z, place.get("also").is_some()));
        }
    }
    println!("{counts:?} (total, ending over 60 m from the place)");
    far.sort_by(|a, b| b.0.total_cmp(&a.0));
    for (d, kind, x, z, also) in far.iter().take(40) {
        println!("{d:.0} m {kind} at {x:.0} {z:.0} also={also}");
    }
    let lone: Vec<_> = far.iter().filter(|f| !f.4).collect();
    println!("{} far with no lane past them; over 100 m: {}", lone.len(), lone.iter().filter(|f| f.0 > 100.0).count());
    for (d, kind, x, z, _) in lone.iter().take(4) {
        println!("  lone {d:.0} m {kind} at {x:.0} {z:.0}");
        for (i, n) in graph.nodes.iter().enumerate() {
            let away = (n.x as f64 - x).hypot(n.z as f64 - z);
            if away < 250.0 {
                let ways: Vec<String> = graph
                    .ways
                    .iter()
                    .filter(|w| w.from as usize == i)
                    .map(|w| {
                        format!(
                            "->{} {:?} {:?} inv={} priv={} {:.0}m item {}",
                            w.to, w.kind, w.class, w.invisible, w.private, w.length, w.item
                        )
                    })
                    .collect();
                println!("    node {i} {:x} {away:.0} m: {ways:?}", n.uid);
            }
        }
    }
    let mut buckets = [0usize; 6];
    for (d, ..) in &far {
        buckets[match *d as u32 {
            0..=100 => 0,
            101..=200 => 1,
            201..=400 => 2,
            401..=1000 => 3,
            1001..=5000 => 4,
            _ => 5,
        }] += 1;
    }
    println!(
        "60-100 {}, -200 {}, -400 {}, -1000 {}, -5000 {}, more {}",
        buckets[0], buckets[1], buckets[2], buckets[3], buckets[4], buckets[5]
    );
}
