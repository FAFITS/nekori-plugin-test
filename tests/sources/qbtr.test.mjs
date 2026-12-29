import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import process from 'node:process';
import test from 'node:test';
import { fileURLToPath, URL, URLSearchParams } from 'node:url';
import { init } from '@nekori/api';
import { build } from 'esbuild';

const require = createRequire(import.meta.url);
// Exercise disabled sources too, without enabling them or publishing their assets.
const activeSource = new URL(
  '../../plugins/chinese/QBTR/index.ts',
  import.meta.url,
);
const entry = existsSync(activeSource)
  ? activeSource
  : new URL('../../plugins/chinese/broken_QBTR/index.ts', import.meta.url);
const localCode = process.env.NEKORI_TEST_PLUGIN_DIR
  ? readFileSync(
      join(process.env.NEKORI_TEST_PLUGIN_DIR, 'chinese/QBTR.js'),
      'utf8',
    )
  : (
      await build({
        entryPoints: [fileURLToPath(entry)],
        bundle: true,
        write: false,
        format: 'cjs',
        target: 'es2020',
        packages: 'external',
        tsconfigRaw: { compilerOptions: {} },
      })
    ).outputFiles[0].text;
const popular = { type: 'popular' };
const latest = { type: 'latest' };
const custom = { type: 'custom', value: 'changgui' };
const { AbortController, Request, Response, ReadableStream } = globalThis;
const actions = [popular, custom];
const path = '/tongren/42.html';
const chapter = '/tongren/42/1.html';
const utf8 = html =>
  new Response(html, {
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
  });
const card = (href = path, title = '示例小说') =>
  `<div class="bk"><a href="${href}"><div class="infos"><h3>${title}</h3></div></a></div>`;
const listing = (cards = card(), links = '') =>
  utf8(`<div class="books">${cards}</div><div class="page">${links}</div>`);
const cooldown = () =>
  utf8(
    '<title>信息提示</title><b>系统限制的搜索时间间隔为 5 秒,请稍后再搜索</b>',
  );
async function setup(routes, { persistCookies = false } = {}) {
  const requests = [];
  let cookie = '';
  const api = init({
    v3Only: true,
    modules: { cheerio: require('cheerio') },
    warn: message => assert.fail(message),
    async fetch(input, options) {
      // The SDK may forward either a Request or URL + init to its host.
      const request = new Request(input, options);
      if (persistCookies && cookie) request.headers.set('Cookie', cookie);
      const url = new URL(request.url);
      requests.push(url);
      const route = routes[url.pathname];
      assert.notEqual(route, undefined, 'Unexpected request: ' + url);
      const result =
        typeof route === 'function'
          ? await route(url, {
              method: request.method,
              headers: Object.fromEntries(request.headers),
              body: await request.text(),
              signal: request.signal,
            })
          : route;
      if (!(result instanceof Response)) return result;
      if (persistCookies && result.headers.has('set-cookie')) {
        cookie = result.headers.get('set-cookie').split(';')[0];
      }
      const response = result.clone();
      if (result.url)
        Object.defineProperty(response, 'url', { value: result.url });
      return response;
    },
  });
  const plugin = await api.load('qbtr.cc', localCode, 'qbtr.cc', true, {
    languageDirectory: 'chinese',
  });
  assert.equal(plugin.metadata.apiVersion, 3);
  assert.equal(plugin.metadata.version, '1.0.2');
  assert.deepEqual(
    (await plugin.homepage()).map(action => action.type),
    actions.map(action => action.type),
  );
  return { plugin, requests, api };
}

