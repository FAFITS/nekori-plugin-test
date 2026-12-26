import {
  assertNoChallenge,
  type Chapter,
  ChapterLayout,
  ChapterState,
  checkResponse,
  ContentType,
  ContentWarning,
  type Context,
  createPluginError,
  definePlugin,
  type Details,
  type FilterNode,
  HomepageType,
  InputType,
  isChallengeHtml,
  NekoriEvents,
  type Option,
  PluginError,
  type Values,
  type WebViewPage,
  type Work,
  WorkStatus,
} from '@nekori/api/plugin';
import { getUserAgent } from '@nekori/utils';
import { webview } from '@nekori/webview';
import { type CheerioAPI, load as loadCheerio } from 'cheerio';

const BASE_URL = 'https://www.fanfiction.net';
const WEBVIEW_HIDDEN_WAIT_MS = 5_000;
const WEBVIEW_CHALLENGE_WAIT_MS = 180_000;
const WEBVIEW_TIMEOUT_MS =
  WEBVIEW_HIDDEN_WAIT_MS + WEBVIEW_CHALLENGE_WAIT_MS + 30_000;
const WEBVIEW_POLL_MS = 250;

// The page title is no longer a Cloudflare challenge title and the DOM has
// finished parsing (a challenge redirect can change the title before the body).
const WEBVIEW_READY_SCRIPT = `const title = (document.title || '').trim().toLowerCase();
const ready =
  document.readyState === 'interactive' || document.readyState === 'complete';
return (
  ready &&
  title.length > 0 &&
  ![
    'bot verification',
    'you are being redirected...',
    'un instant...',
    'one moment...',
    'just a moment...',
    'redirecting...',
    'attention required! | cloudflare',
  ].includes(title) &&
  !/\\bcloudflare\\b/.test(title)
);`;

const WEBVIEW_SNAPSHOT_SCRIPT = `return {
  html: document.documentElement ? document.documentElement.outerHTML : '',
  url: location.href,
};`;

type WebViewSnapshot = { html: string; url: string };

function browserHeaders(ctx: Context): Record<string, string> {
  const headers: Record<string, string> = {
    Accept:
      'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
    'Accept-Language': 'en-US,en;q=0.9',
    'Upgrade-Insecure-Requests': '1',
    'Sec-Fetch-Dest': 'document',
    'Sec-Fetch-Mode': 'navigate',
    'Sec-Fetch-Site': 'none',
    'Sec-Fetch-User': '?1',
    Referer: `${ctx.baseUrl}/`,
  };
  const userAgent = getUserAgent();
  if (userAgent) headers['User-Agent'] = userAgent;
  return headers;
}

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
    label: 'Sort By',
    defaultValue: '1',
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
    label: 'Time Range',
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
    label: 'Length',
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
  options: Promise<Option[]>;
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

function isChallengeResponse(
  response: Response,
  body: string,
  requestUrl: string,
): boolean {
  return (
    response.headers.get('cf-mitigated')?.toLowerCase() === 'challenge' ||
    isChallengeHtml(body, requestUrl, response.url || requestUrl)
  );
}

function webViewErrorText(error: unknown): string {
  if (!error || typeof error !== 'object') return '';
  const candidate = error as { code?: unknown; message?: unknown };
  return `${String(candidate.code ?? '')} ${String(candidate.message ?? '')}`;
}

function isWebViewTimeout(error: unknown): boolean {
  const text = webViewErrorText(error);
  return (
    text.includes('WEBVIEW_TIMEOUT') ||
    text.includes('WebView condition timed out')
  );
}

function isWebViewNavigationChanged(error: unknown): boolean {
  return webViewErrorText(error).includes('WEBVIEW_NAVIGATION_CHANGED');
}

async function readWebViewSnapshot(
  page: WebViewPage,
): Promise<WebViewSnapshot | undefined> {
  const snapshot = await page.evaluate<WebViewSnapshot>(
    WEBVIEW_SNAPSHOT_SCRIPT,
  );
  if (!snapshot || typeof snapshot.html !== 'string') return undefined;
  return {
    html: snapshot.html,
    url: typeof snapshot.url === 'string' ? snapshot.url : '',
  };
}

