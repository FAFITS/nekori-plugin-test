import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { clearTimeout, setTimeout } from 'node:timers';
import { URL, URLSearchParams } from 'node:url';
import vm from 'node:vm';
import { init } from '@nekori/api';

const require = createRequire(import.meta.url);
const { AbortController, Request, Response } = globalThis;
const { load } = require('cheerio');
const code = readFileSync(
  new URL('../../.js/plugins/chinese/Shuba69.js', import.meta.url),
  'utf8',
);
const base = 'https://69shuba.com';
const work = 'https://www.69shuba.com/book/42.htm';
const chapter = 'https://www.69shuba.com/txt/42/100';
const popular = { type: 'popular' };
const latest = { type: 'latest' };
const completed = { type: 'custom', value: 'completed' };
const rank = (page = 1, sort = 'monthvisit', category = '0', status = '0') =>
  `/novels/${sort}_${category}_${status}_${page}.htm`;
const card = (path = work, title = '火影', image = '') =>
  `<li><a class="imgbox" href="${path}">${image}</a><div class="newnav"><h3><a href="${path}">${title}</a></h3></div></li>`;
const listing = (cards = card(), pager = '<div class="pagelink"></div>') =>
  `<ul id="article_list_content">${cards}</ul>${pager}`;
const utf8 = html =>
  new Response(html, {
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
  });
const details = (status = '连载') => `
  <meta property="og:novel:author" content="作者甲, 作者乙">
  <meta property="og:novel:category" content="同人小说">
  <meta property="og:novel:status" content="${status}">
  <div class="booknav2"><h1><a href="${work}">火影</a></h1></div>
  <div class="bookimg2"><img src="https://cdn.cdnshu.com/42.jpg"></div>
  <div class="navtxt"><p>第一行<br>第二行</p><p>小说关键词：SEO</p></div>
  <a class="more-btn" href="/book/42/">完整目录</a>
  <div class="qustime"><a href="/txt/42/999">Latest chapter only</a></div>`;
const catalog = `<div id="catalog"><ul>
  <li><a href="https://www.69shuba.com/txt/42/102">第三章</a></li>
  <li><a href="/txt/42/101">第二章</a></li>
  <li><a href="${chapter}">第一章</a></li>
</ul></div>`;
const noResult = '<div class="container">没有找到相关小说</div>';
const challenge = '<div class="container"><div id="cfts"></div></div>';

async function setup(routes, { webview } = {}) {
  const requests = [];
  const api = init({
    v3Only: true,
    webview,
    modules: { cheerio: require('cheerio') },
    warn: message => assert.fail(message),
    async fetch(input, options) {
      const request = new Request(input, options);
      const url = new URL(request.url);
      requests.push({ url, request });
      const route = routes[url.pathname + url.search] ?? routes[url.pathname];
      assert.notEqual(route, undefined, 'Unexpected request: ' + url.href);
      const response =
        typeof route === 'function' ? await route(url, request) : route;
      return response instanceof Response ? response.clone() : utf8(response);
    },
  });
  const plugin = await api.load('69shuba.com', code, '69shuba.com', true, {
    languageDirectory: 'chinese',
  });
  return { plugin, api, requests };
}

test('69shuba: authored V3 metadata, Chinese identity and only supported homepage actions', async () => {
  const { plugin, requests } = await setup({});
  assert.equal(plugin.metadata.apiVersion, 3);
  assert.equal(plugin.metadata.id, '69shuba.com');
  assert.equal(plugin.metadata.version, '1.0.0');
  assert.equal(plugin.metadata.baseUrl, base);
  assert.equal(plugin.metadata.defaultContentType, 'novel');
  assert.deepEqual(
    (await plugin.homepage()).map(entry => entry.type),
    ['popular', 'latest', 'custom'],
  );
  assert.equal(requests.length, 0);
});

