import { AppIcon } from '../Icons/AppIcon';
import type { IconName } from '../Icons/iconGeometry';
import { useShallow } from 'zustand/react/shallow';
import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { useModalFocus } from '../../hooks/useModalFocus';
import { AI_PROVIDER_DEFINITIONS, providerNeedsKey, useAppStore, type AIProviderId, type ConverterModuleStatus, type SettingsTab, type Settings } from '../../stores/appStore';
import { invoke } from '@tauri-apps/api/core';
import { open } from '@tauri-apps/plugin-dialog';
import { FontFamilyPicker } from './FontFamilyPicker';
import { SettingsSelect } from './SettingsSelect';
import { LineWidthSetting } from './LineWidthSetting';
import { writeClipboardText } from '../../utils/clipboard';
import {
  DEFAULT_FONT_SIZE,
  FONT_SIZE_MAX,
  FONT_SIZE_MIN,
  FONT_SIZE_RANGE_THUMB,
  contentFontStack,
  getRangeMarkerGeometry,
  normalizeTypography,
  typographyCssVariables,
  UI_FONT_SIZE_MIN,
  UI_FONT_SIZE_MAX,
} from '../../utils/appearanceSettings';
import { LANGUAGE_OPTIONS, normalizeLanguage } from '../../i18n';
import { formatShortcut } from '../../utils/platformShortcuts';
import { resolveEditorDisplay } from '../../utils/editorDisplay';
import { THEMES, applyThemeToDocument, resolveThemePreference } from '../../themes/apply';
import { resolveEffectiveVars } from '../../themes/index';
import { THEME_TOKEN_GROUPS, resolveThemeTokenValue, hasThemeOverrides } from '../../themes/themeSettings';
import { ThemeWorkbenchPreview, ThemeTokenRow } from './ThemeSettingsControls';
import type { AgentBackendId, AgentBackendStatus } from '../../types/agent';
import { parseAIProviderProfiles } from '../../utils/aiProviderProfiles';
import { WebDavSettings } from '../WebDav/WebDavSettings';
import { S3Settings } from '../WebDav/S3Settings';
import { KeybindingsSettings } from './KeybindingsSettings';
import { CssSnippetsPanel } from './CssSnippetsPanel';
import { applyCssSnippetsToDocument } from '../../utils/cssSnippets';
import {
  detectActiveDesignerPreset,
  presetsForThemeMode,
  type DesignerThemePreset,
} from '../../utils/designerThemes';
import type { FocusMode } from '../../utils/focusMode';
import { WebDavHistoryDialog } from '../WebDav/WebDavHistoryDialog';
import { ProjectContextPanel } from './ProjectContextPanel';
import { SafePluginsPanel } from './SafePluginsPanel';
import { KnowledgeSettingsPanel } from './KnowledgeSettingsPanel';
import { FileAssociationSettings } from './FileAssociationSettings';
import '../../styles/settings-ui.css';

const isTauriRuntime = () => '__TAURI_INTERNALS__' in window;
const formatModuleSize = (bytes: number) => bytes > 0 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : '—';

/** AI 服务商下拉左侧徽标的缩写与品牌色。 */
const AI_PROVIDER_BADGE: Record<string, { badge: string; color: string }> = {
  openai: { badge: 'O', color: '#10a37f' },
  anthropic: { badge: 'A', color: '#d97757' },
  gemini: { badge: 'G', color: '#4285f4' },
  deepseek: { badge: 'D', color: '#4d6bfe' },
  siliconflow: { badge: 'S', color: '#7c5cff' },
  mimo: { badge: 'Mi', color: '#ff6900' },
  volcengine: { badge: 'V', color: '#1664ff' },
  longcat: { badge: 'L', color: '#4b5563' },
  zhipu: { badge: 'Z', color: '#3b5bdb' },
  minimax: { badge: 'M', color: '#e0343f' },
  kimi: { badge: 'K', color: '#6d28d9' },
  ollama: { badge: 'Ol', color: '#475569' },
  custom: { badge: '⚙', color: '#64748b' },
};

const AI_PROVIDER_OPTIONS = AI_PROVIDER_DEFINITIONS.map((provider) => {
  const meta = AI_PROVIDER_BADGE[provider.id];
  return {
    value: provider.id,
    label: provider.label,
    description: provider.keyless ? `${provider.model} · 本地免密钥` : provider.model,
    badge: meta?.badge,
    color: meta?.color,
  };
});

// 设置面板内各下拉的统一选项定义，供 SettingsSelect 复用。
const LANGUAGE_SELECT_OPTIONS = LANGUAGE_OPTIONS.map((option) => ({ value: option.value, label: option.nativeLabel }));

const THEME_OPTIONS = [
  ...THEMES.map((theme) => ({ value: theme.id, label: `${theme.label}（${theme.labelEn}）` })),
  { value: 'system', label: '跟随系统' },
];

const INPUT_ENGINE_OPTIONS = [
  { value: 'editContext', label: '原生 EditContext', description: '默认' },
  { value: 'textarea', label: '传统输入层', description: '旧版 WebView 兼容' },
];

const WORKSPACE_MODE_OPTIONS = [
  { value: 'split', label: '源码对照', description: '编辑器 + 实时预览' },
  { value: 'wysiwyg', label: '所见即所得', description: '直接在渲染结果上编辑' },
];

const IMAGE_SERVICE_OPTIONS = [
  { value: 'local', label: '本地' },
  { value: 'cloudinary', label: 'Cloudinary' },
  { value: 'picgo', label: 'PicGo' },
  { value: 's3', label: 'S3 / OSS' },
];

const IMAGE_NAMING_RULE_OPTIONS = [
  { value: 'timestamp', label: '时间戳' },
  { value: 'uuid', label: 'UUID' },
  { value: 'original', label: '原始名称' },
];

const HTML_TEMPLATE_OPTIONS = [
  { value: 'default', label: '默认' },
  { value: 'minimal', label: '极简' },
  { value: 'academic', label: '学术' },
];

const WRITING_STYLE_OPTIONS = [
  { value: 'formal', label: '正式' },
  { value: 'casual', label: '活泼' },
  { value: 'academic', label: '学术' },
  { value: 'creative', label: '创意' },
  { value: 'custom', label: '自定义' },
];

const AGENT_BACKEND_OPTIONS = [
  { value: 'claude_code', label: 'Claude Code' },
  { value: 'codex', label: 'Codex' },
  { value: 'opencode', label: 'OpenCode' },
  { value: 'pi', label: 'Pi' },
  { value: 'dsh', label: 'DeepSeek Harness' },
];

const REASONING_EFFORT_OPTIONS = [
  { value: '', label: '自动' },
  { value: 'low', label: '低' },
  { value: 'medium', label: '中' },
  { value: 'high', label: '高' },
  { value: 'xhigh', label: '超高' },
];

const SEARCH_PROVIDER_OPTIONS = [
  { value: 'tavily', label: 'Tavily' },
  { value: 'searxng', label: 'SearXNG' },
];

const TAVILY_DEPTH_OPTIONS = [
  { value: 'basic', label: '基础' },
  { value: 'fast', label: '快速' },
  { value: 'advanced', label: '高级' },
  { value: 'ultra-fast', label: '极速' },
];

const SAFE_SEARCH_OPTIONS = [
  { value: '0', label: '关闭' },
  { value: '1', label: '中等' },
  { value: '2', label: '严格' },
];

const SEARCH_TIME_RANGE_OPTIONS = [
  { value: '', label: '不限' },
  { value: 'day', label: '一天' },
  { value: 'month', label: '一个月' },
  { value: 'year', label: '一年' },
];

const parseEmojiList = (value: string) => {
  const segmenter = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;
  const values = segmenter ? [...segmenter.segment(value)].map((item) => item.segment) : Array.from(value);
  return [...new Set(values.filter((item) => item.trim() && /\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(item)))].slice(0, 24);
};

const DEFAULT_FONT_FAMILIES = [
  'Microsoft YaHei', 'Microsoft YaHei UI', 'SimSun', 'SimHei', 'KaiTi', 'FangSong',
  'DengXian', 'Noto Sans SC', 'Noto Serif SC', 'Source Han Sans SC', 'Source Han Serif SC',
  'PingFang SC', 'Hiragino Sans GB', 'Segoe UI', 'Arial', 'Times New Roman', 'Consolas',
];

type LocalFontAccessWindow = Window & {
  queryLocalFonts?: () => Promise<Array<{ family: string }>>;
};

type SettingToggleProps = {
  label: string;
  description: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
};

function SettingToggle({ label, description, checked, onChange }: SettingToggleProps) {
  return (
    <div className="setting-item setting-toggle-item">
      <div className="setting-copy">
        <span>{label}</span>
        <small>{description}</small>
      </div>
      <button
        type="button"
        className={`settings-switch ${checked ? 'is-on' : ''}`}
        role="switch"
        aria-checked={checked}
        aria-label={label}
        onClick={() => onChange(!checked)}
      >
        <span className="settings-switch-thumb" />
      </button>
    </div>
  );
}

const fetchModelsFromApi = async (apiKey: string, apiEndpoint: string, provider?: string): Promise<string[]> => {
  if (isTauriRuntime()) {
    return invoke<string[]>('fetch_ai_models', { apiKey, apiEndpoint, provider });
  }

  const response = await fetch(`${apiEndpoint.replace(/\/+$/, '')}/models`, {
    headers: { Authorization: `Bearer ${apiKey}` },
  });
  if (!response.ok) {
    throw new Error(`获取模型失败（${response.status}）：${await response.text()}`);
  }

  const payload: unknown = await response.json();
  const data = typeof payload === 'object' && payload !== null && 'data' in payload
    ? (payload as { data?: unknown }).data
    : undefined;
  if (!Array.isArray(data)) throw new Error('模型服务返回了无法识别的数据格式。');

  return data.flatMap(model => {
    if (typeof model === 'string') return [model];
    if (typeof model === 'object' && model !== null && 'id' in model && typeof model.id === 'string') {
      return [model.id];
    }
    return [];
  });
};

const SettingsNavIconNames = {"appearance":"palette","editor":"penLine","keybindings":"terminal","image":"image","export":"download","web_search":"webSearch","explorer":"folder","file_associations":"fileCheck","workflow":"workflow","converter":"fileConvert","cloud":"cloudSync","ai":"assistant","mcp":"plug","project_context":"notebook","extensions":"package","knowledge":"database"} as const satisfies Record<string, IconName>;

function SettingsNavIcon({ type }: { type: SettingsTab }) {
  return <AppIcon name={SettingsNavIconNames[type]} />;
}

interface McpClientStatus {
  client: string;
  label: string;
  format: 'json' | 'toml' | 'yaml';
  transport: string;
  configured: boolean;
  path_mismatch: boolean;
  path: string;
  snippet: string;
  note: string;
  error: string | null;
}

const MCP_CLIENT_LABELS: Record<string, string> = {
  claude_desktop: 'Claude Desktop',
  claude_code: 'Claude Code',
  codex: 'Codex CLI',
  gemini: 'Gemini CLI',
  pi: 'Pi Agent',
  deepseek_harness: 'DeepSeek Harness',
  workbuddy: 'WorkBuddy',
  qoder: 'Qoder',
  qoder_cn: 'Qoder CN',
  generic: '通用 Harness',
};

