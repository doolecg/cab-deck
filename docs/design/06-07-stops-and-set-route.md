# Design: item 6 (fuel and rest stops) + item 7 (set the game's route from the phone)

Designed by Opus, 2026-11-26. No new map export, no rebuild. Pin look: reuse the existing badges (`placeIcons.ts`) so cab and phone match; the look doc's rounded-square pins are a later option.

## What exists
- `crates/mapdata/src/area.rs` puts places in the tiles' `place` layer from zoom 11 (ferry/train/border 9). Kinds: fuel, service, garage, dealer, company, parking, hotel, recruitment, weigh, ferry, train, toll, border.
- `export.rs` (~527) writes `places.json` `{kind, at:[lng,lat], node:hex, also?, name?, localized?, city?, cityId?}` (Europe: 6,175 places, 880 KB; fuel 1,422, parking 1,874, hotel 148, service 275).
- Phone can reach it: `map.json` names `places`; `mapData.ts` → `MapData.places`; `phone.rs::map_file` serves `/maps/<folder>/tiles-*/` immutable; `mapFetch` adds the Bearer token; `usePlaces()` works on the phone.
- Phone already draws the cab's pins (`placeLayers()`, badges from `placeIcons.ts`) from zoom 12 (companies 13, transit 10); driving camera 15.9-17.2. They vanish zoomed out; route pins should stay.
- Cab set-destination: `Destinations.tsx PlaceCard` → `offer()` → `planRoutes(node, also)` posts `{type:'routes',id,node,also}` → host `lib.rs` (~1061 `PageMessage::Routes`) `planner.ask` → `planner.answer()` posts `{type:'routes',id,routes}` and sets `planner.last` → Go: `followRoute(id, picked)` posts `{type:'follow'}` → `PageMessage::Follow` → `route_changes.ask(id|FOLLOWING, Follow, end)` + `handover::Handover` writing `bridge.route` (`RouteBlock`, plugin `navigation.rs`) → `{type:'followed',id,follows,answer}`. No planned routes → `changeRoute('go')` → `PageMessage::Route` → `route_changes.ask` → `{type:'routeAnswer',id,answer}`.
- `text.destinations.*` (kinds, go, addStop, endRoute, done, ownWay, finding, noResults, error answers) translated in every cab language. `phone/strings.ts` English only.

## Item 6
1. `ui/src/cabin/maps/places.ts`: export existing `loadPlaces(url)`.
2. New `ui/src/cabin/maps/routePlaces.ts` (pure):
```ts
export const ROUTE_PLACE_KINDS = ['fuel', 'parking', 'hotel', 'service'] as const
export const REST_KINDS = ['parking', 'hotel'] as const
export const ROUTE_PLACES_MOST = 60
export function routePlaceFeatures(ahead: readonly Ahead[], most = ROUTE_PLACES_MOST): GeoJSON.Feature<GeoJSON.Point, { kind: string; along: number }>[]
export function nextStopsAhead(ahead: readonly Ahead[]): { fuel: Ahead | null; rest: Ahead | null }
```
Filter kinds, order by `along`, limit; first fuel and first parking/hotel. Tests `routePlaces.test.ts`: kinds, limit, order, rest = hotel or parking, nulls.
3. `style.ts`: `ROUTE_PLACES_SOURCE = 'haulnav-route-places'` (`{type:'geojson', data: NO_LINE}`); `routePlacesLayer()`: id `route-places`, symbol, `minzoom: ROUTE_PLACE_MIN_ZOOM` (7), `maxzoom: PLACE_MIN_ZOOM` (12); layout `icon-image: ['concat', PLACE_ICON_PREFIX, ['get','kind']]`, `icon-size` 0.5@7 → 0.8@12, `icon-padding: 4`, `symbol-sort-key: ['get','along']`, viewport pitch/rotation alignment; inserted just before `...placeLayers()`. Test: exists, maxzoom equals tile places' minzoom, source declared.
4. `liveMap.ts`: `LiveMap.routePlaces: { places: Destination[] | null | undefined; told: number; route: LiveState['route'] | null }`; `syncRoutePlaces(target, now)` after `syncRouteTraffic`, every `ROUTE_PLACES_EVERY = 5000` ms or when `routeShown.route` changes: load places once per map (`loadPlaces(data.places)`); no route / no progress / overview → clear source and store; else `placesAhead(places.filter(kinds), shown.spans, progress)` → `setData(routePlaceFeatures(ahead))` → `useRouteAhead.setState(nextStopsAhead(ahead))`. Export `useRouteAhead = create<{fuel: Ahead|null; rest: Ahead|null}>(() => ({fuel:null, rest:null}))`.
5. New `ui/src/phone/stopsAhead.ts` (pure):
```ts
export interface StopChip { kind: 'fuel' | 'rest'; name: string; distance: string; onRoute: boolean; urgent: boolean }
export function stopChips(input: { route: {fuel: Ahead|null; rest: Ahead|null} | null; nearest: {fuel: Destination|null; rest: Destination|null; from: [number,number]|null}; fuelLevel: GaugeLevel; restLevel: GaugeLevel; scale: number; mph: boolean; text: Strings }): StopChip[]
```
On a route: along × scale via `formatTripDistance`. No route: nearest straight-line (`nearestOfKind(...,1)`, recomputed on the 250 m step `Destinations.useTruckAt` uses). `urgent` when matching ring warn/bad. Names `nameOf(place, text.destinations.kinds[kind])`. Test `stopsAhead.test.ts`.
6. `MapScreen.tsx`: `<StopsAhead/>` in `TripSheet` under `<Rings>` (open sheet all, compact urgent only); each chip a button opening item 7's place card; `phone.css` `.stops-ahead`, `.stop-chip`, `.stop-chip.urgent` with existing card tokens; new colour pairs into `palette.test.ts`.

