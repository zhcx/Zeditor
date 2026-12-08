// Apply the last selected theme before CSS and React can paint a frame.
// 注意：此脚本必须保持为独立外部文件——tauri.conf.json 的 CSP 不允许
// inline script，外置后无需 'unsafe-inline' 即可执行。
//
// 主题色板由 scripts/generate-theme-data.mjs 在构建期生成到
// public/theme-boot-data.js（window.__ZEDITOR_THEME_BOOT__）。本脚本只负责
// 读取并注入完整色板，不再手工维护第二份色板，避免与 src/themes/index.ts 漂移。
// 极端情况下若 boot-data 未加载，回退到下方最小关键色（与注册表新色板同源）。
(() => {
  try {
    const saved = JSON.parse(localStorage.getItem('zeditor.browser.settings') || localStorage.getItem('markitdown.browser.settings') || 'null');
    const preference = saved?.appearance?.theme;
    // 主题白名单：自 v0.7.3 起只保留「明亮 / 深色」两套。
    const validThemes = ['light', 'dark'];
    const darkExtra = new Set(['dark']);
    const isDarkTheme = (id) => String(id).endsWith('-dark') || darkExtra.has(id);
    const legacyDark = new Set(['midnight', 'paper-dark', 'blue-topaz-dark']);
    // 无已存设置时的回退主题，必须与 appStore 默认值（'dark'）一致，
    // 否则首帧与 React 挂载后会出现闪色。
    const FALLBACK_THEME = 'dark';
    const resolved = (pref) => {
      if (validThemes.includes(pref)) return pref;
      if (pref === undefined || pref === null || pref === '') return FALLBACK_THEME;
      return legacyDark.has(pref) || String(pref).endsWith('-dark') ? 'dark' : 'light';
    };
    const theme = preference === 'system'
      ? (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
      : resolved(preference);

    // 平台标识必须在首帧前落盘：macos.css 以 html[data-platform='macos'] 生效，
    // React 挂载后再判定会让标题栏先按 Windows 布局渲染一帧（红绿灯留白跳变）。
    const platform = (() => {
      const uaData = navigator.userAgentData;
      const raw = `${uaData?.platform || ''} ${navigator.platform || ''} ${navigator.userAgent || ''}`;
      if (/mac|iphone|ipad|ipod/i.test(raw)) return 'macos';
      if (/win/i.test(raw)) return 'windows';
      return 'linux';
    })();
    document.documentElement.setAttribute('data-platform', platform);

    // macOS 使用系统字体栈（SF Pro / 苹方），其余平台沿用微软雅黑，
    // 与 src/utils/appearanceSettings.ts 的 contentFontStack 保持一致。
    const fallbackFont = platform === 'macos'
      ? '-apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Hiragino Sans GB", "Helvetica Neue", sans-serif'
      : '"Microsoft YaHei", sans-serif';
    const toFontStack = (fontFamily) => {
      const family = typeof fontFamily === 'string'
        ? fontFamily.replace(/[;{}]/g, '').trim()
        : '';
      return family ? `${family}, ${fallbackFont}` : fallbackFont;
    };

    document.documentElement.setAttribute('data-theme', theme);
    document.documentElement.style.colorScheme = isDarkTheme(theme) ? 'dark' : 'light';

    // 首帧主题注入：优先用构建期生成的完整色板（theme-boot-data.js）一次性注入
    // 全部变量，避免 :root 默认色板造成闪白/闪色。React 挂载后 apply.ts 会以
    // resolveEffectiveVars（含用户 overrides）覆盖此垫片。
    {
      const root = document.documentElement;
      const boot = window.__ZEDITOR_THEME_BOOT__;
      const vars = boot && boot[theme];
      if (vars && typeof vars === 'object') {
        for (const key of Object.keys(vars)) {
          root.style.setProperty(key.startsWith('--') ? key : `--${key}`, String(vars[key]));
        }
      } else {
        // 回退：boot-data 未加载时的最小关键色（Clean Paper / Midnight Slate）。
        const minimal = theme === 'dark'
          ? {
              '--bg-app': '#111827', '--bg-document': '#111827', '--bg-panel': '#182233',
              '--bg-shell': '#151E2D', '--bg-elevated': '#202D40', '--text-color': '#E5EDF7',
              '--text-primary': '#E5EDF7', '--border': '#2C3A4F', '--accent-color': '#60A5FA',
            }
          : {
              '--bg-app': '#F5F7FA', '--bg-document': '#FFFFFF', '--bg-panel': '#F8FAFC',
              '--bg-shell': '#F3F5F8', '--bg-elevated': '#FFFFFF', '--text-color': '#1E293B',
              '--text-primary': '#1E293B', '--border': '#DCE3EC', '--accent-color': '#2563EB',
            };
        for (const key of Object.keys(minimal)) root.style.setProperty(key, minimal[key]);
      }
    }

    // 用户配色覆盖（theme_overrides）同样在首帧落盘：叠加在色板之上，使被覆盖
    // token 与挂载后 apply.ts（resolveEffectiveVars）的结果一致；派生 token 的联动
    // 重算由 React 挂载后完成。overrides 按主题 id 存储，明亮 / 深色各自独立。
    {
      const root = document.documentElement;
      const themeOverrides = saved?.appearance?.theme_overrides?.[theme];
      if (themeOverrides && typeof themeOverrides === 'object') {
        for (const key of Object.keys(themeOverrides)) {
          const value = themeOverrides[key];
          if (typeof value === 'string' && value) {
            root.style.setProperty(key.startsWith('--') ? key : `--${key}`, value);
          }
        }
      }
    }

    document.documentElement.style.setProperty('--font-sans', toFontStack(saved?.appearance?.ui_font_family));
    document.documentElement.style.setProperty('--font-content', toFontStack(saved?.appearance?.font_family));
    const clamp = (value, fallback, min, max) => typeof value === 'number' && Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : fallback;
    const uiSize = clamp(saved?.appearance?.ui_font_size, 13, 11, 20);
    document.documentElement.style.setProperty('--ui-font-scale', String(uiSize / 13));
    document.documentElement.style.setProperty('--ui-font-base-size', `${uiSize}px`);
    document.documentElement.style.setProperty('--text-letter-spacing', `${clamp(saved?.appearance?.letter_spacing, 0.6, 0, 5)}px`);
  } catch { /* Use the stylesheet default when cached data is unavailable. */ }
})();