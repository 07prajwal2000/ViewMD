import { describe, expect, test } from 'bun:test';
import {
  isIgnoredRelativePath,
  shouldRefreshTreeForRecords,
  watchDirectory,
  type FileSystemChangeRecord,
  type FileSystemObserverConstructor,
  type FileSystemObserverInstance,
} from './directoryWatcher';

const mockRoot = { name: 'workspace', kind: 'directory' } as FileSystemDirectoryHandle;

function makeRecord(
  type: FileSystemChangeRecord['type'],
  relativePathComponents: string[],
  relativePathMovedFrom?: string[]
): FileSystemChangeRecord {
  return {
    changedHandle: null,
    relativePathComponents,
    root: mockRoot,
    type,
    relativePathMovedFrom,
  };
}

describe('directoryWatcher helpers', () => {
  test('isIgnoredRelativePath detects ignored folders and files at any depth', () => {
    expect(isIgnoredRelativePath(['.git', 'objects', 'ab'])).toBe(true);
    expect(isIgnoredRelativePath(['packages', 'app', 'node_modules', 'pkg'])).toBe(true);
    expect(isIgnoredRelativePath(['dist', 'bundle.js'])).toBe(true);
    expect(isIgnoredRelativePath(['docs', '.DS_Store'])).toBe(true);
    expect(isIgnoredRelativePath(['docs', 'guide.md'])).toBe(false);
  });

  test('shouldRefreshTreeForRecords refreshes on structural changes outside ignored paths', () => {
    expect(shouldRefreshTreeForRecords([makeRecord('appeared', ['notes', 'new.md'])])).toBe(true);
    expect(shouldRefreshTreeForRecords([makeRecord('disappeared', ['old.md'])])).toBe(true);
    expect(shouldRefreshTreeForRecords([makeRecord('unknown', [])])).toBe(true);
  });

  test('shouldRefreshTreeForRecords ignores modified events and ignored-directory changes', () => {
    expect(shouldRefreshTreeForRecords([makeRecord('modified', ['README.md'])])).toBe(false);
    expect(shouldRefreshTreeForRecords([makeRecord('appeared', ['.git', 'index.lock'])])).toBe(false);
    expect(shouldRefreshTreeForRecords([makeRecord('disappeared', ['node_modules', 'foo'])])).toBe(false);
  });

  test('shouldRefreshTreeForRecords handles moved records across ignored boundaries', () => {
    expect(
      shouldRefreshTreeForRecords([makeRecord('moved', ['docs', 'new.md'], ['.git', 'tmp.md'])])
    ).toBe(true);
    expect(
      shouldRefreshTreeForRecords([makeRecord('moved', ['dist', 'out.md'], ['docs', 'out.md'])])
    ).toBe(true);
    expect(
      shouldRefreshTreeForRecords([makeRecord('moved', ['.git', 'a'], ['.git', 'b'])])
    ).toBe(false);
  });
});