test('69shuba: Popular preserves raw paths, decodes titles, prefers lazy covers and deduplicates aliases', async () => {
  const { plugin, requests } = await setup({
    [rank()]: listing(
      card(
        work,
        '火影 &amp; 魔法',
        '<img src="https://cdn.cdnshu.com/images/nocover.jpg" data-src="//cdn.cdnshu.com/42.jpg">',
      ) +
        card('/book/42.htm', 'Duplicate') +
        card('https://outside.test/book/43.htm', 'Ad') +
        card('/txt/42/100', 'Chapter'),
    ),
  });
  const page = await plugin.homepageAction({ action: popular, page: 1 });
  assert.deepEqual(page.items, [
    {
      path: work,
      title: '火影 & 魔法',
      cover: 'https://cdn.cdnshu.com/42.jpg',
    },
  ]);
  assert.equal(page.hasNextPage, false);
  assert.equal(requests.length, 1);
});

test('69shuba: official cross-host pager links work; unrelated archives and malicious origins do not', async () => {
  const links = [
    ['/novels/monthvisit_0_0_2.htm', true],
    ['https://www.69shuba.com/novels/monthvisit_0_0_2.htm', true],
    ['//69shuba.com/novels/monthvisit_0_0_2.htm', true],
    ['https://evil.test/novels/monthvisit_0_0_2.htm', false],
    ['https://69shuba.com@evil.test/novels/monthvisit_0_0_2.htm', false],
    ['/novels/monthvisit_8_0_2.htm', false],
    ['/novels/allvote_0_0_2.htm', false],
    ['/novels/monthvisit_0_1_2.htm', false],
    ['/novels/monthvisit_0_0_1.htm', false],
  ];
  for (const [href, expected] of links) {
    const { plugin } = await setup({
      [rank()]: listing(
        card(),
        `<div class="pagelink"><a href="${href}">Next</a></div>`,
      ),
    });
    assert.equal(
      (await plugin.homepageAction({ action: popular, page: 1 })).hasNextPage,
      expected,
      href,
    );
  }
});

test('69shuba: without a pager, a genuine distinct next page is checked, not a guessed page size', async () => {
  const { plugin, requests } = await setup({
    [rank(2)]: listing(card('/book/43.htm', 'Page two'), ''),
    [rank(3)]: listing(card('/book/44.htm', 'Page three'), ''),
  });
  const result = await plugin.homepageAction({ action: popular, page: 2 });
  assert.equal(result.items[0].title, 'Page two');
  assert.equal(result.hasNextPage, true);
  assert.deepEqual(
    requests.map(({ url }) => url.pathname),
    [rank(2), rank(3)],
  );
});

for (const [name, next] of [
  ['clamped repeat', listing(card('/book/42.htm'), '')],
  ['empty page', listing('', '')],
  ['HTTP 404', new Response('', { status: 404 })],
]) {
  test(`69shuba: missing-pager pagination ends on ${name}`, async () => {
    const { plugin } = await setup({
      [rank()]: listing(card(), ''),
      [rank(2)]: next,
    });
    assert.equal(
      (await plugin.homepageAction({ action: popular, page: 1 })).hasNextPage,
      false,
    );
  });
}

test('69shuba: verification and errors during next-page checks are not mistaken for final pages', async () => {
  for (const response of [
    new Response('', { status: 503 }),
    challenge,
    '<p>Changed markup</p>',
  ]) {
    const { plugin } = await setup({
      [rank()]: listing(card(), ''),
      [rank(2)]: response,
    });
    await assert.rejects(
      plugin.homepageAction({ action: popular, page: 1 }),
      /HTTP 503|verification|listing/,
    );
  }
});

