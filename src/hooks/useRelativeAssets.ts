import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import type { TabItem } from '../types/plugin';
import { useWorkspace } from '../context/WorkspaceContext';
import { useTabs } from '../context/TabsContext';
import { openAssetDirectoryPicker } from '../services/fileSystem/fileAccess';
import {
  collectRelativeAssetPaths,
  extractHashFragment,
  isLocalRelativeAssetPath,
  isRelativeAssetPath,
  normalizeRelativeAssetPath,
  readRelativeAssetBlob,
  resolveUrlAgainstOrigin,
} from '../services/fileSystem/relativeAssets';

const dirHandleIds = new WeakMap<FileSystemDirectoryHandle, number>();
let nextDirHandleId = 1;

function getDirHandleId(handle: FileSystemDirectoryHandle): number {
  let id = dirHandleIds.get(handle);
  if (id === undefined) {
    id = nextDirHandleId++;
    dirHandleIds.set(handle, id);
  }
  return id;
}

interface ResolvedBase {
  dirHandle: FileSystemDirectoryHandle;
  docPath: string;
  scopeKey: string;
}

export interface UseRelativeAssetsResult {
  resolveAssetUrl: (src: string | undefined) => string | undefined;
  needsFolderAccess: boolean;
  localAssetPaths: string[];
  folderError: string | null;
  grantFolderAccess: () => Promise<void>;
}

/**
 * Resolves relative image, video, audio, embed, iframe, and CSS background assets
 * for a Markdown or presentation tab:
 * - Remote URL tabs (`originUrl`): resolved directly via `new URL(src, originUrl)`.
 * - Workspace or folder-granted tabs: read from disk via `FileSystemDirectoryHandle`
 *   and served as managed `blob:` URLs (revoked on directory change or unmount).
 * - Standalone disk files without a folder: exposes `needsFolderAccess` + `grantFolderAccess`.
 */
