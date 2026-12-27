import {
  type Chapter,
  ChapterLayout,
  ChapterState,
  ContentType,
  ContentWarning,
  type Context,
  definePlugin,
  type FilterNode,
  HomepageType,
  InputType,
  NekoriEvents,
  type Option,
  type Page,
  type Values,
  type Work,
  WorkStatus,
} from '@nekori/api/plugin';
import { getUserAgent } from '@nekori/utils';
import { type CheerioAPI, load as loadCheerio } from 'cheerio';

const BASE_URL = 'https://www.fanfiction.net';

const GENRE_OPTIONS = [
  { label: 'Adventure', value: '6' },
  { label: 'Angst', value: '10' },
  { label: 'Crime', value: '18' },
  { label: 'Drama', value: '4' },
  { label: 'Family', value: '19' },
  { label: 'Fantasy', value: '14' },
  { label: 'Friendship', value: '21' },
  { label: 'General', value: '1' },
  { label: 'Horror', value: '8' },
  { label: 'Humor', value: '3' },
  { label: 'Hurt/Comfort', value: '20' },
  { label: 'Mystery', value: '7' },
  { label: 'Parody', value: '9' },
  { label: 'Poetry', value: '5' },
  { label: 'Romance', value: '2' },
  { label: 'Sci-Fi', value: '13' },
  { label: 'Spiritual', value: '15' },
  { label: 'Supernatural', value: '11' },
  { label: 'Suspense', value: '12' },
  { label: 'Tragedy', value: '16' },
  { label: 'Western', value: '17' },
] as const;

const KNOWN_GENRES = new Set<string>(GENRE_OPTIONS.map(({ label }) => label));

