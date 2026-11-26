# Design: items 3-5 (trip checks, route overview, over-limit beep, voice directions)

Designed by Opus, 2026-11-26. Owner call taken: a late delivery chip is red (matches the rings).

Units: `navigationTime` is in-game seconds, `navigationDistance` game metres, `nextRestStop` game minutes (as `tripOf`, `nextStop`, `destinationView` already treat them).

## Things to know first
1. **Languages.** `ui/src/phone/strings.ts` is English only (one `ENGLISH` object, "to be translated later"), so new phone-only words go in `PhoneStrings` / `ENGLISH` only. The cab's words (`ui/src/cabin/state/strings/*.ts`, 43 files, each a full `Strings`) have every language. Turn texts come from there (`instructionFor(step, text)` in `cabin/maps/guidanceShown.ts`); `PhoneApp` sets page `lang` to the cab's `text.locale`. So the spoken sentence (item 5) is a new cab string in all 43 files (the type checker enforces it).
2. **Distance shrinks faster than the truck drives.** `telemetry.localScale` (SDK `local.scale`: ~3 in towns, 19 between) multiplies game distance and time. Voice timing must use real seconds: `distance / (|speed| × localScale)`.
3. **Follow mode.** `liveMap.ts` has modes `follow | browse | return`. `recentreLiveMap()` glides back. `useMapBrowsing.browsing` shows the recentre button. Auto-recentre after `AUTO_RECENTRE_MS` (15 s, `camera.ts`) unless `target.overview` is set. `overview` and `fitBounds` are already used by `showOfferedRoutes` (Directions); the new overview needs its own flag.
4. **Cab "Mute guidance"** (`useGuidanceVoice` in `cabin/screenActions.ts`) is in the PC WebView's localStorage and nothing speaks. The phone needs its own setting.

## Item 3: deadline, rest and fuel checks

New `ui/src/phone/tripChecks.ts` (pure):
```ts
export type CheckLevel = 'ok' | 'warn' | 'bad'
export type TripCheck =
  | { kind: 'deadline'; level: CheckLevel; due: number /* gameTime minutes */; spare: number /* min, <0 late */; past: boolean }
  | { kind: 'rest'; level: CheckLevel; left: number; overdue: number }
  | { kind: 'fuel'; level: CheckLevel; rangeKm: number; distanceKm: number }
export interface TripCheckInput {
  telemetry: Pick<Telemetry,'gameTime'|'navigationTime'|'navigationDistance'|'fuelRange'|'nextRestStop'|'restKnown'>
  job: Pick<JobInfo,'active'|'cargoLoaded'|'deliveryTime'> | null
  fuelLevel: GaugeLevel            // from fuelRing(), so "bad" matches the ring
}
export const DEADLINE_TIGHT = 30     // min spare under which it's amber
export const FUEL_MARGIN = 1.1, FUEL_RESERVE_KM = 30, FUEL_CLEAR_KM = 30
export const REST_BAND = 5           // minutes of hysteresis
export function tripChecks(input: TripCheckInput, previous: readonly TripCheck[]): TripCheck[]
export function sameChecks(a: readonly TripCheck[], b: readonly TripCheck[]): boolean
```
- Guard: nothing unless `navigationDistance > 0` and `navigationTime > 0`.
- `eta = gameTime + navigationTime / 60`.
- Deadline only when `job.active && job.cargoLoaded && job.deliveryTime > 0`. `spare = round(deliveryTime − eta)`; `past = gameTime > deliveryTime` → `bad`. Else `ok` if spare ≥ 30, `warn` if 0 ≤ spare < 30, `bad` if spare < 0. Use the player's own `gameTime` as `destinationView` does.
- Rest only when `restKnown === true`. Needed when `left < tripMinutes` (with `REST_BAND` hysteresis via `previous`), or the rest ring is already warn/bad. `bad` when `left < REST_NOW` (60) or overdue, else `warn`. Never `ok` (absent when not needed).
- Fuel only when `fuelRange > 0`. `need = distanceKm × 1.1 + 30`. Needed when `rangeKm < need`; once shown clears only when `rangeKm > need + 30`. `bad` when `fuelLevel === 'bad'`, else `warn`.
- Order: bad, warn, ok; within a level deadline, rest, fuel.

