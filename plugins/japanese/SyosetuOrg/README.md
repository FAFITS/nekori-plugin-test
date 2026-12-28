# Hameln / syosetu.org — Nekori V3

ID `syosetu.org`, version `1.2.1`. Existing `/novel/ID/`,
`/novel/ID/N.html` and synthetic `/r18/novel/…` identities are retained.
The plugin icon uses the official Hameln wordmark from Wikimedia Commons
(`Hameln Logo.png`) on a white square, without upscaling a tiny favicon.

- Popular/Latest, keyword and original-work filters, rankings and the homepage
  are supported. Keyword/original-work terms use the site's `word` expression.
- Search pagination follows actual next-page links, including direct later-page
  access. Empty results, malformed pages and access errors are distinguished.
- Listing parsing checks found works before applying empty-result text patterns,
  so mobile pages containing unrelated `0件` counts are not treated as empty.
  Mobile detail links and generic result anchors are supported as fallbacks.
- Details support desktop tables, modern episode lists, mobile lists and
  one-shots. Chapters are sorted oldest-first; date-only values use `releaseLabel`
  rather than an invented UTC release time.
- Chapters retain ruby, illustrations and optional author notes, but not site
  scripts, event handlers, forms or unsafe image URLs. An empty body remains an
  error even when the page has a title or author notes.
- Request spacing is owned by V3 `rateLimits`; changing
  `syosetuOrgRequestDelay` requires a source reload. Other existing setting keys
  are retained. The custom-cookie setting is masked as a password.
- R18 opt-out blocks explicit adult paths, hides R18 works from listings and
  overrides the old age cookie for each request without modifying shared
  persistent browser cookies. Chapters inherit the work's R18 flag.
- Authored UI labels, options, messages and reader buttons use Japanese first,
  followed by English in parentheses: `キーワード (Keyword)`. Setting/filter
  keys, stored values, source identity and original work/chapter titles stay unchanged.

## Cloudflare / browser verification

Direct access may be blocked by the site's Cloudflare policy. This is not a
successful empty result or a readable chapter.

1. Enable **ブラウザで手動認証：最大90秒 (Manual browser verification, up to 90 seconds)** in source settings.
2. Retry the operation. The source WebView opens the official URL.
3. Complete the site's verification yourself. The plugin waits for the verified
   document and then reads it; it does not solve or bypass CAPTCHA.

The interaction has a 90-second budget, or less if the host operation expires
earlier. Cancellation closes the source WebView. The default is off so unattended
checks do not unexpectedly prompt. A host without a WebView reports that missing
capability. A WAF/IP denial may remain blocked even after opening a browser.
`@nekori/webview` is needed only for this opt-in verification path; normal
fetching, parsing and chapter checkpoints do not depend on it.

Without successful verification, chapters return a V3 checkpoint with
`noCache: true` and `noPrefetch: true`. Listings/details report the access failure.
The existing optional proxy setting remains user-configured only; no public
proxy or mirror is contacted by default.

## Verification

```sh
npm run build:full
node --test scripts/test-v3-sources-hameln.mjs
node scripts/check-plugins.js --plugin syosetu.org --query 魔法 --novel /novel/283626/ --chapter /novel/283626/1.html --timeout 30000
```

Offline tests validate parsing, cancellation, checkpoint policy, cookies and the
source-WebView workflow. A blocked live run does not verify current website
markup; complete verification and retry on an allowed network/device.
