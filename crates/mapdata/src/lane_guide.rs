//! The lanes a driver picks between before a junction, and the traffic light they wait at: what the cab shows as a
//! lane strip ("keep to the right two lanes") and a light on the map.
//!
//! Both come from a prefab's navigation curves, the lanes exactly as the game drives them, read at runtime like
//! the turns ([`crate::junctions`]): nothing about them is in the map files. A lane here is one start point on the
//! way into the prefab; each lane is marked with the ways its curves lead on to (the arrows painted on the road), and
//! lit if it is one the route's own way takes.

use std::collections::HashSet;

use crate::geometry::{Point, PrefabPlacement};
use crate::junctions::{SHARP, SLIGHT, STRAIGHT, signed_angle};
use crate::lanes::{self, reachable};
use crate::prefab::{Prefab, PrefabNode};

/// The ways a lane's arrows go, as bits of [`Lane::arrows`]: a lane has the union of the ways its curves lead.
pub const ARROW_UTURN: u8 = 1;
pub const ARROW_LEFT: u8 = 2;
pub const ARROW_SLIGHT_LEFT: u8 = 4;
pub const ARROW_STRAIGHT: u8 = 8;
pub const ARROW_SLIGHT_RIGHT: u8 = 16;
pub const ARROW_RIGHT: u8 = 32;

/// Curves starting this near each other, metres, are one lane: a lane splitting into several ways later has one
/// curve each, from the one start (lanes themselves lie a lane's width, 4.5 m, apart).
const SAME_LANE: f32 = 1.0;
/// A road with fewer lanes than this has no choice of lane to show; more than [`MOST_LANES`] is no road (a toll
/// plaza's booths, a border's lanes) and nothing a strip could show.
const FEWEST_LANES: usize = 2;
const MOST_LANES: usize = 8;

/// One lane of the road into a junction.
#[derive(Clone, Debug, PartialEq)]
pub struct Lane {
    /// Where it starts, at the way into the junction.
    pub at: Point,
    /// The ways it leads on to, as [`ARROW_STRAIGHT`] and the others or'd together.
    pub arrows: u8,
    /// Whether it is one of the lanes the route's own way takes (and a truck may drive).
    pub lit: bool,
}

/// The lanes into a junction, left to right as a driver faces the way in.
#[derive(Clone, Debug, PartialEq)]
pub struct LaneGuide {
    pub lanes: Vec<Lane>,
    /// The way into the junction (a unit vector, x east, z south), for drawing arrows along the lanes.
    pub way: Point,
}

impl LaneGuide {
    /// The same guide in the world, the prefab being placed as `placement` places it (its lanes moved, its way turned).
    pub fn placed(&self, placement: &PrefabPlacement) -> LaneGuide {
        // A placement is a turn and a move: the way is the difference of two placed points.
        let (from, to) = (placement.place([0.0, 0.0]), placement.place(self.way));
        LaneGuide {
            lanes: self.lanes.iter().map(|lane| Lane { at: placement.place(lane.at), ..lane.clone() }).collect(),
            way: [to[0] - from[0], to[1] - from[1]],
        }
    }
}

