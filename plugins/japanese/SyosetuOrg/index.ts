import {
  type Chapter,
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
  InputType,
  NekoriEvents,
  type SettingNode,
  type Values,
  type Work,
  WorkStatus,
} from '@nekori/api/plugin';
import { webview } from '@nekori/webview';
import { type CheerioAPI, load as loadCheerio } from 'cheerio';

const BASE_URL = 'https://syosetu.org';
const R18_BASE_URL = 'https://h.syosetu.org';

type CheerioSelection = ReturnType<CheerioAPI>;

type TargetRef = {
  id: string;
  isR18: boolean;
  chapterId?: string;
};

type BlockReason = 'geo_blocked' | 'cf_challenge' | 'r18_gate';

type PageFetchResult = {
  html: string;
  finalUrl: string;
  status: number;
  block?: BlockReason;
};

const CHAPTER_DATE_LINE_RE =
  /^\d{4}[/年]\d{1,2}[/月]\d{1,2}日?(?:\([月火水木金土日]\))?(?:\s+\d{1,2}:\d{2}(?::\d{2})?)?$/;

const NAV_CHAPTER_NOISE_RE =
  /^(?:目\s*次|次の話|前の話|ホーム|ランキング|話一覧|各話一覧|本文|読者層が似ている作品)$/;

const filters = [
  {
    key: 'keyword',
    type: InputType.Text,
    label: 'キーワード (Keyword)',
    defaultValue: '',
  },
  {
    key: 'browse',
    type: InputType.Picker,
    label: '表示モード (Browse mode)',
    defaultValue: 'popular',
    options: [
      { label: '総合評価順 (Highest rated)', value: 'popular' },
      { label: '更新順 (Recently updated)', value: 'latest' },
      { label: 'ランキング (Rankings)', value: 'rank' },
      { label: 'トップ (Homepage)', value: 'top' },
    ],
  },
  {
    key: 'gensaku',
    type: InputType.Picker,
    label: '原作 (Original work)',
    defaultValue: '',
    options: [
      { label: 'すべて (All)', value: '' },
      { label: 'オリジナル (Original)', value: '原作：オリジナル' },
    ],
  },
  {
    key: 'customGensaku',
    type: InputType.Text,
    label:
      '任意の原作名：例「東方Project」 (Custom original work, e.g. Touhou Project)',
    defaultValue: '',
  },
] satisfies readonly FilterNode[];

