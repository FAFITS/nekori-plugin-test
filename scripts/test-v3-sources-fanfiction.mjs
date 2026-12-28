import assert from 'node:assert/strict';
import test from 'node:test';
import { fictionFixture, latest, popular } from './v3-fiction-fixture.mjs';

const { AbortController, Response } = globalThis;
const source = 'english/FanFiction';
const work = '/s/42/1/Story';
const chapter = '/s/42/2/';
const card = (path = work, title = 'Test Story') =>
  `<div class="z-list"><a class="stitle" href="${path}">${title}</a><img src="/image/1/75/"></div>`;
const page = (html = card(), links = '') =>
  `<div id="content_wrapper_inner">${html}<center>${links}</center></div>`;
const profile = (count = 2) =>
  `<div id="profile_top"><b class="xcontrast_txt">Story &amp; Title</b>
  <a href="/u/1/Author">Author, Jr.</a><div class="xcontrast_txt">Summary</div>
  <span class="xgray">Rated: T - English - Sci-Fi/Hurt/Comfort - Chapters: ${count} - Status: Complete</span></div>`;

test('FanFiction: Popular/Latest differ and direct/final archive pages use real next links', async () => {
  const { plugin, requests } = await fictionFixture(source, {
    '/book/Harry-Potter/': url =>
      page(
        card() + card(work),
        url.searchParams.get('p')
          ? '<a href="?p=1">Previous</a>'
          : '<a href="?p=2">Next »</a>',
      ),
  });
  const first = await plugin.homepageAction({ action: popular, page: 1 });
  assert.equal(first.items.length, 1);
  assert.equal(first.hasNextPage, true);
  assert.equal(requests[0].url.searchParams.get('srt'), '4');
  await plugin.homepageAction({ action: latest, page: 1 });
  assert.equal(requests[1].url.searchParams.get('srt'), '1');
  const last = await plugin.homepageAction({ action: popular, page: 9 });
  assert.equal(requests[2].url.searchParams.get('p'), '9');
  assert.equal(last.hasNextPage, false);
  assert.equal(first.items[0].cover, 'https://www.fanfiction.net/image/1/180/');
});

test('FanFiction: keyword/filter search, exact server parameter mappings and cold page access', async () => {
  const { plugin, requests } = await fictionFixture(source, {
    '/anime/Naruto/': '<script>var t={cid1:1402};</script>',
    '/search/': url => {
      const p = url.searchParams;
      assert.equal(p.get('keywords'), 'A & B');
      assert.equal(p.get('categoryid'), '1402');
      assert.equal(p.get('ppage'), '3');
      assert.equal(p.get('sort'), 'datesubmit');
      assert.equal(p.get('words'), '6');
      assert.equal(p.get('languageid'), '37');
      assert.equal(p.get('genreid1'), '20');
      assert.equal(p.get('statusid'), '2');
      assert.equal(p.get('censorid'), '10');
      return page(card(), '<a href="?ppage=2">Previous</a>');
    },
  });
  const result = await plugin.search({
    query: ' A & B ',
    page: 3,
    filters: {
      fandoms: ['/anime/Naruto/'],
      searchSort: 'datesubmit',
      searchLength: '6',
      language: '37',
      genre: '20',
      status: '2',
      rating: '10',
    },
  });
  assert.equal(result.hasNextPage, false);
  assert.equal(requests.length, 2);
  assert.ok(requests.every(({ request }) => request.signal));
});

test('FanFiction: empty-keyword search browses; multi-fandom union deduplicates story IDs', async () => {
  const { plugin, requests } = await fictionFixture(source, {
    '/book/Harry-Potter/': page(),
    '/anime/Naruto/': url => {
      assert.equal(url.searchParams.get('len'), '100');
      return page(card(), '<a href="?p=2">Next</a>');
    },
    '/anime/Bleach/': page(
      card('https://www.fanfiction.net/s/42/1/Different-Slug'),
    ),
  });
  await plugin.search({ query: '', page: 1 });
  assert.equal(requests[0].url.pathname, '/book/Harry-Potter/');
  const result = await plugin.search({
    query: '',
    page: 1,
    filters: { fandoms: ['/anime/Naruto/', '/anime/Bleach/'], length: '9' },
  });
  assert.equal(result.items.length, 1);
  assert.equal(result.hasNextPage, true);
});

