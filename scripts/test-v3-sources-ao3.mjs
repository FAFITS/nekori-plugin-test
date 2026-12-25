import assert from 'node:assert/strict';
import test from 'node:test';

import { fixture, latest, popular } from './v3-source-fixture.mjs';

const blurb = (id, title) =>
  `<li class="work blurb"><h4 class="heading"><a href="/works/${id}">${title}</a></h4></li>`;

test('AO3: catalog filters, autocomplete cache/errors and plain search', async () => {
  let searchCalls = 0;
  let fandomCalls = 0;
  let characterCalls = 0;
  const { plugin, requests } = await fixture(
    'english/ArchiveOfOurOwn',
    'archiveofourown',
    [popular, latest],
    {
      '/works/search': url => {
        searchCalls++;
        const params = url.searchParams;
        if (searchCalls === 1) {
          assert.equal(params.get('page'), '1');
          assert.equal(params.get('work_search[sort_column]'), 'kudos_count');
          assert.equal(params.get('work_search[sort_direction]'), 'desc');
          assert.equal(params.has('work_search[query]'), false);
        } else if (searchCalls === 2) {
          assert.equal(params.get('work_search[sort_column]'), 'revised_at');
          assert.equal(params.get('work_search[sort_direction]'), 'desc');
        } else if (searchCalls === 3) {
          assert.equal(params.get('page'), '2');
          assert.equal(params.get('work_search[sort_column]'), 'hits');
          assert.equal(params.get('work_search[sort_direction]'), 'asc');
          assert.equal(
            params.get('work_search[fandom_names]'),
            'Harry Potter - J. K. Rowling,Naruto',
          );
          assert.equal(
            params.get('work_search[character_names]'),
            'Harry Potter',
          );
          assert.equal(
            params.get('work_search[relationship_names]'),
            'Harry & Ron',
          );
          assert.equal(params.get('work_search[freeform_names]'), 'Fluff');
          assert.equal(params.get('work_search[excluded_tag_names]'), 'Angst');
          assert.equal(params.get('work_search[language_id]'), 'en');
          assert.equal(params.get('work_search[complete]'), 'T');
          assert.equal(params.get('work_search[rating_ids]'), '11');
          assert.equal(params.get('work_search[crossover]'), 'F');
          assert.equal(params.get('work_search[single_chapter]'), '1');
          assert.equal(params.get('work_search[word_count]'), '1000-5000');
          assert.equal(params.get('work_search[creators]'), 'Alice');
          assert.equal(params.get('work_search[query]'), 'magic in:title');
        } else if (searchCalls === 4) {
          assert.equal(params.get('page'), '1');
          assert.equal(params.get('work_search[sort_column]'), '_score');
          assert.equal(params.get('work_search[sort_direction]'), 'desc');
          assert.equal(params.get('work_search[query]'), 'plain');
        }
        return (
          blurb('100', 'Work One') +
          blurb('100', 'Duplicate') +
          blurb('101', 'Work Two')
        );
      },
      '/autocomplete/fandom': (url, init) => {
        fandomCalls++;
        assert.equal(url.searchParams.get('term'), 'Harry');
        assert.equal(url.searchParams.get('format'), 'json');
        const headers = new globalThis.Headers(init.headers);
        assert.equal(headers.get('accept'), 'application/json');
        assert.equal(headers.get('x-requested-with'), 'XMLHttpRequest');
        assert.equal(
          headers.get('referer'),
          'https://archiveofourown.org/works/search',
        );
        const entries = Array.from({ length: 21 }, (_, index) => ({
          id: `Tag ${index + 1}`,
          name: `Tag ${index + 1}`,
        }));
        entries.push({ id: 'Tag 1', name: 'Duplicate' }, { id: 3, name: 4 });
        return JSON.stringify(entries);
      },
      '/autocomplete/character': () => {
        characterCalls++;
        return characterCalls === 1
          ? 'not json'
          : JSON.stringify([{ id: 'Hermione', name: 'Hermione Granger' }]);
      },
      '/works/555':
        '<div id="main"><form id="new_user" action="/users/login"></form></div>',
      '/works/666':
        '<html><head><title>Just a moment...</title></head><body></body></html>',
      '/works/777': () => new globalThis.Response('down', { status: 503 }),
    },
  );

  const { definitions, values } = await plugin.filters();
  assert.deepEqual(
    definitions.map(item => item.key),
    [
      'fandoms',
      'characters',
      'relationships',
      'tags',
      'excludedTags',
      'sort',
      'direction',
      'language',
      'status',
      'rating',
      'crossover',
      'singleChapter',
      'wordCount',
      'creators',
      'query',
    ],
  );
  assert.equal(definitions[0].type, 'multitext');
  assert.equal(definitions[0].autocomplete, true);
  assert.deepEqual(values.fandoms, []);
  assert.equal(values.sort, 'kudos_count');
  assert.equal(values.direction, 'desc');
  assert.equal(values.singleChapter, false);

  const popularPage = await plugin.homepageAction({ action: popular, page: 1 });
  assert.deepEqual(popularPage.items, [
    { title: 'Work One', path: 'works/100' },
    { title: 'Work Two', path: 'works/101' },
  ]);
  assert.equal(popularPage.hasNextPage, true);
  const latestPage = await plugin.homepageAction({ action: latest, page: 1 });
  assert.equal(latestPage.items.length, 2);

  const filtered = await plugin.search({
    query: 'magic',
    page: 2,
    filters: {
      fandoms: [' Harry Potter - J. K. Rowling ', 'Naruto', 'Naruto'],
      characters: ['Harry Potter'],
      relationships: ['Harry & Ron'],
      tags: ['Fluff'],
      excludedTags: ['Angst'],
      sort: 'hits',
      direction: 'asc',
      language: 'en',
      status: 'T',
      rating: '11',
      crossover: 'F',
      singleChapter: true,
      wordCount: '1000-5000',
      creators: 'Alice',
      query: 'in:title',
    },
  });
  assert.equal(filtered.items[0].path, 'works/100');
  await plugin.search({ query: 'plain', page: 1 });

  const suggestions = await plugin.filterSuggestions({
    filterKey: 'fandoms',
    query: 'Harry',
  });
  assert.equal(suggestions.suggestions.length, 20);
  assert.deepEqual(suggestions.suggestions[0], {
    label: 'Tag 1',
    value: 'Tag 1',
  });
  const cached = await plugin.filterSuggestions({
    filterKey: 'fandoms',
    query: 'harry',
  });
  assert.equal(cached.suggestions.length, 20);
  assert.equal(fandomCalls, 1);
  assert.deepEqual(
    (await plugin.filterSuggestions({ filterKey: 'fandoms', query: 'H' }))
      .suggestions,
    [],
  );
  await assert.rejects(
    plugin.filterSuggestions({ filterKey: 'other', query: 'Harry' }),
    /autocomplete/,
  );

  await assert.rejects(
    plugin.filterSuggestions({ filterKey: 'characters', query: 'Hermione' }),
    /invalid autocomplete response/i,
  );
  assert.deepEqual(
    (
      await plugin.filterSuggestions({
        filterKey: 'characters',
        query: 'Hermione',
      })
    ).suggestions,
    [{ label: 'Hermione Granger', value: 'Hermione' }],
  );
  assert.equal(characterCalls, 2);

  await assert.rejects(plugin.details({ path: 'works/555' }), error =>
    /Authentication required/.test(error.message),
  );
  await assert.rejects(
    plugin.details({ path: 'works/666' }),
    /Captcha|Cloudflare/i,
  );
  await assert.rejects(plugin.details({ path: 'works/777' }), /Cloudflare/i);
  await assert.rejects(
    plugin.details({ path: '/users/example' }),
    /Invalid AO3/,
  );

  assert.deepEqual(
    await plugin.resolveUrl({
      path: 'works/100/chapters/201',
      kind: 'chapter',
    }),
    { url: 'https://archiveofourown.org/works/100/chapters/201' },
  );
  assert.deepEqual(
    await plugin.resolveUrl({
      path: 'https://archiveofourown.org/works/100/chapters/201',
      kind: 'work',
    }),
    { url: 'https://archiveofourown.org/works/100' },
  );
  assert.ok(requests.length >= 8);
});

