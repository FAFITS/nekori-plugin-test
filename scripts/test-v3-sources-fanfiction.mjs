import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import test from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { URL, URLSearchParams } from 'node:url';
import { fictionFixture, latest } from './v3-fiction-fixture.mjs';

const { AbortController, Response } = globalThis;
const source = existsSync(
  new URL('../plugins/english/FanFiction/index.ts', import.meta.url),
)
  ? 'english/FanFiction'
  : 'english/broken_FanFiction';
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

test('FanFiction: archive search defaults to Update Date and Rating All with explicit overrides', async () => {
  const { plugin, requests } = await fictionFixture(source, {
    '/book/Harry-Potter/': url =>
      page(
        card() + card(work),
        url.searchParams.get('p')
          ? '<a href="?p=1">Previous</a>'
          : '<a href="?p=2">Next »</a>',
      ),
  });
  const { definitions } = await plugin.filters();
  const defaults = Object.fromEntries(
    definitions
      .filter(filter => ['sort', 'rating', 'searchSort'].includes(filter.key))
      .map(filter => [filter.key, filter.defaultValue]),
  );
  assert.deepEqual(defaults, {
    sort: '1',
    rating: '10',
    searchSort: '',
  });
  const first = await plugin.search({ query: '', page: 1 });
  assert.equal(first.items.length, 1);
  assert.equal(first.hasNextPage, true);
  assert.equal(requests[0].url.searchParams.get('srt'), '1');
  assert.equal(requests[0].url.searchParams.get('r'), '10');
  assert.equal(requests[0].url.searchParams.get('p'), null);
  const last = await plugin.search({ query: '', page: 9 });
  assert.equal(requests[1].url.searchParams.get('p'), '9');
  assert.equal(requests[1].url.searchParams.get('srt'), '1');
  assert.equal(requests[1].url.searchParams.get('r'), '10');
  assert.equal(last.hasNextPage, false);
  assert.equal(first.items[0].cover, 'https://www.fanfiction.net/image/1/180/');
  await plugin.search({
    query: '',
    page: 1,
    filters: { sort: '4', rating: '103' },
  });
  assert.equal(requests[2].url.searchParams.get('srt'), '4');
  assert.equal(requests[2].url.searchParams.get('r'), '103');
});