`MapScreen.tsx`: `TripChips({ compact })`, hysteresis with the set-state-during-render pattern as `TurnAnnouncer` (`const [checks,setChecks]=useState<TripCheck[]>([]); const next=tripChecks(...,checks); if(!sameChecks(next,checks)) setChecks(next)`). Markup `<ul className="chips" aria-label={phone.tripChecks}>` with `<li className={'chip ' + level}>`, aria-hidden icon: new `ClockIcon` (Lucide "clock", add to THIRD_PARTY_NOTICES list), existing `RestIcon`/`FuelIcon`. Due time worded as `destination.ts`: `formatDeadline(due + (cab − gameTime), cab, text.days, clock)`. Placed right under `.eta` in `TripSheet`; open sheet shows all, compact only warn/bad, max 2. Existing `useSheetCover` ResizeObserver handles height.

Strings (`PhoneStrings` + `ENGLISH`): `tripChecks: 'Trip checks'`; `span: (min) => string` ("1 h 18" / "12 min" / "2 h"); `dueSpare: (time, spare) => 'Due ${time} · ${spare} spare'`; `dueLate: (time, late) => 'Due ${time} · ${late} late'`; `duePast: (time) => 'Due ${time} · past the deadline'`; `restBeforeArrival: (left) => 'Rest in ${left} · before arrival'`; `restOverdueChip: 'Rest now · overdue'`; `fuelStop: (range) => 'Fuel stop needed · ${range} range'`.

`phone.css`: `.chip.ok/.warn/.bad` with tokens `--chip-ok`/`--chip-ok-fg`, `--chip-warn`/`--chip-warn-fg`, `--chip-bad`/`--chip-bad-fg` for day, night and black night (day from `#e2f3e8/#17663a`, `#fff0d6/#8a4a00`; night from `#173a2a/#7fdca5`, `#4a3410/#ffc56b`), plus `.chips.compact`.

