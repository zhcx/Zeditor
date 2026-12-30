import { resolveAssociatedFileGroup } from '../../utils/associatedFileIcon';
import { resolveFileIcon, type FileIconShape } from '../../utils/fileIcon';
import { AppIcon } from '../Icons/AppIcon';
import { AssociatedFileIcon } from '../Icons/AssociatedFileIcon';
import type { IconName } from '../Icons/iconGeometry';

const fileIconNames = {
  markdown: 'fileMarkdown',
  brace: 'fileCode',
  canvas: 'workflow',
  code: 'fileCode',
  config: 'settings',
  git: 'git',
  docker: 'boxes',
  image: 'image',
  audio: 'audio',
  video: 'video',
  archive: 'archive',
  office: 'fileLabel',
  sheet: 'fileSheet',
  terminal: 'terminal',
  database: 'database',
  notebook: 'notebook',
  package: 'package',
  lock: 'lock',
  book: 'book',
  mail: 'mail',
  font: 'font',
  binary: 'fileLabel',
  document: 'fileText',
  language: 'fileLabel',
} as const satisfies Record<FileIconShape, IconName>;

export interface FileTypeIconProps {
  filename: string;
  /** 未命名新建标签页无扩展名时默认按 Markdown 文档显示专属蓝底 M↓ 图标。 */
  defaultMarkdown?: boolean;
}

export function FileTypeIcon({ filename, defaultMarkdown = false }: FileTypeIconProps) {
  const associatedGroup = resolveAssociatedFileGroup(filename, {
    defaultMarkdownWhenNoExt: defaultMarkdown,
  });
  const icon = resolveFileIcon(filename);

  if (associatedGroup) {
    return (
      <AssociatedFileIcon
        group={associatedGroup}
        size={18}
        className={`explorer-icon file-icon vscode-file-icon associated-file-icon file-kind-${icon.kind}`}
      />
    );
  }

  return (
    <AppIcon
      name={fileIconNames[icon.shape]}
      label={['office', 'language', 'binary'].includes(icon.shape) ? icon.label : undefined}
      size={20}
      className={`explorer-icon file-icon vscode-file-icon file-kind-${icon.kind}`}
    />
  );
}
