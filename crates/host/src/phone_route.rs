//! Setting the game's route from the phone (`POST /route`, phone.rs): the phone does what the cab's own place card does,
//! through the same planner, hand-over and route changes (lib.rs), with nothing new in the plugin or the bridge.
//!
//! The cab's card plans the routes to a place (`PageMessage::Routes`), follows the first (`Follow`, which hands it to
//! the game's GPS with its waypoints, handover.rs), and, when none could be planned, asks the game's own Go
//! (`PageMessage::Route`). Add a stop and End go straight to the latter. The phone's request becomes the same messages,
//! on ids of its own ([`PHONE`]), so the answers the host posts to the cab's page for them are caught on their way
//! ([`PhoneRoutes::intercept`], from `Cabin::post_json`) and go to the phone's waiting request instead: the cab's page
//! never sees them.
//!
//! One request at a time, a few a minute: the planner and the hand-over are shared with the cab (whoever asks last
//! wins), and the game's GPS isn't something to spam from a web page. Nothing here waits: the steps it needs the host to
//! take are taken from its loop ([`PhoneRoutes::take_steps`]), and a request that isn't answered in time is told
//! `noAnswer`.

use std::collections::VecDeque;
use std::sync::mpsc;
use std::time::{Duration, Instant};

/// The bit phone requests' ids carry (cab ids are small counters; `lib.rs` `FOLLOWING`, 1 << 31, marks a hand-over's own
/// route changes).
pub const PHONE: u32 = 1 << 30;
/// How long the routes have to be planned before the game's own Go is asked instead (the cab's card would still be
/// showing "Finding routes").
const PLAN_WITHIN: Duration = Duration::from_secs(8);
/// How long the game has to follow the route handed over (its hand-over checks the route, which takes a while).
const FOLLOW_WITHIN: Duration = Duration::from_secs(35);
/// How long the game has to answer a route change (the route changes themselves give up after 3 s).
const CHANGE_WITHIN: Duration = Duration::from_secs(6);
/// At most this many requests in a minute.
const MOST_PER_MINUTE: usize = 6;
/// How long a request lives in all, from the moment it was asked: planning, then following is the longest path (the
/// fall-back to the game's own Go is shorter). Past it the request is told `noAnswer` and its steps are dropped.
const DEADLINE: Duration = Duration::from_secs(PLAN_WITHIN.as_secs() + FOLLOW_WITHIN.as_secs());
/// How long the HTTP request waits for the answer, at most: the [`DEADLINE`] and a margin for the host's loop to see it
/// (so the wait never ends before the request's own deadline does).
pub const REPLY_WITHIN: Duration = Duration::from_secs(DEADLINE.as_secs() + 5);

/// What the phone asks: go to a place, add it as a stop, or end the route.
#[derive(Clone, Copy, Debug, PartialEq, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum PhoneAction {
    Go,
    AddStop,
    End,
}

/// A request off the wire, checked ([`parse_request`]).
#[derive(Debug, PartialEq)]
pub struct PhoneRouteRequest {
    pub action: PhoneAction,
    /// The map node to go to (its uid), as the cab's own messages name it; 0 for End.
    pub node: u64,
    /// The other end of the lane past a place in a service area: a route goes to whichever it comes to last.
    pub also: Option<u64>,
}

/// Why a request wasn't taken.
#[derive(Debug, PartialEq)]
pub enum Refused {
    /// Another is still on its way.
    Busy,
    /// Too many lately.
    TooMany,
}

/// What the host does next for a request, as the cab's own page would ask it.
#[derive(Debug, PartialEq)]
pub enum PhoneStep {
    /// `PageMessage::Routes`: plan the routes to the node.
    Plan { id: u32, node: u64, also: Option<u64> },
    /// `PageMessage::Route`: the game's own Go, Add stop or End.
    Change { id: u32, action: PhoneAction, node: u64 },
    /// `PageMessage::Follow`: hand the route at `index` of those planned to the game.
    Follow { id: u32, index: usize },
}