/** MCP 集成状态：桥接自检 + 客户端配置安装、修复与手动连接。 */
function McpIntegrationStatus() {
  const [status, setStatus] = useState<Record<string, unknown> | null>(null);
  const [clients, setClients] = useState<McpClientStatus[]>([]);
  const [query, setQuery] = useState('');
  const [busyClient, setBusyClient] = useState<string | null>(null);
  const [copiedClient, setCopiedClient] = useState<string | null>(null);
  const [actionError, setActionError] = useState('');
  const [probe, setProbe] = useState<{ state: 'idle' | 'loading' | 'success' | 'error'; message: string }>({ state: 'idle', message: '' });

  const refresh = useCallback(() => {
    if (!('__TAURI_INTERNALS__' in window)) return;
    invoke<Record<string, unknown>>('mcp_bridge_status').then(setStatus).catch(() => undefined);
    invoke<McpClientStatus[]>('mcp_client_config_status').then(setClients).catch(() => undefined);
  }, []);

  useEffect(() => {
    refresh();
    const handler = () => refresh();
    window.addEventListener('zeditor-mcp-status', handler);
    return () => window.removeEventListener('zeditor-mcp-status', handler);
  }, [refresh]);

  const running = Boolean(status?.running);
  const connected = Number(status?.connected || 0);
  const normalizedQuery = query.trim().toLocaleLowerCase();
  const rows = Object.entries(MCP_CLIENT_LABELS)
    .map(([client, fallbackLabel]) => {
      const entry = clients.find(item => item.client === client);
      return {
        client,
        label: entry?.label || fallbackLabel,
        entry,
        searchText: `${fallbackLabel} ${entry?.path || ''} ${entry?.format || ''}`.toLocaleLowerCase(),
      };
    })
    .filter(row => !normalizedQuery || row.searchText.includes(normalizedQuery));

  const install = async (client: string) => {
    setBusyClient(client); setActionError('');
    try {
      await invoke<McpClientStatus>('mcp_install_client_config', { client });
      await refresh();
    } catch (error) {
      setActionError(String(error));
    } finally { setBusyClient(null); }
  };

  const copySnippet = async (client: string) => {
    const snippet = clients.find(item => item.client === client)?.snippet;
    if (!snippet) { setActionError('当前无法生成配置，请确认已安装 Zeditor 桌面版。'); return; }
    setActionError('');
    const copied = await writeClipboardText(snippet);
    if (!copied) { setActionError('复制失败，请手动复制配置。'); return; }
    setCopiedClient(client);
    window.setTimeout(() => setCopiedClient(current => current === client ? null : current), 1600);
  };

  const probeServer = async () => {
    setProbe({ state: 'loading', message: '正在启动 sidecar 并完成 MCP 握手…' });
    try {
      const result = await invoke<Record<string, unknown>>('mcp_probe_server');
      setProbe({ state: 'success', message: `连接正常 · ${String(result.tools ?? 0)} 个工具 · 协议 ${String(result.protocolVersion ?? '')}` });
      await refresh();
    } catch (error) {
      setProbe({ state: 'error', message: String(error) });
    }
  };

  return (
    <>
      <div className="setting-item">
        <label>桥接状态</label>
        <small>
          {running
            ? `运行中 · 端口 ${String(status?.port ?? '')} · ${connected > 0 ? `已连接 ${connected} 个 AI 助手` : '等待 AI 助手连接'} · ${String(status?.tools ?? 0)} 个工具`
            : '未运行'}
        </small>
      </div>
      <div className="settings-actions mcp-bridge-actions">
        <button type="button" className="secondary-btn" disabled={probe.state === 'loading'} onClick={() => void probeServer()}>
          {probe.state === 'loading' ? '正在自检…' : '测试 MCP 连接'}
        </button>
        <button
          type="button"
          className="secondary-btn"
          onClick={() => {
            setActionError('');
            invoke<Record<string, unknown>>('mcp_bridge_set_enabled', { enabled: !running })
              .then(async next => { setStatus(next); await refresh(); })
              .catch(error => setActionError(String(error)));
          }}
        >
          {running ? '停止桥接' : '启动桥接'}
        </button>
      </div>
      {probe.state !== 'idle' && <div className={`mcp-probe-result ${probe.state}`} role="status">{probe.message}</div>}
      {actionError && <div className="mcp-probe-result error" role="alert">{actionError}</div>}
      <div className="setting-item mcp-clients-item">
        <div className="setting-copy">
          <span>AI 助手配置</span>
          <small>支持 Claude、Codex、Gemini、Pi、DeepSeek Harness、WorkBuddy、Qoder 与通用 MCP 客户端。写入前自动备份，损坏配置不会被覆盖。</small>
        </div>
        <label className="mcp-client-search">
          <AppIcon name="search" size={15} />
          <input aria-label="搜索 AI 助手" placeholder="搜索助手或配置路径…" value={query} onChange={event => setQuery(event.target.value)} />
        </label>
        <div className="mcp-client-list">
          {rows.map(({ client, label, entry }) => (
            <div key={client} className="mcp-client-row">
              <div className="mcp-client-info">
                <div className="mcp-client-title">
                  <strong>{label}</strong>
                  <span className="mcp-client-format">{(entry?.format || 'json').toUpperCase()} · stdio</span>
                </div>
                {entry?.path && <small className="mcp-client-path" title={entry.path}>{entry.path}</small>}
                <small className="mcp-client-note">{entry?.note || '正在读取客户端配置…'}</small>
                {entry?.error && <small className="mcp-client-error" role="alert">{entry.error}</small>}
              </div>
              <div className="mcp-client-actions">
                {entry?.configured && !entry.path_mismatch && <span className="mcp-client-status ok"><AppIcon name="check" size={14} /> 已安装</span>}
                {entry?.path_mismatch && <span className="mcp-client-status warn">路径不匹配</span>}
                {client !== 'generic' && (
                  <button type="button" className="secondary-btn" disabled={busyClient === client} onClick={() => void install(client)}>
                    {busyClient === client ? '写入中…' : entry?.configured ? '修复' : '安装'}
                  </button>
                )}
                <button type="button" className="secondary-btn" disabled={!entry?.snippet} onClick={() => void copySnippet(client)}>
                  {copiedClient === client ? '已复制' : '复制配置'}
                </button>
              </div>
            </div>
          ))}
          {!rows.length && <div className="mcp-client-empty">没有匹配的 AI 助手。</div>}
        </div>
      </div>
    </>
  );
}

