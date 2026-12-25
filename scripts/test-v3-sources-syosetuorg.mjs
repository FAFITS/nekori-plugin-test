import assert from 'node:assert/strict';
import test from 'node:test';

import { fixture, latest, popular } from './v3-source-fixture.mjs';

const card = (href, title) =>
  `<div class="section3"><div class="blo_title_base"><a href="${href}">${title}</a></div></div>`;

const LIST_HTML =
  card(
    '/novel/101/',
    'First <span class="date">2024/01/01</span><span class="search_novel_order">1</span>',
  ) +
  card('/novel/101/', 'Duplicate') +
  '<div class="section3"><a class="search_novel_title" href="https://h.syosetu.org/novel/202/">Second</a></div>';

const LIST_ITEMS = [
  { title: 'First', path: '/novel/101/' },
  { title: 'Second', path: '/r18/novel/202/' },
];

const cookieModule = writes => ({
  async set(url, cookie, useWebKit) {
    writes.push({ url, cookie, useWebKit });
    return true;
  },
  async get() {
    return {};
  },
  async setFromResponse() {
    return true;
  },
});

const DETAIL_HTML = `<html><head>
  <meta property="og:image" content="//img.test/cover.png">
</head><body><div id="maind">
  <div class="ss">
    <h1 itemprop="name">Novel Title</h1>
    <span itemprop="author"><a itemprop="name" href="/user/1">Author Name</a></span>
    <span itemprop="genre"><a href="?mode=search&genre=1">異世界</a><a href="?mode=search&genre=2">連載中</a></span>
  </div>
  <div class="ss"><p>Summary first<br>Second line</p></div>
  <section class="episode-list"><ul>
    <li class="episode-list__chapter"><span class="episode-list__chapter-title">Volume One</span></li>
    <li><a class="episode-list__link" href="/novel/123/1.html"><span class="episode-list__title">Prologue</span><time datetime="2024/01/02"></time></a></li>
    <li><a class="episode-list__link" href="2.html"><span class="episode-list__title">Second</span><time datetime="2024-01-03"></time></a></li>
  </ul></section>
</div></body></html>`;

const ONESHOT_HTML = `<div id="maind">
  <div class="ss">
    <h1 itemprop="name">One Shot</h1>
    <span itemprop="author"><span itemprop="name">Solo Author</span></span>
    <span itemprop="genre"><a href="?mode=search&genre=1">短編</a></span>
  </div>
  <div id="honbun"><p>Single body</p></div>
</div>`;