test('69shuba: Latest is a finite site feed; story titles are not latest-chapter titles', async () => {
  const { plugin, requests } = await setup({
    '/last.html': `<div class="recentupdate2"><ul><li><a href="${work}">火影</a><a href="/txt/42/100">Last chapter</a><span>2025-10-23</span></li></ul></div>`,
  });
  const page = await plugin.homepageAction({ action: latest, page: 1 });
  assert.deepEqual(page.items, [{ path: work, title: '火影' }]);
  assert.equal(page.hasNextPage, false);
  assert.deepEqual(await plugin.homepageAction({ action: latest, page: 2 }), {
    items: [],
    hasNextPage: false,
  });
  assert.equal(requests.length, 1);
});

test('69shuba: Completed shelf keeps its fixed status independently of browse filters', async () => {
  const { plugin, requests } = await setup({
    [rank(3, 'monthvisit', '0', '1')]: listing(),
  });
  await plugin.homepageAction({
    action: completed,
    page: 3,
    filters: { category: '8', status: '2', sort: 'allvote' },
  });
  assert.equal(requests[0].url.pathname, rank(3, 'monthvisit', '0', '1'));
});

test('69shuba: all categories, statuses and ranking orders use verified server route components', async () => {
  const { plugin, requests } = await setup({
    [rank(2, 'allvote', '8', '1')]: listing(),
    [rank(1, 'newhot', '12', '2')]: listing(),
    [rank()]: listing(),
  });
  const schema = await plugin.filters();
  assert.deepEqual(schema.values, {
    category: '0',
    status: '0',
    sort: 'monthvisit',
  });
  assert.equal(
    schema.definitions.find(input => input.key === 'category').options.length,
    13,
  );
  await plugin.search({
    query: ' ',
    page: 2,
    filters: { category: '8', status: '1', sort: 'allvote' },
  });
  await plugin.search({
    query: '',
    page: 1,
    filters: { category: '12', status: '2', sort: 'newhot' },
  });
  await plugin.search({ query: '', page: 1 });
  assert.deepEqual(
    requests.map(({ url }) => url.pathname),
    [rank(2, 'allvote', '8', '1'), rank(1, 'newhot', '12', '2'), rank()],
  );
});

test('69shuba: unsupported keyword/browse-filter combinations are explicit, never silently ignored', async () => {
  const { plugin, requests } = await setup({});
  for (const filters of [
    { category: '8' },
    { status: '1' },
    { sort: 'newhot' },
  ]) {
    await assert.rejects(
      plugin.search({ query: '火影', page: 1, filters }),
      /browsing only/,
    );
  }
  assert.equal(requests.length, 0);
});

test('69shuba: keyword search posts a GBK form with signal and referer, without URLSearchParams reads', async () => {
  const { plugin, requests } = await setup({
    '/modules/article/search.php': async (_url, request) => {
      assert.equal(request.method, 'POST');
      assert.equal(
        request.headers.get('content-type'),
        'application/x-www-form-urlencoded',
      );
      assert.equal(request.headers.get('referer'), base + '/');
      assert.ok(request.signal);
      assert.equal(
        await request.text(),
        'searchkey=%BB%F0%D3%B0%20%26%20%2B&searchtype=all',
      );
      return listing();
    },
  });
  const result = await plugin.search({ query: ' 火影 & + ', page: 1 });
  assert.equal(result.items[0].title, '火影');
  assert.equal(requests.length, 1);
});

test('69shuba: independently opening a later search page obtains fresh result links', async () => {
  const target = '/modules/article/search.php?searchid=123&page=4';
  const { plugin, requests } = await setup({
    '/modules/article/search.php': listing(
      card(),
      `<div class="pagelink"><a href="?ignored">ignore</a><a href="${base}${target}">4</a><a href="/modules/article/search.php?searchid=123&page=2">2</a></div>`,
    ),
    [target]: listing(card('/book/44.htm', 'Fourth page')),
  });
  const result = await plugin.search({ query: '火影', page: 4 });
  assert.equal(result.items[0].title, 'Fourth page');
  assert.equal(result.hasNextPage, false);
  assert.deepEqual(
    requests.map(({ request }) => request.method),
    ['POST', 'GET'],
  );
});

