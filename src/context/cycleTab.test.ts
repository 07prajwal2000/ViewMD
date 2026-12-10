import { describe, it, expect } from 'bun:test';
import { getCycledTabId } from './cycleTab';

describe('getCycledTabId', () => {
  const tabs = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];

  it('returns null when there are 0 or 1 tabs', () => {
    expect(getCycledTabId([], null, 'next')).toBeNull();
    expect(getCycledTabId([{ id: 'a' }], 'a', 'next')).toBeNull();
    expect(getCycledTabId([{ id: 'a' }], 'a', 'prev')).toBeNull();
  });

  it('cycles forward through tabs and wraps from last to first', () => {
    expect(getCycledTabId(tabs, 'a', 'next')).toBe('b');
    expect(getCycledTabId(tabs, 'b', 'next')).toBe('c');
    expect(getCycledTabId(tabs, 'c', 'next')).toBe('a');
  });

  it('cycles backward through tabs and wraps from first to last', () => {
    expect(getCycledTabId(tabs, 'c', 'prev')).toBe('b');
    expect(getCycledTabId(tabs, 'b', 'prev')).toBe('a');
    expect(getCycledTabId(tabs, 'a', 'prev')).toBe('c');
  });

  it('falls back to first or last tab when activeTabId is null or not found', () => {
    expect(getCycledTabId(tabs, null, 'next')).toBe('a');
    expect(getCycledTabId(tabs, 'missing', 'next')).toBe('a');
    expect(getCycledTabId(tabs, null, 'prev')).toBe('c');
    expect(getCycledTabId(tabs, 'missing', 'prev')).toBe('c');
  });
});
