import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import { fictionFixture, latest, popular } from './v3-fiction-fixture.mjs';

const { AbortController, Response } = globalThis;
const { setTimeout, clearTimeout } = globalThis;
const source = 'japanese/SyosetuOrg';
const work = '/novel/42/';
const chapter = '/novel/42/1.html';
const card =
  '<div class="section3"><div class="blo_title_base"><a href="/novel/42/">テスト作品</a></div></div>';
const list = (links = '', body = card) =>
  `<div id="main">${body}<div class="paging">${links}</div></div>`;
const setup = (routes, settings = {}, modules = {}) =>
  fictionFixture(
    source,
    routes,
    { syosetuOrgRequestDelay: '0', ...settings },
    modules,
  );
const info =
  '<div class="ss"><span itemprop="name">テスト作品</span><span itemprop="author"><span itemprop="name">作者、甲</span></span><a href="/?mode=search">連載中</a></div>';
const detail =
  info +
  '<div class="ss">一行<br>二行</div><table><tr><td><a href="2.html">第二話</a></td><td>2026/12/27</td></tr><tr><td><a href="1.html">第一話</a></td><td>2026/12/26</td></tr></table>';

test('Hameln: UI labels use Japanese (English) without changing stored keys or values', async () => {
  const { plugin } = await setup({});
  assert.deepEqual(
    (await plugin.homepage()).map(entry => entry.type),
    [popular.type, latest.type],
  );
  const filterSchema = await plugin.filters();
  const settingSchema = await plugin.settings();
  for (const row of [
    ...filterSchema.definitions,
    ...settingSchema.definitions,
  ]) {
    for (const label of [
      row.label,
      ...(row.options ?? []).map(option => option.label),
    ]) {
      assert.match(
        label,
        /^[^()]*[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}][^()]* \([^()]*[A-Za-z][^()]*\)$/u,
      );
    }
  }
  assert.deepEqual(
    filterSchema.definitions.map(row => row.key),
    ['keyword', 'browse', 'gensaku', 'customGensaku'],
  );
  assert.deepEqual(
    filterSchema.definitions
      .find(row => row.key === 'browse')
      .options.map(option => option.value),
    ['popular', 'latest', 'rank', 'top'],
  );
  assert.deepEqual(
    filterSchema.definitions
      .find(row => row.key === 'gensaku')
      .options.map(option => option.value),
    ['', '原作：オリジナル'],
  );
  assert.deepEqual(
    settingSchema.definitions.map(row => row.key),
    [
      'syosetuOrgProxyUrl',
      'syosetuOrgCookie',
      'syosetuOrgAllowR18',
      'syosetuOrgIncludeAuthorNotes',
      'syosetuOrgFetchStatus',
      'syosetuOrgInteractiveVerification',
      'syosetuOrgRequestDelay',
    ],
  );
  assert.deepEqual(
    settingSchema.definitions
      .find(row => row.key === 'syosetuOrgRequestDelay')
      .options.map(option => option.value),
    ['0', '500', '1000', '1500', '2500'],
  );
});

test('Hameln: distinct homepage routes, exact page navigation and final-page detection', async () => {
  const { plugin, requests } = await setup({
    '/search/': url =>
      list(
        url.searchParams.get('page') === '3'
          ? '<a href="?page=2">前</a><strong>3</strong>'
          : '<a href="?page=2">次</a><strong>1</strong>',
      ),
  });
  const first = await plugin.homepageAction({ action: popular, page: 1 });
  assert.equal(first.hasNextPage, true);
  assert.equal(first.items[0].path, work);
  assert.equal(requests[0].url.searchParams.get('type'), '28');
  await plugin.homepageAction({ action: latest, page: 1 });
  assert.equal(requests[1].url.searchParams.get('type'), '0');
  assert.equal(
    (await plugin.homepageAction({ action: latest, page: 3 })).hasNextPage,
    false,
  );
});

