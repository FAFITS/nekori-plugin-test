# QBTR · 全本同人小说

Nekori API V3 source for <https://qbtr.cc/> (`qbtr.cc`), version `1.0.2`.

## Routes and category behavior

| Action / category | No keyword, page 1 | No keyword, page 2 |
| --- | --- | --- |
| Popular / Đang nổi | <https://qbtr.cc/hot/> | <https://qbtr.cc/hot/index_2.html> |
| Original Novels shelf | <https://qbtr.cc/changgui/> | <https://qbtr.cc/changgui/index_2.html> |
| All (`category: '0'`) | <https://qbtr.cc/tongren/> (fallback) | <https://qbtr.cc/tongren/index_2.html> |
| Fan Fiction (`category: '2'`) | <https://qbtr.cc/tongren/> | <https://qbtr.cc/tongren/index_2.html> |
| Original Novels (`category: '12'`) | <https://qbtr.cc/changgui/> | <https://qbtr.cc/changgui/index_2.html> |

The category filter applies to **Search** submissions. Homepage shelves have
their own fixed routes; selecting a category does not change the Popular shelf
into a different category.

With a keyword, all three categories submit **POST**
`https://qbtr.cc/e/search/index.php`, with this form body:

```text
keyboard=<GBK percent-encoded keyword>&show=title&classid=<0, 2 or 12>
```

For example, `火影` becomes `%BB%F0%D3%B0`. `classid=0` searches both
categories; `2` restricts to fan fiction; `12` restricts to original novels.
This is not a GET search URL that can be opened with an equivalent query string.
The response redirects to `/e/search/result/?searchid=<server ID>`. Page 2 is
`/e/search/result/index.php?searchid=<server ID>&page=1`; the ID is assigned by the
website and must not be hard-coded.

The former label “empty search browses fan fiction by default” described the
`All + empty keyword` fallback. The site navigation exposes no combined archive
for all categories, and the plugin deliberately does not invent a merged feed.
The UI now uses the shorter `分类 (Category)` label and identifies All as a
keyword-search option. Existing category values and fallback behavior are kept.
The Latest shelf is omitted because its `/tongren/` feed is already available
through the Fan Fiction category filter.

## Implementation

- Popular: `/hot/`; Original Novels: `/changgui/`. Fan fiction is available
  through the category filter, without a duplicate Latest shelf.
- Popular titles omit the site's trailing `(全本)` / `（全本）` label so they
  match work details and can be reused as search keywords. Other titles and
  user-entered search queries are unchanged.
- Keyword search submits the site's GBK-encoded POST form. Category filters
  apply on the server (`0`: all, `2`: fan fiction, `12`: original novels).
- Without a keyword, category `12` browses original novels; the other choices
  browse fan fiction. The website has no combined all-category listing.
- Later search pages obtain a fresh search ID before requesting the zero-based
  result page, so direct page access works after a source reload.
- EmpireCMS stores a last-search cookie and requires five seconds between search
  submissions. Native Android hosts retain this cookie, unlike plain Node fetch.
  If a POST returns the explicit cooldown notice, the plugin waits 5.5 seconds
  (cancellable) and retries once. Other server notices are reported as notices,
  not mistaken for missing book markup or silently converted to empty results.
  This does not clear cookies, cache search IDs, or slow ordinary chapter requests.
- Empty result pages always stop pagination, even if the CMS emits a spurious
  “next” link beyond the final page.
- Details return the complete, oldest-first section list with `ChapterLayout.Flat`.
  The site's `第N节` sections can contain multiple original chapters; they are
  intentionally not split or renamed.
- Work status is `Unknown`: the site does not expose a reliable per-work status
  that distinguishes completed books from unfinished/dropped archives. Neither
  “全本/完结” in titles/descriptions nor an old update date establishes completion.
- The site's keyword-result cards currently have no cover images. Placeholder
  covers there are expected; the plugin does not fetch every work just for its cover.
- GBK decoding/encoding is bundled for Android Hermes. The lookup table and
  decoder are reused from the sibling Faloo plugin, with a local form encoder.
- Empty search results are distinguished from HTTP errors, verification pages
  and changed markup. No proxy, account, browser script or reader asset is needed.
- The GBK lookup table is needed on Hermes, which does not guarantee a native
  GBK decoder. Repeating the search POST for later pages avoids persistent
  search-ID caches/expiry logic. HTML attributes are serialized by Cheerio;
  there is no custom escaping framework, browser automation or extra dependency.

## Verification

The fixture compiles QBTR in memory and also works when its folder is
`broken_QBTR`; it does not enable or publish a disabled source. From the
repository root:

```sh
node --test scripts/test-v3-sources-qbtr.mjs
```

For a live check after building, only when QBTR is enabled:

```sh
npm run check:plugins -- --plugin qbtr.cc --query 火影 --novel /tongren/10343.html --chapter /tongren/10343/1.html
```