test('FanFiction: exact crossover pair is browsable but unsupported keyword combinations fail clearly', async () => {
  const pair = '/Naruto-and-Bleach-Crossovers/1402/1758/';
  const { plugin, requests } = await fictionFixture(source, { [pair]: page() });
  await plugin.search({ query: '', page: 1, filters: { fandoms: [pair] } });
  await assert.rejects(
    plugin.search({ query: 'test', page: 1, filters: { fandoms: [pair] } }),
    /cannot restrict an exact crossover pair/,
  );
  assert.equal(requests.length, 1);
});

test('FanFiction: raw paths, real title/author/genres, complete oldest-first chapter list', async () => {
  const raw = 'https://www.fanfiction.net/s/42/1/Story?source=library#top';
  const { plugin } = await fictionFixture(source, {
    '/s/42/1/Story':
      profile() +
      '<select id="chap_select"><option value="2">2. Second</option><option value="1">1. First</option></select>',
  });
  const result = await plugin.details({ path: raw });
  assert.equal(result.path, raw);
  assert.equal(result.title, 'Story & Title');
  assert.deepEqual(result.authors, ['Author, Jr.']);
  assert.equal(result.status, 'Completed');
  assert.ok(result.genres.includes('Hurt/Comfort'));
  assert.ok(result.genres.includes('Sci-Fi'));
  assert.deepEqual(
    result.chapters.map(row => row.number),
    [1, 2],
  );
  assert.equal(result.chapters[1].path, chapter);
  assert.equal((await plugin.resolveUrl({ path: raw, kind: 'work' })).url, raw);
});

test('FanFiction: one-shots work; missing metadata/dropdowns and truncated chapter lists fail', async () => {
  const { plugin } = await fictionFixture(source, {
    '/s/1/1/': profile(1),
    '/s/2/1/': profile(2),
    '/s/3/1/': '<title>Not a story</title>',
    '/s/4/1/':
      profile(3) +
      '<select id="chap_select"><option value="1">One</option></select>',
  });
  assert.equal((await plugin.details({ path: '/s/1/1/' })).chapters.length, 1);
  await assert.rejects(
    plugin.details({ path: '/s/2/1/' }),
    /selector is missing/,
  );
  await assert.rejects(
    plugin.details({ path: '/s/3/1/' }),
    /metadata was not found/,
  );
  await assert.rejects(plugin.details({ path: '/s/4/1/' }), /incomplete/);
});

