# Design: item 9 (map looks) + item 8 part (lanes, traffic lights)

Designed by Opus, 2026-11-26. Owner-question defaults taken by the lead: phone defaults to Detailed (same as cab); the lane strip hides when every lane is fine; step 10 (map-wide lights, forces a rebuild) waits for the next rebuild-forcing change.

## 0. What exists
- `ui/src/cabin/maps/style.ts` has one `PALETTES: Record<Appearance, Palette>` = the Apple-style look (future "Classic"). Road palette not built. `driven`, `offered` exist.
- Night by game time exists (`state/appearance.ts` `resolveAppearance`); phone has `phoneAppearance`.
- Speed bubble on phone (`Speeds` in MapScreen.tsx), not cab. Zoom by speed exists (`camera.ts` `zoomForSpeed`).
- Buildings / raised roads: host `MapSettings { buildings, roads, fast }` → `settings` message → `useCabin.mapBuildings/mapRoads`. Phone never gets `settings` (not in `phone.rs` `FORWARDED`): phone settings live in phone storage (`blackNight.ts` pattern).
- Turns are worked out at runtime: host `route.rs` calls `haulnav_mapdata::junctions::Junctions::junctions()`, reading route-sector prefabs from game files; it already has `prefab`, `own(a)`, `own(b)` per junction, plus `lanes::lanes_driven/lanes_at`, curve `semaphore`, `definitions.barriers`.
- `routePaths` is forwarded to the phone as is.

**Key decision:** lane and traffic-light data for the route come from the runtime junction reader, not map files. No rebuild, no map format change. Only optional step 10 needs map files.

## 1. How the looks relate
| Setting | Values | Where | Default |
|---|---|---|---|
| Colours | `road` / `classic` | Cab: companion Map page (host `MapSettings.colours`). Phone: its sheet (phone storage) | `road` |
| Drive look | `clean` / `detailed` | same (`MapSettings.look`) | `detailed` both |
| Appearance | auto/light/dark | unchanged | unchanged |

Overview is a mode: whenever `useMapBrowsing.browsing` is true (incl. the route-overview mode from item 4). `activeLook(drive, browsing): MapLook = browsing ? 'overview' : drive`.

| Rule | clean | detailed | overview |
|---|---|---|---|
| buildings | off | per `mapBuildings` | per `mapBuildings` |
| quiet palette | yes | no | no |
| routeGlow | yes | night only | no |
| turnArrow | no | yes | no |
| trafficLights | no | yes | no |
| laneArrows | no | yes | no |
| placeKinds | `ROUTE_KINDS` (fuel, parking, service, toll, ferry, train, border) | all | filter's choice |
| lane strip on card | yes | yes | n/a |

## 2. Data shapes
Rust new `crates/mapdata/src/lane_guide.rs`:
```rust
pub const ARROW_UTURN: u8 = 1; pub const ARROW_LEFT: u8 = 2; pub const ARROW_SLIGHT_LEFT: u8 = 4;
pub const ARROW_STRAIGHT: u8 = 8; pub const ARROW_SLIGHT_RIGHT: u8 = 16; pub const ARROW_RIGHT: u8 = 32;
#[derive(Clone, Debug, PartialEq)] pub struct Lane { pub at: Point, pub arrows: u8, pub lit: bool }
#[derive(Clone, Debug, PartialEq)] pub struct LaneGuide { pub lanes: Vec<Lane>, /* unit, into the junction */ pub way: Point }
pub fn lane_guide(prefab: &Prefab, from: usize, to: usize) -> Option<LaneGuide>   // prefab space
impl LaneGuide { pub fn placed(&self, p: &PrefabPlacement) -> LaneGuide }        // world space
pub fn signal_on(prefab: &Prefab, from: usize, to: usize, lights: &HashSet<u64>) -> Option<Point>
```
`lane_guide`: None if `lanes_at(prefab, from)` empty or prefab `has_ring()`. Group start points of `nodes[from].curves_in` within 1.0 m: one group = one lane. Order left→right with `lanes::right_of(way_in, start - node.position)` ascending. Arrows = union over exit nodes its curves reach (`reachable`) of the angle class of `signed_angle(way_in, -nodes[e].direction)` using existing `STRAIGHT` (20), `SLIGHT` (45), `TURN` (135); sharp counts as left/right; ≥165° U-turn. `lit` if a curve in it reaches `to` and `curve.trucks`. None if <2 or >8 lanes.
`signal_on`: first curve in `prefab.lanes(from, to).0` whose `semaphore` is in `lights`; its `start`.
`world.rs` `Definitions`: `traffic_lights: HashSet<u64>` built like `barriers` from profiles whose `type` starts with `traffic` (inherited included). Confirm type names with an `#[ignore]` test logging every `semaphore_profile` type.
`junctions.rs` `Junction`: `lanes: Option<LaneGuide>` (only when `maneuver.is_some()`), `signal: Option<Point>` (placed).

