import {
  ChapterLayout,
  ChapterState,
  ContentType,
  ContentWarning,
  type Context,
  definePlugin,
  delay as sleep,
  type Details,
  type FilterNode,
  HomepageType,
  NekoriEvents,
  type SettingNode,
  type Values,
  WorkStatus,
} from '@nekori/api/plugin';
import { webview } from '@nekori/webview';
import { type CheerioAPI, load as loadCheerio } from 'cheerio';

import { filters, settings } from './inputs';
import {
  applyProxy,
  BASE_URL,
  buildOriginUrl,
  type CheerioSelection,
  detectBlockReason,
  encodeQuery,
  escapeHtml,
  extractChapters,
  extractTextWithBreaks,
  formatBlockMessage,
  formatChapterPath,
  formatNovelPath,
  type ListingResult,
  normalizeUrlProtocol,
  type PageFetchResult,
  parseListingPage,
  parseStatusFromText,
  parseTargetRef,
  R18_BASE_URL,
  renderBodyFragment,
  requestCookies,
  requestDelay,
  settingBool,
  type TargetRef,
} from './utils';

async function fetchPage(
  ctx: Context,
  pathOrUrl: string,
  referer?: string,
): Promise<PageFetchResult> {
  const targetUrl = buildOriginUrl(pathOrUrl);
  const requestUrl = applyProxy(ctx, targetUrl);
  const allowR18 = settingBool(ctx, 'syosetuOrgAllowR18', true);
  const cookieHeader = requestCookies(ctx, allowR18);
  const defaultReferer = targetUrl.startsWith(R18_BASE_URL)
    ? `${R18_BASE_URL}/`
    : `${BASE_URL}/`;

  const headers: Record<string, string> = {
    Accept:
      'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
    'Accept-Language': 'ja,en-US;q=0.9,en;q=0.8',
    Referer: referer || defaultReferer,
  };
  if (cookieHeader) {
    headers.Cookie = cookieHeader;
  }

  for (let attempt = 0; attempt <= 1; attempt++) {
    const response = await ctx.fetch(requestUrl, {
      headers,
      signal: ctx.signal,
    });
    const html = await response.text();
    const block = detectBlockReason(response.status, html, response.headers);

    if (block) {
      if (
        block === 'cf_challenge' &&
        settingBool(ctx, 'syosetuOrgInteractiveVerification', false)
      ) {
        return webview.run(
          { signal: ctx.signal, timeout: 90000 },
          async page => {
            await page.load(targetUrl, { headers });
            await page.show();
            await page.waitFor(
              'return !/Just a moment|Attention Required|しばらくお待ち/i.test(document.title) && !document.querySelector("#challenge-form,#cf-browser-verification") && !!document.querySelector("#main,#maind,#honbun,.section3,section.episode-list");',
              undefined,
              { timeout: 85000, interval: 500 },
            );
            const snapshot = await page.evaluate<{
              html: string;
              url: string;
            }>(
              'return {html: document.documentElement.outerHTML, url: location.href};',
            );
            return {
              html: snapshot.html,
              finalUrl: buildOriginUrl(snapshot.url),
              status: 200,
              block: detectBlockReason(200, snapshot.html),
            };
          },
        );
      }
      return {
        html,
        finalUrl: response.url || targetUrl,
        status: response.status,
        block,
      };
    }

    if ((response.status === 429 || response.status === 503) && attempt === 0) {
      const retryHeader = response.headers.get('Retry-After');
      const retryAfter = retryHeader == null ? NaN : Number(retryHeader);
      const waitMs =
        Number.isFinite(retryAfter) && retryAfter >= 0
          ? Math.min(retryAfter * 1000, 10000)
          : 2500;
      await sleep(waitMs, ctx.signal);
      continue;
    }

    if (!response.ok) {
      throw new Error(
        `リクエストに失敗しました (Hameln request failed: ${targetUrl}; HTTP ${response.status})`,
      );
    }
    if (!html.trim())
      throw new Error(
        '空の内容が返されました (Hameln returned empty content.)',
      );

    return {
      html,
      finalUrl: response.url || targetUrl,
      status: response.status,
    };
  }

  throw new Error(
    `リクエストに失敗しました (Hameln request failed: ${targetUrl})`,
  );
}

function assertPageReady(res: PageFetchResult): void {
  if (res.block) {
    throw new Error(formatBlockMessage(res.block, res.status));
  }
  if (
    /投稿者が削除、もしくは間違ったアドレスを指定しています|この作品は投稿者によって削除されました|この作品は完全非公開設定です|この小説は非公開設定になっています/.test(
      res.html,
    )
  ) {
    throw new Error(
      '作品は削除されたか非公開に設定されています (The work was removed or made private.)',
    );
  }
}

