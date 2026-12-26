# AEGIS desktop application

## Install

| System | File | Where to find it |
|---|---|---|
| Windows 10 and 11 | `.exe` | [latest release](https://github.com/baclava684/AEGIS-project/releases/latest) |
| Linux | `.deb` or `.AppImage` | same page |
| macOS | built on your Mac: `npm run desktop:setup && npm run desktop:build` | `dist/desktop/AEGIS-*.dmg` |

Test builds, kept 14 days: GitHub > Actions > “CI” > run of the pull request. For another branch, start “Desktop application” by hand.

A release is only needed for new users, or when `aegis.shell` changes. To publish one: GitHub > Actions > “Release” > Run workflow, on `main`,
after changing the version and the release notes (`.github/release-notes.md`). `tests/134-readme-downloads.test.js` fails until every place
that states the version agrees. The download links of the two READMEs answer only once the release is published: run it right after merging.

On first launch, AEGIS asks where your data is. **If you already used AEGIS, choose the project folder** (the one that
contains `data/` and `.env`): database, vault and keys are reused as they are. Otherwise, an `AEGIS` folder is created in your
home folder, with an administration key specific to this computer.

A shortcut made by hand before the application existed (`assets/desktop/*.bat`) keeps its old icon until AEGIS is started once after
installation: it then gets the current icon and name, or goes to the recycle bin if it only duplicates the AEGIS shortcut.

The installer is not signed: Windows shows “Unknown publisher”. A signing certificate would remove this warning.

In development: `npm run desktop:setup` once, then `npm run desktop`.

## Start-up

```
icon → black window → launch screen (local file, its own process)
              └→ local service (separate process) → real steps → interface loaded underneath
                                                         interface ready → the symbol joins the header
```

| File | Role |
|---|---|
| `desktop/boot.js` | First file run: packaged version, or last one received by update |
| `desktop/updates.js` | Automatic updates |
| `desktop/main.js` | Window, service, errors, background. No slow work. |
| `desktop/server-process.js` | Starts `src/server.js`, or reuses an instance that is already running |
| `desktop/launch/` | Animation and messages. No remote resource. |
| `desktop/shortcuts.js` | Windows: repair of earlier shortcuts |
| `desktop/settings.js` | Settings of this computer, data folder |
| `desktop/strings.js` | Native texts in French and English; they follow the interface language |

- A click or a key press cuts the animation short once the interface is ready. Setting: full, short or none.
- With “reduce motion” enabled in the system, the screen is static.
- A failure interrupts the animation and shows the cause, the detail and the possible actions.

| Situation | What AEGIS does |
|---|---|
| Unreadable database, full disk, folder not writable | Plain cause, “Try again”, “Change folder” |
| Data folder missing or emptied (disk unplugged, folder moved) | Asks the question; never silently recreates an empty database |
| Page loaded but never ready | Removes the animation after 12 s and shows the page as it is |
| Page that does not load | Message after 45 s |
| Service stopped while running | Message and restart; the old service is always stopped before the new one |
| Port taken by another program | Another port, chosen automatically |
| Icon clicked again during shutdown | Restarts as soon as the shutdown is complete |
| Closing during a long collection | Stops in about 4 s; the interrupted task resumes at the next launch |
| Vault locked or note damaged | The application opens anyway and reports it (see `RUNBOOK.md`, §3) |

During the first seconds, a request that modifies data waits for initialization to finish, then goes through on its own.

## Automatic updates

The installed application follows the checked versions of the project: every change merged into `main` reaches it without a new installer,
once all its checks are green, desktop tests on Windows and Linux included. The branch `stable` points to the latest checked version.

1. Twenty seconds after the launch, then every ten minutes, it asks GitHub for the latest checked version.
2. If there is a new one, it downloads what changed into its own folder, never into your project or data folder.
3. It starts this version once on an empty data folder, without network, and loads its interface.
4. If all is well, a notification offers to restart. Otherwise the new version is in place at the next launch, or when you reopen the window
   from the background. Nothing is replaced while you are working.

| Situation | What AEGIS does |
|---|---|
| The new version does not start during the trial | The current one stays. It is tried again at the next checks, three times in all, then refused; the next version is tried. **Check for updates** tries it again |
| It starts, then never displays its interface | The previous version comes back by itself |
| A change is merged but one of its checks fails | Nothing: it is not offered. The next green change brings both |
| Your installer is newer than the checked version | It stays until a newer version is checked. AEGIS never goes back to an older one |
| GitHub asks for an account: private copy of the repository, or expired session | **Settings > Desktop application > Sign in to GitHub** |
| Git is missing | A message says so once. [Install Git](https://git-scm.com/downloads), then **Check now** |
| No connection | Next try ten minutes later |
| The change needs a new installer (new Electron) | A message says so once: download it from the project page |

The page **Settings > Desktop application** shows the version in use, the one that is waiting, and turns updates off.

The repository is public: `git` downloads without an account. For a private copy, it uses the GitHub account already signed in on the computer. AEGIS never sees or stores a password or a token.
Reasons and limits: [ADR-024](adr/024-automatic-updates.md) and [ADR-025](adr/025-only-checked-versions-are-delivered.md).

## Commands

The menu bar is hidden. Everything is accessible another way: **Settings > Desktop application** (folder, log, quit),
`F11` full screen, `Ctrl+R` reload, `Ctrl+Q` quit, right-click on the notification area icon.

## Measurements

Linux check machine, 4 cores, software rendering, 630 MB database. Time since process creation.

| Step | Before | After |
|---|---:|---:|
| First response from the service | 1,580 to 2,370 ms | 354 to 403 ms |
| Worst block during the first 4 seconds | 1,400 to 1,630 ms | 150 to 170 ms |
| First visible element | none before the browser | about 1.0 s |
| Service ready | — | about 1.15 s |
| Interface ready under the animation | — | about 1.4 s |

Application **installed on Windows 11**: GitHub Actions virtual machine without a graphics card, empty database. Latest check, and in
parentheses the range over the last 5.

| Step | First launch after installation | Next launch |
|---|---:|---:|
| AEGIS black screen visible, filmed from the click on the shortcut | 0.9 s (0.6 to 1.9 s) | not filmed |
| First frame of the animation, since process creation | 1.0 s (0.7 to 1.8 s) | 0.9 s (0.5 to 0.9 s) |
| Service ready | 1.5 s (1.1 to 2.0 s) | 2.5 s (0.9 to 2.5 s) |
| Interface ready under the animation | 2.2 s (1.5 to 2.8 s) | 3.2 s (1.3 to 3.2 s) |
| Full animation | 64 frames/s, worst frame 16 ms | 62 frames/s, worst frame 47 ms |
| White or grey frames | 0 | not filmed |

Before, the old launcher waited 3 s no matter what and showed nothing until the browser opened. Showing the window even
earlier was tried: Windows displayed 0.2 to 0.4 s of its default grey there. Rejected.

Linux check machine: 60 frames per second up to 2560 × 1440, worst frame 17 to 67 ms. Quitting during a real collection: 4.3 s,
against 30 s before. Slowest service response during that collection: 4 ms. `AEGIS_METRICS=file.json` writes these measurements.

**Where the slowness came from**

1. Vault synchronization re-checked 21 folders before each note, without yielding. It is now grouped and yields.
2. `/health` re-read the whole quotes table. Two partial indexes, empty on a real database, avoid it (migration 038).
3. The Windows launcher waited 3 s no matter what. It now waits for the actual response from the service.
4. Filling a new vault re-read all notes at each creation: 99 s for 2,329 notes, against 1 s now, identical content.
5. `localhost` first tried an IPv6 address where nothing listens. The application uses `127.0.0.1`.

## Choice of animation technology

Size and evaluation time measured in Chromium (median of 9), minified code.

| Technology | Size | Evaluation | Verdict for this screen |
|---|---:|---:|---|
| **Canvas 2D, own code** | 17 KB | < 1 ms | **Selected**: no loading, full control, 60 frames/s even without a graphics card |
| Anime.js 5.1 (MIT) | 36 KB | 3 ms | Good for the DOM, useless on a canvas |
| Motion 15.0 (MIT) | 79 KB | 6.5 ms | Excellent in a React interface, not here |
| GSAP 3.15 (own license) | 69 KB | 8 ms | The best timeline of the lot. Idea reused: `lagSmoothing` |
| Theatre.js 0.7 (Apache-2.0) | 105 KB | 14 ms | Useful visual editor, but last commit in April 2024 |
| Lottie 5.13 (MIT) | 302 KB | 21 ms | Assumes an After Effects file |
| React Three Fiber with Three.js (MIT) | 921 KB | 30 ms | Full 3D, disproportionate; depends on the graphics card |
| Rive 2.61 (MIT) | 367 KB + 2.4 MB | 43 ms | Very good tool, but WebAssembly to load and a file to draw in its editor |

## Interface references studied

| Project | Commit | Principle retained |
|---|---|---|
| Radix Primitives (MIT) | `72b4895` | Accordion: arrows, Home, End, `aria-expanded`, a collapsed group is out of the tab order |
| shadcn/ui (MIT) | `b37b8de` | Sidebar state preserved; sliding panel on a small window |
| Tailwind CSS (MIT) | `4a74dde` | A single scale of values rather than free numbers |
| cmdk (MIT) | `dd2250e` | Direct access: filtered list, `aria-activedescendant`, keyboard only |
| Carbon (Apache-2.0) | `759b4a5` | Table density, layered surfaces, Plex typeface |

No code copied, no dependency added to the interface.

## Security

- Isolated pages: `sandbox`, `contextIsolation`, no access to Node. The bridge exposes only four functions.
- Each message has its sender checked. Actions are a closed list.
- The window never leaves the local service; an external link opens in the browser.
- No request from Chromium to the outside (components, dictionaries and telemetry disabled, verified by network log).
- `.env` created with owner-only read access, with three random secrets.
- Folder of an earlier version that still has the administrator key published with AEGIS: the key is replaced at startup, a window gives the new one
  once, and it is saved in `data/admin-key.txt` until you delete it.

## Verify

```bash
xvfb-run -a node tests/browser/desktop-app.cjs dev captures
```

```bash
npm --prefix desktop run dist -- --linux dir
xvfb-run -a node tests/browser/desktop-updates.cjs dist/desktop/linux-unpacked/aegis captures
```

The second one replays the updates from a local copy of the repository: good version, version that does not start, version that fails when it
runs, window reopened from the background.

Journeys on the installed application: launch, navigation, sizes, settings, calculations and backup, language, background,
failure, Quit button, closing during the animation, relaunch during shutdown, unreadable database, missing folder, silent interface,
port taken, first launch.
The GitHub job “desktop” replays them on the **installed** application, on Windows and Linux, for every pull request. “Other systems and browsers” builds, installs and
replays them on macOS (Apple silicon) every Monday and on demand.

## Limits

- macOS: no package is published. The application built on a Mac passes the same journeys, automatic updates included (macOS 26, Apple silicon, 26 December 2026).
  It is signed on that computer only, without a certificate of Apple: copied to another Mac, it must be allowed in System Settings > Privacy & Security.
- Unsigned packages.
- Automatic updates need Git. They follow `stable`, not the releases: a change that passes every check but behaves badly reaches you too.
- Signing in to GitHub from the Settings page relies on Git Credential Manager, included in Git for Windows. It is not covered by the automatic checks.
- 4K screen without a graphics card: 22 to 31 frames per second instead of 60. Lowering the resolution was tried and is even slower.
- Display preferences depend on the port; a port that is permanently taken makes them revert to the original values.
- Multiple screens: returning from an unplugged screen is tested by calculation, not on hardware.
