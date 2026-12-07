# Fanfic scrape egress notes

Nest light-meta / Pull / Import fetch only these hosts:

- `archiveofourown.org`
- `www.fanfiction.net` / `m.fanfiction.net` / `fanfiction.net`
- `www.wattpad.com` / `wattpad.com` (API + pages)

Self-hosters must allow outbound HTTPS to those hosts. Public works only in v1 (no logged-in cookies).

## FanFiction.net + Cloudflare

FFN sits behind Cloudflare. Nest uses a browser-like User-Agent (not a custom bot string), but **UA alone does not clear the JS challenge**. From many cloud / datacenter egress IPs, FFN returns HTTP 403 with title `Just a moment...` even for public works. That is **not** a restricted/login-walled fic.

The Chrome extension used to scrape FFN in-page (`credentials: "include"`) after the browser had already passed Cloudflare. Link-only Send still posts the URL to Nest; Nest cannot reuse the browser session without an explicit cookie/session store (deferred; sensitive).

If Import/Pull fails with `FANFIC_SOURCE_CLOUDFLARE`:

- **Extension Send:** Nest-first; on that error the thin extension scrapes chapter HTML from the already-cleared FFN tab and posts `POST /libraries/:id/fanfic-import/assisted`. Nest still builds the EPUB (no EPUB in Chrome).
- **Self-host / Upload Import from Link:** try residential egress, wait and retry, or use AO3/Wattpad for that title.

Politeness:

- Light-meta: single attempt, 1.2s hang cap, AO3 circuit after consecutive 429/timeouts
- Full FFN scrape: chapter gap + retry schedule (`ffn/fetch-polite.ts`); Cloudflare challenges fail fast
- Library / scheduled detect: sequential per host order (AO3 → FFN → Wattpad), bounded batches
