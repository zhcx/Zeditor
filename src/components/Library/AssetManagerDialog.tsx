import { useEffect, useMemo, useState } from 'react';
import { convertFileSrc } from '@tauri-apps/api/core';
import { confirm as confirmDialog } from '@tauri-apps/plugin-dialog';
import { useAppStore } from '../../stores/appStore';
import { useKnowledgeStore } from '../../stores/knowledgeStore';
import { useModalFocus } from '../../hooks/useModalFocus';
import {
  deleteImageAsset,
  imageMarkdownForAsset,
  listImageAssets,
  optimizeImageAsset,
  type ImageAssetInfo,
} from '../../services/imageAssets';
import { captureImportTarget, insertImportedText } from '../../services/documentInsertion';
import { findImages, removeImageReferences } from '../../utils/imageSyntax';
import { isActiveEditorDocument } from '../../utils/editorDocumentIdentity';
import { AppIcon } from '../Icons/AppIcon';
import './asset-manager.css';

const OPEN_EVENT = 'zeditor-open-assets';

function assetBasename(path: string): string {
  return path.split(/[\\/]/).pop() || path;
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** 引用匹配：精确相对路径优先，裸文件名或显式 .assets/ (.assets\) 引用；避免误删文档中同名外部图片。 */
function referencesAsset(src: string, asset: ImageAssetInfo): boolean {
  const normalizedSrc = src.replace(/\\/g, '/');
  const normalizedRel = asset.relativePath.replace(/\\/g, '/');
  if (normalizedSrc === normalizedRel) return true;
  if (assetBasename(src) !== asset.fileName) return false;
  const bare = !src.includes('/') && !src.includes('\\');
  return bare || normalizedSrc.includes('.assets/');
}

/** 图片资源管理弹窗：列出文档同级 .assets 图片，支持插入文档与删除（含引用清理）。 */
export function AssetManagerDialog() {
  const [open, setOpen] = useState(false);
  const [assets, setAssets] = useState<ImageAssetInfo[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [optimizeMessage, setOptimizeMessage] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const currentFile = useAppStore((state) => state.currentFile);
  const content = useAppStore((state) => state.content);
  const dialogRef = useModalFocus<HTMLDivElement>(open, () => setOpen(false));

  useEffect(() => {
    const onOpen = () => setOpen(true);
    window.addEventListener(OPEN_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_EVENT, onOpen);
  }, []);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const load = async () => {
      if (!currentFile) {
        setAssets([]);
        return;
      }
      try {
        const list = await listImageAssets(currentFile);
        if (!cancelled) {
          setAssets(list);
          setError(null);
        }
      } catch (reason) {
        if (!cancelled) setError(reason instanceof Error ? reason.message : String(reason));
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [open, currentFile, reloadTick]);

  const referenceCounts = useMemo(() => {
    const counts = new Map<string, number>();
    if (!open || assets.length === 0) return counts;
    const images = findImages(content);
    for (const asset of assets) {
      counts.set(asset.fileName, images.filter((image) => referencesAsset(image.src, asset)).length);
    }
    return counts;
  }, [open, assets, content]);

  const handleInsert = (asset: ImageAssetInfo) => {
    try {
      insertImportedText(captureImportTarget(), `\n${imageMarkdownForAsset(asset)}\n`);
      setError(null);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  };

  /** 清理当前文档中对已删资源的引用（身份校验，镜像 PropertiesView 的 commit 写入模式）。 */
  const cleanupReferences = (asset: ImageAssetInfo, expectedPath: string) => {
    const beforeFlush = useAppStore.getState();
    const snapshotTabId = beforeFlush.activeTabId;
    if (!snapshotTabId || beforeFlush.currentFile !== expectedPath) return;
    beforeFlush.editorView?.flushPendingEdits?.();
    const latest = useAppStore.getState();
    const snapshotSource = latest.content;
    const latestTab = latest.tabs.find((item) => item.id === snapshotTabId);
    if (!isActiveEditorDocument(snapshotTabId, snapshotSource, latest)
      || latest.currentFile !== expectedPath || latestTab?.path !== expectedPath) return;
    if (!findImages(snapshotSource).some((image) => referencesAsset(image.src, asset))) return;
    const nextContent = removeImageReferences(snapshotSource, (image) => referencesAsset(image.src, asset));
    if (nextContent === snapshotSource) return;
    const controller = latest.editorView;
    const controllerOwnsDocument = controller
      && (controller.tabId === undefined || controller.tabId === snapshotTabId)
      && controller.getValue() === snapshotSource;
    if (controllerOwnsDocument) controller.replaceRange(0, snapshotSource.length, nextContent);
    else latest.updateTabContent(snapshotTabId, nextContent, 'external');
    useKnowledgeStore.getState().upsertCurrentContent(expectedPath, nextContent);
  };

  const handleDelete = async (asset: ImageAssetInfo) => {
    const sourceDocumentPath = currentFile;
    if (!sourceDocumentPath) {
      setError('请先保存文档');
      return;
    }
    const refCount = referenceCounts.get(asset.fileName) ?? 0;
    if (refCount > 0) {
      const confirmed = await confirmDialog(
        `「${asset.fileName}」被当前文档引用 ${refCount} 处，删除将同时移除这些引用。是否继续？`,
        { title: '删除图片资源', kind: 'warning' },
      );
      if (!confirmed) return;
    }
    try {
      await deleteImageAsset(sourceDocumentPath, asset.fileName);
      cleanupReferences(asset, sourceDocumentPath);
      setReloadTick((tick) => tick + 1);
      setError(null);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  };

  /** 转为无损 WebP（另存新文件、保留原图），显示字节对比结果。 */
  const handleOptimize = async (asset: ImageAssetInfo) => {
    setOptimizeMessage(null);
    try {
      const documentPath = useAppStore.getState().currentFile;
      if (!documentPath) throw new Error('请先保存文档');
      const result = await optimizeImageAsset(documentPath, asset.fileName);
      const percent = result.originalSize > 0
        ? Math.round((result.savedBytes / result.originalSize) * 100)
        : 0;
      const savedText = result.savedBytes > 0 ? `，节省 ${formatSize(result.savedBytes)}（${percent}%）` : '';
      setOptimizeMessage(`「${asset.fileName}」已转为 ${result.webpFileName}${savedText}，原图保留`);
      setReloadTick((tick) => tick + 1);
      setError(null);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  };

  if (!open) return null;
  return (
    <div className="modal-overlay" onClick={() => setOpen(false)}>
      <div
        className="modal-content asset-manager-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="asset-manager-title"
        onClick={(event) => event.stopPropagation()}
        ref={dialogRef}
      >
        <div className="modal-header">
          <h2 id="asset-manager-title">图片资源管理</h2>
          <button className="modal-close" onClick={() => setOpen(false)} aria-label="关闭">
            <AppIcon name="close" size={16} />
          </button>
        </div>
        <div className="modal-body asset-manager-body">
          <p className="asset-manager-hint">文档：{currentFile || '未保存'} · 资源目录 .assets</p>
          {error && (
            <p className="asset-manager-error" role="alert">{error}</p>
          )}
          {optimizeMessage && (
            <p className="asset-manager-success" role="status">{optimizeMessage}</p>
          )}
          {!currentFile ? (
            <p className="asset-manager-empty">请先保存文档，再管理 .assets 图片资源。</p>
          ) : assets.length === 0 ? (
            <p className="asset-manager-empty">.assets 目录暂无图片资源。</p>
          ) : (
            <ul className="asset-manager-list">
              {assets.map((asset) => {
                const refCount = referenceCounts.get(asset.fileName) ?? 0;
                return (
                  <li key={asset.fileName} className="asset-manager-item">
                    <img
                      className="asset-manager-thumb"
                      src={convertFileSrc(asset.absolutePath, 'asset')}
                      alt={asset.fileName}
                      loading="lazy"
                    />
                    <div className="asset-manager-info">
                      <span className="asset-manager-name" title={asset.relativePath}>{asset.fileName}</span>
                      <span className="asset-manager-meta">
                        {formatSize(asset.size)} · 被引用 {refCount} 处
                      </span>
                    </div>
                    <div className="asset-manager-actions">
                      <button className="asset-manager-insert" onClick={() => handleInsert(asset)}>
                        插入
                      </button>
                      {!asset.fileName.toLowerCase().endsWith('.webp') && (
                        <button className="asset-manager-optimize" onClick={() => void handleOptimize(asset)}>
                          优化
                        </button>
                      )}
                      <button className="asset-manager-delete" onClick={() => void handleDelete(asset)}>
                        删除
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}