function usableWebViewHtml(
  snapshot: WebViewSnapshot | undefined,
  requestUrl: string,
): string | undefined {
  if (!snapshot || !snapshot.html.trim()) return undefined;
  if (isChallengeHtml(snapshot.html, requestUrl, snapshot.url || requestUrl)) {
    return undefined;
  }
  return snapshot.html;
}

async function tryReadWebViewHtml(
  page: WebViewPage,
  url: string,
): Promise<string | undefined> {
  try {
    return usableWebViewHtml(await readWebViewSnapshot(page), url);
  } catch (error) {
    if (isWebViewNavigationChanged(error)) return undefined;
    throw error;
  }
}

async function waitForReadyWebViewHtml(
  page: WebViewPage,
  url: string,
  timeoutMs: number,
): Promise<string | undefined> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) return undefined;
    try {
      await page.waitFor(WEBVIEW_READY_SCRIPT, null, {
        timeout: remaining,
        interval: WEBVIEW_POLL_MS,
      });
      const html = await tryReadWebViewHtml(page, url);
      if (html) return html;
      // Readiness was true but the snapshot still was not usable (for example
      // a document navigation raced the snapshot). Poll again within budget.
    } catch (error) {
      if (isWebViewTimeout(error)) return undefined;
      if (!isWebViewNavigationChanged(error)) throw error;
    }
    const pause = Math.min(WEBVIEW_POLL_MS, deadline - Date.now());
    if (pause <= 0) return undefined;
    await new Promise<void>(resolve => setTimeout(resolve, pause));
  }
}

async function fetchHtmlWithWebView(
  ctx: Context,
  url: string,
): Promise<string | undefined> {
  try {
    return await webview.run(
      {
        signal: ctx.signal,
        timeout: WEBVIEW_TIMEOUT_MS,
        allowedOrigin: ctx.baseUrl,
      },
      async page => {
        await page.load(url, {
          headers: { 'Accept-Language': 'en-US,en;q=0.9' },
          waitUntil: 'domcontentloaded',
        });

        let html = await tryReadWebViewHtml(page, url);
        if (html) return html;

        // Let a purely automatic JS challenge finish while still hidden.
        html = await waitForReadyWebViewHtml(page, url, WEBVIEW_HIDDEN_WAIT_MS);
        if (html) return html;

        // Interactive challenges (Turnstile) need a visible, foreground page.
        // Android requires a foreground Activity; Electron shows its window.
        await page.show();
        try {
          html = await waitForReadyWebViewHtml(
            page,
            url,
            WEBVIEW_CHALLENGE_WAIT_MS,
          );
          return html;
        } finally {
          await page.hide().catch(() => undefined);
        }
      },
    );
  } catch {
    ctx.signal.throwIfAborted();
    return undefined;
  }
}

async function fetchHtml(ctx: Context, path: string): Promise<string> {
  const url = `${ctx.baseUrl}${path}`;
  let response: Response;
  try {
    response = await ctx.fetch(url, {
      headers: browserHeaders(ctx),
      signal: ctx.signal,
    });
  } catch (error) {
    ctx.signal.throwIfAborted();
    // Android's native Cloudflare interceptor can reject its hidden WebView
    // attempt (for example when the site asks for interaction). Give the
    // plugin WebView a visible chance to complete verification too.
    const html = await fetchHtmlWithWebView(ctx, url);
    if (html !== undefined) return html;
    throw error;
  }
  const body = await response.text();
  if (isChallengeResponse(response, body, url)) {
    const html = await fetchHtmlWithWebView(ctx, url);
    if (html !== undefined) return html;
    throw createPluginError(PluginError.Captcha, {
      status: response.status || 403,
      url: response.url || url,
    });
  }
  checkResponse(response);
  assertNoChallenge(body, url, response.url);
  return body;
}