test('SyosetuOrg: metadata, settings, filters, listing modes, pagination and proxy', async () => {
  const cookieWrites = [];
  const searchHeaders = [];
  const { plugin, requests } = await fixture(
    'japanese/SyosetuOrg',
    'syosetu.org',
    [popular, latest],
    {
      '/search/': (url, init) => {
        searchHeaders.push(new globalThis.Headers(init.headers));
        const page = Number(url.searchParams.get('page'));
        if (page === 3) {
          return (
            LIST_HTML +
            '<div class="paging"><strong>2</strong><a href="?page=2">2</a></div>'
          );
        }
        return (
          LIST_HTML +
          (page > 1
            ? `<div class="paging"><strong>${page}</strong><a href="?page=${page - 1}">Prev</a><a href="?page=${page + 1}">Next</a></div>`
            : '')
        );
      },
      '/': url => {
        if (
          url.searchParams.get('mode') === 'rank' ||
          url.searchParams.size === 0
        ) {
          return LIST_HTML;
        }
        assert.fail('Unexpected root request: ' + url);
      },
      '/proxy': url => {
        assert.equal(
          url.searchParams.get('url'),
          'https://syosetu.org/search/?mode=search&type=28&search_type=0&page=1&word=Proxy',
        );
        return LIST_HTML;
      },
    },
    { '@nekori/cookie': cookieModule(cookieWrites) },
  );

  assert.equal(plugin.metadata.version, '1.0.2');
  assert.equal(plugin.metadata.name, 'Hameln (ハーメルン)');
  assert.equal(plugin.metadata.baseUrl, 'https://syosetu.org');
  assert.equal(plugin.metadata.contentWarning, 2);
  assert.deepEqual(plugin.metadata.hostPermissions, [
    'https://h.syosetu.org/*',
  ]);
  assert.deepEqual(plugin.metadata.assets, {
    icon: 'icon.svg',
    customCSS: 'style.css',
    customJS: 'reader.js',
  });
  assert.equal(
    plugin.metadata.imageRequestInit.headers.Referer,
    'https://syosetu.org/',
  );

  const settings = await plugin.settings();
  assert.deepEqual(
    settings.definitions.map(item => item.key),
    [
      'syosetuOrgProxyUrl',
      'syosetuOrgCookie',
      'syosetuOrgAllowR18',
      'syosetuOrgIncludeAuthorNotes',
      'syosetuOrgFetchStatus',
      'syosetuOrgRequestDelay',
    ],
  );
  assert.deepEqual(settings.values, {
    syosetuOrgProxyUrl: '',
    syosetuOrgCookie: '',
    syosetuOrgAllowR18: true,
    syosetuOrgIncludeAuthorNotes: true,
    syosetuOrgFetchStatus: false,
    syosetuOrgRequestDelay: '1000',
  });
  const delaySetting = settings.definitions.find(
    item => item.key === 'syosetuOrgRequestDelay',
  );
  assert.equal(delaySetting?.type, 'picker');
  assert.deepEqual(
    delaySetting?.options?.map(option => option.value),
    ['0', '500', '1000', '1500', '2500'],
  );

  const filters = await plugin.filters();
  assert.deepEqual(
    filters.definitions.map(item => item.key),
    ['keyword', 'browse', 'gensaku', 'customGensaku'],
  );
  assert.deepEqual(filters.values, {
    keyword: '',
    browse: 'popular',
    gensaku: '',
    customGensaku: '',
  });

  await plugin.settingSet({
    storageKey: 'syosetuOrgRequestDelay',
    value: '0',
  });

  const popularPage = await plugin.homepageAction({
    action: popular,
    page: 1,
  });
  assert.deepEqual(popularPage.items, LIST_ITEMS);
  assert.equal(popularPage.hasNextPage, true);
  assert.equal(requests.at(-1)?.pathname, '/search/');
  assert.deepEqual(Object.fromEntries(requests.at(-1).searchParams), {
    mode: 'search',
    type: '28',
    search_type: '0',
    page: '1',
  });

  const latestPage = await plugin.homepageAction({
    action: latest,
    page: 1,
  });
  assert.deepEqual(latestPage.items, LIST_ITEMS);
  assert.equal(requests.at(-1)?.searchParams.get('type'), '0');

  const searchPage2 = await plugin.search({
    query: ' Keyword One ',
    page: 2,
    filters: {
      keyword: 'Fallback',
      browse: 'latest',
      gensaku: '原作：オリジナル',
      customGensaku: '',
    },
  });
  assert.deepEqual(searchPage2.items, LIST_ITEMS);
  assert.equal(searchPage2.hasNextPage, true);
  assert.deepEqual(Object.fromEntries(requests.at(-1).searchParams), {
    mode: 'search',
    type: '0',
    search_type: '0',
    page: '2',
    word: 'Keyword One',
    gensaku: '原作：オリジナル',
  });

  const customGensaku = await plugin.search({
    query: '',
    page: 1,
    filters: {
      keyword: '',
      browse: 'popular',
      gensaku: '原作：オリジナル',
      customGensaku: '東方Project',
    },
  });
  assert.equal(customGensaku.items.length, 2);
  assert.equal(
    requests.at(-1)?.searchParams.get('gensaku'),
    '原作：東方Project',
  );
  assert.equal(requests.at(-1)?.searchParams.has('word'), false);

  await plugin.search({
    query: '',
    page: 1,
    filters: {
      keyword: 'Filter Keyword',
      browse: 'popular',
      gensaku: '',
      customGensaku: '',
    },
  });
  assert.equal(requests.at(-1)?.searchParams.get('word'), 'Filter Keyword');

  const stalePage = await plugin.search({
    query: '',
    page: 3,
    filters: {
      keyword: '',
      browse: 'popular',
      gensaku: '',
      customGensaku: '',
    },
  });
  assert.deepEqual(stalePage, { items: [], hasNextPage: false });

  const rank = await plugin.search({
    query: '',
    page: 1,
    filters: {
      keyword: '',
      browse: 'rank',
      gensaku: '',
      customGensaku: '',
    },
  });
  assert.deepEqual(rank.items, LIST_ITEMS);
  assert.equal(rank.hasNextPage, false);
  assert.equal(requests.at(-1)?.pathname, '/');
  assert.equal(requests.at(-1)?.searchParams.get('mode'), 'rank');

  const requestCount = requests.length;
  assert.deepEqual(
    await plugin.search({
      query: '',
      page: 2,
      filters: {
        keyword: '',
        browse: 'rank',
        gensaku: '',
        customGensaku: '',
      },
    }),
    { items: [], hasNextPage: false },
  );
  assert.equal(requests.length, requestCount);

  const top = await plugin.search({
    query: '',
    page: 1,
    filters: {
      keyword: '',
      browse: 'top',
      gensaku: '',
      customGensaku: '',
    },
  });
  assert.deepEqual(top.items, LIST_ITEMS);
  assert.equal(top.hasNextPage, false);
  assert.equal(requests.at(-1)?.pathname, '/');
  assert.equal(requests.at(-1)?.searchParams.size, 0);

  await plugin.settingSet({
    storageKey: 'syosetuOrgProxyUrl',
    value: 'https://proxy.test/proxy?url={encodedUrl}',
  });
  await plugin.search({ query: 'Proxy', page: 1 });
  assert.equal(requests.at(-1)?.origin, 'https://proxy.test');
  assert.equal(requests.at(-1)?.pathname, '/proxy');

  await plugin.settingSet({
    storageKey: 'syosetuOrgProxyUrl',
    value: 'https://mirror.test/',
  });
  await plugin.search({ query: 'Mirror', page: 1 });
  assert.equal(requests.at(-1)?.origin, 'https://mirror.test');
  assert.equal(requests.at(-1)?.pathname, '/search/');

  for (const headers of searchHeaders) {
    assert.equal(headers.get('cookie'), 'over18=off');
    assert.equal(headers.get('referer'), 'https://syosetu.org/');
    assert.match(headers.get('accept-language') || '', /^ja/);
  }
  assert.ok(
    cookieWrites.some(
      write =>
        write.url === 'https://syosetu.org' &&
        write.cookie.name === 'over18' &&
        write.cookie.value === 'off' &&
        write.cookie.domain === '.syosetu.org',
    ),
  );
});

