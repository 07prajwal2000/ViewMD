import { describe, expect, test } from 'bun:test';
import type { FileEntry } from '../types/fileSystem';
import type { TabItem } from '../types/plugin';
import { findMatchingTab, resolveUniqueTabId } from './tabEntryLookup';

function makeHandle(name: string, identity: string): FileSystemFileHandle {
  return {
    kind: 'file',
    name,
    isSameEntry: async (other: FileSystemHandle) =>
      (other as unknown as { __identity?: string }).__identity === identity,
    __identity: identity,
  } as unknown as FileSystemFileHandle;
}

function makeTab(overrides: Partial<TabItem>): TabItem {
  return {
    id: 'tab-1',
    name: 'README.md',
    path: 'README.md',
    content: '# Hello',
    isDirty: false,
    pluginId: 'markdown',
    ...overrides,
  };
}

describe('tabEntryLookup', () => {
  test('findMatchingTab matches disk entry with the same underlying fileHandle', async () => {
    const handleA = makeHandle('README.md', 'file-a');
    const handleASame = makeHandle('README.md', 'file-a');
    const tabA = makeTab({ id: 'README.md', fileHandle: handleA });

    const entry: FileEntry = {
      id: 'disk:README.md',
      name: 'README.md',
      path: 'README.md',
      kind: 'file',
      fileHandle: handleASame,
    };

    const matched = await findMatchingTab([tabA], entry);
    expect(matched).toBe(tabA);
  });

  test('findMatchingTab does not collide when a different file shares the same filename', async () => {
    const workspaceHandle = makeHandle('README.md', 'workspace-readme');
    const desktopHandle = makeHandle('README.md', 'desktop-readme');
    const workspaceTab = makeTab({ id: 'disk:README.md', fileHandle: workspaceHandle });

    const entry: FileEntry = {
      id: 'disk:README.md',
      name: 'README.md',
      path: 'README.md',
      kind: 'file',
      fileHandle: desktopHandle,
    };

    const matched = await findMatchingTab([workspaceTab], entry);
    expect(matched).toBeUndefined();
  });

  test('findMatchingTab falls back to entry.id when no fileHandle is present', async () => {
    const localTab = makeTab({ id: 'docs/guide.md', path: 'docs/guide.md', isLocal: true });
    const entry: FileEntry = {
      id: 'docs/guide.md',
      name: 'guide.md',
      path: 'docs/guide.md',
      kind: 'file',
      isLocal: true,
    };

    expect(await findMatchingTab([localTab], entry)).toBe(localTab);
  });

  test('resolveUniqueTabId generates a non-colliding tab id when entry.id is already taken', () => {
    const existing = [
      makeTab({ id: 'disk:README.md' }),
      makeTab({ id: 'disk:README.md#2' }),
    ];
    const entry: FileEntry = {
      id: 'disk:README.md',
      name: 'README.md',
      path: 'README.md',
      kind: 'file',
    };

    expect(resolveUniqueTabId(existing, entry)).toBe('disk:README.md#3');
    expect(resolveUniqueTabId([], entry)).toBe('disk:README.md');
  });
});