async function collectSuggestionPages(
  pages: Promise<Option[]>[],
  timeoutMs: number,
  signal: AbortSignal,
): Promise<Option[]> {
  if (!pages.length) return [];
  const options: Option[][] = [];
  let failure: unknown;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onAbort: (() => void) | undefined;
  const pending = pages.map((page, index) =>
    page.then(
      result => {
        options[index] = result;
      },
      error => {
        failure = error;
      },
    ),
  );
  try {
    await Promise.race([
      Promise.all(pending),
      new Promise<void>(resolve => {
        timer = setTimeout(resolve, timeoutMs);
      }),
      new Promise<void>((_, reject) => {
        onAbort = () => reject(signal.reason ?? new Error('Cancelled'));
        if (signal.aborted) onAbort();
        else signal.addEventListener('abort', onAbort, { once: true });
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    if (onAbort) signal.removeEventListener('abort', onAbort);
  }
  const collected = options.flat();
  if (!collected.length) {
    throw (
      failure ||
      new Error('FanFiction suggestions timed out. Please try again.')
    );
  }
  return collected;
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
  const cached = suggestionPages.get(path);
  if (cached && cached.expires > Date.now()) return cached.options;

  const entry: SuggestionPageEntry = {
    expires: Date.now() + 30 * 60 * 1000,
    options: fetchSuggestionPage(ctx, path, kind, prefix),
  };
  suggestionPages.set(path, entry);
  if (suggestionPages.size > 32) {
    const oldest = suggestionPages.keys().next().value;
    if (oldest !== undefined) suggestionPages.delete(oldest);
  }
  try {
    return await entry.options;
  } catch (error) {
    // A failed request or challenge page must be retried on the next query.
    if (suggestionPages.get(path) === entry) suggestionPages.delete(path);
    throw error;
  }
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
  // Load independent indexes together to fit the host's suggestion timeout.
  // Cached promises also share these requests across successive keystrokes.
  const catalog = await collectSuggestionPages(
    Object.entries(FANDOM_CATEGORIES).map(([route, label]) =>
      getSuggestionPage(
        ctx,
        `${isCrossover ? '/crossovers' : ''}/${route}/`,
        isCrossover ? 'crossovers' : 'fandom',
        label,
      ),
    ),
    2800,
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
    1400,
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
  // Upgrade thumbnail sizes (e.g. /75/, /60/, /90/) to high-resolution /180/
  let upgraded = rawUrl
    .replace(/\/75\/?$/, '/180/')
    .replace(/\/60\/?$/, '/180/');
  if (upgraded.startsWith('//')) {
    upgraded = `https:${upgraded}`;
  } else if (upgraded.startsWith('/')) {
    upgraded = `${baseUrl}${upgraded}`;
  }
  return upgraded;
}

function parseNovels($: CheerioAPI, baseUrl: string): Work[] {
  const novels: Work[] = [];

  $('.z-list').each((_, el) => {
    const $el = $(el);
    const $title = $el.find('a.stitle');
    const name = $title.text().trim();
    const href = $title.attr('href');

    if (!name || !href) return;

    let path = href.startsWith('http') ? href.replace(baseUrl, '') : href;
    if (!path.startsWith('/')) path = `/${path}`;

    const $img = $el.find('img.cimage, img.lazy, img.cavatar, img').first();
    const rawCover =
      $img.attr('data-original') || $img.attr('data-src') || $img.attr('src');
    const cover = extractCoverUrl(baseUrl, rawCover);

    novels.push({
      title: name,
      path,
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
  const sort = showLatest ? '1' : filterText(selected, 'sort') || '1';
  if (sort) params.set('srt', sort);

  const timeRange = filterText(selected, 'timeRange');
  if (timeRange && timeRange !== '0') params.set('t', timeRange);
  const rating = filterText(selected, 'rating');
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
  const sort = SEARCH_SORT_VALUES[filterText(selected, 'sort')];
  if (sort) params.set('sort', sort);
  const rating = filterText(selected, 'rating');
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

class FanFictionNet {
  constructor(private readonly ctx: Context) {}

  async browse(
    pageNo: number,
    selected: Values | undefined,
    latest: boolean,
  ): Promise<{ items: Work[]; hasNextPage: boolean }> {
    const selectedFandoms = selectedFandomPaths(selected);
    const paths = selectedFandoms.length
      ? selectedFandoms
      : ['/book/Harry-Potter/'];
    const fandomPaths = [
      ...new Set(
        await Promise.all(paths.map(path => resolveFandomPath(this.ctx, path))),
      ),
    ];

    const params = new URLSearchParams();
    applyBrowseParams(params, selected, latest);
    if (pageNo > 1) params.set('p', String(pageNo));

    const query = params.toString();
    const novels: Work[] = [];
    const seen = new Set<string>();
    for (const fandomPath of fandomPaths) {
      const history = await fetchHtml(
        this.ctx,
        `${fandomPath}${query ? `?${query}` : ''}`,
      );
      const $ = loadCheerio(history);
      for (const novel of parseNovels($, this.ctx.baseUrl)) {
        if (seen.has(novel.path)) continue;
        seen.add(novel.path);
        novels.push(novel);
      }
    }
    return { items: novels, hasNextPage: novels.length > 0 };
  }

  async search(
    searchTerm: string,
    pageNo: number,
    selected: Values | undefined,
  ): Promise<{ items: Work[]; hasNextPage: boolean }> {
    const keyword = searchTerm.trim();
    const hasFilters = Boolean(selected && Object.keys(selected).length);
    // FanFiction's /search endpoint requires keywords. Filter-only submissions
    // browse the selected fandom(s) with the same filters instead.
    if (!keyword && hasFilters) return this.browse(pageNo, selected, false);

    const selectedFandoms = selectedFandomPaths(selected);
    const fandomPaths = selectedFandoms.length
      ? [
          ...new Set(
            await Promise.all(
              selectedFandoms.map(path => resolveFandomPath(this.ctx, path)),
            ),
          ),
        ]
      : [];
    const categoryIdList = fandomPaths.length
      ? [
          ...new Set(
            await Promise.all(
              fandomPaths.map(path => resolveCategoryId(this.ctx, path)),
            ),
          ),
        ]
      : [undefined];

    const novels: Work[] = [];
    const seen = new Set<string>();
    for (const categoryId of categoryIdList) {
      const params = new URLSearchParams({
        keywords: keyword,
        ready: '1',
        type: 'story',
      });
      if (pageNo > 1) params.set('ppage', String(pageNo));
      applySearchParams(params, selected, categoryId);
      const body = await fetchHtml(this.ctx, `/search/?${params.toString()}`);
      for (const novel of parseNovels(loadCheerio(body), this.ctx.baseUrl)) {
        if (seen.has(novel.path)) continue;
        seen.add(novel.path);
        novels.push(novel);
      }
    }
    return { items: novels, hasNextPage: novels.length > 0 };
  }

  async details(novelPath: string): Promise<Details> {
    const normalizedPath = novelPath.startsWith('/')
      ? novelPath
      : `/${novelPath}`;
    const body = await fetchHtml(this.ctx, normalizedPath);
    const $ = loadCheerio(body);

    const name =
      $('#profile_top b.xcontrast_0').text().trim() ||
      $('#profile_top b').first().text().trim() ||
      $('title').text().split('|')[0].trim() ||
      'Unknown Title';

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
    const cover = extractCoverUrl(this.ctx.baseUrl, rawCover);

    const infoText =
      $(
        '#profile_top span.xgroups, #profile_top div.xcontrast_2, #profile_top span.xcontrast_2',
      ).text() || $('#profile_top').text();

    const status = infoText.includes('Status: Complete')
      ? WorkStatus.Completed
      : WorkStatus.Ongoing;

    const matchedGenres: string[] = [];
    const infoParts = infoText.split(/\s*-\s*/);
    for (const part of infoParts) {
      const subParts = part.split('/').map(s => s.trim());
      for (const sub of subParts) {
        if (KNOWN_GENRES.has(sub) && !matchedGenres.includes(sub)) {
          matchedGenres.push(sub);
        }
      }
    }

    const idMatch = normalizedPath.match(/\/s\/(\d+)/);
    const storyId = idMatch ? idMatch[1] : '';

    const chapters: Chapter[] = [];
    const $options = $('#chap_select').first().find('option');
    if ($options.length > 0) {
      $options.each((idx, el) => {
        const $opt = $(el);
        const chapterNum = $opt.attr('value') || String(idx + 1);
        const chapterTitle = $opt.text().trim();
        chapters.push({
          title: chapterTitle || `Chapter ${chapterNum}`,
          path: `/s/${storyId}/${chapterNum}/`,
          number: Number(chapterNum) || idx + 1,
        });
      });
    } else if (storyId) {
      chapters.push({
        title: name || 'Chapter 1',
        path: `/s/${storyId}/1/`,
        number: 1,
      });
    }

    const xutimes = $('#profile_top span[data-xutime]')
      .map((_, el) => Number($(el).attr('data-xutime')))
      .get()
      .filter(t => !isNaN(t) && t > 0);

    if (xutimes.length > 0 && chapters.length > 0) {
      const latestTime = Math.max(...xutimes);
      const date = new Date(latestTime * 1000);
      if (Number.isFinite(date.getTime())) {
        chapters[chapters.length - 1] = {
          ...chapters[chapters.length - 1],
          releasedAt: date.toISOString(),
        };
      }
    }

    return {
      title: name,
      path: normalizedPath,
      ...(cover ? { cover } : {}),
      ...(author ? { authors: [author] } : {}),
      ...(summary ? { summary } : {}),
      status,
      ...(matchedGenres.length > 0 ? { genres: matchedGenres } : {}),
      layout: ChapterLayout.Flat,
      chapters,
    };
  }

  async chapter(chapterPath: string): Promise<{
    state: ChapterState.Ready;
    contentType: ContentType;
    html: string;
  }> {
    const normalizedPath = chapterPath.startsWith('/')
      ? chapterPath
      : `/${chapterPath}`;
    const body = await fetchHtml(this.ctx, normalizedPath);
    const $ = loadCheerio(body);

    const $story = $('#storytext');
    if ($story.length === 0) {
      throw createPluginError(PluginError.EmptyContent, {
        message:
          'Chapter content not found. Site layout may have changed or the request was blocked.',
      });
    }

    $story.find('script, style').remove();
    const html = $story.html() || '';

    return {
      state: ChapterState.Ready,
      contentType: ContentType.Novel,
      html,
    };
  }

  resolve(path: string): string {
    return `${this.ctx.baseUrl}${path.startsWith('/') ? path : `/${path}`}`;
  }
}

export default definePlugin(
  {
    apiVersion: 3,
    id: 'fanfiction.net',
    name: 'FanFiction.Net',
    version: '1.0.9',
    baseUrl: BASE_URL,
    assets: { icon: 'icon.png' },
    defaultContentType: ContentType.Novel,
    contentWarning: ContentWarning.Unspecified,
    renderHomepage: () => [
      { type: HomepageType.Popular },
      { type: HomepageType.Latest },
    ],
    getFilters: (): readonly FilterNode[] => filters,
    getSettings: () => [],
    search: ({ ctx, query, page, filters: selected }) =>
      new FanFictionNet(ctx).search(query, page, selected),
    details: ({ ctx, path }) => new FanFictionNet(ctx).details(path),
    chapter: ({ ctx, path }) => new FanFictionNet(ctx).chapter(path),
    resolveUrl: ({ ctx, path }) => new FanFictionNet(ctx).resolve(path),
  },
  events => {
    events.handle(
      NekoriEvents.HomepageAction,
      ({ ctx, page, filters: selected, action }) =>
        new FanFictionNet(ctx).browse(
          page,
          selected,
          action.type === HomepageType.Latest,
        ),
    );
    events.handle(
      NekoriEvents.InputAutocomplete,
      ({ ctx, kind, key, query }) =>
        kind === 'setting' ? [] : getFilterSuggestions(ctx, key, query),
    );
  },
);
