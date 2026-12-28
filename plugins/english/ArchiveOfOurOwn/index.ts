import {
  type Chapter,
  ChapterLayout,
  ChapterState,
  ContentType,
  ContentWarning,
  type Context,
  definePlugin,
  type Details,
  type FilterNode,
  HomepageType,
  NekoriEvents,
  type Option,
  readSourceText,
  type Values,
  type Work,
  WorkStatus,
} from '@nekori/api/plugin';
import { type CheerioAPI, load as loadCheerio } from 'cheerio';

import { filters as ao3Filters, TAG_FILTERS } from './filters';

const BASE_URL = 'https://archiveofourown.org';

const DEFAULT_HEADERS = {
  Accept: 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.9',
};

type SuggestionCacheEntry = {
  expires: number;
  result: Promise<Option[]>;
};

const suggestionCache = new Map<string, SuggestionCacheEntry>();

function normalizePath(input: string): string {
  let path = input.trim();
  if (/^(?:https?:)?\/\//i.test(path)) {
    const match = path.match(
      /^(?:https?:)?\/\/(?:www\.)?archiveofourown\.org(\/[^#]*)?(?:#.*)?$/i,
    );
    if (!match) throw new Error('Please enter an Archive of Our Own URL.');
    path = match[1] || '/';
  }
  path = `/${path.replace(/^\/+/, '').split(/[?#]/)[0]}`;
  const match = path.match(
    /^\/(?:works\/\d+(?:\/chapters\/\d+)?|chapters\/\d+)\/?$/,
  );
  if (!match) throw new Error('Invalid AO3 work or chapter path.');
  return path.replace(/\/$/, '');
}

function workPath(input: string): string {
  const path = normalizePath(input);
  const match = path.match(/^\/works\/\d+/);
  if (!match) throw new Error('Please enter an AO3 work URL.');
  return match[0];
}

function toReleasedAt(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const match = raw.match(
    /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?/,
  );
  if (!match) return undefined;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4] ?? '00');
  const minute = Number(match[5] ?? '00');
  const second = Number(match[6] ?? '00');
  const date = new Date(
    Date.UTC(year, month - 1, day, hour, minute, second, 0),
  );
  if (
    !Number.isFinite(date.getTime()) ||
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() + 1 !== month ||
    date.getUTCDate() !== day ||
    date.getUTCHours() !== hour ||
    date.getUTCMinutes() !== minute ||
    date.getUTCSeconds() !== second
  ) {
    return undefined;
  }
  return date.toISOString();
}

function filterText(filters: Values | undefined, key: string): string {
  const value = filters?.[key];
  return typeof value === 'string' ? value.trim() : '';
}

function filterTags(
  filters: Values | undefined,
  key: keyof typeof TAG_FILTERS,
): string[] {
  const value = filters?.[key];
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const names: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') continue;
    const name = item.trim();
    if (!name || seen.has(name)) continue;
    seen.add(name);
    names.push(name);
  }
  return names;
}

class ArchiveOfOurOwn {
  constructor(private readonly ctx: Context) {}