const FANDOM_CATEGORIES: Record<string, string> = {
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

const filters = [
  {
    key: 'fandoms',
    type: InputType.MultiText,
    label: 'Fandoms / Crossovers (Naruto, Naruto & Bleach, or a site path)',
    defaultValue: [],
    autocomplete: true,
  },
  {
    key: 'sort',
    type: InputType.Picker,
    label: 'Archive sort (without keywords)',
    defaultValue: '4',
    options: [
      { label: 'Sort: Update Date', value: '1' },
      { label: 'Publish Date', value: '2' },
      { label: 'Reviews', value: '3' },
      { label: 'Favorites', value: '4' },
      { label: 'Follows', value: '5' },
    ],
  },
  {
    key: 'timeRange',
    type: InputType.Picker,
    label: 'Archive time range (without keywords)',
    defaultValue: '0',
    options: [
      { label: 'Time Range: All', value: '0' },
      { label: 'Updated within 24 hours', value: '1' },
      { label: 'Updated within 1 week', value: '2' },
      { label: 'Updated within 1 month', value: '3' },
      { label: 'Updated within 6 months', value: '4' },
      { label: 'Updated within 1 Year', value: '5' },
      { label: 'Published within 24 hours', value: '11' },
      { label: 'Published within 1 week', value: '12' },
      { label: 'Published within 1 month', value: '13' },
      { label: 'Published within 6 months', value: '14' },
      { label: 'Published within 1 Year', value: '15' },
    ],
  },
  {
    key: 'rating',
    type: InputType.Picker,
    label: 'Rating',
    defaultValue: '103',
    options: [
      { label: 'Rated K -> T', value: '103' },
      { label: 'Rating: All', value: '10' },
      { label: 'Rated K -> K+', value: '102' },
      { label: 'Rated K', value: '1' },
      { label: 'Rated K+', value: '2' },
      { label: 'Rated T', value: '3' },
      { label: 'Rated M', value: '4' },
    ],
  },
  {
    key: 'language',
    type: InputType.Picker,
    label: 'Language',
    defaultValue: '0',
    options: [
      { label: 'Language: All', value: '0' },
      { label: 'English', value: '1' },
      { label: 'Español', value: '2' },
      { label: 'Français', value: '3' },
      { label: 'Deutsch', value: '4' },
      { label: '中文', value: '5' },
      { label: '日本語', value: '6' },
      { label: 'Português', value: '8' },
      { label: 'Русский', value: '10' },
      { label: 'Italiano', value: '11' },
      { label: 'Tiếng Việt', value: '37' },
      { label: 'Bahasa Indonesia', value: '32' },
      { label: '한국어', value: '36' },
      { label: 'Filipino', value: '21' },
      { label: 'Polski', value: '13' },
      { label: 'Türkçe', value: '30' },
    ],
  },
  {
    key: 'genre',
    type: InputType.Picker,
    label: 'Genre (A)',
    defaultValue: '0',
    options: [{ label: 'Genre (A): All', value: '0' }, ...GENRE_OPTIONS],
  },
  {
    key: 'genreB',
    type: InputType.Picker,
    label: 'Genre (B)',
    defaultValue: '0',
    options: [{ label: 'Genre (B): All', value: '0' }, ...GENRE_OPTIONS],
  },
  {
    key: 'length',
    type: InputType.Picker,
    label: 'Archive word count (without keywords)',
    defaultValue: '0',
    options: [
      { label: 'Length: All', value: '0' },
      { label: '< 1k words', value: '1' },
      { label: '< 5k words', value: '2' },
      { label: '> 1k words', value: '3' },
      { label: '> 5k words', value: '4' },
      { label: '> 10k words', value: '5' },
      { label: '> 20k words', value: '6' },
      { label: '> 40k words', value: '7' },
      { label: '> 60k words', value: '8' },
      { label: '> 100k words', value: '9' },
    ],
  },
  {
    key: 'searchSort',
    type: InputType.Picker,
    label: 'Keyword search sort',
    defaultValue: 'dateupdate',
    options: [
      { label: 'Relevance', value: '' },
      { label: 'Update date', value: 'dateupdate' },
      { label: 'Publish date', value: 'datesubmit' },
    ],
  },
  {
    key: 'searchLength',
    type: InputType.Picker,
    label: 'Keyword search word count',
    defaultValue: '0',
    options: [
      { label: 'Any', value: '0' },
      { label: '< 1K', value: '1' },
      { label: '< 5K', value: '2' },
      { label: '5K+', value: '3' },
      { label: '10K+', value: '4' },
      { label: '30K+', value: '5' },
      { label: '50K+', value: '6' },
      { label: '150K+', value: '7' },
      { label: '300K+', value: '8' },
    ],
  },
  {
    key: 'status',
    type: InputType.Picker,
    label: 'Status',
    defaultValue: '0',
    options: [
      { label: 'Status: All', value: '0' },
      { label: 'In-Progress', value: '1' },
      { label: 'Complete', value: '2' },
    ],
  },
] satisfies readonly FilterNode[];

type SuggestionKind = 'fandom' | 'crossovers' | 'pairs';

type SuggestionPageEntry = {
  expires: number;
  options: Option[];
};

const suggestionPages = new Map<string, SuggestionPageEntry>();

function filterText(filters: Values | undefined, key: string): string {
  const value = filters?.[key];
  return typeof value === 'string' ? value.trim() : '';
}

// The filter keeps stable labels/values; the site uses different numeric codes.
const LENGTH_VALUES: Record<string, string> = {
  '1': '11',
  '2': '51',
  '3': '1',
  '4': '5',
  '5': '10',
  '6': '20',
  '7': '40',
  '8': '60',
  '9': '100',
};

const SEARCH_SORT_VALUES: Record<string, string> = {
  '1': 'dateupdate',
  '2': 'datesubmit',
};

const categoryIds = new Map<string, string>();

function selectedFandomPaths(selected: Values | undefined): string[] {
  return Array.isArray(selected?.fandoms)
    ? selected.fandoms
        .filter((value): value is string => typeof value === 'string')
        .map(value => value.trim())
        .filter(Boolean)
    : [];
}

function normalizeFandomPath(
  value: string,
  allowDirectory = false,
): string | undefined {
  let path = value.trim();
  if (/^(?:https?:)?\/\//i.test(path)) {
    const absolute = path.match(
      /^(?:https?:)?\/\/(?:www\.|m\.)?fanfiction\.net(\/[^?#]*)?(?:[?#].*)?$/i,
    );
    if (!absolute) return undefined;
    path = absolute[1] || '/';
  }
  path = `/${path.replace(/^\/+/, '').split(/[?#]/)[0].replace(/\/+$/, '')}/`;
  if (
    /^\/(?:anime|book|cartoon|comic|game|misc|play|movie|tv)\/[^/]+\/$/.test(
      path,
    ) ||
    /^\/[^/]+[-_]Crossovers\/\d+\/\d+\/$/i.test(path) ||
    /^\/j\/\d+\/\d+\/\d+\/$/.test(path) ||
    (allowDirectory && /^\/crossovers\/[^/]+\/\d+\/$/.test(path))
  )
    return path;
  return undefined;
}

async function fetchHtml(ctx: Context, path: string): Promise<string> {
  const url = new URL(path, ctx.baseUrl);
  if (
    !/^(?:www\.|m\.)?fanfiction\.net$/.test(url.hostname) ||
    !/^https?:$/.test(url.protocol) ||
    url.username ||
    url.password
  ) {
    throw new Error('FanFiction: invalid source URL.');
  }
  // FanFiction redirects Android to m.fanfiction.net, which lacks the desktop selectors.
  const userAgent = getUserAgent()
    .replace(/\([^)]*\bAndroid\b[^)]*\)/i, '(X11; Linux x86_64)')
    .replace(/ Mobile\b/i, '');
  const response = await ctx.fetch(url.href, {
    headers: { 'User-Agent': userAgent },
    signal: ctx.signal,
  });
  const body = await response.text();
  if (
    response.headers.get('cf-mitigated') === 'challenge' ||
    /<title[^>]*>\s*(?:Just a moment|Attention Required!)[^<]*<\/title>|window\._cf_chl_opt|\/cdn-cgi\/challenge-platform\/h\//i.test(
      body,
    )
  ) {
    throw new VerificationRequired(
      'FanFiction requires Cloudflare browser verification. Open the source website in the host browser, complete verification, then retry.',
    );
  }
  if (!response.ok) throw new Error(`FanFiction: HTTP ${response.status}.`);
  if (!body.trim()) throw new Error('FanFiction returned empty content.');
  const unavailable =
    /Story Not Found|Unable to locate story|Story is unavailable for reading/i;
  if (
    unavailable.test(body) &&
    unavailable.test(loadCheerio(body)('.gui_warning, #story_error').text())
  ) {
    throw new Error(
      'FanFiction: this story is unavailable or has been removed.',
    );
  }
  return body;
}