/// The lanes of the road into the prefab's node `from`, for a route out at its node `to`, in the prefab's space.
/// `None` where there's nothing to choose between or to show: a roundabout (every lane takes the ring), a road
/// whose lanes the node doesn't plausibly list ([`lanes::lanes_at`]), one lane, or more than a road has.
///
/// Lanes are told apart by where they start (curves within [`SAME_LANE`] are one), put in order from the driver's
/// left to right by where they lie across the way in, whichever side traffic keeps to. Each one's arrows are the
/// ways out its curves reach, by how far the way out turns: straight on, slight, or a turn (a sharp one too), and
/// back the way it came.
pub fn lane_guide(prefab: &Prefab, from: usize, to: usize) -> Option<LaneGuide> {
    let node = prefab.nodes.get(from)?;
    let end = prefab.nodes.get(to)?;
    if prefab.has_ring() || lanes::lanes_at(prefab, from).is_empty() {
        return None;
    }
    let length = node.direction[0].hypot(node.direction[1]);
    if length == 0.0 {
        return None;
    }
    let way = [node.direction[0] / length, node.direction[1] / length];
    // Each lane: its start, and the curves from it.
    let mut groups: Vec<(Point, Vec<usize>)> = Vec::new();
    for &curve in &node.curves_in {
        let start = prefab.curves.get(curve)?.start;
        match groups.iter_mut().find(|(at, _)| (at[0] - start[0]).hypot(at[1] - start[1]) < SAME_LANE) {
            Some((_, curves)) => curves.push(curve),
            None => groups.push((start, vec![curve])),
        }
    }
    if !(FEWEST_LANES..=MOST_LANES).contains(&groups.len()) {
        return None;
    }
    let across = |at: &Point| lanes::right_of(way, [at[0] - node.position[0], at[1] - node.position[1]]);
    groups.sort_by(|a, b| across(&a.0).total_cmp(&across(&b.0)));
    let lanes = groups
        .into_iter()
        .map(|(at, curves)| {
            let reached = reachable(prefab, &curves);
            let leads_to = |node: &PrefabNode| node.curves_out.iter().any(|curve| reached.contains(curve));
            let arrows = (0..prefab.nodes.len())
                .filter(|&other| other != from && leads_to(&prefab.nodes[other]))
                .fold(0, |arrows, other| arrows | arrow_to(way, prefab.nodes[other].direction));
            // Lit: a curve of this lane that trucks may drive reaches the way out.
            let lit = curves.iter().any(|&curve| {
                prefab.curves[curve].trucks
                    && reachable(prefab, &[curve]).iter().any(|reached| end.curves_out.contains(reached))
            });
            Lane { at, arrows, lit }
        })
        .collect();
    Some(LaneGuide { lanes, way })
}

/// The arrow for a way out of the prefab at a node whose direction (into the prefab) is `out_direction`, as seen from
/// the way in `way`.
fn arrow_to(way: Point, out_direction: Point) -> u8 {
    let angle = signed_angle(way, out_direction.map(|d| -d));
    match (angle.abs(), angle > 0.0) {
        (a, _) if a < STRAIGHT => ARROW_STRAIGHT,
        (a, false) if a < SLIGHT => ARROW_SLIGHT_LEFT,
        (a, true) if a < SLIGHT => ARROW_SLIGHT_RIGHT,
        (a, false) if a < SHARP => ARROW_LEFT,
        (a, true) if a < SHARP => ARROW_RIGHT,
        _ => ARROW_UTURN,
    }
}

