import {
  type Chapter,
  ChapterLayout,
  ChapterState,
  ContentType,
  type Context,
  definePlugin,
  HomepageType,
  NekoriEvents,
  type Page,
  type Values,
  type Work,
  WorkStatus,
} from '@nekori/api/plugin';
import { webview } from '@nekori/webview';
import { type CheerioAPI, load } from 'cheerio';

import { CATEGORIES, filters, SORTS, STATUSES } from './filters';
import { decodeGbk, encodeGbkForm } from './gbk';

const BASE_URL = 'https://69shuba.com';
const WORK_PATH = /^\/book\/([1-9]\d*)(?:\.htm|\/)$/;
const CHAPTER_PATH = /^\/txt\/([1-9]\d*)\/([1-9]\d*)$/;
const RANK_PATH =
  /^\/novels\/(monthvisit|allvote|newhot)_(\d+)_(\d+)_(\d+)\.htm$/;

function sitePath(raw: string): string {
  const path = raw.replace(
    /^(?:https?:)?\/\/(?:www\.)?69shuba\.com(?=\/)/i,
    '',
  );
  if (!path.startsWith('/') || path.startsWith('//') || /[\\\s]/.test(path))
    throw new Error('69书吧: invalid source URL.');
  return path;
}

function workId(raw: string): string {
  const match = sitePath(raw).match(WORK_PATH);
  if (!match) throw new Error('69书吧: invalid work path.');
  return match[1];
}

function chapterId(raw: string, owner: string): string {
  const match = sitePath(raw).match(CHAPTER_PATH);
  if (!match || match[1] !== owner)
    throw new Error('69书吧: chapter does not belong to this work.');
  return match[2];
}

function coverUrl(raw: string | undefined): string | undefined {
  if (!raw || /\/(?:nocover|nopic)\./i.test(raw)) return undefined;
  const absolute = raw.startsWith('//')
    ? 'https:' + raw
    : raw.startsWith('/')
      ? BASE_URL + raw
      : raw;
  return /^https?:\/\/[^/@\s\\]+(?:\/[^\s\\]*)?$/i.test(absolute)
    ? absolute
    : undefined;
}

function verification($: CheerioAPI): boolean {
  return (
    /Just a moment|Attention Required/i.test($('title').text()) ||
    !!$('#challenge-form, #cf-challenge-running, #cfts, .cf-turnstile')
      .length ||
    $('script')
      .toArray()
      .some(element => $(element).text().includes('window._cf_chl_opt'))
  );
}