test('SyosetuOrg: details, fetch status, oneshot and legacy paths', async () => {
  const cookieWrites = [];
  let statusRequests = 0;
  const { plugin, requests } = await fixture(
    'japanese/SyosetuOrg',
    'syosetu.org',
    [popular, latest],
    {
      '/novel/123/': DETAIL_HTML,
      '/novel/900/': ONESHOT_HTML,
      '/': (url, init) => {
        statusRequests++;
        assert.equal(url.searchParams.get('mode'), 'ss_detail');
        assert.equal(url.searchParams.get('nid'), '123');
        assert.equal(
          new globalThis.Headers(init.headers).get('referer'),
          'https://syosetu.org/novel/123/',
        );
        return '<table><tr><th>話数</th><td>25話 完結</td></tr></table>';
      },
    },
    { '@nekori/cookie': cookieModule(cookieWrites) },
  );
  await plugin.settingSet({
    storageKey: 'syosetuOrgRequestDelay',
    value: '0',
  });

  const details = await plugin.details({
    path: 'https://novel.syosetu.org/123/index.html',
  });
  assert.equal(statusRequests, 0);
  assert.equal(details.layout, 'flat');
  assert.equal(details.path, '/novel/123/');
  assert.equal(details.title, 'Novel Title');
  assert.deepEqual(details.authors, ['Author Name']);
  assert.equal(details.cover, 'https://img.test/cover.png');
  assert.equal(details.summary, 'Summary first\nSecond line');
  assert.deepEqual(details.genres, ['異世界', '連載中']);
  assert.equal(details.status, 'Ongoing');
  assert.deepEqual(details.chapters, [
    {
      title: 'Prologue',
      path: '/novel/123/1.html',
      number: 1,
      releasedAt: '2024-01-02T00:00:00.000Z',
    },
    {
      title: 'Second',
      path: '/novel/123/2.html',
      number: 2,
      releasedAt: '2024-01-03T00:00:00.000Z',
    },
  ]);

  const oneshot = await plugin.details({ path: '/novel/900/' });
  assert.equal(oneshot.path, '/novel/900/');
  assert.equal(oneshot.title, 'One Shot');
  assert.equal(oneshot.status, 'Completed');
  assert.deepEqual(oneshot.chapters, [
    { title: 'One Shot', path: '/novel/900/', number: 1 },
  ]);
  const oneshotChapter = await plugin.chapter({
    work: '/novel/900/',
    path: '/novel/900/',
  });
  assert.equal(oneshotChapter.state, 'ready');
  assert.match(oneshotChapter.html, /Single body/);

  await plugin.settingSet({
    storageKey: 'syosetuOrgFetchStatus',
    value: true,
  });
  const withStatus = await plugin.details({ path: '123' });
  assert.equal(statusRequests, 1);
  assert.equal(withStatus.status, 'Completed');
  assert.equal(withStatus.path, '/novel/123/');
  assert.ok(
    requests.some(
      url =>
        url.pathname === '/' && url.searchParams.get('mode') === 'ss_detail',
    ),
  );

  await assert.rejects(
    plugin.details({ path: 'not-a-novel' }),
    /Invalid Hameln novel path/,
  );

  assert.deepEqual(
    await plugin.resolveUrl({
      path: 'https://novel.syosetu.org/123/4.html',
      kind: 'chapter',
    }),
    { url: 'https://syosetu.org/novel/123/4.html' },
  );
  assert.deepEqual(
    await plugin.resolveUrl({
      path: 'https://h.syosetu.org/novel/456/1.html',
      kind: 'chapter',
    }),
    { url: 'https://h.syosetu.org/novel/456/1.html' },
  );
  assert.deepEqual(
    await plugin.resolveUrl({
      path: 'https://syosetu.org/?mode=ss_detail&nid=321',
      kind: 'work',
    }),
    { url: 'https://syosetu.org/novel/321/' },
  );
  assert.deepEqual(
    await plugin.resolveUrl({
      path: '/novel/123/4.html',
      kind: 'work',
    }),
    { url: 'https://syosetu.org/novel/123/' },
  );
  assert.deepEqual(
    await plugin.resolveUrl({
      path: 'https://example.test/custom',
      kind: 'work',
    }),
    { url: 'https://example.test/custom' },
  );
});