async function fetchSearchResults(
  ctx: Context,
  params: Record<string, string>,
  pageNo: number,
  allowR18: boolean,
): Promise<ListingResult> {
  const url = `${BASE_URL}/search/?${encodeQuery(params)}`;
  const res = await fetchPage(ctx, url);
  assertPageReady(res);
  return parseListingPage(res.html, pageNo, url, allowR18);
}

async function listing(
  ctx: Context,
  pageNo: number,
  selected: Values | undefined,
  query = '',
  forceLatest = false,
): Promise<ListingResult> {
  if (!Number.isInteger(pageNo) || pageNo < 1) {
    return { items: [], hasNextPage: false };
  }

  const allowR18 = settingBool(ctx, 'syosetuOrgAllowR18', true);
  const selectedKeyword =
    typeof selected?.keyword === 'string' ? selected.keyword.trim() : '';
  const keyword = query.trim() || selectedKeyword;
  const customGensakuRaw =
    typeof selected?.customGensaku === 'string'
      ? selected.customGensaku.trim()
      : '';
  const selectedGensaku =
    typeof selected?.gensaku === 'string' ? selected.gensaku : '';
  const gensaku = customGensakuRaw
    ? customGensakuRaw.startsWith('原作：') ||
      customGensakuRaw.startsWith('原作:')
      ? customGensakuRaw
      : `原作：${customGensakuRaw}`
    : selectedGensaku;

  const browse = forceLatest
    ? 'latest'
    : typeof selected?.browse === 'string' && selected.browse
      ? selected.browse
      : 'popular';

  if (browse === 'rank' && !keyword && !gensaku) {
    if (pageNo > 1) return { items: [], hasNextPage: false };
    const rankUrl = `${BASE_URL}/?mode=rank`;
    const res = await fetchPage(ctx, rankUrl);
    assertPageReady(res);
    return parseListingPage(res.html, 1, rankUrl, allowR18);
  }

  if (browse === 'top' && !keyword && !gensaku) {
    if (pageNo > 1) return { items: [], hasNextPage: false };
    const topUrl = `${BASE_URL}/`;
    const res = await fetchPage(ctx, topUrl);
    assertPageReady(res);
    return parseListingPage(res.html, 1, topUrl, allowR18);
  }

  const searchSortType = browse === 'latest' ? '0' : '28';
  const params: Record<string, string> = {
    mode: 'search',
    type: searchSortType,
    search_type: '0',
    page: String(pageNo),
  };
  // The site's own genre/original-work links use the word search expression.
  if (keyword || gensaku)
    params.word = [keyword, gensaku].filter(Boolean).join(' ');

  return fetchSearchResults(ctx, params, pageNo, allowR18);
}

async function fetchNovelWithR18Fallback(
  ctx: Context,
  ref: TargetRef,
): Promise<{ res: PageFetchResult; isR18: boolean }> {
  const canonicalPath = formatNovelPath(ref.id, ref.isR18);
  let res = await fetchPage(ctx, canonicalPath);
  let isR18 = ref.isR18 || /^https?:\/\/h\.syosetu\.org/i.test(res.finalUrl);

  if (!isR18 && settingBool(ctx, 'syosetuOrgAllowR18', true)) {
    const mentionsR18Host =
      res.block === 'r18_gate' ||
      new RegExp(`h\\.syosetu\\.org\\/novel\\/${ref.id}\\b`, 'i').test(
        res.html,
      );
    if (mentionsR18Host) {
      res = await fetchPage(
        ctx,
        formatNovelPath(ref.id, true),
        `${R18_BASE_URL}/`,
      );
      isR18 = true;
    }
  }

  return { res, isR18 };
}

function extractTitle($: CheerioAPI, root: CheerioSelection): string {
  return (
    root
      .find('[itemprop="name"]')
      .not('[itemprop="author"] [itemprop="name"]')
      .first()
      .text()
      .trim() ||
    $('#pagetitle a[href="./"], #maind a[href="./"]').first().text().trim() ||
    root.find('.ss p span a[href="./"]').first().text().trim() ||
    $('#pagetitle h1, #pagetitle .title, h1').first().text().trim() ||
    $('title')
      .text()
      .replace(/\s*-\s*ハーメルン\s*$/, '')
      .trim() ||
    ''
  );
}