test('FanFiction: homepage exposes only Latest and loads the single-page Just In feed', async () => {
  const { plugin, requests } = await fictionFixture(source, {
    '/j/0/0/0/': page(card('/s/99/1/', 'Newest story')),
  });
  assert.deepEqual(
    (await plugin.homepage()).map(entry => entry.type),
    [latest.type],
  );
  const result = await plugin.homepageAction({
    action: latest,
    page: 1,
    filters: { fandoms: ['/anime/Naruto/'], sort: '4', rating: '103' },
  });
  assert.equal(requests[0].url.href, 'https://www.fanfiction.net/j/0/0/0/');
  assert.equal(result.items[0].path, '/s/99/1/');
  assert.equal(result.hasNextPage, false);
  assert.deepEqual(await plugin.homepageAction({ action: latest, page: 2 }), {
    items: [],
    hasNextPage: false,
  });
  assert.equal(requests.length, 1);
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

test('FanFiction: keyword search defaults match website and explicit rating/sort overrides are honored', async () => {
  const title =
    'A Depressed Magician, Starting Life in Another World From Zero';
  const storyPath = '/s/14289144/1/A-Depressed-Magician';
  const { plugin, requests } = await fictionFixture(source, {
    '/search/': url =>
      page(
        url.searchParams.get('censorid') === '103'
          ? 'No result found matching your keyword(s)/phrase.'
          : card(storyPath, title),
      ),
  });
  const defaultResult = await plugin.search({ query: title, page: 1 });
  assert.equal(defaultResult.items.length, 1);
  assert.equal(defaultResult.items[0].title, title);
  let params = requests[0].url.searchParams;
  assert.equal(params.get('keywords'), title);
  assert.equal(params.get('ready'), '1');
  assert.equal(params.get('type'), 'story');
  assert.equal(params.get('censorid'), '10');
  assert.equal(params.get('sort'), null);
  assert.equal(params.get('ppage'), null);

  const limited = await plugin.search({
    query: title,
    page: 1,
    filters: { rating: '103' },
  });
  assert.equal(limited.items.length, 0);
  params = requests[1].url.searchParams;
  assert.equal(params.get('censorid'), '103');
  assert.equal(params.get('sort'), null);

  const explicitAll = await plugin.search({
    query: title,
    page: 2,
    filters: { rating: '10', searchSort: '' },
  });
  assert.equal(explicitAll.items.length, 1);
  params = requests[2].url.searchParams;
  assert.equal(params.get('censorid'), '10');
  assert.equal(params.get('sort'), null);
  assert.equal(params.get('ppage'), '2');

  const mOnly = await plugin.search({
    query: title,
    page: 1,
    filters: { rating: '4', searchSort: 'dateupdate' },
  });
  assert.equal(mOnly.items.length, 1);
  params = requests[3].url.searchParams;
  assert.equal(params.get('censorid'), '4');
  assert.equal(params.get('sort'), 'dateupdate');

  const publishDate = await plugin.search({
    query: title,
    page: 1,
    filters: { searchSort: 'datesubmit' },
  });
  assert.equal(publishDate.items.length, 1);
  params = requests[4].url.searchParams;
  assert.equal(params.get('censorid'), '10');
  assert.equal(params.get('sort'), 'datesubmit');
});

test('FanFiction: optional filter parameters omit zero values and keep browse/search mappings separate', async () => {
  const { plugin, requests } = await fictionFixture(source, {
    '/book/Harry-Potter/': page(),
    '/search/': page(),
  });
  const selected = {
    timeRange: '2',
    language: '37',
    genre: '20',
    genreB: '13',
    status: '2',
    length: '2',
    searchLength: '6',
  };
  await plugin.search({ query: '', page: 1, filters: selected });
  assert.deepEqual(Object.fromEntries(requests[0].url.searchParams), {
    srt: '1',
    t: '2',
    r: '10',
    lan: '37',
    g1: '20',
    g2: '13',
    len: '51',
    s: '2',
  });
  await plugin.search({ query: 'test', page: 1, filters: selected });
  assert.deepEqual(Object.fromEntries(requests[1].url.searchParams), {
    keywords: 'test',
    ready: '1',
    type: 'story',
    words: '6',
    censorid: '10',
    languageid: '37',
    genreid1: '20',
    genreid2: '13',
    statusid: '2',
  });
  const zeroes = Object.fromEntries(
    Object.keys(selected).map(key => [key, '0']),
  );
  await plugin.search({ query: '', page: 1, filters: zeroes });
  assert.deepEqual(Object.fromEntries(requests[2].url.searchParams), {
    srt: '1',
    r: '10',
  });
  await plugin.search({ query: 'test', page: 1, filters: zeroes });
  assert.deepEqual(Object.fromEntries(requests[3].url.searchParams), {
    keywords: 'test',
    ready: '1',
    type: 'story',
    censorid: '10',
  });
});

for (const [environment, MobileURL, MobileParams = URLSearchParams] of [
  [
    'URL.searchParams unavailable',
    class extends URL {
      get searchParams() {
        throw new Error('URL.searchParams is not implemented');
      }
    },
  ],
  [
    'React Native relative URL resolution',
    class extends URL {
      constructor(input, base) {
        // React Native's lightweight URL can concatenate relative input onto
        // the entire base, including its existing path and query string.
        if (base && !/^[a-z][a-z\d+.-]*:/i.test(input)) {
          input = `${String(base).replace(/\/$/, '')}${input.startsWith('/') ? '' : '/'}${input}`;
          base = undefined;
        }
        super(input, base);
      }
    },
  ],
  [
    'URLSearchParams read methods unavailable',
    URL,
    class extends URLSearchParams {
      get() {
        throw new Error('URLSearchParams.get is not implemented');
      }
    },
  ],
  [
    'URLSearchParams cannot parse archive queries starting with &',
    URL,
    class extends URLSearchParams {
      constructor(input) {
        if (typeof input === 'string' && input.startsWith('&')) {
          throw new Error('Unsupported leading empty query parameter');
        }
        super(input);
      }
    },
  ],
]) {
  for (const mode of [
    'search',
    'filtered browse',
    'crossover browse',
    'lowercase fandom',
  ]) {
    test(`FanFiction: ${mode} reaches page 2 and stops at the last page with ${environment}`, async () => {
      const originalURL = globalThis.URL;
      const originalParams = globalThis.URLSearchParams;
      globalThis.URL = MobileURL;
      globalThis.URLSearchParams = MobileParams;
      try {
        const keyword = mode === 'search' ? 'Harry & magic' : '';
        const parameter = keyword ? 'ppage' : 'p';
        const route = keyword
          ? '/search/'
          : mode === 'crossover browse'
            ? '/Naruto-and-Bleach-Crossovers/1402/1758/'
            : mode === 'lowercase fandom'
              ? '/anime/naruto/'
              : '/book/Harry-Potter/';
        const pagerRoute =
          mode === 'crossover browse'
            ? '/Naruto_and_Bleach_Crossovers/1402/1758/'
            : mode === 'lowercase fandom'
              ? '/anime/Naruto/'
              : route;
        const selected = {
          fandoms: keyword ? [] : [route],
          rating: '103',
          language: '37',
          genre: '14',
          sort: '4',
          searchSort: 'dateupdate',
        };
        const { plugin, requests } = await fictionFixture(source, {
          [route]: url => {
            assert.equal(
              url.searchParams.get(keyword ? 'censorid' : 'r'),
              '103',
            );
            assert.equal(
              url.searchParams.get(keyword ? 'languageid' : 'lan'),
              '37',
            );
            assert.equal(
              url.searchParams.get(keyword ? 'genreid1' : 'g1'),
              '14',
            );
            assert.equal(
              url.searchParams.get(keyword ? 'sort' : 'srt'),
              keyword ? 'dateupdate' : '4',
            );
            if (keyword)
              assert.equal(url.searchParams.get('keywords'), keyword);
            const number = Number(url.searchParams.get(parameter) || 1);
            const params = new URLSearchParams(url.searchParams);
            params.set(parameter, String(number < 3 ? number + 1 : 2));
            // Match FanFiction's real query-only search and root-relative
            // archive links, not only simplified ?p=2 examples.
            const href = `${keyword ? '' : pagerRoute}?${keyword ? '' : '&'}${params}`;
            return page(
              card(`/s/${100 + number}/1/`, `Page ${number}`),
              `<a href="${href.replace(/&/g, '&amp;')}">${number < 3 ? 'Next »' : '« Prev'}</a>`,
            );
          },
        });
        for (const number of [1, 2, 3]) {
          const result = await plugin.search({
            query: keyword,
            page: number,
            filters: selected,
          });
          assert.equal(result.items[0].path, `/s/${100 + number}/1/`);
          assert.equal(result.hasNextPage, number < 3, `page ${number}`);
        }
        assert.deepEqual(
          requests.map(({ url }) =>
            Number(url.searchParams.get(parameter) || 1),
          ),
          [1, 2, 3],
        );
      } finally {
        globalThis.URL = originalURL;
        globalThis.URLSearchParams = originalParams;
      }
    });
  }
}

for (const layout of ['desktop', 'mobile']) {
  for (const pagerHost of ['www', 'm']) {
    test(`FanFiction: Mushoku filter loads consecutive ${layout} pages with ${pagerHost} pagination links`, async () => {
      const path = '/anime/Mushoku-Tensei-Jobless-Reincarnation/';
      const { plugin, requests } = await fictionFixture(source, {
        [path]: url => {
          assert.equal(url.searchParams.get('srt'), '1');
          assert.equal(url.searchParams.get('r'), '10');
          const number = Number(url.searchParams.get('p') || 1);
          const storyPath = `/s/${500 + number}/1/Mushoku-Page-${number}`;
          const listing =
            layout === 'desktop'
              ? card(storyPath, `Mushoku page ${number}`).replace(
                  '<div class="z-list">',
                  '<div class="z-list"><a href="/s/9000/8/Another-Story">»</a>',
                )
              : `<div class="bs alto brb"><a class="pull-right" href="/r/${500 + number}/"><img src="/static/fcons/balloon.png">2</a><a href="${storyPath}">Mushoku page ${number}</a> <a href="/s/${500 + number}/8/Mushoku-Page-${number}">»</a> by <a href="/u/1/Author">Author</a><div class="gray">English, chapters: 8</div></div>`;
          const href = `https://${pagerHost}.fanfiction.net${path}?&srt=1&r=10&p=${number < 3 ? number + 1 : 2}`;
          // Mobile listings use #content > .bs; the pager need not have a
          // desktop-specific class or a center wrapper.
          return `<div id="${layout === 'mobile' ? 'content' : 'content_wrapper_inner'}">${listing}<div><a href="${href.replace(/&/g, '&amp;')}">${number < 3 ? 'Next »' : '« Prev'}</a></div></div>`;
        },
      });
      for (const number of [1, 2, 3]) {
        const result = await plugin.search({
          query: '',
          page: number,
          filters: { fandoms: [`https://${pagerHost}.fanfiction.net${path}`] },
        });
        assert.equal(result.items.length, 1);
        assert.equal(result.items[0].title, `Mushoku page ${number}`);
        assert.equal(
          result.items[0].path,
          `/s/${500 + number}/1/Mushoku-Page-${number}`,
        );
        assert.equal(result.hasNextPage, number < 3);
        assert.ok(!result.items[0].cover?.includes('/static/fcons/'));
        if (layout === 'mobile') assert.equal(result.items[0].cover, undefined);
      }
      assert.deepEqual(
        requests.map(({ url }) => Number(url.searchParams.get('p') || 1)),
        [1, 2, 3],
      );
    });
  }
}

test('FanFiction: pagination accepts only valid later pages on the same listing', async () => {
  for (const [href, expected] of [
    ['?p=2', true],
    ['?&srt=1&r=10&p=2', true],
    ['/book/Harry-Potter/?&srt=1&r=10&p=2', true],
    ['https://www.fanfiction.net/book/Harry-Potter/?p=2', true],
    ['//www.fanfiction.net/book/Harry-Potter/?p=2', true],
    ['https://m.fanfiction.net/book/Harry-Potter/?p=2', true],
    ['//m.fanfiction.net/book/Harry-Potter/?p=2', true],
    ['?p=2#top', true],
    ['?p=%32', true],
    ['?p=1', false],
    ['?p=1&p=2', false],
    ['?ppage=2', false],
    ['#?p=2', false],
    ['?p=2.5', false],
    ['?p=Infinity', false],
    ['?p=%', false],
    ['?p=9007199254740992', false],
    ['/anime/Naruto/?p=2', false],
    ['https://evil.test/book/Harry-Potter/?p=2', false],
    ['https://www.fanfiction.net.evil.test/book/Harry-Potter/?p=2', false],
    ['https://user@www.fanfiction.net/book/Harry-Potter/?p=2', false],
    ['//evil.test/book/Harry-Potter/?p=2', false],
    ['javascript:alert(1)?p=2', false],
  ]) {
    const { plugin } = await fictionFixture(source, {
      '/book/Harry-Potter/': page(
        card(),
        `<a href="${href.replace(/&/g, '&amp;')}">Next »</a>`,
      ),
    });
    const result = await plugin.search({ query: '', page: 1 });
    assert.equal(result.hasNextPage, expected, href);
  }
});

test('FanFiction: crossover pager aliases must keep both fandom IDs and the same source', async () => {
  const pair = '/Naruto-and-Bleach-Crossovers/1402/1758/';
  for (const [href, expected] of [
    ['/Naruto_and_Bleach_Crossovers/1402/1758/?p=2', true],
    ['/Canonical_Name_Crossovers/1402/1758/?p=2', true],
    [
      'https://www.fanfiction.net/Naruto_and_Bleach_Crossovers/1402/1758/?p=2',
      true,
    ],
    ['//www.fanfiction.net/Naruto_and_Bleach_Crossovers/1402/1758/?p=2', true],
    ['/Naruto_and_Bleach_Crossovers/1402/9999/?p=2', false],
    ['/Naruto_and_Bleach_Crossovers/1758/1402/?p=2', false],
    ['https://evil.test/Naruto_and_Bleach_Crossovers/1402/1758/?p=2', false],
    ['/Naruto_and_Bleach_Crossovers/1402/1758/?ppage=2', false],
  ]) {
    const { plugin } = await fictionFixture(source, {
      [pair]: page(card(), `<a href="${href}">Next »</a>`),
    });
    const result = await plugin.search({
      query: '',
      page: 1,
      filters: { fandoms: [pair] },
    });
    assert.equal(result.hasNextPage, expected, href);
  }
});

test('FanFiction: selecting a crossover suggestion loads distinct pages through its canonical pager', async () => {
  const pair = '/Naruto-and-Bleach-Crossovers/1402/1758/';
  const { plugin, requests } = await fictionFixture(source, {
    '/crossovers/anime/':
      '<a href="/crossovers/Naruto/1402/">Naruto</a><a href="/crossovers/Bleach/1758/">Bleach</a>',
    '/crossovers/Naruto/1402/': `<a href="${pair}">Bleach</a>`,
    '/crossovers/Bleach/1758/': `<a href="${pair}">Naruto</a>`,
    [pair]: url => {
      const number = Number(url.searchParams.get('p') || 1);
      assert.equal(url.searchParams.get('r'), '103');
      return page(
        card(`/s/${200 + number}/1/`),
        `<a href="/Naruto_and_Bleach_Crossovers/1402/1758/?r=103&amp;p=${number === 1 ? 2 : 1}">Page</a>`,
      );
    },
  });
  const suggestions = await plugin.filterSuggestions({
    kind: 'filter',
    filterKey: 'fandoms',
    query: 'Anime: Naruto & Bleach',
  });
  assert.equal(suggestions.suggestions[0].value, pair);
  const filters = {
    fandoms: [suggestions.suggestions[0].value],
    rating: '103',
  };
  const first = await plugin.search({ query: '', page: 1, filters });
  const second = await plugin.search({ query: '', page: 2, filters });
  assert.equal(first.hasNextPage, true);
  assert.equal(second.hasNextPage, false);
  assert.equal(first.items[0].path, '/s/201/1/');
  assert.equal(second.items[0].path, '/s/202/1/');
  assert.equal(requests.length, 5);
});

test('FanFiction: multi-fandom browsing continues when a crossover has a canonical next-page link', async () => {
  const pair = '/Naruto-and-Bleach-Crossovers/1402/1758/';
  const { plugin } = await fictionFixture(source, {
    '/book/Harry-Potter/': url =>
      page(card(`/s/${300 + Number(url.searchParams.get('p') || 1)}/1/`)),
    [pair]: url => {
      const number = Number(url.searchParams.get('p') || 1);
      return page(
        card(`/s/${400 + number}/1/`),
        `<a href="/Naruto_and_Bleach_Crossovers/1402/1758/?p=${number === 1 ? 2 : 1}">Page</a>`,
      );
    },
  });
  const filters = { fandoms: ['/book/Harry-Potter/', pair] };
  const first = await plugin.search({ query: '', page: 1, filters });
  const second = await plugin.search({ query: '', page: 2, filters });
  assert.equal(first.hasNextPage, true);
  assert.equal(second.hasNextPage, false);
  assert.deepEqual(
    first.items.map(item => item.path),
    ['/s/301/1/', '/s/401/1/'],
  );
  assert.deepEqual(
    second.items.map(item => item.path),
    ['/s/302/1/', '/s/402/1/'],
  );
});

test('FanFiction: category paths normalize case and singular autocomplete prefixes use one index', async () => {
  const { plugin, requests } = await fictionFixture(source, {
    '/book/':
      '<a href="/book/Harry-Potter/">Harry Potter</a><a href="/book/Harry-Potter-and-the-Methods-of-Rationality/">Harry Potter and the Methods of Rationality</a>',
    '/book/Harry-Potter/': page(),
    '/anime/Naruto/': page(),
  });
  const suggestions = await plugin.filterSuggestions({
    kind: 'filter',
    filterKey: 'fandoms',
    query: 'Book: Harry Potter',
  });
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url.pathname, '/book/');
  assert.equal(suggestions.suggestions.length, 2);
  assert.equal(suggestions.suggestions[0].value, '/book/Harry-Potter/');
  assert.equal(suggestions.suggestions[0].label, 'Books: Harry Potter');
  await plugin.search({
    query: '',
    page: 1,
    filters: { fandoms: ['/Anime/Naruto/'] },
  });
  assert.equal(requests[1].url.pathname, '/anime/Naruto/');
  await plugin.search({
    query: '',
    page: 1,
    filters: { fandoms: ['Book: Harry Potter'] },
  });
  assert.equal(requests[2].url.pathname, '/book/Harry-Potter/');
});

test('FanFiction: all category routes normalize without fetching suggestion indexes', async () => {
  const { plugin, requests } = await fictionFixture(source, {});
  for (const route of [
    'anime',
    'book',
    'cartoon',
    'comic',
    'game',
    'misc',
    'play',
    'movie',
    'tv',
  ]) {
    const result = await plugin.filterSuggestions({
      kind: 'filter',
      filterKey: 'fandoms',
      query: `https://www.fanfiction.net/${route.toUpperCase()}/Example/?p=2#top`,
    });
    assert.equal(result.suggestions[0].value, `/${route}/Example/`);
  }
  assert.equal(requests.length, 0);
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
  assert.equal(requests[0].url.searchParams.get('srt'), '1');
  assert.equal(requests[0].url.searchParams.get('r'), '10');
  const result = await plugin.search({
    query: '',
    page: 1,
    filters: { fandoms: ['/anime/Naruto/', '/anime/Bleach/'], length: '9' },
  });
  assert.equal(result.items.length, 1);
  assert.equal(result.hasNextPage, true);
  assert.equal(requests[1].url.searchParams.get('srt'), '1');
  assert.equal(requests[1].url.searchParams.get('r'), '10');
  assert.equal(requests[2].url.searchParams.get('srt'), '1');
  assert.equal(requests[2].url.searchParams.get('r'), '10');
  await plugin.search({
    query: '',
    page: 1,
    filters: {
      fandoms: ['/book/Harry-Potter/'],
      sort: '4',
      rating: '103',
    },
  });
  assert.equal(requests[3].url.pathname, '/book/Harry-Potter/');
  assert.equal(requests[3].url.searchParams.get('srt'), '4');
  assert.equal(requests[3].url.searchParams.get('r'), '103');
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
  assert.equal(
    (await plugin.resolveUrl({ path: chapter, kind: 'chapter' })).url,
    'https://www.fanfiction.net/s/42/2/',
  );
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
    error => /verification/.test(error.message) && error.status === 403,
  );
  await assert.rejects(
    plugin.search({ query: '', page: 1 }),
    error => /HTTP 429/.test(error.message) && error.status === 429,
  );
});

