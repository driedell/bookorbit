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

### Detect / Check light-meta

- **Library Scan FanFics / scheduled detect:** extension owns browser light-meta (`FANFIC_SCAN` + claim queue → report-update). Nest does not scrape site light-meta on those paths.
- **Details Check Now / Pull / Import from Link:** Nest adapters still scrape (FFN may fall back to FicHub meta JSON without downloading EPUB).

## Fallbacks when FicHub fails

If FicHub returns 404 / timeout / rate-limit / other error:

1. Nest full FFN scrape (all chapter HTML) → Nest EPUB builder (same as pre-FicHub path).
2. If Nest hits Cloudflare (`FANFIC_SOURCE_CLOUDFLARE`):
   - **Extension Send (FFN):** browser EPUB path (FicHub from the extension, then scrape fallback) — Nest `fanfic-import` is not used on Send.
   - **AO3:** error copy names AO3 (retry). Do not tell AO3 users to “import an AO3 link.” Passive Cloudflare detection ignores AO3’s passive `/cdn-cgi/challenge-platform/scripts/jsd` embed on real 200 work HTML.
   - **Self-host / Upload Import from Link (FFN):** try residential egress, wait and retry, use FicHub when available, or browser-assist from the extension.

FFN sits behind Cloudflare. Nest uses a browser-like User-Agent for FFN page fetches (not a custom bot string), but **UA alone does not clear the JS challenge**. From many cloud / datacenter egress IPs, FFN returns HTTP 403 with title `Just a moment...` even for public works. That is **not** a restricted/login-walled fic. FicHub reaches FFN via their own egress/cache (not magic UA on our side).

## Politeness

- FicHub: one request at a time per Nest process; identify with contactable UA; honor 429
- Nest light-meta (Details Check Now): single attempt per fetch, 1.2s hang cap; polite gaps between hosts
- Extension Scan light-meta: browser cookies + claim batches (re-claim until empty); Nest tracks Checking via report-update / progress
- Full FFN scrape (Pull/Import fallback): chapter gap + retry schedule (`ffn/fetch-polite.ts`); Cloudflare challenges fail fast
- Nest Pull / Import: sequential per host order (AO3 → FFN → Wattpad), bounded batches