/// Where the route's way through the prefab from node `from` to node `to` stops at a traffic light: the start of the
/// first of its lanes that has a semaphore whose profile is one of `lights`
/// ([`crate::world::Definitions::traffic_lights`]), in the prefab's space. Barriers (a toll booth's, a border gate's)
/// are not lights.
pub fn signal_on(prefab: &Prefab, from: usize, to: usize, lights: &HashSet<u64>) -> Option<Point> {
    let (chain, _) = prefab.lanes(from, to)?;
    chain
        .iter()
        .filter_map(|&curve| prefab.curves.get(curve))
        .find(|curve| curve.semaphore.is_some_and(|profile| lights.contains(&profile)))
        .map(|curve| curve.start)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::prefab::NavCurve;
    use crate::sector::Node;

    /// A curve from `start` to `end`, leading on to `next`.
    fn curve(start: Point, end: Point, next: &[usize]) -> NavCurve {
        let length = (end[0] - start[0]).hypot(end[1] - start[1]);
        let way = [(end[0] - start[0]) / length, (end[1] - start[1]) / length];
        NavCurve {
            heights: [0.0; 2],
            start,
            end,
            start_direction: way,
            end_direction: way,
            rotations: [[1.0, 0.0, 0.0, 0.0]; 2],
            length,
            next: next.to_vec(),
            trucks: true,
            semaphore: None,
        }
    }

    /// A prefab node at `position` with the way `direction` into the prefab, the curves starting at it and ending at it.
    fn node(position: Point, direction: Point, curves_in: &[usize], curves_out: &[usize]) -> PrefabNode {
        PrefabNode {
            height: 0.0,
            position,
            direction,
            lanes: 0,
            curves_in: curves_in.to_vec(),
            curves_out: curves_out.to_vec(),
            rise: 0.0,
            terrain_points: Vec::new(),
        }
    }

    fn prefab(nodes: Vec<PrefabNode>, curves: Vec<NavCurve>) -> Prefab {
        Prefab { nodes, map_points: Vec::new(), spawn_points: Vec::new(), triggers: Vec::new(), curves }
    }

    // x east, z south: in from the south at node 0 (heading north), out east (node 1), north (2) and west (3).
    const SOUTH: Point = [0.0, 20.0];
    const EAST: Point = [20.0, 0.0];
    const NORTH: Point = [0.0, -20.0];
    const WEST: Point = [-20.0, 0.0];

    /// A crossing, in at the south with lanes at the given x, each leading to the exits given (1 east, 2 north, 3
    /// west), one curve to each.
    fn crossing(lanes: &[(f32, &[usize])]) -> Prefab {
        let end = |exit: usize| [EAST, NORTH, WEST][exit - 1];
        let mut curves = Vec::new();
        let mut exits = [vec![], vec![], vec![]];
        for &(x, to) in lanes {
            for &exit in to {
                exits[exit - 1].push(curves.len());
                curves.push(curve([x, 20.0], end(exit), &[]));
            }
        }
        let curves_in: Vec<usize> = (0..curves.len()).collect();
        prefab(
            vec![
                node(SOUTH, [0.0, -1.0], &curves_in, &[]),
                node(EAST, [-1.0, 0.0], &[], &exits[0]),
                node(NORTH, [0.0, 1.0], &[], &exits[1]),
                node(WEST, [1.0, 0.0], &[], &exits[2]),
            ],
            curves,
        )
    }

    #[test]
    fn a_crossings_lanes_have_the_arrows_of_the_ways_they_lead() {
        // Listed right lane first: left lane only left; right lane straight on and right (two curves from one start
        // are one lane).
        let crossing = crossing(&[(2.25, &[2, 1]), (-2.25, &[3])]);
        let guide = lane_guide(&crossing, 0, 2).unwrap();
        assert_eq!(guide.lanes.len(), 2);
        assert_eq!(guide.lanes[0], Lane { at: [-2.25, 20.0], arrows: ARROW_LEFT, lit: false });
        assert_eq!(guide.lanes[1], Lane { at: [2.25, 20.0], arrows: ARROW_STRAIGHT | ARROW_RIGHT, lit: true });
        assert_eq!(guide.way, [0.0, -1.0]);
        // For the way out right, only the right lane.
        let lit: Vec<bool> = lane_guide(&crossing, 0, 1).unwrap().lanes.iter().map(|lane| lane.lit).collect();
        assert_eq!(lit, [false, true]);
    }

    #[test]
    fn a_motorways_exit_lane_is_the_lit_slight_right_one() {
        // Three lanes north; the right one leaves along a slip road 37 degrees right, the others go on.
        let slip = [15.0, -38.0];
        let curves = vec![curve([-4.5, 0.0], NORTH, &[]), curve([0.0, 0.0], NORTH, &[]), curve([4.5, 0.0], slip, &[])];
        let motorway = prefab(
            vec![
                node([0.0, 0.0], [0.0, -1.0], &[0, 1, 2], &[]),
                node(NORTH, [0.0, 1.0], &[], &[0, 1]),
                node(slip, [-0.6, 0.8], &[], &[2]),
            ],
            curves,
        );
        let guide = lane_guide(&motorway, 0, 2).unwrap();
        let shown: Vec<(u8, bool)> = guide.lanes.iter().map(|lane| (lane.arrows, lane.lit)).collect();
        assert_eq!(shown, [(ARROW_STRAIGHT, false), (ARROW_STRAIGHT, false), (ARROW_SLIGHT_RIGHT, true)]);
    }

    #[test]
    fn lanes_only_cars_may_drive_are_never_lit() {
        let mut booths = crossing(&[(-2.25, &[2]), (2.25, &[2])]);
        booths.curves[0].trucks = false;
        let lit: Vec<bool> = lane_guide(&booths, 0, 2).unwrap().lanes.iter().map(|lane| lane.lit).collect();
        assert_eq!(lit, [false, true]);
    }

    #[test]
    fn a_roundabout_or_a_single_lane_has_no_guide() {
        assert_eq!(lane_guide(&crossing(&[(0.0, &[1, 2, 3])]), 0, 2), None);
        // Two lanes in, then round a ring: every lane takes it.
        let ring = [[0.0, 10.0], [10.0, 0.0]];
        let curves = vec![
            curve([-2.0, 30.0], ring[0], &[2]),
            curve([2.0, 30.0], ring[0], &[2]),
            curve(ring[0], ring[1], &[3, 4]),
            curve(ring[1], ring[0], &[2]),
            curve(ring[1], EAST, &[]),
        ];
        let roundabout =
            prefab(vec![node([0.0, 30.0], [0.0, -1.0], &[0, 1], &[]), node(EAST, [-1.0, 0.0], &[], &[4])], curves);
        assert!(roundabout.has_ring());
        assert_eq!(lane_guide(&roundabout, 0, 1), None);
    }

    #[test]
    fn left_hand_traffic_keeps_the_lanes_physical_order() {
        // Driving on the left: the road's lanes lie left of the node's line. Listed right to left; the guide goes
        // left to right.
        let mut road = crossing(&[(-2.25, &[2]), (-6.75, &[2, 3])]);
        road.nodes[0].position = [-4.5, 20.0];
        let xs: Vec<f32> = lane_guide(&road, 0, 2).unwrap().lanes.iter().map(|lane| lane.at[0]).collect();
        assert_eq!(xs, [-6.75, -2.25]);
    }

    #[test]
    fn placing_a_guide_turns_its_way_and_moves_its_lanes() {
        let guide = lane_guide(&crossing(&[(-2.25, &[3]), (2.25, &[2])]), 0, 2).unwrap();
        // A quarter turn (the game's yaw 90 degrees: facing west) and a move.
        let half = std::f32::consts::FRAC_PI_4;
        let at = Node {
            uid: 0,
            position: [100.0, 0.0, 50.0],
            rotation: [half.cos(), 0.0, half.sin(), 0.0],
            backward_item: 0,
            forward_item: 0,
            flags: 0,
        };
        let origin = node([0.0, 0.0], [0.0, -1.0], &[], &[]);
        let placed = guide.placed(&PrefabPlacement::new(&origin, &at));
        assert!((placed.way[0] + 1.0).abs() < 1e-5 && placed.way[1].abs() < 1e-5, "{:?}", placed.way);
        // Lanes still 4.5 m apart, the left one still on the left, their arrows as they were.
        let across = [placed.lanes[1].at[0] - placed.lanes[0].at[0], placed.lanes[1].at[1] - placed.lanes[0].at[1]];
        assert!((across[0].hypot(across[1]) - 4.5).abs() < 1e-4);
        assert!(lanes::right_of(placed.way, across) > 0.0);
        assert_eq!(placed.lanes.iter().map(|lane| lane.arrows).collect::<Vec<_>>(), [ARROW_LEFT, ARROW_STRAIGHT]);
    }

    #[test]
    fn a_traffic_light_is_found_on_the_way_but_a_barrier_is_not() {
        let (light, barrier) = (7_u64, 9_u64);
        let lights = HashSet::from([light]);
        // One lane through, from the south to the north.
        let mut road = prefab(
            vec![node(SOUTH, [0.0, -1.0], &[0], &[]), node(NORTH, [0.0, 1.0], &[], &[0])],
            vec![curve([1.0, 20.0], NORTH, &[])],
        );
        assert_eq!(signal_on(&road, 0, 1, &lights), None);
        road.curves[0].semaphore = Some(barrier);
        assert_eq!(signal_on(&road, 0, 1, &lights), None, "a barrier is no light");
        road.curves[0].semaphore = Some(light);
        assert_eq!(signal_on(&road, 0, 1, &lights), Some([1.0, 20.0]));
    }
}
