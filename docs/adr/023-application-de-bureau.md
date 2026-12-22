# ADR-023 — A real desktop application

- **Date**: 2026-12-22
- **Status**: accepted
- **Replaces**: the visual identity of ADR-021 (the technical identifiers it kept do not change)

## Context

The Desktop icon launched a `.bat` file: console, Node, **fixed 3 s wait**, PowerShell, browser, then a simulated F11 key
press. Nothing was displayed before the end. The server responded in 1.6 to 2.4 s, then blocked the interface for another 1.5 s.

## Decision

1. **Electron**, in `desktop/`, with its own `package.json`. The server keeps zero dependencies. Electron embeds Node and
   `node:sqlite`: nothing else to install on the computer.
2. **One window, with a launch screen on top.** The window is born black, the launch screen is a local file in its own
   rendering process. The server runs in a separate process. The interface loads under the screen, which then goes away.
3. **Canvas 2D, without a library**, for the animation (comparison in `docs/DESKTOP.md`).
4. **Real steps only.** Each line displayed corresponds to a message emitted after the work. No percentage.
5. **Seven collapsed categories** in the sidebar, only one open at a time, and direct access with Ctrl+K.
6. **Neutral interaction accent.** Green and red only serve financial meaning and the brand.

## Rejected alternatives

- **Tauri**: smaller package, but Node would have to be shipped alongside and two web engines managed depending on the system.
- **Keep the browser**: impossible to display anything before it, or to carry our own icon.

## Consequences

- About 100 to 125 MB per package, and Electron updates to follow for security (Dependabot).
- The old shortcut opens the application if it is present, otherwise the browser as before.
- Closing the window leaves collection running, as before. The setting is in Settings.
- Unsigned packages: Windows and macOS show a warning on first launch.
- The vault is a projection of the database: its unavailability degrades the status but never prevents opening or using
  the application. This is what the test of the installed application showed, killed then relaunched immediately.
- On Windows, the window is shown with its first black frame, or at the latest after 0.5 s.