class VerificationRequired extends Error {}

async function collectSuggestionPages(
  pages: Promise<Option[]>[],
  signal: AbortSignal,
): Promise<Option[]> {
  return (await collectResults(pages, signal)).flat();
}

async function collectResults<T>(
  pages: Promise<T>[],
  signal: AbortSignal,
): Promise<T[]> {
  // Consume all responses before the operation closes. Never cache a Promise
  // using another operation's expiring ctx.fetch or cancellation signal.
  const settled = await Promise.allSettled(pages);
  if (signal.aborted) throw signal.reason ?? new Error('Cancelled');
  const failed = settled.find(result => result.status === 'rejected');
  if (failed?.status === 'rejected') throw failed.reason;
  const values: T[] = [];
  for (const result of settled) {
    if (result.status === 'fulfilled') values.push(result.value);
  }
  return values;
}

async function fetchSuggestionPage(
  ctx: Context,
  path: string,
  kind: SuggestionKind,
  prefix: string,
): Promise<Option[]> {
  const body = await fetchHtml(ctx, path);
  const $ = loadCheerio(body);
  const options: Option[] = [];
  const seen = new Set<string>();
  $('a[href]').each((_, element) => {
    const anchor = $(element);
    const name = anchor.text().trim();
    const href = anchor.attr('href');
    if (!name || !href) return;
    // Hermes hosts may not provide the browser's URL constructor. Do not
    // silently discard every anchor when that global is unavailable.
    const value = normalizeFandomPath(href, true);
    if (!value) return;
    const isFandom =
      kind === 'fandom' &&
      value.startsWith(path) &&
      Boolean(value.slice(path.length).match(/^[^/]+\/$/));
    const isDirectory =
      kind === 'crossovers' && /^\/crossovers\/[^/]+\/\d+\/$/.test(value);
    const isPair =
      kind === 'pairs' && /^\/[^/]+[-_]Crossovers\/\d+\/\d+\/$/i.test(value);
    if ((!isFandom && !isDirectory && !isPair) || seen.has(value)) return;
    seen.add(value);
    options.push({
      label:
        kind === 'pairs'
          ? /\/0\/$/.test(value)
            ? `${prefix}: All crossovers`
            : `${prefix} & ${name}`
          : `${prefix}: ${name}`,
      value,
    });
  });
  if (!options.length) {
    throw new Error(
      'Fandom suggestions not found. The site may be blocked or its layout may have changed.',
    );
  }
  return options;
}