Wire: `routePaths` maneuvers get a 5th element, plus `signals`. Old pages ignore both.
```json
"maneuvers":[[2,"right",88.0,null,{"lit":[false,true],"arrows":[10,40],"at":[[x,z],[x,z]],"way":[0.71,-0.71]}]],
"signals":[[4,x,z]]
```
`at` rounded to 0.01 m.

TS new `ui/src/cabin/maps/laneGuide.ts`:
```ts
export type LaneArrow = 'u-turn'|'left'|'slight-left'|'straight'|'slight-right'|'right'
export interface GuideLane { arrows: LaneArrow[]; lit: boolean; at: Point }
export interface LaneGuide { lanes: GuideLane[]; way: Point }
export function laneGuideOf(raw: unknown): LaneGuide | null      // strict validation
export const LANES_WITHIN = 2000
export function laneStripOf(m: Maneuver, distance: number): GuideLane[] | null // null: no guide, > LANES_WITHIN, or all lit
```
`guidance.ts` `Maneuver` gets `lanes?: LaneGuide | null`. Live `route` gets `signals: { node: number; at: Point }[]`.

## 3. Steps (one commit each)
**1. mapdata lane guide + signals (Rust).** New `lane_guide.rs`; `lib.rs` `pub mod lane_guide`; `junctions.rs` fill `lanes`/`signal` in the loop (~line 172) with the `placement` there; `world.rs` `traffic_lights`. Make `tests::prefab` builder in junctions.rs `#[cfg(test)] pub(crate)`. Tests: 3-lane approach to exit (right lit, slight-right); crossing lane 1 left-only, lane 2 straight+right; two curves one start = one lane; cars-only never lit; roundabout None; single lane None; left-hand traffic keeps physical order; `placed` rotates `way`; `signal_on` ignores barriers.

**2. host sends it.** `crates/host/src/route.rs` (`RouteUpdate::Paths.maneuvers: Vec<(usize, Maneuver, Option<LaneGuide>)>`, `signals: Vec<(usize, Point)>`, filled in `resolve_junctions`); `crates/host/src/lib.rs` (`route_message_for` writes 5th element and `signals`; update exact-JSON test ~3076 + a case with lanes; doc comment ~2566).

**3. UI plumbing.** New `laneGuide.ts` + test; `ui/src/shared/host.ts` (optional 5th tuple element `unknown`; `signals?: [number, number, number][]`); `guidance.ts` (`lanes?`); `ui/src/cabin/state/store.ts` (`routePaths` case: `lanes: laneGuideOf(raw)`, `signals`; `signals: []` wherever `maneuvers: []` is set ~515); `ui/src/phone/demoDrive.ts` (two demo turns with a lane guide) + test. Tests: masks→names; bad input null; `laneStripOf` distance and all-lit; store parse.

**4a. lane strip on cab card.** New `ui/src/cabin/maps/LaneStrip.tsx` (pure SVG, 26 px glyph per lane, dim at opacity 0.38, `aria-hidden`, exports `laneArrowPath(arrow)`); `GuidanceCard.tsx` (under `StepLines`, `laneStripOf(step.maneuver, rawDistance)`); `maps.css`. `useGuidance` may need raw metres (`guidanceShown.ts`). Test glyph paths.

