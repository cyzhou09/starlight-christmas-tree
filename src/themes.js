/**
 * 色彩主题
 * ---------------------------------------------------------------------------
 * 所有主题共享同一套「色槽」结构，切换主题时不会重建任何粒子几何体，
 * 只让 ThemeAnimator 在旧色与新色之间做连续插值，因此过渡像极光一样平滑。
 *
 * 色槽约定（与 shader 一一对应）：
 *   foliage[8]   树体粒子：0–5 为枝层主色（权重最高），6 为内部暗部/阴影色，
 *                7 为 2% 的点缀色（暖金主题里是松绿小光点）。
 *   garland[4]   流光花环 + 每层枝梢的亮珠。
 *   ornaments[5] 装饰球：高光球体 + 外围光晕，slot 0/1 出现最多。
 *   star*        树顶星：核心、星形边缘、星芒、大光晕。
 *   sky* / aurora* 程序化夜空：渐变、蓝色辉光、辅助暖光、极光/星云。
 *   snow / dust  雪花与靠近树体的暖色浮尘；ground* 地面雾光。
 *
 * 想改颜色？直接改这里的十六进制值即可；全部是 sRGB 颜色，Three.js 会
 * 自动转换成线性色进入 shader（最终由 OutputPass 做 ACES + sRGB 输出）。
 */

