import React, { useEffect, useMemo, useRef, useState } from 'react';
import CodeMirror from '@uiw/react-codemirror';
import { oneDark } from '@codemirror/theme-one-dark';
import { EditorView } from '@codemirror/view';
import { Group, Panel, Separator } from 'react-resizable-panels';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Edit3,
  Info,
  RotateCcw,
  Search,
  X,
} from 'lucide-react';
import type { ViewerProps } from '../../types/plugin';
import { useTheme } from '../../context/ThemeContext';
import { useEditorSettings } from '../../context/EditorSettingsContext';
import { parseCsv, type CsvParseResult, type CsvViewMode } from './parser';
import {
  computeAutoFitColumnWidth,
  computeInitialColumnWidths,
  filterCsvRows,
  getStoredCsvViewMode,
  MAX_COLUMN_WIDTH,
  MIN_COLUMN_WIDTH,
  ROW_NUMBER_COL_WIDTH,
  setStoredCsvViewMode,
  sortCsvRows,
  type SortDirection,
} from './utils';

function renderHighlightedText(text: string, query: string): React.ReactNode {
  const trimmed = query.trim();
  if (!trimmed) return text;

  const lowerText = text.toLowerCase();
  const lowerQuery = trimmed.toLowerCase();
  const parts: React.ReactNode[] = [];
  let cursor = 0;
  let matchIdx = lowerText.indexOf(lowerQuery, cursor);

  if (matchIdx === -1) return text;

  while (matchIdx !== -1) {
    if (matchIdx > cursor) {
      parts.push(text.slice(cursor, matchIdx));
    }
    const matchEnd = matchIdx + trimmed.length;
    parts.push(
      <mark
        key={`${matchIdx}-${matchEnd}`}
        className="bg-amber-300/60 dark:bg-amber-500/35 text-inherit rounded-xs px-0.5"
      >
        {text.slice(matchIdx, matchEnd)}
      </mark>
    );
    cursor = matchEnd;
    matchIdx = lowerText.indexOf(lowerQuery, cursor);
  }

  if (cursor < text.length) {
    parts.push(text.slice(cursor));
  }

  return parts;
}

interface CsvPreviewPaneProps {
  parsed: CsvParseResult;
  isWrapText: boolean;
  onSwitchToEdit: () => void;
}

