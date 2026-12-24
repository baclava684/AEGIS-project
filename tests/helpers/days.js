/**
 * Civil date `days` before today (after, when negative). A test that compares a fixed date with today's date ends up failing on its own:
 * `scripts/check-later.sh` runs the suite ahead of time to find them.
 */
export const daysAgo = (days) => new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
