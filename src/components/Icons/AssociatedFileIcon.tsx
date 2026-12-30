import type { AssociatedFileGroupId } from '../../utils/associatedFileIcon';

interface AssociatedFileIconProps {
  group: AssociatedFileGroupId;
  size?: number;
  className?: string;
}

const PALETTES: Record<AssociatedFileGroupId, { stroke: string; fill: string; badge: string }> = {
  'Zeditor.Markdown': { stroke: '#2563EB', fill: '#EFF6FF', badge: '#1D4ED8' },
  'Zeditor.Text': { stroke: '#475569', fill: '#F8FAFC', badge: '#334155' },
  'Zeditor.Code': { stroke: '#6366F1', fill: '#EEF2FF', badge: '#4338CA' },
  'Zeditor.Script': { stroke: '#059669', fill: '#ECFDF5', badge: '#064E3B' },
  'Zeditor.Canvas': { stroke: '#D97706', fill: '#FFFBEB', badge: '#B45309' },
};

/**
 * 与 Windows 原生 .ico 文件关联图标 1:1 对应的简洁高辨识度内联 SVG 图标：
 * - Markdown : 皇室蓝折页 + M↓
 * - Text     : 石板灰折页 + 正文线条 + TXT 徽章
 * - Code     : 靛青紫折页 + </> 代码尖括号
 * - Script   : 翡翠绿折页 + 深色终端 >_
 * - Canvas   : 暖琥珀折页 + 节点连线白板
 */
export function AssociatedFileIcon({ group, size = 18, className = '' }: AssociatedFileIconProps) {
  const palette = PALETTES[group];

  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 32 32"
      aria-hidden="true"
    >
      <path
        d="M6.5 2.5H19.5L26 9V27.5C26 28.6 25.1 29.5 24 29.5H6.5C5.4 29.5 4.5 28.6 4.5 27.5V4.5C4.5 3.4 5.4 2.5 6.5 2.5Z"
        fill={palette.fill}
        stroke={palette.stroke}
        strokeWidth="1.8"
        strokeLinejoin="round"
      />
      <path d="M19.5 2.5V8C19.5 8.6 19.9 9 20.5 9H26Z" fill={palette.stroke} />

      {group === 'Zeditor.Markdown' && (
        <path
          d="M8.5 21.5V14.2L11.6 17.9L14.7 14.2V21.5M19.6 14.2V21.4M17.3 19.1L19.6 21.5L21.9 19.1"
          fill="none"
          stroke={palette.badge}
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}

      {group === 'Zeditor.Text' && (
        <>
          <path d="M8.5 11.2H18.2M8.5 14.8H21.5M8.5 18.2H16" stroke="#64748B" strokeWidth="1.7" strokeLinecap="round" />
          <rect x="7.8" y="20.8" width="14.4" height="5.8" rx="1.7" fill={palette.badge} />
          <path d="M9.8 22.7H12.4M11.1 22.7V25M13.8 22.7L16.1 25M16.1 22.7L13.8 25M17.5 22.7H20.1M18.8 22.7V25" stroke="#FFFFFF" strokeWidth="1.15" strokeLinecap="round" />
        </>
      )}

      {group === 'Zeditor.Code' && (
        <path
          d="M11.6 14.4L8.1 18.1L11.6 21.8M16.6 13.4L13.9 22.8M18.9 14.4L22.4 18.1L18.9 21.8"
          fill="none"
          stroke={palette.badge}
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}

      {group === 'Zeditor.Script' && (
        <>
          <rect x="7.4" y="13" width="15.8" height="11" rx="2.4" fill={palette.badge} />
          <path d="M10.2 16.3L13.2 18.5L10.2 20.7" fill="none" stroke="#ECFDF5" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M15.2 20.7H20.1" fill="none" stroke="#34D399" strokeWidth="1.8" strokeLinecap="round" />
        </>
      )}

      {group === 'Zeditor.Canvas' && (
        <>
          <path d="M13.6 15.5H17.4M10.6 17.6V20.4" stroke={palette.badge} strokeWidth="1.4" strokeLinecap="round" />
          <rect x="7.8" y="13.1" width="6" height="4.4" rx="1.2" fill={palette.stroke} />
          <rect x="7.8" y="20" width="6" height="4" rx="1.2" fill="#FDE68A" stroke={palette.badge} strokeWidth="1.1" />
          <rect x="17" y="14.5" width="6" height="5.6" rx="1.3" fill="#FDE68A" stroke={palette.badge} strokeWidth="1.1" />
        </>
      )}
    </svg>
  );
}