test('FanFiction: challenge headers and titles are detected case-insensitively', async () => {
  const { plugin } = await fictionFixture(source, {
    [chapter]: new Response('<div id="storytext"><p>Hidden</p></div>', {
      status: 200,
      headers: { 'cf-mitigated': 'Challenge' },
    }),
    '/search/': new Response('<title>Please Wait... | Cloudflare</title>', {
      status: 503,
    }),
  });
  const result = await plugin.chapter({ work, path: chapter });
  assert.equal(result.state, 'checkpoint');
  await assert.rejects(
    plugin.search({ query: 'test', page: 1 }),
    error => /verification/.test(error.message) && error.status === 403,
  );
});

test('FanFiction: chapter images keep safe sources and alt text but drop unsafe URLs', async () => {
  const { plugin } = await fictionFixture(source, {
    [chapter]:
      '<div id="storytext"><p>Scene</p><img data-original="/image/7/180/" alt="Map" onerror="bad()"><img src="javascript:bad()" alt="Bad"><img src="//cdn.example/image.png" alt="External"></div>',
  });
  const result = await plugin.chapter({ work, path: chapter });
  assert.match(result.html, /<p>Scene<\/p>/);
  assert.match(
    result.html,
    /<img src="https:\/\/www\.fanfiction\.net\/image\/7\/180\/"[^>]*alt="Map">/,
  );
  assert.match(
    result.html,
    /<img src="https:\/\/cdn\.example\/image\.png"[^>]*alt="External">/,
  );
  assert.doesNotMatch(result.html, /bad|javascript|onerror|data-original/);
});

