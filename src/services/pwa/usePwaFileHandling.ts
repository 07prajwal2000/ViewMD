import { useEffect, useRef } from 'react';
import { useTabs } from '../../context/TabsContext';
import {
  registerPwaLaunchConsumer,
  type LaunchQueueInterface,
} from './pwaLaunch';

export function usePwaFileHandling() {
  const { openFile, openFileFromDisk } = useTabs();
  const openFileRef = useRef(openFile);
  const openFileFromDiskRef = useRef(openFileFromDisk);

  useEffect(() => {
    openFileRef.current = openFile;
    openFileFromDiskRef.current = openFileFromDisk;
  }, [openFile, openFileFromDisk]);

  useEffect(() => {
    // 1. Register Service Worker for offline capabilities & PWA installation
    let removeLoadListener: (() => void) | undefined;
    if ('serviceWorker' in navigator && window.location.protocol.startsWith('http')) {
      const registerSw = () => {
        navigator.serviceWorker
          .register('./sw.js')
          .then((reg) => {
            console.log('[PWA] Service Worker registered with scope:', reg.scope);
          })
          .catch((err) => {
            console.warn('[PWA] Service Worker registration failed:', err);
          });
      };

      if (document.readyState === 'complete') {
        registerSw();
      } else {
        window.addEventListener('load', registerSw, { once: true });
        removeLoadListener = () => window.removeEventListener('load', registerSw);
      }
    }

    // 2. Register W3C File Handling API consumer once on mount via ref so tab state
    // updates never re-register the consumer or capture stale openFile closures.
    const win = window as unknown as { launchQueue?: LaunchQueueInterface };
    if ('launchQueue' in window) {
      registerPwaLaunchConsumer(win.launchQueue, () => openFileRef.current);
    }

    // 3. Global shortcut Ctrl+O / Cmd+O to open file(s)
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'o') {
        e.preventDefault();
        openFileFromDiskRef.current();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      removeLoadListener?.();
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  return { openFileFromDisk };
}
