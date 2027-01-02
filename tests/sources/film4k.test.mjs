import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { URL } from 'node:url';

import { init } from '@nekori/api';

const require = createRequire(import.meta.url);
const { encode: encodeHtmlEntities } = require('html-entities');
const { Request, Response } = globalThis;

const bundleCode = () =>
  readFileSync(
    new URL('../../.js/plugins/vietnamese/Film4k.js', import.meta.url),
    'utf8',
  );

const jsonResponse = (body, status = 200, headers = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });

async function setup(routes, settings = {}) {
  const requests = [];
  const api = init({
    v3Only: true,
    modules: {
      '@nekori/utils': { encodeHtmlEntities },
    },
    warn: message => assert.fail(message),
    async fetch(input, options) {
      const request = new Request(input, options);
      const url = new URL(request.url);
      requests.push({ url, request });
      const route = routes[url.pathname + url.search] ?? routes[url.pathname];
      assert.notEqual(route, undefined, 'Unexpected request: ' + url.href);
      const result =
        typeof route === 'function' ? await route(url, request) : route;
      return result instanceof Response ? result.clone() : jsonResponse(result);
    },
  });
  let plugin = await api.load('film4k', bundleCode(), 'film4k', true, {
    languageDirectory: 'vietnamese',
  });
  const settingEntries = Object.entries(settings);
  if (settingEntries.length) {
    for (const [storageKey, value] of settingEntries) {
      await plugin.settingSet({ storageKey, value });
    }
    if ('domain' in settings) {
      plugin = await api.load('film4k', bundleCode(), 'film4k', true, {
        languageDirectory: 'vietnamese',
      });
    }
  }
  return { plugin, requests };
}

test('Film4k: V3 metadata, Vietnamese language, homepage cards, filters and domain settings', async () => {
  const { plugin, requests } = await setup({});
  assert.equal(plugin.metadata.apiVersion, 3);
  assert.equal(plugin.metadata.id, 'film4k');
  assert.equal(plugin.metadata.name, 'Film4k');
  assert.equal(plugin.metadata.version, '1.0.0');
  assert.equal(plugin.metadata.baseUrl, 'https://film4k.net');
  assert.equal(plugin.metadata.lang, 'Tiếng Việt');
  assert.equal(plugin.metadata.defaultContentType, 'video');
  assert.equal(plugin.metadata.assets?.icon, 'icon.png');
  assert.equal(plugin.metadata.assets?.customJS, 'player.js');

  const homepage = await plugin.homepage();
  assert.deepEqual(
    homepage.map(card =>
      card.type === 'custom' ? `${card.type}:${card.value}` : card.type,
    ),
    [
      'popular',
      'latest',
      'custom:movie',
      'custom:tv',
      'custom:4k',
      'custom:score',
    ],
  );

  const filters = await plugin.filters();
  assert.deepEqual(
    filters.definitions.map(node => node.key),
    ['type', 'sort', 'genre', 'country', 'year', 'track', 'res'],
  );

  const settings = await plugin.settings();
  assert.equal(settings.values.domain, 'https://film4k.net');
  assert.equal(settings.values.audioPreference, 'stereo');
  assert.equal(settings.values.autoViSub, true);
  assert.equal(requests.length, 0);
});

test('Film4k: homepageAction and search build exact catalog queries and deduplicate works', async () => {
  const sampleMovie = {
    slug: 'mafia-wars',
    title: { en: 'Mafia Wars', vi: 'Cuộc Chiến Mafia' },
    poster: {
      en: 'https://image.tmdb.org/t/p/w500/en.jpg',
      vi: 'https://image.tmdb.org/t/p/w500/vi.jpg',
    },
    backdrop: 'https://image.tmdb.org/t/p/w1280/bg.jpg',
  };
  const { plugin, requests } = await setup({
    '/api/home': {
      list: [sampleMovie, sampleMovie, { slug: '../bad', title: 'Ignored' }],
      more: true,
      page: 1,
      total: 49,
    },
  });

  const popular = await plugin.homepageAction({
    action: { type: 'popular' },
    page: 1,
  });
  assert.equal(popular.items.length, 1);
  assert.deepEqual(popular.items[0], {
    path: '/movie/mafia-wars',
    title: 'Cuộc Chiến Mafia',
    cover: 'https://image.tmdb.org/t/p/w500/vi.jpg',
    contentType: 'video',
  });
  assert.equal(popular.hasNextPage, true);
  assert.equal(popular.totalPages, 3);
  assert.equal(requests[0].url.searchParams.get('sort'), 'views');
  assert.equal(requests[0].url.searchParams.get('browse'), '1');

  await plugin.homepageAction({
    action: { type: 'custom', value: '4k' },
    page: 2,
  });
  assert.equal(requests[1].url.searchParams.get('res'), '4K');
  assert.equal(requests[1].url.searchParams.get('page'), '2');

  await plugin.search({
    query: 'naruto',
    page: 1,
    filters: {
      type: 'tv',
      genre: 'Phim Hoạt Hình',
      country: 'nhat-ban',
      year: '2024',
      track: 'both',
      res: '4K',
      sort: 'score',
    },
  });
  assert.equal(requests[2].url.searchParams.get('q'), 'naruto');
  assert.equal(requests[2].url.searchParams.get('type'), 'tv');
  assert.equal(requests[2].url.searchParams.get('genre'), 'Phim Hoạt Hình');
  assert.equal(requests[2].url.searchParams.get('country'), 'nhat-ban');
  assert.equal(requests[2].url.searchParams.get('year'), '2024');
  assert.equal(requests[2].url.searchParams.get('track'), 'both');
  assert.equal(requests[2].url.searchParams.get('res'), '4K');
  assert.equal(requests[2].url.searchParams.get('sort'), 'score');
});

