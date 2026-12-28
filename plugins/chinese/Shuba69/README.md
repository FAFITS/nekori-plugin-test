# 69书吧 · 69shuba.com

Test-project-only authored Nekori API V3 source, version `1.0.0`.
Entry: `plugins/chinese/Shuba69/index.ts`. No changes are required in con or
NekoriAPI. The existing reduced catalogue and disabled sources are preserved.

## Operations

| Action | Site route |
| --- | --- |
| Popular | `/novels/monthvisit_0_0_<page>.htm` |
| Latest | `/last.html` (a finite feed, not a fabricated paged archive) |
| Completed | `/novels/monthvisit_0_1_<page>.htm` |
| Filter-only browsing | `/novels/<sort>_<category>_<status>_<page>.htm` |
| Keyword search | GBK POST to `/modules/article/search.php`, `searchtype=all` |
| Work details | `/book/<id>.htm` |
| Complete catalog | `/book/<id>/` |
| Chapter | `/txt/<work-id>/<chapter-id>` |

The 13 category choices, all/ongoing/completed statuses and popularity,
recommendations/new-book ordering use the site's linked ranking routes. These
are **browse filters**, not keyword-search parameters. Clear the keyword to
browse with them, or reset them to defaults for keyword search. A non-default
browse filter together with a keyword fails with instructions instead of silently
ignoring the filter or inventing unsupported server parameters.

Pagination uses matching pager links when present. Some current ranking pages
omit all pager controls despite serving subsequent pages. In that case one next
page is checked: an empty page, HTTP 404 or a clamped repeat ends the list.
Verification, transport failures and changed markup remain failures, not a
successful final page. No fixed page size or speculative total is advertised.

Details fetch the full catalog separately, not the latest-chapter teaser. It is
returned oldest first with `ChapterLayout.Flat`. Work/chapter identities retain
the site's original hrefs, including official `www` links. Request and share
URLs accept only official `69shuba.com` aliases; chapter ownership is checked
before fetching. Explicit work metadata supplies status; chapter dates are omitted
because the catalog does not provide reliable release times.

## Encoding, browser verification and reader

- GBK/GB2312 decoding and GBK form encoding are bundled locally, reusing the
  repository's QBTR lookup-table implementation. No native GBK TextDecoder,
  Node Buffer, external encoder or sibling-source import is needed at runtime.
  UTF-8 headers, meta declarations and BOMs are also recognized.
- Requests use `ctx.fetch`, cancellation and a shared request budget. There are
  no accounts, passwords, search IDs or expiring operation contexts in plugin
  storage. Unsupported GBK query characters are reported explicitly.
- Keyword search first submits the site's native form. If the server requires a
  browser, a scoped `@nekori/webview` session loads the real homepage and submits
  its own form. If necessary the source browser is shown for **manual**
  verification/login. Open that browser from the host when prompted. No CAPTCHA
  solver or challenge reimplementation is included. A host without source
  WebViews cannot complete this fallback. Verification failure never becomes an
  empty search result. Each operation closes its owned page, including errors
  and cancellation.
- Only chapter prose and basic readable HTML are returned. Site scripts, ads,
  navigation, executable attributes and unsafe image URLs are removed. No
  replacement reader, document-start script or custom reader asset is needed.
  Blocked/login chapters return non-cacheable, non-prefetchable checkpoints.
- The icon comes from `https://cdn.cdnshu.com/favicon.ico`.

## Verification

```sh
npm run lint
npm run format:check
npm run type-check
npm run test:release
npm run test:checks
node --test scripts/test-v3-sources-shuba69.mjs
node scripts/check-plugins.js --plugin 69shuba.com --timeout 95000
```

Offline fixtures exercise the built bundle with synthetic HTML and a mock V3
WebView backend. They do not claim a real website verification was completed.
The live smoke check uses a real homepage title as the search keyword; a blocked
search must remain visible in that report. Electron tests are not physical
Android/Hermes/WebView certification.
