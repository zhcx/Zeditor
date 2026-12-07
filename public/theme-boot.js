// Apply the last selected theme before CSS and React can paint a frame.
// Desktop keeps this small mirror in WebView localStorage as well.
// 注：此脚本必须保持为独立外部文件——tauri.conf.json 的 CSP 不允许
// inline script，外置后无需 'unsafe-inline' 即可执行。
(() => {
  try {
    const saved = JSON.parse(localStorage.getItem('zeditor.browser.settings') || localStorage.getItem('markitdown.browser.settings') || 'null');
    const preference = saved?.appearance?.theme;
    // 主题白名单：自 v0.7.3 起只保留「明亮 / 深色」两套。
    const validThemes = ['light', 'dark'];
    // 不以 '-dark' 结尾但属暗色的主题。
    const darkExtra = new Set(['dark']);
    const isDarkTheme = (id) => String(id).endsWith('-dark') || darkExtra.has(id);
    const legacyDark = new Set(['midnight', 'paper-dark', 'blue-topaz-dark']);
    const resolved = (preference) => {
      if (validThemes.includes(preference)) return preference;
      // 已下线的旧主题按明暗迁移到两套新主题
      return legacyDark.has(preference) || String(preference).endsWith('-dark') ? 'dark' : 'light';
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
    // 首帧主题垫片：React 挂载前先注入关键变量，避免 :root 默认色板造成闪白/闪色。
    // React 挂载后 apply.ts 会注入完整主题变量覆盖此垫片。须与
    // themes/builtin/light|dark 的 CSS 及 src/themes/index.ts 定义保持同步。
    {
      const root = document.documentElement;
      if (theme === 'dark') {
        root.style.setProperty('--bg-app', '#191919');
        root.style.setProperty('--bg-document', '#191919');
        root.style.setProperty('--bg-panel', '#202020');
        root.style.setProperty('--bg-shell', '#202020');
        root.style.setProperty('--bg-elevated', '#252525');
        root.style.setProperty('--text-color', '#e6e6e4');
        root.style.setProperty('--text-primary', '#e6e6e4');
        root.style.setProperty('--border', '#333333');
        root.style.setProperty('--accent-color', '#2383e2');
      } else {
        root.style.setProperty('--bg-app', '#ffffff');
        root.style.setProperty('--bg-document', '#ffffff');
        root.style.setProperty('--bg-panel', '#f7f6f3');
        root.style.setProperty('--bg-shell', '#f7f6f3');
        root.style.setProperty('--bg-elevated', '#ffffff');
        root.style.setProperty('--text-color', '#37352f');
        root.style.setProperty('--text-primary', '#37352f');
        root.style.setProperty('--border', '#e9e9e7');
        root.style.setProperty('--accent-color', '#2383e2');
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