test('Film4k: details handles movies and multi-season TV series with volume layout', async () => {
  const { plugin } = await setup({
    '/api/title/mafia-wars': {
      movie: {
        slug: 'mafia-wars',
        title: { en: 'Mafia Wars', vi: 'Cuộc Chiến Mafia' },
        overview: { en: 'EN overview', vi: 'VI overview' },
        poster: { vi: 'https://image.tmdb.org/t/p/w500/p.jpg' },
        backdrop: 'https://image.tmdb.org/t/p/w1280/b.jpg',
        genres: { vi: ['Phim Hành Động', 'Phim Hình Sự'] },
        country: { vi: 'Âu Mỹ' },
        mediaType: 'movie',
        score: 7.4,
        year: 2024,
        maxRes: '4K',
        viDub: true,
        viSubs: true,
        hlsUrl: '/api/hls/abc/master.m3u8',
      },
      episodes: [],
      playable: true,
    },
    '/api/title/naruto-shippuden': {
      movie: {
        slug: 'naruto-shippuden',
        title: { en: 'Naruto Shippūden', vi: 'Naruto Shippuden' },
        overview: { vi: 'Ninja' },
        poster: { vi: 'https://image.tmdb.org/t/p/w500/ns.jpg' },
        genres: { vi: ['Phim Hoạt Hình'] },
        country: { vi: 'Nhật Bản' },
        mediaType: 'tv',
        epTotal: 500,
        epCount: 3,
      },
      episodes: [
        { season: 0, episode: 1, title: 'OVA', sources: [] },
        {
          season: 2,
          episode: 2,
          title: 'Trận chiến',
          still: 'https://image.tmdb.org/t/p/w780/s2.jpg',
          airDate: '2008-01-01',
          sources: [],
        },
        {
          season: 1,
          episode: 1,
          title: 'Trở về',
          still: 'https://image.tmdb.org/t/p/w780/s1.jpg',
          airDate: '2007-02-15',
          sources: [],
        },
      ],
    },
  });

  const movie = await plugin.details({ path: '/movie/mafia-wars' });
  assert.equal(movie.title, 'Cuộc Chiến Mafia');
  assert.deepEqual(movie.alternativeNames, ['Mafia Wars']);
  assert.equal(movie.banner, 'https://image.tmdb.org/t/p/w1280/b.jpg');
  assert.equal(movie.ratingOutOfFive, 3.7);
  assert.equal(movie.status, 'Completed');
  assert.equal(movie.layout, 'flat');
  assert.deepEqual(movie.genres, ['Phim Hành Động', 'Phim Hình Sự', 'Âu Mỹ']);
  assert.equal(movie.chapters.length, 1);
  assert.equal(movie.chapters[0].path, '/watch/mafia-wars');
  assert.equal(movie.chapters[0].title, 'Full (4K · TM | PD)');
  assert.equal(movie.chapters[0].releaseLabel, '2024');

  const series = await plugin.details({ path: '/movie/naruto-shippuden' });
  assert.equal(series.layout, 'volume');
  assert.equal(series.status, 'Ongoing');
  assert.deepEqual(
    series.chapters.map(ch => ({
      title: ch.title,
      path: ch.path,
      page: ch.page,
      releaseLabel: ch.releaseLabel,
    })),
    [
      {
        title: 'Tập 1: Trở về',
        path: '/watch/naruto-shippuden?e=s01e01',
        page: 'Mùa 1',
        releaseLabel: '2007-02-15',
      },
      {
        title: 'Tập 2: Trận chiến',
        path: '/watch/naruto-shippuden?e=s02e02',
        page: 'Mùa 2',
        releaseLabel: '2008-01-01',
      },
      {
        title: 'Tập 1: OVA',
        path: '/watch/naruto-shippuden?e=s00e01',
        page: 'Đặc biệt',
        releaseLabel: undefined,
      },
    ],
  );
});