test('69shuba: exact-title search redirects return a work without fetching its catalog', async () => {
  const { plugin, requests } = await setup({
    '/modules/article/search.php': details(),
  });
  assert.equal(
    (await plugin.search({ query: '火影', page: 1 })).items[0].path,
    work,
  );
  assert.deepEqual(await plugin.search({ query: '火影', page: 2 }), {
    items: [],
    hasNextPage: false,
  });
  assert.equal(requests.length, 2);
});

test('69shuba: genuine no-results and empty listings are distinct from errors and changed markup', async () => {
  for (const html of [noResult, listing('')]) {
    const { plugin } = await setup({ '/modules/article/search.php': html });
    assert.deepEqual(await plugin.search({ query: 'none', page: 1 }), {
      items: [],
      hasNextPage: false,
    });
  }
  for (const html of [
    '<p>Layout changed</p>',
    '<title>登录</title>',
    listing('<li><h3>Broken entry</h3></li>'),
  ]) {
    const { plugin } = await setup({ '/modules/article/search.php': html });
    await assert.rejects(
      plugin.search({ query: 'none', page: 1 }),
      /listing|login|parsed/,
    );
  }
});

test('69shuba: no-results words inside a synopsis never hide real search results', async () => {
  const { plugin } = await setup({
    '/modules/article/search.php': `<div class="container">${listing(card() + '<p>未找到故乡的少年</p>')}</div>`,
  });
  assert.equal(
    (await plugin.search({ query: '火影', page: 1 })).items.length,
    1,
  );
});

for (const [label, response, pattern] of [
  ['HTTP failure', new Response('Error', { status: 500 }), /HTTP 500/],
  ['empty response', utf8(''), /empty response/],
  ['challenge', utf8('<title>Just a moment...</title>'), /verification/],
  ['changed listing', utf8('<div>new layout</div>'), /listing/],
]) {
  test(`69shuba: browse ${label} remains a failure`, async () => {
    const { plugin } = await setup({ [rank()]: response });
    await assert.rejects(
      plugin.homepageAction({ action: popular, page: 1 }),
      pattern,
    );
  });
}

test('69shuba: GB2312 decoding works without a host GBK TextDecoder', async () => {
  const html = Buffer.concat([
    Buffer.from(
      `<meta charset="gb2312"><ul id="article_list_content"><li><div class="newnav"><h3><a href="${work}">`,
    ),
    Buffer.from([0xbb, 0xf0, 0xd3, 0xb0]),
    Buffer.from('</a></h3></div></li></ul><div class="pagelink"></div>'),
  ]);
  const NativeTextDecoder = globalThis.TextDecoder;
  globalThis.TextDecoder = class extends NativeTextDecoder {
    constructor(label = 'utf-8', options) {
      assert.match(label, /^utf-?8$/i);
      super(label, options);
    }
  };
  try {
    const { plugin } = await setup({
      [rank()]: new Response(html, {
        headers: { 'Content-Type': 'text/html; charset=gb2312' },
      }),
    });
    assert.equal(
      (await plugin.homepageAction({ action: popular, page: 1 })).items[0]
        .title,
      '火影',
    );
  } finally {
    globalThis.TextDecoder = NativeTextDecoder;
  }
});

test('69shuba: meta UTF-8 and a UTF-8 BOM work when Content-Type omits charset', async () => {
  for (const prefix of ['<meta charset="utf-8">', '\ufeff']) {
    const { plugin } = await setup({
      [rank()]: new Response(prefix + listing(), {
        headers: { 'Content-Type': 'text/html' },
      }),
    });
    assert.equal(
      (await plugin.homepageAction({ action: popular, page: 1 })).items[0]
        .title,
      '火影',
    );
  }
});