function extractAuthor($: CheerioAPI, root: CheerioSelection): string {
  const author =
    root.find('[itemprop="author"] [itemprop="name"]').first().text().trim() ||
    root.find('[itemprop="author"] a').first().text().trim() ||
    root.find('[itemprop="author"]').first().text().trim() ||
    root
      .find('a[href*="/user/"], a[href*="mode=user"]')
      .filter((_i, el) => $(el).closest('#header, #footer').length === 0)
      .first()
      .text()
      .trim();
  if (author) return author;

  const authorSource = $('#pagetitle').first().length
    ? $('#pagetitle').first()
    : root.find('.ss').first().length
      ? root.find('.ss').first()
      : root;
  const headerText = extractTextWithBreaks($, authorSource);
  const authorMatch =
    headerText.match(/作者[：:]\s*([^\n]+)/) ||
    headerText.match(/(?:^|[\s\u3000])作[：:]\s*([^\n]+)/);
  return authorMatch?.[1]?.trim() || '';
}

function extractGenres(
  $: CheerioAPI,
  root: CheerioSelection,
  headerScope: CheerioSelection,
): string[] {
  const genreList: string[] = [];
  const addGenre = (text: string) => {
    const cleaned = text.replace(/\s+/g, ' ').trim();
    if (cleaned && !genreList.includes(cleaned)) {
      genreList.push(cleaned);
    }
  };

  root.find('[itemprop="genre"] a, [itemprop="keywords"] a').each((_i, el) => {
    addGenre($(el).text());
  });
  headerScope
    .find('a.alert_color, a[href*="mode=search"]')
    .filter((_i, el) => $(el).closest('#header, #footer').length === 0)
    .each((_i, el) => {
      addGenre($(el).text());
    });
  return genreList;
}

function extractSummary($: CheerioAPI, root: CheerioSelection): string {
  const ssDivs = root.find('.ss');
  if (ssDivs.length >= 2 && $('#honbun').length === 0) {
    const candidate = ssDivs.eq(1);
    if (
      candidate.find('section.episode-list, table, ul.entry').length === 0 &&
      candidate.attr('id') !== 'fmenu'
    ) {
      const summary = extractTextWithBreaks($, candidate);
      if (summary) return summary;
    }
  }
  return (
    $('meta[name="description"]').attr('content')?.trim() ||
    $('meta[property="og:description"]').attr('content')?.trim() ||
    ''
  );
}

async function details(ctx: Context, novelPath: string): Promise<Details> {
  const ref = parseTargetRef(novelPath);
  if (!ref) {
    throw new Error(
      `作品のパスが不正です (Invalid Hameln novel path: ${novelPath})`,
    );
  }
  if (ref.isR18 && !settingBool(ctx, 'syosetuOrgAllowR18', true)) {
    throw new Error(
      'このソース設定ではR-18作品が無効になっています (Hameln: R-18 works are disabled in this source settings.)',
    );
  }

  const { res, isR18 } = await fetchNovelWithR18Fallback(ctx, ref);
  assertPageReady(res);

  const resolvedPath = formatNovelPath(ref.id, isR18);
  const $ = loadCheerio(res.html);
  const maind = $('#maind');
  const root = maind.length
    ? maind
    : $('#main').length
      ? $('#main')
      : $('body');
  const headerScope = root.find('.ss').first().length
    ? root.find('.ss').first()
    : root;

  const title = extractTitle($, root);
  if (!title)
    throw new Error(
      '作品タイトルが見つかりません (Hameln: work title was not found.)',
    );

  const author = extractAuthor($, root);
  const ogImage =
    $('meta[property="og:image"]').attr('content')?.trim() ||
    $('meta[itemprop="image"]').attr('content')?.trim();
  const normalizedOg = ogImage ? normalizeUrlProtocol(ogImage) : '';
  const cover =
    normalizedOg &&
    /^https?:\/\//i.test(normalizedOg) &&
    !/banner|apple-touch-icon|icon-\d+x\d+/i.test(normalizedOg)
      ? normalizedOg
      : undefined;

  const genreList = extractGenres($, root, headerScope);
  const summary = extractSummary($, root);

  let chapters = extractChapters($, ref.id, isR18);
  let status: WorkStatus = WorkStatus.Unknown;
  for (const tag of genreList) {
    const inferred = parseStatusFromText(tag);
    if (inferred !== WorkStatus.Unknown) {
      status = inferred;
      break;
    }
  }

  // Oneshot (短編): the novel TOC URL renders #honbun directly
  if (chapters.length === 0 && $('#honbun').length > 0) {
    status = WorkStatus.Completed;
    chapters = [
      {
        title: title || '短編',
        path: resolvedPath,
        number: 1,
      },
    ];
  }
  if (!chapters.length)
    throw new Error(
      '話一覧が見つかりません (Hameln: chapter list was not found.)',
    );
  chapters.sort((a, b) => (a.number ?? 0) - (b.number ?? 0));

  if (settingBool(ctx, 'syosetuOrgFetchStatus', false)) {
    try {
      const detailOrigin = isR18 ? R18_BASE_URL : BASE_URL;
      const detailRes = await fetchPage(
        ctx,
        `${detailOrigin}/?mode=ss_detail&nid=${ref.id}`,
        buildOriginUrl(resolvedPath),
      );
      if (!detailRes.block) {
        const detail$ = loadCheerio(detailRes.html);
        let statusCellText = '';
        detail$('table tr').each((_idx, tr) => {
          if (statusCellText) return;
          const $tr = detail$(tr);
          const label = $tr
            .find('th, td.label')
            .first()
            .text()
            .replace(/\s+/g, '');
          if (/話数/.test(label)) {
            statusCellText = $tr.find('td').last().text();
          }
        });
        if (statusCellText) {
          const parsedStatus = parseStatusFromText(statusCellText);
          if (parsedStatus !== WorkStatus.Unknown) {
            status = parsedStatus;
          }
        }
      }
    } catch (error) {
      if (ctx.signal.aborted) throw error;
      // Optional detail metadata; ignore secondary failures
    }
  }

  return {
    layout: ChapterLayout.Flat,
    path: novelPath,
    title,
    ...(cover ? { cover } : {}),
    ...(author ? { authors: [author] } : {}),
    ...(summary ? { summary } : {}),
    ...(genreList.length ? { genres: genreList } : {}),
    status,
    chapters,
  };
}

