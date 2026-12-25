import assert from 'node:assert/strict';
import test from 'node:test';

import { fixture, latest, popular } from './v3-source-fixture.mjs';

const both = [popular, latest];
const ciweimaoList =
  '<div class="book-item"><a href="/book/123">Book</a></div>';

test('Ciweimao: request delay respects the configured minimum and zero disables waiting', async () => {
  const requestTimes = [];
  const { plugin } = await fixture('chinese/Ciweimao', 'ciweimao.com', both, {
    '/get-search-book-list/0-0-0-0-0-0/%E5%85%A8%E9%83%A8/Book/1': () => {
      requestTimes.push(Date.now());
      return ciweimaoList;
    },
  });
  const { definitions, values } = await plugin.settings();
  assert.deepEqual(
    {
      defaultValue: definitions.find(
        item => item.key === 'ciweimaoRequestDelayMs',
      )?.defaultValue,
      min: definitions.find(item => item.key === 'ciweimaoRequestDelayMs')?.min,
      max: definitions.find(item => item.key === 'ciweimaoRequestDelayMs')?.max,
      step: definitions.find(item => item.key === 'ciweimaoRequestDelayMs')
        ?.step,
      type: definitions.find(item => item.key === 'ciweimaoRequestDelayMs')
        ?.type,
    },
    {
      defaultValue: 1000,
      min: 0,
      max: 10000,
      step: 100,
      type: 'number',
    },
  );
  assert.equal(values.ciweimaoRequestDelayMs, 1000);

  await plugin.settingSet({
    storageKey: 'ciweimaoRequestDelayMs',
    value: 200,
  });
  await plugin.search({ query: 'Book', page: 1 });
  await plugin.search({ query: 'Book', page: 1 });
  assert.equal(requestTimes.length, 2);
  assert.ok(
    requestTimes[1] - requestTimes[0] >= 170,
    `Expected at least ~200ms between requests, got ${requestTimes[1] - requestTimes[0]}ms`,
  );

  await plugin.settingSet({
    storageKey: 'ciweimaoRequestDelayMs',
    value: 0,
  });
  const started = Date.now();
  await Promise.all([
    plugin.search({ query: 'Book', page: 1 }),
    plugin.search({ query: 'Book', page: 1 }),
  ]);
  assert.ok(
    Date.now() - started < 150,
    'Zero delay should not wait between queued requests',
  );
  assert.equal(requestTimes.length, 4);
});

test('Ciweimao: request delay rejects values outside the setting bounds', async () => {
  const { plugin } = await fixture(
    'chinese/Ciweimao',
    'ciweimao.com',
    both,
    {},
  );
  await assert.rejects(
    plugin.settingSet({
      storageKey: 'ciweimaoRequestDelayMs',
      value: -100,
    }),
    /outside bounds/,
  );
  await assert.rejects(
    plugin.settingSet({
      storageKey: 'ciweimaoRequestDelayMs',
      value: 10100,
    }),
    /outside bounds/,
  );
});

test('Fanqie: direct reader retry count controls attempts and includes book_id', async () => {
  const requests = [];
  const { plugin } = await fixture('chinese/Fanqie', 'fanqienovel.com', both, {
    '/reader/10': () => {
      requests.push(requests.length + 1);
      return requests.length === 1
        ? new globalThis.Response('Server Error', { status: 500 })
        : `<script>window.__INITIAL_STATE__=${JSON.stringify({
            reader: {
              chapterData: {
                bookId: '123',
                content: '<p>Direct retry works</p>',
              },
            },
          })};</script>`;
    },
  });
  const { definitions } = await plugin.settings();
  const readerRetry = definitions.find(item => item.key === 'fanqieRetryCount');
  assert.equal(readerRetry?.type, 'number');
  assert.equal(readerRetry?.defaultValue, 2);
  assert.equal(readerRetry?.min, 0);
  assert.equal(readerRetry?.max, 5);
  assert.equal(readerRetry?.step, 1);

  await plugin.settingSet({ storageKey: 'fanqieProxyUrl', value: '' });
  await plugin.settingSet({ storageKey: 'fanqieRetryCount', value: 1 });
  const chapter = await plugin.chapter({
    work: '/page/123',
    path: '/reader/10',
  });
  assert.equal(chapter.state, 'ready');
  assert.match(chapter.html, /Direct retry works/);
  assert.equal(requests.length, 2);

  await plugin.settingSet({ storageKey: 'fanqieRetryCount', value: 0 });
  requests.length = 0;
  await assert.rejects(
    plugin.chapter({ work: '/page/123', path: '/reader/10' }),
    /HTTP 500/,
  );
  assert.equal(requests.length, 1);
});

