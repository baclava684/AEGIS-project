# Contributing to AEGIS

Thank you for being here. You do not need to be a developer or a finance expert: a clear question, a confusing label or a failed experiment helps too. If this is your first contribution, say so and we will help you.

## Good places to start

| You like | Try this |
| --- | --- |
| Using things | Run the [demo](README.md#quick-start) and [report one label or chart you cannot explain](https://github.com/baclava684/AEGIS-project/issues/new?template=problem.md). |
| Writing | Fix an unclear sentence. GitHub's pencil icon is enough. |
| Accessibility | Go through a page with the keyboard or a screen reader and tell us where you got stuck. |
| Research | [Share an experiment](https://github.com/baclava684/AEGIS-project/issues/new?template=experiment.md). Negative results count. |
| Code | Pick a line of the [next actions](docs/ROADMAP.md) or of the [known limits](docs/STATUS.md#known-limits), and say in an issue that you are on it. |

Beginner tasks will carry the [`good first issue`](https://github.com/baclava684/AEGIS-project/labels/good%20first%20issue) label.

## Set up

You need [Git](https://git-scm.com/downloads) and [Node.js 22.16 or newer](https://nodejs.org/en/download). [Fork the repository](https://github.com/baclava684/AEGIS-project/fork), clone your fork, then in its folder:

```bash
npm ci
```

This installs the development tools only: AEGIS itself has no runtime dependency. Start the [demo](README.md#quick-start) with `npm run dev` instead of `npm start` to restart the server after each change.

## Test

| When | Command |
| --- | --- |
| While you work | `npm test` |
| You changed a calculation, and wonder whether a test would notice an error in it | `npm run check:mutants -- src/risk/engine.js` (last commit, about a minute) |
| One file | `node --import ./tests/helpers/test-env.js --test tests/02-vault.test.js` |
| Before you open a pull request | `npm run verify:all` |

`verify:all` runs the syntax, contrast, secret and bias checks, the full test suite with coverage, the build and an end-to-end run. CI runs the same command.

## Conventions

- **Read [AGENTS.md](AGENTS.md) first.** It says where each kind of change goes and which rules must never break.
- JavaScript ES modules, no framework. A new dependency needs a reason in [DEPENDENCIES.md](DEPENDENCIES.md).
- English everywhere. Interface labels also need their French translation in `src/web/i18n.js`.
- An unknown value is shown as "Missing data", never as `0`.
- A bug fix comes with a test that fails without it.
- Edit `src/web/client/*.js`, then run `npm run build:client`. Never edit `src/web/appClient.js` directly.
- Commits: one idea each, in the imperative, for example `fix(vault): keep HUMAN blocks when a note is renamed`.

## Open a pull request

1. For a large change, open an issue first and agree on a small first step.
2. Create a branch from the latest `main`.
3. Make the change and run `npm run verify:all`. If you could not run a check, say so.
4. Open the pull request against `main`. Explain who it helps and how to verify it. Drafts are welcome.

Review is about the change, never about you. We separate blocking problems from preferences, and we credit people who helped.

## Report a bug

[Search the existing issues](https://github.com/baclava684/AEGIS-project/issues), then [open a new one](https://github.com/baclava684/AEGIS-project/issues/new?template=problem.md). You can copy this:

```markdown
**What I was trying to do:**
**What I expected:**
**What happened:** (message, screenshot)
**How to reproduce it with demo data:**
1.
2.
**Setup:** AEGIS version or commit, operating system, Node.js version, browser
```

Use demo data only: no keys, no private notes, no restricted market data. **Found a security problem?** Follow the [security policy](SECURITY.md) instead.

By contributing, you agree that your work is released under the [MIT License](LICENSE).