for (const [status, expected] of [
  ['连载', 'Ongoing'],
  ['全本', 'Completed'],
  ['未知', 'Unknown'],
]) {
  test(`69shuba: details parse ${status}, full metadata and the separate complete catalog`, async () => {
    const { plugin, requests } = await setup({
      '/book/42.htm': details(status),
      '/book/42/': catalog,
    });
    const result = await plugin.details({ path: work });
    assert.equal(result.path, work);
    assert.equal(result.title, '火影');
    assert.equal(result.status, expected);
    assert.deepEqual(result.authors, ['作者甲, 作者乙']);
    assert.deepEqual(result.genres, ['同人小说']);
    assert.match(result.summary, /第一行\n第二行/);
    assert.doesNotMatch(result.summary, /SEO/);
    assert.equal(result.cover, 'https://cdn.cdnshu.com/42.jpg');
    assert.equal(result.layout, 'flat');
    assert.deepEqual(
      result.chapters.map(row => [row.path, row.number]),
      [
        [chapter, 1],
        ['/txt/42/101', 2],
        ['https://www.69shuba.com/txt/42/102', 3],
      ],
    );
    assert.deepEqual(
      requests.map(({ url }) => url.pathname),
      ['/book/42.htm', '/book/42/'],
    );
  });
}

test('69shuba: catalog drops foreign-work/external links and duplicate IDs without rewriting saved paths', async () => {
  const html = catalog.replace(
    '</ul>',
    `<li><a href="/txt/42/100">Duplicate</a></li><li><a href="/txt/43/100">Wrong work</a></li><li><a href="https://evil.test/txt/42/102">External</a></li></ul>`,
  );
  const { plugin } = await setup({
    '/book/42.htm': details(),
    '/book/42/': html,
  });
  const result = await plugin.details({ path: '//www.69shuba.com/book/42/' });
  assert.equal(result.path, '//www.69shuba.com/book/42/');
  assert.equal(result.chapters.length, 3);
  assert.equal(result.chapters[0].path, chapter);
});

test('69shuba: a missing or blocked catalog never becomes a cached empty work', async () => {
  for (const html of [
    '<div id="catalog"></div>',
    '<h1>Missing</h1>',
    challenge,
  ]) {
    const { plugin } = await setup({
      '/book/42.htm': details(),
      '/book/42/': html,
    });
    await assert.rejects(
      plugin.details({ path: work }),
      /catalog|chapter list|verification/,
    );
  }
});

test('69shuba: completion words in authors or summaries do not invent a work status', async () => {
  const html = details()
    .replace('<meta property="og:novel:status" content="连载">', '')
    .replace('<h1>', '<p>作者：全本先生</p><h1>');
  const { plugin } = await setup({
    '/book/42.htm': html,
    '/book/42/': catalog,
  });
  assert.equal((await plugin.details({ path: work })).status, 'Unknown');
});

test('69shuba: chapter sanitization retains prose, breaks, images and formatting without executable site content', async () => {
  const html = `<div class="txtnav"><h1>Heading</h1><div class="txtinfo">Metadata</div><div id="txtright">Ad</div>
    本文<br><br><p onclick="bad()">第二段<strong style="color:red">重点</strong></p>
    <div class="contentadv">Ad<script>bad()</script></div><iframe src="https://evil.test/"></iframe>
    <img data-src="//cdn.cdnshu.com/chapter.jpg" onerror="bad()"><img src="javascript:bad()">
    <a href="javascript:bad()">Readable link text</a><div class="bottom-ad">Footer ad</div></div>`;
  const { plugin } = await setup({ '/txt/42/100': html });
  const result = await plugin.chapter({ work, path: chapter });
  assert.equal(result.state, 'ready');
  assert.equal(result.contentType, 'novel');
  assert.equal(result.origin, base);
  assert.match(result.html, /本文<br><br>/);
  assert.match(result.html, /<p>第二段<strong>重点<\/strong><\/p>/);
  assert.match(result.html, /src="https:\/\/cdn.cdnshu.com\/chapter.jpg"/);
  assert.match(result.html, /Readable link text/);
  assert.doesNotMatch(
    result.html,
    /Heading|Metadata|\bAd\b|Footer|script|iframe|onerror|onclick|javascript|style=/i,
  );
});