async function getSuggestionPage(
  ctx: Context,
  path: string,
  kind: SuggestionKind,
  prefix: string,
): Promise<Option[]> {
  const key = `${ctx.baseUrl}:${kind}:${path}`;
  const cached = suggestionPages.get(key);
  if (cached && cached.expires > Date.now()) return cached.options;

  const options = await fetchSuggestionPage(ctx, path, kind, prefix);
  const entry: SuggestionPageEntry = {
    expires: Date.now() + 30 * 60 * 1000,
    options,
  };
  suggestionPages.set(key, entry);
  if (suggestionPages.size > 32) {
    const oldest = suggestionPages.keys().next().value;
    if (oldest !== undefined) suggestionPages.delete(oldest);
  }
  return options;
}

async function getFilterSuggestions(
  ctx: Context,
  filterKey: string,
  query: string,
): Promise<Option[]> {
  if (filterKey !== 'fandoms') return [];

  const input = query.trim().toLowerCase();
  const directPath = normalizeFandomPath(query);
  if (directPath) return [{ label: query.trim(), value: directPath }];
  if (!input) return [];
  const isCrossover = /[&+]|\s+x\s+|\bcrossovers?\b/i.test(input);
  const terms = input
    .replace(/\bcrossovers?\b\s*:?/g, '')
    .replace(
      /^(?:anime|books|cartoons|comics|games|misc|plays|movies|tv):\s*/,
      '',
    )
    .split(/\s+|[&+]/)
    .filter(term => term && term !== 'x');
  if (!terms.length) return [];
  const matches = (option: Option) => {
    const text = `${option.label} ${option.value}`.toLowerCase();
    return terms.every(term => text.includes(term));
  };
  // A category prefix avoids loading all nine indexes when one is sufficient.
  const category = Object.entries(FANDOM_CATEGORIES).filter(([, label]) =>
    input.startsWith(label.toLowerCase() + ':'),
  );
  const catalog = await collectSuggestionPages(
    (category.length ? category : Object.entries(FANDOM_CATEGORIES)).map(
      ([route, label]) =>
        getSuggestionPage(
          ctx,
          `${isCrossover ? '/crossovers' : ''}/${route}/`,
          isCrossover ? 'crossovers' : 'fandom',
          label,
        ),
    ),
    ctx.signal,
  );
  if (!isCrossover) return catalog.filter(matches).slice(0, 20);

  // Crossover indexes link to fandom directories; each directory contains
  // the actual pair/archive URLs, including FanFiction's numeric IDs.
  const seeds = catalog
    .map(option => ({
      option,
      score:
        terms.filter(term => option.label.toLowerCase().includes(term)).length +
        (terms.join(' ') ===
        option.label.replace(/^[^:]+:\s*/, '').toLowerCase()
          ? terms.length
          : 0),
    }))
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3);
  const pairs = await collectSuggestionPages(
    seeds.map(({ option }) =>
      getSuggestionPage(ctx, option.value, 'pairs', option.label),
    ),
    ctx.signal,
  );
  const seen = new Set<string>();
  return pairs
    .filter(option => {
      // The same pair can be linked in reverse order by the two directories.
      const ids = option.value.match(/\/(\d+)\/(\d+)\/$/);
      const key = ids ? ids.slice(1).sort().join(':') : option.value;
      if (!matches(option) || seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, 20);
}

async function resolveFandomPath(ctx: Context, value: string): Promise<string> {
  const input = value.trim();
  const directPath = normalizeFandomPath(input);
  if (directPath) return directPath;
  const suggestions = await getFilterSuggestions(ctx, 'fandoms', input);
  const key = input.toLowerCase();
  const match =
    suggestions.find(
      option =>
        option.label.toLowerCase() === key ||
        option.label.replace(/^[^:]+:\s*/, '').toLowerCase() === key,
    ) || (suggestions.length === 1 ? suggestions[0] : undefined);
  if (!match)
    throw new Error(
      'Select a fandom/crossover suggestion or enter its FanFiction path.',
    );
  return match.value;
}

function extractCoverUrl(baseUrl: string, rawUrl?: string): string | undefined {
  if (
    !rawUrl ||
    rawUrl.includes('d_60_90.jpg') ||
    rawUrl.includes('d_75_100.jpg')
  ) {
    return undefined;
  }
  try {
    const url = new URL(rawUrl, baseUrl);
    if (!/^https?:$/.test(url.protocol) || url.username || url.password)
      return undefined;
    url.pathname = url.pathname.replace(/\/(?:75|60)\/?$/, '/180/');
    return url.href;
  } catch {
    return undefined;
  }
}

function parseNovels($: CheerioAPI, baseUrl: string): Work[] {
  const novels: Work[] = [];
  const seen = new Set<string>();

  $('.z-list').each((_, el) => {
    const $el = $(el);
    const $title = $el.find('a.stitle');
    const name = $title.text().trim();
    const href = $title.attr('href');

    if (!name || !href) return;

    const url = new URL(href, baseUrl);
    const id = url.pathname.match(/^\/s\/(\d+)(?:\/|$)/)?.[1];
    if (
      !id ||
      !/^(?:www\.|m\.)?fanfiction\.net$/.test(url.hostname) ||
      seen.has(id)
    )
      return;
    seen.add(id);

    const $img = $el.find('img.cimage, img.lazy, img.cavatar, img').first();
    const rawCover =
      $img.attr('data-original') || $img.attr('data-src') || $img.attr('src');
    const cover = extractCoverUrl(baseUrl, rawCover);

    novels.push({
      title: name,
      path: href,
      ...(cover ? { cover } : {}),
    });
  });

  return novels;
}

function applyBrowseParams(
  params: URLSearchParams,
  selected: Values | undefined,
  showLatest: boolean,
): void {
  const sort = showLatest ? '1' : filterText(selected, 'sort') || '4';
  if (sort) params.set('srt', sort);

  const timeRange = filterText(selected, 'timeRange');
  if (timeRange && timeRange !== '0') params.set('t', timeRange);
  const rating = filterText(selected, 'rating') || '103';
  if (rating) params.set('r', rating);
  const language = filterText(selected, 'language');
  if (language && language !== '0') params.set('lan', language);
  const genre = filterText(selected, 'genre');
  if (genre && genre !== '0') params.set('g1', genre);
  const genreB = filterText(selected, 'genreB');
  if (genreB && genreB !== '0') params.set('g2', genreB);
  const length = LENGTH_VALUES[filterText(selected, 'length')];
  if (length) params.set('len', length);
  const status = filterText(selected, 'status');
  if (status && status !== '0') params.set('s', status);
}

function applySearchParams(
  params: URLSearchParams,
  selected: Values | undefined,
  categoryId?: string,
): void {
  if (categoryId) params.set('categoryid', categoryId);
  const sort =
    typeof selected?.searchSort === 'string'
      ? selected.searchSort
      : SEARCH_SORT_VALUES[filterText(selected, 'sort')] || 'dateupdate';
  if (sort) params.set('sort', sort);
  const words = filterText(selected, 'searchLength');
  if (words && words !== '0') params.set('words', words);
  const rating = filterText(selected, 'rating') || '103';
  if (rating) params.set('censorid', rating);
  const language = filterText(selected, 'language');
  if (language && language !== '0') params.set('languageid', language);
  const genre = filterText(selected, 'genre');
  if (genre && genre !== '0') params.set('genreid1', genre);
  const genreB = filterText(selected, 'genreB');
  if (genreB && genreB !== '0') params.set('genreid2', genreB);
  const status = filterText(selected, 'status');
  if (status && status !== '0') params.set('statusid', status);
}

async function resolveCategoryId(
  ctx: Context,
  fandomPath: string,
): Promise<string> {
  const cached = categoryIds.get(fandomPath);
  if (cached) return cached;
  const body = await fetchHtml(ctx, fandomPath);
  const match = body.match(/\bcid1\s*[:=]\s*(\d+)/);
  if (!match) {
    throw new Error(
      `Could not find the FanFiction category ID for ${fandomPath}.`,
    );
  }
  categoryIds.set(fandomPath, match[1]);
  return match[1];
}

async function resolveFandomPaths(
  ctx: Context,
  selected: Values,
): Promise<string[]> {
  const paths = await collectResults(
    selectedFandomPaths(selected).map(path => resolveFandomPath(ctx, path)),
    ctx.signal,
  );
  return [...new Set(paths)];
}

async function fetchWorks(
  ctx: Context,
  paths: string[],
  page: number,
): Promise<Page<Work>> {
  const works = new Map<string, Work>();
  let hasNextPage = false;
  for (const path of paths) {
    const body = await fetchHtml(ctx, path);
    const $ = loadCheerio(body);
    const items = parseNovels($, ctx.baseUrl);
    if (
      !items.length &&
      !/No (?:stor(?:y|ies)|results?|entries|matches)(?: were)? found|0 found|did not match any/i.test(
        $('#content_wrapper_inner').text() || $('body').text(),
      )
    ) {
      throw new Error(
        'FanFiction: story listing was not found or its layout changed.',
      );
    }
    for (const work of items) {
      const id =
        new URL(work.path, ctx.baseUrl).pathname.match(/^\/s\/(\d+)/)?.[1] ||
        work.path;
      if (!works.has(id)) works.set(id, work);
    }
    const current = new URL(path, ctx.baseUrl);
    const parameter = current.pathname === '/search/' ? 'ppage' : 'p';
    hasNextPage ||= $('center a[href], .pagination a[href], a[rel="next"]')
      .toArray()
      .some(element => {
        const url = new URL($(element).attr('href') || '', current);
        return (
          url.origin === current.origin &&
          url.pathname === current.pathname &&
          Number(url.searchParams.get(parameter) || 1) > page
        );
      });
  }
  return { items: [...works.values()], hasNextPage };
}

async function browse(
  ctx: Context,
  page: number,
  selected: Values,
  latest: boolean,
) {
  const fandoms = await resolveFandomPaths(ctx, selected);
  if (!fandoms.length) fandoms.push('/book/Harry-Potter/');

  const params = new URLSearchParams();
  applyBrowseParams(params, selected, latest);
  if (page > 1) params.set('p', String(page));

  const query = params.toString();
  return fetchWorks(
    ctx,
    fandoms.map(path => (query ? `${path}?${query}` : path)),
    page,
  );
}

function storyRef(ctx: Context, path: string) {
  const url = new URL(path, ctx.baseUrl);
  const match = url.pathname.match(/^\/s\/(\d+)(?:\/(\d+)(?:\/[^?#]*)?)?\/?$/);
  if (
    !match ||
    !/^(?:www\.|m\.)?fanfiction\.net$/.test(url.hostname) ||
    !/^https?:$/.test(url.protocol) ||
    !Number.isSafeInteger(Number(match?.[2] || 1)) ||
    Number(match?.[2] || 1) <= 0 ||
    url.username ||
    url.password
  ) {
    throw new Error('FanFiction: invalid story/chapter path.');
  }
  return { id: match[1], chapter: Number(match[2] || 1), url };
}

export default definePlugin(
  {
    apiVersion: 3,
    id: 'fanfiction.net',
    name: 'FanFiction.Net',
    version: '1.1.0',
    baseUrl: BASE_URL,
    assets: { icon: 'icon.png' },
    defaultContentType: ContentType.Novel,
    contentWarning: ContentWarning.Unspecified,
    hostPermissions: [
      'https://www.fanfiction.net/*',
      'https://m.fanfiction.net/*',
    ],
    imageRequestInit: { headers: { Referer: BASE_URL + '/' } },
    rateLimits: [{ permits: 3, periodMs: 1000, intervalMs: 100 }],
    renderHomepage: () => [
      { type: HomepageType.Popular },
      { type: HomepageType.Latest },
    ],
    getFilters: (): readonly FilterNode[] => filters,
    getSettings: () => [],

    async search({ ctx, query, page, filters: selected }) {
      const keyword = query.trim();
      // FanFiction requires keywords on /search/, so filter-only requests use browse.
      if (!keyword) {
        return browse(ctx, page, selected, false);
      }

      const fandoms = await resolveFandomPaths(ctx, selected);
      if (fandoms.some(path => /\/\d+\/[1-9]\d*\/$/.test(path))) {
        throw new Error(
          'FanFiction keyword search cannot restrict an exact crossover pair. Clear the keyword to browse the selected crossover.',
        );
      }
      const ids = await collectResults(
        fandoms.map(path => resolveCategoryId(ctx, path)),
        ctx.signal,
      );
      const categories = ids.length
        ? fandoms.map((path, index) => ({
            id: ids[index],
            crossover: /Crossovers\/|^\/j\//i.test(path),
          }))
        : [{ id: undefined, crossover: false }];
      const paths = categories.map(category => {
        const params = new URLSearchParams({
          keywords: keyword,
          ready: '1',
          type: 'story',
        });
        if (page > 1) params.set('ppage', String(page));
        applySearchParams(params, selected, category.id);
        if (category.crossover) {
          params.set('formatid', '1');
        }
        return `/search/?${params.toString()}`;
      });
      return fetchWorks(ctx, paths, page);
    },

    async details({ ctx, path }) {
      const ref = storyRef(ctx, path);
      const body = await fetchHtml(ctx, ref.url.href);
      const $ = loadCheerio(body);
      if (!$('#profile_top').length)
        throw new Error('FanFiction: story metadata was not found.');

      const name =
        $('#profile_top b.xcontrast_0').first().text().trim() ||
        $('#profile_top b').first().text().trim() ||
        '';
      if (!name) throw new Error('FanFiction: story title was not found.');

      const author =
        $('#profile_top a[href*="/u/"]').first().text().trim() || undefined;

      const summary =
        $('#profile_top div.xcontrast_txt').text().trim() ||
        $('#profile_top div.xcontrast_0').text().trim() ||
        $('#profile_top > div').first().text().trim() ||
        undefined;

      const $img = $(
        '#profile_top img.cimage, #profile_top img.lazy, #profile_top img.cavatar, #profile_top img',
      ).first();
      const rawCover =
        $img.attr('data-original') || $img.attr('data-src') || $img.attr('src');
      const cover = extractCoverUrl(ctx.baseUrl, rawCover);

      const infoText =
        $(
          '#profile_top span.xgray, #profile_top span.xgroups, #profile_top div.xcontrast_2, #profile_top span.xcontrast_2',
        ).text() || $('#profile_top').text();

      const status = infoText.includes('Status: Complete')
        ? WorkStatus.Completed
        : WorkStatus.Ongoing;

      const matchedGenres: string[] = [];
      if (infoText.includes('Hurt/Comfort')) matchedGenres.push('Hurt/Comfort');
      const infoParts = infoText.split(/\s+-\s+/);
      for (const part of infoParts) {
        const subParts = part.split('/').map(s => s.trim());
        for (const sub of subParts) {
          if (KNOWN_GENRES.has(sub) && !matchedGenres.includes(sub)) {
            matchedGenres.push(sub);
          }
        }
      }

      const storyId = ref.id;

      const chapters: Chapter[] = [];
      const $options = $('#chap_select').first().find('option');
      if ($options.length > 0) {
        $options.each((idx, el) => {
          const $opt = $(el);
          const chapterNum = $opt.attr('value') || String(idx + 1);
          if (!/^[1-9]\d*$/.test(chapterNum))
            throw new Error('FanFiction: invalid chapter number.');
          if (chapters.some(chapter => chapter.number === Number(chapterNum)))
            return;
          const chapterTitle = $opt.text().trim();
          chapters.push({
            title: chapterTitle || `Chapter ${chapterNum}`,
            path: `/s/${storyId}/${chapterNum}/`,
            number: Number(chapterNum) || idx + 1,
          });
        });
      } else if (storyId) {
        const count = Number(
          infoText.match(/Chapters:\s*([\d,]+)/)?.[1]?.replace(/,/g, '') || 1,
        );
        if (count > 1)
          throw new Error(
            'FanFiction: chapter selector is missing for a multi-chapter story.',
          );
        chapters.push({
          title: name || 'Chapter 1',
          path: `/s/${storyId}/1/`,
          number: 1,
        });
      }

      chapters.sort((a, b) => (a.number ?? 0) - (b.number ?? 0));
      const count = Number(
        infoText.match(/Chapters:\s*([\d,]+)/)?.[1]?.replace(/,/g, '') ||
          chapters.length,
      );
      if (chapters.length !== count)
        throw new Error('FanFiction: chapter list is incomplete.');

      return {
        title: name,
        path,
        ...(cover ? { cover } : {}),
        ...(author ? { authors: [author] } : {}),
        ...(summary ? { summary } : {}),
        status,
        ...(matchedGenres.length > 0 ? { genres: matchedGenres } : {}),
        layout: ChapterLayout.Flat,
        chapters,
      };
    },

    async chapter({ ctx, work, path }) {
      const ref = storyRef(ctx, path);
      if (storyRef(ctx, work).id !== ref.id)
        throw new Error('FanFiction: chapter does not belong to this work.');
      let body: string;
      try {
        body = await fetchHtml(ctx, ref.url.href);
      } catch (error) {
        if (ctx.signal.aborted) throw error;
        if (!(error instanceof VerificationRequired)) throw error;
        return {
          state: ChapterState.Checkpoint,
          message: error.message,
          noCache: true,
          noPrefetch: true,
        };
      }
      const $ = loadCheerio(body);

      const $story = $('#storytext');
      if ($story.length === 0) {
        throw new Error('FanFiction: chapter content was not found.');
      }

      $story
        .find(
          'script, style, iframe, object, embed, form, input, button, svg, [hidden]',
        )
        .remove();
      $story.find('*').each((_, element) => {
        const node = $(element);
        const src = node.attr('data-src') || node.attr('src');
        for (const attribute of Object.keys(element.attribs))
          node.removeAttr(attribute);
        if (element.tagName === 'img') {
          const url = src ? new URL(src, ref.url) : undefined;
          if (
            url &&
            /^https?:$/.test(url.protocol) &&
            !url.username &&
            !url.password
          )
            node.attr('src', url.href);
          else node.remove();
        } else if (
          !/^(p|br|hr|div|span|b|strong|em|i|u|s|blockquote|h[1-6]|ruby|rt|rp)$/.test(
            element.tagName,
          )
        ) {
          node.replaceWith(node.contents());
        }
      });
      const html = $story.html() || '';
      if (!$story.text().trim() && !$story.find('img[src]').length)
        throw new Error('FanFiction: chapter content is empty.');

      return {
        state: ChapterState.Ready,
        contentType: ContentType.Novel,
        origin: ctx.baseUrl,
        html,
      };
    },

    resolveUrl: ({ ctx, path }) => storyRef(ctx, path).url.href,
  },
  events => {
    events.handle(
      NekoriEvents.HomepageAction,
      ({ ctx, page, filters: selected, action }) =>
        browse(ctx, page, selected, action.type === HomepageType.Latest),
    );
    events.handle(
      NekoriEvents.InputAutocomplete,
      ({ ctx, kind, key, query }) =>
        kind === 'setting' ? [] : getFilterSuggestions(ctx, key, query),
    );
  },
);
