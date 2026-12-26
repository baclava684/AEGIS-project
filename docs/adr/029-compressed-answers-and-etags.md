# ADR-029 — Compressed answers, and pages that are not sent twice

- **Date**: 2026-12-23
- **Status**: accepted
- **Completes**: ADR-026 (HTTP surface)

## Context

The first visit downloaded 741 KB for `/` and `/app.js`, sent as they are, and the same again at each visit: nothing told the browser that it already
had them. On a local machine nobody notices. Through a phone or a reverse proxy, it is several seconds.

Two rules limit the choice: the content security policy has a nonce that must be unique in every answer, and the answers of the API are `no-store`
because they hold a portfolio, a journal and private notes.

## Decision

1. **One place sends every body**: `sendBody` in `src/http/body.js`, with `node:zlib` and no dependency. Brotli first, gzip otherwise, nothing below
   1,400 bytes, nothing for pictures and fonts, which are already compressed.
2. **Fixed files are compressed once** (`/app.js`, chart library, `openapi.yaml`, presentation page) and kept in memory, 4 MB at most. The answers that
   depend on the visitor never enter this memory.
3. **A weak ETag** on every successful GET that is large enough. The same content has the same ETag, compressed or not.
4. **`/` has the ETag of the page without its nonce.** A `304` carries a new policy with a new nonce, so the nonce stays unique in every answer, and
   an old one opens nothing. The browser joins the page it kept to this new policy. It works because the page contains no program: `/start.js`, the texts and `/app.js` are allowed
   by `'self'`, and the configuration is data. A test refuses a program written inside the page. Checked in Chromium.
5. **The API stays `no-store`.** The interface keeps its last 20 large answers in memory and sends their ETag back. Any write, signing out included,
   starts a new memory. The server checks the right to read before it compares anything.
6. **The compressed length of `/` is not announced**: with another nonce it changes by a few bytes, and `HEAD` would announce a false one.

7. **The texts of both languages are a file of their own**, `/texts.js` (26 December 2026). They were inside the page, where they were nine tenths of its
   weight: every address opened directly sent them again, compressed on the fly. Now each address weighs 13 KB instead of 110, and the texts are kept once
   for all.
8. **Only the texts of one language are downloaded** (26 December 2026): `/texts.en.js` or `/texts.fr-FR.js`. The language is kept by the browser, so the page
   names one small program, `/start.js`, which chooses; `/app.js` is announced at the top of the page and arrives meanwhile. The other language is downloaded when
   it is asked for in the settings. The address of each of these files holds the version of its content, so the browser keeps them without asking again: only the page
   is asked for at each visit. `/texts.js`, with both, stays for the applications installed before: they ask for it before they accept an update.

## Measures

Command center of the demo in Chromium, until the page is ready (2026-12-23; median, network slowed down by the browser):

| Network | First visit | Next visits | Downloaded, first visit | Downloaded, next visits |
|---|---|---|---|---|
| 1.6 Mb/s, 150 ms | 5.3 s → 2.4 s | 4.9 s → 1.1 s | 909 KB → 291 KB | 808 KB → 16 KB |
| 10 Mb/s, 40 ms | 1.0 s → 0.4 s | 0.9 s → 0.2 s | same | same |
| Same computer | 112 ms → 119 ms | 75 ms → 65 ms | same | same |

Compressing takes 6 ms for `/`, 28 ms once for `/app.js`, and less than 3 ms for the large answers of the API.

## Rejected alternatives

- **`Cache-Control: private, no-cache` for the API**: the browser would do the work alone, but the portfolio and the notes would be written on its disk.
- **Hashes instead of a nonce**: the page would become a fixed file. The protection would rest on a list to regenerate at each change, for 6 ms saved.
- **Leaving it to the reverse proxy**: most installations have none, and a proxy cannot give an ETag to a page whose nonce changes.
- **Compressing in another thread**: no gain below a few milliseconds, and an answer could be cut when the server stops.
- **Maximum Brotli quality**: 7 KB less on `/app.js`, for half a second of computing at the first visit.

## Consequences

- A program written inside the page of the terminal would break after a `304`. Put it in `src/web/client/`.
- Every new route that sends text or JSON through `sendJson` or `sendText` is compressed without doing anything.
- Compressing a secret next to a text chosen by an attacker can reveal it (BREACH). The nonce changes each time, the session is in a cookie that
  no answer repeats, and a key is shown once, in the answer to a write.