test('69shuba: empty/changed chapters reject rather than becoming ready content', async () => {
  for (const html of [
    '<div class="txtnav"><script>bad()</script></div>',
    '<h1>Missing</h1>',
  ]) {
    const { plugin } = await setup({ '/txt/42/100': html });
    await assert.rejects(plugin.chapter({ work, path: chapter }), /content/);
  }
});

test('69shuba: Cloudflare telemetry does not block readable content, but real verification does', async () => {
  const { plugin } = await setup({
    '/txt/42/100':
      '<div class="txtnav">Readable<br>Body</div><script src="/cdn-cgi/challenge-platform/scripts/jsd/main.js"></script>',
  });
  assert.equal((await plugin.chapter({ work, path: chapter })).state, 'ready');
  for (const response of [
    challenge,
    '<script>window._cf_chl_opt = {};</script>',
    new Response('Blocked', { status: 403 }),
    new Response('<div class="txtnav">not trustworthy</div>', {
      headers: { 'cf-mitigated': 'challenge' },
    }),
    '<title>登录</title>',
  ]) {
    const blocked = await setup({ '/txt/42/100': response });
    const result = await blocked.plugin.chapter({ work, path: chapter });
    assert.equal(result.state, 'checkpoint');
    assert.equal(result.noCache, true);
    assert.equal(result.noPrefetch, true);
    assert.match(result.message, /verification\/login/);
  }
});

test('69shuba: fetch cancellation propagates without caching empty or checkpoint content', async () => {
  const controller = new AbortController();
  const { api, requests } = await setup({
    '/txt/42/100': (_url, request) => {
      controller.abort();
      request.signal.throwIfAborted();
      return '<div class="txtnav">Unreachable</div>';
    },
  });
  await assert.rejects(
    api.call(
      'plugin.chapter',
      { id: '69shuba.com', work, path: chapter },
      { signal: controller.signal },
    ),
    /cancel|abort/i,
  );
  assert.equal(requests.length, 1);
});

test('69shuba: URLSearchParams read APIs are not needed for source paging or keyword forms', async () => {
  const { plugin } = await setup({
    [rank()]: listing(
      card(),
      '<div class="pagelink"><a href="/novels/monthvisit_0_0_2.htm">2</a></div>',
    ),
    '/modules/article/search.php': listing(
      card(),
      '<div class="pagelink"><a href="/modules/article/search.php?searchid=7&page=2">2</a></div>',
    ),
  });
  const original = URLSearchParams.prototype.get;
  URLSearchParams.prototype.get = undefined;
  try {
    assert.equal(
      (await plugin.homepageAction({ action: popular, page: 1 })).hasNextPage,
      true,
    );
    assert.equal(
      (await plugin.search({ query: '火影', page: 1 })).hasNextPage,
      true,
    );
  } finally {
    URLSearchParams.prototype.get = original;
  }
});

test('69shuba: invalid paths, credentials, unrelated origins and wrong chapter owners reject before fetch', async () => {
  const { plugin, requests } = await setup({});
  for (const path of [
    'https://evil.test/book/42.htm',
    'https://69shuba.com.evil.test/book/42.htm',
    'https://user@69shuba.com/book/42.htm',
    '/book/../42.htm',
    '/book/0.htm',
  ]) {
    await assert.rejects(plugin.details({ path }), /invalid/);
  }
  for (const path of [
    '/txt/43/100',
    'https://evil.test/txt/42/100',
    '/txt/42/0',
    '/txt/42/100?redirect=1',
  ]) {
    await assert.rejects(plugin.chapter({ work, path }), /invalid|belong/);
  }
  assert.equal(requests.length, 0);
});