test('Film4k: chapter resolves fresh HLS sources, server preference, ok.ru fallback and checkpoints', async () => {
  const { plugin, requests } = await setup(
    {
      '/api/watch/the-fixers': {
        movie: {
          slug: 'the-fixers',
          backdrop: 'https://image.tmdb.org/t/p/w1280/bg.jpg',
        },
        episodes: [
          {
            season: 1,
            episode: 2,
            still: 'https://image.tmdb.org/t/p/w780/ep2.jpg',
            sources: [
              {
                kind: 'other',
                url: '/api/hls/s1/master.m3u8',
                label: 'Server 1',
              },
              {
                kind: 'other',
                url: '/api/hls/s2/master.m3u8',
                label: 'Server 2',
              },
            ],
          },
        ],
      },
      '/api/watch/legacy-okru': {
        movie: { slug: 'legacy-okru', okruId: '123456789' },
        episodes: [],
        sources: [],
      },
      '/api/watch/no-stream': {
        movie: { slug: 'no-stream' },
        episodes: [],
        sources: [],
      },
    },
    { domain: 'https://film4k.pl', serverIndex: '1', enableDebug: true },
  );

  const ep = await plugin.chapter({
    work: '/movie/the-fixers',
    path: '/watch/the-fixers?e=s01e02',
  });
  assert.equal(requests[0].url.origin, 'https://film4k.pl');
  assert.equal(ep.state, 'ready');
  assert.equal(ep.contentType, 'video');
  assert.equal(ep.noCache, true);
  assert.equal(ep.noPrefetch, true);
  assert.match(ep.html || '', /<meta name="nekori-video-mode" content="lazy">/);
  assert.match(
    ep.html || '',
    /<meta name="nekori-video-poster" content="https:\/\/image\.tmdb\.org\/t\/p\/w780\/ep2\.jpg">/,
  );
  // Server 2 prioritized first due to serverIndex='1'
  const sourcesMatch = (ep.html || '').match(/data-sources="([^"]+)"/);
  assert.ok(sourcesMatch);
  const decodedSources = JSON.parse(
    sourcesMatch[1].replace(/&quot;/g, '"').replace(/&amp;/g, '&'),
  );
  assert.deepEqual(
    decodedSources.map(s => s.url),
    [
      'https://film4k.pl/api/hls/s2/master.m3u8',
      'https://film4k.pl/api/hls/s1/master.m3u8',
    ],
  );

  const okru = await plugin.chapter({
    work: '/movie/legacy-okru',
    path: '/watch/legacy-okru',
  });
  assert.equal(okru.state, 'ready');
  assert.match(
    okru.html || '',
    /<meta name="nekori-video-url" content="https:\/\/ok\.ru\/videoembed\/123456789">/,
  );

  const missing = await plugin.chapter({
    work: '/movie/no-stream',
    path: '/watch/no-stream',
  });
  assert.equal(missing.state, 'checkpoint');
  assert.equal(missing.noCache, true);
  assert.equal(missing.noPrefetch, true);
  assert.ok(missing.message);

  assert.equal(
    (await plugin.resolveUrl({ path: '/movie/the-fixers', kind: 'work' })).url,
    'https://film4k.pl/movie/the-fixers',
  );
  assert.equal(
    (
      await plugin.resolveUrl({
        path: '/watch/the-fixers?e=s01e02',
        kind: 'chapter',
      })
    ).url,
    'https://film4k.pl/watch/the-fixers?e=s01e02',
  );
});

test('Film4k: HTTP errors and Cloudflare challenges surface clean status errors', async () => {
  const { plugin } = await setup({
    '/api/home': () =>
      new Response('<html><title>Just a moment...</title></html>', {
        status: 403,
        headers: { 'cf-mitigated': 'challenge' },
      }),
  });
  await assert.rejects(
    () => plugin.homepageAction({ action: { type: 'latest' }, page: 1 }),
    err => err.status === 403 && /Cloudflare/i.test(err.message),
  );
});

