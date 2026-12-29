import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { URL } from 'node:url';
import { init } from '@nekori/api';

const require = createRequire(import.meta.url);
const { Request, Response } = globalThis;
const work = '/works/42';
const chapter = '/works/42/chapters/100';
const card =
  '<li class="work blurb"><h4 class="heading"><a href="/works/42">Example work</a></h4></li>';
const listing = `<div id="main"><ol class="work index">${card}</ol></div>`;
const details =
  '<div id="workskin"><div class="preface"><h2 class="title">Example work</h2><h3 class="byline"><a rel="author">Example author</a></h3></div></div><dd class="chapters">1/1</dd><select id="selected_id"><option value="100">First chapter</option></select>';
const finalResponse = (body, url) => {
  const response = new Response(body);
  Object.defineProperty(response, 'url', { value: url });
  return response;
};
async function setup(routes) {
  const requests = [];
  const api = init({
    v3Only: true,
    modules: { cheerio: require('cheerio') },
    warn: message => assert.fail(message),
    async fetch(input, options) {
      const request = new Request(input, options);
      const url = new URL(request.url);
      requests.push(url);
      const route = routes[url.pathname];
      assert.notEqual(route, undefined, 'Unexpected request: ' + url);
      const result =
        typeof route === 'function' ? await route(url, request) : route;
      return result instanceof Response ? result : new Response(result);
    },
  });
  const plugin = await api.load(
    'archiveofourown',
    readFileSync(
      new URL('../../.js/plugins/english/ArchiveOfOurOwn.js', import.meta.url),
      'utf8',
    ),
    'archiveofourown',
    true,
    { languageDirectory: 'english' },
  );
  return { plugin, requests };
}

test('AO3: the new author SDK retains listing paths and search/filter parameters', async () => {
  const { plugin, requests } = await setup({ '/works/search': listing });
  const result = await plugin.search({
    query: 'example',
    page: 2,
    filters: { fandoms: ['Original Work'] },
  });
  assert.equal(result.items[0].path, 'works/42');
  assert.equal(requests[0].searchParams.get('page'), '2');
  assert.equal(requests[0].searchParams.get('work_search[query]'), 'example');
  assert.equal(
    requests[0].searchParams.get('work_search[fandom_names]'),
    'Original Work',
  );
});

test('AO3: readSourceText preserves HTTP failures and challenge detection', async () => {
  for (const status of [401, 403, 404, 429, 503]) {
    const { plugin } = await setup({
      [work]: new Response('Unavailable', { status }),
    });
    await assert.rejects(
      plugin.details({ path: work }),
      error => error.status === status && error.message === `HTTP ${status}`,
    );
  }
  const { plugin } = await setup({ [work]: '<title>Just a moment...</title>' });
  await assert.rejects(plugin.details({ path: work }), /challenge/i);
});

test('AO3: foreign redirects and login requirements remain explicit failures', async () => {
  for (const [response, pattern] of [
    [
      finalResponse('<h1>Verify</h1>', 'https://other.test/verify'),
      /challenge/i,
    ],
    [
      finalResponse(
        '<h1>Login</h1>',
        'https://archiveofourown.org/users/login',
      ),
      /login required/i,
    ],
    ['<div id="main"><form id="new_user"></form></div>', /login required/i],
    [
      '<div id="main"><p class="notice">Only available to registered users</p></div>',
      /login required/i,
    ],
  ]) {
    const { plugin } = await setup({ [work]: response });
    await assert.rejects(plugin.details({ path: work }), pattern);
  }
});

test('AO3: details, chapters and both historical path styles are preserved', async () => {
  const { plugin } = await setup({
    [work]: details,
    [work + '/navigate']:
      '<ol class="chapter index"><li><a href="/works/42/chapters/100">First chapter</a></li></ol>',
    [chapter]:
      '<div id="chapters"><div class="userstuff" role="article"><p>Example body.</p></div></div>',
  });
  for (const identity of [work, 'works/42']) {
    const result = await plugin.details({ path: identity });
    assert.equal(result.path, identity);
    assert.equal(result.title, 'Example work');
    assert.equal(result.chapters[0].path, identity + '/chapters/100');
    assert.equal(
      (await plugin.resolveUrl({ kind: 'work', path: identity })).url,
      'https://archiveofourown.org/works/42',
    );
  }
  const body = await plugin.chapter({ work, path: chapter });
  assert.equal(body.state, 'ready');
  assert.match(body.html, /Example body/);
});

test('AO3: malformed autocomplete, work markup and empty chapters remain failures', async () => {
  const { plugin } = await setup({
    '/autocomplete/fandom': 'not JSON',
    '/works/search': '<div id="main">Unexpected layout</div>',
    [chapter]: '<div id="chapters"></div>',
  });
  await assert.rejects(
    plugin.filterSuggestions({
      kind: 'filter',
      filterKey: 'fandoms',
      query: 'example',
    }),
    /invalid autocomplete/i,
  );
  await assert.rejects(
    plugin.search({ query: 'example', page: 1 }),
    /work results not found/i,
  );
  await assert.rejects(
    plugin.chapter({ work, path: chapter }),
    /No readable content/,
  );
});
