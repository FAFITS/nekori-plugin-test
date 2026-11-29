import { fetchApi } from '@libs/fetch';
import { type Filters } from '@libs/filterInputs';
import { NovelStatus } from '@libs/novelStatus';
import { NekoriBasePlugin } from '@nekori/plugin';
import { ContentType, ContentWarning } from '@nekori/pluginMetadata';
import { load as loadCheerio } from 'cheerio';

import { Plugin } from '@/types/plugin';

import { decodeGbk, encodeGbkForm } from './gbk';

const BASE_URL = 'https://www.trxs.cc';

function cleanTitle(raw: string): string {
  return raw
    .replace(
      /\s*[（(](?:(?:全本|完本|已完结)|\d+\s*[-—~至]\s*\d+)[）)]\s*$/,
      '',
    )
    .replace(/\s+/g, ' ')
    .trim();
}

class TrxsPlugin extends NekoriBasePlugin {
  id = 'trxs.cc';
  name = '同人小说网';
  icon = 'icon.svg';
  site = `${BASE_URL}/`;
  version = '1.0.0';
  contentType = ContentType.NOVEL;
  contentWarning = ContentWarning.UNSPECIFIED;

  imageRequestInit: Plugin.ImageRequestInit = {
    headers: { Referer: `${BASE_URL}/` },
  };

  private async fetchHtml(
    url: string,
    referer = `${BASE_URL}/`,
    init?: Parameters<typeof fetchApi>[1],
  ): Promise<string> {
    const initHeaders =
      init?.headers instanceof Headers
        ? Object.fromEntries(init.headers.entries())
        : init?.headers || {};
    const response = await fetchApi(url, {
      ...init,
      headers: { ...initHeaders, Referer: referer },
    });

    if (!response.ok) {
      throw new Error(`TRXS returned HTTP ${response.status}`);
    }

    const html = decodeGbk(new Uint8Array(await response.arrayBuffer()));
    if (/Just a moment\.\.\.|Checking your browser/i.test(html)) {
      throw new Error('TRXS is asking for browser verification');
    }
    return html;
  }

  private normalizeImage(raw: string | undefined): string | undefined {
    if (!raw?.trim()) return undefined;
    try {
      const url = new URL(raw.trim(), BASE_URL);
      return /^https?:$/.test(url.protocol) ? url.href : undefined;
    } catch {
      return undefined;
    }
  }