test('FanFiction: details reports in-progress and unknown status explicitly', async () => {
  const metadata = status =>
    `<div id="profile_top"><b class="xcontrast_txt">Status Story</b>
    <a href="/u/1/Author">Author</a><span class="xgray">Rated: T - English - General - Chapters: 1${
      status ? ` - Status: ${status}` : ''
    }</span></div>`;
  const { plugin } = await fictionFixture(source, {
    '/s/7/1/': metadata('In-Progress'),
    '/s/8/1/': metadata(''),
  });
  assert.equal((await plugin.details({ path: '/s/7/1/' })).status, 'Ongoing');
  assert.equal((await plugin.details({ path: '/s/8/1/' })).status, 'Unknown');
});

test('FanFiction: covers and chapter images retain their distinct lazy-source priorities', async () => {
  const image =
    '<img data-original="/image/7/60/" data-src="/image/8/75/" src="/image/9/75/" alt="Map">';
  const { plugin } = await fictionFixture(source, {
    '/book/Harry-Potter/': page(
      `<div class="z-list"><a class="stitle" href="${work}">Story</a>${image}</div>`,
    ),
    [work]: profile(1).replace('</div>', `${image}</div>`),
    [chapter]: `<div id="storytext">${image}<img data-src="/image/10/180/" src="/placeholder.png"><img src="/image/11/180/"></div>`,
  });
  const listing = await plugin.search({ query: '', page: 1 });
  assert.equal(
    listing.items[0].cover,
    'https://www.fanfiction.net/image/7/180/',
  );
  assert.equal(
    (await plugin.details({ path: work })).cover,
    'https://www.fanfiction.net/image/7/180/',
  );
  const result = await plugin.chapter({ work, path: chapter });
  assert.match(
    result.html,
    /src="https:\/\/www\.fanfiction\.net\/image\/8\/75\/" alt="Map"/,
  );
  assert.match(
    result.html,
    /src="https:\/\/www\.fanfiction\.net\/image\/10\/180\/"/,
  );
  assert.match(
    result.html,
    /src="https:\/\/www\.fanfiction\.net\/image\/11\/180\/"/,
  );
  assert.doesNotMatch(
    result.html,
    /data-src|data-original|placeholder|image\/7\//,
  );
});