export const THEMES = {
  /* ── 1. 默认主题：暖金圣诞 ───────────────────────────────────────────── */
  golden: {
    id: 'golden',
    name: '暖金圣诞',
    nameEn: 'Golden Noel',
    caption: '暖金 · 香槟 · 象牙白',
    hint: '像把烛光揉进松枝，温柔而盛大。',
    swatch: ['#ffd27a', '#fff4dd', '#f04432', '#2f9e6a'],
    ui: {
      accent: '#f2cf96',
      accentBright: '#ffe5b5',
      accentRgb: '242, 207, 150',
      accentGlowRgb: '255, 208, 135',
    },
    colors: {
      foliage: [
        '#ffd27a', // 0 暖金
        '#ffe3ae', // 1 香槟金
        '#fff4dd', // 2 象牙白
        '#ffbf63', // 3 琥珀金
        '#ffeba6', // 4 浅金
        '#e8bd92', // 5 玫瑰铜金
        '#6f4824', // 6 深铜色（内部暗部）
        '#3fae7a', // 7 松绿点缀
      ],
      garland: ['#fff4d6', '#ffd27a', '#ffb85c', '#fffaf0'],
      ornaments: ['#f04432', '#ff7454', '#2f9e6a', '#ffd27a', '#fff0cf'],
      starCore: '#fffdf4',
      starEdge: '#ffd274',
      starRay: '#ffe4ad',
      starHalo: '#ffb65c',
      skyTop: '#02040c',
      skyMid: '#071228',
      skyBottom: '#02050e',
      skyGlow: '#254d9a',
      skyWarm: '#b47232',
      auroraA: '#245e94',
      auroraB: '#5b3c8f',
      snow: '#dfeaff',
      dust: '#ffd9a1',
      groundWarm: '#c28a46',
      groundCool: '#1e3b73',
    },
  },

  /* ── 2. 冰雪蓝 ───────────────────────────────────────────────────────── */
  ice: {
    id: 'ice',
    name: '冰雪蓝',
    nameEn: 'Frozen Aurora',
    caption: '冰蓝 · 月白 · 银辉',
    hint: '以一场极光，替冬夜降温。',
    swatch: ['#b7edff', '#ffffff', '#427fff', '#a78bfa'],
    ui: {
      accent: '#b4e2ff',
      accentBright: '#e0f6ff',
      accentRgb: '180, 226, 255',
      accentGlowRgb: '150, 220, 255',
    },
    colors: {
      foliage: [
        '#e9fbff', // 0 冰白
        '#b7edff', // 1 浅冰蓝
        '#ffffff', // 2 月白
        '#8bd7ff', // 3 冰川蓝
        '#c9c2ff', // 4 淡紫雪
        '#d5e9ff', // 5 银蓝
        '#29476e', // 6 深蓝内部
        '#5ee7d6', // 7 青碧点缀
      ],
      garland: ['#f2fdff', '#b0eaff', '#85ceff', '#ffffff'],
      ornaments: ['#57d6ff', '#427fff', '#d8f6ff', '#a78bfa', '#ffffff'],
      starCore: '#ffffff',
      starEdge: '#aee9ff',
      starRay: '#d9f7ff',
      starHalo: '#6fcaff',
      skyTop: '#01040e',
      skyMid: '#05182c',
      skyBottom: '#020812',
      skyGlow: '#1f6fae',
      skyWarm: '#2c6f99',
      auroraA: '#2789a8',
      auroraB: '#6457d6',
      snow: '#e4f7ff',
      dust: '#b8eaff',
      groundWarm: '#2e7da8',
      groundCool: '#123b69',
    },
  },

  /* ── 3. 红绿经典 ─────────────────────────────────────────────────────── */
  classic: {
    id: 'classic',
    name: '红绿经典',
    nameEn: 'Evergreen & Crimson',
    caption: '松绿 · 圣诞红 · 流金',
    hint: '最熟悉的配色，最浓的节日气息。',
    swatch: ['#33bd77', '#ff3a30', '#ffd166', '#fff1c9'],
    ui: {
      accent: '#f6d38a',
      accentBright: '#ffe6ae',
      accentRgb: '246, 211, 138',
      accentGlowRgb: '255, 198, 110',
    },
    colors: {
      foliage: [
        '#33bd77', // 0 祖母绿
        '#1e9a61', // 1 松绿
        '#6ddf9f', // 2 嫩绿高光
        '#116a49', // 3 深松绿
        '#ffd166', // 4 金
        '#fff0c2', // 5 象牙白
        '#0c3b2b', // 6 深林内部
        '#ff4d46', // 7 红色点缀
      ],
      garland: ['#ffe6a6', '#ffcf69', '#ff6b57', '#fff5d9'],
      ornaments: ['#ff3a30', '#ff6a4d', '#ffd166', '#fff1c9', '#37a36b'],
      starCore: '#fffbe8',
      starEdge: '#ffd166',
      starRay: '#ffe3a1',
      starHalo: '#ffb347',
      skyTop: '#010604',
      skyMid: '#051711',
      skyBottom: '#020805',
      skyGlow: '#1b5b48',
      skyWarm: '#a84a2c',
      auroraA: '#1c8560',
      auroraB: '#7a2a31',
      snow: '#f1f7ea',
      dust: '#ffe7b2',
      groundWarm: '#b17138',
      groundCool: '#143f34',
    },
  },

  /* ── 4. 彩蛋主题：极光幻境 ──────────────────────────────────────────── */
  aurora: {
    id: 'aurora',
    name: '极光幻境',
    nameEn: 'Polar Dream',
    caption: '极光紫 · 青碧 · 星辉',
    hint: '把北极光折成一棵树。',
    swatch: ['#c4b5fd', '#7dd3fc', '#f472b6', '#5eead4'],
    ui: {
      accent: '#d6c6ff',
      accentBright: '#f0e8ff',
      accentRgb: '214, 198, 255',
      accentGlowRgb: '190, 160, 255',
    },
    colors: {
      foliage: [
        '#e6d9ff', // 0 丁香白
        '#c4b5fd', // 1 薰衣草紫
        '#f7ecff', // 2 珍珠白
        '#7dd3fc', // 3 极光蓝
        '#5eead4', // 4 青碧
        '#f9a8d4', // 5 玫瑰粉
        '#3b2a6b', // 6 深紫内部
        '#ffcf70', // 7 金色点缀
      ],
      garland: ['#f6ecff', '#c4b5fd', '#7dd3fc', '#ffe2a8'],
      ornaments: ['#a78bfa', '#5eead4', '#f472b6', '#fde68a', '#ffffff'],
      starCore: '#fffdf8',
      starEdge: '#f0e4ff',
      starRay: '#d9c6ff',
      starHalo: '#8f7bff',
      skyTop: '#03020e',
      skyMid: '#0c0a2d',
      skyBottom: '#030410',
      skyGlow: '#4c3aa5',
      skyWarm: '#7a3f86',
      auroraA: '#35d0b5',
      auroraB: '#a855f7',
      snow: '#ece9ff',
      dust: '#fbd5ff',
      groundWarm: '#7b5ac8',
      groundCool: '#1b3e74',
    },
  },
};

export const THEME_ORDER = ['golden', 'ice', 'classic', 'aurora'];
export const DEFAULT_THEME = 'golden';

/** 用于遍历主题颜色的固定顺序（ThemeAnimator 依赖它，保持与上面一致）。 */
export const THEME_COLOR_KEYS = [
  'foliage', 'garland', 'ornaments',
  'starCore', 'starEdge', 'starRay', 'starHalo',
  'skyTop', 'skyMid', 'skyBottom', 'skyGlow', 'skyWarm', 'auroraA', 'auroraB',
  'snow', 'dust', 'groundWarm', 'groundCool',
];