test('SyosetuOrg: R18 fallback, custom cookie and age-cookie header', async () => {
  const cookieWrites = [];
  const requestHeaders = [];
  let lastSearchHeaders;
  const { plugin, requests } = await fixture(
    'japanese/SyosetuOrg',
    'syosetu.org',
    [popular, latest],
    {
      '/novel/123/': (url, init) => {
        requestHeaders.push({
          hostname: url.hostname,
          headers: new globalThis.Headers(init.headers),
        });
        if (url.hostname === 'h.syosetu.org') {
          return `<div id="maind"><div class="ss">
            <h1 itemprop="name">R18 Novel</h1>
            <span itemprop="author"><a itemprop="name">R18 Author</a></span>
            <span itemprop="genre"><a href="?mode=search">完結</a></span>
          </div>
          <section class="episode-list"><ul>
            <li><a class="episode-list__link" href="/novel/123/1.html">Episode</a></li>
          </ul></section></div>`;
        }
        return '<html><head><title>R18閲覧確認ページ</title></head><body>あなたは18歳以上ですか</body></html>';
      },
      '/search/': (url, init) => {
        lastSearchHeaders = new globalThis.Headers(init.headers);
        return LIST_HTML;
      },
    },
    { '@nekori/cookie': cookieModule(cookieWrites) },
  );
  await plugin.settingSet({
    storageKey: 'syosetuOrgRequestDelay',
    value: '0',
  });

  const details = await plugin.details({ path: '/novel/123/' });
  assert.equal(details.path, '/r18/novel/123/');
  assert.equal(details.title, 'R18 Novel');
  assert.deepEqual(details.authors, ['R18 Author']);
  assert.equal(details.status, 'Completed');
  assert.deepEqual(
    details.chapters.map(chapter => chapter.path),
    ['/r18/novel/123/1.html'],
  );
  assert.equal(requests[0]?.origin, 'https://syosetu.org');
  assert.equal(requests[1]?.origin, 'https://h.syosetu.org');
  assert.equal(requestHeaders[0]?.hostname, 'syosetu.org');
  assert.equal(requestHeaders[0]?.headers.get('cookie'), 'over18=off');
  assert.equal(
    requestHeaders[0]?.headers.get('referer'),
    'https://syosetu.org/',
  );
  assert.equal(requestHeaders[1]?.hostname, 'h.syosetu.org');
  assert.equal(requestHeaders[1]?.headers.get('cookie'), 'over18=off');
  assert.equal(
    requestHeaders[1]?.headers.get('referer'),
    'https://h.syosetu.org/',
  );
  assert.ok(cookieWrites.some(write => write.url === 'https://h.syosetu.org'));

  await plugin.settingSet({
    storageKey: 'syosetuOrgAllowR18',
    value: false,
  });
  await plugin.settingSet({
    storageKey: 'syosetuOrgCookie',
    value: 'Cookie: cf_clearance=abc;\n autologin=user',
  });
  const writesBefore = cookieWrites.length;
  await plugin.search({ query: '', page: 1 });
  assert.equal(
    lastSearchHeaders?.get('cookie'),
    'cf_clearance=abc; autologin=user',
  );
  assert.equal(cookieWrites.length, writesBefore);

  await plugin.settingSet({
    storageKey: 'syosetuOrgAllowR18',
    value: true,
  });
  await plugin.search({ query: '', page: 1 });
  assert.equal(
    lastSearchHeaders?.get('cookie'),
    'over18=off; cf_clearance=abc; autologin=user',
  );
  assert.ok(cookieWrites.length > writesBefore);
});