  private async request(
    path: string,
    headers?: Record<string, string>,
  ): Promise<string> {
    const url = `${this.ctx.baseUrl}${path}`;
    const response = await this.ctx.fetch(url, {
      headers: { ...DEFAULT_HEADERS, ...headers },
      signal: this.ctx.signal,
    });
    const body = await readSourceText(response, url);
    if (
      response.url &&
      new URL(response.url).hostname.replace(/^www\./, '') !==
        new URL(url).hostname.replace(/^www\./, '')
    ) {
      throw Object.assign(
        new Error('AO3: challenge redirect to another site.'),
        {
          status: 403,
        },
      );
    }
    if (
      /\/users\/login(?:[/?#]|$)|\/user_sessions\/new/.test(response.url || '')
    ) {
      throw Object.assign(
        new Error('AO3: login required. Please log in via WebView.'),
        { status: 401 },
      );
    }
    return body;
  }

  private async document(path: string): Promise<CheerioAPI> {
    const $ = loadCheerio(await this.request(path));
    if (
      $('#main form#new_user, #main form[action="/users/login"]').length ||
      /only available to registered users|log in to (?:access|view) this work/i.test(
        $('#main .notice, #main .error').text(),
      )
    ) {
      throw Object.assign(
        new Error('AO3: login required. Please log in via WebView.'),
        { status: 401 },
      );
    }
    const error = $('#main .error').first().text().trim();
    if (error) {
      throw new Error(error);
    }
    return $;
  }

  async suggestions(filterKey: string, query: string): Promise<Option[]> {
    const config = Object.prototype.hasOwnProperty.call(TAG_FILTERS, filterKey)
      ? TAG_FILTERS[filterKey as keyof typeof TAG_FILTERS]
      : undefined;
    const term = query.trim();
    if (!config || term.length < 2) return [];
    const key = `${config.route}:${term.toLowerCase()}`;
    const cached = suggestionCache.get(key);
    if (cached && cached.expires > Date.now()) return cached.result;

    const entry: SuggestionCacheEntry = {
      expires: Date.now() + 5 * 60 * 1000,
      result: this.fetchSuggestions(config.route, term),
    };
    suggestionCache.set(key, entry);
    if (suggestionCache.size > 64) {
      const oldest = suggestionCache.keys().next().value;
      if (oldest !== undefined) suggestionCache.delete(oldest);
    }
    try {
      return await entry.result;
    } catch (error) {
      if (suggestionCache.get(key) === entry) suggestionCache.delete(key);
      throw error;
    }
  }

  private async fetchSuggestions(
    route: string,
    term: string,
  ): Promise<Option[]> {
    const body = await this.request(
      `/autocomplete/${route}?${new URLSearchParams({ term, format: 'json' })}`,
      {
        // Rails treats the document Accept header (with */*) as HTML and
        // redirects this JSON-only endpoint to /404 unless the format is set.
        Accept: 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
        Referer: `${this.ctx.baseUrl}/works/search`,
      },
    );
    let data: unknown;
    try {
      data = JSON.parse(body);
    } catch {
      throw new Error(
        'AO3 returned an invalid autocomplete response. Try opening the site in WebView.',
      );
    }
    if (!Array.isArray(data)) {
      throw new Error('Invalid response from source.');
    }
    const result: Option[] = [];
    const seen = new Set<string>();
    for (const item of data) {
      if (!item || typeof item !== 'object') continue;
      const { id, name } = item as { id?: unknown; name?: unknown };
      if (typeof id !== 'string' || typeof name !== 'string' || !id.trim())
        continue;
      if (seen.has(id)) continue;
      seen.add(id);
      // AO3's IDs here are tag names, not numeric database IDs.
      result.push({ label: name, value: id });
      if (result.length === 20) break;
    }
    return result;
  }

  private parseNovels($: CheerioAPI): Work[] {
    const novels: Work[] = [];
    const seen = new Set<string>();
    $('li.work.blurb').each((_, element) => {
      const title = $(element).find('h4.heading a[href]').first();
      const href = title.attr('href');
      const name = title.text().trim();
      if (!href || !name || !/^\/works\/\d+(?:[/?#]|$)/.test(href)) return;
      // Keep LNReader's persisted identity: no leading slash in stored paths.
      const path = workPath(href).slice(1);
      if (seen.has(path)) return;
      seen.add(path);
      // AO3 blurbs have rating/category icons, not book covers.
      novels.push({ title: name, path });
    });
    if (
      !novels.length &&
      !$('ol.work.index, form[action="/works/search"]').length &&
      !/No results found\./i.test($('#main').text())
    ) {
      throw new Error(
        'AO3 work results not found. The site may be blocked or its layout may have changed.',
      );
    }
    return novels;
  }

  private buildSearchParams(
    pageNo: number,
    filters: Values | undefined,
    options: { latest?: boolean; query?: string; score?: boolean },
  ): URLSearchParams {
    const latest = options.latest === true;
    const params = new URLSearchParams({
      page: String(pageNo),
      'work_search[sort_column]': latest
        ? 'revised_at'
        : options.score
          ? '_score'
          : filterText(filters, 'sort') || 'kudos_count',
      'work_search[sort_direction]': latest
        ? 'desc'
        : options.score
          ? 'desc'
          : filterText(filters, 'direction') || 'desc',
    });
    for (const [key, { field }] of Object.entries(TAG_FILTERS)) {
      const names = filterTags(filters, key as keyof typeof TAG_FILTERS);
      if (names.length) params.set(`work_search[${field}]`, names.join(','));
    }
    const fields = {
      language_id: filterText(filters, 'language'),
      complete: filterText(filters, 'status'),
      rating_ids: filterText(filters, 'rating'),
      crossover: filterText(filters, 'crossover'),
      word_count: filterText(filters, 'wordCount'),
      creators: filterText(filters, 'creators'),
    };
    for (const [key, value] of Object.entries(fields)) {
      if (value) params.set(`work_search[${key}]`, value);
    }
    const queryTerms = [
      options.query?.trim(),
      filterText(filters, 'query'),
    ].filter((value): value is string => Boolean(value));
    if (queryTerms.length)
      params.set('work_search[query]', queryTerms.join(' '));
    if (filters?.singleChapter === true)
      params.set('work_search[single_chapter]', '1');
    return params;
  }

  async browse(
    pageNo: number,
    filters: Values | undefined,
    latest: boolean,
  ): Promise<{ items: Work[]; hasNextPage: boolean }> {
    const params = this.buildSearchParams(pageNo, filters, { latest });
    const items = this.parseNovels(
      await this.document(`/works/search?${params}`),
    );
    return { items, hasNextPage: items.length > 0 };
  }

  async search(
    searchTerm: string,
    pageNo: number,
    filters: Values | undefined,
  ): Promise<{ items: Work[]; hasNextPage: boolean }> {
    const hasFilters = Boolean(filters && Object.keys(filters).length);
    const params = this.buildSearchParams(pageNo, filters, {
      query: searchTerm,
      score: !hasFilters,
    });
    const items = this.parseNovels(
      await this.document(`/works/search?${params}`),
    );
    return { items, hasNextPage: items.length > 0 };
  }

  async details(novelPath: string): Promise<Details> {
    const path = workPath(novelPath);
    // Existing 2.x entries have leading-slash paths. Retain their chapter
    // identities too, while older LNReader entries use the full chapter index.
    const catalogPath = !/^(?:\/|https?:\/\/)/i.test(novelPath.trim());
    const storedPath = catalogPath ? path.slice(1) : path;
    const $ = await this.document(`${path}?view_adult=true`);
    const preface = $('#workskin > .preface').first();
    const name = preface.find('h2.title').text().trim();
    if (!name) {
      throw new Error(
        'AO3 work not found. It may be restricted, unrevealed, or unavailable.',
      );
    }
    const byline = preface.find('.byline').first();
    const authors = byline
      .find('a[rel="author"]')
      .map((_, element) => $(element).text().trim())
      .get()
      .filter(Boolean);
    const summary = preface.find('.summary blockquote').first();
    const paragraphs = summary
      .find('p')
      .map((_, element) => $(element).text().trim())
      .get()
      .filter(Boolean);
    const tags = $('dl.work.meta dd.tags a.tag')
      .map((_, element) => $(element).text().trim())
      .get()
      .filter(Boolean);
    const counts = $('dd.chapters')
      .first()
      .text()
      .trim()
      .match(/(\d+)\s*\/\s*(\d+|\?)/);
    const completed = !!counts && counts[2] !== '?' && counts[1] === counts[2];
    const chapters: Chapter[] = [];
    if (!catalogPath) {
      $('#selected_id option').each((index, element) => {
        const option = $(element);
        const id = option.attr('value');
        if (!id || !/^\d+$/.test(id)) return;
        chapters.push({
          title: option.text().trim() || `Chapter ${index + 1}`,
          path: `${path}/chapters/${id}`,
          number: index + 1,
        });
      });
    }
    if (catalogPath || (!chapters.length && Number(counts?.[1]) > 1)) {
      // The full chapter index is small and does not download the entire work.
      // LNReader used these full names and chapter URLs even for one-shots;
      // the abbreviated dropdown titles produce different download filenames.
      const index = await this.document(`${path}/navigate?view_adult=true`);
      index('ol.chapter.index li').each((_, element) => {
        const link = index(element).find('a').first();
        const href = link.attr('href');
        if (!href || !href.startsWith(`${path}/chapters/`)) return;
        const chapterPath = catalogPath
          ? normalizePath(href).slice(1)
          : normalizePath(href);
        const releasedAt = toReleasedAt(
          index(element)
            .find('.datetime')
            .text()
            .match(/\d{4}-\d{2}-\d{2}/)?.[0],
        );
        chapters.push({
          title: link.text().trim() || `Chapter ${chapters.length + 1}`,
          path: chapterPath,
          number: chapters.length + 1,
          ...(releasedAt ? { releasedAt } : {}),
        });
      });
      if (Number(counts?.[1]) > chapters.length && Number(counts?.[1]) > 1)
        throw new Error('No readable content was found.');
    }
    if (!chapters.length) {
      if (
        !$('#chapters > .userstuff, #chapters .userstuff[role="article"]')
          .length
      )
        throw new Error('No readable content was found.');
      chapters.push({ title: name, path: storedPath, number: 1 });
    }
    const published = $('dd.published').first().text().trim();
    const updated = $('dd.status').first().text().trim();
    const publishedAt = toReleasedAt(published);
    const updatedAt = toReleasedAt(updated);
    if (publishedAt && !chapters[0].releasedAt)
      chapters[0] = { ...chapters[0], releasedAt: publishedAt };
    if (updatedAt && !chapters[chapters.length - 1].releasedAt)
      chapters[chapters.length - 1] = {
        ...chapters[chapters.length - 1],
        releasedAt: updatedAt,
      };
    return {
      path: storedPath,
      title: name,
      authors: authors.length ? authors : [byline.text().trim() || 'Anonymous'],
      summary: paragraphs.length
        ? paragraphs.join('\n\n')
        : summary.text().trim(),
      genres: [...new Set(tags)],
      status: counts
        ? completed
          ? WorkStatus.Completed
          : WorkStatus.Ongoing
        : WorkStatus.Unknown,
      layout: ChapterLayout.Flat,
      chapters,
    };
  }

  async chapter(chapterPath: string): Promise<{
    state: ChapterState.Ready;
    contentType: ContentType;
    html: string;
  }> {
    const path = normalizePath(chapterPath);
    const $ = await this.document(`${path}?view_adult=true`);
    const content = $(
      '#chapters .userstuff[role="article"], #chapters > .userstuff',
    ).first();
    if (!content.length) throw new Error('No readable content was found.');
    content.find('script, style, iframe, form, .landmark').remove();
    // Keep author formatting and images, but resolve relative resources for the reader.
    content.find('[href], [src]').each((_, element) => {
      const node = $(element);
      for (const attribute of ['href', 'src']) {
        const value = node.attr(attribute);
        if (!value) continue;
        if (/^\s*(?:javascript|vbscript):/i.test(value)) {
          node.removeAttr(attribute);
        } else if (value.startsWith('//')) {
          node.attr(attribute, `https:${value}`);
        } else if (value.startsWith('/')) {
          node.attr(attribute, `${this.ctx.baseUrl}${value}`);
        }
      }
    });
    const html = content.html()?.trim();
    if (
      !html ||
      (!content.text().trim() && !content.find('img, audio, video').length)
    )
      throw new Error('No readable content was found.');
    return {
      state: ChapterState.Ready,
      contentType: ContentType.Novel,
      html,
    };
  }

  resolve(path: string, kind: 'work' | 'chapter'): string {
    return `${this.ctx.baseUrl}${
      kind === 'work' ? workPath(path) : normalizePath(path)
    }`;
  }
}

export default definePlugin(
  {
    apiVersion: 3,
    id: 'archiveofourown',
    name: 'Archive Of Our Own',
    version: '2.0.6',
    baseUrl: BASE_URL,
    assets: { icon: 'icon.png' },
    defaultContentType: ContentType.Novel,
    contentWarning: ContentWarning.Mixed,
    renderHomepage: () => [
      { type: HomepageType.Popular },
      { type: HomepageType.Latest },
    ],
    getFilters: (): readonly FilterNode[] => ao3Filters,
    getSettings: () => [],
    search: ({ ctx, query, page, filters }) =>
      new ArchiveOfOurOwn(ctx).search(query, page, filters),
    details: ({ ctx, path }) => new ArchiveOfOurOwn(ctx).details(path),
    chapter: ({ ctx, path }) => new ArchiveOfOurOwn(ctx).chapter(path),
    resolveUrl: ({ ctx, path, kind }) =>
      new ArchiveOfOurOwn(ctx).resolve(path, kind),
  },
  events => {
    events.handle(
      NekoriEvents.HomepageAction,
      ({ ctx, page, filters, action }) =>
        new ArchiveOfOurOwn(ctx).browse(
          page,
          filters,
          action.type === HomepageType.Latest,
        ),
    );
    events.handle(
      NekoriEvents.InputAutocomplete,
      ({ ctx, kind, key, query }) =>
        kind === 'setting'
          ? []
          : new ArchiveOfOurOwn(ctx).suggestions(key, query),
    );
  },
);
