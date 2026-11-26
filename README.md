# Cab Deck

A free, open-source in-cab screen and GPS for Euro Truck Simulator 2 (and American Truck Simulator).

Cab Deck (formerly Haulnav) is a fork of [WestPlay](https://github.com/enes-less/WestPlay) 2.4.1 by enes-less
and contributors, the last version released under the GPL-3.0, and is licensed GPL-3.0-or-later. It keeps
WestPlay's CarPlay-style screen on the truck's own display and its map built from your own game files, and adds:

- controls you can set any way you like: wheel, button box and gamepad buttons, using the screen without a
  mouse, any action on any button, and looking at the screen to use it;
- fuel, job and truck info: a fuel gauge from 0 to 100% with range, delivery time left, damage, rest, costs and earnings;
- a phone GPS over your home Wi-Fi, with the same map, route and next turn as the cab screen.

The plan and mockups are in [docs/haulnav-plan.html](docs/haulnav-plan.html).

## Status

Early work. Not released yet. Cab Deck does not update itself until it has its own release feed.

## Building

Windows 10 or 11, Rust (MSVC), Node.js.

```powershell
npm install
npm run dev
```

## Credits and licence

Cab Deck is licensed under the GPL-3.0-or-later, as WestPlay 2.4.1 was. See [LICENSE](LICENSE).

- WestPlay 2.4.1 by enes-less and contributors, the code Cab Deck is built on. Its own history is in
  [CHANGELOG.md](CHANGELOG.md).
- [ts-map](https://github.com/dariowouters/ts-map) (MIT) by Dario Wouters, whose readers the map code follows.
- Other third-party notices: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) and
  [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md).

Cab Deck is not affiliated with WestPlay, SCS Software, Apple or Google.
