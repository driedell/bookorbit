# Fanfic scrape egress notes

Nest light-meta / Pull / Import fetch only these hosts:

- `archiveofourown.org`
- `www.fanfiction.net` / `m.fanfiction.net` / `fanfiction.net`
- `www.wattpad.com` / `wattpad.com` (API + pages)
- `fichub.net` (FFN EPUB export API + `/cache/epub/…` download; bodies only)

Self-hosters must allow outbound HTTPS to those hosts. Public works only in v1 (no logged-in cookies).

## FanFiction.net: FicHub EPUB + Nest metadata

FFN Import / Pull / Send (Nest-first) prefer:

1. **FicHub** `GET https://fichub.net/api/v0/epub?q={canonicalFfnUrl}` then download `epub_url` (cache hit is fast; cold build may wait up to ~2 minutes). Client UA identifies BookOrbit (not a browser spoof). Requests are serialized; HTTP 429 is honored.
2. **Nest FFN story-page scrape** for Import metadata (title, authors, summary, chapter list, word count, etc.).
3. If Nest metadata is blocked but FicHub EPUB succeeded, import still completes using FicHub response meta fields (with a scrape warning).

### Detect / Check light-meta (FFN)

1. Try Nest FFN story-page scrape (cheap when egress is allowed).
2. On Cloudflare / fetch failure: **FicHub export JSON only** (same `/api/v0/epub?q=` endpoint; use `meta.chapters` / words / updated — **do not download the EPUB**). This keeps Nest as SoT for Check so remotes are not left null when FicHub has a chapter count.

AO3 and Wattpad are unchanged (Nest scrape + Nest EPUB builder).

## Fallbacks when FicHub fails

If FicHub returns 404 / timeout / rate-limit / other error:

1. Nest full FFN scrape (all chapter HTML) → Nest EPUB builder (same as pre-FicHub path).
2. If Nest hits Cloudflare (`FANFIC_SOURCE_CLOUDFLARE`):
   - **Extension Send (FFN):** Nest-first; on that error the thin extension scrapes chapter HTML from the already-cleared FFN tab and posts `POST /libraries/:id/fanfic-import/assisted`. Nest still builds the EPUB (no EPUB in Chrome).
   - **AO3:** error copy names AO3 (retry / browser assist). Do not tell AO3 users to “import an AO3 link.” Passive Cloudflare detection ignores AO3’s passive `/cdn-cgi/challenge-platform/scripts/jsd` embed on real 200 work HTML.
   - **Self-host / Upload Import from Link (FFN):** try residential egress, wait and retry, use FicHub when available, or browser-assist from the extension.

FFN sits behind Cloudflare. Nest uses a browser-like User-Agent for FFN page fetches (not a custom bot string), but **UA alone does not clear the JS challenge**. From many cloud / datacenter egress IPs, FFN returns HTTP 403 with title `Just a moment...` even for public works. That is **not** a restricted/login-walled fic. FicHub reaches FFN via their own egress/cache (not magic UA on our side).

## Politeness

- FicHub: one request at a time per Nest process; identify with contactable UA; honor 429
- Light-meta: single attempt per fetch, 1.2s hang cap; on AO3 **429** during Scan/scheduled detect, pause (~15s default, honor shorter Retry-After, hard cap ~30s) and retry the same book, then continue remaining AO3 watches sequentially. Library **Scan FanFics** never skips remaining AO3 on timeout (no Ao3CircuitOpen). Scheduled detect may still circuit-skip AO3 after consecutive hard timeouts.
- AO3 Scan **browser assist:** when Nest still fails with 429/timeout/unreachable (AO3 rarely sends `Retry-After` / `X-RateLimit-*`), the Scan status lists `assistNeeded`. BookOrbit wakes the extension (`FANFIC_ASSIST_LIGHT_META`); the extension fetches `/works/{id}/navigate` with browser cookies and posts `POST /books/:bookId/fanfic-watch/assisted-light-meta`. Nest parses chapter count and runs report-update.
- Full FFN scrape (fallback): chapter gap + retry schedule (`ffn/fetch-polite.ts`); Cloudflare challenges fail fast
- Library / scheduled detect: sequential per host order (AO3 → FFN → Wattpad), bounded batches