**4b. lane strip on phone card.** `ui/src/phone/MapScreen.tsx` (`TurnCard`), `phone.css` (`.lane-strip`, `--card`/`--card-fg`), `strings.ts` (`lanes(lit: number[], count: number): string` aria-label, English).

**5. Road palette.** New `ui/src/cabin/maps/palettes.ts` (move `Palette` + Classic out of style.ts unchanged; add `ROAD`); `style.ts`; `liveMap.ts`; `raisedRoads.ts`; `buildingMeshes.ts`; `placeIcons.ts`; `devView.ts`; `style.test.ts`.
```ts
export type MapColours = 'road'|'classic'
export interface MapPaint { appearance: Appearance; colours: MapColours; quiet: boolean }
export const paintKey = (p: MapPaint) => `${p.colours}-${p.appearance}${p.quiet ? '-quiet' : ''}`
export function paletteOf(p: MapPaint): Palette
```
`quieted(p)`: `areas[0..2]` and `service` 60% towards `ground`; minor/local casings = fills.
Road day: ground `#f2f2ee`, water `#a7d3f0`; areas `['#e8e8e2','#e8e8e2','#e3e3dc','#c8e6bc']`, service `#e4e4dd`, buildings `#dcdcd5`; rail `#c4c2bb/#c4c2bb`, minor `#ffffff/#d9d9d2`, local `#ffffff/#cfcfc7`, trunk `#ffe6a1/#e6c266`, motorway `#ffc65c/#dc9a2a`; roadShadow `rgb(50 42 25 / 0.42)`, bridgeEdge `#b9b9b1`, tunnel `#e4e2d8`; route `#2563eb/#1743b0`, driven `#b9bec8/#9aa0ab`, offered `#9fb9ee/#7d9fd6`.
Road night: ground `#1b2332`, water `#0e2849`; areas `['#202a3b','#222c3e','#253049','#1b3833']`, service `#202a3a`, buildings `#212b42`; rail `#3a465c/#3a465c`, minor `#2c3649/#222b3b`, local `#334058/#222b3b`, trunk `#6b5a2f/#4a3e20`, motorway `#9a7430/#5e4720`; roadShadow `rgb(0 0 0 / 0.35)`, bridgeEdge `#141b27`, tunnel `#232c3d`; route `#4f8dff/#a8c6ff` (edge lighter = glow), driven `#56627a/#3c465a`, offered `#4d5f86/#33415f`; no `roadsFar`.
style.ts: every `appearance: Appearance` param (`groundColor`, `routeColours`, `buildingColour`, `flatBuildingColour`, `raisedColours`, `mapStyle`, `paintFor`) becomes `paint: Appearance | MapPaint`, normalised by `toPaint(x)` (bare Appearance = `{colours:'road', quiet:false}`) — no MapScreen edit. `raisedColours`'s `appearance === 'light'` → `paint.appearance`. Add a `route-glow` layer first in `routeLayers` (line-blur, ~3× `routeWidth`, opacity 0.35), `visibility: 'none'` by default.
liveMap.ts: `wanted`/`painted` become `MapPaint`; `syncAppearance` compares `paintKey`; `setLiveMapAppearance` builds paint from `useCabin.getState().mapColours` (add field, default `'road'`, in `store.ts`); `raisedRoads`/`buildingMeshes` callbacks return `MapPaint`; `drawPlaceIcon` gets `painted.appearance`.
Tests: `validateStyleMin` all 8 paints (`it.each`); Road night route casing lighter than fill; `quieted` only touches areas, service, casings; `paintKey` unique.

**6. settings (cab).** `crates/host/src/settings.rs`: `MapSettings` gets `colours: MapColours` (`Road|Classic`, serde lowercase, default Road) and `look: DriveLook` (`Clean|Detailed`, default Detailed); fix the literal ~649; test old JSON loads with defaults. `lib.rs` `settings_message`: `"mapColours"`, `"mapLook"`. UI `store.ts`: `useCabin.mapLook`, read in `settings` case (unknown → defaults). `ui/src/companion/pages/MapPage.tsx`: two segmented rows Colours (Road/Classic), Look while driving (Clean/Detailed). `ui/src/companion/pages/words/index.ts` + all 43 `words/*.ts`: `colours`, `coloursDetail`, `road`, `classic`, `look`, `lookDetail`, `clean`, `detailed` (translate).

