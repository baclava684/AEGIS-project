# Tool-based security scan — December 15, 2026

Open source tools actually run on the repository (branch `claude/busy-feynman-s2s2c5`), outside the runtime:
none is a dependency of AEGIS.

| Tool | Version | Licence | How obtained | Scope |
| --- | --- | --- | --- | --- |
| gitleaks | 8.30.1 | MIT | official GitHub binary, SHA-256 verified against `gitleaks_8.30.1_checksums.txt` | Git history (123 commits, full `git`) and working tree (`dir`) |
| osv-scanner | 2.7.1 | Apache-2.0 | official binary, SHA-256 verified against `osv-scanner_SHA256SUMS` | `package-lock.json` (77 packages); offline OSV database downloaded from `storage.googleapis.com` (the `api.osv.dev` API is refused by the session network) |
| npm audit | npm 10 | — | npm registry | same tree |
| Semgrep | 1.189.0 | LGPL-2.1 engine | `pip` in a temporary venv | 400 rules `semgrep-rules/javascript` + `generic/secrets` ("Semgrep Rules License v1.0" licence, internal use) on `src/`, `scripts/`, `aegis.html`: 153 files |

## Findings and follow-up

| # | Tool / rule | Finding | Severity | Follow-up |
| --- | --- | --- | --- | --- |
| 1 | gitleaks `generic-api-key` | **Financial Modeling Prep key (23 characters) committed in `.env.example`** (commit `388d84b`, 2026-12-02), removed in `2f7548d` the same day, **still present in the published history**. | High | **Owner action required: revoke/regenerate the key at FMP.** History rewrite not done (destructive, owner's decision). Fingerprint listed in `.gitleaksignore` with justification so that CI only reports new secrets. Prevention: `npm run check:secrets` (in `verify:all`) rejects any non-empty value of a secret variable in `.env.example`; CI job `secrets` (gitleaks, full history). |
| 2 | gitleaks `generic-api-key` | `CONSENT_KEY = 'aegis_consent_v1'` in `aegis.html` | False positive | Marked `gitleaks:allow`; historical fingerprint in `.gitleaksignore`. |
| 3 | osv-scanner, npm audit | 0 known vulnerabilities (77 packages, all development: ESLint) | — | No action. Zero runtime dependencies. |
| 4 | Semgrep `gcm-no-tag-length` | `SecretBox.open()` decrypted AES-256-GCM without `authTagLength`: Node then accepts a truncated tag (4 to 15 bytes). A 4-byte tag brings a forgery down to ~2³² attempts. Exploitation: requires writing to the database. | Medium | **Fixed**: 16-byte tag required (`authTagLength` on encryption and decryption + length check). Test `56`: tags of 4, 8, 12 and 15 bytes rejected; the test failed on the old code. |
| 5 | Semgrep `detect-redos` (`src/engine/discord.js`) | Target expression with repeated `\s*`: **quadratic** parsing. Measured: 683 ms for 40,000 spaces, **16.7 s for 200,000**. The parser also processes authorized Discord exports. | Medium (denial of service) | **Fixed**: parsing on a copy with normalized whitespace (`normalizeWhitespace`), original text kept in `raw_text`. Same fix in `discordImport.js`. Test `16`: < 250 ms on 200,000 whitespace characters; failed (16,741 ms) before. |
| 6 | Semgrep `detect-redos` (`src/server.js`, `SLUG_RE`) | `/^[a-z0-9]+(?:-[a-z0-9]+)*$/` | False positive | Measured linear (0.9 ms on 40,000 adversarial characters). |
| 7 | Semgrep `unsafe-dynamic-method` (`validation/synthetic.js`) | `DGP_FAMILIES[family]` accepted inherited names (`constructor`…) | Low | **Fixed**: `Object.hasOwn`. The other two occurrences are in development scripts with fixed input. |
| 8 | Semgrep `detect-non-literal-regexp` (6) | Dynamically built expressions | False positives | Escaped inputs (`escapeRe`) or internal constants. |
| 9 | Semgrep `html-in-template-string`, `insecure-innerhtml`, `insecure-document-method`, `missing-template-string-indicator` (508) | The interface builds its HTML with templates | Informational (pattern) | Targeted audit of raw interpolations `${x.y}`: numbers, enumerations validated server-side, or `textContent`. **Hardening**: `t()` (client and `i18n.translate`) returned the raw key for a missing key; a dynamic key (`alerts.dir.${valeur}`) would have inserted an unexpected value as HTML. The key is now escaped (test `81`). Accepted debt: the "templates + `esc()`" pattern remains sensitive to omissions; a full review of the 2,600 lines of `appClient.js` has not been done. |
| 10 | Semgrep `no-stringify-keys` (14), `no-replaceall` (3), `insecure-object-assign` (1) | Style / portability | Informational | No action (Node ≥ 22; `Object.assign` on a local object of the registry script). |
| 11 | Semgrep (parse error) | `src/vault/vaultClient.js` not analyzed (syntax error on the Semgrep side on a private class field) | Tool limit | File not covered by Semgrep. |

## What this analysis does not cover

- No DAST (ZAP, Nuclei): no published instance to test; these tools must only target systems that are
  owned and authorized.
- No CodeQL (requires GitHub Advanced Security or the CLI under GitHub licence).
- History: 123 commits accessible in this clone; CI (`fetch-depth: 0`) scans the full history.
- Semgrep: public JavaScript rules, not the "Pro" rules; an absence of findings is not proof of an
  absence of flaws.

## Reproduce

```bash
npm run check:secrets
```

The gitleaks/osv-scanner binaries are downloaded from the official release pages; verify the SHA-256
checksum before running (see the `secrets` job of `.github/workflows/ci.yml`).