  private novelPath(raw: string): string | undefined {
    const match = raw.match(/\/tongren\/(\d+)\.html(?:[?#]|$)/i);
    return match ? `/tongren/${match[1]}.html` : undefined;
  }

  private chapterPath(
    raw: string,
  ): { path: string; novelId: string; chapterNumber: number } | undefined {
    const match = raw.match(/\/tongren\/(\d+)\/(\d+)\.html(?:[?#]|$)/i);
    if (!match) return undefined;
    return {
      path: `/tongren/${match[1]}/${match[2]}.html`,
      novelId: match[1],
      chapterNumber: Number(match[2]),
    };
  }

  private parseNovelList(html: string): Plugin.NovelItem[] {
    const $ = loadCheerio(html);
    const novels: Plugin.NovelItem[] = [];
    const seen = new Set<string>();

    const addNovel = (rawPath: string, name: string, rawCover?: string) => {
      const path = this.novelPath(rawPath);
      const title = cleanTitle(name);
      if (!path || !title || seen.has(path)) return;
      seen.add(path);

      const cover = this.normalizeImage(rawCover);
      novels.push({ name: title, path, ...(cover ? { cover } : {}) });
    };

    $('.books .bk').each((_index, element) => {
      const card = $(element);
      const link = card.find('a[href]').first();
      const rawPath = link.attr('href') || '';
      const name =
        card.find('h3').first().text().trim() ||
        link.find('img').first().attr('alt') ||
        link.text().trim();
      const cover =
        card.find('.pic img').first().attr('data-original') ||
        card.find('.pic img').first().attr('data-src') ||
        card.find('.pic img').first().attr('src');
      addNovel(rawPath, name, cover);
    });

    if (!novels.length) {
      $('a[href]').each((_index, element) => {
        const link = $(element);
        const rawPath = link.attr('href') || '';
        const name =
          link.attr('title') ||
          link.find('img').first().attr('alt') ||
          link.text().trim();
        addNovel(rawPath, name, link.find('img').first().attr('src'));
      });
    }

    return novels;
  }

  async popularNovels(
    pageNo: number,
    options: Plugin.PopularNovelsOptions<Filters>,
  ): Promise<Plugin.NovelItem[]> {
    void options;
    if (!Number.isInteger(pageNo) || pageNo < 1) return [];

    const path = pageNo === 1 ? '/tongren/' : `/tongren/index_${pageNo}.html`;
    const html = await this.fetchHtml(new URL(path, BASE_URL).href);
    return this.parseNovelList(html);
  }

  async searchNovels(
    searchTerm: string,
    pageNo: number,
  ): Promise<Plugin.NovelItem[]> {
    const term = searchTerm.trim();
    if (!term || !Number.isInteger(pageNo) || pageNo < 1) return [];

    const body = [
      `keyboard=${encodeGbkForm(term)}`,
      'show=title',
      'classid=0',
      `page=${pageNo}`,
    ].join('&');
    const html = await this.fetchHtml(
      `${BASE_URL}/e/search/indexsearch.php`,
      `${BASE_URL}/`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded; charset=gb2312',
        },
        body,
      },
    );
    return this.parseNovelList(html);
  }

  async parseNovel(novelPath: string): Promise<Plugin.SourceNovel> {
    const path = this.novelPath(novelPath);
    if (!path) throw new Error(`Invalid TRXS novel path: ${novelPath}`);

    const html = await this.fetchHtml(new URL(path, BASE_URL).href);
    const $ = loadCheerio(html);
    const titleText =
      $('.book_info .infos h1').first().text().trim() ||
      $('.book_info h1').first().text().trim() ||
      $('meta[property="og:title"]').attr('content') ||
      '';
    const name = cleanTitle(titleText) || `TRXS ${path.split('/').pop()}`;
    const novelId = path.match(/^\/tongren\/(\d+)\.html$/)?.[1];

    const rawCover =
      $('.book_info .pic img').first().attr('data-original') ||
      $('.book_info .pic img').first().attr('src') ||
      $('meta[property="og:image"]').attr('content');
    const cover = this.normalizeImage(rawCover);
    const author =
      $('.book_info .infos .date a').first().text().trim() || undefined;
    const summaryText = $('.book_info .infos > p').first().text();
    const summary =
      summaryText.replace(/[\u00a0\u3000]+/g, ' ').trim() || undefined;

    const genres = new Set<string>();
    $('.book_info .infos a[href*="tags-"]').each((_index, element) => {
      const genre = $(element).text().trim();
      if (genre) genres.add(genre);
    });

    const chapters: Plugin.ChapterItem[] = [];
    const seenChapters = new Set<string>();
    $('.book_list a[href]').each((_index, element) => {
      const link = $(element);
      const parsed = this.chapterPath(link.attr('href') || '');
      if (!parsed || parsed.novelId !== novelId) return;
      if (seenChapters.has(parsed.path)) return;
      seenChapters.add(parsed.path);

      const chapterName = link.text().replace(/\s+/g, ' ').trim();
      if (!chapterName) return;
      chapters.push({
        name: chapterName,
        path: parsed.path,
        chapterNumber: parsed.chapterNumber,
      });
    });

    const completed = /(?:全本|完本|已完结|完结)/.test(titleText);
    return {
      name,
      path,
      ...(cover ? { cover } : {}),
      author,
      summary,
      genres: genres.size ? [...genres].join(', ') : undefined,
      status: completed ? NovelStatus.Completed : NovelStatus.Ongoing,
      chapters,
    };
  }

  async parseChapter(chapterPath: string): Promise<Plugin.ChapterContent> {
    const parsed = this.chapterPath(chapterPath);
    if (!parsed) throw new Error(`Invalid TRXS chapter path: ${chapterPath}`);

    const url = new URL(parsed.path, BASE_URL).href;
    const html = await this.fetchHtml(
      url,
      new URL(`/tongren/${parsed.novelId}.html`, BASE_URL).href,
    );
    const $ = loadCheerio(html);
    const content = $('.read_chapterDetail').first();
    if (!content.length) {
      throw new Error(
        'TRXS chapter content (.read_chapterDetail) was not found',
      );
    }

    content.find('script, style, noscript, iframe, form').remove();
    content.find('[class*="ad"], [id*="ad"]').remove();

    content.find('a[href]').each((_index, element) => {
      const link = $(element);
      const href = link.attr('href') || '';
      const absolute = this.normalizeImage(href);
      if (absolute) link.attr('href', absolute);
      else link.removeAttr('href');
    });
    content.find('img').each((_index, element) => {
      const image = $(element);
      const rawSrc =
        image.attr('data-original') ||
        image.attr('data-src') ||
        image.attr('src');
      const src = this.normalizeImage(rawSrc);
      if (src) image.attr('src', src);
      else image.remove();
      image.removeAttr('data-original').removeAttr('data-src');
    });
    content.find('*').each((_index, element) => {
      const node = $(element);
      const allowed =
        'tagName' in element && element.tagName === 'a'
          ? ['href']
          : 'tagName' in element && element.tagName === 'img'
            ? ['src', 'alt', 'title']
            : [];
      for (const attribute of Object.keys(node.attr() || {})) {
        if (!allowed.includes(attribute)) node.removeAttr(attribute);
      }
    });

    const chapterHtml = content.html()?.trim() || '';
    if (!chapterHtml || !content.text().trim()) {
      throw new Error('TRXS chapter content was empty');
    }
    return { state: 'ready', type: 'novel', html: chapterHtml };
  }

  resolveUrl(path: string, isNovel = true): string {
    if (isNovel) {
      const novelPath = this.novelPath(path);
      if (novelPath) return new URL(novelPath, BASE_URL).href;
    }

    const chapter = this.chapterPath(path);
    if (chapter) return new URL(chapter.path, BASE_URL).href;

    try {
      return new URL(path, BASE_URL).href;
    } catch {
      return `${BASE_URL}/`;
    }
  }
}

export default new TrxsPlugin();