test('QBTR: V3 homepage actions, direct browse pages and true final pages', async () => {
  const { plugin, requests } = await setup({
    '/hot/': listing(
      card() + card() + card('https://other.test/tongren/9.html', 'Ad'),
      '<a href="/hot/index_2.html">下一页</a>',
    ),
    '/hot/index_2.html': listing(
      card('/tongren/43.html'),
      '<a href="/hot/">上一页</a>',
    ),
    '/tongren/index_30.html': listing(
      card(),
      '<a href="/tongren/index_29.html">上一页</a><b>30</b>',
    ),
    '/changgui/index_3.html': listing(card('/changgui/8.html')),
  });
  assert.equal(plugin.metadata.defaultContentType, 'novel');
  const page = await plugin.homepageAction({ action: popular, page: 1 });
  assert.deepEqual(
    page.items.map(item => item.path),
    [path],
  );
  assert.equal(page.items[0].title, '示例小说');
  assert.equal(page.items[0].cover, undefined);
  assert.equal(page.hasNextPage, true);
  const lastPopular = await plugin.homepageAction({ action: popular, page: 2 });
  assert.equal(lastPopular.items[0].path, '/tongren/43.html');
  assert.equal(lastPopular.hasNextPage, false);
  const last = await plugin.search({
    query: '',
    page: 30,
    filters: { category: '2' },
  });
  assert.equal(last.hasNextPage, false);
  const originals = await plugin.homepageAction({ action: custom, page: 3 });
  assert.equal(originals.items[0].path, '/changgui/8.html');
  assert.equal(requests[1].pathname, '/hot/index_2.html');
  assert.equal(requests[2].pathname, '/tongren/index_30.html');
});

test('QBTR: Latest is absent and cannot fall through to another homepage route', async () => {
  const { plugin, requests } = await setup({});
  await assert.rejects(
    plugin.homepageAction({ action: latest, page: 1 }),
    /homepage does not declare selected action latest|unsupported homepage action/,
  );
  assert.equal(requests.length, 0);
});

test('QBTR: Popular removes only trailing completion labels on every page', async () => {
  const titles = [
    ['火影(全本)', '火影'],
    ['火影 （全本） ', '火影'],
    ['火影\u00a0(全本)', '火影'],
    ['火影', '火影'],
    ['火影(全本)之后', '火影(全本)之后'],
    ['火影（上卷）', '火影（上卷）'],
    ['火影(完结)', '火影(完结)'],
    ['全本小说', '全本小说'],
    ['(全本)', '(全本)'],
  ];
  const cards = titles
    .map(([title], index) => card(`/tongren/${42 + index}.html`, title))
    .join('');
  const { plugin } = await setup({
    '/hot/': listing(cards, '<a href="/hot/index_2.html">下一页</a>'),
    '/hot/index_2.html': listing(cards),
  });
  for (const page of [1, 2]) {
    const result = await plugin.homepageAction({ action: popular, page });
    assert.deepEqual(
      result.items.map(item => [item.path, item.title]),
      titles.map(([, title], index) => [`/tongren/${42 + index}.html`, title]),
    );
    assert.equal(result.hasNextPage, page === 1);
  }
});

test('QBTR: completion label cleanup leaves other listings and user queries unchanged', async () => {
  const title = '火影(全本)';
  const { plugin } = await setup({
    '/tongren/': listing(card(path, title)),
    '/changgui/': listing(card('/changgui/8.html', title)),
    '/e/search/index.php': (_url, init) => {
      assert.equal(
        init.body,
        'keyboard=%BB%F0%D3%B0%28%C8%AB%B1%BE%29&show=title&classid=0',
      );
      return listing(card(path, title));
    },
  });
  for (const category of ['0', '2', '12']) {
    const result = await plugin.search({
      query: '',
      page: 1,
      filters: { category },
    });
    assert.equal(result.items[0].title, title);
  }
  const originals = await plugin.homepageAction({ action: custom, page: 1 });
  assert.equal(originals.items[0].title, title);
  const searched = await plugin.search({ query: title, page: 1 });
  assert.equal(searched.items[0].title, title);
});

test('QBTR: the Popular title can be reused as the smoke-check search query', async () => {
  const { plugin } = await setup({
    '/hot/': listing(
      card(path, '火影(全本)').replace(
        '<h3>',
        '<img data-src="/cover/42.jpg"><h3>',
      ),
    ),
    '/e/search/index.php': (_url, init) => {
      assert.equal(init.body, 'keyboard=%BB%F0%D3%B0&show=title&classid=0');
      return listing(card(path, '火影'));
    },
  });
  const popularPage = await plugin.homepageAction({ action: popular, page: 1 });
  const first = popularPage.items[0];
  assert.equal(first.title, '火影');
  assert.equal(first.path, path);
  assert.equal(first.cover, 'https://qbtr.cc/cover/42.jpg');
  const searched = await plugin.search({ query: first.title, page: 1 });
  assert.equal(searched.items[0].path, first.path);
});