test('FanFiction: sanitizes chapter HTML and rejects script-only/foreign-work content', async () => {
  const { plugin, requests } = await fictionFixture(source, {
    [chapter]:
      '<div id="storytext"><p onclick="bad()">Text<br><b>Bold</b></p><script>bad()</script><iframe>Ad</iframe><img src="/image/1/180/" onerror="bad()"><a href="javascript:bad()">Note</a></div>',
    '/s/42/3/': '<div id="storytext"><script>bad()</script></div>',
  });
  const result = await plugin.chapter({ work, path: chapter });
  assert.equal(result.state, 'ready');
  assert.match(result.html, /Text<br><b>Bold<\/b>/);
  assert.match(result.html, /https:\/\/www.fanfiction.net\/image\/1\/180\//);
  assert.doesNotMatch(result.html, /bad|iframe|script|onerror|javascript/);
  await assert.rejects(
    plugin.chapter({ work, path: '/s/42/3/' }),
    /content is empty/,
  );
  await assert.rejects(
    plugin.chapter({ work, path: '/s/99/1/' }),
    /does not belong/,
  );
  assert.equal(requests.length, 2);
});

test('FanFiction: challenge returns a chapter checkpoint, never a ready body or empty listing', async () => {
  const html =
    '<title>Just a moment...</title><script>window._cf_chl_opt={};</script>';
  const { plugin } = await fictionFixture(source, {
    [chapter]: new Response(html, { status: 403 }),
    '/search/': new Response(html, { status: 403 }),
    '/book/Harry-Potter/': new Response('Too many requests', { status: 429 }),
  });
  const result = await plugin.chapter({ work, path: chapter });
  assert.equal(result.state, 'checkpoint');
  assert.equal(result.noCache, true);
  assert.equal(result.noPrefetch, true);
  await assert.rejects(
    plugin.search({ query: 'test', page: 1 }),
    /verification/,
  );
  await assert.rejects(plugin.search({ query: '', page: 1 }), /HTTP 429/);
});

test('FanFiction: legitimate no-results differs from changed markup and removed stories', async () => {
  const { plugin } = await fictionFixture(source, {
    '/search/': page(
      'No result found matching your keyword(s)/phrase. Please expand your search.',
    ),
    '/book/Harry-Potter/': '<h1>Unexpected document</h1>',
    [work]: '<div class="gui_warning">Story Not Found</div>',
  });
  assert.deepEqual(await plugin.search({ query: 'none', page: 1 }), {
    items: [],
    hasNextPage: false,
  });
  await assert.rejects(
    plugin.homepageAction({ action: popular, page: 1 }),
    /listing was not found/,
  );
  await assert.rejects(plugin.details({ path: work }), /removed/);
});

test('FanFiction: normal Cloudflare JS telemetry is not misclassified as a challenge', async () => {
  const { plugin } = await fictionFixture(source, {
    [chapter]:
      '<div id="storytext"><p>Readable story</p></div><script src="/cdn-cgi/challenge-platform/scripts/jsd/main.js"></script>',
  });
  assert.equal((await plugin.chapter({ work, path: chapter })).state, 'ready');
});

test('FanFiction: category-prefixed fandom/crossover suggestions and completed-value caching', async () => {
  const { plugin, requests } = await fictionFixture(source, {
    '/anime/':
      '<a href="/anime/Naruto/">Naruto</a><a href="/anime/Bleach/">Bleach</a>',
    '/crossovers/anime/': '<a href="/crossovers/Naruto/1402/">Naruto</a>',
    '/crossovers/Naruto/1402/':
      '<a href="/Naruto-and-Bleach-Crossovers/1402/1758/">Bleach</a>',
  });
  const input = {
    kind: 'filter',
    filterKey: 'fandoms',
    query: 'Anime: Naruto',
  };
  const first = await plugin.filterSuggestions(input);
  assert.equal(first.suggestions[0].value, '/anime/Naruto/');
  await plugin.filterSuggestions(input);
  assert.equal(requests.length, 1);
  const pair = await plugin.filterSuggestions({
    ...input,
    query: 'Anime: Naruto & Bleach',
  });
  assert.equal(
    pair.suggestions[0].value,
    '/Naruto-and-Bleach-Crossovers/1402/1758/',
  );
  assert.equal(requests.length, 3);
  const none = await plugin.filterSuggestions({
    ...input,
    query: 'Anime: Missing-Fandom',
  });
  assert.deepEqual(none.suggestions, []);
});

test('FanFiction: cancelled network calls propagate without retries or partial success', async () => {
  const controller = new AbortController();
  const { api, requests } = await fictionFixture(source, {
    '/search/': (_url, request) => {
      controller.abort();
      request.signal.throwIfAborted();
      return page();
    },
  });
  await assert.rejects(
    api.call(
      'plugin.search',
      { id: 'fanfiction.net', query: 'test', page: 1 },
      { signal: controller.signal },
    ),
    /cancel|abort/i,
  );
  assert.equal(requests.length, 1);
});

test('FanFiction: failed suggestion requests are retried, not retained as rejected promises', async () => {
  let attempt = 0;
  const { plugin } = await fictionFixture(source, {
    '/anime/': () =>
      ++attempt === 1
        ? new Response('Unavailable', { status: 503 })
        : '<a href="/anime/Naruto/">Naruto</a>',
  });
  const input = {
    kind: 'filter',
    filterKey: 'fandoms',
    query: 'Anime: Naruto',
  };
  await assert.rejects(plugin.filterSuggestions(input), /HTTP 503/);
  assert.equal(
    (await plugin.filterSuggestions(input)).suggestions[0].value,
    '/anime/Naruto/',
  );
  assert.equal(attempt, 2);
});

test('FanFiction: outside URLs and chapter zero are rejected before network access', async () => {
  const { plugin, requests } = await fictionFixture(source, {});
  await assert.rejects(
    plugin.details({ path: 'https://evil.test/s/42/1/' }),
    /invalid story/,
  );
  await assert.rejects(
    plugin.chapter({ work, path: '/s/42/0/' }),
    /invalid story/,
  );
  assert.equal(requests.length, 0);
});
