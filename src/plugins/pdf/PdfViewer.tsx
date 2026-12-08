import React, { useEffect, useRef, useState } from 'react';
import type { ViewerProps } from '../../types/plugin';

export const PdfViewer: React.FC<ViewerProps> = ({ tab }) => {
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const iframeRef = useRef<HTMLIFrameElement>(null);

  useEffect(() => {
    let url: string | null = null;

    if (tab.content instanceof Blob) {
      url = URL.createObjectURL(tab.content);
      setBlobUrl(url);
    }

    return () => {
      if (url) {
        URL.revokeObjectURL(url);
      }
    };
  }, [tab.content]);

  useEffect(() => {
    const reclaimFocus = () => {
      // Chrome's PDF viewer inside an iframe swallows Ctrl+W and closes the whole PWA window.
      // Reclaim focus to the host window whenever focus enters the iframe while the app is active.
      setTimeout(() => {
        if (document.hasFocus() && document.activeElement === iframeRef.current) {
          iframeRef.current?.blur();
          window.focus();
        }
      }, 0);
    };

    window.addEventListener('blur', reclaimFocus);
    return () => window.removeEventListener('blur', reclaimFocus);
  }, []);

  if (!blobUrl) {
    return (
      <div className="h-full w-full flex items-center justify-center text-gray-400">
        Loading PDF...
      </div>
    );
  }

  return (
    <div className="h-full w-full bg-gray-100 dark:bg-gray-900 flex flex-col">
      <iframe
        ref={iframeRef}
        src={blobUrl}
        title={tab.name}
        onLoad={() => {
          if (document.hasFocus() && document.activeElement === iframeRef.current) {
            iframeRef.current?.blur();
            window.focus();
          }
        }}
        className="w-full h-full border-none"
      />
    </div>
  );
};
