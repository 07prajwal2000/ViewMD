import type { FileEntry } from '../types/fileSystem';
import type { TabItem } from '../types/plugin';

export async function findMatchingTab(
  tabs: TabItem[],
  entry: FileEntry
): Promise<TabItem | undefined> {
  if (entry.fileHandle) {
    for (const tab of tabs) {
      if (!tab.fileHandle) continue;
      if (tab.fileHandle === entry.fileHandle) {
        return tab;
      }
      if (typeof tab.fileHandle.isSameEntry === 'function') {
        try {
          if (await tab.fileHandle.isSameEntry(entry.fileHandle)) {
            return tab;
          }
        } catch {
          // Ignore handles that cannot be compared and continue checking remaining tabs
        }
      }
    }
    return undefined;
  }

  return tabs.find((t) => t.id === entry.id);
}

export function resolveUniqueTabId(allTabs: TabItem[], entry: FileEntry): string {
  if (!allTabs.some((t) => t.id === entry.id)) {
    return entry.id;
  }

  let counter = 2;
  let candidate = `${entry.id}#${counter}`;
  while (allTabs.some((t) => t.id === candidate)) {
    counter += 1;
    candidate = `${entry.id}#${counter}`;
  }
  return candidate;
}
