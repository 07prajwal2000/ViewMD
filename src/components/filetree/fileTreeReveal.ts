import type { FileEntry } from '../../types/fileSystem';

/**
 * Returns true if the file tree contains more than 1 file (recursively).
 */
export function hasMultipleFiles(entries: FileEntry[]): boolean {
  let count = 0;

  const traverse = (items: FileEntry[]): boolean => {
    for (const item of items) {
      if (item.kind === 'file') {
        count++;
        if (count > 1) return true;
      } else if (item.kind === 'directory' && item.children) {
        if (traverse(item.children)) return true;
      }
    }
    return false;
  };

  return traverse(entries);
}

/**
 * Returns all ancestor folder paths for a given file path, from root to immediate parent.
 * Example: "docs/guides/intro.md" -> ["docs", "docs/guides"]
 */
export function getAncestorFolderPaths(filePath: string): string[] {
  const normalized = filePath.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  if (!normalized) return [];

  const segments = normalized.split('/').filter(Boolean);
  if (segments.length <= 1) return [];

  const ancestors: string[] = [];
  for (let i = 1; i < segments.length; i++) {
    ancestors.push(segments.slice(0, i).join('/'));
  }
  return ancestors;
}

/**
 * Returns true if the file tree contains a file entry with the given id.
 */
export function treeContainsFileId(entries: FileEntry[], targetId: string): boolean {
  if (!targetId) return false;

  for (const entry of entries) {
    if (entry.kind === 'file' && entry.id === targetId) {
      return true;
    }
    if (entry.kind === 'directory' && entry.children) {
      if (treeContainsFileId(entry.children, targetId)) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Removes the given folder path and all of its expanded descendant folder paths.
 * Returns the original set instance if nothing was removed.
 */
export function collapseFolderSubtree(
  expandedPaths: Set<string>,
  folderPath: string
): Set<string> {
  const normalized = folderPath.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  if (!normalized) return expandedPaths;

  const prefix = `${normalized}/`;
  let changed = false;
  const nextPaths = new Set<string>();

  for (const path of expandedPaths) {
    if (path === normalized || path.startsWith(prefix)) {
      changed = true;
    } else {
      nextPaths.add(path);
    }
  }

  return changed ? nextPaths : expandedPaths;
}