## Item 7
Phone does what the cab's card does on Go with the default pick: plan, follow route 0, fall back to the game's Go when none planned. Add stop / End route go straight to `route_changes`. Host turns phone requests into the same `PageMessage`s; answers for phone ids are caught in `Cabin::post_json`.

New `crates/host/src/phone_route.rs`:
```rust
pub const PHONE: u32 = 1 << 30;           // FOLLOWING is 1<<31; cab ids are small
const PLAN_WITHIN: Duration = 8s; const FOLLOW_WITHIN: Duration = 35s; const CHANGE_WITHIN: Duration = 6s;
const MOST_PER_MINUTE: usize = 6;
pub const REPLY_WITHIN: Duration = 40s;
#[derive(Clone, Copy, Debug, PartialEq, serde::Deserialize)] #[serde(rename_all="camelCase")]
pub enum PhoneAction { Go, AddStop, End }
#[derive(Debug, PartialEq)] pub struct PhoneRouteRequest { pub action: PhoneAction, pub node: u64, pub also: Option<u64> }
pub enum Refused { Busy, TooMany }
#[derive(Debug, PartialEq)]
pub enum PhoneStep { Plan { id: u32, node: u64, also: Option<u64> }, Change { id: u32, action: PhoneAction, node: u64 }, Follow { id: u32, index: usize } }
pub fn parse_request(body: &[u8]) -> Option<PhoneRouteRequest>
pub struct PhoneRoutes { next: u32, current: Option<Current>, steps: VecDeque<PhoneStep>, asked: VecDeque<Instant> }
impl PhoneRoutes {
  pub fn ask(&mut self, request: PhoneRouteRequest, now: Instant) -> Result<mpsc::Receiver<String>, Refused>
  pub fn take_steps(&mut self, now: Instant) -> Vec<PhoneStep>
  pub fn intercept(&mut self, json: &str) -> bool
}
```
- `parse_request`: `deny_unknown_fields` on `{action, node?, also?}`; node/also 1-16 lowercase hex, non-zero; node required for go/addStop, absent for end; also only with go.
- `ask`: `Busy` if one in flight; `TooMany` if ≥6 in last 60 s; ids `PHONE | n` (n wraps in 30 bits, never 0); go → `Plan`, addStop/end → `Change`; reply on `mpsc::sync_channel(1)` via `try_send`.
- `take_steps`: drain; still planning after 8 s → `Change{Go}`; following > 35 s or changing > 6 s → reply `noAnswer`, clear.
- `intercept`: parse `{type, id, …}`; only when `id & PHONE != 0 && id & FOLLOWING == 0`; returns true for all phone ids. `routes`: current+planning → empty → `Change{id, Go, node}`, else `Follow{id, 0}`. `routeAnswer` → reply answer, clear. `followed` → `done` if follows else `answer` (covers `ownWay`), clear. `offeredWays` dropped. Stale ids dropped.
- Tests: parsing (good, unknown fields, bad hex, node=0, end with node, oversized hex); busy + rate limit; go: plan → empty routes → change → routeAnswer; go: plan → routes → follow → followed (ownWay); plan timeout → Go; follow timeout → noAnswer; cab and FOLLOWING ids never intercepted; dropped receiver no panic.

`crates/host/src/phone.rs`: `PhoneHub` gets `routes: Mutex<PhoneRoutes>`, `route_steps(&self, now) -> Vec<PhoneStep>`, `intercept_route(&self, json) -> bool` (cheap `"id":` check first), `ask_route(&self, req, now)`. `Request::bearer()` header only (no `?token=` for writes: Authorization forces a CORS preflight this server never answers). `origin_allowed(origin, host)`: none passes, else must equal `http://{host}`. `"route"` in `RESERVED`; reasons 409, 415. New arm before the static catch-all:
```
("POST", "/route"):
  bearer known?                    else 401 {"error":"not paired"}
  Origin allowed?                  else 403
  Content-Type application/json?   else 415
  parse_request(body)              else 400 {"error":"bad request"}   (body ≤ MAX_BODY 1024)
  hub.ask_route → Busy 409 {"error":"busy"} / TooMany 429 {"error":"too many"}
  rx.recv_timeout(REPLY_WITHIN): Ok(a) → 200 {"answer":a}; Err → 200 {"answer":"noAnswer"}
```
Log one line per request (action, answer), never the token. Update module docs. Tests: `route_needs_a_bearer_header_not_a_query_token`, `route_refuses_other_origins`, `route_refuses_non_json` (in-memory request like existing tests).

