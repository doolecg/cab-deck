/**
 * The slim window's words, English for now: one typed object, so a translation is one more object of the
 * same shape. Error keys the app sends (`noPlugin`, `notTheGame`, `gameGone`…) and the install's notes come
 * from the onboarding's translated words instead (`explain`, `words.install`).
 */
/** The name players see in the sentences written here. The rename is this one line (the older onboarding's and
 * room's own words, translated, say their name themselves). */
export const APP_NAME = 'Cab Deck'

export const SLIM_WORDS = {
  tagline: 'Your truck’s screen and phone GPS for Euro Truck Simulator 2 and American Truck Simulator',
  settings: 'Settings',
  backToChecklist: 'Phone & setup',
  aboutCredits: 'About & credits',
  game: {
    title: 'Game',
    none: 'No game found',
    noneDetail: 'Choose the folder your game is installed in (the one with base.scs).',
    checking: 'Checking…',
    choose: 'Choose Folder…',
    change: 'Change Folder…',
    version: 'Version {version}',
    versionUnknown: 'Version unknown',
    untested: 'not tested yet',
    unknownVersion: {
      title: `${APP_NAME} couldn’t read this game’s version.`,
      text: 'It may still work. If your phone stays empty while you drive, check that the game is up to date.',
    },
    running: 'Running',
  },
  plugin: {
    title: 'Screen and plugin',
    detail: `Puts ${APP_NAME}’s screen on your truck’s display, and lets the game tell ${APP_NAME} where your truck is and where it’s going.`,
    later: 'Find your game first',
    checking: 'Checking…',
    installing: 'Installing…',
    installed: 'Installed',
    missing: 'Not installed yet',
    different: 'An update is ready',
    cantInstall: 'Can’t be installed for this game',
    install: 'Install',
    update: 'Update',
    tryAgain: 'Try Again',
    states: { current: 'installed', missing: 'not installed', different: 'update ready', checking: '…', unusable: '—' },
  },
  map: {
    title: 'Map',
    later: 'Starts by itself once the screen and plugin are installed',
    starting: 'Getting ready…',
    ready: 'Ready',
    readyOthers: 'Ready · your other profiles’ maps {percent}',
    waitingForGame: 'Waiting for the game to close',
    waitingForGameNote: {
      title: 'Close the game to build your map.',
      text: `${APP_NAME} draws it from the game’s files, and starts by itself once the game is closed.`,
    },
    stoppedNote: {
      title: 'The game started while your map was being built.',
      text: 'It carries on by itself once the game is closed.',
    },
    waitingForMemory: 'Waiting for free memory',
    memoryNote: {
      title: 'Your PC is short of memory.',
      text: 'Building the map needs {needed} free; {free} is free now. Close some programs and it starts by itself.',
    },
    failed: 'Couldn’t be built',
    notAllowed: 'Not available for this map',
    again: 'Build Again',
  },
  phone: {
    title: 'Phone',
    starting: 'Starting…',
    link: 'Open on your phone',
    where: { label: 'Where your phone is', home: 'Home Wi-Fi', away: 'Away, over Tailscale' },
    awayHint: 'Your phone needs the Tailscale app, signed in to the same account as this PC.',
    code: 'Code',
    copy: 'Copy',
    copied: 'Copied',
    qrLabel: 'Scan with your phone’s camera',
    help: 'On your phone, connected to the same Wi-Fi as this PC, scan the code or open this link in the browser and enter the code.',
    clients: { none: 'No phone connected yet', one: '1 phone connected', many: '{n} phones connected' },
    failed: 'The phone link couldn’t start.',
    screen: {
      switch: 'Show the truck screen on paired phones',
      detail:
        'The phone’s Truck screen button then shows Cab Deck’s whole screen, live, and your taps on it work in the cab. It shows everything the truck screen does, your accounts and web pages too, so only turn it on for your own phone.',
    },
    secure: {
      title: 'Make it an app (advanced)',
      intro:
        'Optional. Over https, Chrome can install Cab Deck as a real app. Your phone has to trust a certificate that Cab Deck makes on this PC, and it only vouches for addresses on your home network.',
      switch: 'Use https on the home network',
      starting: 'Starting https…',
      failed: 'https couldn’t start.',
      link: 'Open this on your phone (https)',
      pairAgain: 'The https address is a different site to your phone, so it asks for the code once more.',
      qrLabel: 'Scan once the certificate is installed',
      certificate: 'Certificate',
      certificateHelp: 'Open this on your phone first, on the home Wi-Fi, to download the certificate.',
      android: {
        title: 'Android',
        steps: [
          'Open the certificate link on the phone and download the file.',
          'Settings › Security › Encryption & credentials › Install a certificate › CA certificate, then choose the file.',
          'Open the https address and install Cab Deck from Chrome’s menu.',
        ],
      },
      iphone: {
        title: 'iPhone',
        steps: [
          'Open the certificate link in Safari and allow the download.',
          'Settings › Profile Downloaded › Install.',
          'Settings › General › About › Certificate Trust Settings › turn on Cab Deck.',
          'Open the https address in Safari, then Share › Add to Home Screen.',
        ],
      },
    },
    firewall: {
      noRule: 'Windows Firewall may stop your phone reaching Cab Deck.',
      blocked: 'Windows Firewall is blocking Cab Deck.',
      publicNetwork:
        'Windows treats this network as Public, so phones can’t connect. In Windows Settings > Network & internet, open this Wi-Fi or Ethernet and choose Private network.',
      tailscaleNoRule: 'Windows Firewall may stop your phone reaching Cab Deck over Tailscale.',
      allow: 'Allow on home networks',
      allowTailscale: 'Allow over Tailscale',
      allowing: 'Waiting for Windows…',
      declined: 'Not allowed. Windows asked for permission and it wasn’t given.',
      failed: 'Windows couldn’t make the change.',
    },
    noNetwork: {
      title: 'No home network found.',
      text: 'Connect this PC to the same Wi-Fi or router as your phone.',
    },
  },
  credits: {
    title: 'Credits and licence',
    // The fork's notice, the GPL's duty: who it comes from, under what, what changed, no affiliation.
    forkTitle: `Based on WestPlay`,
    fork: `${APP_NAME} is a fork of WestPlay 2.4.1 by enes-less and contributors, the code it is built on. It has been modified by this fork, and is not affiliated with WestPlay or its authors, SCS Software, Apple or Google.`,
    licenceTitle: 'Licence',
    licence: `${APP_NAME} is free software under the GNU General Public License, version 3 or (at your option) any later version (GPL-3.0-or-later), as WestPlay 2.4.1 was. You may copy, change and share it under the same licence; there is no warranty.`,
    originalSourceTitle: 'WestPlay’s source',
    // The fork's own source address is not in the repository yet: the row is left out until it is
    // (`FORK_SOURCE_URL` below).
    forkSourceTitle: `${APP_NAME}’s source`,
    tabletTitle: 'The tablet',
    tablet: '“Ipad Air 5 (FREE)” by Art_bor, licensed under Creative Commons Attribution 4.0 (CC BY 4.0).',
    othersTitle: 'Other software',
    others:
      'ts-map by Dario Wouters (MIT) and other libraries; their notices are in THIRD_PARTY_NOTICES.md in the source.',
  },
  footer: {
    connected: 'Game connected',
    waiting: 'Waiting for the game',
    logs: 'Copy Log Location',
    logsCopied: 'Log location copied',
    uninstall: 'Uninstall…',
  },
}

/** WestPlay's source, from the repository's README. */
export const WESTPLAY_SOURCE_URL = 'https://github.com/enes-less/WestPlay'

/** Where this fork's own source can be had, as the GPL asks: NOT KNOWN YET (the repository has no remote of its
 * own), so none is shown. Set it to the address once there is one. */
export const FORK_SOURCE_URL: string | null = null

export type SlimWords = typeof SLIM_WORDS
