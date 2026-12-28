import { type FilterNode, InputType } from '@nekori/api/plugin';

export const CATEGORIES = [
  { label: '全部 (All)', value: '0' },
  { label: '玄幻魔法 (Fantasy & Magic)', value: '1' },
  { label: '修真武侠 (Cultivation & Wuxia)', value: '2' },
  { label: '言情小说 (Romance)', value: '3' },
  { label: '历史军事 (History & Military)', value: '4' },
  { label: '游戏竞技 (Games & Esports)', value: '5' },
  { label: '科幻空间 (Science Fiction)', value: '6' },
  { label: '悬疑惊悚 (Mystery & Horror)', value: '7' },
  { label: '同人小说 (Fan Fiction)', value: '8' },
  { label: '都市小说 (Urban)', value: '9' },
  { label: '官场职场 (Career & Politics)', value: '10' },
  { label: '穿越时空 (Time Travel)', value: '11' },
  { label: '青春校园 (Youth & School)', value: '12' },
] as const;

export const STATUSES = [
  { label: '不限 (All)', value: '0' },
  { label: '连载 (Ongoing)', value: '2' },
  { label: '全本 (Completed)', value: '1' },
] as const;

export const SORTS = [
  { label: '人气 (Popularity)', value: 'monthvisit' },
  { label: '推荐 (Recommendations)', value: 'allvote' },
  { label: '新书榜 (New Books)', value: 'newhot' },
] as const;

export const filters: FilterNode[] = [
  {
    key: 'category',
    label: '分类 (Browse Category)',
    type: InputType.Picker,
    defaultValue: '0',
    options: [...CATEGORIES],
  },
  {
    key: 'status',
    label: '状态 (Browse Status)',
    type: InputType.Picker,
    defaultValue: '0',
    options: [...STATUSES],
  },
  {
    key: 'sort',
    label: '排序 (Browse Order)',
    type: InputType.Picker,
    defaultValue: 'monthvisit',
    options: [...SORTS],
  },
];