export function SettingsPanel() {
  const { settings, settingsTab, saveSettings, setSettingsOpen, mode, setMode } = useAppStore(useShallow(state => ({ settings: state.settings, settingsTab: state.settingsTab, saveSettings: state.saveSettings, setSettingsOpen: state.setSettingsOpen, mode: state.mode, setMode: state.setMode })));
  const [localSettings, setLocalSettings] = useState(settings);
  const [activeTab, setActiveTab] = useState<SettingsTab>(settingsTab);
  const [apiKeyVisible, setApiKeyVisible] = useState(false);
  const [envKeyInfo, setEnvKeyInfo] = useState('');
  const [models, setModels] = useState<string[]>([]);
  const [fetchingModels, setFetchingModels] = useState(false);
  const [fetchError, setFetchError] = useState('');
  const [fontFamilies, setFontFamilies] = useState(DEFAULT_FONT_FAMILIES);
  const [loadingFonts, setLoadingFonts] = useState(false);
  const [fontNotice, setFontNotice] = useState('可直接输入任意已安装字体名称。');
  const [agentStatuses, setAgentStatuses] = useState<AgentBackendStatus[]>([]);
  const [detectingAgents, setDetectingAgents] = useState(false);
  const [converterStatus, setConverterStatus] = useState<ConverterModuleStatus | null>(null);
  const [converterBusy, setConverterBusy] = useState(false);
  const [converterNotice, setConverterNotice] = useState('');
  const [webdavHistoryOpen, setWebdavHistoryOpen] = useState(false);
  const [s3HistoryOpen, setS3HistoryOpen] = useState(false);
  const fontSizeGeometry = getRangeMarkerGeometry(
    localSettings.appearance.font_size,
    FONT_SIZE_MIN,
    FONT_SIZE_MAX,
    FONT_SIZE_RANGE_THUMB,
  );
  const defaultFontSizeGeometry = getRangeMarkerGeometry(
    DEFAULT_FONT_SIZE,
    FONT_SIZE_MIN,
    FONT_SIZE_MAX,
    FONT_SIZE_RANGE_THUMB,
  );

  const previewContentFontSize = (fontSize: number, fontFamily = localSettings.appearance.font_family) => {
    document.documentElement.style.setProperty('--font-content-size', `${fontSize}px`);
    document.documentElement.style.setProperty('--font-content-line-height-px', `${Math.round(fontSize * settings.appearance.line_height)}px`);
    // 同时广播 fontFamily 变更：预览与 AI 面板是普通 DOM（沿用 --font-content
    // 变量，随设置实时更新），但 Monaco 的折行测量以 fontFamily 字符串为缓存
    // 键，必须用真实字体名重新测量，否则换字体后行文字会按旧字体宽度折行、
    // 溢出编辑框。拖动字号预览与更换字体共用此事件。
    window.dispatchEvent(new CustomEvent('zeditor-content-font-size-preview', {
      detail: { fontSize, fontFamily: contentFontStack(fontFamily) },
    }));
  };

  const previewTypography = (appearance: Settings['appearance']) => {
    for (const [key, value] of Object.entries(typographyCssVariables(appearance))) document.documentElement.style.setProperty(key, value);
    window.dispatchEvent(new CustomEvent('zeditor-typography-preview', { detail: normalizeTypography(appearance) }));
  };

  // 主题级配色自定义：改动即时预览（复用 applyThemeToDocument 注入管道），随「保存」
  // 写入 theme_overrides。只暴露叶子 token（标题/链接/引用/代码块色），不触碰派生色。
  const [themeSettingsOpen, setThemeSettingsOpen] = useState(false);
  const updateThemeToken = (settingId: string, value: string) => {
    // 覆盖按「生效主题 id」存储：系统模式解析为当前实际的明/暗，
    // 明亮与深色的 overrides 互不干扰。
    const themeId = resolveThemePreference(localSettings.appearance.theme);
    const currentOverrides = localSettings.appearance.theme_overrides ?? {};
    const nextOverrides = {
      ...currentOverrides,
      [themeId]: { ...(currentOverrides[themeId] ?? {}), [settingId]: value },
    };
    setLocalSettings({ ...localSettings, appearance: { ...localSettings.appearance, theme_overrides: nextOverrides } });
    applyThemeToDocument(localSettings.appearance.theme, nextOverrides);
  };
  const resetThemeTokens = () => {
    const themeId = resolveThemePreference(localSettings.appearance.theme);
    const currentOverrides = { ...(localSettings.appearance.theme_overrides ?? {}) };
    delete currentOverrides[themeId];
    setLocalSettings({ ...localSettings, appearance: { ...localSettings.appearance, theme_overrides: currentOverrides } });
    applyThemeToDocument(localSettings.appearance.theme, currentOverrides);
  };

  const editorDisplay = resolveEditorDisplay(localSettings.editor);

  /**
   * 显示类开关（行宽、折叠、参考线、视图状态按钮）是纯视图设置：改动后立刻写入
   * 设置并生效，不必等「保存」，否则拖动行宽看不到任何变化。
   */
  const applyEditorDisplay = (patch: Partial<Settings['editor']>) => {
    const latest = useAppStore.getState().settings;
    setLocalSettings(previous => ({ ...previous, editor: { ...previous.editor, ...patch } }));
    void saveSettings({ ...latest, editor: { ...latest.editor, ...patch } });
  };

  // MCP 总开关需要立即启动 / 断开桥接，不能等到设置页点击保存。
  const applyMcpSetting = (patch: Partial<Settings['mcp']>) => {
    const latest = useAppStore.getState().settings;
    const nextSettings = { ...latest, mcp: { ...latest.mcp, ...patch } };
    setLocalSettings(previous => ({ ...previous, mcp: { ...previous.mcp, ...patch } }));
    void saveSettings(nextSettings);
    if (typeof patch.enabled === 'boolean' && '__TAURI_INTERNALS__' in window) {
      void invoke('mcp_bridge_set_enabled', { enabled: patch.enabled }).catch(() => undefined);
    }
  };

  const handleCancel = () => {
    previewContentFontSize(settings.appearance.font_size, settings.appearance.font_family);
    previewTypography(settings.appearance);
    // 主题配色覆盖也需完整回滚：把文档恢复到已保存的主题与覆盖，丢弃未保存的预览。
    applyThemeToDocument(settings.appearance.theme, settings.appearance.theme_overrides);
    setSettingsOpen(false);
  };
  // 设置面板只在打开时挂载；统一处理焦点圈定、Esc 与关闭后焦点恢复。
  // 下拉或历史对话框先处理 Esc 并 preventDefault 时，不会冒泡到这里。
  const dialogRef = useModalFocus<HTMLDivElement>(true, handleCancel);

  const loadLocalFonts = async () => {
    const queryLocalFonts = (window as LocalFontAccessWindow).queryLocalFonts;
    if (isTauriRuntime()) {
      setLoadingFonts(true);
      try {
        const localFamilies = await invoke<string[]>('get_local_font_families');
        const families = Array.from(new Set([
          ...DEFAULT_FONT_FAMILIES,
          ...localFamilies.filter(Boolean),
        ])).sort((left, right) => left.localeCompare(right, 'zh-CN'));
        setFontFamilies(families);
        setFontNotice(`已读取 ${families.length} 个本机字体，可在下拉建议中选择。`);
      } catch {
        setFontNotice('无法读取系统字体列表；可直接输入已安装字体名称。');
      } finally {
        setLoadingFonts(false);
      }
      return;
    }
    if (!queryLocalFonts) {
      setFontNotice('当前环境不支持读取字体列表；可直接输入已安装字体名称。');
      return;
    }

    setLoadingFonts(true);
    try {
      const localFonts = await queryLocalFonts();
      const families = Array.from(new Set([
        ...DEFAULT_FONT_FAMILIES,
        ...localFonts.map((font) => font.family).filter(Boolean),
      ])).sort((left, right) => left.localeCompare(right, 'zh-CN'));
      setFontFamilies(families);
      setFontNotice(`已读取 ${families.length} 个本机字体，可在下拉建议中选择。`);
    } catch {
      setFontNotice('未获得本机字体访问权限；可直接输入已安装字体名称。');
    } finally {
      setLoadingFonts(false);
    }
  };

  // 解析各服务商保存的 API KEY
  const parseProviderKeys = (): Record<string, string> => {
    try {
      return JSON.parse(localSettings.ai.provider_api_keys || '{}');
    } catch {
      return {};
    }
  };

  const parseProviderProfiles = () => parseAIProviderProfiles(localSettings.ai.provider_profiles);

  const handleSave = () => {
    // 保存前确保当前 API KEY 已记录到映射中
    const keys = { ...parseProviderKeys(), [localSettings.ai.provider]: localSettings.ai.api_key };
    const profiles = {
      ...parseProviderProfiles(),
      [localSettings.ai.provider]: {
        ...(parseProviderProfiles()[localSettings.ai.provider] || {}),
        api_key: localSettings.ai.api_key,
        api_endpoint: localSettings.ai.api_endpoint,
        model: localSettings.ai.model,
        models: models.length > 0 ? models : parseProviderProfiles()[localSettings.ai.provider]?.models,
      },
    };
    const saveData = {
      ...localSettings,
      ai: { ...localSettings.ai, provider_api_keys: JSON.stringify(keys), provider_profiles: JSON.stringify(profiles) },
    };
    setSettingsOpen(false);
    window.setTimeout(() => void saveSettings(saveData), 0);
  };

  const refreshConverterStatus = useCallback(async (checkUpdate = false) => {
    if (!isTauriRuntime()) return;
    setConverterBusy(true);
    setConverterNotice('');
    try {
      const command = checkUpdate ? 'check_converter_module_update' : 'get_converter_module_status';
      setConverterStatus(await invoke<ConverterModuleStatus>(command));
    } catch (error) {
      setConverterNotice(String(error));
    } finally {
      setConverterBusy(false);
    }
  }, []);

  useEffect(() => {
    if (activeTab !== 'converter') return;
    const timer = window.setTimeout(() => void refreshConverterStatus(), 0);
    return () => window.clearTimeout(timer);
  }, [activeTab, refreshConverterStatus]);

  const tabs = [
    { id: 'converter', label: '文档转换', description: '按需安装并管理本地转换模块' },
    { id: 'appearance', label: '外观', description: '主题、界面字体与内容显示' },
    { id: 'editor', label: '编辑器', description: '编辑体验与自动保存' },
    { id: 'keybindings', label: '快捷键', description: '自定义命令快捷键与冲突检查' },
    { id: 'image', label: '图床', description: '图片上传与存储服务' },
    { id: 'export', label: '导出', description: '文档导出与版式设置' },
    { id: 'ai', label: 'AI 助手', description: '模型、提示与伴写设置' },
    { id: 'project_context', label: '项目 AI 配置', description: '文风、资料库、技能与请求上下文' },
    { id: 'extensions', label: '安全插件', description: '声明式插件、白名单动作与斜杠命令' },
    { id: 'explorer', label: '资源管理器', description: '文件浏览与工作区管理' },
    { id: 'file_associations', label: '文件关联', description: '选择哪些文件类型由 Zeditor 作为默认打开方式' },
    { id: 'knowledge', label: '知识库', description: '知识库文件夹、索引扫描与视图' },
    { id: 'workflow', label: '工作流', description: 'GitHub Actions 工作流查看器与结构化编辑' },
    { id: 'mcp', label: '集成', description: 'MCP 服务器与 AI 助手接入' },
    { id: 'web_search', label: '网络搜索', description: '搜索服务与结果偏好' },
    { id: 'cloud', label: '云同步', description: 'WebDAV 与 S3 自动备份' },
  ] as const;
  const settingsContentRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    settingsContentRef.current?.scrollTo({ top: 0 });
  }, [activeTab]);

  const activeTabMeta = tabs.find((tab) => tab.id === activeTab) || tabs[0];

  const s3Providers = [
    { value: 'aliyun-oss', label: '阿里云OSS' },
    { value: 'aws-s3', label: 'AWS S3' },
    { value: 'tencent-cos', label: '腾讯云COS' },
    { value: 'huawei-obs', label: '华为云OBS' },
    { value: 'minio', label: 'MinIO' },
    { value: 'custom', label: '自定义S3' },
  ];

  return (
    <div className="settings-overlay" onClick={handleCancel}>
      <div ref={dialogRef} className="settings-panel" role="dialog" aria-modal="true" aria-labelledby="settings-title" onClick={(e) => e.stopPropagation()}>
        <aside className="settings-navigation">
          <div className="settings-navigation-header">
            <button data-autofocus className="close-btn" onClick={handleCancel} aria-label="关闭设置">
              <AppIcon name="close" size={20}  />
            </button>
            <span>设置</span>
          </div>
          <nav className="settings-tabs" aria-label="设置分类">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              className={`tab-btn ${activeTab === tab.id ? 'active' : ''}`}
              aria-label={tab.label}
              aria-current={activeTab === tab.id ? 'page' : undefined}
              title={tab.label}
              onClick={() => setActiveTab(tab.id)}
            >
              <SettingsNavIcon type={tab.id} />
              <span>{tab.label}</span>
            </button>
          ))}
          </nav>
        </aside>

        <section className="settings-main">
          <div className="settings-header">
            <div>
              <h2 id="settings-title">{activeTabMeta.label}</h2>
              <p>{activeTabMeta.description}</p>
            </div>
          </div>

        <div className="settings-content" ref={settingsContentRef}>
          {activeTab === 'appearance' && (
            <div className="settings-section">
              <div className="setting-item">
                <label>
                  界面显示语言
                  <small>根据系统语言自动选择，也可手动更改</small>
                </label>
                <SettingsSelect
                  ariaLabel="界面显示语言"
                  value={normalizeLanguage(localSettings.appearance.language)}
                  options={LANGUAGE_SELECT_OPTIONS}
                  searchPlaceholder="搜索语言…"
                  onChange={(language) => {
                    const normalized = normalizeLanguage(language);
                    setLocalSettings(prev => ({
                      ...prev,
                      appearance: { ...prev.appearance, language: normalized },
                    }));
                    // 只将语言偏好局部持久化，避免把未保存草稿（主题/字号/AI 密钥等）提前写盘导致「取消」失效。
                    const current = useAppStore.getState().settings;
                    void saveSettings({
                      ...current,
                      appearance: { ...current.appearance, language: normalized },
                    });
                  }}
                />
              </div>
              <div className="setting-item">
                <label>主题</label>
                <SettingsSelect
                  ariaLabel="主题"
                  value={localSettings.appearance.theme}
                  options={THEME_OPTIONS}
                  onChange={(theme) => {
                    setLocalSettings({
                      ...localSettings,
                      appearance: { ...localSettings.appearance, theme },
                    });
                    // 主题切换即时预览（不必等「保存」），与活动栏切换行为一致。
                    applyThemeToDocument(theme, localSettings.appearance.theme_overrides);
                  }}
                />
              </div>
              {(() => {
                const preference = localSettings.appearance.theme;
                // 系统模式解析为当前实际生效的明/暗主题；overrides 按生效 id 独立存储。
                const themeId = resolveThemePreference(preference);
                const currentTheme = THEMES.find((t) => t.id === themeId);
                const overrides = localSettings.appearance.theme_overrides;
                // 有效变量（含未保存覆盖）驱动预览与 token 行，保证控件与文档渲染一致。
                const effectiveVars = currentTheme
                  ? resolveEffectiveVars(currentTheme, overrides?.[themeId])
                  : undefined;
                if (!currentTheme || !effectiveVars) return null;
                const swatchBg = effectiveVars['bg-document'] ?? effectiveVars['bg-app'];
                const swatchText = effectiveVars['text-color'];
                const swatchAccent = effectiveVars['accent-color'];
                const modePresets = presetsForThemeMode(currentTheme.mode);
                const activePresetId = detectActiveDesignerPreset(currentTheme.mode, overrides?.[themeId]);
                const applyDesignerPreset = (preset: DesignerThemePreset | null) => {
                  const nextOverrides = { ...(localSettings.appearance.theme_overrides ?? {}) };
                  if (preset) {
                    nextOverrides[themeId] = { ...preset.overrides };
                  } else {
                    delete nextOverrides[themeId];
                  }
                  const cleaned = Object.keys(nextOverrides).length > 0 ? nextOverrides : undefined;
                  setLocalSettings((prev) => ({
                    ...prev,
                    appearance: { ...prev.appearance, theme_overrides: cleaned },
                  }));
                  applyThemeToDocument(localSettings.appearance.theme, cleaned);
                };
                return (
                  <>
                    {preference === 'system' && (
                      <div className="setting-item theme-effective-item">
                        <label>跟随系统<small>当前生效主题</small></label>
                        <div className="theme-effective-note">
                          当前生效：{currentTheme.label}（{currentTheme.labelEn}）。下方编辑的是此主题的配色；切换到另一模式时将显示并编辑其独立的覆盖。
                        </div>
                      </div>
                    )}
                    <div className="setting-item is-stacked">
                      <label>
                        大师美学配色方案
                        <small>参考 Linear / Zed / Craft / Bear 调校的一键配色（即时预览，保存后生效）</small>
                      </label>
                      <div className="designer-preset-grid" role="group" aria-label="大师美学配色方案">
                        <button
                          type="button"
                          className={`designer-preset-card ${!hasThemeOverrides(themeId, overrides) ? 'is-active' : ''}`}
                          onClick={() => applyDesignerPreset(null)}
                        >
                          <div className="designer-preset-swatches" aria-hidden="true">
                            <span className="designer-preset-dot" style={{ background: currentTheme.baseVars['bg-document'] }} />
                            <span className="designer-preset-dot" style={{ background: currentTheme.baseVars['bg-shell'] }} />
                            <span className="designer-preset-dot" style={{ background: currentTheme.baseVars['accent-color'] }} />
                          </div>
                          <span className="designer-preset-name">经典默认 · {currentTheme.label}</span>
                          <span className="designer-preset-desc">原生石板灰与高对比蓝</span>
                        </button>
                        {modePresets.map((preset) => (
                          <button
                            key={preset.id}
                            type="button"
                            className={`designer-preset-card ${activePresetId === preset.id ? 'is-active' : ''}`}
                            onClick={() => applyDesignerPreset(preset)}
                          >
                            <div className="designer-preset-swatches" aria-hidden="true">
                              {preset.swatches.map((hex, i) => (
                                <span key={i} className="designer-preset-dot" style={{ background: hex }} />
                              ))}
                            </div>
                            <span className="designer-preset-name">{preset.name}</span>
                            <span className="designer-preset-desc">{preset.description}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                    {swatchBg && swatchText && swatchAccent && (
                      <div className="setting-item theme-preview-item">
                        <label>主题预览<small>编辑区背景 / 正文 / 强调色</small></label>
                        <div className="theme-preview-swatches" aria-label="当前主题配色预览">
                          <span className="theme-swatch" style={{ background: swatchBg, boxShadow: 'inset 0 0 0 1px var(--border)' }} />
                          <span className="theme-swatch" style={{ background: swatchText }} />
                          <span className="theme-swatch" style={{ background: swatchAccent }} />
                        </div>
                      </div>
                    )}
                    <div className="setting-item theme-workbench-item">
                      <label>工作台预览<small>工具栏、资源管理器、标签、编辑与预览区的实时配色示意</small></label>
                      <ThemeWorkbenchPreview />
                    </div>
                    <div className="setting-item theme-settings-item">
                      <label>主题设置<small>当前主题的五组配色控制，改动即时预览，保存后持久化</small></label>
                      <button type="button" className="theme-settings-toggle" onClick={() => setThemeSettingsOpen((v) => !v)}>
                        {themeSettingsOpen ? '收起配色设置' : '自定义配色…'}
                      </button>
                      {themeSettingsOpen && (
                        <div className="theme-settings-panel">
                          {THEME_TOKEN_GROUPS.map((group) => (
                            <fieldset className="theme-token-group" key={group.id}>
                              <legend>{group.label}<small>{group.description}</small></legend>
                              {group.settings.map((setting) => (
                                <ThemeTokenRow
                                  key={setting.id}
                                  setting={setting}
                                  value={resolveThemeTokenValue(themeId, setting, overrides, effectiveVars) ?? '#808080'}
                                  onChange={(value) => updateThemeToken(setting.id, value)}
                                />
                              ))}
                            </fieldset>
                          ))}
                          <p className="theme-settings-note">
                            带透明度的 token（border-soft、hover、active、selected、accent-soft 等）由基础色派生，不支持单独设置透明度。
                          </p>
                          <div className="theme-settings-actions">
                            <button type="button" className="theme-settings-reset" disabled={!hasThemeOverrides(themeId, overrides)} onClick={resetThemeTokens}>
                              恢复默认
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  </>
                );
              })()}
              <div className="setting-item">
                <label>正文排版风格<small>一键切换预览与所见即所得的阅读/写作排版节奏</small></label>
                <div className="editorial-preset-group" role="group" aria-label="正文排版风格">
                  {([
                    { id: 'modern', label: '现代均衡' },
                    { id: 'serif', label: '书刊衬线' },
                    { id: 'compact', label: '紧凑技术' },
                  ] as const).map((preset) => {
                    const active = (localSettings.appearance.editorial_preset ?? 'modern') === preset.id;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        className={`editorial-preset-btn${active ? ' is-active' : ''}`}
                        aria-pressed={active}
                        onClick={() => {
                          document.documentElement.dataset.editorialPreset = preset.id;
                          setLocalSettings({
                            ...localSettings,
                            appearance: { ...localSettings.appearance, editorial_preset: preset.id },
                          });
                        }}
                      >
                        {preset.label}
                      </button>
                    );
                  })}
                </div>
              </div>
              <div className="setting-item is-stacked">
                <label>CSS 片段与 Typora 主题热加载<small>自定义正文与界面样式，支持导入 Typora .css 主题文件</small></label>
                <CssSnippetsPanel
                  snippets={localSettings.appearance.css_snippets ?? []}
                  onChange={(next) => {
                    applyCssSnippetsToDocument(next);
                    setLocalSettings({
                      ...localSettings,
                      appearance: { ...localSettings.appearance, css_snippets: next },
                    });
                  }}
                />
              </div>
              <div className="setting-item font-setting-item">
                <label>
                  界面字体
                  <small>菜单、工具栏、资源管理器与设置界面</small>
                </label>
                <div className="font-setting-control">
                  <FontFamilyPicker
                    value={localSettings.appearance.ui_font_family || 'Microsoft YaHei'}
                    fontFamilies={fontFamilies}
                    onChange={(v) =>
                      setLocalSettings({
                        ...localSettings,
                        appearance: { ...localSettings.appearance, ui_font_family: v },
                      })
                    }
                    placeholder="输入或选择字体…"
                  />
                  <button type="button" className="font-load-btn" onClick={loadLocalFonts} disabled={loadingFonts}>
                    {loadingFonts ? '读取中…' : '读取本机字体'}
                  </button>
                  <small className="font-setting-notice">{fontNotice}</small>
                </div>
              </div>
              <div className="setting-item">
                <label>界面字号<small>菜单、侧栏、标签与设置面板；与正文大小独立</small></label>
                <div className="typography-control"><input type="range" min={UI_FONT_SIZE_MIN} max={UI_FONT_SIZE_MAX} step="1" aria-label="界面字号" value={normalizeTypography(localSettings.appearance).uiFontSize} onChange={event => { const appearance = { ...localSettings.appearance, ui_font_size: Number(event.target.value) }; setLocalSettings({ ...localSettings, appearance }); previewTypography(appearance); }} /><output>{normalizeTypography(localSettings.appearance).uiFontSize} px</output></div>
              </div>
              <div className="setting-item">
                <label>字间距<small>界面、编辑器、预览与 AI 正文，默认 0.6 px</small></label>
                <div className="typography-control"><input type="range" min="0" max="5" step="0.1" aria-label="字间距" value={normalizeTypography(localSettings.appearance).letterSpacing} onChange={event => { const appearance = { ...localSettings.appearance, letter_spacing: Number(event.target.value) }; setLocalSettings({ ...localSettings, appearance }); previewTypography(appearance); }} /><output>{normalizeTypography(localSettings.appearance).letterSpacing.toFixed(1)} px</output></div>
              </div>
              <div className="setting-item font-setting-item">
                <label>
                  内容字体
                  <small>编辑器、预览、AI 对话与校对面板</small>
                </label>
                <div className="font-setting-control">
                  <FontFamilyPicker
                    value={localSettings.appearance.font_family}
                    fontFamilies={fontFamilies}
                    onChange={(v) =>
                      setLocalSettings({
                        ...localSettings,
                        appearance: { ...localSettings.appearance, font_family: v },
                      })
                    }
                    placeholder="输入或选择字体…"
                  />
                </div>
              </div>
              <div className="setting-item setting-range-item">
                <div className="setting-range-header">
                  <div className="setting-copy">
                    <span>字号</span>
                    <small>调整编辑器、预览与 AI 对话的文字大小</small>
                  </div>
                  <output>{localSettings.appearance.font_size}px</output>
                </div>
                <input
                  className="settings-range"
                  type="range"
                  min={FONT_SIZE_MIN}
                  max={FONT_SIZE_MAX}
                  step="1"
                  value={localSettings.appearance.font_size}
                  aria-label="字号"
                  aria-valuetext={`${localSettings.appearance.font_size} 像素`}
                  style={{
                    '--range-progress': `${fontSizeGeometry.progressPercent}%`,
                    '--range-thumb-size': `${FONT_SIZE_RANGE_THUMB}px`,
                  } as CSSProperties}
                  onChange={(e) => {
                    const fontSize = Number(e.target.value);
                    setLocalSettings({
                      ...localSettings,
                      appearance: { ...localSettings.appearance, font_size: fontSize },
                    });
                    previewContentFontSize(fontSize);
                  }}
                />
                <div
                  className="settings-range-scale"
                  aria-hidden="true"
                  style={{
                    '--range-default-position': `${defaultFontSizeGeometry.progressPercent}%`,
                    '--range-default-offset': `${defaultFontSizeGeometry.thumbOffsetPx}px`,
                  } as CSSProperties}
                >
                  <span>小</span>
                  <span>默认</span>
                  <span>大</span>
                </div>
              </div>
              <div className="setting-item">
                <label>行高</label>
                <input
                  type="number"
                  step="0.1"
                  min="1.0"
                  max="3.0"
                  value={localSettings.appearance.line_height}
                  onChange={(e) => {
                    const parsed = parseFloat(e.target.value);
                    if (!Number.isFinite(parsed)) return;
                    const clamped = Math.min(3.0, Math.max(1.0, parsed));
                    setLocalSettings(prev => ({
                      ...prev,
                      appearance: { ...prev.appearance, line_height: clamped },
                    }));
                  }}
                />
              </div>
            </div>
          )}

          {activeTab === 'editor' && (
            <div className="settings-section">
              <div className="setting-item">
                <label>
                  编辑模式
                  <small>{formatShortcut('源码对照 / 所见即所得，切换后立即生效，也可用 Ctrl+Alt+M 切换')}</small>
                </label>
                <SettingsSelect
                  ariaLabel="编辑模式"
                  value={mode === 'wysiwyg' ? 'wysiwyg' : 'split'}
                  options={WORKSPACE_MODE_OPTIONS}
                  onChange={(value) => {
                    const next = value as 'split' | 'wysiwyg';
                    // 立即切换（setMode 内部会把选择写回 settings.editor.mode）。
                    setMode(next);
                    setLocalSettings({
                      ...localSettings,
                      editor: { ...localSettings.editor, mode: next },
                    });
                  }}
                />
              </div>
              <div className="settings-subsection-divider" />
              <div className="settings-section-title">显示设置</div>
              <SettingToggle
                label="限制行宽"
                description="按编辑框宽度的比例居中显示文档；源码对照、所见即所得与预览同步生效"
                checked={editorDisplay.readableLineLength}
                onChange={(checked) => applyEditorDisplay({ readable_line_length: checked })}
              />
              {editorDisplay.readableLineLength && (
                <LineWidthSetting value={editorDisplay.lineWidth} onCommit={width => applyEditorDisplay({ line_width: width })} />
              )}
              <SettingToggle
                label="折叠标题"
                description="开启后可以将正文内容折叠到标题行：所见即所得模式在标题左侧显示折叠箭头，源码模式在行号栏显示折叠标记"
                checked={editorDisplay.foldHeadings}
                onChange={(checked) => applyEditorDisplay({ fold_headings: checked })}
              />
              <SettingToggle
                label="折叠缩进"
                description="开启后可以将缩进内容（如列表）折叠起来：所见即所得模式点击列表标记即可折叠子项"
                checked={editorDisplay.foldIndentation}
                onChange={(checked) => applyEditorDisplay({ fold_indentation: checked })}
              />
              <SettingToggle
                label="缩进参考线"
                description="在嵌套列表中显示层级参考线，突出光标所在的列表层级"
                checked={editorDisplay.indentGuides}
                onChange={(checked) => applyEditorDisplay({ indent_guides: checked })}
              />
              <SettingToggle
                label="视图状态按钮"
                description="在状态栏显示当前标签页的视图状态按钮，点击按钮可切换当前标签页视图状态"
                checked={editorDisplay.showViewStateButton}
                onChange={(checked) => applyEditorDisplay({ show_view_state_button: checked })}
              />
              <SettingToggle
                label="标题自动编号"
                description="预览中为标题自动加上 1 / 1.1 / 1.1.1 形式的编号，只影响阅读视图，不修改正文源码"
                checked={localSettings.editor.auto_number_headings === true}
                onChange={(checked) => applyEditorDisplay({ auto_number_headings: checked })}
              />
              <SettingToggle
                label="链接悬浮预览"
                description="在预览中把鼠标悬停在链接上时弹出卡片：外部链接显示域名，本地笔记显示标题与开头内容"
                checked={localSettings.editor.link_preview !== false}
                onChange={(checked) => applyEditorDisplay({ link_preview: checked })}
              />
              <div className="settings-subsection-divider" />
              <div className="settings-section-title">写作体验</div>
              <SettingToggle
                label="打字机模式"
                description="源码与沉浸写作时让当前行始终保持在视口中央，减少长文编辑时的视线移动"
                checked={localSettings.editor.typewriter === true}
                onChange={(checked) => applyEditorDisplay({ typewriter: checked })}
              />
              <div className="setting-item">
                <label htmlFor="editor-focus-mode-select">聚焦写作模式（Focus Mode）</label>
                <select
                  id="editor-focus-mode-select"
                  value={localSettings.editor.focus_mode ?? 'off'}
                  onChange={(event) => applyEditorDisplay({ focus_mode: event.target.value as FocusMode })}
                >
                  <option value="off">关闭</option>
                  <option value="paragraph">段落聚焦（淡化非当前段落）</option>
                  <option value="sentence">句子聚焦（淡化非当前句子）</option>
                </select>
              </div>
              <SettingToggle
                label="轻量 Vim 键位模式（源码模式）"
                description="零额外依赖内置 Vim 状态机，支持 Normal / Insert / Visual / Ex 命令（:w、:q、:wq）"
                checked={localSettings.editor.vim_mode === true}
                onChange={(checked) => applyEditorDisplay({ vim_mode: checked })}
              />
              <SettingToggle
                label="启用下一代实时预览内核（CodeMirror 6 实验版）"
                description="在所见即所得模式下启用单实例 CodeMirror 6 Live Preview，支持实时预览与源码毫秒级热切换、CJK 输入法保护、KaTeX 与 [[双链]] 补全"
                checked={localSettings.editor.experimental_cm6_live === true}
                onChange={(checked) => applyEditorDisplay({ experimental_cm6_live: checked })}
              />
              <SettingToggle
                label="阅读进度"
                description="沉浸阅读模式顶部显示阅读进度条，实时反映当前浏览位置"
                checked={localSettings.editor.reading_progress === true}
                onChange={(checked) => applyEditorDisplay({ reading_progress: checked })}
              />
              <div className="settings-subsection-divider" />
              <div className="setting-item">
                <label>自动保存间隔 (ms)</label>
                <input
                  type="number"
                  min="1000"
                  step="1000"
                  value={localSettings.editor.auto_save_interval}
                  onChange={(e) => {
                    const parsed = parseInt(e.target.value, 10);
                    if (!Number.isFinite(parsed) || parsed < 1000) return;
                    setLocalSettings(prev => ({
                      ...prev,
                      editor: { ...prev.editor, auto_save_interval: parsed },
                    }));
                  }}
                />
              </div>
              <div className="setting-item">
                <label>
                  输入法引擎
                  <small>默认使用原生 EditContext；旧版 WebView 输入异常时可回退到传统输入层</small>
                </label>
                <SettingsSelect
                  ariaLabel="输入法引擎"
                  value={localSettings.editor.input_engine || 'editContext'}
                  options={INPUT_ENGINE_OPTIONS}
                  onChange={(inputEngine) =>
                    setLocalSettings({
                      ...localSettings,
                      editor: { ...localSettings.editor, input_engine: inputEngine as 'textarea' | 'editContext' },
                    })
                  }
                />
              </div>
              <SettingToggle
                label="启用拼写检查"
                description="在编辑时标记可能存在的拼写问题"
                checked={localSettings.editor.spell_check}
                onChange={(checked) => setLocalSettings({
                  ...localSettings,
                  editor: { ...localSettings.editor, spell_check: checked },
                })}
              />
              <SettingToggle
                label="启用自动补全"
                description="根据当前内容提供编辑补全建议"
                checked={localSettings.editor.auto_complete}
                onChange={(checked) => setLocalSettings({
                  ...localSettings,
                  editor: { ...localSettings.editor, auto_complete: checked },
                })}
              />
              <SettingToggle
                label="启用自动配对与 Tab 跳出"
                description="输入括号、引号和 Markdown 标记时自动补全；Tab 可在括号、引号、行内格式与链接字段之间穿梭，代码区域内自动停用"
                checked={Boolean(localSettings.editor.smart_pairs)}
                onChange={(checked) => setLocalSettings({
                  ...localSettings,
                  editor: { ...localSettings.editor, smart_pairs: checked },
                })}
              />
              <SettingToggle
                label="固定显示编辑快捷栏"
                description="关闭后，选中文本时会在选区附近显示快捷编辑栏；输入 / 可打开完整命令菜单"
                checked={Boolean(localSettings.editor.pin_toolbar)}
                onChange={(checked) => setLocalSettings({
                  ...localSettings,
                  editor: { ...localSettings.editor, pin_toolbar: checked },
                })}
              />
              <SettingToggle
                label="启用内联弹窗"
                description={`点击链接、图片、公式、脚注或 Wiki 链接时，在原位弹出编辑窗：${formatShortcut('Ctrl+K')} 编辑链接，${formatShortcut('Ctrl+')}点击直接打开，公式带实时预览`}
                checked={Boolean(localSettings.editor.inline_popups ?? true)}
                onChange={(checked) => setLocalSettings({
                  ...localSettings,
                  editor: { ...localSettings.editor, inline_popups: checked },
                })}
              />
              <SettingToggle
                label="检查本地链接"
                description="Markdown 检查时验证本地链接与图片文件是否存在；外部 URL、仅片段链接与网络路径自动跳过，未保存文档不检查"
                checked={localSettings.editor.check_local_links !== false}
                onChange={(checked) => setLocalSettings({
                  ...localSettings,
                  editor: { ...localSettings.editor, check_local_links: checked },
                })}
              />
              <div className="setting-item emoji-favorites-setting">
                <label>
                  常用表情
                  <small>设置 Emoji 选择器顶部显示的常用表情，最多 24 个</small>
                </label>
                <div className="emoji-favorites-control">
                  <input
                    type="text"
                    value={localSettings.editor.favorite_emojis.join(' ')}
                    onChange={(event) => setLocalSettings({
                      ...localSettings,
                      editor: { ...localSettings.editor, favorite_emojis: parseEmojiList(event.target.value) },
                    })}
                    placeholder="😀 👍 ❤️ 🎉 ✅"
                    aria-label="常用表情列表"
                  />
                  <div className="emoji-favorites-preview" aria-label="常用表情预览">
                    {localSettings.editor.favorite_emojis.map((emoji) => <span key={emoji}>{emoji}</span>)}
                  </div>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'image' && (
            <div className="settings-section">
              <div className="setting-item">
                <label>图床服务</label>
                <SettingsSelect
                  ariaLabel="图床服务"
                  value={localSettings.image_hosting.active_service}
                  options={IMAGE_SERVICE_OPTIONS}
                  onChange={(service) =>
                    setLocalSettings({
                      ...localSettings,
                      image_hosting: { ...localSettings.image_hosting, active_service: service },
                    })
                  }
                />
              </div>

              {localSettings.image_hosting.active_service === 'cloudinary' && (
                <>
                  <div className="setting-item">
                    <label>云名称</label>
                    <input
                      type="text"
                      value={localSettings.image_hosting.cloudinary.cloud_name}
                      onChange={(e) =>
                        setLocalSettings({
                          ...localSettings,
                          image_hosting: {
                            ...localSettings.image_hosting,
                            cloudinary: { ...localSettings.image_hosting.cloudinary, cloud_name: e.target.value },
                          },
                        })
                      }
                    />
                  </div>
                  <div className="setting-item">
                    <label>API Key</label>
                    <input
                      type="password"
                      value={localSettings.image_hosting.cloudinary.api_key}
                      onChange={(e) =>
                        setLocalSettings({
                          ...localSettings,
                          image_hosting: {
                            ...localSettings.image_hosting,
                            cloudinary: { ...localSettings.image_hosting.cloudinary, api_key: e.target.value },
                          },
                        })
                      }
                    />
                  </div>
                  <div className="setting-item">
                    <label>API 密钥</label>
                    <input
                      type="password"
                      value={localSettings.image_hosting.cloudinary.api_secret}
                      onChange={(e) =>
                        setLocalSettings({
                          ...localSettings,
                          image_hosting: {
                            ...localSettings.image_hosting,
                            cloudinary: { ...localSettings.image_hosting.cloudinary, api_secret: e.target.value },
                          },
                        })
                      }
                    />
                  </div>
                  <div className="setting-item">
                    <label>上传文件夹</label>
                    <input
                      type="text"
                      placeholder="例如: blog/images"
                      value={localSettings.image_hosting.cloudinary.upload_folder || ''}
                      onChange={(e) =>
                        setLocalSettings({
                          ...localSettings,
                          image_hosting: {
                            ...localSettings.image_hosting,
                            cloudinary: { ...localSettings.image_hosting.cloudinary, upload_folder: e.target.value },
                          },
                        })
                      }
                    />
                  </div>
                </>
              )}

              {localSettings.image_hosting.active_service === 'picgo' && (
                <div className="setting-item">
                  <label>PicGo服务器地址</label>
                  <input
                    type="text"
                    value={localSettings.image_hosting.picgo.server_url}
                    onChange={(e) =>
                      setLocalSettings({
                        ...localSettings,
                        image_hosting: {
                          ...localSettings.image_hosting,
                          picgo: { ...localSettings.image_hosting.picgo, server_url: e.target.value },
                        },
                      })
                    }
                  />
                </div>
              )}

              {localSettings.image_hosting.active_service === 's3' && (
                <>
                  <div className="setting-item">
                    <label>服务商</label>
                    <SettingsSelect
                      ariaLabel="S3 服务商"
                      value={localSettings.image_hosting.s3.provider}
                      options={s3Providers}
                      onChange={(provider) =>
                        setLocalSettings({
                          ...localSettings,
                          image_hosting: {
                            ...localSettings.image_hosting,
                            s3: { ...localSettings.image_hosting.s3, provider },
                          },
                        })
                      }
                    />
                  </div>
                  <div className="setting-item">
                    <label>服务端点</label>
                    <input
                      type="text"
                      placeholder="例如: oss-cn-hangzhou.aliyuncs.com"
                      value={localSettings.image_hosting.s3.endpoint}
                      onChange={(e) =>
                        setLocalSettings({
                          ...localSettings,
                          image_hosting: {
                            ...localSettings.image_hosting,
                            s3: { ...localSettings.image_hosting.s3, endpoint: e.target.value },
                          },
                        })
                      }
                    />
                  </div>
                  <div className="setting-item">
                    <label>存储桶名称</label>
                    <input
                      type="text"
                      value={localSettings.image_hosting.s3.bucket}
                      onChange={(e) =>
                        setLocalSettings({
                          ...localSettings,
                          image_hosting: {
                            ...localSettings.image_hosting,
                            s3: { ...localSettings.image_hosting.s3, bucket: e.target.value },
                          },
                        })
                      }
                    />
                  </div>
                  <div className="setting-item">
                    <label>地域</label>
                    <input
                      type="text"
                      placeholder="例如: cn-hangzhou"
                      value={localSettings.image_hosting.s3.region}
                      onChange={(e) =>
                        setLocalSettings({
                          ...localSettings,
                          image_hosting: {
                            ...localSettings.image_hosting,
                            s3: { ...localSettings.image_hosting.s3, region: e.target.value },
                          },
                        })
                      }
                    />
                  </div>
                  <div className="setting-item">
                    <label>访问密钥 ID</label>
                    <input
                      type="password"
                      value={localSettings.image_hosting.s3.access_key}
                      onChange={(e) =>
                        setLocalSettings({
                          ...localSettings,
                          image_hosting: {
                            ...localSettings.image_hosting,
                            s3: { ...localSettings.image_hosting.s3, access_key: e.target.value },
                          },
                        })
                      }
                    />
                  </div>
                  <div className="setting-item">
                    <label>访问密钥</label>
                    <input
                      type="password"
                      value={localSettings.image_hosting.s3.secret_key}
                      onChange={(e) =>
                        setLocalSettings({
                          ...localSettings,
                          image_hosting: {
                            ...localSettings.image_hosting,
                            s3: { ...localSettings.image_hosting.s3, secret_key: e.target.value },
                          },
                        })
                      }
                    />
                  </div>
                  <div className="setting-item">
                    <label>自定义路径</label>
                    <input
                      type="text"
                      placeholder="例如: blog/images"
                      value={localSettings.image_hosting.s3.custom_path || ''}
                      onChange={(e) =>
                        setLocalSettings({
                          ...localSettings,
                          image_hosting: {
                            ...localSettings.image_hosting,
                            s3: { ...localSettings.image_hosting.s3, custom_path: e.target.value },
                          },
                        })
                      }
                    />
                  </div>
                  <SettingToggle
                    label="使用 HTTPS"
                    description="通过加密连接访问 S3 图床服务"
                    checked={localSettings.image_hosting.s3.use_ssl}
                    onChange={(checked) => setLocalSettings({
                      ...localSettings,
                      image_hosting: {
                        ...localSettings.image_hosting,
                        s3: { ...localSettings.image_hosting.s3, use_ssl: checked },
                      },
                    })}
                  />
                </>
              )}

              {localSettings.image_hosting.active_service === 'local' && (
                <>
                  <div className="setting-item">
                    <label>保存目录</label>
                    <input
                      type="text"
                      value={localSettings.image_hosting.local.save_directory}
                      onChange={(e) =>
                        setLocalSettings({
                          ...localSettings,
                          image_hosting: {
                            ...localSettings.image_hosting,
                            local: { ...localSettings.image_hosting.local, save_directory: e.target.value },
                          },
                        })
                      }
                    />
                  </div>
                  <div className="setting-item">
                    <label>命名规则</label>
                    <SettingsSelect
                      ariaLabel="命名规则"
                      value={localSettings.image_hosting.local.naming_rule}
                      options={IMAGE_NAMING_RULE_OPTIONS}
                      onChange={(rule) =>
                        setLocalSettings({
                          ...localSettings,
                          image_hosting: {
                            ...localSettings.image_hosting,
                            local: { ...localSettings.image_hosting.local, naming_rule: rule },
                          },
                        })
                      }
                    />
                  </div>
                </>
              )}
            </div>
          )}

          {activeTab === 'export' && (
            <div className="settings-section">
              <div className="setting-item">
                <label>PDF边距 (mm)</label>
                <input
                  type="number"
                  min="0"
                  max="50"
                  value={localSettings.export.pdf_margin}
                  onChange={(e) => {
                    const parsed = parseFloat(e.target.value);
                    if (!Number.isFinite(parsed)) return;
                    const clamped = Math.min(50, Math.max(0, parsed));
                    setLocalSettings(prev => ({
                      ...prev,
                      export: { ...prev.export, pdf_margin: clamped },
                    }));
                  }}
                />
              </div>
              <div className="setting-item">
                <label>HTML模板</label>
                <SettingsSelect
                  ariaLabel="HTML 模板"
                  value={localSettings.export.html_template}
                  options={HTML_TEMPLATE_OPTIONS}
                  onChange={(template) =>
                    setLocalSettings({
                      ...localSettings,
                      export: { ...localSettings.export, html_template: template },
                    })
                  }
                />
              </div>
              <SettingToggle
                label="HTML / PDF 导出使用当前主题"
                description="开启后导出文档跟随当前亮/暗主题与自定义配色；关闭时保持默认浅色打印样式"
                checked={Boolean(localSettings.export.use_current_theme)}
                onChange={(checked) =>
                  setLocalSettings({
                    ...localSettings,
                    export: { ...localSettings.export, use_current_theme: checked },
                  })
                }
              />
            </div>
          )}

          {activeTab === 'ai' && (
            <div className="settings-section">
              <SettingToggle
                label="启用本地 Agent（Beta）"
                description="调用本机 Claude Code、Codex、OpenCode 或 Pi，在隔离 Git worktree 中执行任务"
                checked={localSettings.agent.enabled}
                onChange={(checked) => setLocalSettings({
                  ...localSettings,
                  agent: { ...localSettings.agent, enabled: checked },
                })}
              />
              {localSettings.agent.enabled && (
                <div className="agent-settings-block">
                  <div className="setting-item">
                    <label>默认 Agent</label>
                    <SettingsSelect
                      ariaLabel="默认 Agent"
                      value={localSettings.agent.backend}
                      options={AGENT_BACKEND_OPTIONS.filter((option) => localSettings.agent.backends[option.value as AgentBackendId]?.enabled !== false)}
                      onChange={(backend) => setLocalSettings({
                        ...localSettings,
                        agent: { ...localSettings.agent, backend: backend as AgentBackendId },
                      })}
                    />
                  </div>
                  {(Object.keys(localSettings.agent.backends) as AgentBackendId[]).map((backendId) => {
                    const config = localSettings.agent.backends[backendId];
                    const backendEnabled = config.enabled !== false;
                    const status = agentStatuses.find((item) => item.id === backendId);
                    const label = AGENT_BACKEND_OPTIONS.find((option) => option.value === backendId)?.label ?? backendId;
                    const updateConfig = (patch: Partial<typeof config>) => setLocalSettings({
                      ...localSettings,
                      agent: { ...localSettings.agent, backends: { ...localSettings.agent.backends, [backendId]: { ...config, ...patch } } },
                    });
                    return (
                      <section className={`agent-backend-settings${backendEnabled ? '' : ' agent-backend-off'}`} key={backendId}>
                        <header>
                          <strong>{label}</strong>
                          <span className={status?.compatible ? 'ready' : ''}>{status ? (status.compatible ? status.version || '可用' : status.diagnostic) : '尚未检测'}</span>
                          <button
                            type="button"
                            role="switch"
                            aria-checked={backendEnabled}
                            aria-label={`${backendEnabled ? '停用' : '启用'} ${label}`}
                            className={`settings-switch${backendEnabled ? ' is-on' : ''}`}
                            title={backendEnabled ? '停用该 Agent' : '启用该 Agent'}
                            onClick={() => updateConfig({ enabled: !backendEnabled })}
                          >
                            <span className="settings-switch-thumb" />
                          </button>
                        </header>
                        <div className="setting-item">
                          <label>可执行文件</label>
                          <input
                            type="text"
                            value={config.executable_path}
                            disabled={!backendEnabled}
                            onChange={(event) => updateConfig({ executable_path: event.target.value })}
                            placeholder={backendId === 'codex' ? '留空则优先使用官方编辑器扩展或 PATH 中的 codex' : `留空则从 PATH 自动查找 ${backendId === 'claude_code' ? 'claude' : backendId}`}
                          />
                        </div>
                        <div className="agent-backend-options">
                          <div className="setting-item"><label>模型覆盖</label><input type="text" value={config.model} disabled={!backendEnabled} onChange={(event) => updateConfig({ model: event.target.value })} placeholder="使用 CLI 默认模型" /></div>
                          {/* Pi 没有 agent/profile 概念，DeepSeek Harness 用 overlay 覆盖模型，均隐藏该项。 */}
                          {backendId !== 'pi' && backendId !== 'dsh' && (
                            <div className="setting-item"><label>{backendId === 'claude_code' ? 'Agent' : backendId === 'codex' ? 'Profile' : 'Agent 模式'}</label><input type="text" value={config.profile} disabled={!backendEnabled} onChange={(event) => updateConfig({ profile: event.target.value })} placeholder="使用 CLI 默认配置" /></div>
                          )}
                          {backendId !== 'opencode' && (
                            <div className="setting-item">
                              <label>推理强度</label>
                              <SettingsSelect
                                ariaLabel="推理强度"
                                value={config.reasoning_effort}
                                disabled={!backendEnabled}
                                options={backendId === 'claude_code' ? [...REASONING_EFFORT_OPTIONS, { value: 'max', label: '最大' }] : REASONING_EFFORT_OPTIONS}
                                onChange={(effort) => updateConfig({ reasoning_effort: effort })}
                              />
                            </div>
                          )}
                        </div>
                      </section>
                    );
                  })}
                  <button
                    className="secondary-btn agent-detect-button"
                    disabled={detectingAgents || !isTauriRuntime()}
                    onClick={async () => {
                      setDetectingAgents(true);
                      try {
                        const overrides = Object.fromEntries(Object.entries(localSettings.agent.backends).map(([id, config]) => [id, config.executable_path]));
                        setAgentStatuses(await invoke<AgentBackendStatus[]>('agent_detect_backends', { overrides }));
                      } finally {
                        setDetectingAgents(false);
                      }
                    }}
                  >
                    {detectingAgents ? '检测中…' : '检测本机 Agent'}
                  </button>
                </div>
              )}
              <div className="settings-subsection-divider" />
              <SettingToggle
                label="启用 AI 助手"
                description="开启对话、改写、校对与智能伴写能力"
                checked={localSettings.ai.enabled}
                onChange={(checked) => setLocalSettings({
                  ...localSettings,
                  ai: { ...localSettings.ai, enabled: checked },
                })}
              />
              {(localSettings.ai.enabled || localSettings.agent.enabled) && (
                <>
                  <SettingToggle
                    label="使用 AI 校对"
                    description="开启后「校对」调用 AI 模型检查文字；关闭后改用内置 Markdown 校对（未闭合围栏、反向链接、跳级标题、断开的锚点等正确性问题）"
                    checked={localSettings.ai.proofread_with_ai !== false}
                    onChange={(checked) => setLocalSettings({
                      ...localSettings,
                      ai: { ...localSettings.ai, proofread_with_ai: checked },
                    })}
                  />
                  <div className="setting-item">
                    <label>AI服务商</label>
                    <SettingsSelect
                      value={localSettings.ai.provider}
                      options={AI_PROVIDER_OPTIONS}
                      ariaLabel="AI 服务商"
                      searchPlaceholder="搜索服务商…"
                      onChange={(newProvider) => {
                        const oldProvider = localSettings.ai.provider;

                        // 先保存当前服务商的 API KEY
                        const keys = { ...parseProviderKeys(), [oldProvider]: localSettings.ai.api_key };

                        const definition = AI_PROVIDER_DEFINITIONS.find((item) => item.id === newProvider) || AI_PROVIDER_DEFINITIONS[AI_PROVIDER_DEFINITIONS.length - 1];
                        const profiles = parseProviderProfiles();
                        profiles[oldProvider] = {
                          api_key: localSettings.ai.api_key,
                          api_endpoint: localSettings.ai.api_endpoint,
                          model: localSettings.ai.model,
                          models: profiles[oldProvider]?.models,
                        };
                        const nextProfile = profiles[newProvider] || {
                          api_key: keys[newProvider] || '',
                          api_endpoint: definition.endpoint,
                          model: definition.model,
                        };
                        profiles[newProvider] = nextProfile;
                        // 取出该服务商之前保存的 KEY（如有）
                        setLocalSettings({
                          ...localSettings,
                          ai: {
                            ...localSettings.ai,
                            provider: newProvider as AIProviderId,
                            api_key: nextProfile.api_key,
                            api_endpoint: nextProfile.api_endpoint,
                            model: nextProfile.model,
                            provider_api_keys: JSON.stringify(keys),
                            provider_profiles: JSON.stringify(profiles),
                          },
                        });
                        setModels([]);
                        setFetchError('');
                      }}
                    />
                  </div>

                  <div className="setting-item">
                    <label>API密钥</label>
                    <div className="input-with-toggle">
                      <input
                        type={apiKeyVisible ? 'text' : 'password'}
                        value={localSettings.ai.api_key}
                        onChange={(e) => {
                          const newKey = e.target.value;
                          const keys = { ...parseProviderKeys(), [localSettings.ai.provider]: newKey };
                          setLocalSettings({
                            ...localSettings,
                            ai: {
                              ...localSettings.ai,
                              api_key: newKey,
                              provider_api_keys: JSON.stringify(keys),
                            },
                          });
                        }}
                        placeholder={providerNeedsKey(localSettings.ai.provider) ? 'sk-...' : '本地 Ollama 无需 API 密钥'}
                      />
                      {providerNeedsKey(localSettings.ai.provider) && (
                        <button
                          type="button"
                          className="toggle-visibility-btn"
                          aria-label="从环境变量导入 API 密钥"
                          onClick={async () => {
                            const requestedProvider = localSettings.ai.provider;
                            try {
                              const result = await invoke<{ api_key: string; var_name: string } | null>('read_ai_env_key', { provider: requestedProvider });
                              if (result?.api_key) {
                                setLocalSettings(prev => {
                                  if (prev.ai.provider !== requestedProvider) return prev;
                                  let prevKeys: Record<string, string>;
                                  try { prevKeys = JSON.parse(prev.ai.provider_api_keys || '{}'); } catch { prevKeys = {}; }
                                  const keys = { ...prevKeys, [requestedProvider]: result.api_key };
                                  return {
                                    ...prev,
                                    ai: {
                                      ...prev.ai,
                                      api_key: result.api_key,
                                      provider_api_keys: JSON.stringify(keys),
                                    },
                                  };
                                });
                                setEnvKeyInfo(`已从环境变量 ${result.var_name} 导入密钥`);
                              } else {
                                setEnvKeyInfo('未检测到与当前服务商匹配的环境变量密钥');
                              }
                            } catch (error) {
                              setEnvKeyInfo(`读取环境变量失败: ${String(error)}`);
                            }
                          }}
                          title="从系统环境变量导入 API 密钥"
                        >
                          ⤓
                        </button>
                      )}
                      <button
                        className="toggle-visibility-btn"
                        onClick={() => setApiKeyVisible(!apiKeyVisible)}
                        title={apiKeyVisible ? '隐藏' : '显示'}
                      >
                        {apiKeyVisible ? '🙈' : '👁'}
                      </button>
                    </div>
                    {envKeyInfo && <div className="fetch-error">{envKeyInfo}</div>}
                  </div>

                  <div className="setting-item">
                    <label>API端点</label>
                    <input
                      type="text"
                      value={localSettings.ai.api_endpoint}
                      onChange={(e) =>
                        setLocalSettings({
                          ...localSettings,
                          ai: { ...localSettings.ai, api_endpoint: e.target.value },
                        })
                      }
                      placeholder="https://api.openai.com/v1"
                    />
                  </div>

                  <div className="setting-item">
                    <label>模型</label>
                    <div className="model-select-row">
                      <SettingsSelect
                        className="model-select"
                        ariaLabel="模型"
                        searchPlaceholder="搜索模型…"
                        placeholder="请输入模型名称"
                        value={localSettings.ai.model}
                        options={(models.length > 0 ? models : [localSettings.ai.model]).filter(Boolean).map((m) => ({ value: m, label: m }))}
                        onChange={(model) =>
                          setLocalSettings({
                            ...localSettings,
                            ai: { ...localSettings.ai, model },
                          })
                        }
                      />
                      <button
                        className="fetch-models-btn"
                        onClick={async () => {
                          if (!localSettings.ai.api_key && providerNeedsKey(localSettings.ai.provider)) {
                            setFetchError('请先填写 API 密钥');
                            return;
                          }
                          const requestedProvider = localSettings.ai.provider;
                          setFetchingModels(true);
                          setFetchError('');
                          try {
                            const result = await fetchModelsFromApi(
                              localSettings.ai.api_key,
                              localSettings.ai.api_endpoint,
                              requestedProvider,
                            );
                            setModels(result);
                            if (result.length > 0) {
                              setLocalSettings(prev => (
                                prev.ai.provider === requestedProvider
                                  ? { ...prev, ai: { ...prev.ai, model: result[0] } }
                                  : prev
                              ));
                            }
                          } catch (err: unknown) {
                            setFetchError(String(err));
                          } finally {
                            setFetchingModels(false);
                          }
                        }}
                        disabled={fetchingModels}
                      >
                        {fetchingModels ? '获取中...' : '获取模型列表'}
                      </button>
                    </div>
                    {fetchError && <div className="fetch-error">{fetchError}</div>}
                  </div>

                  <div className="setting-item">
                    <label>温度 (0-1)</label>
                    <input
                      type="number"
                      min="0"
                      max="1"
                      step="0.1"
                      value={localSettings.ai.temperature}
                      onChange={(e) => {
                        const parsed = parseFloat(e.target.value);
                        if (!Number.isFinite(parsed)) return;
                        const clamped = Math.min(1, Math.max(0, parsed));
                        setLocalSettings(prev => ({
                          ...prev,
                          ai: { ...prev.ai, temperature: clamped },
                        }));
                      }}
                    />
                  </div>
                  <SettingToggle
                    label="自动伴写建议"
                    description="输入停顿后自动生成可选择的续写建议"
                    checked={localSettings.ai.auto_suggest}
                    onChange={(checked) => setLocalSettings({
                      ...localSettings,
                      ai: { ...localSettings.ai, auto_suggest: checked, auto_suggest_user_set: true },
                    })}
                  />
                  {localSettings.ai.auto_suggest && (
                    <div className="setting-item">
                      <label>建议延迟 (ms)</label>
                      <input
                        type="number"
                        min="500"
                        max="10000"
                        step="100"
                        value={localSettings.ai.suggest_delay}
                        onChange={(e) => {
                          const parsed = parseInt(e.target.value, 10);
                          if (!Number.isFinite(parsed)) return;
                          const clamped = Math.min(10000, Math.max(500, parsed));
                          setLocalSettings(prev => ({
                            ...prev,
                            ai: { ...prev.ai, suggest_delay: clamped },
                          }));
                        }}
                      />
                    </div>
                  )}
                  <div className="setting-item">
                    <label>写作风格</label>
                    <SettingsSelect
                      ariaLabel="写作风格"
                      value={localSettings.ai.writing_style}
                      options={WRITING_STYLE_OPTIONS}
                      onChange={(style) =>
                        setLocalSettings({
                          ...localSettings,
                          ai: { ...localSettings.ai, writing_style: style as 'formal' | 'casual' | 'academic' | 'creative' | 'custom' },
                        })
                      }
                    />
                  </div>
                  {localSettings.ai.writing_style === 'custom' && (
                    <div className="setting-item">
                      <label>自定义风格提示</label>
                      <input
                        type="text"
                        value={localSettings.ai.custom_style_prompt}
                        onChange={(e) =>
                          setLocalSettings({
                            ...localSettings,
                            ai: { ...localSettings.ai, custom_style_prompt: e.target.value },
                          })
                        }
                        placeholder="例如：请以幽默风趣的方式..."
                      />
                    </div>
                  )}
                </>
              )}
              {/* 校对 / 伴写的执行引擎：无论 AI 助手是否启用都可选择，
                  便于确认具体走 AI 助手 API 还是本机 AI Agent。 */}
              <SettingToggle
                label="AI 未配置时回退本地 AI Agent"
                description="AI 助手未启用或缺少 API 密钥时，相关功能自动改用本机 AI Agent；关闭后未配置即提示错误，不再调用本机 CLI"
                checked={localSettings.ai.agent_fallback_enabled !== false}
                onChange={(checked) => setLocalSettings({
                  ...localSettings,
                  ai: { ...localSettings.ai, agent_fallback_enabled: checked },
                })}
              />
              <SettingToggle
                label="校对通过本地 AI Agent"
                description="开启后「校对」交给本机 AI Agent（Pi / Claude Code 等）单次执行整篇；关闭后优先走 AI 助手 API，未配置 API 时自动回退本地 Agent"
                checked={localSettings.ai.proofread_use_agent === true}
                onChange={(checked) => setLocalSettings({
                  ...localSettings,
                  ai: { ...localSettings.ai, proofread_use_agent: checked },
                })}
              />
              <SettingToggle
                label="伴写通过本地 AI Agent"
                description="开启后 AI 伴写与续写交给本机 AI Agent 执行；关闭后优先走 AI 助手 API，未配置 API 时自动回退本地 Agent"
                checked={localSettings.ai.companion_use_agent === true}
                onChange={(checked) => setLocalSettings({
                  ...localSettings,
                  ai: { ...localSettings.ai, companion_use_agent: checked },
                })}
              />
            </div>
          )}

          {activeTab === 'workflow' && (
            <div className="settings-section">
              <SettingToggle
                label="在预览中渲染工作流图"
                description="Markdown 代码块与 .github/workflows 下的 YAML 会渲染为 job 依赖图；关闭后按普通 YAML 文本显示"
                checked={localSettings.workflow?.render_in_preview !== false}
                onChange={(checked) => setLocalSettings({
                  ...localSettings,
                  workflow: {
                    render_in_preview: checked,
                    preserve_format: localSettings.workflow?.preserve_format !== false,
                  },
                })}
              />
              <SettingToggle
                label="保存时保留 YAML 格式"
                description="结构化编辑写回时保留注释、锚点与原有缩进；关闭后输出规范化 YAML（会丢失注释）"
                checked={localSettings.workflow?.preserve_format !== false}
                onChange={(checked) => setLocalSettings({
                  ...localSettings,
                  workflow: {
                    render_in_preview: localSettings.workflow?.render_in_preview !== false,
                    preserve_format: checked,
                  },
                })}
              />
              <div className="setting-item">
                <label>
                  诊断与导出
                  <small>
                    查看器在本地解析工作流并给出 GHA-* 诊断，不执行工作流、不联网；依赖图可导出为 Mermaid、SVG，
                    也支持在右侧面板中修改 job / step 字段后写回编辑器。
                  </small>
                </label>
              </div>
            </div>
          )}

          {activeTab === 'converter' && (
            <div className="settings-section converter-settings">
              <div className="setting-item">
                <label>转换模块状态</label>
                <small>
                  {converterStatus?.state === 'ready' && `已安装 ${converterStatus.installed_version ?? ''}`}
                  {converterStatus?.state === 'update_available' && `可更新：${converterStatus.installed_version} → ${converterStatus.available_version}`}
                  {converterStatus?.state === 'missing' && '尚未安装，首次转换前需要下载对应平台模块'}
                  {converterStatus?.state === 'corrupt' && '模块校验失败，请重新安装'}
                  {converterStatus?.state === 'incompatible' && '当前平台或模块协议不受支持'}
                  {converterStatus?.state === 'error' && '无法读取模块状态'}
                  {!converterStatus && (converterBusy ? '正在读取模块状态…' : '尚未读取模块状态')}
                </small>
              </div>

              <div className="setting-item">
                <label>平台与空间</label>
                <small>
                  {converterStatus
                    ? `${converterStatus.target} · ${
                      converterStatus.installed_size
                        ? `已占用 ${formatModuleSize(converterStatus.installed_size)}`
                        : converterStatus.download_size
                          ? `需下载 ${formatModuleSize(converterStatus.download_size)}`
                          : '未安装'
                    }`
                    : '—'}
                </small>
              </div>

              {converterStatus?.supported_formats.length ? (
                <div className="setting-item">
                  <label>支持格式</label>
                  <small>{converterStatus.supported_formats.map((format) => format.toUpperCase()).join('、')}</small>
                </div>
              ) : null}

              {converterStatus?.unsigned_windows_module && (
                <div className="setting-item converter-signing-notice">
                  <label>Windows 模块签名</label>
                  <small>当前模块未进行 Authenticode/SignPath 代码签名；安装时仍会强制验证发布清单签名和 SHA-256。</small>
                </div>
              )}

              {converterStatus?.message && <div className="setting-item"><small>{converterStatus.message}</small></div>}
              {converterNotice && <div className="setting-item converter-error"><small>{converterNotice}</small></div>}

              <div className="converter-actions">
                <button
                  className="secondary-btn"
                  disabled={converterBusy || !isTauriRuntime()}
                  onClick={async () => {
                    setConverterBusy(true);
                    setConverterNotice('');
                    try {
                      // 先检查更新（预热 HTTPS 连接），再执行安装
                      try { await invoke('check_converter_module_update'); } catch { /* 预热失败不影响安装 */ }
                      await invoke('install_converter_module');
                      await refreshConverterStatus();
                    } catch (error) {
                      setConverterNotice(String(error));
                    } finally {
                      setConverterBusy(false);
                    }
                  }}
                >
                  {converterBusy
                    ? '处理中…'
                    : converterStatus?.state === 'ready'
                      ? '重新安装'
                      : converterStatus?.state === 'update_available'
                        ? '更新模块'
                        : '在线安装'}
                </button>
                <button
                  className="secondary-btn"
                  disabled={converterBusy || !isTauriRuntime()}
                  onClick={async () => {
                    const selected = await open({
                      multiple: false,
                      filters: [{ name: 'Zeditor AnyDoc 转换模块', extensions: ['zip'] }],
                    });
                    if (typeof selected !== 'string') return;
                    setConverterBusy(true);
                    setConverterNotice('');
                    try {
                      await invoke('import_converter_module', { path: selected });
                      await refreshConverterStatus();
                    } catch (error) {
                      setConverterNotice(String(error));
                    } finally {
                      setConverterBusy(false);
                    }
                  }}
                >
                  导入离线包
                </button>
                <button
                  className="secondary-btn converter-remove-button"
                  disabled={converterBusy || !converterStatus?.installed_version}
                  onClick={async () => {
                    const confirmed = await new Promise<boolean>((resolve) => {
                      useAppStore.getState().showConverterDialog({
                        kind: 'confirm',
                        title: '卸载文档转换模块',
                        description: '确定卸载本地文档转换模块吗？以后仍可重新安装或导入。',
                        confirmLabel: '确认卸载',
                        cancelLabel: '取消',
                        onConfirm: () => resolve(true),
                        onCancel: () => resolve(false),
                      });
                    });
                    if (!confirmed) return;
                    setConverterBusy(true);
                    try {
                      await invoke('uninstall_converter_module');
                      await refreshConverterStatus();
                    } catch (error) {
                      setConverterNotice(String(error));
                    } finally {
                      setConverterBusy(false);
                    }
                  }}
                >
                  卸载模块
                </button>
              </div>

              <details className="converter-advanced">
                <summary>高级设置</summary>
                <small>
                  开发调试时可在启动 Zeditor 前设置
                  <code> ANYDOC_CONVERTER_PATH </code>
                  为对应 Python 可执行文件路径。应用不会自动探测或安装 Python 依赖。
                </small>
              </details>
            </div>
          )}

          {activeTab === 'explorer' && (
            <div className="settings-section">
              <div className="setting-item">
                <label>历史记录保留天数</label>
                <small>设置资源管理器「近期记录」中文件/文件夹的保留时间</small>
                <input
                  type="number"
                  min="1"
                  max="365"
                  value={localSettings.explorer.history_retention_days}
                  onChange={(e) => {
                    const parsed = Number.parseInt(e.target.value, 10);
                    const next = Number.isFinite(parsed) ? Math.min(365, Math.max(1, parsed)) : 30;
                    setLocalSettings({
                      ...localSettings,
                      explorer: { ...localSettings.explorer, history_retention_days: next },
                    });
                  }}
                />
              </div>
              <SettingToggle
                label="自动刷新文件树"
                description="定时检测文件变更并自动刷新资源管理器"
                checked={localSettings.explorer.auto_refresh}
                onChange={(checked) => setLocalSettings({
                  ...localSettings,
                  explorer: { ...localSettings.explorer, auto_refresh: checked },
                })}
              />
              {localSettings.explorer.auto_refresh && (
                <div className="setting-item">
                  <label>刷新间隔（秒）</label>
                  <small>检测文件变更的频率，设为更短可更快响应外部变更</small>
                  <input
                    type="number"
                    min="1"
                    max="30"
                    value={localSettings.explorer.refresh_interval_seconds}
                    onChange={(e) => {
                      const parsed = Number.parseInt(e.target.value, 10);
                      const next = Number.isFinite(parsed) ? Math.min(30, Math.max(1, parsed)) : 5;
                      setLocalSettings({
                        ...localSettings,
                        explorer: { ...localSettings.explorer, refresh_interval_seconds: next },
                      });
                    }}
                  />
                </div>
              )}
            </div>
          )}

          {activeTab === 'mcp' && (
            <div className="settings-section">
              <SettingToggle
                label="启用 MCP 服务器"
                description="允许 AI 助手通过 MCP 协议读写文档；开关会立即启动或断开桥接"
                checked={localSettings.mcp.enabled}
                onChange={(checked) => applyMcpSetting({ enabled: checked })}
              />
              {localSettings.mcp.enabled && (
                <>
                  <SettingToggle
                    label="启动时自动运行"
                    description="Zeditor 打开时自动启动 MCP 桥接（仅监听本机，带随机令牌认证）"
                    checked={localSettings.mcp.auto_start}
                    onChange={(checked) => setLocalSettings({
                      ...localSettings,
                      mcp: { ...localSettings.mcp, auto_start: checked },
                    })}
                  />
                  <SettingToggle
                    label="自动批准编辑"
                    description="AI 助手的修改直接应用，不经「AI 修改建议」审阅。仅在信任助手时开启"
                    checked={localSettings.mcp.auto_approve}
                    onChange={(checked) => setLocalSettings({
                      ...localSettings,
                      mcp: { ...localSettings.mcp, auto_approve: checked },
                    })}
                  />
                  <McpIntegrationStatus />
                </>
              )}
            </div>
          )}

          {activeTab === 'web_search' && (
            <div className="settings-section">
              <SettingToggle
                label="启用网络搜索"
                description="允许 AI 对话在发送前检索并引用网络资料"
                checked={localSettings.web_search.enabled}
                onChange={(checked) => setLocalSettings({
                  ...localSettings,
                  web_search: { ...localSettings.web_search, enabled: checked },
                })}
              />

              {localSettings.web_search.enabled && (
                <>
                  <div className="setting-item">
                    <label>首选搜索服务</label>
                    <SettingsSelect
                      ariaLabel="首选搜索服务"
                      value={localSettings.web_search.provider}
                      options={SEARCH_PROVIDER_OPTIONS}
                      onChange={(provider) => setLocalSettings({
                        ...localSettings,
                        web_search: { ...localSettings.web_search, provider: provider as 'tavily' | 'searxng' },
                      })}
                    />
                  </div>

                  {localSettings.web_search.provider === 'tavily' ? (
                    <>
                      <div className="setting-item">
                        <label>Tavily API Key</label>
                        <input type="password" value={localSettings.web_search.tavily_api_key} onChange={(e) => setLocalSettings({ ...localSettings, web_search: { ...localSettings.web_search, tavily_api_key: e.target.value } })} placeholder="tvly-..." />
                      </div>
                      <div className="setting-item">
                        <label>搜索深度</label>
                        <SettingsSelect
                          ariaLabel="搜索深度"
                          value={localSettings.web_search.tavily_search_depth}
                          options={TAVILY_DEPTH_OPTIONS}
                          onChange={(depth) => setLocalSettings({ ...localSettings, web_search: { ...localSettings.web_search, tavily_search_depth: depth as 'basic' | 'advanced' | 'fast' | 'ultra-fast' } })}
                        />
                      </div>
                      <div className="setting-item">
                        <label>最大结果数</label>
                        <input type="number" min="1" max="20" value={localSettings.web_search.tavily_max_results} onChange={(e) => {
                          const parsed = parseInt(e.target.value, 10);
                          if (!Number.isFinite(parsed)) return;
                          setLocalSettings(prev => ({ ...prev, web_search: { ...prev.web_search, tavily_max_results: Math.min(20, Math.max(1, parsed)) } }));
                        }} />
                      </div>
                      <SettingToggle
                        label="请求摘要答案"
                        description="让 Tavily 同时返回基于搜索结果生成的摘要"
                        checked={localSettings.web_search.tavily_include_answer}
                        onChange={(checked) => setLocalSettings({
                          ...localSettings,
                          web_search: { ...localSettings.web_search, tavily_include_answer: checked },
                        })}
                      />
                    </>
                  ) : (
                    <>
                      <div className="setting-item">
                        <label>SearXNG API 地址</label>
                        <input type="url" value={localSettings.web_search.searxng_url} onChange={(e) => setLocalSettings({ ...localSettings, web_search: { ...localSettings.web_search, searxng_url: e.target.value } })} placeholder="http://localhost:8080" />
                      </div>
                      <div className="setting-item">
                        <label>SearXNG API Key（可选）</label>
                        <input type="password" value={localSettings.web_search.searxng_api_key} onChange={(e) => setLocalSettings({ ...localSettings, web_search: { ...localSettings.web_search, searxng_api_key: e.target.value } })} />
                      </div>
                      <div className="setting-item">
                        <label>语言</label>
                        <input type="text" value={localSettings.web_search.searxng_language} onChange={(e) => setLocalSettings({ ...localSettings, web_search: { ...localSettings.web_search, searxng_language: e.target.value } })} placeholder="auto / zh-CN / en" />
                      </div>
                      <div className="setting-item">
                        <label>分类</label>
                        <input type="text" value={localSettings.web_search.searxng_categories} onChange={(e) => setLocalSettings({ ...localSettings, web_search: { ...localSettings.web_search, searxng_categories: e.target.value } })} placeholder="general" />
                      </div>
                      <div className="setting-item">
                        <label>安全搜索</label>
                        <SettingsSelect
                          ariaLabel="安全搜索"
                          value={String(localSettings.web_search.searxng_safesearch)}
                          options={SAFE_SEARCH_OPTIONS}
                          onChange={(value) => setLocalSettings({ ...localSettings, web_search: { ...localSettings.web_search, searxng_safesearch: Number(value) } })}
                        />
                      </div>
                      <div className="setting-item">
                        <label>时间范围</label>
                        <SettingsSelect
                          ariaLabel="时间范围"
                          value={localSettings.web_search.searxng_time_range}
                          options={SEARCH_TIME_RANGE_OPTIONS}
                          onChange={(range) => setLocalSettings({ ...localSettings, web_search: { ...localSettings.web_search, searxng_time_range: range } })}
                        />
                      </div>
                      <div className="setting-item">
                        <label>最大结果数</label>
                        <input type="number" min="1" max="20" value={localSettings.web_search.searxng_max_results} onChange={(e) => {
                          const parsed = parseInt(e.target.value, 10);
                          if (!Number.isFinite(parsed)) return;
                          setLocalSettings(prev => ({ ...prev, web_search: { ...prev.web_search, searxng_max_results: Math.min(20, Math.max(1, parsed)) } }));
                        }} />
                      </div>
                    </>
                  )}
                </>
              )}
            </div>
          )}

          {activeTab === 'keybindings' && <KeybindingsSettings />}
          {activeTab === 'project_context' && <ProjectContextPanel />}
          {activeTab === 'extensions' && <SafePluginsPanel />}
          {activeTab === 'knowledge' && <KnowledgeSettingsPanel />}
          {activeTab === 'file_associations' && <FileAssociationSettings />}

          {activeTab === 'cloud' && (
            <div className="settings-section">
              <div className="settings-section-title">WebDAV</div>
              <WebDavSettings
                value={localSettings.webdav}
                onChange={(webdav) => setLocalSettings({ ...localSettings, webdav })}
                onBrowseHistory={() => setWebdavHistoryOpen(true)}
              />
              <div className="settings-section-divider" />
              <div className="settings-section-title">S3 对象存储</div>
              <S3Settings
                value={localSettings.s3}
                onChange={(s3) => setLocalSettings({ ...localSettings, s3 })}
                onBrowseHistory={() => setS3HistoryOpen(true)}
              />
            </div>
          )}
        </div>

        <div className="settings-footer">
          <button className="cancel-btn" onClick={handleCancel}>
            取消
          </button>
          <button className="save-btn" onClick={handleSave}>
            保存
          </button>
        </div>
        <WebDavHistoryDialog
          open={webdavHistoryOpen}
          mode="global"
          settings={localSettings.webdav}
          onClose={() => setWebdavHistoryOpen(false)}
        />
        <WebDavHistoryDialog
          open={s3HistoryOpen}
          mode="global"
          provider="s3"
          settings={localSettings.s3}
          onClose={() => setS3HistoryOpen(false)}
        />
        </section>
      </div>
    </div>
  );
}
