import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import test from 'node:test';
import { fileURLToPath, URL } from 'node:url';

test('fiction fixtures require active bundles and compile disabled sources only in memory', t => {
  const root = mkdtempSync(join(tmpdir(), 'nekori-fiction-fixture-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'tests/sources'), { recursive: true });
  copyFileSync(
    new URL('./sources/fiction-fixture.mjs', import.meta.url),
    join(root, 'tests/sources/fiction-fixture.mjs'),
  );
  symlinkSync(
    fileURLToPath(new URL('../node_modules', import.meta.url)),
    join(root, 'node_modules'),
    'junction',
  );
  const env = { ...process.env };
  delete env.NEKORI_TEST_PLUGIN_DIR;
  const result = spawnSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `
        import assert from 'node:assert/strict';
        import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
        import { build } from 'esbuild';
        import { fictionFixture } from './tests/sources/fiction-fixture.mjs';

        const source = name => \`
          import { definePlugin, HomepageType, NekoriEvents } from '@nekori/api/plugin';
          export default definePlugin({
            apiVersion: 3, id: 'fanfiction.net', name: '\${name}', version: '1.0.0',
            baseUrl: 'https://www.fanfiction.net', hostPermissions: [],
            renderHomepage: () => [
              { type: HomepageType.Popular }, { type: HomepageType.Latest },
            ],
            details() {}, chapter() {},
          }, events => {
            events.handle(NekoriEvents.HomepageAction, () => ({
              items: [], hasNextPage: false,
            }));
          });
        \`;
        mkdirSync('plugins/english/FanFiction', { recursive: true });
        writeFileSync('plugins/english/FanFiction/index.ts', source('Active TS'));
        await assert.rejects(fictionFixture('english/FanFiction', {}), {
          code: 'ENOENT',
        });

        const bundle = (await build({
          stdin: {
            contents: source('Built bundle'), loader: 'ts',
            resolveDir: process.cwd(),
          },
          bundle: true, write: false, format: 'cjs', target: 'es2020',
          packages: 'external', tsconfigRaw: { compilerOptions: {} },
        })).outputFiles[0].text;
        mkdirSync('.js/plugins/english', { recursive: true });
        writeFileSync('.js/plugins/english/FanFiction.js', bundle);
        const active = await fictionFixture('english/FanFiction', {});
        assert.equal(active.plugin.metadata.name, 'Built bundle');

        mkdirSync('plugins/english/broken_FanFiction', { recursive: true });
        writeFileSync('plugins/english/broken_FanFiction/index.ts', source('Disabled TS'));
        const disabled = await fictionFixture('english/broken_FanFiction', {});
        assert.equal(disabled.plugin.metadata.name, 'Disabled TS');
        assert.equal(readFileSync('.js/plugins/english/FanFiction.js', 'utf8'), bundle);
        assert.equal(existsSync('.js/plugins/english/broken_FanFiction.js'), false);
        assert.equal(existsSync('.js/entries.json'), false);
        assert.equal(existsSync('.dist'), false);

        process.env.NEKORI_TEST_PLUGIN_DIR = '.js/plugins';
        const override = await import('./tests/sources/fiction-fixture.mjs?override');
        const external = await override.fictionFixture('english/broken_FanFiction', {});
        assert.equal(external.plugin.metadata.name, 'Built bundle');
      `,
    ],
    {
      cwd: root,
      encoding: 'utf8',
      env,
      timeout: 30_000,
    },
  );
  if (result.error) throw result.error;
  assert.equal(result.status, 0, result.stderr + result.stdout);
});