Tests: `tripChecks.test.ts` (nothing without job / before cargo loaded / 0 deadline / navigationTime 0; ok/warn/bad edges at 30 and 0 spare, past; Convoy offset doesn't change lateness; rest needed vs not, restKnown false, overdue; fuel shows at threshold and clears only at +30; order). `palette.test.ts`: `PAIRS` for each chip fg on bg (TEXT 4.5) in all three themes.

Demo (`demo.ts`, `demoDrive.ts`): add `&late` (deliveryTime before arrival). `&tired`, `&lowfuel` exist.

Later: "· stop 12 km" (places async; `placesAhead().along` is world metres, needs `localScale`).

## Item 4a: route overview button

`cabin/maps/route.ts`: `routeBoundsAhead(spans: Spans, progress: Progress): [x0, z0, x1, z1] | null` covering `progress.at`, `spans[progress.span].slice(index+1)`, later spans. Loop, not `Math.min(...spread)`. `null` if no size.

`cabin/maps/liveMap.ts`: `LiveMap` gets `routeOverview: boolean`, `overviewAt: number`; `useMapBrowsing` gets `overview: boolean`.
`export function overviewLiveMap(padding: {top; bottom; left; right})`: needs `live` and a route; calls `browse(live)` then sets `routeOverview = true`, `overviewAt = now`; `fitBounds` from `toLngLat(x0, z1)`/`toLngLat(x1, z0)` (as `showOfferedRoutes`), `pitch: 0, bearing: 0, duration: 900, maxZoom: 14`; sets `useMapBrowsing({ browsing: true, overview: true })`.
`browse()` clears `routeOverview` (drag turns it into normal browsing; so `overviewLiveMap` sets the flag after `browse`).
`recentreLiveMap()`: if `routeOverview`, clear it, set `browsedFrom = map.getZoom()`... (the overview zoom was the map's choice, not the player's — restore the player's follow zoom), set `overview: false`.
Frame loop browse branch (~line 1209): `if (target.routeOverview && now - target.overviewAt > OVERVIEW_MS) recentreLiveMap()`. `OVERVIEW_MS = 20_000` in `camera.ts`. Skip the 15 s auto-recentre while `routeOverview` is set.

New `ui/src/phone/overview.ts` (pure): `overviewPadding(map: Rect, covers: Rect[], margin = 24)`: for each overlapping cover, which edge it hugs (top card, bottom sheet, landscape side column) → padding.

`MapScreen.tsx` › `MapButtons`: FAB `fab-overview` (Lucide "route"), `aria-pressed={overview}`, only when `useLive(s => s.route !== null)`. In overview, tap → `recentreLiveMap()`; else measure `.drive-map`, `.drive-top`, `.sheet` → `overviewLiveMap(overviewPadding(...))`. Recentre arrow also leaves overview.

Strings: `overview: 'Whole route'`.
Tests: `routeBoundsAhead` in `route.test.ts` (only ahead, includes truck, null with no size); `overview.test.ts` (portrait top+bottom, landscape side column, no covers).

## Item 4b: over-limit beep (off by default)

New `ui/src/phone/overspeed.ts` (pure):
```ts
export interface OverspeedState { over: boolean; since: number | null; lastBeep: number; limit: number; limitAt: number }
export const SUSTAIN_MS = 2000, REPEAT_MS = 30_000, LIMIT_GRACE_MS = 6000
export function overspeedStep(s: OverspeedState, speed: number, limit: number, now: number): { state: OverspeedState; beep: boolean }
```
Start: `speed > limit + OVER_BY` (same margin as the bubble, `trip.ts`) held `SUSTAIN_MS`. End: `speed <= limit` or `limit === 0`. No beep within `LIMIT_GRACE_MS` of the limit dropping. Beep once at episode start then every `REPEAT_MS`. Input from `speedsOf()` so units match the screen. Abs speed (reversing).

New `ui/src/phone/audio.ts`: one shared `AudioContext`. `unlockAudio()` from a gesture: create + `resume()`, once a silent `speechSynthesis.speak(new SpeechSynthesisUtterance(' '))` volume 0 (iOS). `installAudioUnlock()`: same `TAPS` capture listeners as `wakeLock.ts`. `useAudio = create<{ unlocked: boolean }>()`. `playBeep()`: two 880 Hz 120 ms tones with short gain envelope; no-op while locked or page hidden. Optionally `navigator.audioSession.type = 'transient'` where present.

New `ui/src/phone/soundSettings.ts`: zustand `{ voice: boolean; beep: boolean }`, both off by default, stored under `haulnav.phone.voice` / `haulnav.phone.overBeep` (pattern of `blackNight.ts`). `setBeep`/`setVoice` call `unlockAudio()` (they run in the tap).

`MapScreen.tsx`: `BeepSwitch` row in open sheet next to `KeepScreenOnSwitch`; `useOverspeedBeep()` effect via `useLive.subscribe` (no 20 Hz re-renders), runs while `beep` on and not `paused`; `SoundChip` ("Tap to turn sound on") when voice or beep on, audio locked, and `AwakeChip` not showing.

Strings: `overBeep: 'Over-limit beep'`, `tapForSound: 'Tap to turn sound on'`.
Tests `overspeed.test.ts`: none before 2 s; beep at 2 s then none until 30 s; episode ends at limit not limit+3; grace after limit drop; limit 0 never; negative speed abs.

## Item 5: voice turn directions

New `ui/src/cabin/maps/spokenGuidance.ts` (pure, cab can reuse):
```ts
export type Phase = 'prepare' | 'act'
export interface VoiceInput { key: string | null /* `${routeId}:${node}` | `${routeId}:arrive` */; distance: number; speed: number; localScale: number; paused: boolean; now: number }
export interface VoiceState { key: string | null; said: Phase[]; firstSeconds: number | null; lastSpoke: number }
export const PREPARE_S = 25, ACT_S = 6, PREPARE_MIN_M = 300, ACT_MIN_M = 60, FALLBACK_SCALE = 1, MIN_GAP_MS = 2500
export function realSecondsTo(distance: number, speed: number, scale: number): number   // distance / (max(|speed|,1) * (scale>0?scale:1))
export function voiceStep(state: VoiceState, input: VoiceInput): { state: VoiceState; say: Phase | null }
export function spokenWords(phase: Phase, step: Step, then: Step | null, distance: string, text: Strings): string
```
- Key change resets `said`, `firstSeconds`; null key resets and says nothing.
- `act`: real seconds ≤ `ACT_S` or distance < `ACT_MIN_M`.
- `prepare`: real seconds ≤ `PREPARE_S` or distance < `PREPARE_MIN_M`; skipped when first seen inside act window (`firstSeconds ≤ ACT_S + 4`) and once `act` said.
- Each phase once per key; nothing while paused or within `MIN_GAP_MS`. If `act` comes due while speaking, adapter cancels and speaks `act`.
- Words: `prepare` = `text.spoken.inDistance(formatTripDistance(...), instruction)`; `act` = `instruction`, or `text.spoken.andThen(instruction, instructionFor(then))` with a then step; arrival = `text.arrive`.

`cabin/state/strings/index.ts` + all 43 language files: `spoken: { inDistance: (distance: string, instruction: string) => string; andThen: (instruction: string, then: string) => string }`. English: `In ${distance}, ${instruction}` / `${instruction}, then ${then}`. Write all 43 translations in each language's own wording; they join the native-speaker check list.

New `ui/src/phone/speech.ts`: pure exported `pickVoice(voices: Pick<SpeechSynthesisVoice,'lang'|'localService'|'default'|'name'>[], locale: string)` (normalize `_`→`-`, case-insensitive; exact+on-device, exact, primary+on-device, primary, null). `speak(words, locale)`: `speechSynthesis.cancel()` first; `utterance.lang = locale`, `voice = pickVoice(...)`; if voices loaded but none matches, don't speak, set `useSpeech.noVoice = true`. Re-pick on `voiceschanged`. Cancel when page hidden. `available()` = `'speechSynthesis' in window` (works on http).

New `ui/src/phone/useVoiceGuidance.ts`: `useLive.subscribe` in an effect while `voice` on and link `live`; each update computes `guidanceOf(route.distances, route.maneuvers, routeNext, telemetry.navigationDistance)`, key, `stringsFor(languageOf(chosenLanguage ?? gameLanguage))`, runs `voiceStep`, on `say` → `speak(spokenWords(...), text.locale)`. Turning on (gesture) speaks current `prepare` words at once (confirms + unlocks iOS).

`MapScreen.tsx`: `VoiceButton` FAB in `.fabs` when speech available: speaker icon (Lucide "volume-2"/"volume-x"), `aria-pressed={voice}`, `aria-label={voice ? phone.voiceOn : phone.voiceOff}`, `setVoice(!voice)`. When `noVoice`, quiet line in sheet with `phone.noVoice`. Call `useVoiceGuidance()`, `useOverspeedBeep()`, `installAudioUnlock()` once from `MapScreen`.

Strings: `voiceOn: 'Voice directions on'`, `voiceOff: 'Voice directions off'`, `noVoice: "This phone has no voice for the game's language"`.

Tests: `spokenGuidance.test.ts` (motorway scale 19, 25 m/s: prepare ≈11.9 km, act ≈2.9 km; town scale 3, 10 m/s: ≈750 m and 180 m; stopped: floors only; never twice per key, reset on new key; prepare skipped when first seen close; silent paused; min gap; localScale 0 → 1; spokenWords with/without then, arrival). `speech.test.ts` for `pickVoice` (exact, primary, prefers on-device, none, `en_GB` with `_`).

Risks: iOS mutes Web Audio on the silent switch; iOS needs first `speak()` in a gesture (SoundChip after reload); Android slow voice loading; speech interrupts music; units read oddly in some locales; `localScale` jumps at town edges (once-per-key prevents repeats).

## Cab screen
Voice later via PC speakers honouring `useGuidanceVoice.muted` (scheduler already in `cabin/maps`). Overview later via `MapControls.tsx`. Deadline chips later via `destinationView`. No beep.

## Files touched
New: `ui/src/phone/{tripChecks,overview,overspeed,speech}.ts` + tests, `audio.ts`, `soundSettings.ts`, `useVoiceGuidance.ts`, `ui/src/cabin/maps/spokenGuidance.ts` + test.
Modified: `ui/src/phone/{MapScreen.tsx,strings.ts,phone.css,palette.test.ts,demo.ts,demoDrive.ts}`, `ui/src/cabin/maps/{liveMap.ts,camera.ts,route.ts,route.test.ts}`, `ui/src/cabin/state/strings/index.ts` + 43 language files, `THIRD_PARTY_NOTICES.md` (icon list).
Verify: `cd ui && npx tsc -b && npx vitest run && npx oxlint && npx prettier --check .`
