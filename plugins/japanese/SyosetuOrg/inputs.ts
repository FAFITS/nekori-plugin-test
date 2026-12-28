import {
  type FilterNode,
  InputType,
  type SettingNode,
} from '@nekori/api/plugin';

export const filters = [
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

export const settings = [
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