test('Hameln: keyword and original-work filters use the real word expression together', async () => {
  const { plugin, requests } = await setup({ '/search/': list() });
  await plugin.search({
    query: ' 魔法 ',
    page: 4,
    filters: { customGensaku: '東方Project', browse: 'latest' },
  });
  assert.equal(
    requests[0].url.searchParams.get('word'),
    '魔法 原作：東方Project',
  );
  assert.equal(requests[0].url.searchParams.get('page'), '4');
  assert.equal(requests[0].url.searchParams.has('gensaku'), false);
  await plugin.search({
    query: '',
    page: 1,
    filters: { gensaku: '原作：オリジナル' },
  });
  assert.equal(requests[1].url.searchParams.get('word'), '原作：オリジナル');
});

test('Hameln: ranking/top are single-page shelves and do not fetch later pages', async () => {
  const { plugin, requests } = await setup({ '/': list() });
  const filters = { browse: 'rank' };
  await plugin.search({ query: '', page: 1, filters });
  assert.equal(requests[0].url.searchParams.get('mode'), 'rank');
  assert.deepEqual(await plugin.search({ query: '', page: 2, filters }), {
    items: [],
    hasNextPage: false,
  });
  assert.equal(requests.length, 1);
});

test('Hameln: raw work paths, metadata, complete sorted chapter list and honest date labels', async () => {
  const raw = 'https://syosetu.org/novel/42/?source=library#top';
  const { plugin } = await setup({ [work]: `<div id="maind">${detail}</div>` });
  const result = await plugin.details({ path: raw });
  assert.equal(result.path, raw);
  assert.equal(result.title, 'テスト作品');
  assert.deepEqual(result.authors, ['作者、甲']);
  assert.equal(result.summary, '一行\n二行');
  assert.equal(result.layout, 'flat');
  assert.equal(result.status, 'Ongoing');
  assert.deepEqual(
    result.chapters.map(row => row.number),
    [1, 2],
  );
  assert.equal(result.chapters[0].path, chapter);
  assert.equal(result.chapters[0].releaseLabel, '2026-12-26');
  assert.equal(result.chapters[0].releasedAt, undefined);
  assert.equal((await plugin.resolveUrl({ path: raw, kind: 'work' })).url, raw);
});

test('Hameln: modern episode lists, mobile lists and one-shots keep their existing identities', async () => {
  const { plugin } = await setup({
    '/novel/1/': `<div id="maind">${info}<section class="episode-list"><li><a class="episode-list__link" href="1.html"><span class="episode-list__title">Modern</span><time datetime="2026-12-26">日付</time></a></li></section></div>`,
    '/novel/2/': `<div id="maind">${info}<ul class="entry"><li><a href="2.html">Mobile<span class="date">2026/12/26</span></a></li></ul></div>`,
    '/novel/3/': `<div id="maind">${info}<div id="honbun"><p>本文</p></div></div>`,
  });
  assert.equal(
    (await plugin.details({ path: '/novel/1/' })).chapters[0].title,
    'Modern',
  );
  assert.equal(
    (await plugin.details({ path: '/novel/2/' })).chapters[0].path,
    '/novel/2/2.html',
  );
  const single = await plugin.details({ path: '/novel/3/' });
  assert.equal(single.status, 'Completed');
  assert.equal(single.chapters[0].path, '/novel/3/');
  assert.equal(
    (await plugin.chapter({ work: '/novel/3/', path: '/novel/3/' })).state,
    'ready',
  );
});