/// The request a step is for.
fn step_id(step: &PhoneStep) -> u32 {
    match step {
        PhoneStep::Plan { id, .. } | PhoneStep::Change { id, .. } | PhoneStep::Follow { id, .. } => *id,
    }
}

/// `{"action":"go","node":"478ef4c4cd160002"}`, `{"action":"addStop","node":"…"}` or `{"action":"end"}`. A node is 1 to
/// 16 lowercase hex digits and not zero; Go may carry an `also` the same; End carries none. Anything else is no request.
pub fn parse_request(body: &[u8]) -> Option<PhoneRouteRequest> {
    #[derive(serde::Deserialize)]
    #[serde(deny_unknown_fields)]
    struct Body {
        action: PhoneAction,
        node: Option<String>,
        also: Option<String>,
    }
    fn node(text: &str) -> Option<u64> {
        // (`from_str_radix` takes a leading `+`, and upper case: neither is how the game's uids are written.)
        let plain = (1..=16).contains(&text.len()) && text.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'));
        plain.then(|| u64::from_str_radix(text, 16).ok()).flatten().filter(|&node| node != 0)
    }
    let body: Body = serde_json::from_slice(body).ok()?;
    match body.action {
        PhoneAction::End if body.node.is_some() || body.also.is_some() => None,
        PhoneAction::End => Some(PhoneRouteRequest { action: PhoneAction::End, node: 0, also: None }),
        action => {
            let also = match body.also.as_deref() {
                Some(_) if action != PhoneAction::Go => return None,
                Some(also) => Some(node(also)?),
                None => None,
            };
            Some(PhoneRouteRequest { action, node: node(body.node.as_deref()?)?, also })
        }
    }
}

/// Where a request is.
#[derive(Debug, PartialEq)]
enum Phase {
    /// Go: the routes are being planned.
    Planning,
    /// Go: the first of them is being handed to the game.
    Following,
    /// A route change is with the game.
    Changing,
}

struct Current {
    id: u32,
    node: u64,
    phase: Phase,
    since: Instant,
    /// When the request was asked: [`DEADLINE`] counts from here, whatever the phase.
    asked_at: Instant,
    reply: mpsc::SyncSender<String>,
}

/// The phone's route requests: the one in flight, the steps the host has yet to take for it, and when the last few
/// were asked.
#[derive(Default)]
pub struct PhoneRoutes {
    next: u32,
    current: Option<Current>,
    steps: VecDeque<PhoneStep>,
    asked: VecDeque<Instant>,
}

impl PhoneRoutes {
    /// Takes a request, if none is in flight and not too many came lately: the receiver gets the answer, one of the
    /// route changes' (`"done"`, `"onJob"`, …, as the page's `RouteAnswer`; `"ownWay"` when the game took another way
    /// than the one handed over), once.
    #[cfg(test)]
    pub fn ask(&mut self, request: PhoneRouteRequest, now: Instant) -> Result<mpsc::Receiver<String>, Refused> {
        self.ask_with_id(request, now).map(|(_, receiver)| receiver)
    }

    /// [`ask`](Self::ask), and the id the request goes by (for [`cancel`](Self::cancel)).
    pub fn ask_with_id(
        &mut self,
        request: PhoneRouteRequest,
        now: Instant,
    ) -> Result<(u32, mpsc::Receiver<String>), Refused> {
        if self.current.is_some() {
            return Err(Refused::Busy);
        }
        self.asked.retain(|at| now.saturating_duration_since(*at) < Duration::from_secs(60));
        if self.asked.len() >= MOST_PER_MINUTE {
            return Err(Refused::TooMany);
        }
        self.asked.push_back(now);
        // Thirty bits of counting, never 0.
        self.next = self.next.wrapping_add(1) & (PHONE - 1);
        if self.next == 0 {
            self.next = 1;
        }
        let id = PHONE | self.next;
        let (reply, receiver) = mpsc::sync_channel(1);
        let PhoneRouteRequest { action, node, also } = request;
        let (phase, step) = match action {
            PhoneAction::Go => (Phase::Planning, PhoneStep::Plan { id, node, also }),
            action => (Phase::Changing, PhoneStep::Change { id, action, node }),
        };
        self.current = Some(Current { id, node, phase, since: now, asked_at: now, reply });
        self.steps.push_back(step);
        Ok((id, receiver))
    }