async function document(ctx: Context, path: string, body?: string) {
  const response = await ctx.fetch(ctx.baseUrl + sitePath(path), {
    signal: ctx.signal,
    headers: {
      Referer: ctx.baseUrl + '/',
      ...(body === undefined
        ? {}
        : { 'Content-Type': 'application/x-www-form-urlencoded' }),
    },
    ...(body === undefined ? {} : { method: 'POST', body }),
  });
  if (!response.ok)
    throw Object.assign(new Error(`69书吧: HTTP ${response.status}.`), {
      status: response.status,
    });
  if (response.headers.get('cf-mitigated') === 'challenge')
    throw Object.assign(
      new Error('69书吧: website verification is required.'),
      { status: 403 },
    );
  const bytes = new Uint8Array(await response.arrayBuffer());
  const utf8 = new TextDecoder('utf-8');
  const charset =
    response.headers
      .get('content-type')
      ?.match(/charset\s*=\s*["']?[\w-]+/i)?.[0] ||
    utf8
      .decode(bytes.subarray(0, 2048))
      .match(/charset\s*=\s*["']?[\w-]+/i)?.[0] ||
    '';
  const html =
    /utf-?8/i.test(charset) ||
    (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf)
      ? utf8.decode(bytes)
      : decodeGbk(bytes);
  if (!html.trim()) throw new Error('69书吧: empty response.');
  return load(html);
}

function requireDocument($: CheerioAPI) {
  if (verification($))
    throw new Error(
      '69书吧: complete the website verification in a browser and retry.',
    );
  if (/登录|登錄/.test($('title').text()))
    throw new Error('69书吧: the website requires login.');
}

function works($: CheerioAPI): Work[] {
  requireDocument($);
  const rows = $('#article_list_content > li, .recentupdate2 li');
  if (!$('#article_list_content, .recentupdate2').length)
    throw new Error('69书吧: book listing was not found.');
  const items: Work[] = [];
  const seen = new Set<string>();
  rows.each((_, row) => {
    const card = $(row);
    const link = card.find('.newnav h3 a[href], h3 a[href]').first();
    const titleLink = link.length ? link : card.find('a[href]').first();
    const path = titleLink.attr('href');
    const title = titleLink.text().trim();
    if (!path || !title) return;
    let id: string;
    try {
      id = workId(path);
    } catch {
      return;
    }
    if (seen.has(id)) return;
    seen.add(id);
    const image = card.find('img').first();
    const cover = coverUrl(image.attr('data-src') || image.attr('src'));
    items.push({ path, title, ...(cover ? { cover } : {}) });
  });
  if (rows.length && !items.length)
    throw new Error('69书吧: book entries could not be parsed.');
  return items;
}

function rankPath(
  sort: string,
  category: string,
  status: string,
  page: number,
) {
  return `/novels/${sort}_${category}_${status}_${page}.htm`;
}

async function ranking(
  ctx: Context,
  page: number,
  sort = 'monthvisit',
  category = '0',
  status = '0',
): Promise<Page<Work>> {
  const $ = await document(ctx, rankPath(sort, category, status, page));
  const items = works($);
  if (!items.length) return { items, hasNextPage: false };
  const pager = $('.pagelink, .pagination, .page, .pages');
  if (pager.length) {
    const hasNextPage = pager
      .find('a[href]')
      .toArray()
      .some(element => {
        try {
          const match = sitePath($(element).attr('href') || '').match(
            RANK_PATH,
          );
          return (
            !!match &&
            match[1] === sort &&
            match[2] === category &&
            match[3] === status &&
            Number(match[4]) > page
          );
        } catch {
          return false;
        }
      });
    return { items, hasNextPage };
  }
  // Some ranking pages omit the pager; verify the next page rather than guessing its size.
  let next: Work[];
  try {
    next = works(
      await document(ctx, rankPath(sort, category, status, page + 1)),
    );
  } catch (error) {
    if (error instanceof Error && 'status' in error && error.status === 404)
      return { items, hasNextPage: false };
    throw error;
  }
  const seen = new Set(items.map(item => workId(item.path)));
  return {
    items,
    hasNextPage: next.some(item => !seen.has(workId(item.path))),
  };
}

function selected(
  values: Values,
  key: string,
  options: readonly { value: string }[],
) {
  const raw = values[key];
  const value = typeof raw === 'string' ? raw : options[0].value;
  if (!options.some(option => option.value === value))
    throw new Error('69书吧: invalid browse filter.');
  return value;
}

function noResults($: CheerioAPI): boolean {
  if ($('#article_list_content > li, .booknav2 h1').length) return false;
  return /没有找到|没有搜到|未找到|搜索无结果|无相关|没有相关|搜索结果为空/.test(
    $('.container, .main, .blockcontent').text(),
  );
}

function searchLink($: CheerioAPI, page: number): string | undefined {
  return $(
    '.pagelink a[href], .pagination a[href], .page a[href], .pages a[href]',
  )
    .toArray()
    .map(element => $(element).attr('href') || '')
    .find(href => {
      try {
        const path = sitePath(href);
        return (
          /^\/modules\/article\/search\.php\?/.test(path) &&
          Number(path.match(/[?&]page=(\d+)(?:&|$)/)?.[1]) === page
        );
      } catch {
        return false;
      }
    });
}

function searchPage($: CheerioAPI, page: number): Page<Work> {
  requireDocument($);
  if (noResults($)) return { items: [], hasNextPage: false };
  const items = works($);
  return { items, hasNextPage: items.length > 0 && !!searchLink($, page + 1) };
}

async function browserSearch(ctx: Context, query: string, pageNumber: number) {
  return webview.run({ signal: ctx.signal, timeout: 90_000 }, async page => {
    const waitFor = async (script: string, timeout: number) => {
      try {
        await page.waitFor(script, undefined, { timeout });
      } catch (error) {
        if (ctx.signal.aborted || !String(error).includes('timed out'))
          throw error;
        await page.show();
        try {
          await page.waitFor(script);
        } catch (cause) {
          if (ctx.signal.aborted) throw cause;
          throw new Error(
            '69书吧: browser verification or login is required to search. Complete it in the source browser and retry.',
          );
        }
        await page.hide();
      }
    };
    await page.load(ctx.baseUrl + '/');
    const formReady =
      'return !!document.querySelector("form input[name=searchkey]");';
    await waitFor(formReady, 3000);
    sitePath(await page.evaluate<string>('return location.href;'));
    try {
      await page.evaluate(
        `
      const input = document.querySelector('form input[name="searchkey"]');
      if (!input || !input.form) throw new Error('69书吧: search form was not found.');
      input.value = args.query;
      HTMLFormElement.prototype.submit.call(input.form);
    `,
        { query },
      );
    } catch (error) {
      if (!String(error).includes('WEBVIEW_NAVIGATION_CHANGED')) throw error;
    }
    const resultReady = `return !!document.querySelector('#article_list_content, .booknav2 h1') ||
      /没有找到|没有搜到|未找到|搜索无结果|无相关|没有相关|搜索结果为空/.test(document.querySelector('.container, .main, .blockcontent')?.textContent || '');`;
    await waitFor(resultReady, 5000);
    const snapshot = () =>
      page.evaluate<{ html: string; url: string }>(
        'return {html: document.documentElement.outerHTML, url: location.href};',
      );
    let state = await snapshot();
    let $ = load(state.html);
    sitePath(state.url);
    if ($('.booknav2 h1').length) {
      if (pageNumber > 1) return { items: [], hasNextPage: false };
      const title = $('.booknav2 h1').first().text().trim();
      workId(state.url);
      const cover = coverUrl($('.bookimg2 img').attr('src'));
      return {
        items: [{ path: state.url, title, ...(cover ? { cover } : {}) }],
        hasNextPage: false,
      };
    }
    if (pageNumber > 1) {
      const href = searchLink($, pageNumber);
      if (!href) {
        if (!searchLink($, 2)) return { items: [], hasNextPage: false };
        throw new Error('69书吧: requested search page link was not found.');
      }
      await page.load(ctx.baseUrl + sitePath(href));
      await waitFor(resultReady, 5000);
      state = await snapshot();
      sitePath(state.url);
      $ = load(state.html);
    }
    return searchPage($, pageNumber);
  });
}

async function keywordSearch(
  ctx: Context,
  query: string,
  page: number,
): Promise<Page<Work>> {
  const body = `searchkey=${encodeGbkForm(query)}&searchtype=all`;
  let $: CheerioAPI;
  try {
    $ = await document(ctx, '/modules/article/search.php', body);
  } catch (error) {
    if (error instanceof Error && 'status' in error && error.status === 403)
      return browserSearch(ctx, query, page);
    throw error;
  }
  if (verification($)) return browserSearch(ctx, query, page);
  if ($('.booknav2 h1').length) {
    const link = $('.booknav2 h1 a[href]').first();
    const path =
      link.attr('href') ||
      $('meta[property="og:novel:read_url"]').attr('content');
    if (!path)
      throw new Error('69书吧: search redirect work path was not found.');
    workId(path);
    const cover = coverUrl($('.bookimg2 img').attr('src'));
    return {
      items:
        page === 1
          ? [
              {
                path,
                title: link.text().trim() || $('.booknav2 h1').text().trim(),
                ...(cover ? { cover } : {}),
              },
            ]
          : [],
      hasNextPage: false,
    };
  }
  if (page > 1) {
    requireDocument($);
    if (noResults($)) return { items: [], hasNextPage: false };
    const href = searchLink($, page);
    if (!href) {
      if (!searchLink($, 2)) return { items: [], hasNextPage: false };
      throw new Error('69书吧: requested search page link was not found.');
    }
    $ = await document(ctx, sitePath(href));
  }
  return searchPage($, page);
}

function chapters($: CheerioAPI, id: string): Chapter[] {
  requireDocument($);
  const catalog = $('#catalog');
  if (!catalog.length)
    throw new Error('69书吧: chapter catalog was not found.');
  const rows: Chapter[] = [];
  const seen = new Set<string>();
  catalog.find('li a[href]').each((_, element) => {
    const link = $(element);
    const path = link.attr('href');
    const title = link.text().trim();
    if (!path || !title) return;
    let key: string;
    try {
      key = chapterId(path, id);
    } catch {
      return;
    }
    if (seen.has(key)) return;
    seen.add(key);
    rows.push({ path, title });
  });
  if (!rows.length) throw new Error('69书吧: chapter list is empty.');
  // The site renders the complete catalog newest first, independently of its display toggle.
  rows.reverse();
  return rows.map((row, index) => ({ ...row, number: index + 1 }));
}

function chapterHtml($: CheerioAPI): string {
  requireDocument($);
  const content = $('.txtnav').first();
  if (!content.length)
    throw new Error('69书吧: chapter content was not found.');
  content
    .find(
      'h1, .txtinfo, #txtright, .contentadv, .bottom-ad, .bottom-ad2, .page1, .tools, script, style, noscript, template, iframe, object, embed, form, input, button, link, meta, svg, [hidden], [style*="display:none"], [style*="display: none"]',
    )
    .remove();
  content.find('*').each((_, element) => {
    const node = $(element);
    const tag = element.tagName.toLowerCase();
    const image =
      tag === 'img'
        ? coverUrl(node.attr('data-src') || node.attr('src'))
        : undefined;
    for (const attribute of Object.keys(element.attribs))
      node.removeAttr(attribute);
    if (tag === 'img') {
      if (image) node.attr('src', image);
      else node.remove();
    } else if (
      !/^(p|br|div|span|strong|em|b|i|h[2-6]|blockquote|ruby|rt|rp)$/.test(tag)
    ) {
      node.replaceWith(node.contents());
    }
  });
  if (!content.text().trim())
    throw new Error('69书吧: chapter content is empty.');
  return content.html()?.trim() || '';
}

export default definePlugin(
  {
    apiVersion: 3,
    id: '69shuba.com',
    name: '69书吧',
    version: '1.0.0',
    baseUrl: BASE_URL,
    assets: { icon: 'icon.ico' },
    hostPermissions: [
      BASE_URL + '/*',
      'https://www.69shuba.com/*',
      'https://cdn.cdnshu.com/*',
    ],
    defaultContentType: ContentType.Novel,
    imageRequestInit: { headers: { Referer: BASE_URL + '/' } },
    rateLimits: [{ permits: 3, periodMs: 1000, intervalMs: 250 }],
    getFilters: () => filters,
    renderHomepage: () => [
      { type: HomepageType.Popular },
      { type: HomepageType.Latest },
      {
        type: HomepageType.Custom,
        value: 'completed',
        title: '完本小说 (Completed)',
      },
    ],
    search({ ctx, query, page, filters: values }) {
      const category = selected(values, 'category', CATEGORIES);
      const status = selected(values, 'status', STATUSES);
      const sort = selected(values, 'sort', SORTS);
      if (!query.trim()) return ranking(ctx, page, sort, category, status);
      if (category !== '0' || status !== '0' || sort !== 'monthvisit')
        throw new Error(
          '69书吧: category, status and order apply to browsing only. Clear the keyword to browse, or reset these filters to search all books.',
        );
      return keywordSearch(ctx, query.trim(), page);
    },
    async details({ ctx, path }) {
      const id = workId(path);
      const $ = await document(ctx, `/book/${id}.htm`);
      requireDocument($);
      const title = $('.booknav2 h1').first().text().trim();
      if (!title) throw new Error('69书吧: work information was not found.');
      const meta = (key: string) =>
        $(`meta[property="og:novel:${key}"]`).attr('content')?.trim();
      const author =
        meta('author') ||
        $('.booknav2 a[href*="/author.php"]').first().text().trim();
      const genre =
        meta('category') ||
        $('.booknav2 a[href*="/novels/class/"]').first().text().trim();
      const status =
        meta('status') ||
        $('.booknav2 p')
          .toArray()
          .map(element => $(element).text().trim())
          .find(text =>
            /字\s*\|\s*(?:连载|連載|全本|完结|完結)\s*$/.test(text),
          ) ||
        '';
      const summary = $('.navtxt').first().clone();
      summary.find('script, style').remove();
      summary
        .find('p')
        .filter((_, element) =>
          /^小说关键词[：:]/.test($(element).text().trim()),
        )
        .remove();
      summary.find('br').replaceWith('\n');
      summary.find('p').append('\n\n');
      const cover = coverUrl(
        $('.bookimg2 img').attr('src') ||
          $('meta[property="og:image"]').attr('content'),
      );
      const catalog = await document(ctx, `/book/${id}/`);
      return {
        path,
        title,
        ...(cover ? { cover } : {}),
        authors: author ? [author] : [],
        genres: genre ? [genre] : [],
        summary: summary.text().trim(),
        status: /全本|完结|完結/.test(status)
          ? WorkStatus.Completed
          : /连载|連載/.test(status)
            ? WorkStatus.Ongoing
            : WorkStatus.Unknown,
        layout: ChapterLayout.Flat,
        chapters: chapters(catalog, id),
      };
    },
    async chapter({ ctx, work, path }) {
      chapterId(path, workId(work));
      try {
        const $ = await document(ctx, sitePath(path));
        return {
          state: ChapterState.Ready,
          contentType: ContentType.Novel,
          origin: ctx.baseUrl,
          html: chapterHtml($),
        };
      } catch (error) {
        if (ctx.signal.aborted) throw error;
        if (
          error instanceof Error &&
          (/verification|requires login/.test(error.message) ||
            ('status' in error &&
              [401, 403, 429, 503].includes(Number(error.status))))
        ) {
          return {
            state: ChapterState.Checkpoint,
            message:
              '69书吧: the website requires verification/login or is temporarily blocking requests. Open the source website and retry.',
            noCache: true,
            noPrefetch: true,
          };
        }
        throw error;
      }
    },
    resolveUrl({ ctx, path, kind }) {
      if (kind === 'work') workId(path);
      else {
        if (!CHAPTER_PATH.test(sitePath(path)))
          throw new Error('69书吧: invalid chapter path.');
      }
      return ctx.baseUrl + sitePath(path);
    },
  },
  events => {
    events.handle(
      NekoriEvents.HomepageAction,
      async ({ ctx, action, page }) => {
        if (action.type === HomepageType.Popular) return ranking(ctx, page);
        if (action.type === HomepageType.Custom && action.value === 'completed')
          return ranking(ctx, page, 'monthvisit', '0', '1');
        if (action.type === HomepageType.Latest) {
          if (page > 1) return { items: [], hasNextPage: false };
          return {
            items: works(await document(ctx, '/last.html')),
            hasNextPage: false,
          };
        }
        throw new Error('69书吧: unsupported homepage action.');
      },
    );
  },
);
