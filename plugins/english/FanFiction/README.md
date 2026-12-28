# FanFiction.Net — Nekori V3

ID `fanfiction.net`, version `1.1.0`. Existing work/chapter identities and filter
keys are retained; details also accept complete official story URLs.

## Features

- Popular defaults to Favorites, Latest to Update Date. The default archive is
  Harry Potter; choose other fandoms/crossovers with the `fandoms` filter.
- Archive filters and keyword search have different server capabilities.
  `sort`, `timeRange` and `length` apply without keywords. Keyword search uses
  the separate `searchSort` and `searchLength` fields. Rating, language, genres
  and status apply to both routes.
- Fandom autocomplete accepts names, official archive paths and category prefixes
  such as `Anime: Naruto`. For pairs, use `Anime: Naruto & Bleach`.
- Multiple fandoms merge their independently requested pages, deduplicate by story
  ID, and continue while at least one archive has an actual next-page link.
- The website cannot restrict keyword search to an exact crossover pair. Browse
  that pair without keywords instead; the plugin reports unsupported combinations
  rather than silently searching a broader category.
- Details return the complete, ordered `Flat` chapter list and detect missing
  selectors on multi-chapter works. Chapters preserve prose/paragraphs and images
  while removing site scripts, unsafe URLs and event handlers.
- Verification pages are not treated as story data. Chapters return a V3
  checkpoint with `noCache` and `noPrefetch`; listing/detail failures remain errors.
  Normal Cloudflare telemetry on readable pages is not a challenge.

## Verification

From `nekori-plugin-test`:

```sh
npm run build:full
node --test scripts/test-v3-sources-fanfiction.mjs
node scripts/check-plugins.js --plugin fanfiction.net --query Harry --novel /s/5782108/1/Harry-Potter-and-the-Methods-of-Rationality --chapter /s/5782108/2/ --timeout 30000
```

The checker uses the actual Electron network host. Plain Node or remote HTTP tools
may receive Cloudflare challenges even when Electron succeeds. Cookies belong to
the host browser; the plugin does not solve CAPTCHAs or use external proxies.
