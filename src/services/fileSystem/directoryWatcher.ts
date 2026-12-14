import { IGNORED_NAMES } from './directoryTree';

export type FileSystemChangeType =
  | 'appeared'
  | 'disappeared'
  | 'errored'
  | 'modified'
  | 'moved'
  | 'unknown';

export interface FileSystemChangeRecord {
  readonly changedHandle: FileSystemHandle | null;
  readonly relativePathComponents: readonly string[];
  readonly root: FileSystemHandle;
  readonly type: FileSystemChangeType;
  readonly relativePathMovedFrom?: readonly string[];
}

export interface FileSystemObserverInstance {
  observe(
    handle: FileSystemHandle,
    options?: { recursive?: boolean }
  ): Promise<void>;
  disconnect(): void;
}

export type FileSystemObserverConstructor = new (
  callback: (
    records: FileSystemChangeRecord[],
    observer: FileSystemObserverInstance
  ) => void
) => FileSystemObserverInstance;

export interface WatchDirectoryOptions {
  debounceMs?: number;
  observerConstructor?: FileSystemObserverConstructor | null;
  onError?: (error: unknown) => void;
}

function getDefaultObserverConstructor(): FileSystemObserverConstructor | null {
  const candidate = Reflect.get(globalThis, 'FileSystemObserver');
  if (typeof candidate === 'function') {
    return candidate as FileSystemObserverConstructor;
  }
  return null;
}

export function isIgnoredRelativePath(components: readonly string[]): boolean {
  return components.some((segment) => IGNORED_NAMES.has(segment));
}

/**
 * Returns true if any change record affects the visible workspace file tree.
 * Ignores content-only edits (`modified`) and changes inside ignored folders
 * like `.git` or `node_modules`.
 */
export function shouldRefreshTreeForRecords(
  records: readonly FileSystemChangeRecord[]
): boolean {
  for (const record of records) {
    if (record.type === 'unknown') {
      return true;
    }

    if (record.type === 'appeared' || record.type === 'disappeared') {
      if (!isIgnoredRelativePath(record.relativePathComponents)) {
        return true;
      }
      continue;
    }

    if (record.type === 'moved') {
      if (!isIgnoredRelativePath(record.relativePathComponents)) {
        return true;
      }
      if (
        record.relativePathMovedFrom &&
        !isIgnoredRelativePath(record.relativePathMovedFrom)
      ) {
        return true;
      }
    }
  }

  return false;
}

/**
 * Watches a directory handle for structural file/folder changes using
 * `FileSystemObserver` when supported, falling back to window focus and
 * visibility listeners if the API is unavailable or errors out.
 */
export function watchDirectory(
  dirHandle: FileSystemDirectoryHandle,
  onTreeChange: () => void,
  options: WatchDirectoryOptions = {}
): () => void {
  const debounceMs = options.debounceMs ?? 250;
  const ObserverCtor =
    options.observerConstructor !== undefined
      ? options.observerConstructor
      : getDefaultObserverConstructor();

  let disposed = false;
  let debounceTimer: ReturnType<typeof setTimeout> | null = null;
  let observer: FileSystemObserverInstance | null = null;
  let cleanupFallback: (() => void) | null = null;

  const scheduleRefresh = () => {
    if (disposed) return;
    if (debounceTimer !== null) {
      clearTimeout(debounceTimer);
    }
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      if (!disposed) {
        onTreeChange();
      }
    }, debounceMs);
  };

  const attachFocusFallback = () => {
    if (disposed || cleanupFallback) return;
    if (typeof window === 'undefined' || typeof document === 'undefined') {
      return;
    }

    const handleFocus = () => {
      scheduleRefresh();
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        scheduleRefresh();
      }
    };

    window.addEventListener('focus', handleFocus);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    cleanupFallback = () => {
      window.removeEventListener('focus', handleFocus);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  };

  if (ObserverCtor) {
    try {
      const instance = new ObserverCtor((records) => {
        if (disposed) return;

        if (records.some((record) => record.type === 'errored')) {
          instance.disconnect();
          if (observer === instance) {
            observer = null;
          }
          attachFocusFallback();
          return;
        }

        if (shouldRefreshTreeForRecords(records)) {
          scheduleRefresh();
        }
      });

      observer = instance;
      instance.observe(dirHandle, { recursive: true }).then(
        () => {
          if (disposed) {
            instance.disconnect();
          }
        },
        (err: unknown) => {
          if (observer === instance) {
            observer = null;
          }
          options.onError?.(err);
          attachFocusFallback();
        }
      );
    } catch (err: unknown) {
      observer = null;
      options.onError?.(err);
      attachFocusFallback();
    }
  } else {
    attachFocusFallback();
  }

  return () => {
    disposed = true;
    if (debounceTimer !== null) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
    if (observer) {
      observer.disconnect();
      observer = null;
    }
    if (cleanupFallback) {
      cleanupFallback();
      cleanupFallback = null;
    }
  };
}