describe('watchDirectory', () => {
  test('observes recursively, debounces structural refreshes, and disconnects on cleanup', async () => {
    let emittedCallback: ((records: FileSystemChangeRecord[], observer: FileSystemObserverInstance) => void) | null =
      null;
    let observedWith: { handle: FileSystemHandle; options?: { recursive?: boolean } } | null = null;
    let disconnected = false;

    class MockObserver implements FileSystemObserverInstance {
      constructor(
        cb: (records: FileSystemChangeRecord[], observer: FileSystemObserverInstance) => void
      ) {
        emittedCallback = cb;
      }

      async observe(handle: FileSystemHandle, options?: { recursive?: boolean }) {
        observedWith = { handle, options };
      }

      disconnect() {
        disconnected = true;
      }
    }

    let refreshCount = 0;
    const stop = watchDirectory(
      mockRoot,
      () => {
        refreshCount += 1;
      },
      {
        debounceMs: 20,
        observerConstructor: MockObserver as FileSystemObserverConstructor,
      }
    );

    expect(observedWith).toEqual({ handle: mockRoot, options: { recursive: true } });
    expect(emittedCallback).not.toBeNull();

    // Ignored & modified records should not trigger a refresh
    emittedCallback!([makeRecord('modified', ['README.md'])], {} as FileSystemObserverInstance);
    emittedCallback!([makeRecord('appeared', ['.git', 'HEAD'])], {} as FileSystemObserverInstance);
    await new Promise((r) => setTimeout(r, 40));
    expect(refreshCount).toBe(0);

    // Burst of structural changes should debounce into one refresh
    emittedCallback!([makeRecord('appeared', ['a.md'])], {} as FileSystemObserverInstance);
    emittedCallback!([makeRecord('appeared', ['b.md'])], {} as FileSystemObserverInstance);
    await new Promise((r) => setTimeout(r, 40));
    expect(refreshCount).toBe(1);

    stop();
    expect(disconnected).toBe(true);

    // Events arriving after cleanup are ignored
    emittedCallback!([makeRecord('appeared', ['c.md'])], {} as FileSystemObserverInstance);
    await new Promise((r) => setTimeout(r, 40));
    expect(refreshCount).toBe(1);
  });

  test('disconnects observer if cleaned up before observe() resolves', async () => {
    let resolveObserve!: () => void;
    let disconnected = false;

    class SlowObserver implements FileSystemObserverInstance {
      async observe() {
        await new Promise<void>((resolve) => {
          resolveObserve = resolve;
        });
      }
      disconnect() {
        disconnected = true;
      }
    }

    const stop = watchDirectory(mockRoot, () => {}, {
      observerConstructor: SlowObserver as FileSystemObserverConstructor,
    });

    stop();
    expect(disconnected).toBe(true);

    disconnected = false;
    resolveObserve();
    await new Promise((r) => setTimeout(r, 0));
    expect(disconnected).toBe(true);
  });

  test('disconnects observer and invokes onError if observe() rejects', async () => {
    let capturedError: unknown = null;

    class FailingObserver implements FileSystemObserverInstance {
      async observe() {
        throw new Error('NotAllowedError');
      }
      disconnect() {}
    }

    const stop = watchDirectory(mockRoot, () => {}, {
      observerConstructor: FailingObserver as FileSystemObserverConstructor,
      onError: (err) => {
        capturedError = err;
      },
    });

    await new Promise((r) => setTimeout(r, 10));
    expect(capturedError).toBeInstanceOf(Error);
    stop();
  });

  test('disconnects observer and activates focus fallback when an errored record arrives', async () => {
    let emittedCallback: ((records: FileSystemChangeRecord[], observer: FileSystemObserverInstance) => void) | null =
      null;
    let disconnected = false;
    const windowListeners = new Map<string, Set<() => void>>();
    const prevWindow = Reflect.get(globalThis, 'window');
    const prevDocument = Reflect.get(globalThis, 'document');

    Reflect.set(globalThis, 'window', {
      addEventListener: (event: string, fn: () => void) => {
        if (!windowListeners.has(event)) windowListeners.set(event, new Set());
        windowListeners.get(event)!.add(fn);
      },
      removeEventListener: (event: string, fn: () => void) => {
        windowListeners.get(event)?.delete(fn);
      },
    });
    Reflect.set(globalThis, 'document', {
      visibilityState: 'visible',
      addEventListener: () => {},
      removeEventListener: () => {},
    });

    class ErroredObserver implements FileSystemObserverInstance {
      constructor(
        cb: (records: FileSystemChangeRecord[], observer: FileSystemObserverInstance) => void
      ) {
        emittedCallback = cb;
      }
      async observe() {}
      disconnect() {
        disconnected = true;
      }
    }

    try {
      let refreshCount = 0;
      const stop = watchDirectory(
        mockRoot,
        () => {
          refreshCount += 1;
        },
        {
          debounceMs: 15,
          observerConstructor: ErroredObserver as FileSystemObserverConstructor,
        }
      );

      emittedCallback!([makeRecord('errored', [])], {} as FileSystemObserverInstance);
      expect(disconnected).toBe(true);
      expect(windowListeners.get('focus')?.size ?? 0).toBe(1);

      for (const fn of windowListeners.get('focus') ?? []) {
        fn();
      }
      await new Promise((r) => setTimeout(r, 35));
      expect(refreshCount).toBe(1);

      stop();
    } finally {
      Reflect.set(globalThis, 'window', prevWindow);
      Reflect.set(globalThis, 'document', prevDocument);
    }
  });

  test('falls back to window focus and visibilitychange when FileSystemObserver is unavailable', async () => {
    const windowListeners = new Map<string, Set<() => void>>();
    const docListeners = new Map<string, Set<() => void>>();

    const prevWindow = Reflect.get(globalThis, 'window');
    const prevDocument = Reflect.get(globalThis, 'document');

    const mockWindow = {
      addEventListener: (event: string, fn: () => void) => {
        if (!windowListeners.has(event)) windowListeners.set(event, new Set());
        windowListeners.get(event)!.add(fn);
      },
      removeEventListener: (event: string, fn: () => void) => {
        windowListeners.get(event)?.delete(fn);
      },
    };
    const mockDocument = {
      visibilityState: 'visible',
      addEventListener: (event: string, fn: () => void) => {
        if (!docListeners.has(event)) docListeners.set(event, new Set());
        docListeners.get(event)!.add(fn);
      },
      removeEventListener: (event: string, fn: () => void) => {
        docListeners.get(event)?.delete(fn);
      },
    };

    Reflect.set(globalThis, 'window', mockWindow);
    Reflect.set(globalThis, 'document', mockDocument);

    try {
      let refreshCount = 0;
      const stop = watchDirectory(
        mockRoot,
        () => {
          refreshCount += 1;
        },
        {
          debounceMs: 15,
          observerConstructor: null,
        }
      );

      for (const fn of windowListeners.get('focus') ?? []) {
        fn();
      }
      await new Promise((r) => setTimeout(r, 35));
      expect(refreshCount).toBe(1);

      mockDocument.visibilityState = 'hidden';
      for (const fn of docListeners.get('visibilitychange') ?? []) {
        fn();
      }
      await new Promise((r) => setTimeout(r, 35));
      expect(refreshCount).toBe(1);

      mockDocument.visibilityState = 'visible';
      for (const fn of docListeners.get('visibilitychange') ?? []) {
        fn();
      }
      await new Promise((r) => setTimeout(r, 35));
      expect(refreshCount).toBe(2);

      stop();
      expect(windowListeners.get('focus')?.size ?? 0).toBe(0);
      expect(docListeners.get('visibilitychange')?.size ?? 0).toBe(0);
    } finally {
      Reflect.set(globalThis, 'window', prevWindow);
      Reflect.set(globalThis, 'document', prevDocument);
    }
  });
});