test('Hameln: notes/ruby/illustrations survive cleanup without active site markup', async () => {
  const { plugin } = await setup({
    [chapter]:
      '<div id="maegaki"><p>前書き</p></div><div id="honbun"><p onclick="bad()">本文<ruby>漢字<rt>かんじ</rt></ruby></p><a name="img" href="//img.syosetu.org/img/user/test.png">挿絵</a><script>bad()</script><iframe>Ad</iframe><img src="javascript:bad()"></div><div id="atogaki">後書き</div>',
  });
  const result = await plugin.chapter({ work, path: chapter });
  assert.equal(result.state, 'ready');
  assert.match(result.html, /前書き/);
  assert.match(result.html, /後書き/);
  assert.match(result.html, /<ruby>漢字<rt>かんじ<\/rt><\/ruby>/);
  assert.match(result.html, /https:\/\/img.syosetu.org\/img\/user\/test.png/);
  assert.doesNotMatch(result.html, /bad|iframe|script|javascript|onclick/);
  await plugin.settingSet({
    storageKey: 'syosetuOrgIncludeAuthorNotes',
    value: false,
  });
  const noNotes = await plugin.chapter({ work, path: chapter });
  assert.doesNotMatch(noNotes.html, /前書き|後書き/);
});

test('Hameln: empty bodies, missing TOCs and mismatched owners are failures', async () => {
  const { plugin, requests } = await setup({
    [work]: `<div id="maind">${info}</div>`,
    [chapter]:
      '<div id="maegaki">Notes only</div><div id="honbun"><script>ad()</script></div>',
  });
  await assert.rejects(
    plugin.details({ path: work }),
    /chapter list was not found/,
  );
  await assert.rejects(
    plugin.chapter({ work, path: chapter }),
    /content was empty/,
  );
  await assert.rejects(
    plugin.chapter({ work, path: '/novel/43/1.html' }),
    /Invalid Hameln chapter path/,
  );
  await assert.rejects(
    plugin.details({ path: 'https://evil.test/novel/42/' }),
    /Invalid Hameln novel path/,
  );
  assert.equal(requests.length, 2);
});

test('Hameln: R18 opt-out blocks explicit adult works and overrides old/custom age cookies', async () => {
  const { plugin, requests } = await setup(
    {
      [work]: `<div id="maind">${detail}</div>`,
    },
    { syosetuOrgAllowR18: false, syosetuOrgCookie: 'over18=off; locale=ja' },
  );
  const schema = await plugin.settings();
  assert.equal(
    schema.definitions.find(row => row.key === 'syosetuOrgRequestDelay')
      .requiresRestart,
    true,
  );
  assert.equal(
    schema.definitions.find(row => row.key === 'syosetuOrgCookie').type,
    'password',
  );
  await assert.rejects(plugin.details({ path: '/r18/novel/42/' }), /disabled/);
  const result = await plugin.chapter({
    work: '/r18/novel/42/',
    path: '/r18/novel/42/1.html',
  });
  assert.equal(result.state, 'checkpoint');
  assert.equal(requests.length, 0);
  await plugin.details({ path: work });
  assert.equal(
    requests[0].request.headers.get('cookie'),
    'locale=ja; over18=on',
  );
});