test('QBTR: GB2312 is decoded without TextDecoder GBK support', async () => {
  const prefix = Buffer.from(
    '<meta charset="gb2312"><div class="books"><div class="bk"><a href="/tongren/42.html"><h3>',
  );
  const suffix = Buffer.from('</h3></a></div></div>');
  const { plugin } = await setup({
    '/tongren/': new Response(
      Buffer.concat([prefix, Buffer.from([0xbb, 0xf0, 0xd3, 0xb0]), suffix]),
    ),
  });
  const page = await plugin.search({ query: '', page: 1 });
  assert.equal(page.items[0].title, '火影');
});

test('QBTR: GBK POST, server-side categories and independent zero-based search pages', async () => {
  let posts = 0;
  const { plugin, requests } = await setup({
    '/e/search/index.php': (_url, init) => {
      posts += 1;
      assert.equal(init.method, 'POST');
      assert.equal(
        init.headers['content-type'],
        'application/x-www-form-urlencoded',
      );
      assert.equal(init.headers.referer, 'https://qbtr.cc/');
      assert.ok(init.signal);
      assert.equal(
        init.body,
        'keyboard=%BB%F0%D3%B0%20%26%20%2B&show=title&classid=12',
      );
      // Search uses a different card layout, with the anchor inside h3.
      return listing(
        '<div class="bk"><div class="bk_right"><h3><a href="/changgui/8.html">火影</a></h3></div></div>',
        '<a href="/e/search/result/index.php?page=1&amp;searchid=123">2</a><a href="/e/search/result/index.php?page=3&amp;searchid=123">尾页</a>',
      );
    },
    '/e/search/result/index.php': url => {
      assert.equal(url.searchParams.get('searchid'), '123');
      assert.equal(url.searchParams.get('page'), '3');
      return listing(
        card('/changgui/9.html', '第四页'),
        '<a href="/e/search/result/index.php?page=2&amp;searchid=123">上一页</a><b>4</b>',
      );
    },
  });
  const fourth = await plugin.search({
    query: ' 火影 & + ',
    page: 4,
    filters: { category: '12' },
  });
  assert.equal(fourth.items[0].path, '/changgui/9.html');
  assert.equal(fourth.hasNextPage, false);
  assert.equal(posts, 1);
  assert.equal(requests.length, 2);
});

test('QBTR: empty filters, keyword-only search and filter-only browsing', async () => {
  const { plugin, requests } = await setup({
    '/e/search/index.php': (_url, init) => {
      assert.equal(init.body, 'keyboard=test&show=title&classid=0');
      return listing();
    },
    '/tongren/': listing(),
    '/changgui/index_2.html': listing(card('/changgui/8.html')),
  });
  await plugin.search({ query: 'test', page: 1 });
  await plugin.search({ query: '', page: 1 });
  const result = await plugin.search({
    query: '',
    page: 2,
    filters: { category: '12' },
  });
  assert.equal(result.items[0].path, '/changgui/8.html');
  assert.equal(requests.at(-1).pathname, '/changgui/index_2.html');
});

test('QBTR: no-results is empty, while server messages and changed markup fail', async () => {
  const { plugin } = await setup({
    '/e/search/index.php': (_url, init) =>
      utf8(
        init.body.includes('keyboard=none')
          ? '<title>信息提示</title><b>没有搜索到相关的内容</b>'
          : '<title>信息提示</title><b>搜索关键字最少为2个字符</b>',
      ),
    '/tongren/': utf8('<h1>Unexpected layout</h1>'),
    '/hot/': listing('<div class="bk">Broken card</div>'),
  });
  assert.deepEqual(await plugin.search({ query: 'none', page: 1 }), {
    items: [],
    hasNextPage: false,
  });
  await assert.rejects(
    plugin.search({ query: 'short', page: 1 }),
    /搜索关键字最少为2个字符/,
  );
  await assert.rejects(
    plugin.search({ query: '', page: 1 }),
    /listing was not found/,
  );
  await assert.rejects(
    plugin.homepageAction({ action: popular, page: 1 }),
    /entries could not be parsed/,
  );
});

