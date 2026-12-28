import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';
import { init } from '@nekori/api';
import { build } from 'esbuild';

const require = createRequire(import.meta.url);
const { Request, Response } = globalThis;
export const popular = { type: 'popular' };
export const latest = { type: 'latest' };

const pluginDirectory =
  process.env.NEKORI_TEST_PLUGIN_DIR ??
  fileURLToPath(new URL('../.js/plugins/', import.meta.url));

async function loadSource(source) {
  if (
    source.split('/')[1].startsWith('broken_') &&
    !process.env.NEKORI_TEST_PLUGIN_DIR
  ) {
    const entry = new URL(`../plugins/${source}/index.ts`, import.meta.url);
    return (
      await build({
        entryPoints: [fileURLToPath(entry)],
        bundle: true,
        write: false,
        format: 'cjs',
        target: 'es2020',
        packages: 'external',
        tsconfigRaw: { compilerOptions: {} },
      })
    ).outputFiles[0].text;
  }
  // Active sources and explicit bundle overrides must already be built.
  const builtSource = source.replace('/broken_', '/');
  return readFileSync(join(pluginDirectory, builtSource + '.js'), 'utf8');
}

// Exercise built bundles or disabled sources through V3, never the site/network.
export async function fictionFixture(
  source,
  routes,
  settings = {},
  modules = {},
) {
  const { webviewBackend, ...extraModules } = modules;
  const id = source.startsWith('japanese') ? 'syosetu.org' : 'fanfiction.net';
  const requests = [];
  const api = init({
    v3Only: true,
    webview: webviewBackend,
    modules: {
      'cheerio': require('cheerio'),
      '@nekori/utils': {
        getUserAgent: () =>
          'Mozilla/5.0 (Linux; Android 13) Mobile Safari/537.36',
      },
      '@nekori/webview': {
        webview: { run: () => assert.fail('Unexpected source WebView') },
      },
      ...extraModules,
    },
    warn: message => assert.fail(message),
    async fetch(input, options) {
      const request = new Request(input, options);
      const url = new URL(request.url);
      requests.push({ url, request });
      const route = routes[url.href] ?? routes[url.pathname];
      assert.notEqual(route, undefined, 'Unexpected request: ' + url);
      const result =
        typeof route === 'function' ? await route(url, request) : route;
      return result instanceof Response ? result.clone() : new Response(result);
    },
  });
  const code = await loadSource(source);
  const load = () =>
    api.load(id, code, id, true, {
      languageDirectory: source.split('/')[0],
    });
  let plugin = await load();
  for (const [storageKey, value] of Object.entries(settings)) {
    await plugin.settingSet({ storageKey, value });
  }
  // Request-limit factories resolve once at load.
  if (Object.keys(settings).length) plugin = await load();
  assert.equal(plugin.metadata.apiVersion, 3);
  assert.equal(plugin.metadata.id, id);
  assert.deepEqual(
    (await plugin.homepage()).map(entry => entry.type),
    [popular.type, latest.type],
  );
  return { plugin, api, requests, load };
}
