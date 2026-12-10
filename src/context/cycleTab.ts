import type { TabItem } from '../types/plugin';

export type CycleDirection = 'next' | 'prev';

/**
 * Computes the next tab ID when cycling through a pane's tabs (Chrome-style wrapping).
 * Returns null when there are fewer than 2 tabs.
 */
export function getCycledTabId(
  tabs: Pick<TabItem, 'id'>[],
  activeTabId: string | null,
  direction: CycleDirection
): string | null {
  if (tabs.length < 2) return null;

  const currentIndex = tabs.findIndex((t) => t.id === activeTabId);
  if (currentIndex === -1) {
    return direction === 'next' ? tabs[0].id : tabs[tabs.length - 1].id;
  }

  const delta = direction === 'next' ? 1 : -1;
  const nextIndex = (currentIndex + delta + tabs.length) % tabs.length;
  return tabs[nextIndex].id;
}
