**Work in progress.** AEGIS is a research tool, not investment advice. It has no broker connection and cannot place a real order. The integrated trading bot is planned, not available.

## What's new in 1.1.0

**AEGIS now updates itself.** The desktop application follows the project: each change published there reaches you without a new installer.

- Every ten minutes, it looks for a new version, downloads what changed and tries it apart from your data.
- If the new version works, it is in place at the next launch, or at once if you click the notification. If not, AEGIS keeps the current one.
- **Settings > Desktop application** shows the version in use and turns updates off.
- It needs [Git](https://git-scm.com/downloads), and access to the repository with the GitHub account signed in on the computer.

**To install it:** quit AEGIS, then run this installer over the previous version. Your data folder is not touched. This is normally the last time.

What changed before: [all releases](https://github.com/baclava684/AEGIS-project/releases).

## Download

| System | File |
| --- | --- |
| Windows 10 and 11 | `.exe` |
| Linux (Debian, Ubuntu) | `.deb` |
| Linux (other distributions) | `.AppImage` |
| macOS | No installer yet: [run it from source](https://github.com/baclava684/AEGIS-project#quick-start) |

The installers are not signed, so Windows shows "Unknown publisher". Compare your file with `SHA256SUMS.txt` to check it.

First launch, data folder and known limits: [desktop guide](https://github.com/baclava684/AEGIS-project/blob/main/docs/DESKTOP.md).