test('Fanqie: proxy retry count controls transient retries per proxy', async () => {
  const proxyRequests = [];
  const { plugin, requests } = await fixture(
    'chinese/Fanqie',
    'fanqienovel.com',
    both,
    {
      '/reader/10': () =>
        new globalThis.Response('Server Error', { status: 500 }),
      '/content': () => {
        proxyRequests.push(Date.now());
        return proxyRequests.length < 3
          ? new globalThis.Response('Proxy Error', { status: 503 })
          : new globalThis.Response(
              JSON.stringify({ content: '<p>Proxy retry works</p>' }),
              { status: 200 },
            );
      },
    },
  );
  const { definitions } = await plugin.settings();
  const proxyRetry = definitions.find(
    item => item.key === 'fanqieProxyRetryCount',
  );
  assert.equal(proxyRetry?.type, 'number');
  assert.equal(proxyRetry?.defaultValue, 1);
  assert.equal(proxyRetry?.min, 0);
  assert.equal(proxyRetry?.max, 3);
  assert.equal(proxyRetry?.step, 1);

  await plugin.settingSet({ storageKey: 'fanqieRetryCount', value: 0 });
  await plugin.settingSet({
    storageKey: 'fanqieProxyUrl',
    value: 'https://proxy.test/content?item_id={itemId}&book_id={bookId}',
  });
  await plugin.settingSet({
    storageKey: 'fanqieProxyRetryCount',
    value: 2,
  });
  const chapter = await plugin.chapter({
    work: '/page/123',
    path: '/reader/10',
  });
  assert.equal(chapter.state, 'ready');
  assert.match(chapter.html, /Proxy retry works/);
  assert.equal(proxyRequests.length, 3);
  const direct = requests.find(url => url.pathname === '/reader/10');
  assert.equal(direct?.searchParams.get('book_id'), '123');
  const proxy = requests.find(url => url.pathname === '/content');
  assert.equal(proxy?.searchParams.get('item_id'), '10');
  assert.equal(proxy?.searchParams.get('book_id'), '123');

  await plugin.settingSet({
    storageKey: 'fanqieProxyRetryCount',
    value: 0,
  });
  proxyRequests.length = 0;
  await assert.rejects(
    plugin.chapter({ work: '/page/123', path: '/reader/10' }),
    /HTTP 500/,
  );
  assert.equal(proxyRequests.length, 1);
});

test('Fanqie: proxy retry count does not retry permanent HTTP errors', async () => {
  const proxyRequests = [];
  const { plugin } = await fixture('chinese/Fanqie', 'fanqienovel.com', both, {
    '/reader/10': () =>
      new globalThis.Response('Server Error', { status: 500 }),
    '/content': () => {
      proxyRequests.push(Date.now());
      return new globalThis.Response('Bad Request', { status: 400 });
    },
  });
  await plugin.settingSet({ storageKey: 'fanqieRetryCount', value: 0 });
  await plugin.settingSet({
    storageKey: 'fanqieProxyUrl',
    value: 'https://proxy.test/content?item_id={itemId}&book_id={bookId}',
  });
  await plugin.settingSet({
    storageKey: 'fanqieProxyRetryCount',
    value: 3,
  });
  await assert.rejects(
    plugin.chapter({ work: '/page/123', path: '/reader/10' }),
    /HTTP 500/,
  );
  assert.equal(proxyRequests.length, 1);
});