const settings = [
  {
    key: 'syosetuOrgProxyUrl',
    type: InputType.Text,
    label:
      'プロキシ／ミラーURL：日本国外からの接続用・任意 (Optional proxy/mirror URL for access from outside Japan; supports {url}, {encodedUrl}, or a base URL)',
    defaultValue: '',
  },
  {
    key: 'syosetuOrgCookie',
    type: InputType.Password,
    label:
      'カスタムCookie：任意 (Optional custom cookie: cf_clearance=...; over18=off; autologin=...)',
    defaultValue: '',
  },
  {
    key: 'syosetuOrgAllowR18',
    type: InputType.Switch,
    label:
      'R-18を許可 (Allow R-18; sends over18=off and supports h.syosetu.org)',
    defaultValue: true,
  },
  {
    key: 'syosetuOrgIncludeAuthorNotes',
    type: InputType.Switch,
    label: '前書き・後書きを表示 (Show author notes)',
    defaultValue: true,
  },
  {
    key: 'syosetuOrgFetchStatus',
    type: InputType.Switch,
    label:
      '作品の状態を追加取得：追加リクエスト1回 (Fetch status via ?mode=ss_detail; one extra request)',
    defaultValue: false,
  },
  {
    key: 'syosetuOrgInteractiveVerification',
    type: InputType.Switch,
    label:
      'ブラウザで手動認証：最大90秒 (Manual browser verification, up to 90 seconds)',
    defaultValue: false,
  },
  {
    key: 'syosetuOrgRequestDelay',
    type: InputType.Picker,
    label: 'リクエスト間隔：ミリ秒 (Request interval, ms)',
    defaultValue: '1000',
    requiresRestart: true,
    options: [
      { label: '待機なし (No delay, 0 ms)', value: '0' },
      { label: '500ミリ秒 (500 ms)', value: '500' },
      { label: '1000ミリ秒・推奨 (1000 ms, recommended)', value: '1000' },
      { label: '1500ミリ秒・控えめ (1500 ms, conservative)', value: '1500' },
      { label: '2500ミリ秒 (2500 ms)', value: '2500' },
    ],
  },
] satisfies readonly SettingNode[];

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeAttr(text: string): string {
  return escapeHtml(text).replace(/"/g, '&quot;');
}

function normalizeUrlProtocol(raw: string): string {
  const trimmed = raw.trim();
  return trimmed.startsWith('//') ? `https:${trimmed}` : trimmed;
}

function encodeQuery(params: Record<string, string>): string {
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

function settingString(ctx: Context, key: string, fallback: string): string {
  const value = ctx.settings[key];
  return typeof value === 'string' ? value.trim() : fallback;
}

function settingBool(ctx: Context, key: string, fallback: boolean): boolean {
  const value = ctx.settings[key];
  return typeof value === 'boolean' ? value : fallback;
}

function requestDelay(value: unknown): number {
  const ms = Number(value ?? '1000');
  return Number.isFinite(ms) && ms >= 0
    ? Math.min(10000, Math.floor(ms))
    : 1000;
}

function parseTargetRef(rawPath: string): TargetRef | undefined {
  const normalized = normalizeUrlProtocol(rawPath);
  if (!normalized) return undefined;
  if (
    /^[a-z][a-z\d+.-]*:/i.test(normalized) &&
    !/^https?:\/\//i.test(normalized)
  )
    return undefined;
  if (/^https?:\/\//i.test(normalized) || normalized.startsWith('//')) {
    try {
      const url = new URL(normalized);
      if (
        !/^(?:h\.|novel\.)?syosetu\.org$/.test(url.hostname) ||
        url.username ||
        url.password
      )
        return undefined;
    } catch {
      return undefined;
    }
  }

  if (/^\d+$/.test(normalized)) {
    return { id: normalized, isR18: false };
  }

  const r18Prefix =
    /^\/?r18\//i.test(normalized) ||
    /^https?:\/\/h\.syosetu\.org/i.test(normalized) ||
    /[?&]mode=search_r18\b/i.test(normalized);

  const novelMatch = normalized.match(
    /(?:^|\/)novel\/(\d+)(?:\/(?:index\.html|(\d+)\.html))?\/?(?:[?#].*)?$/i,
  );
  if (novelMatch) {
    return {
      id: novelMatch[1],
      isR18: r18Prefix,
      chapterId: novelMatch[2],
    };
  }

  const legacySubdomainMatch = normalized.match(
    /^https?:\/\/novel\.syosetu\.org\/(\d+)(?:\/(?:index\.html|(\d+)\.html))?\/?(?:[?#].*)?$/i,
  );
  if (legacySubdomainMatch) {
    return {
      id: legacySubdomainMatch[1],
      isR18: false,
      chapterId: legacySubdomainMatch[2],
    };
  }

  const detailMatch = normalized.match(/[?&]nid=(\d+)(?:&|$)/i);
  if (
    detailMatch &&
    (/[?&]mode=(?:ss_detail|ss_detail3|ss_view_all)/i.test(normalized) ||
      /^https?:\/\/(?:h\.)?syosetu\.org\/\?/i.test(normalized))
  ) {
    return {
      id: detailMatch[1],
      isR18: r18Prefix,
    };
  }

  return undefined;
}

function formatNovelPath(id: string, isR18: boolean): string {
  return isR18 ? `/r18/novel/${id}/` : `/novel/${id}/`;
}

function formatChapterPath(
  id: string,
  chapterId: string,
  isR18: boolean,
): string {
  return isR18
    ? `/r18/novel/${id}/${chapterId}.html`
    : `/novel/${id}/${chapterId}.html`;
}

function buildOriginUrl(pathOrUrl: string): string {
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
  if (/^\/?r18\//i.test(normalized)) {
    const stripped = normalized.replace(/^\/?r18/i, '');
    return `${R18_BASE_URL}${stripped.startsWith('/') ? stripped : `/${stripped}`}`;
  }
  return `${BASE_URL}${normalized.startsWith('/') ? normalized : `/${normalized}`}`;
}

function applyProxy(ctx: Context, targetUrl: string): string {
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

function requestCookies(ctx: Context, allowR18: boolean): string {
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

function detectBlockReason(
  status: number,
  html: string,
  headers?: Headers,
): BlockReason | undefined {
  const cfMitigated = headers?.get('cf-mitigated')?.toLowerCase() || '';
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
      /あなたは18歳以上ですか|あなたは成人ですか|この先はR-18作品|18歳未満の方の閲覧/.test(
        html,
      ))
  ) {
    return 'r18_gate';
  }

  return undefined;
}

function formatBlockMessage(reason: BlockReason, status: number): string {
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

function parseListingPage(html: string, page: number, currentUrl: string) {
  const $ = loadCheerio(html);
  const text = $('#main, #maind').text() || $('body').text();
  if (
    /該当する(?:作品|小説)はありません|検索結果(?:は|が)?ありません|見つかりませんでした|(?:^|\D)0件/.test(
      text,
    )
  ) {
    return { items: [], hasNextPage: false };
  }
  const items = parseNovelList(html);
  if (!items.length)
    throw new Error(
      '作品一覧が見つからないか、ページ構成が変更されています (Hameln: novel listing was not found or its layout changed.)',
    );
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
      const url = new URL($(element).attr('href') || '', current);
      return (
        url.origin === current.origin &&
        url.pathname === current.pathname &&
        Number(url.searchParams.get('page') || 1) > page
      );
    });
  return { items, hasNextPage };
}

function extractTextWithBreaks($: CheerioAPI, el: CheerioSelection): string {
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

function parseStatusFromText(text: string): WorkStatus {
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

function extractChapters(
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

function renderBodyFragment(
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

class SyosetuOrgPlugin {
  constructor(private readonly ctx: Context) {}

  private async fetchPage(
    pathOrUrl: string,
    referer?: string,
  ): Promise<PageFetchResult> {
    const targetUrl = buildOriginUrl(pathOrUrl);
    const requestUrl = applyProxy(this.ctx, targetUrl);
    const allowR18 = settingBool(this.ctx, 'syosetuOrgAllowR18', true);
    const cookieHeader = requestCookies(this.ctx, allowR18);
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
      const response = await this.ctx.fetch(requestUrl, {
        headers,
        signal: this.ctx.signal,
      });
      const html = await response.text();
      const block = detectBlockReason(response.status, html, response.headers);

      if (block) {
        if (
          block === 'cf_challenge' &&
          settingBool(this.ctx, 'syosetuOrgInteractiveVerification', false)
        ) {
          return webview.run(
            { signal: this.ctx.signal, timeout: 90000 },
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
                status: response.status,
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

      if (
        (response.status === 429 || response.status === 503) &&
        attempt === 0
      ) {
        const retryHeader = response.headers.get('Retry-After');
        const retryAfter = retryHeader == null ? NaN : Number(retryHeader);
        const waitMs =
          Number.isFinite(retryAfter) && retryAfter >= 0
            ? Math.min(retryAfter * 1000, 10000)
            : 2500;
        await sleep(waitMs, this.ctx.signal);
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

  private assertPageReady(res: PageFetchResult): void {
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

  private async fetchSearchResults(
    params: Record<string, string>,
    pageNo: number,
  ): Promise<{ items: Work[]; hasNextPage: boolean }> {
    const url = `${BASE_URL}/search/?${encodeQuery(params)}`;
    const res = await this.fetchPage(url);
    this.assertPageReady(res);

    return parseListingPage(res.html, pageNo, url);
  }

  async listing(
    pageNo: number,
    selected: Values | undefined,
    query = '',
    forceLatest = false,
  ): Promise<{ items: Work[]; hasNextPage: boolean }> {
    if (!Number.isInteger(pageNo) || pageNo < 1) {
      return { items: [], hasNextPage: false };
    }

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
      const res = await this.fetchPage(`${BASE_URL}/?mode=rank`);
      this.assertPageReady(res);
      return {
        items: parseListingPage(res.html, 1, `${BASE_URL}/?mode=rank`).items,
        hasNextPage: false,
      };
    }

    if (browse === 'top' && !keyword && !gensaku) {
      if (pageNo > 1) return { items: [], hasNextPage: false };
      const res = await this.fetchPage(`${BASE_URL}/`);
      this.assertPageReady(res);
      return {
        items: parseListingPage(res.html, 1, BASE_URL + '/').items,
        hasNextPage: false,
      };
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

    return this.fetchSearchResults(params, pageNo);
  }

  private async fetchNovelWithR18Fallback(
    ref: TargetRef,
  ): Promise<{ res: PageFetchResult; isR18: boolean }> {
    const canonicalPath = formatNovelPath(ref.id, ref.isR18);
    let res = await this.fetchPage(canonicalPath);
    let isR18 = ref.isR18 || /^https?:\/\/h\.syosetu\.org/i.test(res.finalUrl);

    if (!isR18 && settingBool(this.ctx, 'syosetuOrgAllowR18', true)) {
      const mentionsR18Host =
        res.block === 'r18_gate' ||
        new RegExp(`h\\.syosetu\\.org\\/novel\\/${ref.id}\\b`, 'i').test(
          res.html,
        );
      if (mentionsR18Host) {
        const retryRes = await this.fetchPage(
          formatNovelPath(ref.id, true),
          `${R18_BASE_URL}/`,
        );
        res = retryRes;
        isR18 = true;
      }
    }

    return { res, isR18 };
  }

  async details(novelPath: string): Promise<Details> {
    const ref = parseTargetRef(novelPath);
    if (!ref) {
      throw new Error(
        `作品のパスが不正です (Invalid Hameln novel path: ${novelPath})`,
      );
    }
    if (ref.isR18 && !settingBool(this.ctx, 'syosetuOrgAllowR18', true)) {
      throw new Error(
        'このソース設定ではR-18作品が無効になっています (Hameln: R-18 works are disabled in this source settings.)',
      );
    }

    const { res, isR18 } = await this.fetchNovelWithR18Fallback(ref);
    this.assertPageReady(res);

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

    const title =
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
      '';
    if (!title)
      throw new Error(
        '作品タイトルが見つかりません (Hameln: work title was not found.)',
      );

    let author =
      root
        .find('[itemprop="author"] [itemprop="name"]')
        .first()
        .text()
        .trim() ||
      root.find('[itemprop="author"] a').first().text().trim() ||
      root.find('[itemprop="author"]').first().text().trim() ||
      root
        .find('a[href*="/user/"], a[href*="mode=user"]')
        .filter((_i, el) => $(el).closest('#header, #footer').length === 0)
        .first()
        .text()
        .trim();

    if (!author) {
      const authorSource = $('#pagetitle').first().length
        ? $('#pagetitle').first()
        : headerScope;
      const headerText = extractTextWithBreaks($, authorSource);
      const authorMatch =
        headerText.match(/作者[：:]\s*([^\n]+)/) ||
        headerText.match(/(?:^|[\s\u3000])作[：:]\s*([^\n]+)/);
      if (authorMatch?.[1]) {
        author = authorMatch[1].trim();
      }
    }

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

    const genreList: string[] = [];
    const addGenre = (text: string) => {
      const cleaned = text.replace(/\s+/g, ' ').trim();
      if (cleaned && !genreList.includes(cleaned)) {
        genreList.push(cleaned);
      }
    };

    root
      .find('[itemprop="genre"] a, [itemprop="keywords"] a')
      .each((_i, el) => {
        addGenre($(el).text());
      });
    headerScope
      .find('a.alert_color, a[href*="mode=search"]')
      .filter((_i, el) => $(el).closest('#header, #footer').length === 0)
      .each((_i, el) => {
        addGenre($(el).text());
      });

    const ssDivs = root.find('.ss');
    let summary = '';
    if (ssDivs.length >= 2 && $('#honbun').length === 0) {
      const candidate = ssDivs.eq(1);
      if (
        candidate.find('section.episode-list, table, ul.entry').length === 0 &&
        candidate.attr('id') !== 'fmenu'
      ) {
        summary = extractTextWithBreaks($, candidate);
      }
    }
    if (!summary) {
      summary =
        $('meta[name="description"]').attr('content')?.trim() ||
        $('meta[property="og:description"]').attr('content')?.trim() ||
        '';
    }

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

    if (settingBool(this.ctx, 'syosetuOrgFetchStatus', false)) {
      try {
        const detailOrigin = isR18 ? R18_BASE_URL : BASE_URL;
        const detailRes = await this.fetchPage(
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
        if (this.ctx.signal.aborted) throw error;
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

  async chapter(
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
      !settingBool(this.ctx, 'syosetuOrgAllowR18', true)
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

    let isR18 = ref.isR18;
    let normalizedPath = ref.chapterId
      ? formatChapterPath(ref.id, ref.chapterId, isR18)
      : formatNovelPath(ref.id, isR18);
    let res = await this.fetchPage(
      normalizedPath,
      buildOriginUrl(formatNovelPath(ref.id, isR18)),
    );

    if (!isR18 && settingBool(this.ctx, 'syosetuOrgAllowR18', true)) {
      const mentionsR18Host =
        res.block === 'r18_gate' ||
        new RegExp(`h\\.syosetu\\.org\\/novel\\/${ref.id}\\b`, 'i').test(
          res.html,
        );
      if (mentionsR18Host) {
        isR18 = true;
        normalizedPath = ref.chapterId
          ? formatChapterPath(ref.id, ref.chapterId, true)
          : formatNovelPath(ref.id, true);
        res = await this.fetchPage(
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

    this.assertPageReady(res);

    const $ = loadCheerio(res.html);
    const honbun = $('#honbun').first();
    if (honbun.length === 0) {
      throw new Error(
        `本文が見つかりません (Hameln chapter body #honbun was not found for ${normalizedPath})`,
      );
    }

    const includeNotes = settingBool(
      this.ctx,
      'syosetuOrgIncludeAuthorNotes',
      true,
    );

    const titleSpan = $(
      '#maind span[style*="font-size:120%"], #maind span[style*="font-size: 120%"], #ss span[style*="font-size:120%"], #ss span[style*="font-size: 120%"], div.ss span[style*="font-size:120%"], div.ss span[style*="font-size: 120%"]',
    )
      .filter(
        (_i, el) =>
          $(el).find('a').length === 0 &&
          $(el).closest('#header, #footer').length === 0,
      )
      .first();

    let chapterTitle = '';
    if (titleSpan.length > 0) {
      const titleClone = titleSpan.clone();
      titleClone.find('br').replaceWith(' — ');
      chapterTitle = titleClone.text().replace(/\s+/g, ' ').trim();
    } else {
      chapterTitle = $('#pagetitle .subtitle, #ss > h2').first().text().trim();
    }

    const sections: string[] = [];

    if (chapterTitle) {
      sections.push(`<h1>${escapeHtml(chapterTitle)}</h1>`);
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

    if (!sections.length) {
      throw new Error('本文が空です (Hameln chapter content was empty)');
    }

    return {
      state: ChapterState.Ready,
      contentType: ContentType.Novel,
      html: sections.join('\n'),
    };
  }

  resolve(path: string): string {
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
}

export default definePlugin(
  {
    apiVersion: 3,
    id: 'syosetu.org',
    name: 'Hameln (ハーメルン)',
    version: '1.1.1',
    baseUrl: BASE_URL,
    assets: {
      icon: 'icon.svg',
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
      new SyosetuOrgPlugin(ctx).listing(page, selected, query),
    details: ({ ctx, path }) => new SyosetuOrgPlugin(ctx).details(path),
    chapter: ({ ctx, work, path }) =>
      new SyosetuOrgPlugin(ctx).chapter(work, path),
    resolveUrl: ({ ctx, path }) => new SyosetuOrgPlugin(ctx).resolve(path),
  },
  events => {
    events.handle(
      NekoriEvents.HomepageAction,
      ({ ctx, page, filters: selected, action }) =>
        new SyosetuOrgPlugin(ctx).listing(
          page,
          selected,
          '',
          action.type === HomepageType.Latest,
        ),
    );
  },
);