export function useRelativeAssets(tab: TabItem, content: string): UseRelativeAssetsResult {
  const { currentDirectory } = useWorkspace();
  const { setTabAssetDirHandle } = useTabs();

  const [resolvedBase, setResolvedBase] = useState<ResolvedBase | null>(null);
  const [isCheckingBase, setIsCheckingBase] = useState<boolean>(false);
  const [folderError, setFolderError] = useState<string | null>(null);

  const assetPaths = useMemo(() => collectRelativeAssetPaths(content), [content]);
  const localAssetPaths = useMemo(
    () => assetPaths.filter(isLocalRelativeAssetPath),
    [assetPaths]
  );

  // Determine the base directory handle and document path relative to it
  useEffect(() => {
    let cancelled = false;

    const resolveBase = async () => {
      if (tab.originUrl || tab.isLocal || tab.isInMemory) {
        setResolvedBase(null);
        setIsCheckingBase(false);
        return;
      }

      const candidateDir = tab.assetDirHandle ?? currentDirectory;
      if (!candidateDir) {
        setResolvedBase(null);
        setIsCheckingBase(false);
        return;
      }

      if (tab.fileHandle && typeof candidateDir.resolve === 'function') {
        setIsCheckingBase(true);
        try {
          const segments = await candidateDir.resolve(tab.fileHandle);
          if (cancelled) return;
          if (segments && segments.length > 0) {
            const docPath = segments.join('/');
            setResolvedBase({
              dirHandle: candidateDir,
              docPath,
              scopeKey: `${getDirHandleId(candidateDir)}:${docPath}`,
            });
          } else if (tab.assetDirHandle) {
            // Explicitly granted handle fallback if resolve() returned null
            setResolvedBase({
              dirHandle: tab.assetDirHandle,
              docPath: tab.name,
              scopeKey: `${getDirHandleId(tab.assetDirHandle)}:${tab.name}`,
            });
          } else {
            // Standalone file opened outside the currently open workspace folder
            setResolvedBase(null);
          }
        } catch {
          if (cancelled) return;
          setResolvedBase(
            tab.assetDirHandle
              ? {
                  dirHandle: tab.assetDirHandle,
                  docPath: tab.name,
                  scopeKey: `${getDirHandleId(tab.assetDirHandle)}:${tab.name}`,
                }
              : null
          );
        } finally {
          if (!cancelled) setIsCheckingBase(false);
        }
        return;
      }

      // No fileHandle (unlikely for disk tab) — fall back to tab.path within currentDirectory
      setResolvedBase({
        dirHandle: candidateDir,
        docPath: tab.path,
        scopeKey: `${getDirHandleId(candidateDir)}:${tab.path}`,
      });
      setIsCheckingBase(false);
    };

    void resolveBase();

    return () => {
      cancelled = true;
    };
  }, [tab.originUrl, tab.isLocal, tab.isInMemory, tab.assetDirHandle, tab.fileHandle, tab.name, tab.path, currentDirectory]);

  const scopeKey = resolvedBase?.scopeKey ?? '';
  const cacheRef = useRef<{
    scopeKey: string;
    urls: Map<string, string>;
    missing: Set<string>;
    inFlight: Set<string>;
  }>({
    scopeKey: '',
    urls: new Map(),
    missing: new Set(),
    inFlight: new Set(),
  });

  const [blobState, setBlobState] = useState<{ scopeKey: string; urls: Record<string, string> }>({
    scopeKey: '',
    urls: {},
  });

  // Revoke object URLs whenever the base directory/doc changes or on unmount
  useEffect(() => {
    const urlsMap = new Map<string, string>();
    cacheRef.current = {
      scopeKey,
      urls: urlsMap,
      missing: new Set(),
      inFlight: new Set(),
    };

    return () => {
      for (const url of urlsMap.values()) {
        URL.revokeObjectURL(url);
      }
      urlsMap.clear();
    };
  }, [scopeKey]);

  const assetPathsKey = assetPaths.join('\0');

  // Lazily load any newly referenced relative assets into blob URLs
  useEffect(() => {
    if (!resolvedBase || assetPaths.length === 0) return;

    const currentScope = resolvedBase.scopeKey;
    const cache = cacheRef.current;
    if (cache.scopeKey !== currentScope) return;

    const pending: Array<{ normalized: string; raw: string }> = [];
    const seenNormalized = new Set<string>();

    for (const raw of assetPaths) {
      const normalized = normalizeRelativeAssetPath(resolvedBase.docPath, raw);
      if (!normalized || seenNormalized.has(normalized)) continue;
      seenNormalized.add(normalized);
      if (cache.urls.has(normalized) || cache.missing.has(normalized) || cache.inFlight.has(normalized)) {
        continue;
      }
      pending.push({ normalized, raw });
    }

    if (pending.length === 0) return;

    let cancelled = false;

    for (const item of pending) {
      cache.inFlight.add(item.normalized);
    }

    const loadAll = async () => {
      let didUpdate = false;

      await Promise.all(
        pending.map(async ({ normalized, raw }) => {
          try {
            const blob = await readRelativeAssetBlob(
              resolvedBase.dirHandle,
              resolvedBase.docPath,
              raw
            );

            if (cacheRef.current.scopeKey !== currentScope) {
              return;
            }

            if (!blob) {
              cacheRef.current.missing.add(normalized);
              return;
            }

            const blobUrl = URL.createObjectURL(blob);
            cacheRef.current.urls.set(normalized, blobUrl);
            didUpdate = true;
          } catch (err) {
            console.warn(`ViewMD: Failed to load relative asset "${raw}":`, err);
            if (cacheRef.current.scopeKey === currentScope) {
              cacheRef.current.missing.add(normalized);
            }
          } finally {
            if (cacheRef.current.scopeKey === currentScope) {
              cacheRef.current.inFlight.delete(normalized);
            }
          }
        })
      );

      if (!cancelled && didUpdate && cacheRef.current.scopeKey === currentScope) {
        const snapshot: Record<string, string> = {};
        for (const [k, v] of cacheRef.current.urls.entries()) {
          snapshot[k] = v;
        }
        setBlobState({ scopeKey: currentScope, urls: snapshot });
      }
    };

    void loadAll();

    return () => {
      cancelled = true;
    };
    // assetPathsKey uniquely captures changes in assetPaths content
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resolvedBase, assetPathsKey]);

  const activeBlobMap = blobState.scopeKey === scopeKey ? blobState.urls : null;

  const resolveAssetUrl = useCallback(
    (src: string | undefined): string | undefined => {
      if (!src) return undefined;
      if (!isRelativeAssetPath(src)) return src;

      if (tab.originUrl) {
        return resolveUrlAgainstOrigin(src, tab.originUrl);
      }

      if (!resolvedBase || !activeBlobMap) {
        return undefined;
      }

      const normalized = normalizeRelativeAssetPath(resolvedBase.docPath, src);
      if (!normalized) return undefined;

      const blobUrl = activeBlobMap[normalized];
      if (!blobUrl) return undefined;

      return `${blobUrl}${extractHashFragment(src)}`;
    },
    [tab.originUrl, resolvedBase, activeBlobMap]
  );

  const grantFolderAccess = useCallback(async () => {
    setFolderError(null);
    try {
      const dirHandle = await openAssetDirectoryPicker(tab.fileHandle ?? undefined);
      if (!dirHandle) return;

      if (tab.fileHandle && typeof dirHandle.resolve === 'function') {
        try {
          const segments = await dirHandle.resolve(tab.fileHandle);
          if (!segments || segments.length === 0) {
            setFolderError(
              `Selected folder does not contain "${tab.name}". Please choose the folder containing this file.`
            );
            return;
          }
        } catch {
          // Proceed even if resolve() isn't supported by a custom handle implementation
        }
      }

      setTabAssetDirHandle(tab.id, dirHandle);
    } catch (err) {
      setFolderError(err instanceof Error ? err.message : 'Failed to open folder.');
    }
  }, [tab.id, tab.name, tab.fileHandle, setTabAssetDirHandle]);

  const needsFolderAccess =
    Boolean(tab.fileHandle) &&
    !tab.originUrl &&
    !resolvedBase &&
    !isCheckingBase &&
    localAssetPaths.length > 0;

  return {
    resolveAssetUrl,
    needsFolderAccess,
    localAssetPaths,
    folderError,
    grantFolderAccess,
  };
}