function chapterTitle($: CheerioAPI): string {
  const titleSpan = $(
    '#maind span[style*="font-size:120%"], #maind span[style*="font-size: 120%"], #ss span[style*="font-size:120%"], #ss span[style*="font-size: 120%"], div.ss span[style*="font-size:120%"], div.ss span[style*="font-size: 120%"]',
  )
    .filter(
      (_i, el) =>
        $(el).find('a').length === 0 &&
        $(el).closest('#header, #footer').length === 0,
    )
    .first();

  if (titleSpan.length > 0) {
    const titleClone = titleSpan.clone();
    titleClone.find('br').replaceWith(' — ');
    return titleClone.text().replace(/\s+/g, ' ').trim();
  }
  return $('#pagetitle .subtitle, #ss > h2').first().text().trim();
}

async function chapter(
  ctx: Context,
  work: string,
  chapterPath: string,
): Promise<
  | {
      state: ChapterState.Checkpoint;
      contentType: ContentType;
      html: string;
      message: string;
      noCache: true;
      noPrefetch: true;
    }
  | {
      state: ChapterState.Ready;
      contentType: ContentType;
      html: string;
    }
> {
  const ref = parseTargetRef(chapterPath);
  const parent = parseTargetRef(work);
  if (!ref || !parent || parent.id !== ref.id) {
    throw new Error(
      `話のパスが不正です (Invalid Hameln chapter path: ${chapterPath})`,
    );
  }
  if (
    (ref.isR18 || parent.isR18) &&
    !settingBool(ctx, 'syosetuOrgAllowR18', true)
  ) {
    return {
      state: ChapterState.Checkpoint,
      contentType: ContentType.Novel,
      html: '<p>このソース設定ではR-18作品が無効になっています (R-18 works are disabled in this source settings.)</p>',
      message:
        'このソース設定ではR-18作品が無効になっています (Hameln: R-18 works are disabled in this source settings.)',
      noCache: true,
      noPrefetch: true,
    };
  }

  let isR18 = ref.isR18 || parent.isR18;
  const chapterPathFor = (r18: boolean) =>
    ref.chapterId
      ? formatChapterPath(ref.id, ref.chapterId, r18)
      : formatNovelPath(ref.id, r18);
  let normalizedPath = chapterPathFor(isR18);
  let res = await fetchPage(
    ctx,
    normalizedPath,
    buildOriginUrl(formatNovelPath(ref.id, isR18)),
  );

  if (!isR18 && settingBool(ctx, 'syosetuOrgAllowR18', true)) {
    const mentionsR18Host =
      res.block === 'r18_gate' ||
      new RegExp(`h\\.syosetu\\.org\\/novel\\/${ref.id}\\b`, 'i').test(
        res.html,
      );
    if (mentionsR18Host) {
      isR18 = true;
      normalizedPath = chapterPathFor(true);
      res = await fetchPage(
        ctx,
        normalizedPath,
        buildOriginUrl(formatNovelPath(ref.id, true)),
      );
    }
  }

  if (res.block) {
    const message = formatBlockMessage(res.block, res.status);
    return {
      state: ChapterState.Checkpoint,
      contentType: ContentType.Novel,
      html:
        `<div class="hameln-checkpoint">` +
        `<p><strong>${escapeHtml(message)}</strong></p>` +
        `<p>URL: <code>${escapeHtml(buildOriginUrl(normalizedPath))}</code></p>` +
        `<button type="button" class="hameln-retry-btn">再読み込み (Reload)</button>` +
        `</div>`,
      message,
      noCache: true,
      noPrefetch: true,
    };
  }

  assertPageReady(res);

  const $ = loadCheerio(res.html);
  const honbun = $('#honbun').first();
  if (honbun.length === 0) {
    throw new Error(
      `本文が見つかりません (Hameln chapter body #honbun was not found for ${normalizedPath})`,
    );
  }

  const includeNotes = settingBool(ctx, 'syosetuOrgIncludeAuthorNotes', true);
  const title = chapterTitle($);
  const sections: string[] = [];

  if (title) {
    sections.push(`<h1>${escapeHtml(title)}</h1>`);
  }

  if (includeNotes) {
    const maegaki = $('#maegaki').first();
    if (maegaki.length > 0) {
      const rendered = renderBodyFragment($, maegaki, true);
      if (rendered.html) {
        sections.push(
          `<div class="hameln-maegaki">${rendered.html}</div><hr />`,
        );
      }
    }
  }

  const mainBody = renderBodyFragment($, honbun);
  const main$ = loadCheerio(mainBody.html);
  if (!main$.text().trim() && !main$('img[src]').length)
    throw new Error('本文が空です (Hameln chapter content was empty)');
  if (mainBody.html) {
    sections.push(`<div class="hameln-honbun">${mainBody.html}</div>`);
  }

  if (includeNotes) {
    const atogaki = $('#atogaki').first();
    if (atogaki.length > 0) {
      const rendered = renderBodyFragment($, atogaki, true);
      if (rendered.html) {
        sections.push(
          `<hr /><div class="hameln-atogaki">${rendered.html}</div>`,
        );
      }
    }
  }

  return {
    state: ChapterState.Ready,
    contentType: ContentType.Novel,
    html: sections.join('\n'),
  };
}