**7. look rules applied.** New `ui/src/cabin/maps/mapLooks.ts` + test (`DriveLook`, `MapLook`, `LookRules`, `lookRules(look, buildingsSetting, appearance)`, `activeLook`, `ROUTE_KINDS`); `style.ts` `placeFilter(kinds: readonly PlaceKind[] | null)` wraps the zoom `match` in `['all', zoomFilter, ['in', ['get','kind'], ['literal', kinds]]]`; `liveMap.ts` `syncLook(target)` each frame keyed like `syncGarages`: building layers + `meshes.setShown` (`showBuildings` takes `rules.buildings`), `route-glow` visibility, filter `places`/`places-badges`, `wanted.quiet`. Phone: new `ui/src/phone/mapLook.ts` (storage `haulnav.phone.mapLook` / `haulnav.phone.mapColours`; on load/change `useCabin.setState({ mapLook, mapColours })`); `MapScreen.tsx` `MapLookSwitch` in full sheet next to `BlackNightSwitch`; `strings.ts` labels. Tests: rules table; `placeFilter` validates.

**8. marks on the route.** New `ui/src/cabin/maps/routeMarks.ts` + test; new `markIcons.ts` + test (canvas images `lane-arrow:<mask>:<on|off>` and `signal`, like `placeIcons.ts`); `style.ts` `ROUTE_MARKS_SOURCE` + layers `turn-arrow-casing`/`turn-arrow` (line, white over `route.casing`, minzoom 15.5), `turn-arrow-head` (symbol at last point, map-aligned), `lane-arrows` (symbol, `icon-rotation-alignment`/`icon-pitch-alignment: 'map'`, `icon-rotate: ['get','bearing']`, minzoom 16.5), `signals` (symbol, viewport, minzoom 15), after route layers; `liveMap.ts` `syncRouteMarks` keyed `route.id:routeNext:look`, `styleimagemissing` branch for `lane-arrow:`/`signal`.
`routeMarks(route, next, distance, rules): FeatureCollection`: turn arrow = next maneuver's `paths.get(node)` extended 30 m back and on, clipped, only if `distance < 800`; lane arrows = per lane a point at `at - way*12` m with `bearing`, `mask`, `lit`, next maneuver only, `distance < 600`; signals with `node >= next - 1`, first 10. Convert with `projection.ts` `toLngLat`. Tests: clipping lengths, nothing when rules off, lane point 12 m before stop line, no signals behind.

**9. Overview (filters, set destination).** New `ui/src/cabin/maps/placeFilter.ts` (zustand persisted, `kinds: PlaceKind[] | null`) + test; new `PlaceFilter.tsx` (chip row, labels reuse `text.destinations.nearby`/`kinds`); `MapControls.tsx` shows chips while browsing; `liveMap.ts` `lookRules('overview')` uses filter; click in browse → `queryRenderedFeatures` on place layers, find `Destination` by kind + nearest `at` within 30 m, set new `useMapPick` store; `MapSearch.tsx` + `Destinations.tsx` `initialPlace` prop opens `PlaceCard` (Go / Add stop via `routeChange.ts`). Phone: chips in MapScreen when browsing; set-destination is item 7's builder (expose `useMapPick`).

**10. (deferred) map-wide traffic lights** in map files: `crates/mapdata/src/area.rs` `signal` layer; `crates/setup/src/map.rs` `BUILDER_VERSION = 46`; `style.ts` `signals-map`. Forces a rebuild of every map: ship with the next rebuild-forcing change.

## Order / collisions
1 → 2 → 3 → (4a ∥ 5) → 4b → 6 → 7 → 8 → 9. MapScreen.tsx / strings.ts: 4b, 7, 9. liveMap.ts: 5, 7, 8, 9 (and item 4 overview). store.ts: 3, 5, 6.
Check each step: `cargo test --workspace`; `cd ui && npx tsc -b && npx vitest run && npx oxlint && npx prettier --check .`