test('AO3: details preserve catalog and legacy paths; chapter content is cleaned', async () => {
  const workPage = (
    title,
    extra = '',
  ) => `<div id="workskin"><div class="preface">
    <h2 class="title">${title}</h2>
    <h3 class="byline"><a rel="author">Alice</a></h3>
  </div></div>${extra}`;
  const { plugin, requests } = await fixture(
    'english/ArchiveOfOurOwn',
    'archiveofourown',
    [popular, latest],
    {
      '/works/100': `<div id="workskin"><div class="preface">
        <h2 class="title">Work Title</h2>
        <h3 class="byline"><a rel="author" href="/users/a">Alice</a><a rel="author" href="/users/b">Bob</a></h3>
        <div class="summary"><blockquote><p>First</p><p>Second</p></blockquote></div>
      </div></div>
      <dl class="work meta">
        <dd class="tags"><a class="tag">Tag A</a><a class="tag">Tag B</a><a class="tag">Tag A</a></dd>
        <dd class="chapters">2/2</dd>
        <dd class="published">2023-01-01</dd>
        <dd class="status">2024-03-04</dd>
      </dl>`,
      '/works/100/navigate': `<ol class="chapter index">
        <li><a href="/works/100/chapters/201">Full Chapter One</a><span class="datetime">2024-01-02</span></li>
        <li><a href="/works/100/chapters/202">Full Chapter Two</a><span class="datetime"></span></li>
      </ol>`,
      '/works/200': `<div id="workskin"><div class="preface">
        <h2 class="title">Old Work</h2>
        <div class="byline"><a rel="author">Old Author</a></div>
      </div></div>
      <dl class="work meta">
        <dd class="chapters">2/2</dd>
        <dd class="published">2022-02-02</dd>
        <dd class="status">2022-03-03</dd>
      </dl>
      <select id="selected_id">
        <option value="301">Short One</option>
        <option value="302">Short Two</option>
      </select>`,
      '/works/300': `${workPage(
        'Legacy Single',
      )}<dl class="work meta"><dd class="chapters">1/1</dd></dl>
      <div id="chapters"><div class="userstuff">Body</div></div>`,
      '/works/400': `${workPage(
        'One Shot',
      )}<dl class="work meta"><dd class="chapters">1/1</dd></dl>
      <div id="chapters"><div class="userstuff">Body</div></div>`,
      '/works/400/navigate': `<ol class="chapter index">
        <li><a href="/works/400/chapters/401">Only Chapter Full Title</a><span class="datetime">2024-05-06</span></li>
      </ol>`,
      '/works/100/chapters/201': `<div id="chapters"><div class="userstuff" role="article">
        <p>Story text</p>
        <a href="/works/100">Link</a>
        <a href="javascript:alert(1)">Bad</a>
        <img src="//img.test/a.png">
        <iframe>No</iframe>
        <script>bad()</script>
      </div></div>`,
      '/works/100/chapters/202':
        '<div id="chapters"><div class="userstuff"></div></div>',
    },
  );

  const work = await plugin.details({ path: 'works/100' });
  assert.equal(work.path, 'works/100');
  assert.equal(work.title, 'Work Title');
  assert.deepEqual(work.authors, ['Alice', 'Bob']);
  assert.equal(work.summary, 'First\n\nSecond');
  assert.deepEqual(work.genres, ['Tag A', 'Tag B']);
  assert.equal(work.status, 'Completed');
  assert.equal(work.layout, 'flat');
  assert.deepEqual(work.chapters, [
    {
      title: 'Full Chapter One',
      path: 'works/100/chapters/201',
      number: 1,
      releasedAt: '2024-01-02T00:00:00.000Z',
    },
    {
      title: 'Full Chapter Two',
      path: 'works/100/chapters/202',
      number: 2,
      releasedAt: '2024-03-04T00:00:00.000Z',
    },
  ]);

  const legacy = await plugin.details({ path: '/works/200' });
  assert.equal(legacy.path, '/works/200');
  assert.equal(legacy.title, 'Old Work');
  assert.deepEqual(legacy.chapters, [
    {
      title: 'Short One',
      path: '/works/200/chapters/301',
      number: 1,
      releasedAt: '2022-02-02T00:00:00.000Z',
    },
    {
      title: 'Short Two',
      path: '/works/200/chapters/302',
      number: 2,
      releasedAt: '2022-03-03T00:00:00.000Z',
    },
  ]);

  const legacySingle = await plugin.details({ path: '/works/300' });
  assert.deepEqual(legacySingle.chapters, [
    { title: 'Legacy Single', path: '/works/300', number: 1 },
  ]);

  const oneShot = await plugin.details({ path: 'works/400' });
  assert.deepEqual(oneShot.chapters, [
    {
      title: 'Only Chapter Full Title',
      path: 'works/400/chapters/401',
      number: 1,
      releasedAt: '2024-05-06T00:00:00.000Z',
    },
  ]);
  assert.equal(
    requests.some(url => url.pathname === '/works/200/navigate'),
    false,
  );

  const chapter = await plugin.chapter({
    work: 'works/100',
    path: 'works/100/chapters/201',
  });
  assert.equal(chapter.state, 'ready');
  assert.equal(chapter.contentType, 'novel');
  assert.match(chapter.html, /<p>Story text<\/p>/);
  assert.match(
    chapter.html,
    /href="https:\/\/archiveofourown\.org\/works\/100"/,
  );
  assert.match(chapter.html, /src="https:\/\/img\.test\/a\.png"/);
  assert.doesNotMatch(chapter.html, /javascript|iframe|script|bad\(\)/i);

  await assert.rejects(
    plugin.chapter({ work: 'works/100', path: 'works/100/chapters/202' }),
    /No readable content/,
  );
});