test('SyosetuOrg: chapter cleanup, author notes, images and content types', async () => {
  const cookieWrites = [];
  const chapterHtml = `<div id="maind">
    <div id="pagetitle"><span style="font-size:120%">Ep<br>Title</span></div>
    <div id="maegaki"><br>Before note<br>More note<br></div>
    <div id="honbun">
      <p>Body text</p>
      <script>bad()</script>
      <style>.x{}</style>
      <p class="novelnavi">nav ignore</p>
      <a name="img" href="//h.syosetu.org/img/user/a.png" alt="Pic">caption</a>
      <img src="/img/user/b.png">
    </div>
    <div id="atogaki"><br>After note<br></div>
  </div>`;
  const { plugin, requests } = await fixture(
    'japanese/SyosetuOrg',
    'syosetu.org',
    [popular, latest],
    {
      '/novel/100/1.html': (url, init) => {
        assert.equal(
          new globalThis.Headers(init.headers).get('referer'),
          'https://syosetu.org/novel/100/',
        );
        return chapterHtml;
      },
      '/novel/200/1.html':
        '<div id="maind"><div id="honbun"><img src="http://syosetu.org/img/user/c.png"></div></div>',
      '/novel/300/1.html': '<div id="maind"><div id="honbun"></div></div>',
      '/novel/400/1.html': '<div id="maind"></div>',
    },
    { '@nekori/cookie': cookieModule(cookieWrites) },
  );
  await plugin.settingSet({
    storageKey: 'syosetuOrgRequestDelay',
    value: '0',
  });

  const full = await plugin.chapter({
    work: '/novel/100/',
    path: '/novel/100/1.html',
  });
  assert.equal(full.state, 'ready');
  assert.equal(full.contentType, 'novel');
  assert.match(full.html, /<h1>Ep — Title<\/h1>/);
  assert.match(
    full.html,
    /<div class="hameln-maegaki">Before note<br>More note<\/div><hr \/>/,
  );
  assert.match(full.html, /<div class="hameln-atogaki">After note<\/div>/);
  assert.match(
    full.html,
    /<img src="https:\/\/img\.syosetu\.org\/img\/user\/a\.png" alt="Pic">/,
  );
  assert.match(
    full.html,
    /<img src="https:\/\/img\.syosetu\.org\/img\/user\/b\.png">/,
  );
  assert.doesNotMatch(full.html, /bad\(\)|\.x\{|nav ignore/);
  const chapterRequest = requests.find(
    url => url.pathname === '/novel/100/1.html',
  );
  assert.equal(chapterRequest?.origin, 'https://syosetu.org');

  await plugin.settingSet({
    storageKey: 'syosetuOrgIncludeAuthorNotes',
    value: false,
  });
  const noNotes = await plugin.chapter({
    work: '/novel/100/',
    path: '/novel/100/1.html',
  });
  assert.equal(noNotes.state, 'ready');
  assert.equal(noNotes.contentType, 'novel');
  assert.match(noNotes.html, /Body text/);
  assert.doesNotMatch(noNotes.html, /Before note|After note|hameln-maegaki/);

  const imageOnly = await plugin.chapter({
    work: '/novel/200/',
    path: '/novel/200/1.html',
  });
  assert.equal(imageOnly.state, 'ready');
  assert.equal(imageOnly.contentType, 'novel');
  assert.match(
    imageOnly.html,
    /src="https:\/\/img\.syosetu\.org\/img\/user\/c\.png"/,
  );

  await assert.rejects(
    plugin.chapter({ work: '/novel/300/', path: '/novel/300/1.html' }),
    /content was empty/,
  );
  await assert.rejects(
    plugin.chapter({ work: '/novel/400/', path: '/novel/400/1.html' }),
    /#honbun.*not found/,
  );
  await assert.rejects(
    plugin.chapter({ work: '/novel/500/', path: 'not-a-chapter' }),
    /Invalid Hameln chapter path/,
  );
});

test('SyosetuOrg: block checkpoints, transient retries and deleted works', async () => {
  const cookieWrites = [];
  const retryCounts = new Map();
  const { plugin, requests } = await fixture(
    'japanese/SyosetuOrg',
    'syosetu.org',
    [popular, latest],
    {
      '/novel/501/1.html': () =>
        new globalThis.Response(
          '<html><head><title>Just a moment...</title></head></html>',
          {
            status: 403,
            headers: { 'cf-mitigated': 'challenge' },
          },
        ),
      '/novel/502/1.html': () =>
        new globalThis.Response(
          '<title>Attention Required! | Cloudflare</title><p>Sorry, you have been blocked</p>',
          { status: 403 },
        ),
      '/novel/503/1.html':
        '<html><head><title>R18閲覧確認ページ</title></head><body>あなたは18歳以上ですか</body></html>',
      '/novel/504/1.html':
        '<html><body>この作品は投稿者によって削除されました</body></html>',
      '/novel/505/1.html': () => {
        const count = (retryCounts.get('505') || 0) + 1;
        retryCounts.set('505', count);
        return count === 1
          ? new globalThis.Response('busy', {
              status: 503,
              headers: { 'Retry-After': '0' },
            })
          : '<div id="maind"><div id="honbun"><p>Recovered 503</p></div></div>';
      },
      '/novel/506/1.html': () => {
        const count = (retryCounts.get('506') || 0) + 1;
        retryCounts.set('506', count);
        return count === 1
          ? new globalThis.Response('slow', {
              status: 429,
              headers: { 'Retry-After': '0' },
            })
          : '<div id="maind"><div id="honbun"><p>Recovered 429</p></div></div>';
      },
      '/novel/507/1.html': () => {
        const count = (retryCounts.get('507') || 0) + 1;
        retryCounts.set('507', count);
        return new globalThis.Response('busy', {
          status: 503,
          headers: { 'Retry-After': '0' },
        });
      },
      '/novel/508/1.html': () =>
        new globalThis.Response('Forbidden', { status: 403 }),
    },
    { '@nekori/cookie': cookieModule(cookieWrites) },
  );
  await plugin.settingSet({
    storageKey: 'syosetuOrgRequestDelay',
    value: '0',
  });

  const challenge = await plugin.chapter({
    work: '/novel/501/',
    path: '/novel/501/1.html',
  });
  assert.equal(challenge.state, 'checkpoint');
  assert.equal(challenge.contentType, 'novel');
  assert.equal(challenge.noCache, true);
  assert.equal(challenge.noPrefetch, true);
  assert.match(challenge.message, /Cloudflare Managed Challenge/);
  assert.match(challenge.html, /class="hameln-checkpoint"/);
  assert.match(challenge.html, /class="hameln-retry-btn"/);
  assert.match(challenge.html, /Thử tải lại \/ Reload/);
  assert.match(challenge.html, /https:\/\/syosetu\.org\/novel\/501\/1\.html/);

  const geoBlocked = await plugin.chapter({
    work: '/novel/502/',
    path: '/novel/502/1.html',
  });
  assert.equal(geoBlocked.state, 'checkpoint');
  assert.match(geoBlocked.message, /Cloudflare WAF/);
  assert.match(geoBlocked.message, /Proxy\/Mirror URL/);

  await plugin.settingSet({
    storageKey: 'syosetuOrgAllowR18',
    value: false,
  });
  const r18Gate = await plugin.chapter({
    work: '/novel/503/',
    path: '/novel/503/1.html',
  });
  assert.equal(r18Gate.state, 'checkpoint');
  assert.match(r18Gate.message, /R-18/);
  assert.match(r18Gate.html, /class="hameln-checkpoint"/);

  await assert.rejects(
    plugin.chapter({ work: '/novel/504/', path: '/novel/504/1.html' }),
    /bị tác giả xóa/,
  );

  const recovered503 = await plugin.chapter({
    work: '/novel/505/',
    path: '/novel/505/1.html',
  });
  assert.equal(recovered503.state, 'ready');
  assert.match(recovered503.html, /Recovered 503/);
  assert.equal(retryCounts.get('505'), 2);

  const recovered429 = await plugin.chapter({
    work: '/novel/506/',
    path: '/novel/506/1.html',
  });
  assert.equal(recovered429.state, 'ready');
  assert.match(recovered429.html, /Recovered 429/);
  assert.equal(retryCounts.get('506'), 2);

  await assert.rejects(
    plugin.chapter({ work: '/novel/507/', path: '/novel/507/1.html' }),
    /HTTP 503/,
  );
  assert.equal(retryCounts.get('507'), 2);

  await assert.rejects(
    plugin.chapter({ work: '/novel/508/', path: '/novel/508/1.html' }),
    /HTTP 403/,
  );
  assert.equal(
    requests.filter(url => url.pathname === '/novel/508/1.html').length,
    1,
  );
});

test('SyosetuOrg: request delay serializes requests and zero disables waiting', async () => {
  const cookieWrites = [];
  const requestTimes = [];
  const { plugin } = await fixture(
    'japanese/SyosetuOrg',
    'syosetu.org',
    [popular, latest],
    {
      '/search/': () => {
        requestTimes.push(Date.now());
        return LIST_HTML;
      },
    },
    { '@nekori/cookie': cookieModule(cookieWrites) },
  );

  await plugin.settingSet({
    storageKey: 'syosetuOrgRequestDelay',
    value: '500',
  });
  await Promise.all([
    plugin.search({ query: 'First', page: 1 }),
    plugin.search({ query: 'Second', page: 1 }),
  ]);
  assert.equal(requestTimes.length, 2);
  assert.ok(
    requestTimes[1] - requestTimes[0] >= 450,
    `Expected ~500ms between requests, got ${requestTimes[1] - requestTimes[0]}ms`,
  );

  await plugin.settingSet({
    storageKey: 'syosetuOrgRequestDelay',
    value: '0',
  });
  const started = Date.now();
  await Promise.all([
    plugin.search({ query: 'Third', page: 1 }),
    plugin.search({ query: 'Fourth', page: 1 }),
  ]);
  assert.ok(
    Date.now() - started < 150,
    'Zero delay should not wait between queued requests',
  );
  assert.equal(requestTimes.length, 4);
});