    /// The phone stopped waiting for request `id`: it is over, and its steps not yet taken are dropped (a timed-out End
    /// or Go must not still reach the game). Another request's id is none of its business.
    pub fn cancel(&mut self, id: u32) {
        if self.current.as_ref().is_some_and(|current| current.id == id) {
            self.current = None;
            self.steps.clear();
        }
    }

    /// The steps the host takes now, in order: those answers asked for, and the fall-backs for what's taking too long
    /// (routes not planned in time: the game's own Go; the game not following, or not answering a change: `noAnswer`).
    pub fn take_steps(&mut self, now: Instant) -> Vec<PhoneStep> {
        let mut timed_out = false;
        if let Some(current) = &mut self.current {
            let waited = now.saturating_duration_since(current.since);
            if now.saturating_duration_since(current.asked_at) >= DEADLINE {
                timed_out = true;
            } else {
                match current.phase {
                    Phase::Planning if waited >= PLAN_WITHIN => {
                        current.phase = Phase::Changing;
                        current.since = now;
                        self.steps.push_back(PhoneStep::Change {
                            id: current.id,
                            action: PhoneAction::Go,
                            node: current.node,
                        });
                    }
                    Phase::Following if waited >= FOLLOW_WITHIN => timed_out = true,
                    Phase::Changing if waited >= CHANGE_WITHIN => timed_out = true,
                    _ => {}
                }
            }
        }
        if timed_out {
            // Told noAnswer, so nothing queued for it may still reach the game.
            self.steps.clear();
            self.finish("noAnswer");
        }
        // Steps of a request that is over (answered or cancelled) are stale.
        let live = self.current.as_ref().map(|current| current.id);
        self.steps.drain(..).filter(|step| Some(step_id(step)) == live).collect()
    }

    /// A message the host is about to post to the cab's page: caught if it answers a phone's request (and then not
    /// posted: returns true). Every message of a phone's id is caught, an answer to a request that's over too.
    pub fn intercept(&mut self, json: &str) -> bool {
        self.intercept_at(json, Instant::now())
    }

    fn intercept_at(&mut self, json: &str, now: Instant) -> bool {
        // Most messages (telemetry) have no such id: a look before any parsing.
        if !json.contains("\"id\":")
            || !["routes", "routeAnswer", "followed", "offeredWays"].iter().any(|t| json.contains(t))
        {
            return false;
        }
        let Ok(message) = serde_json::from_str::<serde_json::Value>(json) else { return false };
        let Some(kind @ ("routes" | "routeAnswer" | "followed" | "offeredWays")) = message["type"].as_str() else {
            return false;
        };
        let Some(id) = message["id"].as_u64().and_then(|id| u32::try_from(id).ok()) else { return false };
        if id & PHONE == 0 || id & (1 << 31) != 0 {
            return false;
        }
        let Some(current) = self.current.as_mut().filter(|current| current.id == id) else { return true };
        match (kind, &current.phase) {
            ("routes", Phase::Planning) => {
                if message["routes"].as_array().is_some_and(|routes| !routes.is_empty()) {
                    current.phase = Phase::Following;
                    current.since = now;
                    self.steps.push_back(PhoneStep::Follow { id, index: 0 });
                } else {
                    // None planned (a map built before routes were, no way there): the game's own Go, as the cab's card.
                    current.phase = Phase::Changing;
                    current.since = now;
                    self.steps.push_back(PhoneStep::Change { id, action: PhoneAction::Go, node: current.node });
                }
            }
            ("routeAnswer", Phase::Changing) => {
                let answer = message["answer"].as_str().unwrap_or("noAnswer").to_owned();
                self.finish(&answer);
            }
            ("followed", Phase::Following) => {
                let answer = if message["follows"].as_bool() == Some(true) {
                    "done"
                } else {
                    message["answer"].as_str().unwrap_or("noAnswer")
                };
                let answer = answer.to_owned();
                self.finish(&answer);
            }
            // A message of another phase (a late `routes` after the fall-back to Go), or `offeredWays`: nothing to do.
            _ => {}
        }
        true
    }