test('FanFiction: unrelated xcontrast_2 elements cannot override story metadata', async () => {
  const { plugin } = await fictionFixture(source, {
    [work]: profile(1)
      .replace(
        '<b ',
        '<a class="xcontrast_2">Chapters: 99 - Status: Complete</a><b ',
      )
      .replace('Status: Complete</span>', 'Status: In-Progress</span>'),
  });
  const result = await plugin.details({ path: work });
  assert.equal(result.status, 'Ongoing');
  assert.equal(result.chapters.length, 1);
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
    plugin.search({ query: '', page: 1 }),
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

test('FanFiction: crossover pair suggestions are order-independent and punctuation-normalized', async () => {
  const pair =
    '/Re-Zero-and-Mushoku-Tensei-Jobless-Reincarnation-Crossovers/13033/13713/';
  const emptyCategories = Object.fromEntries(
    ['book', 'cartoon', 'comic', 'game', 'misc', 'play', 'movie', 'tv'].map(
      (route, index) => [
        `/crossovers/${route}/`,
        `<a href="/crossovers/Other-${route}/90${index}/">Other ${route}</a>`,
      ],
    ),
  );
  const { plugin } = await fictionFixture(source, {
    ...emptyCategories,
    '/crossovers/anime/':
      '<a href="/crossovers/Re-Zero/13033/">Re:Zero</a>' +
      '<a href="/crossovers/Mushoku-Tensei-Jobless-Reincarnation/13713/">Mushoku Tensei: Jobless Reincarnation</a>' +
      '<a href="/crossovers/Tensei-Shitara-Ken-Deshita/14574/">Tensei Shitara Ken Deshita</a>',
    '/crossovers/Re-Zero/13033/': `<a href="${pair}">Mushoku Tensei: Jobless Reincarnation</a>`,
    '/crossovers/Mushoku-Tensei-Jobless-Reincarnation/13713/':
      '<a href="/Mushoku-Tensei-Jobless-Reincarnation-Crossovers/13713/0/">All crossovers</a>',
  });
  for (const query of [
    'Re:Zero & Mushoku Tensei',
    'Mushoku Tensei & Re:Zero',
    'Mushoku Tensei + Re:Zero',
    'Re Zero x Mushoku Tensei',
  ]) {
    const result = await plugin.filterSuggestions({
      kind: 'filter',
      filterKey: 'fandoms',
      query,
    });
    assert.deepEqual(
      result.suggestions.map(option => option.value),
      [pair],
      query,
    );
  }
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

test('FanFiction: category ID cache stores successful values but not failed resolutions', async () => {
  let attempt = 0;
  const { plugin, requests } = await fictionFixture(source, {
    '/anime/Naruto/': () =>
      ++attempt === 1
        ? '<p>Missing category</p>'
        : '<script>cid1=1402</script>',
    '/search/': page(),
  });
  const input = {
    query: 'test',
    page: 1,
    filters: { fandoms: ['/anime/Naruto/'] },
  };
  await assert.rejects(plugin.search(input), /category ID/);
  await plugin.search(input);
  await plugin.search(input);
  assert.equal(attempt, 2);
  assert.equal(requests.length, 4);
  assert.ok(
    requests
      .filter(({ url }) => url.pathname === '/search/')
      .every(({ url }) => url.searchParams.get('categoryid') === '1402'),
  );
});

test('FanFiction: a failed multi-fandom browse waits for sibling responses and never returns partial results', async () => {
  const started = Promise.withResolvers();
  const response = Promise.withResolvers();
  const { plugin } = await fictionFixture(source, {
    '/anime/Naruto/': new Response('Unavailable', { status: 503 }),
    '/anime/Bleach/': () => {
      started.resolve();
      return response.promise;
    },
  });
  let finished = false;
  const pending = plugin.search({
    query: '',
    page: 1,
    filters: { fandoms: ['/anime/Naruto/', '/anime/Bleach/'] },
  });
  pending.then(
    () => {
      finished = true;
    },
    () => {
      finished = true;
    },
  );
  const rejection = assert.rejects(pending, /HTTP 503/);
  await started.promise;
  try {
    await setImmediate();
    assert.equal(finished, false);
  } finally {
    response.resolve(page());
    await rejection;
  }
});

test('FanFiction: shared source URL validation rejects unsafe URLs and accepts official hosts', async () => {
  const { plugin, requests } = await fictionFixture(source, {
    '/book/Harry-Potter/': page(
      card('https://evil.test/s/98/1/') +
        card('https://user:password@www.fanfiction.net/s/97/1/') +
        card('ftp://www.fanfiction.net/s/96/1/') +
        card('https://m.fanfiction.net/s/42/1/'),
    ),
  });
  for (const path of [
    'https://www.fanfiction.net.evil.test/s/42/1/',
    'https://user:password@www.fanfiction.net/s/42/1/',
    'ftp://www.fanfiction.net/s/42/1/',
    '/s/42/9007199254740992/',
  ]) {
    await assert.rejects(plugin.details({ path }), /invalid story/);
    await assert.rejects(
      plugin.resolveUrl({ path, kind: 'chapter' }),
      /invalid story/,
    );
  }
  for (const host of [
    'fanfiction.net',
    'www.fanfiction.net',
    'm.fanfiction.net',
  ]) {
    const path = `https://${host}/s/42/1/`;
    assert.equal((await plugin.resolveUrl({ path, kind: 'work' })).url, path);
  }
  assert.equal(requests.length, 0);
  const result = await plugin.search({ query: '', page: 1 });
  assert.deepEqual(
    result.items.map(item => item.path),
    ['https://m.fanfiction.net/s/42/1/'],
  );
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
  await assert.rejects(
    plugin.resolveUrl({ path: 'https://evil.test/s/42/1/', kind: 'work' }),
    /invalid story/,
  );
  await assert.rejects(
    plugin.details({ path: 'http://[malformed' }),
    /invalid story/,
  );
  assert.equal(requests.length, 0);
});
