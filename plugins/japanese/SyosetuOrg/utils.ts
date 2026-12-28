import {
  type Chapter,
  type Context,
  type Work,
  WorkStatus,
} from '@nekori/api/plugin';
import { type CheerioAPI, load as loadCheerio } from 'cheerio';

export const BASE_URL = 'https://syosetu.org';
export const R18_BASE_URL = 'https://h.syosetu.org';

export type CheerioSelection = ReturnType<CheerioAPI>;

export type TargetRef = {
  id: string;
  isR18: boolean;
  chapterId?: string;
};

export type BlockReason = 'geo_blocked' | 'cf_challenge' | 'r18_gate';

export type PageFetchResult = {
  html: string;
  finalUrl: string;
  status: number;
  block?: BlockReason;
};

export type ListingResult = {
  items: Work[];
  hasNextPage: boolean;
};

const CHAPTER_DATE_LINE_RE =
  /^\d{4}[/年]\d{1,2}[/月]\d{1,2}日?(?:\([月火水木金土日]\))?(?:\s+\d{1,2}:\d{2}(?::\d{2})?)?$/;

const NAV_CHAPTER_NOISE_RE =
  /^(?:目\s*次|次の話|前の話|ホーム|ランキング|話一覧|各話一覧|本文|読者層が似ている作品)$/;

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeAttr(text: string): string {
  return escapeHtml(text).replace(/"/g, '&quot;');
}

export function normalizeUrlProtocol(raw: string): string {
  const trimmed = raw.trim();
  return trimmed.startsWith('//') ? `https:${trimmed}` : trimmed;
}

export function encodeQuery(params: Record<string, string>): string {
  return Object.entries(params)
    .map(
      ([key, value]) =>
        `${encodeURIComponent(key)}=${encodeURIComponent(value)}`,
    )
    .join('&');
}

function normalizeDate(raw: string | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const isoMatch = trimmed.match(/(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (isoMatch) {
    return `${isoMatch[1]}-${isoMatch[2].padStart(2, '0')}-${isoMatch[3].padStart(2, '0')}`;
  }

  const jpMatch = trimmed.match(/(\d{4})年(\d{1,2})月(\d{1,2})日/);
  if (jpMatch) {
    return `${jpMatch[1]}-${jpMatch[2].padStart(2, '0')}-${jpMatch[3].padStart(2, '0')}`;
  }

  return null;
}

function normalizeHamelnImageUrl(rawUrl: string): string {
  let normalized = normalizeUrlProtocol(rawUrl);
  if (normalized.startsWith('/')) {
    normalized = `https://img.syosetu.org${normalized}`;
  } else if (/^http:\/\//i.test(normalized)) {
    normalized = normalized.replace(/^http:\/\//i, 'https://');
  }
  normalized = normalized.replace(
    /^https:\/\/(?:h\.)?syosetu\.org\/img\//i,
    'https://img.syosetu.org/img/',
  );
  try {
    const url = new URL(normalized, 'https://img.syosetu.org/');
    return /^https?:$/.test(url.protocol) && !url.username && !url.password
      ? url.href
      : '';
  } catch {
    return '';
  }
}

function cleanChapterLines(rawText: string): string {
  return rawText
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map(line => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .filter(line => !CHAPTER_DATE_LINE_RE.test(line))
    .filter(line => line !== '(改)')
    .filter(line => !/^[●○◆◇■□★☆※・]$/.test(line))
    .join(' ')
    .trim();
}

export function settingString(
  ctx: Context,
  key: string,
  fallback: string,
): string {
  const value = ctx.settings[key];
  return typeof value === 'string' ? value.trim() : fallback;
}

export function settingBool(
  ctx: Context,
  key: string,
  fallback: boolean,
): boolean {
  const value = ctx.settings[key];
  return typeof value === 'boolean' ? value : fallback;
}

export function requestDelay(value: unknown): number {
  const ms = Number(value ?? '1000');
  return Number.isFinite(ms) && ms >= 0
    ? Math.min(10000, Math.floor(ms))
    : 1000;
}

export function parseTargetRef(rawPath: string): TargetRef | undefined {
  const normalized = normalizeUrlProtocol(rawPath);
  if (!normalized) return undefined;
  if (
    /^[a-z][a-z\d+.-]*:/i.test(normalized) &&
    !/^https?:\/\//i.test(normalized)
  )
    return undefined;

  if (/^\d+$/.test(normalized)) {
    return { id: normalized, isR18: false };
  }

  let host = '';
  let pathname = normalized.split(/[?#]/, 1)[0];
  if (/^https?:\/\//i.test(normalized)) {
    try {
      const url = new URL(normalized);
      if (
        !/^(?:h\.|novel\.)?syosetu\.org$/.test(url.hostname) ||
        url.username ||
        url.password
      )
        return undefined;
      host = url.hostname.toLowerCase();
      pathname = url.pathname;
    } catch {
      return undefined;
    }
  }

  const r18Prefix =
    host === 'h.syosetu.org' ||
    /^\/?r18(?:\/|$)/i.test(pathname) ||
    /[?&]mode=search_r18\b/i.test(normalized);

  const novelMatch = pathname.match(
    /^(?:\/?r18)?\/?novel\/(\d+)(?:\/(?:index\.html|(\d+)\.html))?\/?$/i,
  );
  if (novelMatch) {
    return {
      id: novelMatch[1],
      isR18: r18Prefix,
      chapterId: novelMatch[2],
    };
  }

  if (host === 'novel.syosetu.org') {
    const legacyMatch = pathname.match(
      /^\/(\d+)(?:\/(?:index\.html|(\d+)\.html))?\/?$/i,
    );
    if (legacyMatch) {
      return {
        id: legacyMatch[1],
        isR18: false,
        chapterId: legacyMatch[2],
      };
    }
  }

  const detailMatch = normalized.match(/[?&]nid=(\d+)(?:&|#|$)/i);
  if (
    detailMatch &&
    (/[?&]mode=(?:ss_detail|ss_detail3|ss_view_all)(?:&|#|$)/i.test(
      normalized,
    ) ||
      /^https?:\/\/(?:h\.)?syosetu\.org\/\?/i.test(normalized))
  ) {
    return {
      id: detailMatch[1],
      isR18: r18Prefix,
    };
  }

  return undefined;
}

export function formatNovelPath(id: string, isR18: boolean): string {
  return isR18 ? `/r18/novel/${id}/` : `/novel/${id}/`;
}

export function formatChapterPath(
  id: string,
  chapterId: string,
  isR18: boolean,
): string {
  return isR18
    ? `/r18/novel/${id}/${chapterId}.html`
    : `/novel/${id}/${chapterId}.html`;
}

export function buildOriginUrl(pathOrUrl: string): string {
  const normalized = normalizeUrlProtocol(pathOrUrl);
  if (/^https?:\/\//i.test(normalized)) {
    const url = new URL(normalized);
    if (
      !/^(?:h\.|novel\.)?syosetu\.org$/.test(url.hostname) ||
      url.username ||
      url.password
    )
      throw new Error('ソースURLが不正です (Hameln: invalid source URL.)');
    return url.href;
  }
  if (/^[a-z][a-z\d+.-]*:/i.test(normalized))
    throw new Error('ソースURLが不正です (Hameln: invalid source URL.)');
  if (/^\/?r18(?:\/|$)/i.test(normalized)) {
    const stripped = normalized.replace(/^\/?r18/i, '');
    return `${R18_BASE_URL}${stripped.startsWith('/') ? stripped : `/${stripped}`}`;
  }
  return `${BASE_URL}${normalized.startsWith('/') ? normalized : `/${normalized}`}`;
}

export function applyProxy(ctx: Context, targetUrl: string): string {
  const proxy = settingString(ctx, 'syosetuOrgProxyUrl', '').replace(
    /\/+$/,
    '',
  );
  if (!proxy) return targetUrl;

  if (/\{url\}|\{encodedUrl\}/i.test(proxy)) {
    const expanded = proxy
      .replace(/\{encodedUrl\}/gi, encodeURIComponent(targetUrl))
      .replace(/\{url\}/gi, targetUrl);
    const url = new URL(expanded);
    if (!/^https?:$/.test(url.protocol) || url.username || url.password)
      throw new Error('プロキシURLが不正です (Hameln: invalid proxy URL.)');
    return url.href;
  }

  if (/^https?:\/\//i.test(proxy)) {
    return targetUrl.replace(/^https?:\/\/(?:h\.)?syosetu\.org/i, proxy);
  }

  throw new Error(
    'プロキシにはHTTP(S)のURLを指定してください (Hameln: proxy URL must be an HTTP(S) URL.)',
  );
}

export function requestCookies(ctx: Context, allowR18: boolean): string {
  const cookieParts: string[] = [];
  const customCookie = settingString(ctx, 'syosetuOrgCookie', '')
    .replace(/^cookie\s*:\s*/i, '')
    .replace(/[\r\n]+\s*/g, ' ')
    .trim();
  if (customCookie) {
    cookieParts.push(
      ...customCookie
        .split(';')
        .map(part => part.trim())
        .filter(part => part && !/^over18\s*=/i.test(part)),
    );
  }
  // Request-local override also disables an age cookie saved by older versions.
  // Never modify the host's persistent cookies when a source setting changes.
  cookieParts.push(allowR18 ? 'over18=off' : 'over18=on');
  return cookieParts.join('; ');
}

export function detectBlockReason(
  status: number,
  html: string,
  headers?: Headers,
): BlockReason | undefined {
  const cfMitigated = headers?.get('cf-mitigated')?.trim().toLowerCase() || '';
  if (
    cfMitigated === 'challenge' ||
    /<title[^>]*>\s*(?:Just a moment[.…]*|Please Wait[.…]* \| Cloudflare|しばらくお待ちください[.…]*)\s*<\/title>/i.test(
      html,
    ) ||
    /window\._cf_chl_opt\s*=|id=["']cf-browser-verification["']|\/cdn-cgi\/challenge-platform\/h\//i.test(
      html,
    )
  ) {
    return 'cf_challenge';
  }

  if (
    status === 403 &&
    (/<title[^>]*>\s*Attention Required!\s*\|\s*Cloudflare\s*<\/title>/i.test(
      html,
    ) ||
      /Sorry,\s*you have been blocked/i.test(html) ||
      /cloudflare/i.test(html))
  ) {
    return 'geo_blocked';
  }

  if (
    /<title[^>]*>\s*R18閲覧確認ページ\s*<\/title>/.test(html) ||
    (!/id\s*=\s*["']honbun["']/i.test(html) &&
      !/id\s*=\s*["']maind["']/i.test(html) &&
      /あなたは18歳以上ですか|あなたは成人ですか|この先はR-18作品|18歳未満の方の閲覧/.test(
        html,
      ))
  ) {
    return 'r18_gate';
  }

  return undefined;
}

export function formatBlockMessage(
  reason: BlockReason,
  status: number,
): string {
  if (reason === 'geo_blocked') {
    return (
      'Cloudflare WAFによりsyosetu.orgへのアクセスが拒否されました。日本国外のIPやデータセンター・公開プロキシが制限されている可能性があります。別のネットワークを使用するか、プロキシ／ミラーURL設定を確認してください ' +
      `(Access to syosetu.org is blocked by Cloudflare WAF, HTTP ${status}. Some overseas IP ranges, datacenters, or public proxies may be restricted. Try another network or check the proxy/mirror URL setting.)`
    );
  }
  if (reason === 'cf_challenge') {
    return (
      'Cloudflareの手動認証が必要です。設定の「ブラウザで手動認証」を有効にして認証を完了し、再試行してください。CAPTCHAの自動解決は行いません ' +
      '(Cloudflare verification is required. Enable "Manual browser verification" in source settings, complete verification, and retry. CAPTCHAs are not solved automatically.)'
    );
  }
  return (
    'R-18作品の閲覧には年齢確認が必要です。設定の「R-18を許可」を有効にするか、WebViewで確認してください ' +
    '(Age confirmation is required for R-18 works. Enable "Allow R-18" in source settings or confirm your age in the WebView; over18=off.)'
  );
}

function cleanAnchorText($: CheerioAPI, el: CheerioSelection): string {
  const clone = el.clone();
  clone
    .find(
      '.search_novel_order, .date, .episode-list__mark, .episode-list__date, .episode-list__revision, time',
    )
    .remove();
  clone.find('br').replaceWith('\n');
  return cleanChapterLines(clone.text());
}

function parseNovelList(html: string): Work[] {
  const $ = loadCheerio(html);
  const novels: Work[] = [];
  const seen = new Set<string>();

  const pushCandidate = (anchor: CheerioSelection) => {
    if (anchor.closest('#header, #footer, #nav2, .topicPath').length > 0) {
      return;
    }

    const href = anchor.attr('href');
    if (!href || href.includes('#') || href.includes('mode=review')) return;
    const ref = parseTargetRef(href);
    if (!ref || ref.chapterId) return;

    const key = `${ref.isR18 ? 'r18' : 'std'}:${ref.id}`;
    if (seen.has(key)) return;

    const name = cleanAnchorText($, anchor);
    if (!name || NAV_CHAPTER_NOISE_RE.test(name)) {
      return;
    }

    seen.add(key);
    novels.push({
      title: name,
      path: formatNovelPath(ref.id, ref.isR18),
    });
  };

  // Desktop search & ranking cards (.section3)
  $('.section3').each((_idx, el) => {
    const container = $(el);
    const primary = container
      .find(
        'div.blo_title_base > a[href*="/novel/"], a.blo_title_link[href*="/novel/"], h3 > a[href*="/novel/"], a.search_novel_title[href*="/novel/"]',
      )
      .first();
    if (primary.length) {
      pushCandidate(primary);
      return;
    }
    const fallback = container.find('a[href*="/novel/"]').first();
    if (fallback.length) pushCandidate(fallback);
  });

  // Mobile / modern search & ranking cards (.search_box, .section)
  if (!novels.length) {
    $(
      'a.search_novel_title[href*="/novel/"], .search_box a[href*="/novel/"], div.section[id^="h"] a[href*="/novel/"]',
    ).each((_idx, el) => {
      pushCandidate($(el));
    });
  }

  // Mobile top page & author works (ul.entry)
  if (!novels.length) {
    $('ul.entry > li > a[href*="/novel/"]').each((_idx, el) => {
      pushCandidate($(el));
    });
  }

  // Desktop home / top sections (#main div.section.normal)
  if (!novels.length) {
    $('#main div.section.normal a[href*="/novel/"]').each((_idx, el) => {
      pushCandidate($(el));
    });
  }

  // Generic fallback for novel links outside chrome
  if (!novels.length) {
    $('a[href*="/novel/"]').each((_idx, el) => {
      pushCandidate($(el));
    });
  }

  return novels;
}

export function parseListingPage(
  html: string,
  page: number,
  currentUrl: string,
  allowR18: boolean,
): ListingResult {
  const $ = loadCheerio(html);
  const text = $('#main, #maind').text() || $('body').text();
  if (
    /該当する(?:作品|小説)はありません|検索結果(?:は|が)?ありません|見つかりませんでした|(?:^|\D)0件/.test(
      text,
    )
  ) {
    return { items: [], hasNextPage: false };
  }
  const allItems = parseNovelList(html);
  if (!allItems.length)
    throw new Error(
      '作品一覧が見つからないか、ページ構成が変更されています (Hameln: novel listing was not found or its layout changed.)',
    );
  const items = allowR18
    ? allItems
    : allItems.filter(item => !item.path.startsWith('/r18/'));
  const active = $('div.paging strong, .pagination [aria-current="page"]')
    .first()
    .text()
    .trim();
  if (/^\d+$/.test(active) && Number(active) !== page)
    throw new Error(
      '指定とは異なる検索結果ページが返されました (Hameln returned a different result page.)',
    );
  const current = new URL(currentUrl);
  const hasNextPage = $(
    '.paging a[href], .pagination a[href], .pager a[href], a[rel="next"]',
  )
    .toArray()
    .some(element => {
      try {
        const url = new URL($(element).attr('href') || '', current);
        return (
          url.origin === current.origin &&
          url.pathname === current.pathname &&
          Number(url.searchParams.get('page') || 1) > page
        );
      } catch {
        return false;
      }
    });
  return { items, hasNextPage };
}

export function extractTextWithBreaks(
  $: CheerioAPI,
  el: CheerioSelection,
): string {
  const clone = el.clone();
  clone.find('script, style, hr').remove();
  clone.find('br').replaceWith('\n');
  return clone
    .text()
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map(line => line.trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function parseStatusFromText(text: string): WorkStatus {
  if (/未完/.test(text)) return WorkStatus.OnHiatus;
  if (/完結/.test(text)) return WorkStatus.Completed;
  if (/連載中/.test(text)) return WorkStatus.Ongoing;
  if (/短編/.test(text)) return WorkStatus.Completed;
  if (/連載/.test(text)) return WorkStatus.Ongoing;
  return WorkStatus.Unknown;
}

function extractEpisodeId(
  href: string | undefined,
  novelId: string,
): string | undefined {
  if (!href) return undefined;
  const trimmed = href.trim();
  if (
    !trimmed ||
    trimmed.startsWith('#') ||
    trimmed.includes('mode=') ||
    /(?:^|\/)index\.html(?:[?#].*)?$/i.test(trimmed)
  ) {
    return undefined;
  }

  const relMatch = trimmed.match(/^(?:\.\/)?(\d+)\.html(?:[?#].*)?$/i);
  if (relMatch) return relMatch[1];

  const ref = parseTargetRef(trimmed);
  if (ref && ref.id === novelId && ref.chapterId) {
    return ref.chapterId;
  }

  return undefined;
}

function pushChapter(
  chapters: Chapter[],
  seen: Set<string>,
  novelId: string,
  isR18: boolean,
  chapterId: string,
  name: string,
  releaseTime: string | null,
): void {
  const path = formatChapterPath(novelId, chapterId, isR18);
  if (seen.has(path)) return;
  seen.add(path);

  chapters.push({
    title: name || `第${chapterId}話`,
    path,
    number: Number(chapterId),
    ...(releaseTime ? { releaseLabel: releaseTime } : {}),
  });
}

function parseSectionEpisodeList(
  $: CheerioAPI,
  novelId: string,
  isR18: boolean,
): Chapter[] {
  const chapters: Chapter[] = [];
  const seen = new Set<string>();
  const episodeLists = $('section.episode-list');
  if (!episodeLists.length) return chapters;

  episodeLists.find('li').each((_idx, el) => {
    const $item = $(el);
    if ($item.hasClass('episode-list__chapter')) return;

    const link = $item
      .find('a.episode-list__link, a[href]')
      .filter((_i, a) => Boolean(extractEpisodeId($(a).attr('href'), novelId)))
      .first();
    const chapterId = extractEpisodeId(link.attr('href'), novelId);
    if (!chapterId) return;

    const titleEl = link.find('.episode-list__title').first();
    const rawName = titleEl.length
      ? cleanChapterLines(titleEl.text())
      : cleanAnchorText($, link);

    const timeEl = link.find('time').first();
    const releaseTime = normalizeDate(
      timeEl.attr('datetime') ||
        timeEl.text() ||
        link.find('.episode-list__date').text(),
    );

    pushChapter(
      chapters,
      seen,
      novelId,
      isR18,
      chapterId,
      rawName,
      releaseTime,
    );
  });

  return chapters;
}

function parseTableChapters(
  $: CheerioAPI,
  novelId: string,
  isR18: boolean,
): Chapter[] {
  const chapters: Chapter[] = [];
  const seen = new Set<string>();

  $('table').each((_tIdx, tbl) => {
    const $table = $(tbl);
    if (
      $table.closest('#header, #footer, .section3').length > 0 ||
      !$table
        .find('a[href]')
        .toArray()
        .some(a => Boolean(extractEpisodeId($(a).attr('href'), novelId)))
    ) {
      return;
    }

    $table.find('tr').each((_rIdx, row) => {
      const $row = $(row);
      const cells = $row.find('td, th');
      const link = $row
        .find('a[href]')
        .filter((_i, a) =>
          Boolean(extractEpisodeId($(a).attr('href'), novelId)),
        )
        .first();
      const chapterId = extractEpisodeId(link.attr('href'), novelId);

      if (!chapterId) return;

      const name = cleanAnchorText($, link);
      const timeEl = $row.find('time').first();
      const dateCellText =
        timeEl.attr('datetime') || timeEl.text() || cells.last().text();
      const releaseTime = normalizeDate(dateCellText);

      pushChapter(chapters, seen, novelId, isR18, chapterId, name, releaseTime);
    });
  });

  return chapters;
}

function parseMobileEntryChapters(
  $: CheerioAPI,
  novelId: string,
  isR18: boolean,
): Chapter[] {
  const chapters: Chapter[] = [];
  const seen = new Set<string>();

  $('ul.entry').each((_uIdx, ul) => {
    const $ul = $(ul);
    if ($ul.closest('#header, #footer').length > 0) return;

    const hasEpisodes = $ul
      .find('a[href]')
      .toArray()
      .some(a => Boolean(extractEpisodeId($(a).attr('href'), novelId)));
    if (!hasEpisodes) return;

    $ul.children('li').each((_lIdx, li) => {
      const $li = $(li);
      const link = $li
        .find('a[href]')
        .filter((_i, a) =>
          Boolean(extractEpisodeId($(a).attr('href'), novelId)),
        )
        .first();
      const chapterId = extractEpisodeId(link.attr('href'), novelId);

      if (!chapterId) return;

      const name = cleanAnchorText($, link);
      const timeEl = link.find('time').first();
      const releaseTime = normalizeDate(
        timeEl.attr('datetime') ||
          timeEl.text() ||
          link.find('.date').first().text() ||
          link.text(),
      );

      pushChapter(chapters, seen, novelId, isR18, chapterId, name, releaseTime);
    });
  });

  return chapters;
}

function parseFallbackChapters(
  $: CheerioAPI,
  novelId: string,
  isR18: boolean,
): Chapter[] {
  const chapters: Chapter[] = [];
  const seen = new Set<string>();

  $('a[href]').each((_idx, el) => {
    const $link = $(el);
    if (
      $link.hasClass('next_page_link') ||
      $link.hasClass('prev_page_link') ||
      $link.closest(
        '#header, #footer, #nav2, .novelnavi, .section3, .topicPath',
      ).length > 0
    ) {
      return;
    }

    const chapterId = extractEpisodeId($link.attr('href'), novelId);
    if (!chapterId) return;

    const name = cleanAnchorText($, $link);
    if (!name || NAV_CHAPTER_NOISE_RE.test(name)) return;

    const timeEl = $link.find('time').first();
    const releaseTime = normalizeDate(
      timeEl.attr('datetime') ||
        timeEl.text() ||
        $link.find('.date').first().text() ||
        $link.parent().find('.date, time').first().text(),
    );

    pushChapter(chapters, seen, novelId, isR18, chapterId, name, releaseTime);
  });

  return chapters;
}

export function extractChapters(
  $: CheerioAPI,
  novelId: string,
  isR18: boolean,
): Chapter[] {
  const fromEpisodeList = parseSectionEpisodeList($, novelId, isR18);
  if (fromEpisodeList.length > 0) return fromEpisodeList;

  const fromTable = parseTableChapters($, novelId, isR18);
  if (fromTable.length > 0) return fromTable;

  const fromMobileEntry = parseMobileEntryChapters($, novelId, isR18);
  if (fromMobileEntry.length > 0) return fromMobileEntry;

  if ($('#honbun').length > 0) return [];
  return parseFallbackChapters($, novelId, isR18);
}

export function renderBodyFragment(
  $: CheerioAPI,
  container: CheerioSelection,
  trimBoundaryBreaks = false,
): { html: string } {
  const clone = container.clone();
  clone
    .find(
      'script, style, noscript, iframe, object, embed, form, input, button, svg, [hidden], #maegaki_open, #atogaki_open, .novelnavi',
    )
    .remove();

  clone.find('a[name="img"][href], a[href*="/img/user/"]').each((_i, el) => {
    const $a = $(el);
    const rawHref = $a.attr('href')?.trim();
    if (!rawHref) return;
    const src = normalizeHamelnImageUrl(rawHref);
    const alt = $a.attr('alt')?.trim() || '挿絵';
    if (src)
      $a.replaceWith(
        `<p><img src="${escapeAttr(src)}" alt="${escapeAttr(alt)}" /></p>`,
      );
    else $a.replaceWith($a.contents());
  });

  clone.find('img[src]').each((_i, el) => {
    const $img = $(el);
    const rawSrc = $img.attr('src')?.trim();
    if (!rawSrc) return;
    const src = normalizeHamelnImageUrl(rawSrc);
    if (src) $img.attr('src', src);
    else $img.remove();
  });
  clone.find('*').each((_, element) => {
    const node = $(element);
    const src = node.attr('src');
    const alt = node.attr('alt');
    for (const attribute of Object.keys(element.attribs))
      node.removeAttr(attribute);
    if (element.tagName === 'img') {
      if (src) node.attr('src', src);
      else node.remove();
      if (alt) node.attr('alt', alt);
    } else if (
      !/^(p|br|hr|div|span|strong|b|em|i|u|s|blockquote|h[1-6]|ruby|rt|rp)$/.test(
        element.tagName,
      )
    ) {
      node.replaceWith(node.contents());
    }
  });

  let html = (clone.html() || '').trim();
  if (trimBoundaryBreaks) {
    html = html
      .replace(/^(?:\s*(?:<br\s*\/?>|<hr\s*\/?>)\s*)+/gi, '')
      .replace(/(?:\s*(?:<br\s*\/?>|<hr\s*\/?>)\s*)+$/gi, '')
      .trim();
  }

  return { html };
}
