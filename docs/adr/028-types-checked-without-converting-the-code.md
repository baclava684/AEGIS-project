# ADR-028: types checked in the JavaScript files, without converting them

- **Status**: accepted
- **Date**: 2026-12-23

## Context

A wrong field name, a forgotten `null` or a price received as text only showed when a test, or a user, ran that exact line. The four folders where
such a mistake costs the most are the risk engine, the simulated portfolio, the HTTP layer and the security layer.

## Decision

1. **The files stay JavaScript.** Types are written in JSDoc comments. `npm run check:types` runs TypeScript with `noEmit`: nothing is compiled, and
   the application runs the same files as before. The check is part of `verify:all`.
2. **One folder at a time.** A checked file starts with `// @ts-check`. Every file of `src/risk`, `src/paper`, `src/http` and `src/security` must have
   it, and so do the few shared files they rely on. The list only grows.
3. **The strict mode, with no way around it.** `any`, `*`, `Function`, `@ts-ignore`, `@ts-expect-error` and `@ts-nocheck` are refused in a checked file.
4. **The rows of the database are described once**, in `src/db/rows.js`. TypeScript cannot check SQL: `tests/151-types.test.js` compares each column,
   each possible null and each `CHECK` list with the migrations.
5. **A value that comes from a request is `unknown`** until the code has checked it.

## Alternatives

| Option | Why not |
|---|---|
| Convert to TypeScript | A build step, and a change of every file, for the same checks |
| `checkJs` on the whole repository at once | Hundreds of errors in files outside the four folders: the check would stay red, or be weakened |
| TypeScript 6, in plain JavaScript | Same errors found on this code. Version 7 is the current one and about four times faster. It adds a native program, chosen by npm for each system |

## Consequences

- A new column in a described table must be added to `src/db/rows.js`: the test says which one.
- A database row is typed with a cast, such as `/** @type {OrderRow | undefined} */ (…get(id))`. The cast is a statement, not a proof. Selecting fewer
  columns than the type says is not detected: use `Pick<OrderRow, …>`.
- Modules that are not checked yet give inferred types. Their parameters accept anything.
- To add a folder: put `// @ts-check` in its files, add it to `tsconfig.json` and to `CHECKED` in `tests/151-types.test.js`.