test('Film4k webview HLS helpers: PNG unwrapping (after-IEND & raWa) and master playlist transforms', async () => {
  const { isTextRequest, stripPngWrapper, transformMasterPlaylist } =
    await import('../../plugins/vietnamese/Film4k/webview/hls.ts');

  const pngSig = new Uint8Array([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  ]);
  const makeChunk = (type, payload) => {
    const out = new Uint8Array(12 + payload.length);
    new DataView(out.buffer).setUint32(0, payload.length, false);
    for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
    out.set(payload, 8);
    return out;
  };
  const concat = (...parts) => {
    const total = parts.reduce((sum, p) => sum + p.length, 0);
    const out = new Uint8Array(total);
    let pos = 0;
    for (const p of parts) {
      out.set(p, pos);
      pos += p.length;
    }
    return out;
  };

  const payload = new Uint8Array([
    0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70,
  ]);

  // 1. After-IEND format (used by /apng/ segments)
  const afterIend = concat(
    pngSig,
    makeChunk('IHDR', new Uint8Array(13)),
    makeChunk('IEND', new Uint8Array(0)),
    payload,
  );
  assert.deepEqual(new Uint8Array(stripPngWrapper(afterIend.buffer)), payload);

  // 2. raWa custom chunk format
  const rawa = concat(
    pngSig,
    makeChunk('IHDR', new Uint8Array(13)),
    makeChunk('raWa', payload),
    makeChunk('IEND', new Uint8Array(0)),
  );
  assert.deepEqual(new Uint8Array(stripPngWrapper(rawa.buffer)), payload);

  // 3. Raw non-PNG payload passes through untouched
  assert.deepEqual(new Uint8Array(stripPngWrapper(payload.buffer)), payload);

  // 4. Master playlist transform: drops duplicate ec-3 variant in stereoOnly mode & enables Vietnamese sub
  const master = [
    '#EXTM3U',
    '#EXT-X-VERSION:7',
    '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",NAME="ViE (Stereo)",LANGUAGE="vie",CHANNELS="2",DEFAULT=YES,AUTOSELECT=YES,URI="/api/hls/t/a1.m3u8"',
    '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud-ec3",NAME="ViE (6ch)",LANGUAGE="vie",CHANNELS="6",DEFAULT=YES,AUTOSELECT=YES,URI="/api/hls/t/a0.m3u8"',
    '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="sub",NAME="English",LANGUAGE="eng",DEFAULT=NO,AUTOSELECT=NO,URI="/api/hls/t/s1.m3u8"',
    '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="sub",NAME="Vietnamese",LANGUAGE="vie",DEFAULT=NO,AUTOSELECT=NO,URI="/api/hls/t/s0.m3u8"',
    '#EXT-X-STREAM-INF:BANDWIDTH=11000000,RESOLUTION=3840x2160,CODECS="hev1.2.4.L153.B0,mp4a.40.2",AUDIO="aud",SUBTITLES="sub"',
    '/api/hls/t/v.m3u8',
    '#EXT-X-STREAM-INF:BANDWIDTH=11000000,RESOLUTION=3840x2160,CODECS="hev1.2.4.L153.B0,ec-3",AUDIO="aud-ec3",SUBTITLES="sub"',
    '/api/hls/t/v.m3u8',
  ].join('\n');

  const stereoTransformed = transformMasterPlaylist(master, {
    stereoOnly: true,
    autoViSub: true,
  });
  assert.doesNotMatch(stereoTransformed, /aud-ec3/);
  assert.doesNotMatch(stereoTransformed, /ec-3/);
  assert.match(
    stereoTransformed,
    /LANGUAGE="vie",DEFAULT=YES,AUTOSELECT=YES,URI="\/api\/hls\/t\/s0\.m3u8"/,
  );
  assert.match(
    stereoTransformed,
    /LANGUAGE="eng",DEFAULT=NO,AUTOSELECT=NO,URI="\/api\/hls\/t\/s1\.m3u8"/,
  );

  const originalTransformed = transformMasterPlaylist(master, {
    stereoOnly: false,
    autoViSub: false,
  });
  assert.match(originalTransformed, /aud-ec3/);
  assert.match(
    originalTransformed,
    /LANGUAGE="vie",DEFAULT=NO,AUTOSELECT=NO,URI="\/api\/hls\/t\/s0\.m3u8"/,
  );

  // 5. Text vs binary request classification
  assert.equal(isTextRequest('https://film4k.pl/api/subs/a.vtt', {}), true);
  assert.equal(
    isTextRequest('https://film4k.pl/apng/abc123', {
      responseType: 'arraybuffer',
    }),
    false,
  );
  assert.equal(
    isTextRequest('https://film4k.pl/api/hls/abc/master.m3u8', {
      type: 'manifest',
    }),
    true,
  );
});
