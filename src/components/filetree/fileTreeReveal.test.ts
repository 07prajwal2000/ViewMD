import { describe, it, expect } from 'bun:test';
import type { FileEntry } from '../../types/fileSystem';
import {
  hasMultipleFiles,
  getAncestorFolderPaths,
  treeContainsFileId,
  collapseFolderSubtree,
} from './fileTreeReveal';

function makeFile(path: string): FileEntry {
  const name = path.split('/').pop() || path;
  return { id: path, name, path, kind: 'file' };
}

function makeDir(path: string, children: FileEntry[] = []): FileEntry {
  const name = path.split('/').pop() || path;
  return { id: path, name, path, kind: 'directory', children };
}

describe('fileTreeReveal', () => {
  describe('hasMultipleFiles', () => {
    it('returns false for empty tree or single file', () => {
      expect(hasMultipleFiles([])).toBe(false);
      expect(hasMultipleFiles([makeFile('README.md')])).toBe(false);
      expect(hasMultipleFiles([makeDir('docs', [makeFile('docs/intro.md')])])).toBe(false);
      expect(hasMultipleFiles([makeDir('empty'), makeDir('docs', [makeFile('docs/a.md')])])).toBe(false);
    });

    it('returns true when there are 2 or more files across root or nested folders', () => {
      expect(hasMultipleFiles([makeFile('a.md'), makeFile('b.md')])).toBe(true);
      expect(
        hasMultipleFiles([
          makeFile('README.md'),
          makeDir('docs', [makeFile('docs/intro.md')]),
        ])
      ).toBe(true);
      expect(
        hasMultipleFiles([
          makeDir('docs', [
            makeDir('docs/guides', [makeFile('docs/guides/one.md'), makeFile('docs/guides/two.md')]),
          ]),
        ])
      ).toBe(true);
    });
  });

  describe('getAncestorFolderPaths', () => {
    it('returns empty array for root-level files or empty paths', () => {
      expect(getAncestorFolderPaths('')).toEqual([]);
      expect(getAncestorFolderPaths('README.md')).toEqual([]);
      expect(getAncestorFolderPaths('/README.md')).toEqual([]);
    });

    it('returns all ancestor folder paths in order from top to bottom', () => {
      expect(getAncestorFolderPaths('docs/intro.md')).toEqual(['docs']);
      expect(getAncestorFolderPaths('docs/guides/getting-started/step1.md')).toEqual([
        'docs',
        'docs/guides',
        'docs/guides/getting-started',
      ]);
    });

    it('normalizes backslashes and leading/trailing slashes', () => {
      expect(getAncestorFolderPaths('\\docs\\guides\\intro.md')).toEqual([
        'docs',
        'docs/guides',
      ]);
    });
  });

  describe('treeContainsFileId', () => {
    const tree: FileEntry[] = [
      makeFile('README.md'),
      makeDir('docs', [
        makeDir('docs/guides', [makeFile('docs/guides/intro.md')]),
      ]),
    ];

    it('finds root and nested files by id', () => {
      expect(treeContainsFileId(tree, 'README.md')).toBe(true);
      expect(treeContainsFileId(tree, 'docs/guides/intro.md')).toBe(true);
    });

    it('returns false for directories, missing files, or in-memory tab ids', () => {
      expect(treeContainsFileId(tree, 'docs')).toBe(false);
      expect(treeContainsFileId(tree, 'docs/guides')).toBe(false);
      expect(treeContainsFileId(tree, 'missing.md')).toBe(false);
      expect(treeContainsFileId(tree, 'inmemory:Untitled-1.md:12345')).toBe(false);
      expect(treeContainsFileId(tree, '')).toBe(false);
    });
  });

  describe('collapseFolderSubtree', () => {
    it('removes the target folder and all expanded descendants while preserving siblings and lookalike prefixes', () => {
      const expanded = new Set([
        'docs',
        'docs/guides',
        'docs/guides/advanced',
        'docs-extra',
        'docs-extra/api',
        'src',
      ]);

      const next = collapseFolderSubtree(expanded, 'docs');
      expect(Array.from(next)).toEqual(['docs-extra', 'docs-extra/api', 'src']);
    });

    it('normalizes backslashes and leading/trailing slashes', () => {
      const expanded = new Set(['docs', 'docs/guides', 'src']);
      const next = collapseFolderSubtree(expanded, '\\docs\\');
      expect(Array.from(next)).toEqual(['src']);
    });

    it('returns the same Set reference when nothing matches or folderPath is empty', () => {
      const expanded = new Set(['docs', 'src']);
      expect(collapseFolderSubtree(expanded, 'missing')).toBe(expanded);
      expect(collapseFolderSubtree(expanded, '')).toBe(expanded);
    });
  });
});