const CsvPreviewPane: React.FC<CsvPreviewPaneProps> = ({
  parsed,
  isWrapText,
  onSwitchToEdit,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [searchColumn, setSearchColumn] = useState<number | 'all'>('all');
  const [sortState, setSortState] = useState<{
    column: number | null;
    direction: SortDirection;
  }>({ column: null, direction: null });
  const [widthOverrides, setWidthOverrides] = useState<Record<number, number>>({});
  const [resizingColIdx, setResizingColIdx] = useState<number | null>(null);
  const cleanupDragRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      if (cleanupDragRef.current) {
        cleanupDragRef.current();
      }
    };
  }, []);

  const autoWidths = useMemo(
    () => computeInitialColumnWidths(parsed.headers, parsed.rows),
    [parsed.headers, parsed.rows]
  );

  const columnWidths = useMemo(
    () => parsed.headers.map((_, idx) => widthOverrides[idx] ?? autoWidths[idx] ?? 120),
    [parsed.headers, widthOverrides, autoWidths]
  );

  const totalTableWidth = useMemo(
    () => ROW_NUMBER_COL_WIDTH + columnWidths.reduce((sum, w) => sum + w, 0),
    [columnWidths]
  );

  const activeSearchColumn =
    searchColumn !== 'all' && searchColumn >= parsed.headers.length ? 'all' : searchColumn;

  const activeSortColumn =
    sortState.column !== null && sortState.column < parsed.headers.length
      ? sortState.column
      : null;

  const filteredRows = useMemo(
    () => filterCsvRows(parsed.rows, searchQuery, activeSearchColumn),
    [parsed.rows, searchQuery, activeSearchColumn]
  );

  const displayRows = useMemo(
    () => sortCsvRows(filteredRows, activeSortColumn, activeSortColumn !== null ? sortState.direction : null),
    [filteredRows, activeSortColumn, sortState.direction]
  );

  if (!parsed.isValid) {
    return (
      <div className="h-full w-full flex flex-col items-center justify-center p-8 text-center bg-gray-50/50 dark:bg-[#0d1117] select-none">
        <div className="w-12 h-12 rounded-2xl bg-rose-50 dark:bg-rose-950/40 text-rose-500 flex items-center justify-center mb-4 border border-rose-200/70 dark:border-rose-900/50 shadow-xs">
          <AlertTriangle className="w-6 h-6" />
        </div>
        <h3 className="text-sm font-semibold text-gray-900 dark:text-gray-100 mb-1.5">
          Unable to Preview CSV
        </h3>
        <p className="text-xs text-gray-500 dark:text-gray-400 max-w-md mb-5 leading-relaxed">
          {parsed.error || 'This file is corrupted or not properly formatted as CSV.'}
        </p>
        <button
          type="button"
          onClick={onSwitchToEdit}
          className="flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium bg-gray-200 hover:bg-gray-300 dark:bg-gray-800 dark:hover:bg-gray-700 text-gray-800 dark:text-gray-200 rounded-lg transition-colors cursor-pointer"
        >
          <Edit3 className="w-3.5 h-3.5" />
          <span>Switch to Edit Mode</span>
        </button>
      </div>
    );
  }

  const hasCustomWidths = Object.keys(widthOverrides).length > 0;

  const handleSortToggle = (colIdx: number) => {
    setSortState((prev) => {
      if (prev.column !== colIdx) {
        return { column: colIdx, direction: 'asc' };
      }
      if (prev.direction === 'asc') {
        return { column: colIdx, direction: 'desc' };
      }
      return { column: null, direction: null };
    });
  };

  const handleResizeStart = (e: React.MouseEvent, colIdx: number) => {
    e.preventDefault();
    e.stopPropagation();

    if (cleanupDragRef.current) {
      cleanupDragRef.current();
    }

    const startX = e.clientX;
    const startWidth = columnWidths[colIdx] ?? 120;
    const previousCursor = document.body.style.cursor;
    const previousUserSelect = document.body.style.userSelect;

    setResizingColIdx(colIdx);
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';

    const handleMouseMove = (moveEvent: MouseEvent) => {
      const delta = moveEvent.clientX - startX;
      const nextWidth = Math.max(MIN_COLUMN_WIDTH, Math.min(MAX_COLUMN_WIDTH, startWidth + delta));
      setWidthOverrides((prev) => ({ ...prev, [colIdx]: nextWidth }));
    };

    const stopResize = () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', stopResize);
      document.body.style.cursor = previousCursor;
      document.body.style.userSelect = previousUserSelect;
      setResizingColIdx(null);
      cleanupDragRef.current = null;
    };

    cleanupDragRef.current = stopResize;
    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', stopResize);
  };

  const handleResizeDoubleClick = (e: React.MouseEvent, colIdx: number) => {
    e.preventDefault();
    e.stopPropagation();
    const fitWidth = computeAutoFitColumnWidth(parsed.headers[colIdx], parsed.rows, colIdx);
    setWidthOverrides((prev) => ({ ...prev, [colIdx]: fitWidth }));
  };

  const cleanupSummaryParts: string[] = [];
  if (parsed.cleanedRowsCount > 0) {
    cleanupSummaryParts.push(
      `cleaned ${parsed.cleanedRowsCount} ${parsed.cleanedRowsCount === 1 ? 'row' : 'rows'}`
    );
  }
  if (parsed.skippedColumnsCount > 0) {
    cleanupSummaryParts.push(
      `skipped ${parsed.skippedColumnsCount} extra ${parsed.skippedColumnsCount === 1 ? 'column' : 'columns'}`
    );
  }
  if (parsed.skippedRowsCount > 0) {
    cleanupSummaryParts.push(
      `skipped ${parsed.skippedRowsCount} corrupted ${parsed.skippedRowsCount === 1 ? 'row' : 'rows'}`
    );
  }

  return (
    <div className="h-full w-full flex flex-col bg-white dark:bg-[#0d1117] overflow-hidden">
      {/* Search Filter & Table Controls Bar */}
      <div className="px-3 py-2 border-b border-gray-200 dark:border-gray-800 bg-gray-50/80 dark:bg-[#161b22] flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 flex-1 min-w-[220px] max-w-xl">
          <div className="relative flex-1">
            <Search className="w-3.5 h-3.5 text-gray-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape' && searchQuery) {
                  e.stopPropagation();
                  setSearchQuery('');
                }
              }}
              placeholder="Filter rows..."
              aria-label="Filter CSV rows"
              className="w-full pl-8 pr-7 py-1 text-xs rounded-md bg-white dark:bg-[#0d1117] border border-gray-300 dark:border-gray-700 text-gray-900 dark:text-gray-100 placeholder:text-gray-400 focus:outline-hidden focus:border-blue-500 dark:focus:border-blue-500"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                title="Clear filter"
                className="absolute right-1.5 top-1/2 -translate-y-1/2 p-0.5 rounded text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>

          <select
            value={activeSearchColumn === 'all' ? 'all' : String(activeSearchColumn)}
            onChange={(e) => {
              const val = e.target.value;
              setSearchColumn(val === 'all' ? 'all' : Number(val));
            }}
            aria-label="Filter column"
            className="px-2 py-1 text-xs rounded-md bg-white dark:bg-[#0d1117] border border-gray-300 dark:border-gray-700 text-gray-700 dark:text-gray-200 focus:outline-hidden focus:border-blue-500 max-w-[160px] cursor-pointer"
          >
            <option value="all">All columns</option>
            {parsed.headers.map((header, idx) => (
              <option key={`${idx}-${header}`} value={String(idx)}>
                {header || `Column ${idx + 1}`}
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-2 text-xs text-gray-500 dark:text-gray-400 select-none">
          <span>
            {searchQuery.trim()
              ? `Showing ${displayRows.length} of ${parsed.rows.length} rows`
              : `${parsed.rows.length} ${parsed.rows.length === 1 ? 'row' : 'rows'}`}
            {' • '}
            {parsed.headers.length} {parsed.headers.length === 1 ? 'col' : 'cols'}
          </span>

          {hasCustomWidths && (
            <button
              type="button"
              onClick={() => setWidthOverrides({})}
              title="Reset column widths"
              className="flex items-center gap-1 px-2 py-0.5 rounded bg-gray-200/70 hover:bg-gray-200 dark:bg-gray-800 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-300 transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Reset widths</span>
            </button>
          )}
        </div>
      </div>

      {/* Cleanup Notice Banner (when malformed rows or extra columns were sanitized) */}
      {cleanupSummaryParts.length > 0 && (
        <div className="px-3 py-1.5 bg-amber-50/90 dark:bg-amber-950/30 border-b border-amber-200/80 dark:border-amber-900/50 text-[11px] text-amber-800 dark:text-amber-300 flex items-center gap-2 shrink-0">
          <Info className="w-3.5 h-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
          <span>
            CSV formatting adjusted on later rows: {cleanupSummaryParts.join(', ')}.
          </span>
        </div>
      )}

      {/* Resizable Table Viewport */}
      <div className="flex-1 overflow-auto relative">
        <table
          className="border-collapse text-xs text-left"
          style={{ tableLayout: 'fixed', width: `${totalTableWidth}px`, minWidth: '100%' }}
        >
          <colgroup>
            <col style={{ width: `${ROW_NUMBER_COL_WIDTH}px` }} />
            {columnWidths.map((width, idx) => (
              <col key={`col-${idx}`} style={{ width: `${width}px` }} />
            ))}
          </colgroup>

          <thead className="sticky top-0 z-10 bg-gray-100 dark:bg-[#161b22] shadow-[0_1px_0_0_rgba(229,231,235,1)] dark:shadow-[0_1px_0_0_rgba(31,41,55,1)] select-none">
            <tr>
              <th className="px-2 py-2 text-center font-mono text-[11px] font-medium text-gray-400 dark:text-gray-500 border-r border-gray-200 dark:border-gray-800 sticky left-0 z-20 bg-gray-100 dark:bg-[#161b22]">
                #
              </th>
              {parsed.headers.map((header, colIdx) => {
                const isSorted = activeSortColumn === colIdx && sortState.direction !== null;
                const isResizing = resizingColIdx === colIdx;
                const highlightColumnQuery =
                  activeSearchColumn === 'all' || activeSearchColumn === colIdx
                    ? searchQuery
                    : '';

                return (
                  <th
                    key={`header-${colIdx}`}
                    className="relative group font-semibold text-gray-800 dark:text-gray-200 border-r border-gray-200 dark:border-gray-800 p-0"
                  >
                    <button
                      type="button"
                      onClick={() => handleSortToggle(colIdx)}
                      title={`${header || `Column ${colIdx + 1}`} — Click to sort, drag edge to resize`}
                      className="w-full h-full px-3 py-2 flex items-center justify-between gap-1.5 text-left hover:bg-gray-200/60 dark:hover:bg-gray-800/70 transition-colors cursor-pointer"
                    >
                      <span className="truncate">
                        {renderHighlightedText(
                          header || `Column ${colIdx + 1}`,
                          highlightColumnQuery
                        )}
                      </span>
                      <span className="shrink-0 text-gray-400 dark:text-gray-500">
                        {isSorted ? (
                          sortState.direction === 'asc' ? (
                            <ArrowUp className="w-3 h-3 text-blue-500" />
                          ) : (
                            <ArrowDown className="w-3 h-3 text-blue-500" />
                          )
                        ) : (
                          <ArrowUpDown className="w-3 h-3 opacity-0 group-hover:opacity-70 transition-opacity" />
                        )}
                      </span>
                    </button>

                    {/* Draggable Column Resize Handle */}
                    <div
                      role="separator"
                      aria-orientation="vertical"
                      aria-label={`Resize column ${header || colIdx + 1}`}
                      onMouseDown={(e) => handleResizeStart(e, colIdx)}
                      onDoubleClick={(e) => handleResizeDoubleClick(e, colIdx)}
                      onClick={(e) => e.stopPropagation()}
                      title="Drag to resize column (double-click to auto-fit)"
                      className={`absolute top-0 right-0 h-full w-2 translate-x-1/2 cursor-col-resize z-20 flex items-center justify-center group/handle`}
                    >
                      <div
                        className={`w-0.5 h-full transition-colors ${
                          isResizing
                            ? 'bg-blue-500'
                            : 'bg-transparent group-hover/handle:bg-blue-500/80'
                        }`}
                      />
                    </div>
                  </th>
                );
              })}
            </tr>
          </thead>

          <tbody className="divide-y divide-gray-200/80 dark:divide-gray-800/80">
            {displayRows.length === 0 ? (
              <tr>
                <td
                  colSpan={parsed.headers.length + 1}
                  className="px-4 py-12 text-center text-xs text-gray-500 dark:text-gray-400"
                >
                  {searchQuery.trim() ? (
                    <div className="flex flex-col items-center gap-2">
                      <span>No rows match &ldquo;{searchQuery}&rdquo;.</span>
                      <button
                        type="button"
                        onClick={() => setSearchQuery('')}
                        className="px-2.5 py-1 rounded-md bg-gray-100 hover:bg-gray-200 dark:bg-gray-800 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-300 font-medium cursor-pointer"
                      >
                        Clear filter
                      </button>
                    </div>
                  ) : (
                    <span>This CSV file has headers only and no data rows.</span>
                  )}
                </td>
              </tr>
            ) : (
              displayRows.map(({ row, originalIndex }) => (
                <tr
                  key={`row-${originalIndex}`}
                  className="hover:bg-blue-50/50 dark:hover:bg-blue-950/20 odd:bg-white even:bg-gray-50/40 dark:odd:bg-[#0d1117] dark:even:bg-[#161b22]/35 transition-colors"
                >
                  <td className="px-2 py-1.5 text-center font-mono text-[11px] text-gray-400 dark:text-gray-500 border-r border-gray-200/80 dark:border-gray-800/80 sticky left-0 bg-inherit select-none">
                    {originalIndex + 1}
                  </td>
                  {parsed.headers.map((_, colIdx) => {
                    const cellValue = row[colIdx] ?? '';
                    const shouldHighlight =
                      activeSearchColumn === 'all' || activeSearchColumn === colIdx;

                    return (
                      <td
                        key={`cell-${originalIndex}-${colIdx}`}
                        title={cellValue}
                        className={`px-3 py-1.5 border-r border-gray-200/80 dark:border-gray-800/80 text-gray-800 dark:text-gray-200 align-top ${
                          isWrapText
                            ? 'whitespace-pre-wrap break-words'
                            : 'truncate whitespace-nowrap'
                        }`}
                      >
                        {cellValue === '' ? (
                          <span className="text-gray-300 dark:text-gray-700 select-none">
                            &mdash;
                          </span>
                        ) : shouldHighlight ? (
                          renderHighlightedText(cellValue, searchQuery)
                        ) : (
                          cellValue
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};

export const CsvViewer: React.FC<ViewerProps> = ({ tab, onContentChange, onSave }) => {
  const { resolvedTheme } = useTheme();
  const { isWrapText } = useEditorSettings();
  const [viewMode, setViewMode] = useState<CsvViewMode>(getStoredCsvViewMode);

  useEffect(() => {
    const handler = (e: Event) => {
      const customEvent = e as CustomEvent<CsvViewMode>;
      if (customEvent.detail) {
        setViewMode(customEvent.detail);
      }
    };

    window.addEventListener('viewmd:csv-viewmode-change', handler);
    return () => window.removeEventListener('viewmd:csv-viewmode-change', handler);
  }, []);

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
  const parsed = useMemo(() => parseCsv(rawText), [rawText]);

  const handleSwitchToEdit = () => {
    setStoredCsvViewMode('edit');
    setViewMode('edit');
    window.dispatchEvent(new CustomEvent('viewmd:csv-viewmode-change', { detail: 'edit' }));
  };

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
            foldGutter: false,
            drawSelection: true,
            dropCursor: true,
            allowMultipleSelections: true,
            indentOnInput: false,
            syntaxHighlighting: false,
            bracketMatching: true,
            closeBrackets: false,
            autocompletion: false,
            rectangularSelection: true,
            crosshairCursor: true,
            highlightActiveLine: true,
            highlightSelectionMatches: true,
            defaultKeymap: true,
            searchKeymap: true,
            historyKeymap: true,
          }}
        />
      </div>
    </div>
  );

  if (viewMode === 'edit') {
    return <div className="h-full w-full">{renderEditor()}</div>;
  }

  if (viewMode === 'preview') {
    return (
      <div className="h-full w-full">
        <CsvPreviewPane
          key={tab.id}
          parsed={parsed}
          isWrapText={isWrapText}
          onSwitchToEdit={handleSwitchToEdit}
        />
      </div>
    );
  }

  return (
    <div className="h-full w-full select-text">
      <Group orientation="horizontal" className="h-full w-full">
        <Panel defaultSize="45%" minSize="20%" className="h-full">
          {renderEditor()}
        </Panel>
        <Separator className="relative w-1 bg-gray-200 dark:bg-gray-800 hover:bg-blue-500 active:bg-blue-600 transition-colors cursor-col-resize z-10 after:absolute after:inset-y-0 after:-left-2 after:-right-2 after:content-['']" />
        <Panel defaultSize="55%" minSize="25%" className="h-full">
          <CsvPreviewPane
            key={tab.id}
            parsed={parsed}
            isWrapText={isWrapText}
            onSwitchToEdit={handleSwitchToEdit}
          />
        </Panel>
      </Group>
    </div>
  );
};