test('QBTR: flat details retain raw paths, section order and complete metadata', async () => {
  const rawPath = path + '?source=library#top';
  const rawChapter = chapter + '?source=library#text';
  const { plugin } = await setup({
    [path]: utf8(`
      <div class="book_info"><div class="infos">
        <h1>示例小说</h1><div class="date"><span>作者：作者甲，作者乙</span>日期：2026-12-27</div>
        <p>第一行<br>第二行 &amp; 结尾</p>
      </div></div>
      <div class="book_list">
        <a href="/tongren/42/2.html">第2节</a>
        <a href="${rawChapter}">第1节</a>
        <a href="${rawChapter}">Duplicate</a>
        <a href="/tongren/999/1.html">Other work</a>
      </div>`),
  });
  const details = await plugin.details({ path: rawPath });
  assert.equal(details.path, rawPath);
  assert.equal(details.title, '示例小说');
  assert.deepEqual(details.authors, ['作者甲，作者乙']);
  assert.equal(details.summary, '第一行\n第二行 & 结尾');
  assert.deepEqual(details.genres, ['同人小说']);
  assert.equal(details.status, 'Unknown');
  assert.equal(details.layout, 'flat');
  assert.equal(details.totalPages, undefined);
  assert.deepEqual(
    details.chapters.map(item => item.number),
    [1, 2],
  );
  assert.equal(details.chapters[0].path, rawChapter);
  assert.equal(details.chapters[0].title, '第1节');
  assert.equal(
    (await plugin.resolveUrl({ path: rawPath, kind: 'work' })).url,
    'https://qbtr.cc' + rawPath,
  );
});

test('QBTR: missing details or chapter lists never become cached empty works', async () => {
  const { plugin } = await setup({
    [path]: utf8(
      '<div class="book_info"><div class="infos"><h1>Book</h1></div></div>',
    ),
    '/changgui/8.html': utf8('<h1>Not a details page</h1>'),
  });
  await assert.rejects(plugin.details({ path }), /chapter list was not found/);
  await assert.rejects(
    plugin.details({ path: '/changgui/8.html' }),
    /work information was not found/,
  );
});

test('QBTR: both categories stay Unknown even with completion words or old dates', async () => {
  const { plugin } = await setup({
    '/tongren/42.html': utf8(
      '<div class="book_info"><div class="infos"><h1>示例小说 (全本)</h1><div class="date"><span>作者：作者甲</span>日期：2020-01-01</div><p>完结收录，可能未完或停更。</p></div></div><div class="book_list"><a href="/tongren/42/1.html">第1节 大结局</a></div>',
    ),
    '/changgui/8.html': utf8(
      '<div class="book_info"><div class="infos"><h1>示例小说</h1><p>故事尚未结束。</p></div></div><div class="book_list"><a href="/changgui/8/1.html">第1节</a></div>',
    ),
  });
  for (const identity of ['/tongren/42.html', '/changgui/8.html']) {
    const result = await plugin.details({ path: identity });
    assert.equal(result.status, 'Unknown');
    assert.equal(result.statusLabel, undefined);
    assert.equal(result.path, identity);
    assert.equal(result.chapters.length, 1);
  }
});

test('QBTR: readable HTML is preserved without site scripts, ads or event handlers', async () => {
  const { plugin } = await setup({
    [chapter]: utf8(`
      <div class="read_chapterDetail">
        <p onclick="bad()">正文 &amp; 引号<br><strong>加粗</strong></p>
        <p style="display:none">Hidden ad</p><div hidden>Hidden</div>
        <script>bad()</script><iframe src="https://ads.test"></iframe>
        <form>Ad</form><a href="javascript:bad()">注释</a>
        <img data-src="/images/story.png?a=1&amp;b=2" onerror="bad()">
        <img src="javascript:bad()">
      </div><div class="pageNav">Navigation</div>`),
  });
  const result = await plugin.chapter({ work: path, path: chapter });
  assert.equal(result.state, 'ready');
  assert.equal(result.contentType, 'novel');
  assert.match(result.html, /正文 &amp; 引号<br><strong>加粗<\/strong>/);
  assert.match(
    result.html,
    /https:\/\/qbtr\.cc\/images\/story\.png\?a=1&amp;b=2/,
  );
  assert.match(result.html, /注释/);
  assert.doesNotMatch(
    result.html,
    /bad|Hidden|iframe|script|Navigation|javascript/,
  );
});

