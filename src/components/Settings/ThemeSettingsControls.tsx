import { useState } from 'react';
import type { ThemeSettingDefinition } from '../../themes/schema';

// 主题设置辅助组件（设置 → 外观 → 主题）。
//
// ThemeWorkbenchPreview：工作台缩略预览。结构是静态示意，但全部颜色消费实时
//   主题 token（var(--token)）——applyThemeToDocument 把有效 token（含未保存覆盖）
//   注入 :root，因此预览随主题切换与配色改动即时联动，无需单独传色板。
// ThemeTokenRow：单个 token 控制行 = 颜色选择器 + HEX 文本输入 + 当前值。
//   HEX 输入支持手输（#rgb / #rrggbb），Enter / 失焦提交，Esc 撤销，非法值回退。

function normalizeHex(value: string): string | null {
  const s = value.trim();
  if (!/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(s)) return null;
  const full = s.length === 4
    ? `#${s.slice(1).split('').map((c) => c + c).join('')}`
    : s;
  return full.toLowerCase();
}

// input[type=color] 只接受 #rrggbb；非 hex token 回退中性灰（仅防御，暴露项均为 hex）。
function colorInputValue(value: string): string {
  return normalizeHex(value) ?? '#808080';
}

export function ThemeTokenRow({ setting, value, onChange }: {
  setting: ThemeSettingDefinition;
  value: string;
  onChange: (value: string) => void;
}) {
  // draft 非 null 表示用户正在手输 HEX；null 时跟随外部 value（取色器 / 恢复默认 / 切换主题）。
  const [draft, setDraft] = useState<string | null>(null);
  const shown = draft ?? value;
  const commit = () => {
    if (draft === null) return;
    const normalized = normalizeHex(draft);
    setDraft(null);
    if (normalized) onChange(normalized);
  };
  return (
    <div className="theme-token-row">
      <label htmlFor={`theme-token-${setting.id}`}>{setting.label}</label>
      <input
        id={`theme-token-${setting.id}`}
        type="color"
        value={colorInputValue(value)}
        aria-label={`${setting.label}颜色选择器`}
        onChange={(event) => onChange(event.target.value)}
      />
      <input
        className="theme-token-hex"
        type="text"
        value={shown}
        spellCheck={false}
        autoComplete="off"
        aria-label={`${setting.label}HEX 值`}
        onFocus={() => setDraft(value)}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') { event.preventDefault(); commit(); }
          if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setDraft(null); }
        }}
      />
      <code className="theme-token-value">{value}</code>
    </div>
  );
}

export function ThemeWorkbenchPreview() {
  return (
    <div className="theme-workbench-preview" role="img" aria-label="工作台缩略预览：标题栏、工具栏、资源管理器、标签页、编辑区、预览区、状态栏">
      <div className="twp-titlebar">
        <span className="twp-traffic"><i /><i /><i /></span>
        <span className="twp-titlebar-text">Zeditor — 写作计划.md</span>
      </div>
      <div className="twp-body">
        <div className="twp-explorer">
          <div className="twp-explorer-title">资源管理器</div>
          <div className="twp-tree-item twp-active">写作计划.md</div>
          <div className="twp-tree-item">会议记录</div>
          <div className="twp-tree-item">参考资料</div>
        </div>
        <div className="twp-main">
          <div className="twp-toolbar">
            <span className="twp-tool twp-active" title="加粗" />
            <span className="twp-tool" title="斜体" />
            <span className="twp-tool" title="删除线" />
            <span className="twp-sep" />
            <span className="twp-tool" title="插入" />
            <span className="twp-tool" title="表格" />
          </div>
          <div className="twp-tabs">
            <span className="twp-tab twp-active">写作计划.md</span>
            <span className="twp-tab">未命名-1</span>
          </div>
          <div className="twp-content">
            <div className="twp-pane twp-editor-pane">
              <div className="twp-md-h1">写作标题</div>
              <div className="twp-line twp-w80" />
              <div className="twp-line twp-w60" />
              <div className="twp-code">
                <span className="twp-kw">const</span> <span className="twp-fn">answer</span> <span className="twp-op">=</span> <span className="twp-str">'42'</span>;
              </div>
              <div className="twp-line twp-w70" />
            </div>
            <div className="twp-pane twp-preview-pane">
              <div className="twp-md-h1">写作标题</div>
              <div className="twp-preview-text">正文文字，<span className="twp-link">链接</span>与强调。</div>
              <div className="twp-quote">引用内容</div>
            </div>
          </div>
          <div className="twp-controls">
            <span className="twp-button twp-primary">保存</span>
            <span className="twp-button">取消</span>
            <span className="twp-input">搜索或跳转到…</span>
          </div>
          <div className="twp-statusbar">
            <span className="twp-status">Ln 12, Col 5</span>
            <span className="twp-status twp-status-accent">Markdown · UTF-8</span>
          </div>
        </div>
      </div>
    </div>
  );
}