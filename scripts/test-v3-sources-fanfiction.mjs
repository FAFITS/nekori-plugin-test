import assert from 'node:assert/strict';
import test from 'node:test';

import { fixture, latest, popular } from './v3-source-fixture.mjs';

const CATEGORY_ROUTES = {
  anime: 'Anime',
  book: 'Books',
  cartoon: 'Cartoons',
  comic: 'Comics',
  game: 'Games',
  misc: 'Misc',
  play: 'Plays',
  movie: 'Movies',
  tv: 'TV',
};

const categoryBody = route =>
  `<a href="/${route}/${CATEGORY_ROUTES[route]}-Example/">${CATEGORY_ROUTES[route]} Example</a>`;

test('FanFiction: filters, catalog, search, details and chapter content', async () => {
  const listPage =
    '<div class="z-list"><a class="stitle" href="/s/123/Title">My Story</a>' +
    '<img class="cimage lazy" data-original="/image/123/75/"></div>' +
    '<div class="z-list"><a class="stitle" href="https://www.fanfiction.net/s/456/One-Shot">One Shot</a>' +
    '<img src="https://img.test/d_60_90.jpg"></div>';
  const { plugin, requests } = await fixture(
    'english/FanFiction',
    'fanfiction.net',
    [popular, latest],
    {
      '/book/Harry-Potter/': (url, init) => {
        assert.equal(
          new globalThis.Headers(init.headers).has('user-agent'),
          false,
        );
        const params = url.searchParams;
        if (params.get('p') === '2') {
          assert.deepEqual(Object.fromEntries(params), {
            srt: '3',
            t: '2',
            r: '10',
            lan: '1',
            g1: '2',
            g2: '6',
            len: '5',
            s: '2',
            p: '2',
          });
        } else {
          assert.equal(params.get('srt'), '1');
          assert.equal(params.get('r'), '103');
          assert.equal(params.has('p'), false);
        }
        return listPage;
      },
      '/anime/Naruto/': url => {
        assert.deepEqual(Object.fromEntries(url.searchParams), {
          srt: '3',
          t: '2',
          r: '10',
          lan: '1',
          g1: '2',
          g2: '6',
          len: '5',
          s: '2',
          p: '2',
        });
        return listPage;
      },
      '/search/': url => {
        const params = url.searchParams;
        assert.equal(params.get('keywords'), 'Test story');
        assert.equal(params.get('ready'), '1');
        assert.equal(params.get('type'), 'story');
        if (params.get('ppage') === '2') {
          assert.equal(params.has('srt'), false);
          assert.equal(params.has('r'), false);
        } else {
          assert.equal(params.has('ppage'), false);
          assert.equal(params.get('srt'), '3');
          assert.equal(params.get('r'), '10');
        }
        return listPage;
      },
      '/s/123/Title': `<div id="profile_top">
        <b class="xcontrast_0">My Story</b>
        <a href="/u/42/Author">Author</a>
        <div class="xcontrast_txt">Summary text</div>
        <img class="cimage lazy" data-original="/image/123/60/">
        <span data-xutime="1700000000"></span>
        <span data-xutime="1700100000"></span>
        <span class="xgroups">Category - Adventure/Romance - Status: Complete</span>
      </div>
      <select id="chap_select">
        <option value="1">One</option>
        <option value="2">Two</option>
      </select>`,
      '/s/456/One-Shot': `<div id="profile_top">
        <b class="xcontrast_0">Solo</b>
        <a href="/u/9/Writer">Writer</a>
        <div class="xcontrast_txt">Solo summary</div>
        <span data-xutime="1700200000"></span>
        <span class="xgroups">General - Status: In-Progress</span>
      </div>`,
      '/s/123/1/':
        '<div id="storytext"><p>Story</p><script>bad()</script><style>.x{}</style></div><div id="other">Ignore</div>',
    },
  );

  assert.equal(plugin.metadata.id, 'fanfiction.net');
  assert.equal(plugin.metadata.name, 'FanFiction.Net');
  assert.equal(plugin.metadata.version, '1.0.6');
  assert.equal(plugin.metadata.contentWarning, 0);
  assert.deepEqual(plugin.metadata.assets, { icon: 'icon.png' });

  const { definitions, values } = await plugin.filters();
  assert.deepEqual(
    definitions.map(item => item.key),
    [
      'fandoms',
      'sort',
      'timeRange',
      'rating',
      'language',
      'genre',
      'genreB',
      'length',
      'status',
    ],
  );
  assert.deepEqual(values, {
    fandoms: [],
    sort: '1',
    timeRange: '0',
    rating: '103',
    language: '0',
    genre: '0',
    genreB: '0',
    length: '0',
    status: '0',
  });

  const expectedItems = [
    {
      title: 'My Story',
      path: '/s/123/Title',
      cover: 'https://www.fanfiction.net/image/123/180/',
    },
    { title: 'One Shot', path: '/s/456/One-Shot' },
  ];
  const first = await plugin.homepageAction({ action: popular, page: 1 });
  assert.deepEqual(first.items, expectedItems);
  assert.equal(first.hasNextPage, true);
  const latestPage = await plugin.homepageAction({
    action: latest,
    page: 1,
    filters: { sort: '3' },
  });
  assert.deepEqual(latestPage.items, expectedItems);
  const filtered = await plugin.homepageAction({
    action: popular,
    page: 2,
    filters: {
      fandoms: ['/anime/Naruto/'],
      sort: '3',
      timeRange: '2',
      rating: '10',
      language: '1',
      genre: '2',
      genreB: '6',
      length: '5',
      status: '2',
    },
  });
  assert.equal(filtered.items[0].path, '/s/123/Title');

  const searched = await plugin.search({
    query: ' Test story ',
    page: 2,
  });
  assert.deepEqual(searched.items, expectedItems);
  await plugin.search({
    query: 'Test story',
    page: 1,
    filters: { sort: '3', rating: '10' },
  });

  const work = await plugin.details({ path: 's/123/Title' });
  assert.equal(work.path, '/s/123/Title');
  assert.equal(work.title, 'My Story');
  assert.deepEqual(work.authors, ['Author']);
  assert.equal(work.summary, 'Summary text');
  assert.equal(work.cover, 'https://www.fanfiction.net/image/123/180/');
  assert.equal(work.status, 'Completed');
  assert.deepEqual(work.genres, ['Adventure', 'Romance']);
  assert.equal(work.layout, 'flat');
  assert.deepEqual(work.chapters, [
    { title: 'One', path: '/s/123/1/', number: 1 },
    {
      title: 'Two',
      path: '/s/123/2/',
      number: 2,
      releasedAt: new Date(1700100000 * 1000).toISOString(),
    },
  ]);

  const solo = await plugin.details({ path: '/s/456/One-Shot' });
  assert.equal(solo.title, 'Solo');
  assert.equal(solo.status, 'Ongoing');
  assert.deepEqual(solo.chapters, [
    {
      title: 'Solo',
      path: '/s/456/1/',
      number: 1,
      releasedAt: new Date(1700200000 * 1000).toISOString(),
    },
  ]);

  const chapter = await plugin.chapter({
    work: '/s/123/Title',
    path: '/s/123/1/',
  });
  assert.equal(chapter.state, 'ready');
  assert.equal(chapter.contentType, 'novel');
  assert.equal(chapter.html, '<p>Story</p>');
  assert.deepEqual(
    await plugin.resolveUrl({ path: 's/123/1/', kind: 'chapter' }),
    { url: 'https://www.fanfiction.net/s/123/1/' },
  );
  assert.ok(requests.length >= 6);
});