test('69shuba: resolveUrl accepts only official work and chapter routes', async () => {
  const { plugin, requests } = await setup({});
  assert.equal(
    (await plugin.resolveUrl({ path: work, kind: 'work' })).url,
    base + '/book/42.htm',
  );
  assert.equal(
    (await plugin.resolveUrl({ path: chapter, kind: 'chapter' })).url,
    base + '/txt/42/100',
  );
  await assert.rejects(
    plugin.resolveUrl({ path: 'https://evil.test/book/42.htm', kind: 'work' }),
    /invalid/,
  );
  assert.equal(requests.length, 0);
});

function browserFixture({
  result = listing(),
  resultUrl = base + '/modules/article/search.php?searchid=7',
  later = {},
  navigationRace = false,
} = {}) {
  const calls = [];
  let html =
    '<form><input name="searchkey"><button name="submit">Search</button></form>';
  let url = base + '/';
  let submitted;
  const input = { value: '', form: { submit: { name: 'submit' } } };
  const backend = {
    async open() {
      calls.push('open');
    },
    async command(_id, command) {
      calls.push(command.kind);
      if (command.kind === 'load') {
        url = command.url;
        html = later[url] ?? html;
        return null;
      }
      if (command.kind !== 'evaluate') return null;
      const $ = load(html);
      return new Promise((resolve, reject) => {
        try {
          vm.runInNewContext(command.script, {
            window: {
              __nekoriWebViewDocument: {
                send: payload => resolve(JSON.stringify(payload)),
              },
            },
            location: { href: url },
            document: {
              documentElement: { outerHTML: html },
              querySelector(selector) {
                if (selector.includes('input')) return input;
                const node = $(selector).first();
                return node.length ? { textContent: node.text() } : null;
              },
            },
            HTMLFormElement: {
              prototype: {
                submit: {
                  call(form) {
                    assert.equal(form, input.form);
                    submitted = input.value;
                    html = result;
                    url = resultUrl;
                    if (navigationRace)
                      throw new Error(
                        'WEBVIEW_NAVIGATION_CHANGED: Document navigated',
                      );
                  },
                },
              },
            },
            setTimeout,
            clearTimeout,
          });
        } catch (error) {
          reject(error);
        }
      });
    },
    async close() {
      calls.push('close');
    },
  };
  return { backend, calls, submitted: () => submitted };
}

test('69shuba: verification opens a scoped V3 browser, submits the real form and closes after search', async () => {
  const browser = browserFixture();
  const { plugin } = await setup(
    { '/modules/article/search.php': challenge },
    { webview: browser.backend },
  );
  const result = await plugin.search({ query: '火影', page: 1 });
  assert.equal(result.items[0].title, '火影');
  assert.equal(browser.submitted(), '火影');
  assert.equal(browser.calls[0], 'open');
  assert.equal(browser.calls.at(-1), 'close');
});

test('69shuba: browser search supports exact-work redirects and later result pages', async () => {
  const direct = browserFixture({ result: details(), resultUrl: work });
  const first = await setup(
    { '/modules/article/search.php': challenge },
    { webview: direct.backend },
  );
  assert.equal(
    (await first.plugin.search({ query: '火影', page: 1 })).items[0].path,
    work,
  );
  const target = base + '/modules/article/search.php?searchid=7&page=2';
  const browser = browserFixture({
    result: listing(
      card(),
      `<div class="pagelink"><a href="${target}">2</a></div>`,
    ),
    later: { [target]: listing(card('/book/43.htm', 'Page 2')) },
  });
  const second = await setup(
    { '/modules/article/search.php': challenge },
    { webview: browser.backend },
  );
  assert.equal(
    (await second.plugin.search({ query: '火影', page: 2 })).items[0].title,
    'Page 2',
  );
  assert.equal(browser.calls.at(-1), 'close');
});

