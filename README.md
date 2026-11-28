<div align="center">

<img src="docs/screenshots/logo.png" width="112" alt="Cab Deck logo" />

# Cab Deck

**A free, open-source in-cab screen and phone GPS for Euro Truck Simulator 2 and American Truck Simulator.**

The truck's own dash screen becomes a car-style infotainment display, and your phone becomes a sat-nav
with the same map, route and next turn, over your home Wi-Fi.

[![Licence: GPL-3.0-or-later](https://img.shields.io/badge/licence-GPL--3.0--or--later-2ea44f?style=flat-square)](LICENSE)
![Platform: Windows 10/11](https://img.shields.io/badge/platform-Windows%2010%20%7C%2011-0078d4?style=flat-square&logo=windows)
![Rust](https://img.shields.io/badge/Rust-2024-000000?style=flat-square&logo=rust)
![Tauri 2](https://img.shields.io/badge/Tauri-2-24c8db?style=flat-square&logo=tauri&logoColor=white)
![React 19](https://img.shields.io/badge/React-19-61dafb?style=flat-square&logo=react&logoColor=black)
![MapLibre](https://img.shields.io/badge/MapLibre_GL-5-396cb2?style=flat-square)
![Status: early work](https://img.shields.io/badge/status-early%20work-orange?style=flat-square)

<br />

<img src="docs/screenshots/cab-dashboard.png" width="860" alt="Cab Deck's dashboard on the truck screen: the map beside Now Playing" />

<sub>The dashboard on the truck's screen: the map, built from your own game files, beside Now Playing.</sub>

</div>

---

## Contents

- [Highlights](#highlights)
- [Screenshots](#screenshots)
- [How it works](#how-it-works)
- [Building from source](#building-from-source)
- [Project layout](#project-layout)
- [Status](#status)
- [Credits and licence](#credits-and-licence)

## Highlights

|     |     |
| --- | --- |
| 🖥️ **On the truck's own screen** | A car-style home screen, dashboard, maps, music and video drawn onto the in-cab display of trucks and coaches. |
| 🗺️ **A map from your own game** | Roads, towns, depots, ferries and fuel stops read from your installed game and mods, so it matches what you drive. |
| 📱 **Phone GPS** | Open a page on your phone over home Wi-Fi (or Tailscale when away): turn card, lane arrows, speed and limit, a live route. Pair by QR code, install it as an app. |
| ⛽ **Trip at a glance** | Fuel from 0 to 100% with range, delivery time left and on-time check, rest, wear, cargo damage, costs and earnings. Next fuel and rest stops along the route. |
| 🎮 **Controls your way** | Wheel, button box or gamepad: any action on any button, use the screen without a mouse, or just look at it to use it. |
| 🧭 **Set the route from the phone** | Search a place, go, add a stop, end the route: it goes through the game's own planner. |
| 🎵 **Music and radio** | Now Playing for your music and the game's own radio, station and song, controllable from the phone too. |
| 🚌 **Coaches too** | Passenger mood that reacts to comfort, fines and knocks; on-time checks for scheduled runs. |
| 🌍 **43 languages** | Follows the game's own language. Day, night and a black OLED night theme. |

## Screenshots

### On the truck screen

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/cab-home.png" alt="Home screen with app icons" /></td>
    <td width="50%"><img src="docs/screenshots/cab-maps.png" alt="Full-screen map of Calais" /></td>
  </tr>
  <tr>
    <td align="center"><sub><b>Home</b>: apps on the cab's screen, with a dock for quick switching</sub></td>
    <td align="center"><sub><b>Maps</b>: depots, ferries and garages from your own game files</sub></td>
  </tr>
</table>

### On your phone

<table>
  <tr>
    <td align="center" width="50%"><img src="docs/screenshots/phone-night.png" width="300" alt="Phone GPS at night" /></td>
    <td align="center" width="50%"><img src="docs/screenshots/phone-day.png" width="300" alt="Phone GPS by day" /></td>
  </tr>
  <tr>
    <td align="center"><sub><b>Night</b>: turn card, lane arrows, speed over the limit, trip sheet</sub></td>
    <td align="center"><sub><b>Day</b>: the route ahead, with the road already driven greyed out</sub></td>
  </tr>
</table>

## How it works

```mermaid
flowchart LR
    game["ETS2 / ATS"] -- telemetry --> plugin["cabdeck.dll<br/>(game plugin)"]
    plugin -- shared memory --> host["Cab Deck<br/>(Tauri app on the PC)"]
    files["Your game files<br/>and mods"] -- map build --> host
    host -- "frames (shared D3D11 texture)" --> plugin
    plugin --> screen["Truck's in-cab screen"]
    host -- "Wi-Fi / Tailscale<br/>(SSE, optional https)" --> phone["Phone GPS page"]
    phone -- "route, music, taps" --> host
```

- **Plugin** (`crates/plugin`): an SCS SDK plugin. It passes the truck's state to the app and draws the app's
  frames onto the in-cab screens.
- **Host** (`crates/host`, `app`): the Tauri 2 desktop app. It renders the cab UI in an offscreen WebView2,
  builds the map from your game, and serves the phone page on port 8765 behind a six-digit pairing code.
- **UI** (`ui`): React 19 + MapLibre GL. Three pages: `cabin.html` (truck screen), `phone.html` (phone GPS)
  and `index.html` (the PC window).

## Building from source

**Needs:** Windows 10 or 11, [Rust](https://rustup.rs) (MSVC toolchain), [Node.js](https://nodejs.org),
and ETS2 or ATS installed.

```powershell
git clone https://github.com/doolecg/cab-deck.git
cd cab-deck
npm install          # also installs ui/
npm run dev          # builds the plugin, then runs the app with hot reload
```

Release build: `npm run build` (Tauri installer).

### Try the UI in a browser, no game needed

```powershell
cd ui
npx vite
```

| Page | What you get |
| --- | --- |
| `http://localhost:5173/phone.html?demo` | A demo drive on the phone. Add `&night`, `&mph`, `&lowfuel`, `&late`, `&coach`, `&town`, `&pair`. |
| `http://localhost:5173/cabin.html?demo&power` | The truck screen, driven by the PC window's onboarding. |

A map shows only if you've exported one from your own game into `ui/public/dev-map` (never committed).

### Tests

```powershell
cargo test --workspace
cd ui; npm test; npm run lint
```

## Project layout

```
app/            Tauri app: config, icons, installer
crates/
  host/         renders the UI in an offscreen WebView2, feeds frames to the plugin, runs the phone server
  plugin/       SCS SDK plugin (cabdeck.dll): takes over the in-cab screens
  probe/        finds the DirectX functions the plugin hooks, outside the game
  maps/         map builder: one profile's map, in a process of its own
  mapdata/      reads the map from the player's own copy of the game
  setup/        finds the game, its profiles and their mods
  shared/       the bridge between plugin and app: shared memory layout and names
ui/             React UI: cabin, phone and companion pages
docs/           design notes, logo, screenshots
```

## Status

Early work, not released yet. Cab Deck won't update itself until it has its own release feed. Things still to
try on real hardware (a phone over Tailscale, installing as an app over https) are tracked in
[docs/next-steps.md](docs/next-steps.md).

## Credits and licence

Cab Deck is licensed under the **GPL-3.0-or-later**. See [LICENSE](LICENSE).

- **[WestPlay](https://github.com/enes-less/WestPlay) 2.4.1** by enes-less and contributors, the code Cab Deck
  is built on: the last version released under the GPL-3.0. Its own history is in [CHANGELOG.md](CHANGELOG.md).
- **[ts-map](https://github.com/dariowouters/ts-map)** (MIT) by Dario Wouters, whose readers the map code follows.
- Other third-party notices: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) and
  [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md).

<sub>Cab Deck is not affiliated with WestPlay, SCS Software, Apple or Google. Euro Truck Simulator 2 and American
Truck Simulator are trademarks of SCS Software.</sub>
