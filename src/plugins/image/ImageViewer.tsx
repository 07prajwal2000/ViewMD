import React, { useEffect, useMemo, useState } from 'react';
import CodeMirror from '@uiw/react-codemirror';
import { oneDark } from '@codemirror/theme-one-dark';
import { EditorView } from '@codemirror/view';
import { Group, Panel, Separator } from 'react-resizable-panels';
import { ZoomIn, ZoomOut, RotateCcw, AlertCircle } from 'lucide-react';
import type { ViewerProps } from '../../types/plugin';
import { useTheme } from '../../context/ThemeContext';
import { useEditorSettings } from '../../context/EditorSettingsContext';
import {
  formatBytes,
  getStoredImageViewMode,
  isSvgFile,
  type ImageViewMode,
} from './utils';

const ZOOM_STEPS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4];

export const ImageViewer: React.FC<ViewerProps> = ({ tab, onContentChange, onSave }) => {
  const { resolvedTheme } = useTheme();
  const { isWrapText } = useEditorSettings();
  const isSvg = isSvgFile(tab.name);

  const [viewMode, setViewMode] = useState<ImageViewMode>(getStoredImageViewMode);
  const [zoom, setZoom] = useState<number | 'fit'>('fit');
  const [dimensions, setDimensions] = useState<{ width: number; height: number } | null>(null);
  const [hasError, setHasError] = useState(false);

  // Sync view mode from toolbar (for SVG files)
  useEffect(() => {
    const handler = (e: Event) => {
      const customEvent = e as CustomEvent<ImageViewMode>;
      if (customEvent.detail) {
        setViewMode(customEvent.detail);
      }
    };

    window.addEventListener('viewmd:image-viewmode-change', handler);
    return () => window.removeEventListener('viewmd:image-viewmode-change', handler);
  }, []);

  // Listen for Ctrl+S / Cmd+S when editing SVG
  useEffect(() => {
    if (!isSvg) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        onSave();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isSvg, onSave]);

  const rawText = typeof tab.content === 'string' ? tab.content : '';

  const imageBlob = useMemo(() => {
    if (tab.content instanceof Blob) {
      return tab.content;
    }
    if (isSvg && typeof tab.content === 'string') {
      return new Blob([tab.content], { type: 'image/svg+xml' });
    }
    return null;
  }, [tab.content, isSvg]);

  const [blobUrl, setBlobUrl] = useState<string | null>(null);

  useEffect(() => {
    setHasError(false);
    setDimensions(null);

    if (!imageBlob) {
      setBlobUrl(null);
      return;
    }

    const url = URL.createObjectURL(imageBlob);
    setBlobUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [imageBlob]);

  const handleZoomIn = () => {
    const current = zoom === 'fit' ? 1 : zoom;
    const next = ZOOM_STEPS.find((z) => z > current + 0.01);
    setZoom(next ?? ZOOM_STEPS[ZOOM_STEPS.length - 1]);
  };

  const handleZoomOut = () => {
    const current = zoom === 'fit' ? 1 : zoom;
    const prev = [...ZOOM_STEPS].reverse().find((z) => z < current - 0.01);
    setZoom(prev ?? ZOOM_STEPS[0]);
  };

  const checkerboardBg =
    resolvedTheme === 'dark'
      ? {
          backgroundImage:
            'linear-gradient(45deg, #1b2028 25%, transparent 25%), linear-gradient(-45deg, #1b2028 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #1b2028 75%), linear-gradient(-45deg, transparent 75%, #1b2028 75%)',
          backgroundSize: '20px 20px',
          backgroundPosition: '0 0, 0 10px, 10px -10px, -10px 0px',
          backgroundColor: '#13171d',
        }
      : {
          backgroundImage:
            'linear-gradient(45deg, #f0f2f5 25%, transparent 25%), linear-gradient(-45deg, #f0f2f5 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #f0f2f5 75%), linear-gradient(-45deg, transparent 75%, #f0f2f5 75%)',
          backgroundSize: '20px 20px',
          backgroundPosition: '0 0, 0 10px, 10px -10px, -10px 0px',
          backgroundColor: '#ffffff',
        };

  const renderPreview = () => (
    <div className="h-full w-full flex flex-col overflow-hidden bg-gray-50 dark:bg-[#0d1117]">
      {/* Image status & zoom bar */}
      <div className="h-9 px-3 border-b border-gray-200 dark:border-gray-800 bg-white dark:bg-[#161b22] flex items-center justify-between text-xs text-gray-500 dark:text-gray-400 shrink-0 select-none">
        <div className="flex items-center gap-3">
          {dimensions && (
            <span className="font-mono">
              {dimensions.width} × {dimensions.height} px
            </span>
          )}
          {imageBlob && (
            <span className="text-gray-400 dark:text-gray-500">
              {formatBytes(imageBlob.size)}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={handleZoomOut}
            title="Zoom Out"
            className="p-1 rounded hover:bg-gray-100 dark:hover:bg-gray-800 text-gray-600 dark:text-gray-300 cursor-pointer"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setZoom(zoom === 'fit' ? 1 : 'fit')}
            title={zoom === 'fit' ? 'Switch to 100%' : 'Fit to view'}
            className="px-2 py-0.5 rounded hover:bg-gray-100 dark:hover:bg-gray-800 font-mono text-[11px] text-gray-700 dark:text-gray-200 cursor-pointer min-w-[48px] text-center"
          >
            {zoom === 'fit' ? 'Fit' : `${Math.round(zoom * 100)}%`}
          </button>
          <button
            type="button"
            onClick={handleZoomIn}
            title="Zoom In"
            className="p-1 rounded hover:bg-gray-100 dark:hover:bg-gray-800 text-gray-600 dark:text-gray-300 cursor-pointer"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
          {zoom !== 'fit' && (
            <button
              type="button"
              onClick={() => setZoom('fit')}
              title="Reset to Fit"
              className="p-1 rounded hover:bg-gray-100 dark:hover:bg-gray-800 text-gray-600 dark:text-gray-300 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Image Canvas */}
      <div
        className="flex-1 overflow-auto flex items-center justify-center p-6"
        style={checkerboardBg}
      >
        {hasError ? (
          <div className="flex flex-col items-center gap-2 text-rose-500 bg-white/90 dark:bg-gray-900/90 px-4 py-3 rounded-lg border border-rose-200 dark:border-rose-900/50 shadow-xs text-xs">
            <AlertCircle className="w-5 h-5" />
            <span>
              {isSvg
                ? 'Unable to render SVG — check markup for syntax errors.'
                : 'Unable to display this image file.'}
            </span>
          </div>
        ) : blobUrl ? (
          <img
            src={blobUrl}
            alt={tab.name}
            onLoad={(e) => {
              const img = e.currentTarget;
              setDimensions({ width: img.naturalWidth, height: img.naturalHeight });
              setHasError(false);
            }}
            onError={() => setHasError(true)}
            style={
              zoom === 'fit'
                ? { maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }
                : {
                    width: dimensions ? `${dimensions.width * zoom}px` : undefined,
                    height: dimensions ? `${dimensions.height * zoom}px` : undefined,
                    maxWidth: 'none',
                    maxHeight: 'none',
                    transform: dimensions ? undefined : `scale(${zoom})`,
                  }
            }
            className="select-none shadow-sm"
          />
        ) : (
          <div className="text-xs text-gray-400">Loading image...</div>
        )}
      </div>
    </div>
  );

  if (!isSvg) {
    return <div className="h-full w-full">{renderPreview()}</div>;
  }

  const renderEditor = () => (
    <div className="h-full w-full overflow-hidden bg-white dark:bg-[#1e1e1e] flex flex-col">
      <div className="flex-1 overflow-auto">
        <CodeMirror
          value={rawText}
          height="100%"
          className="h-full text-sm font-mono"
          theme={resolvedTheme === 'dark' ? oneDark : 'light'}
          extensions={isWrapText ? [EditorView.lineWrapping] : []}
          onChange={(val) => onContentChange(val)}
          basicSetup={{
            lineNumbers: true,
            highlightActiveLineGutter: true,
            highlightSpecialChars: true,
            history: true,
            foldGutter: true,
            drawSelection: true,
            dropCursor: true,
            allowMultipleSelections: true,
            indentOnInput: true,
            syntaxHighlighting: true,
            bracketMatching: true,
            closeBrackets: true,
            autocompletion: true,
            rectangularSelection: true,
            crosshairCursor: true,
            highlightActiveLine: true,
            highlightSelectionMatches: true,
            defaultKeymap: true,
            searchKeymap: true,
            historyKeymap: true,
            foldKeymap: true,
          }}
        />
      </div>
    </div>
  );

  if (viewMode === 'edit') {
    return <div className="h-full w-full">{renderEditor()}</div>;
  }

  if (viewMode === 'preview') {
    return <div className="h-full w-full">{renderPreview()}</div>;
  }

  return (
    <div className="h-full w-full select-text">
      <Group orientation="horizontal" className="h-full w-full">
        <Panel defaultSize="50%" minSize="20%" className="h-full">
          {renderEditor()}
        </Panel>
        <Separator className="relative w-1 bg-gray-200 dark:bg-gray-800 hover:bg-blue-500 active:bg-blue-600 transition-colors cursor-col-resize z-10 after:absolute after:inset-y-0 after:-left-2 after:-right-2 after:content-['']" />
        <Panel defaultSize="50%" minSize="20%" className="h-full">
          {renderPreview()}
        </Panel>
      </Group>
    </div>
  );
};
