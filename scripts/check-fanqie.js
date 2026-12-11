import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

import { build } from 'esbuild';

const require = createRequire(import.meta.url);
const bookId = '7672246187797269566';
const itemId = '7674204395357078078';
const otherItemId = '7687192295971488318';
const chapterPath = `/reader/${itemId}`;
const saved = new Map();
const requests = [];
let readerMode = 'captcha';
let proxyMode = 'ready';
const chapterData = {
  itemId,
  bookId,
  content: '<p>Preview only</p>',
  isChapterLock: true,
};
const initialState = state =>
  `<script>window.__INITIAL_STATE__=${JSON.stringify(state)};</script>`;
const bundle = await build({
  entryPoints: ['plugins/chinese/Fanqie/index.ts'],
  bundle: true,
  write: false,
  platform: 'node',
  format: 'cjs',
  packages: 'external',
  plugins: [
    {
      name: 'fanqie-test-runtime',
      setup(build) {
        build.onResolve({ filter: /^@libs\/(fetch|storage)$/ }, args => ({
          path: args.path,
          external: true,
        }));
      },
    },
  ],
});

function freshPlugin() {
  const module = { exports: {} };
  Function(
    'require',
    'module',
    'exports',
    bundle.outputFiles[0].text,
  )(
    name => {
      if (name === '@libs/storage') {
        return {
          storage: {
            // Serialize across calls, as the host does for persistent storage.
            get: key =>
              saved.has(key) ? JSON.parse(saved.get(key)) : undefined,
            set: (key, value) => saved.set(key, JSON.stringify(value)),
          },
        };
      }
      if (name === '@libs/fetch') return { fetchApi };
      return require(name);
    },
    module,
    module.exports,
  );
  return module.exports.default;
}

async function fetchApi(rawUrl) {
  const url = new URL(rawUrl);
  requests.push(url);
  if (url.pathname === `/page/${bookId}`) {
    return new Response(
      initialState({
        page: {
          bookId,
          bookName: 'Example novel',
          chapterListWithVolume: [
            [
              { itemId, title: 'Chapter 11', realChapterOrder: '11' },
              {
                itemId: otherItemId,
                title: 'Chapter 25',
                realChapterOrder: '25',
              },
            ],
          ],
        },
      }),
    );
  }
  if (url.pathname.startsWith('/reader/')) {
    if (readerMode === 'network') throw new Error('net::ERR_CONNECTION_RESET');
    if (readerMode === 'captcha')
      return new Response('<html>bdturing captcha</html>');
    return new Response(
      initialState({
        reader: {
          chapterData: {
            ...chapterData,
            ...(readerMode === 'free'
              ? { isChapterLock: false, content: '<p>Free chapter</p>' }
              : {}),
          },
        },
      }),
    );
  }
  assert.equal(url.searchParams.get('book_id'), bookId);
  const requestedItem = url.searchParams.get('item_id');
  assert.ok([itemId, otherItemId].includes(requestedItem));
  if (proxyMode === 'network') throw new Error('net::ERR_CONNECTION_RESET');
  return Response.json({
    code: 0,
    data: {
      book_id: bookId,
      item_id: proxyMode === 'wrong-chapter' ? '999' : requestedItem,
      content: proxyMode === 'empty' ? '' : 'Full chapter\nSecond paragraph',
      isChapterLock: proxyMode === 'locked',
    },
  });
}

function reset() {
  saved.clear();
  requests.length = 0;
  readerMode = 'captcha';
  proxyMode = 'ready';
}

reset();
const novel = await freshPlugin().parseNovel(`/page/${bookId}`);
assert.equal(novel.chapters[0].path, chapterPath);
assert.equal(novel.chapters[1].path, `/reader/${otherItemId}`);
// Each call uses a new plugin instance, with only serialized storage surviving.
for (const path of [chapterPath, `/reader/${otherItemId}`, chapterPath]) {
  const result = await freshPlugin().parseChapter(path);
  assert.equal(result.state, 'ready');
  assert.equal(result.html, '<p>Full chapter</p><p>Second paragraph</p>');
}
assert.equal(
  requests.filter(url => url.pathname.startsWith('/page/')).length,
  1,
);
readerMode = 'network';
assert.equal((await freshPlugin().parseChapter(chapterPath)).state, 'ready');

readerMode = 'captcha';
proxyMode = 'network';
const failure = await freshPlugin().parseChapter(chapterPath);
assert.equal(failure.state, 'checkpoint');
assert.equal(failure.noCache, true);
assert.equal(failure.noPrefetch, true);
assert.match(failure.html, /Proxy error:.*ERR_CONNECTION_RESET/);
for (const mode of ['empty', 'wrong-chapter', 'locked']) {
  proxyMode = mode;
  assert.equal(
    (await freshPlugin().parseChapter(chapterPath)).state,
    'checkpoint',
  );
}

reset();
// Existing installs without a stored mapping need one refresh after upgrading.
const missing = await freshPlugin().parseChapter(chapterPath);
assert.equal(missing.state, 'checkpoint');
assert.match(missing.html, /Book ID unavailable/);
assert.match(missing.html, /tải lại thông tin truyện/);

reset();
readerMode = 'locked';
assert.equal((await freshPlugin().parseChapter(chapterPath)).state, 'ready');
readerMode = 'captcha';
assert.equal((await freshPlugin().parseChapter(chapterPath)).state, 'ready');

reset();
assert.equal(
  (await freshPlugin().parseChapter(`${chapterPath}?book_id=${bookId}`)).state,
  'ready',
);
assert.equal((await freshPlugin().parseChapter(chapterPath)).state, 'ready');

reset();
readerMode = 'free';
assert.equal(
  (await freshPlugin().parseChapter(chapterPath)).html,
  '<p>Free chapter</p>',
);
assert.ok(requests.every(url => url.host === 'fanqienovel.com'));
saved.set('fanqieProxyUrl', JSON.stringify(''));
readerMode = 'captcha';
const disabled = await freshPlugin().parseChapter(chapterPath);
assert.equal(disabled.state, 'checkpoint');
assert.doesNotMatch(disabled.html, /Proxy error:/);
assert.ok(requests.every(url => url.host === 'fanqienovel.com'));

console.log(
  'Fanqie checks passed: restart with CAPTCHA/network failure, stable chapter paths, reader-discovered and explicit book IDs, proxy failures, free chapters and disabled proxy.',
);
