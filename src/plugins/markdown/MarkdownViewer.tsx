import React, { useState, useEffect, useMemo } from 'react';
import CodeMirror from '@uiw/react-codemirror';
import { markdown } from '@codemirror/lang-markdown';
import { oneDark } from '@codemirror/theme-one-dark';
import { EditorView } from '@codemirror/view';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import rehypeHighlight from 'rehype-highlight';
import rehypeRaw from 'rehype-raw';
import { Group, Panel, Separator } from 'react-resizable-panels';
import type { ViewerProps } from '../../types/plugin';
import { useTheme } from '../../context/ThemeContext';
import { useEditorSettings } from '../../context/EditorSettingsContext';
import { getStoredViewMode, type MarkdownViewMode } from '../../services/storage/settings';
import { useRelativeAssets } from '../../hooks/useRelativeAssets';
import { RelativeAssetsBanner } from '../../components/common/RelativeAssetsBanner';
import { ResolvedSource } from '../../components/common/ResolvedSource';
import { FrontmatterView } from './FrontmatterView';
import { parseFrontmatter } from './frontmatter';

export const MarkdownViewer: React.FC<ViewerProps> = ({ tab, onContentChange, onSave }) => {
  const { resolvedTheme } = useTheme();
  const { isWrapText } = useEditorSettings();
  const [viewMode, setViewMode] = useState<MarkdownViewMode>(getStoredViewMode());

  // Listen for view mode changes triggered by toolbar
  useEffect(() => {
    const handler = (e: Event) => {
      const customEvent = e as CustomEvent<MarkdownViewMode>;
      if (customEvent.detail) {
        setViewMode(customEvent.detail);
      }
    };

    window.addEventListener('viewmd:viewmode-change', handler);
    return () => window.removeEventListener('viewmd:viewmode-change', handler);
  }, []);

  // Listen for Ctrl+S / Cmd+S
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        onSave();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onSave]);

  const rawText = typeof tab.content === 'string' ? tab.content : '';
  const {
    resolveAssetUrl,
    needsFolderAccess,
    localAssetPaths,
    folderError,
    grantFolderAccess,
  } = useRelativeAssets(tab, rawText);

  const { hasFrontmatter, data, raw, error, body } = useMemo(
    () => parseFrontmatter(rawText),
    [rawText]
  );

  const renderEditor = () => (
    <div className="h-full w-full overflow-hidden bg-white dark:bg-[#1e1e1e] flex flex-col">
      <div className="flex-1 overflow-auto">
        <CodeMirror
          value={rawText}
          height="100%"
          className="h-full text-sm"
          theme={resolvedTheme === 'dark' ? oneDark : 'light'}
          extensions={isWrapText ? [markdown(), EditorView.lineWrapping] : [markdown()]}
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
            closeBracketsKeymap: true,
            defaultKeymap: true,
            searchKeymap: true,
            historyKeymap: true,
            foldKeymap: true,
            completionKeymap: true,
            lintKeymap: true,
          }}
        />
      </div>
    </div>
  );

  const renderPreview = () => (
    <div className="h-full w-full flex flex-col bg-white dark:bg-[#0d1117] transition-colors">
      {needsFolderAccess && (
        <RelativeAssetsBanner
          key={tab.id}
          assetPaths={localAssetPaths}
          folderError={folderError}
          onGrantFolderAccess={grantFolderAccess}
        />
      )}
      <div className="flex-1 overflow-y-auto p-8">
        <div className="max-w-4xl mx-auto">
          {hasFrontmatter && (
            <FrontmatterView data={data} raw={raw} error={error} />
          )}
          <article className="markdown-body" data-theme={resolvedTheme}>
            <ReactMarkdown
              remarkPlugins={[remarkGfm]}
              rehypePlugins={[rehypeHighlight, rehypeRaw]}
              components={{
                a: ({ ...props }) => (
                  <a {...props} target="_blank" rel="noopener noreferrer" />
                ),
                img: ({ src, alt, ...props }) => (
                  <img {...props} src={resolveAssetUrl(src)} alt={alt || ''} />
                ),
                video: ({ src, poster, ...props }) => {
                  const resolvedSrc = resolveAssetUrl(src);
                  return (
                    <video
                      key={resolvedSrc ?? 'video'}
                      {...props}
                      src={resolvedSrc}
                      poster={resolveAssetUrl(poster)}
                    />
                  );
                },
                audio: ({ src, ...props }) => {
                  const resolvedSrc = resolveAssetUrl(src);
                  return <audio key={resolvedSrc ?? 'audio'} {...props} src={resolvedSrc} />;
                },
                source: ({ src, ...props }) => (
                  <ResolvedSource {...props} src={resolveAssetUrl(src)} />
                ),
                embed: ({ src, ...props }) => {
                  const resolvedSrc = resolveAssetUrl(src);
                  return <embed key={resolvedSrc ?? 'embed'} {...props} src={resolvedSrc} />;
                },
                iframe: ({ src, ...props }) => {
                  const resolvedSrc = resolveAssetUrl(src);
                  return <iframe key={resolvedSrc ?? 'iframe'} {...props} src={resolvedSrc} />;
                },
              }}
            >
              {body || (hasFrontmatter ? '' : '*No content*')}
            </ReactMarkdown>
          </article>
        </div>
      </div>
    </div>
  );

  if (viewMode === 'edit') {
    return <div className="h-full w-full">{renderEditor()}</div>;
  }

  if (viewMode === 'preview') {
    return <div className="h-full w-full">{renderPreview()}</div>;
  }

  // Split View (Default)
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