test('69shuba: absent WebView support fails explicitly, never as zero search results', async () => {
  const { plugin } = await setup({ '/modules/article/search.php': challenge });
  await assert.rejects(
    plugin.search({ query: '火影', page: 1 }),
    /WEBVIEW|backend/i,
  );
});

test('69shuba: search/browser failures close the page and do not become empty success', async () => {
  const browser = browserFixture({
    resultUrl: 'https://outside.test/modules/article/search.php',
  });
  const { plugin } = await setup(
    { '/modules/article/search.php': challenge },
    { webview: browser.backend },
  );
  await assert.rejects(
    plugin.search({ query: '火影', page: 1 }),
    /invalid source/,
  );
  assert.equal(browser.calls.at(-1), 'close');
});

test('69shuba: form submission can navigate before evaluate resolves, without losing the search', async () => {
  const browser = browserFixture({ navigationRace: true });
  const { plugin } = await setup(
    { '/modules/article/search.php': challenge },
    { webview: browser.backend },
  );
  assert.equal(
    (await plugin.search({ query: '火影', page: 1 })).items[0].title,
    '火影',
  );
  assert.equal(browser.calls.at(-1), 'close');
});

test('69shuba: HTTP 403 search can use the browser, while server failures do not silently retry', async () => {
  const browser = browserFixture();
  const { plugin } = await setup(
    { '/modules/article/search.php': new Response('', { status: 403 }) },
    { webview: browser.backend },
  );
  assert.equal(
    (await plugin.search({ query: '火影', page: 1 })).items[0].title,
    '火影',
  );
  const broken = await setup({
    '/modules/article/search.php': new Response('', { status: 500 }),
  });
  await assert.rejects(
    broken.plugin.search({ query: '火影', page: 1 }),
    /HTTP 500/,
  );
});

test('69shuba: unsupported GBK characters fail before any network request', async () => {
  const { plugin, requests } = await setup({});
  await assert.rejects(plugin.search({ query: '😀', page: 1 }), /69书吧:.*GBK/);
  assert.equal(requests.length, 0);
});

test('69shuba: interactive verification shows and hides the owned browser before returning results', async () => {
  const browser = browserFixture();
  const original = browser.backend.command;
  let pending = true;
  browser.backend.command = async (id, command) => {
    if (
      pending &&
      command.kind === 'evaluate' &&
      command.script.includes('#article_list_content')
    ) {
      pending = false;
      throw new Error('WebView condition timed out');
    }
    return original(id, command);
  };
  const { plugin } = await setup(
    { '/modules/article/search.php': challenge },
    { webview: browser.backend },
  );
  assert.equal(
    (await plugin.search({ query: '火影', page: 1 })).items[0].title,
    '火影',
  );
  assert.ok(browser.calls.indexOf('show') > browser.calls.indexOf('open'));
  assert.ok(browser.calls.indexOf('hide') > browser.calls.indexOf('show'));
  assert.equal(browser.calls.at(-1), 'close');
});

test('69shuba: cancelling a visible verification task closes its WebView and propagates cancellation', async () => {
  const controller = new AbortController();
  const browser = browserFixture();
  const original = browser.backend.command;
  let pending = true;
  browser.backend.command = async (id, command) => {
    if (
      pending &&
      command.kind === 'evaluate' &&
      command.script.includes('#article_list_content')
    ) {
      pending = false;
      throw new Error('WebView condition timed out');
    }
    if (command.kind === 'show') controller.abort();
    return original(id, command);
  };
  const { api } = await setup(
    { '/modules/article/search.php': challenge },
    { webview: browser.backend },
  );
  await assert.rejects(
    api.call(
      'plugin.search',
      { id: '69shuba.com', query: '火影', page: 1 },
      { signal: controller.signal },
    ),
    /cancel|abort/i,
  );
  assert.equal(browser.calls.at(-1), 'close');
});
