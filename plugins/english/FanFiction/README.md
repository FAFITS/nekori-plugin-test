# FanFiction — Nekori V3

ID `fanfiction.net`, version `1.2.7`. Existing work/chapter identities and filter
keys are retained; details also accept complete official story URLs.

## Features

- The homepage has only Latest, using the unfiltered, single-page Just In feed at
  `https://www.fanfiction.net/j/0/0/0/`. There is no Popular shelf.
- Archive search sort defaults to Update Date.
  Rating defaults to All, including M-rated works; choose `Rated K -> T` to
  exclude them. Keyword search sort defaults to Relevance, with Update Date and
  Publish Date selectable. The default archive is Harry Potter; choose other
  fandoms/crossovers with the `fandoms` filter.
- Archive filters and keyword search have different server capabilities.
  `sort`, `timeRange` and `length` apply without keywords. Keyword search uses
  the separate `searchSort` and `searchLength` fields. Rating, language, genres
  and status apply to both routes.
- Fandom autocomplete accepts names, official archive paths and category prefixes
  such as `Anime: Naruto` or `Book: Harry Potter`. For pairs, use
  `Anime: Naruto & Bleach`; pair order and punctuation differences are ignored,
  so `Re:Zero & Mushoku Tensei` and `Mushoku Tensei & Re:Zero` return the same
  crossover. Pagination accepts case differences in fandom paths and crossover
  pager slug changes, while requiring official FanFiction hosts and the same two
  fandom IDs. Both `www.fanfiction.net` and `m.fanfiction.net` listing layouts and
  pagination links are supported.
- Multiple fandoms are fetched concurrently, deduplicated by story ID, and continue
  while at least one archive has an actual next-page link.
- Search and archive pagination also work with Android's lightweight URL API;
  page links retain the selected filters without relying on `URL.searchParams`
  or `URLSearchParams.get`, including archive links starting with `?&`.
- The website cannot restrict keyword search to an exact crossover pair. Browse
  that pair without keywords instead; the plugin reports unsupported combinations
  rather than silently searching a broader category.
- Details report `Completed`, `Ongoing` or `Unknown` from the archive metadata,
  return the complete, ordered `Flat` chapter list and detect missing selectors on
  multi-chapter works. Chapters preserve prose/paragraphs, safe image sources and
  image `alt` text while removing scripts, unsafe URLs and event handlers.
- Verification pages are not treated as story data. Chapters return a V3
  checkpoint with `noCache` and `noPrefetch`; listing/detail failures remain errors
  with numeric HTTP status codes for blocked responses. Normal Cloudflare telemetry
  on readable pages is not a challenge, and challenge headers/titles are checked
  case-insensitively.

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