test('QBTR: chapter ownership and external source URLs are rejected before fetch', async () => {
  const { plugin, requests } = await setup({});
  await assert.rejects(
    plugin.chapter({ work: path, path: '/tongren/43/1.html' }),
    /does not belong/,
  );
  await assert.rejects(
    plugin.details({ path: 'https://other.test/tongren/42.html' }),
    /invalid source URL/,
  );
  await assert.rejects(
    plugin.search({ query: '😀', page: 1 }),
    /not supported by GBK/,
  );
  assert.equal(requests.length, 0);
});

test('QBTR: HTTP, challenge, transport and empty chapter failures remain failures', async () => {
  const { plugin } = await setup({
    '/hot/': new Response('Unavailable', { status: 429 }),
    '/tongren/': utf8('<form id="challenge-form">Verify</form>'),
    [chapter]: utf8(
      '<div class="read_chapterDetail"><script>ad()</script></div>',
    ),
    '/tongren/42/2.html': () => {
      throw new Error('Transport failed');
    },
    '/tongren/42/3.html': utf8('<div>Not a chapter</div>'),
  });
  await assert.rejects(
    plugin.homepageAction({ action: popular, page: 1 }),
    /HTTP 429/,
  );
  await assert.rejects(plugin.search({ query: '', page: 1 }), /verification/);
  await assert.rejects(
    plugin.chapter({ work: path, path: chapter }),
    /content is empty/,
  );
  await assert.rejects(
    plugin.chapter({ work: path, path: '/tongren/42/2.html' }),
    /Transport failed/,
  );
  await assert.rejects(
    plugin.chapter({ work: path, path: '/tongren/42/3.html' }),
    /content was not found/,
  );
});

test('QBTR: concise category schema keeps stable values/default and no unused settings', async () => {
  const { plugin } = await setup({});
  const schema = await plugin.filters();
  assert.equal(schema.definitions[0].label, '分类 (Category)');
  assert.equal(schema.values.category, '0');
  assert.deepEqual(
    schema.definitions[0].options.map(option => option.value),
    ['0', '2', '12'],
  );
  assert.equal((await plugin.settings()).definitions.length, 0);
});

test('QBTR: all filter-only categories route to their documented archives on pages 1 and 2', async () => {
  const { plugin, requests } = await setup({
    '/tongren/': listing(),
    '/tongren/index_2.html': listing(),
    '/changgui/': listing(card('/changgui/8.html')),
    '/changgui/index_2.html': listing(card('/changgui/8.html')),
  });
  for (const category of ['0', '2', '12']) {
    for (const page of [1, 2]) {
      await plugin.search({ query: ' ', page, filters: { category } });
      assert.equal(
        requests.at(-1).pathname,
        `/${category === '12' ? 'changgui' : 'tongren'}/${page === 1 ? '' : 'index_2.html'}`,
      );
    }
  }
});

test('QBTR: every keyword category sends its own classid, rather than filtering one result page locally', async () => {
  const seen = [];
  const { plugin } = await setup({
    '/e/search/index.php': (_url, init) => {
      seen.push(new URLSearchParams(init.body).get('classid'));
      return listing();
    },
  });
  for (const category of ['0', '2', '12']) {
    await plugin.search({ query: 'test', page: 1, filters: { category } });
  }
  assert.deepEqual(seen, ['0', '2', '12']);
});

test('QBTR: homepage cards have fixed routes, unaffected by search category defaults', async () => {
  const { plugin, requests } = await setup({
    '/hot/': listing(),
    '/tongren/': listing(),
    '/changgui/': listing(card('/changgui/8.html')),
  });
  for (const action of actions) {
    await plugin.homepageAction({
      action,
      page: 1,
      filters: { category: '12' },
    });
  }
  assert.deepEqual(
    requests.map(url => url.pathname),
    ['/hot/', '/changgui/'],
  );
});

