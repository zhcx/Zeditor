/**
 * generate-file-association-icons.cjs
 *
 * 为 Zeditor 全部关联文件类型生成统一、简洁、高辨识度的纯矢量多分辨率图标（PNG 512px + Windows ICO 16–256px）：
 * - markdown-file.ico / .png : 皇室蓝 · M↓ 标志（.md / .markdown / .mdx）
 * - text-file.ico     / .png : 典雅石板灰 · 正文线条 + TXT 徽章（.txt / .log / .csv / .diff）
 * - code-file.ico     / .png : 靛青紫 · </> 代码尖括号（.ts / .js / .rs / .py / .json / .yaml / .html / .css 等）
 * - script-file.ico   / .png : 翡翠松绿 · >_ 终端提示符（.sh / .ps1 / .bat / .cmd 等）
 * - canvas-file.ico   / .png : 暖琥珀橙 · 节点连线白板（.canvas）
 *
 * 全程使用纯几何 SVG 路径（零系统字体依赖），保证 16px 小图标与 256px 大图标均锐利清晰、一眼可辨。
 */
const { writeFileSync } = require('node:fs');
const path = require('node:path');
const sharp = require('sharp');

const projectRoot = path.resolve(__dirname, '..');
const iconsDir = path.join(projectRoot, 'src-tauri', 'icons');
const ICO_SIZES = [16, 24, 32, 48, 64, 128, 256];

/** 统一纸张折角框架 + 右下角极简 Z 品牌徽标 */
function buildDocumentSvg({ id, primary, primaryDark, tint, softTint, centerArtwork }) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
  <defs>
    <linearGradient id="sheet-${id}" x1="0" y1="0" x2="0.15" y2="1">
      <stop offset="0%" stop-color="#FFFFFF"/>
      <stop offset="72%" stop-color="${softTint}"/>
      <stop offset="100%" stop-color="${tint}"/>
    </linearGradient>
    <linearGradient id="accent-${id}" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="${primary}"/>
      <stop offset="100%" stop-color="${primaryDark}"/>
    </linearGradient>
    <linearGradient id="fold-${id}" x1="0" y1="1" x2="1" y2="0">
      <stop offset="0%" stop-color="${primary}"/>
      <stop offset="100%" stop-color="${primaryDark}"/>
    </linearGradient>
    <filter id="shadow-${id}" x="-10%" y="-6%" width="124%" height="120%">
      <feDropShadow dx="0" dy="10" stdDeviation="12" flood-color="#0F172A" flood-opacity="0.14"/>
    </filter>
    <filter id="badgeShadow-${id}" x="-20%" y="-20%" width="150%" height="150%">
      <feDropShadow dx="0" dy="6" stdDeviation="8" flood-color="${primaryDark}" flood-opacity="0.34"/>
    </filter>
  </defs>

  <!-- 主纸张折页主体 -->
  <g filter="url(#shadow-${id})">
    <path
      d="M 102 32 L 308 32 L 424 148 L 424 436 C 424 462 403 482 378 482 L 102 482 C 77 482 56 462 56 436 L 56 78 C 56 52 77 32 102 32 Z"
      fill="url(#sheet-${id})"
      stroke="url(#accent-${id})"
      stroke-width="16"
      stroke-linejoin="round"
    />
    <!-- 右上角柔和折角阴影 -->
    <path
      d="M 308 32 L 308 116 C 308 134 322 148 340 148 L 424 148 Z"
      fill="url(#fold-${id})"
    />
    <path
      d="M 308 32 L 424 148 L 336 148 C 320 148 308 136 308 120 Z"
      fill="url(#fold-${id})"
      stroke="url(#accent-${id})"
      stroke-width="8"
      stroke-linejoin="round"
    />
  </g>

  <!-- 核心类型识别图形（大尺寸高对比，16px 下同样一眼识别） -->
  ${centerArtwork}

  <!-- 右下角极简 Zeditor 品牌标识 -->
  <g filter="url(#badgeShadow-${id})">
    <rect x="314" y="330" width="156" height="156" rx="38" fill="url(#accent-${id})" stroke="#FFFFFF" stroke-width="10"/>
    <!-- 几何 Z 字标（清晰利落） -->
    <path
      d="M 358 374 L 426 374 L 358 442 L 426 442"
      fill="none"
      stroke="#FFFFFF"
      stroke-width="22"
      stroke-linecap="round"
      stroke-linejoin="round"
    />
  </g>