`crates/host/src/lib.rs`: `mod phone_route;`; `Cabin::post_json`: `if self.phones.intercept_route(json) { return Ok(()); }` before `publish`; page-message loop chains `phones.route_steps(Instant::now())` mapped via `impl From<PhoneStep> for PageMessage` (`Plan` → `Routes{id, node: format!("{node:x}"), also}`; `Change` → `Route{id, action, node: Some(hex)}` / End `None`; `Follow` → `Follow{id, index}`) + `impl From<PhoneAction> for PageRouteAction`; after `planner.answer()`, `route_watch.offer` only if `last.id & phone_route::PHONE == 0`. Test: `PageMessage::from(PhoneStep)` equals `parse_page_message` of the cab's JSON. No plugin/bridge change.

Phone UI:
- New `ui/src/cabin/maps/routeAnswer.ts`: move `answerText` out of `Destinations.tsx`; add `routeActions(job, route): ('go'|'addStop')[]` (job → addStop; route → go, addStop; else go). Tests.
- New `ui/src/phone/setRoute.ts`: `routeBody(action, place?)`; pure `routeResult(status, body)` (200 known answer → `{ok: answer==='done'||answer==='ownWay', answer}`; 401 notPaired; 409 busy; 429 tooMany; else unreachable); `setGameRoute(action, place?)` fetch POST `/route` with JSON + `Authorization: Bearer ${keptToken()}`, network errors → unreachable. Tests.
- New `ui/src/phone/search.ts` (pure): `phoneResults(places, query, from, kinds, along?)` copying the cab's rule (on a route only places along it); `homeKinds = ['fuel','parking','service','hotel','city']`; `useSearchOpen` store. Tests.
- New `ui/src/phone/SearchSheet.tsx`: full-screen panel, `<input type="search" enterkeyhint="search">`, placeholder `text.searchPlaces`. Empty: End route (route and no job), kind buttons, recents (`useRecents`). Typing: results (`PlaceBadge`, `nameOf`, distance). Place card: name, kind · city, distance, `routeActions` buttons. Pressing: disabled, status `text.destinations.finding` (Go) or `phone.settingRoute`. Success: `remember(place)`, close, `role="status"` toast (`done.go`/`done.addStop`/`ownWay`). Failure: `answerText(...)` or phone message. Not live / `gameRunning === false` / no telemetry: disabled + `phone.startGameToRoute`. Escape/Back closes; focus in on open, back to fab on close. `StopsAhead` chips open it onto a place.
- `MapScreen.tsx`: search fab (own magnifier SVG) in `MapButtons`, `aria-label={phone.search}`; `<SearchSheet/>` when open and `data` exists; `<StopsAhead/>`.

Strings (phone `ENGLISH` only): `search` 'Search places', `closeSearch` 'Close search', `settingRoute` 'Setting the route in the game…', `routeBusy` 'Another route change is still on its way', `routeTooMany` 'Too many route changes. Wait a moment', `routeUnreachable` 'Couldn’t reach the PC', `routeNotPaired` 'This phone isn’t paired any more. Pair it again', `startGameToRoute` 'Start the game to set a route', `stopsAhead` 'Stops ahead', `nextFuel(distance)` 'Fuel in 34 km', `nextRest(distance)`, `nearestFuel(distance)` 'Nearest fuel 12 km away', `nearestRest(distance)`.

Risks: one shared planner/handover (whoever asks last wins); search on a route covers only places along it; HTTP thread waits ≤ 40 s (one in flight); places.json 880 KB uncompressed (cached immutable); host restart drops receiver → noAnswer; node checked only by the game; route pins linger ≤ 5 s.

Files: new `crates/host/src/phone_route.rs`, `ui/src/cabin/maps/{routePlaces,routeAnswer}.ts` + tests, `ui/src/phone/{setRoute,search,stopsAhead}.ts` + tests, `ui/src/phone/SearchSheet.tsx`. Changed `crates/host/src/{phone.rs,lib.rs}`, `ui/src/cabin/maps/{places.ts,style.ts,style.test.ts,liveMap.ts,Destinations.tsx}`, `ui/src/phone/{MapScreen.tsx,strings.ts,phone.css,palette.test.ts}`.
Manual: pair; search a city, Go, cab shows route; add a stop on a job; Go with game closed → "The game didn’t answer" after ~8-11 s; curl without header 401, `?token=` only 401, `text/plain` 415.