function resolvePath(path: string): string {
  const ref = parseTargetRef(path);
  if (ref) {
    const target = ref.chapterId
      ? formatChapterPath(ref.id, ref.chapterId, ref.isR18)
      : formatNovelPath(ref.id, ref.isR18);
    return /^\d+$/.test(path) || /^\/?r18\//.test(path)
      ? buildOriginUrl(target)
      : buildOriginUrl(path);
  }
  return buildOriginUrl(path);
}

export default definePlugin(
  {
    apiVersion: 3,
    id: 'syosetu.org',
    name: 'Hameln (ハーメルン)',
    version: '1.2.0',
    baseUrl: BASE_URL,
    assets: {
      icon: 'icon.png',
      customCSS: 'style.css',
      customJS: 'reader.js',
    },
    hostPermissions: ['https://h.syosetu.org/*', 'https://img.syosetu.org/*'],
    defaultContentType: ContentType.Novel,
    contentWarning: ContentWarning.Mixed,
    imageRequestInit: {
      headers: {
        Referer: `${BASE_URL}/`,
      },
    },
    renderHomepage: () => [
      { type: HomepageType.Popular },
      { type: HomepageType.Latest },
    ],
    getFilters: (): readonly FilterNode[] => filters,
    getSettings: (): readonly SettingNode[] => settings,
    rateLimits({ settings }) {
      const ms = requestDelay(settings.syosetuOrgRequestDelay);
      return ms > 0 ? [{ permits: 1, periodMs: ms }] : [];
    },
    search: ({ ctx, query, page, filters: selected }) =>
      listing(ctx, page, selected, query),
    details: ({ ctx, path }) => details(ctx, path),
    chapter: ({ ctx, work, path }) => chapter(ctx, work, path),
    resolveUrl: ({ path }) => resolvePath(path),
  },
  events => {
    events.handle(
      NekoriEvents.HomepageAction,
      ({ ctx, page, filters: selected, action }) =>
        listing(ctx, page, selected, '', action.type === HomepageType.Latest),
    );
  },
);