test('Hameln: CF and age gates return explicit checkpoints, never ready chapter HTML', async () => {
  const { plugin } = await setup(
    {
      [chapter]: new Response('<title>Just a moment...</title>', {
        status: 403,
      }),
      '/search/': new Response('<title>Just a moment...</title>', {
        status: 403,
      }),
      '/novel/42/2.html':
        '<title>R18閲覧確認ページ</title>あなたは18歳以上ですか',
    },
    { syosetuOrgAllowR18: false },
  );
  const checkpoint = await plugin.chapter({ work, path: chapter });
  assert.equal(checkpoint.state, 'checkpoint');
  assert.equal(checkpoint.noCache, true);
  assert.equal(checkpoint.noPrefetch, true);
  assert.match(
    checkpoint.message,
    /^Cloudflareの手動認証.* \(Cloudflare verification is required\./,
  );
  assert.match(checkpoint.html, />再読み込み \(Reload\)<\/button>/);
  await assert.rejects(plugin.search({ query: '魔法', page: 1 }), /Cloudflare/);
  assert.equal(
    (await plugin.chapter({ work, path: '/novel/42/2.html' })).state,
    'checkpoint',
  );
});

test('Hameln: explicit source WebView verification awaits interaction and reads the verified document', async () => {
  const calls = [];
  const html = '<div id="honbun"><p>Verified body</p></div>';
  const { plugin } = await setup(
    {
      [chapter]: new Response('<title>Just a moment...</title>', {
        status: 403,
      }),
    },
    { syosetuOrgInteractiveVerification: true },
    {
      webviewBackend: {
        async open() {
          calls.push(['open']);
        },
        async command(_id, command) {
          calls.push([command.kind]);
          if (command.kind !== 'evaluate') return null;
          return new Promise((resolve, reject) => {
            const window = {
              __nekoriWebViewDocument: {
                send: payload => resolve(JSON.stringify(payload)),
              },
            };
            try {
              vm.runInNewContext(command.script, {
                window,
                setTimeout,
                clearTimeout,
                location: { href: 'https://syosetu.org' + chapter },
                document: {
                  title: 'Verified story',
                  documentElement: { outerHTML: html },
                  querySelector: selector =>
                    selector.includes('#main') ? {} : null,
                },
              });
            } catch (error) {
              reject(error);
            }
          });
        },
        async close() {
          calls.push(['close']);
        },
      },
    },
  );
  const result = await plugin.chapter({ work, path: chapter });
  assert.equal(result.state, 'ready');
  assert.match(result.html, /Verified body/);
  assert.deepEqual(
    calls.map(call => call[0]),
    ['open', 'load', 'show', 'evaluate', 'evaluate', 'close'],
  );
});

test('Hameln: legitimate empty searches, changed layout and HTTP errors are distinguished', async () => {
  const { plugin } = await setup({
    '/search/': url =>
      url.searchParams.get('word') === 'none'
        ? list('', '該当する小説はありません')
        : '<title>Unexpected document</title>',
    [chapter]: new Response('Not Found', { status: 404 }),
  });
  assert.deepEqual(await plugin.search({ query: 'none', page: 1 }), {
    items: [],
    hasNextPage: false,
  });
  await assert.rejects(
    plugin.search({ query: 'other', page: 1 }),
    /listing was not found/,
  );
  await assert.rejects(plugin.chapter({ work, path: chapter }), /HTTP 404/);
});

test('Hameln: cancellation during optional status fetch is not swallowed', async () => {
  const controller = new AbortController();
  const { api } = await setup(
    {
      [work]: `<div id="maind">${detail}</div>`,
      '/': (_url, request) => {
        controller.abort();
        request.signal.throwIfAborted();
        return '<table></table>';
      },
    },
    { syosetuOrgFetchStatus: true },
  );
  await assert.rejects(
    api.call(
      'plugin.details',
      { id: 'syosetu.org', path: work },
      { signal: controller.signal },
    ),
    /cancel|abort/i,
  );
});

test('Hameln: R18 fallback retains the caller work identity and uses the established synthetic chapter paths', async () => {
  const { plugin, requests } = await setup({
    [work]: url =>
      url.hostname === 'h.syosetu.org'
        ? `<div id="maind">${detail}</div>`
        : '<a href="https://h.syosetu.org/novel/42/">R18</a>',
  });
  const result = await plugin.details({ path: work });
  assert.equal(result.path, work);
  assert.equal(result.chapters[0].path, '/r18/novel/42/1.html');
  assert.equal(requests[1].url.hostname, 'h.syosetu.org');
  assert.equal(
    (
      await plugin.resolveUrl({
        kind: 'chapter',
        path: result.chapters[0].path,
      })
    ).url,
    'https://h.syosetu.org/novel/42/1.html',
  );
});

test('Hameln: user-configured encoded proxy gets the exact target URL; no proxy is contacted by default', async () => {
  const { plugin, requests } = await setup(
    {
      '/read': url => {
        assert.equal(url.searchParams.get('url'), 'https://syosetu.org' + work);
        return `<div id="maind">${detail}</div>`;
      },
    },
    { syosetuOrgProxyUrl: 'https://proxy.test/read?url={encodedUrl}' },
  );
  await plugin.details({ path: work });
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url.hostname, 'proxy.test');
});