</svg>`;
}

const ICON_SPECS = [
  {
    id: 'markdown',
    fileBase: 'markdown-file',
    primary: '#2563EB',
    primaryDark: '#1D4ED8',
    tint: '#DBEAFE',
    softTint: '#F4F8FF',
    centerArtwork: `
      <!-- 顶部极简排版线 -->
      <rect x="104" y="96" width="136" height="18" rx="9" fill="#93C5FD"/>
      <!-- 中央 Markdown M↓ 高辨识度标志 -->
      <rect x="98" y="158" width="272" height="164" rx="30" fill="#EFF6FF" stroke="#3B82F6" stroke-width="14"/>
      <!-- 几何 M -->
      <path
        d="M 140 282 L 140 198 L 182 248 L 224 198 L 224 282"
        fill="none"
        stroke="#1D4ED8"
        stroke-width="24"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
      <!-- 几何 ↓ -->
      <path
        d="M 294 194 L 294 280 M 262 248 L 294 282 L 326 248"
        fill="none"
        stroke="#1D4ED8"
        stroke-width="24"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
      <!-- 底部极简线条 -->
      <rect x="104" y="366" width="144" height="16" rx="8" fill="#BFDBFE"/>
      <rect x="104" y="402" width="102" height="16" rx="8" fill="#BFDBFE"/>
    `,
  },
  {
    id: 'text',
    fileBase: 'text-file',
    primary: '#475569',
    primaryDark: '#334155',
    tint: '#E2E8F0',
    softTint: '#F8FAFC',
    centerArtwork: `
      <!-- 顶部干净段落线条 -->
      <rect x="104" y="106" width="152" height="20" rx="10" fill="#64748B"/>
      <rect x="104" y="150" width="254" height="18" rx="9" fill="#94A3B8"/>
      <rect x="104" y="192" width="222" height="18" rx="9" fill="#94A3B8"/>
      <rect x="104" y="234" width="184" height="18" rx="9" fill="#CBD5E1"/>
      <!-- 醒目 TXT 胶囊（纯几何路径绘制 T X T） -->
      <rect x="98" y="286" width="204" height="104" rx="24" fill="#334155"/>
      <!-- T -->
      <path d="M 128 318 L 170 318 M 149 318 L 149 362" fill="none" stroke="#FFFFFF" stroke-width="14" stroke-linecap="round"/>
      <!-- X -->
      <path d="M 186 318 L 218 362 M 218 318 L 186 362" fill="none" stroke="#FFFFFF" stroke-width="14" stroke-linecap="round"/>
      <!-- T -->
      <path d="M 234 318 L 276 318 M 255 318 L 255 362" fill="none" stroke="#FFFFFF" stroke-width="14" stroke-linecap="round"/>
    `,
  },
  {
    id: 'code',
    fileBase: 'code-file',
    primary: '#6366F1',
    primaryDark: '#4338CA',
    tint: '#E0E7FF',
    softTint: '#F5F7FF',
    centerArtwork: `
      <!-- 顶部代码缩进暗示 -->
      <rect x="104" y="96" width="128" height="18" rx="9" fill="#A5B4FC"/>
      <!-- 中央 </> 代码舞台 -->
      <rect x="98" y="158" width="272" height="168" rx="30" fill="#EEF2FF" stroke="#6366F1" stroke-width="14"/>
      <!-- < -->
      <path
        d="M 182 204 L 138 242 L 182 280"
        fill="none"
        stroke="#4338CA"
        stroke-width="24"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
      <!-- / -->
      <path
        d="M 250 194 L 218 290"
        fill="none"
        stroke="#6366F1"
        stroke-width="22"
        stroke-linecap="round"
      />
      <!-- > -->
      <path
        d="M 286 204 L 330 242 L 286 280"
        fill="none"
        stroke="#4338CA"
        stroke-width="24"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
      <!-- 底部代码行暗示 -->
      <rect x="104" y="366" width="150" height="16" rx="8" fill="#C7D2FE"/>
      <rect x="128" y="402" width="96" height="16" rx="8" fill="#C7D2FE"/>
    `,
  },
  {
    id: 'script',
    fileBase: 'script-file',
    primary: '#059669',
    primaryDark: '#047857',
    tint: '#D1FAE5',
    softTint: '#F2FDF7',
    centerArtwork: `
      <!-- 顶部轻量标签 -->
      <rect x="104" y="96" width="126" height="18" rx="9" fill="#6EE7B7"/>
      <!-- 深松绿终端屏幕 + 亮白 >_ 提示符 -->
      <rect x="98" y="156" width="272" height="172" rx="30" fill="#064E3B" stroke="#059669" stroke-width="12"/>
      <!-- 终端三点装饰 -->
      <circle cx="132" cy="186" r="8" fill="#34D399"/>
      <circle cx="160" cy="186" r="8" fill="#6EE7B7"/>
      <circle cx="188" cy="186" r="8" fill="#A7F3D0"/>
      <!-- > -->
      <path
        d="M 142 228 L 194 260 L 142 292"
        fill="none"
        stroke="#ECFDF5"
        stroke-width="24"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
      <!-- _ -->
      <path
        d="M 224 292 L 306 292"
        fill="none"
        stroke="#34D399"
        stroke-width="24"
        stroke-linecap="round"
      />
      <!-- 底部辅助线 -->
      <rect x="104" y="368" width="140" height="16" rx="8" fill="#A7F3D0"/>
      <rect x="104" y="404" width="96" height="16" rx="8" fill="#A7F3D0"/>
    `,
  },
  {
    id: 'canvas',
    fileBase: 'canvas-file',
    primary: '#D97706',
    primaryDark: '#B45309',
    tint: '#FEF3C7',
    softTint: '#FFFBF0',
    centerArtwork: `
      <!-- 顶部白板舞台 -->
      <rect x="98" y="138" width="272" height="196" rx="30" fill="#FFFBEB" stroke="#F59E0B" stroke-width="14"/>
      <!-- 节点连线 -->
      <path
        d="M 196 202 C 234 202 234 236 266 236 M 162 230 L 162 262"
        fill="none"
        stroke="#D97706"
        stroke-width="14"
        stroke-linecap="round"
      />
      <!-- 左上主节点 -->
      <rect x="122" y="172" width="84" height="58" rx="14" fill="#F59E0B"/>
      <rect x="138" y="194" width="52" height="12" rx="6" fill="#FFFFFF"/>
      <!-- 左下子节点 -->
      <rect x="122" y="256" width="84" height="50" rx="14" fill="#FDE68A" stroke="#D97706" stroke-width="8"/>
      <!-- 右侧节点 -->
      <rect x="260" y="204" width="86" height="72" rx="16" fill="#FDE68A" stroke="#D97706" stroke-width="8"/>
      <rect x="278" y="226" width="50" height="10" rx="5" fill="#B45309"/>
      <rect x="278" y="246" width="36" height="10" rx="5" fill="#D97706"/>
      <!-- 底部辅助线 -->
      <rect x="104" y="372" width="142" height="16" rx="8" fill="#FDE68A"/>
      <rect x="104" y="406" width="96" height="16" rx="8" fill="#FDE68A"/>
    `,
  },
];

function buildIcoBuffer(pngBuffers, sizes) {
  const headerSize = 6 + (16 * pngBuffers.length);
  const header = Buffer.alloc(headerSize);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(pngBuffers.length, 4);

  let offset = headerSize;
  pngBuffers.forEach((image, index) => {
    const entry = 6 + (index * 16);
    const size = sizes[index];
    header.writeUInt8(size === 256 ? 0 : size, entry);
    header.writeUInt8(size === 256 ? 0 : size, entry + 1);
    header.writeUInt8(0, entry + 2);
    header.writeUInt8(0, entry + 3);
    header.writeUInt16LE(1, entry + 4);
    header.writeUInt16LE(32, entry + 6);
    header.writeUInt32LE(image.length, entry + 8);
    header.writeUInt32LE(offset, entry + 12);
    offset += image.length;
  });

  return Buffer.concat([header, ...pngBuffers]);
}

async function generateOne(spec) {
  const svg = buildDocumentSvg(spec);
  const svgBuf = Buffer.from(svg, 'utf8');

  const png512 = await sharp(svgBuf, { density: 300 })
    .resize(512, 512)
    .png()
    .toBuffer();
  writeFileSync(path.join(iconsDir, `${spec.fileBase}.png`), png512);

  const icoImages = await Promise.all(
    ICO_SIZES.map((size) =>
      sharp(svgBuf, { density: 300 })
        .resize(size, size)
        .png()
        .toBuffer(),
    ),
  );
  const icoBuf = buildIcoBuffer(icoImages, ICO_SIZES);
  writeFileSync(path.join(iconsDir, `${spec.fileBase}.ico`), icoBuf);
  console.log(`Generated ${spec.fileBase}.png (512px) & ${spec.fileBase}.ico (${ICO_SIZES.join('/')})`);
}

async function main() {
  for (const spec of ICON_SPECS) {
    await generateOne(spec);
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