    /// Answers the request in flight, and is free for the next. (The phone that stopped waiting dropped its receiver:
    /// the answer goes nowhere, and nothing breaks.)
    fn finish(&mut self, answer: &str) {
        if let Some(current) = self.current.take() {
            let _ = current.reply.try_send(answer.to_owned());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn go(node: u64) -> PhoneRouteRequest {
        PhoneRouteRequest { action: PhoneAction::Go, node, also: None }
    }

    fn after(start: Instant, seconds: u64) -> Instant {
        start + Duration::from_secs(seconds)
    }

    fn id_of(step: &PhoneStep) -> u32 {
        match step {
            PhoneStep::Plan { id, .. } | PhoneStep::Change { id, .. } | PhoneStep::Follow { id, .. } => *id,
        }
    }

    #[test]
    fn parses_good_requests_and_nothing_else() {
        let ok = |body: &str| parse_request(body.as_bytes());
        assert_eq!(
            ok(r#"{"action":"go","node":"478ef4c4cd160002"}"#),
            Some(PhoneRouteRequest { action: PhoneAction::Go, node: 0x478e_f4c4_cd16_0002, also: None })
        );
        assert_eq!(
            ok(r#"{"action":"go","node":"a","also":"ff"}"#),
            Some(PhoneRouteRequest { action: PhoneAction::Go, node: 0xa, also: Some(0xff) })
        );
        assert_eq!(
            ok(r#"{"action":"addStop","node":"1f"}"#),
            Some(PhoneRouteRequest { action: PhoneAction::AddStop, node: 0x1f, also: None })
        );
        assert_eq!(
            ok(r#"{"action":"end"}"#),
            Some(PhoneRouteRequest { action: PhoneAction::End, node: 0, also: None })
        );
        for bad in [
            "",
            "{}",
            "[]",
            r#"{"action":"fly","node":"a"}"#,
            r#"{"action":"go"}"#,
            r#"{"action":"go","node":"a","extra":1}"#,
            r#"{"action":"go","node":"xyz"}"#,
            r#"{"action":"go","node":"A"}"#,
            r#"{"action":"go","node":"+1"}"#,
            r#"{"action":"go","node":""}"#,
            r#"{"action":"go","node":"0"}"#,
            r#"{"action":"go","node":"0000"}"#,
            r#"{"action":"go","node":"10000000000000000"}"#,
            r#"{"action":"go","node":5}"#,
            r#"{"action":"addStop","node":"a","also":"b"}"#,
            r#"{"action":"go","node":"a","also":"0"}"#,
            r#"{"action":"end","node":"a"}"#,
            r#"{"action":"end","also":"a"}"#,
        ] {
            assert_eq!(ok(bad), None, "{bad}");
        }
    }

    #[test]
    fn takes_one_at_a_time_and_a_few_a_minute() {
        let start = Instant::now();
        let mut routes = PhoneRoutes::default();
        let first = routes.ask(go(1), start).unwrap();
        assert_eq!(routes.ask(go(2), start).unwrap_err(), Refused::Busy);
        // It ends unanswered, and the next may come.
        routes.finish("done");
        assert_eq!(first.try_recv().unwrap(), "done");
        for _ in 1..MOST_PER_MINUTE {
            assert!(routes.ask(go(3), start).is_ok());
            routes.finish("done");
        }
        assert_eq!(routes.ask(go(3), start).unwrap_err(), Refused::TooMany);
        assert_eq!(routes.ask(go(3), after(start, 59)).unwrap_err(), Refused::TooMany);
        // A minute after, there is room again.
        assert!(routes.ask(go(3), after(start, 61)).is_ok());
    }

    #[test]
    fn go_with_no_routes_planned_asks_the_games_own_go() {
        let start = Instant::now();
        let mut routes = PhoneRoutes::default();
        let reply = routes.ask(go(0x2a), start).unwrap();
        let [PhoneStep::Plan { id, node, also }] = routes.take_steps(start)[..] else { panic!("a plan") };
        assert_eq!((node, also), (0x2a, None));
        assert_eq!(id & PHONE, PHONE);
        assert!(routes.intercept_at(&format!(r#"{{"type":"routes","id":{id},"routes":[]}}"#), start));
        assert_eq!(routes.take_steps(start), [PhoneStep::Change { id, action: PhoneAction::Go, node: 0x2a }]);
        assert!(reply.try_recv().is_err());
        assert!(routes.intercept_at(&format!(r#"{{"type":"routeAnswer","id":{id},"answer":"onJob"}}"#), start));
        assert_eq!(reply.try_recv().unwrap(), "onJob");
        // Free again.
        assert!(routes.ask(go(1), start).is_ok());
    }

    #[test]
    fn go_follows_the_first_route_planned() {
        let start = Instant::now();
        let mut routes = PhoneRoutes::default();
        let reply = routes.ask(PhoneRouteRequest { action: PhoneAction::Go, node: 7, also: Some(8) }, start).unwrap();
        let [PhoneStep::Plan { id, also, .. }] = routes.take_steps(start)[..] else { panic!("a plan") };
        assert_eq!(also, Some(8));
        assert!(
            routes.intercept_at(&format!(r#"{{"type":"routes","id":{id},"routes":[{{"plan":"fastest"}}]}}"#), start)
        );
        // The route lines the host sends along for the cab's map are of no matter, and are caught too.
        assert!(routes.intercept_at(&format!(r#"{{"type":"offeredWays","id":{id},"index":0}}"#), start));
        assert_eq!(routes.take_steps(start), [PhoneStep::Follow { id, index: 0 }]);
        assert!(
            routes
                .intercept_at(&format!(r#"{{"type":"followed","id":{id},"follows":false,"answer":"ownWay"}}"#), start)
        );
        assert_eq!(reply.try_recv().unwrap(), "ownWay");

        let reply = routes.ask(go(7), start).unwrap();
        let [PhoneStep::Plan { id, .. }] = routes.take_steps(start)[..] else { panic!("a plan") };
        routes.intercept_at(&format!(r#"{{"type":"routes","id":{id},"routes":[{{}}]}}"#), start);
        routes.take_steps(start);
        routes.intercept_at(&format!(r#"{{"type":"followed","id":{id},"follows":true,"answer":"done"}}"#), start);
        assert_eq!(reply.try_recv().unwrap(), "done");
        let reply = routes.ask(go(7), start).unwrap();
        let [PhoneStep::Plan { id, .. }] = routes.take_steps(start)[..] else { panic!("a plan") };
        routes.intercept_at(&format!(r#"{{"type":"routes","id":{id},"routes":[{{}}]}}"#), start);
        routes.take_steps(start);
        routes.intercept_at(&format!(r#"{{"type":"followed","id":{id},"follows":false,"answer":"full"}}"#), start);
        assert_eq!(reply.try_recv().unwrap(), "full");
    }

    #[test]
    fn add_stop_and_end_go_straight_to_the_game() {
        let start = Instant::now();
        let mut routes = PhoneRoutes::default();
        let reply = routes.ask(PhoneRouteRequest { action: PhoneAction::AddStop, node: 9, also: None }, start).unwrap();
        let steps = routes.take_steps(start);
        let [PhoneStep::Change { id, action: PhoneAction::AddStop, node: 9 }] = steps[..] else { panic!("{steps:?}") };
        routes.intercept_at(&format!(r#"{{"type":"routeAnswer","id":{id},"answer":"done"}}"#), start);
        assert_eq!(reply.try_recv().unwrap(), "done");
        let reply = routes.ask(PhoneRouteRequest { action: PhoneAction::End, node: 0, also: None }, start).unwrap();
        let steps = routes.take_steps(start);
        assert!(matches!(steps[..], [PhoneStep::Change { action: PhoneAction::End, node: 0, .. }]), "{steps:?}");
        routes.intercept_at(&format!(r#"{{"type":"routeAnswer","id":{},"answer":"done"}}"#, id_of(&steps[0])), start);
        assert_eq!(reply.try_recv().unwrap(), "done");
    }

    #[test]
    fn routes_not_planned_in_time_fall_back_to_the_games_own_go() {
        let start = Instant::now();
        let mut routes = PhoneRoutes::default();
        let reply = routes.ask(go(5), start).unwrap();
        let [PhoneStep::Plan { id, .. }] = routes.take_steps(start)[..] else { panic!("a plan") };
        assert!(routes.take_steps(after(start, 7)).is_empty());
        assert_eq!(routes.take_steps(after(start, 8)), [PhoneStep::Change { id, action: PhoneAction::Go, node: 5 }]);
        // The routes that come late are caught and ignored (the request is on its Go now).
        assert!(routes.intercept_at(&format!(r#"{{"type":"routes","id":{id},"routes":[{{}}]}}"#), start));
        assert!(routes.take_steps(after(start, 9)).is_empty());
        routes.intercept_at(&format!(r#"{{"type":"routeAnswer","id":{id},"answer":"done"}}"#), start);
        assert_eq!(reply.try_recv().unwrap(), "done");
    }

    #[test]
    fn a_game_that_does_not_follow_or_answer_is_told_no_answer() {
        let start = Instant::now();
        let mut routes = PhoneRoutes::default();
        let reply = routes.ask(go(5), start).unwrap();
        let [PhoneStep::Plan { id, .. }] = routes.take_steps(start)[..] else { panic!("a plan") };
        routes.intercept_at(&format!(r#"{{"type":"routes","id":{id},"routes":[{{}}]}}"#), start);
        routes.take_steps(start);
        assert!(routes.take_steps(after(start, 34)).is_empty());
        assert!(reply.try_recv().is_err());
        routes.take_steps(after(start, 35));
        assert_eq!(reply.try_recv().unwrap(), "noAnswer");

        let reply =
            routes.ask(PhoneRouteRequest { action: PhoneAction::End, node: 0, also: None }, after(start, 40)).unwrap();
        routes.take_steps(after(start, 40));
        routes.take_steps(after(start, 45));
        assert!(reply.try_recv().is_err());
        routes.take_steps(after(start, 46));
        assert_eq!(reply.try_recv().unwrap(), "noAnswer");
    }

    #[test]
    fn a_timed_out_request_leaves_no_steps_for_the_game() {
        let start = Instant::now();
        let mut routes = PhoneRoutes::default();
        // An End the host never took in time: told noAnswer, and never taken afterwards either.
        let reply = routes.ask(PhoneRouteRequest { action: PhoneAction::End, node: 0, also: None }, start).unwrap();
        assert!(routes.take_steps(after(start, 7)).is_empty());
        assert_eq!(reply.try_recv().unwrap(), "noAnswer");
        assert!(routes.take_steps(after(start, 8)).is_empty());
        // The overall deadline counts from the ask, whatever the phase.
        let reply = routes.ask(go(5), after(start, 10)).unwrap();
        routes.take_steps(after(start, 10));
        assert!(reply.try_recv().is_err());
        routes.take_steps(after(start, 10) + DEADLINE);
        assert_eq!(reply.try_recv().unwrap(), "noAnswer");
        assert!(REPLY_WITHIN > DEADLINE && DEADLINE >= PLAN_WITHIN + FOLLOW_WITHIN);
    }

    #[test]
    fn cancel_drops_the_request_and_its_steps() {
        let start = Instant::now();
        let mut routes = PhoneRoutes::default();
        let (id, reply) = routes.ask_with_id(go(5), start).unwrap();
        routes.cancel(id ^ 1);
        assert_eq!(routes.take_steps(start).len(), 1);
        routes.cancel(id);
        assert!(routes.take_steps(start).is_empty());
        drop(reply);
        // Free for the next, whose steps are its own.
        let (next, _reply) = routes.ask_with_id(go(6), start).unwrap();
        assert_ne!(next, id);
        let steps = routes.take_steps(start);
        assert_eq!(steps.len(), 1);
        assert_eq!(id_of(&steps[0]), next);
    }

    #[test]
    fn the_cabs_own_messages_are_never_caught() {
        let start = Instant::now();
        let mut routes = PhoneRoutes::default();
        let _reply = routes.ask(go(5), start).unwrap();
        for cab in [
            r#"{"type":"routes","id":3,"routes":[]}"#,
            r#"{"type":"routeAnswer","id":0,"answer":"done"}"#,
            // A hand-over's own route change (`FOLLOWING`), even with the phone's bit set.
            r#"{"type":"routeAnswer","id":3221225473,"answer":"done"}"#,
            r#"{"type":"followed","id":2147483652,"follows":true,"answer":"done"}"#,
            r#"{"type":"telemetry","data":{"id":5}}"#,
            "not json at all \"id\": routes",
        ] {
            assert!(!routes.intercept_at(cab, start), "{cab}");
        }
        // The one in flight is as it was.
        assert_eq!(routes.take_steps(start).len(), 1);
    }

    #[test]
    fn a_stale_phone_id_is_caught_and_a_dropped_receiver_breaks_nothing() {
        let start = Instant::now();
        let mut routes = PhoneRoutes::default();
        // Nothing in flight: an answer for a phone's id is still the phone's, not the cab's.
        assert!(routes.intercept_at(&format!(r#"{{"type":"routeAnswer","id":{},"answer":"done"}}"#, PHONE | 9), start));
        let reply = routes.ask(PhoneRouteRequest { action: PhoneAction::End, node: 0, also: None }, start).unwrap();
        let steps = routes.take_steps(start);
        let id = id_of(&steps[0]);
        // Another request's id is stale for this one.
        assert!(routes.intercept_at(&format!(r#"{{"type":"routeAnswer","id":{},"answer":"done"}}"#, id ^ 1), start));
        assert!(reply.try_recv().is_err());
        drop(reply);
        assert!(routes.intercept_at(&format!(r#"{{"type":"routeAnswer","id":{id},"answer":"done"}}"#), start));
        assert!(routes.ask(go(1), start).is_ok());
    }

    #[test]
    fn ids_carry_the_phone_bit_and_never_clash_with_the_cabs() {
        let start = Instant::now();
        let mut routes = PhoneRoutes { next: PHONE - 2, ..Default::default() };
        let mut seen = Vec::new();
        for _ in 0..3 {
            let reply = routes.ask(PhoneRouteRequest { action: PhoneAction::End, node: 0, also: None }, start);
            assert!(reply.is_ok());
            let id = id_of(&routes.take_steps(start)[0]);
            assert_eq!(id & PHONE, PHONE);
            assert_eq!(id & (1 << 31), 0);
            assert_ne!(id, PHONE);
            seen.push(id);
            routes.finish("done");
            routes.asked.clear();
        }
        assert_eq!(seen, [PHONE | (PHONE - 1), PHONE | 1, PHONE | 2]);
    }
}