test('QBTR: later search page of a single-page result is empty with no unnecessary follow-up GET', async () => {
  const { plugin, requests } = await setup({
    '/e/search/index.php': listing(),
  });
  assert.deepEqual(await plugin.search({ query: 'one', page: 2 }), {
    items: [],
    hasNextPage: false,
  });
  assert.equal(requests.length, 1);
});

test('QBTR: a fresh runtime can open search page 2 directly using the redirect search ID', async () => {
  const { plugin, requests } = await setup({
    '/e/search/index.php': () => {
      const result = listing(
        card(),
        '<a href="/e/search/result/index.php?page=1">2</a>',
      );
      Object.defineProperty(result, 'url', {
        value: 'https://qbtr.cc/e/search/result/?searchid=987',
      });
      return result;
    },
    '/e/search/result/index.php': url => {
      assert.equal(url.searchParams.get('searchid'), '987');
      assert.equal(url.searchParams.get('page'), '1');
      return listing(card('/tongren/43.html', 'Page 2'));
    },
  });
  assert.equal(
    (await plugin.search({ query: 'test', page: 2 })).items[0].path,
    '/tongren/43.html',
  );
  assert.equal(requests.length, 2);
});

test('QBTR: UTF-8 BOM and explicit UTF-8 headers remain readable alongside GB2312', async () => {
  const html = '<div class="books">' + card(path, '火影 &amp; 全本') + '</div>';
  const { plugin } = await setup({
    '/hot/': new Response(
      Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(html)]),
    ),
    '/tongren/': utf8(html),
  });
  assert.equal(
    (await plugin.homepageAction({ action: popular, page: 1 })).items[0].title,
    '火影 & 全本',
  );
  assert.equal(
    (await plugin.search({ query: '', page: 1 })).items[0].title,
    '火影 & 全本',
  );
});

test('QBTR: legitimate Cloudflare telemetry is readable; explicit challenge headers still fail', async () => {
  const { plugin } = await setup({
    [chapter]: utf8(
      '<div class="read_chapterDetail"><p>Readable</p></div><script src="/cdn-cgi/challenge-platform/scripts/jsd/main.js"></script>',
    ),
    '/tongren/': new Response('<div class="books"></div>', {
      headers: { 'cf-mitigated': 'challenge' },
    }),
  });
  assert.equal(
    (await plugin.chapter({ work: path, path: chapter })).state,
    'ready',
  );
  await assert.rejects(plugin.search({ query: '', page: 1 }), /verification/);
});

test('QBTR: broken optional image URLs do not discard readable books or chapters', async () => {
  const { plugin } = await setup({
    '/hot/': listing(
      '<div class="bk"><a href="/tongren/42.html"><h3>Book</h3><img src="https://["></a></div>',
    ),
    [chapter]: utf8(
      '<div class="read_chapterDetail"><p>Readable</p><img src="https://["></div>',
    ),
  });
  assert.equal(
    (await plugin.homepageAction({ action: popular, page: 1 })).items[0].cover,
    undefined,
  );
  assert.equal(
    (await plugin.chapter({ work: path, path: chapter })).html,
    '<p>Readable</p>',
  );
});

test('QBTR: both chapter URL variants preserve their raw identity when resolving external links', async () => {
  const { plugin } = await setup({});
  for (const chapterPath of [
    '/tongren/42/1.html?view=1#text',
    'https://qbtr.cc/changgui/8/1.html?view=1#text',
  ]) {
    assert.equal(
      (await plugin.resolveUrl({ path: chapterPath, kind: 'chapter' })).url,
      new URL(chapterPath, 'https://qbtr.cc').href,
    );
  }
});

test('QBTR: cancellation propagates without retrying or turning into an empty result', async () => {
  const controller = new AbortController();
  const { api, requests } = await setup({
    '/tongren/': (_url, init) => {
      controller.abort();
      init.signal.throwIfAborted();
      return listing();
    },
  });
  await assert.rejects(
    api.call(
      'plugin.search',
      { id: 'qbtr.cc', query: '', page: 1 },
      { signal: controller.signal },
    ),
    /cancel|abort/i,
  );
  assert.equal(requests.length, 1);
});

