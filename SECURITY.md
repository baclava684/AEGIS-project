# Security policy

Thank you for helping keep AEGIS and its users safe. Reports in English or French are welcome.

## Report a vulnerability

**Please report it privately**, not in a public issue, pull request or discussion, even if you already have a fix.

1. Open the repository's [Security tab](https://github.com/baclava684/AEGIS-project/security) and choose **Report a vulnerability**. This sends a private report through GitHub Security Advisories.
2. If the button is missing, [open an issue](https://github.com/baclava684/AEGIS-project/issues/new?title=Private%20contact%20request) that says only: *"Could a maintainer provide a private security contact?"* Share the details once you have a private channel.

A good report contains:

- the version or commit, and how you run AEGIS (demo, local, server, desktop);
- what you did, what happened and what you expected;
- the impact you see, with a minimal example on demo data.

Never send real keys, private notes, database dumps or unredacted logs.

## What happens next

AEGIS is a small project. These are targets, not guarantees:

| Step | Target |
| --- | --- |
| We confirm that we received your report | within 7 days |
| We tell you whether we can reproduce it, and how serious it looks | within 21 days |
| We publish a fix, or agree on a date with you | depends on severity, critical issues first |

Please wait for the fix before you publish details. We credit you in the advisory if you want. There is no paid bug bounty.

## Supported versions

| Version | Security fixes |
| --- | --- |
| Latest commit on `main` | Yes |
| 1.1.x | Yes, delivered on `main`; the desktop application installs them by itself once every check is green |
| Anything older | No, please update |

## Scope

**In scope:** the server, the REST API, the MCP server, the web interface, the desktop application, the command line and the build scripts in this repository.

**Out of scope:**

- an instance you do not own, or have no permission to test;
- demo mode or `REQUIRE_AUTH_FOR_WRITES=false` exposed to a network, against the [production checklist](docs/SECURITY-OPERATIONS.md#production-checklist);
- public read access to company pages, including vault excerpts: it is [documented behavior](docs/SECURITY-OPERATIONS.md), so protect a private instance at the network or proxy level;
- vulnerabilities in market data providers, Obsidian, GitHub or your own infrastructure;
- volume-based denial of service, social engineering, and scanner reports without a working example;
- wrong forecasts or losses: a poor result is a research problem, so [open an issue](https://github.com/baclava684/AEGIS-project/issues/new/choose).

## Run your own instance safely

Permissions, secrets, backups, key rotation and incident response are covered in [security operations](docs/SECURITY-OPERATIONS.md). Past security reviews: [audit](docs/archive/SECURITY_AUDIT.md) and [scan results](docs/oss/SECURITY-SCAN.md).