test('FanFiction: fandom autocomplete categories, crossovers, pairs and cache', async () => {
  const routes = {};
  for (const route of Object.keys(CATEGORY_ROUTES))
    routes[`/${route}/`] = categoryBody(route);
  routes['/anime/'] =
    '<a href="/anime/Naruto/">Naruto</a><a href="/anime/Bleach/">Bleach</a><a href="https://other.test/anime/X/">X</a>';

  for (const route of Object.keys(CATEGORY_ROUTES))
    routes[`/crossovers/${route}/`] =
      `<a href="/crossovers/${route}/1/">${CATEGORY_ROUTES[route]} One</a>`;
  routes['/crossovers/anime/'] =
    '<a href="/crossovers/anime/10/">Naruto</a><a href="/crossovers/anime/11/">Bleach</a>';
  routes['/crossovers/anime/10/'] =
    '<a href="/Naruto-Crossovers/10/0/">All</a><a href="/Naruto-Crossovers/10/11/">Bleach</a>';
  routes['/crossovers/anime/11/'] =
    '<a href="/Bleach-Crossovers/11/10/">Naruto</a><a href="/Bleach-Crossovers/11/0/">All</a>';

  const { plugin, requests } = await fixture(
    'english/FanFiction',
    'fanfiction.net',
    [popular, latest],
    routes,
  );

  const first = await plugin.filterSuggestions({
    filterKey: 'fandoms',
    query: 'Anime: Naruto',
  });
  assert.deepEqual(first.suggestions, [
    { label: 'Anime: Naruto', value: '/anime/Naruto/' },
  ]);
  assert.equal(requests.length, 9);
  assert.deepEqual(
    new Set(requests.map(url => url.pathname)),
    new Set(Object.keys(CATEGORY_ROUTES).map(route => `/${route}/`)),
  );

  const cached = await plugin.filterSuggestions({
    filterKey: 'fandoms',
    query: 'Bleach',
  });
  assert.deepEqual(cached.suggestions, [
    { label: 'Anime: Bleach', value: '/anime/Bleach/' },
  ]);
  assert.equal(requests.length, 9);

  const direct = await plugin.filterSuggestions({
    filterKey: 'fandoms',
    query: '/book/Harry-Potter',
  });
  assert.deepEqual(direct.suggestions, [
    { label: '/book/Harry-Potter', value: '/book/Harry-Potter/' },
  ]);
  assert.equal(requests.length, 9);

  const crossover = await plugin.filterSuggestions({
    filterKey: 'fandoms',
    query: 'Naruto & Bleach',
  });
  assert.deepEqual(crossover.suggestions, [
    { label: 'Anime: Naruto & Bleach', value: '/Naruto-Crossovers/10/11/' },
  ]);
  assert.equal(requests.length, 20);
  const crossoverCached = await plugin.filterSuggestions({
    filterKey: 'fandoms',
    query: 'Naruto & Bleach',
  });
  assert.deepEqual(crossoverCached.suggestions, crossover.suggestions);
  assert.equal(requests.length, 20);
});

test('FanFiction: failed suggestion pages are retried on the next query', async () => {
  let failing = true;
  const routes = {};
  for (const route of Object.keys(CATEGORY_ROUTES)) {
    routes[`/${route}/`] = () =>
      failing
        ? new globalThis.Response('down', { status: 503 })
        : categoryBody(route);
  }
  const { plugin, requests } = await fixture(
    'english/FanFiction',
    'fanfiction.net',
    [popular, latest],
    routes,
  );
  await assert.rejects(
    plugin.filterSuggestions({ filterKey: 'fandoms', query: 'Anime' }),
    /Cloudflare/i,
  );
  assert.equal(requests.length, 9);
  failing = false;
  const result = await plugin.filterSuggestions({
    filterKey: 'fandoms',
    query: 'Anime',
  });
  assert.deepEqual(result.suggestions, [
    { label: 'Anime: Anime Example', value: '/anime/Anime-Example/' },
  ]);
  assert.equal(requests.length, 18);
});