test('QBTR: response-body failures and empty HTTP 200 bodies remain errors', async () => {
  const { plugin } = await setup({
    '/hot/': new Response(
      new ReadableStream({
        start(controller) {
          controller.error(new Error('Body failed'));
        },
      }),
    ),
    '/tongren/': new Response(''),
  });
  await assert.rejects(
    plugin.homepageAction({ action: popular, page: 1 }),
    /Body failed/,
  );
  await assert.rejects(plugin.search({ query: '', page: 1 }), /empty response/);
});

test('QBTR: native cookie-backed S search can load page 2 after the five-second CMS cooldown', async () => {
  let posts = 0;
  let lastSearch = 0;
  let throttledAt = 0;
  const { plugin, requests } = await setup(
    {
      '/e/search/index.php': (_url, init) => {
        posts += 1;
        assert.equal(init.body, 'keyboard=S&show=title&classid=0');
        if (init.headers.cookie && Date.now() - lastSearch < 5000) {
          throttledAt = Date.now();
          return cooldown();
        }
        if (posts > 1) {
          assert.match(init.headers.cookie, /^uyazdlastsearchtime=/);
          assert.ok(Date.now() - throttledAt >= 5000);
        }
        lastSearch = Date.now();
        const response = listing(
          card(path, 'S first page'),
          '<a href="/e/search/result/index.php?searchid=123&amp;page=1">下一页</a>',
        );
        response.headers.set(
          'Set-Cookie',
          `uyazdlastsearchtime=${Math.floor(lastSearch / 1000)}; path=/`,
        );
        return response;
      },
      '/e/search/result/index.php': url => {
        assert.equal(url.searchParams.get('searchid'), '123');
        assert.equal(url.searchParams.get('page'), '1');
        return listing(
          card('/tongren/43.html', 'S final page'),
          '<a href="/e/search/result/index.php?searchid=123&amp;page=0">上一页</a>',
        );
      },
    },
    { persistCookies: true },
  );
  const first = await plugin.search({ query: 'S', page: 1 });
  const second = await plugin.search({ query: 'S', page: 2 });
  assert.equal(first.hasNextPage, true);
  assert.equal(second.hasNextPage, false);
  assert.equal(second.items[0].path, '/tongren/43.html');
  assert.equal(posts, 3);
  assert.equal(requests.length, 4);
});

test('QBTR: an existing cooldown cookie on a cold search recovers, including no-results after retry', async () => {
  for (const empty of [false, true]) {
    let posts = 0;
    const { plugin } = await setup({
      '/e/search/index.php': () => {
        posts += 1;
        if (posts === 1) return cooldown();
        return empty
          ? utf8('<title>信息提示</title><b>没有搜索到相关的内容</b>')
          : listing();
      },
    });
    const result = await plugin.search({ query: 'S', page: 1 });
    assert.equal(result.items.length, empty ? 0 : 1);
    assert.equal(result.hasNextPage, false);
    assert.equal(posts, 2);
  }
});

test('QBTR: persistent cooldown reports the actual notice after one retry, not empty results or a layout error', async () => {
  const { plugin, requests } = await setup({ '/e/search/index.php': cooldown });
  await assert.rejects(
    plugin.search({ query: 'S', page: 2 }),
    /QBTR: 系统限制的搜索时间间隔为 5 秒/,
  );
  assert.equal(requests.length, 2);
});

test('QBTR: cancelling during the search cooldown prevents the retry', async () => {
  const controller = new AbortController();
  const { api, requests } = await setup({
    '/e/search/index.php': () => {
      controller.abort();
      return cooldown();
    },
  });
  await assert.rejects(
    api.call(
      'plugin.search',
      { id: 'qbtr.cc', query: 'S', page: 2 },
      { signal: controller.signal },
    ),
    /cancel|abort/i,
  );
  assert.equal(requests.length, 1);
});

test('QBTR: empty out-of-range result pages do not follow the CMS phantom next link', async () => {
  const { plugin } = await setup({
    '/e/search/index.php': listing(
      card(),
      '<a href="/e/search/result/index.php?searchid=123&amp;page=1">下一页</a>',
    ),
    '/e/search/result/index.php': listing(
      '',
      '<a href="/e/search/result/index.php?searchid=123&amp;page=3">下一页</a>',
    ),
  });
  assert.deepEqual(await plugin.search({ query: 'S', page: 3 }), {
    items: [],
    hasNextPage: false,
  });
});
