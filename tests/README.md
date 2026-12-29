# Test-project regression suites

Keep shared con tooling in `scripts/`. Local regression suites belong here so
new plugins do not add build/check scripts or change the release command list.
Do not move these suites into con as part of a tooling synchronization.

```sh
npm run build
npm run test:sources
node --test tests/sources/shuba69.test.mjs
node --test tests/*.test.js
```

- `sources/*.test.mjs` are automatically selected by `test:sources` and
  `test:release`. Fixtures/helpers must not use the `.test.mjs` suffix.
- `*.test.js` tests the local test infrastructure. `test:release` and
  `test:checks` both include these files.
- Keep full-catalogue suites in `scripts/` synchronized from con, but do not run
  them in this reduced checkout where their plugins and Template are absent.
- Preserve per-source assertions when moving or synchronizing tooling. A
  disabled source can be compiled in memory without publishing or enabling it.
  Active sources must still use their built bundle.
- `NEKORI_TEST_PLUGIN_DIR` remains supported by FanFiction and QBTR for explicit
  external-bundle checks.
- The five local suites cover AO3, FanFiction, Hameln, QBTR and 69shuba. They use
  synthetic responses, not the network; a pass is not proof of live site access
  or physical Android compatibility.

No plugin source, icon, enabled/disabled state, API pin or publish destination is
changed by this reorganization.
