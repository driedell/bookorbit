# Fanfic scrape egress notes

Nest light-meta / Pull / Import fetch only these hosts:

- `archiveofourown.org`
- `www.fanfiction.net` / `fanfiction.net`
- `www.wattpad.com` / `wattpad.com` (API + pages)

Self-hosters must allow outbound HTTPS to those hosts. Public works only in v1 (no logged-in cookies).

Politeness:

- Light-meta: single attempt, 1.2s hang cap, AO3 circuit after consecutive 429/timeouts
- Full FFN scrape: chapter gap + retry schedule (`ffn/fetch-polite.ts`)
- Library / scheduled detect: sequential per host order (AO3 → FFN → Wattpad), bounded batches
