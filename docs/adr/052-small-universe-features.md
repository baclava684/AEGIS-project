# ADR-052: features of a small universe ranked by their measure

- **Status**: accepted, 25 December 2026
- **Scope**: `src/engine/discovery/featureSelection.js`, used by `npm run discover`

## Context

The laboratory compares securities with each other, day by day: does the feature rank them like their future return? This needs at least four securities. With one to three, it
measured nothing usable, every feature had an empty score, and the selection kept the first names of the alphabet (TD-A4). The code already promised another rule: "the
correlation when the test is unavailable". The value was measured for a single security, then lost.

## Decision

Below four securities, each security is measured alone, over time: the rank correlation between the feature and the future return. The features are ranked by the mean of
these one to three values, without mixing the levels of the securities.

No test is made on so few values: the significance stays empty, and nothing is declared discovered.

## Why not refuse a small universe

A person may want to study one security, and the later steps (test period kept aside, comparison with chance) still apply. A refusal would remove a use to correct a sort.

## Consequences

- A study of one to three securities chooses other features than before. Its earlier results are not comparable.
- From four securities on, nothing changes.
- A correlation over time with overlapping returns looks stronger than it is. It only orders the features here; the verdict of a study rests on the period kept aside.
