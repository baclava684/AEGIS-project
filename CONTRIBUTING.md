# Contributing to AEGIS

I welcome any contribution. If this is your first contribution, say so and tell us which step you need help with. A clear question is enough to start a conversation.

## Start with a shared example

[Search existing issues](https://github.com/baclava684/AEGIS-project/issues) before [opening a new one](https://github.com/baclava684/AEGIS-project/issues/new/choose). Add your evidence to an existing thread where possible. For example:

> I couldn't tell whether a missing value meant zero or unavailable. I can write a short explanation in English. Could someone help me create a demo case and check how a screen reader announces it?

For larger changes, agree on a small first milestone before writing code. Comment with what you plan to tackle. If you pause, leave a short handoff: what worked, what failed, and the next step. Others can continue without repeating your work.

## Submit a focused change

1. Fork the repository and create a branch from the latest `main`. For a small documentation fix, you can use GitHub's pencil icon instead.
2. Follow the [demo setup](README.md#demo). Write the interface, messages, reports, documentation and code identifiers in English. Interface labels also need their French translation in `src/web/i18n.js`: a test checks that both languages have the same keys.
3. For documentation, preview the rendered Markdown and check links. For code, run `npm ci` and `npm run verify:all`. Add a regression test for bug fixes. Explain any checks you couldn't run.
4. Open a pull request against `main`. Link the issue, show what changed, and invite feedback on a specific question. Drafts are welcome for work in progress.

Use fictional or authorized examples. Never post private vault content, credentials, or restricted market data. See [security guidance](SECURITY.md) and the [license notice](README.md#license) before sharing materials.

## Review someone else's work

[Browse open pull requests](https://github.com/baclava684/AEGIS-project/pulls). Try the proposed change and report what you observed, including your setup. For research, check the baseline and whether the inputs were available at forecast time. For UI changes, try keyboard navigation and missing data.

Be specific and kind. Distinguish a blocking problem from a personal preference. Credit people who contributed examples, translations, or independent checks by linking their public comments in your pull request.
