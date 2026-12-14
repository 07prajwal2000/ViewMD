import React, { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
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
  Loader2,
  RotateCcw,
  Search,
  X,
} from 'lucide-react';
import type { ViewerProps } from '../../types/plugin';
import { useTheme } from '../../context/ThemeContext';
import { useEditorSettings } from '../../context/EditorSettingsContext';
import type { CsvViewMode } from './parser';
import { startCsvStream } from './streamClient';
import type { CsvStatsEventDetail } from './CsvToolbar';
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

const VIRTUAL_ROW_HEIGHT = 30;
const VIRTUAL_WRAP_ROW_HEIGHT = 44;
const VIRTUAL_OVERSCAN = 20;

interface CsvStreamState {
  isStreaming: boolean;
  progress: number;
  isValid: boolean;
  headers: string[];
  rows: string[][];
  cleanedRowsCount: number;
  skippedColumnsCount: number;
  skippedRowsCount: number;
  error?: string;
}

function renderHighlightedText(text: string, query: string): React.ReactNode {
  const trimmed = query.trim();
  if (!trimmed) return text;

  const lowerText = text.toLowerCase();
  const lowerQuery = trimmed.toLowerCase();
  let matchIdx = lowerText.indexOf(lowerQuery);
  if (matchIdx === -1) return text;

  const parts: React.ReactNode[] = [];
  let cursor = 0;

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
  streamState: CsvStreamState;
  isWrapText: boolean;
  onSwitchToEdit: () => void;
}

const CsvPreviewPane: React.FC<CsvPreviewPaneProps> = ({
  streamState,
  isWrapText,
  onSwitchToEdit,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const deferredSearchQuery = useDeferredValue(searchQuery);
  const [searchColumn, setSearchColumn] = useState<number | 'all'>('all');
  const [sortState, setSortState] = useState<{
    column: number | null;
    direction: SortDirection;
  }>({ column: null, direction: null });
  const [widthOverrides, setWidthOverrides] = useState<Record<number, number>>({});
  const [resizingColIdx, setResizingColIdx] = useState<number | null>(null);

  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(600);
  const cleanupDragRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      if (cleanupDragRef.current) {
        cleanupDragRef.current();
      }
    };
  }, []);

  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;

    const updateHeight = () => {
      setViewportHeight(el.clientHeight || 600);
    };
    updateHeight();

    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(updateHeight);
    observer.observe(el);
    return () => observer.disconnect();
  }, [streamState.isValid]);

  const autoWidths = useMemo(
    () => computeInitialColumnWidths(streamState.headers, streamState.rows),
    [streamState.headers, streamState.rows]
  );

  const columnWidths = useMemo(
    () => streamState.headers.map((_, idx) => widthOverrides[idx] ?? autoWidths[idx] ?? 120),
    [streamState.headers, widthOverrides, autoWidths]
  );

  const totalTableWidth = useMemo(
    () => ROW_NUMBER_COL_WIDTH + columnWidths.reduce((sum, w) => sum + w, 0),
    [columnWidths]
  );

  const activeSearchColumn =
    searchColumn !== 'all' && searchColumn >= streamState.headers.length ? 'all' : searchColumn;

  const activeSortColumn =
    sortState.column !== null && sortState.column < streamState.headers.length
      ? sortState.column
      : null;

  const filteredRows = useMemo(
    () => filterCsvRows(streamState.rows, deferredSearchQuery, activeSearchColumn),
    [streamState.rows, deferredSearchQuery, activeSearchColumn]
  );

  const displayRows = useMemo(
    () =>
      sortCsvRows(
        filteredRows,
        activeSortColumn,
        activeSortColumn !== null ? sortState.direction : null
      ),
    [filteredRows, activeSortColumn, sortState.direction]
  );

  // Initial streaming skeleton before first batch arrives
  if (streamState.isStreaming && streamState.headers.length === 0) {
    return (
      <div className="h-full w-full flex flex-col items-center justify-center p-8 text-center bg-gray-50/50 dark:bg-[#0d1117] select-none">
        <Loader2 className="w-7 h-7 animate-spin text-blue-500 mb-3" />
        <p className="text-xs font-medium text-gray-700 dark:text-gray-200 mb-1">
          Streaming CSV file...
        </p>
        <p className="text-[11px] text-gray-500 dark:text-gray-400">
          {streamState.progress}% parsed
        </p>
      </div>
    );
  }

  if (!streamState.isValid) {
    return (
      <div className="h-full w-full flex flex-col items-center justify-center p-8 text-center bg-gray-50/50 dark:bg-[#0d1117] select-none">
        <div className="w-12 h-12 rounded-2xl bg-rose-50 dark:bg-rose-950/40 text-rose-500 flex items-center justify-center mb-4 border border-rose-200/70 dark:border-rose-900/50 shadow-xs">
          <AlertTriangle className="w-6 h-6" />
        </div>
        <h3 className="text-sm font-semibold text-gray-900 dark:text-gray-100 mb-1.5">
          Unable to Preview CSV
        </h3>
        <p className="text-xs text-gray-500 dark:text-gray-400 max-w-md mb-5 leading-relaxed">
          {streamState.error || 'This file is corrupted or not properly formatted as CSV.'}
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
  const rowHeightEstimate = isWrapText ? VIRTUAL_WRAP_ROW_HEIGHT : VIRTUAL_ROW_HEIGHT;
  const totalRows = displayRows.length;
  const visibleStart = Math.max(0, Math.floor(scrollTop / rowHeightEstimate) - VIRTUAL_OVERSCAN);
  const visibleCount = Math.ceil(viewportHeight / rowHeightEstimate) + VIRTUAL_OVERSCAN * 2;
  const visibleEnd = Math.min(totalRows, visibleStart + visibleCount);
  const visibleRows = displayRows.slice(visibleStart, visibleEnd);
  const topSpacerHeight = visibleStart * rowHeightEstimate;
  const bottomSpacerHeight = Math.max(0, (totalRows - visibleEnd) * rowHeightEstimate);

  const resetScrollTop = () => {
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop = 0;
    }
    setScrollTop(0);
  };

  const handleSortToggle = (colIdx: number) => {
    resetScrollTop();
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
    const fitWidth = computeAutoFitColumnWidth(
      streamState.headers[colIdx],
      streamState.rows,
      colIdx
    );
    setWidthOverrides((prev) => ({ ...prev, [colIdx]: fitWidth }));
  };

  const cleanupSummaryParts: string[] = [];
  if (streamState.cleanedRowsCount > 0) {
    cleanupSummaryParts.push(
      `cleaned ${streamState.cleanedRowsCount.toLocaleString()} ${streamState.cleanedRowsCount === 1 ? 'row' : 'rows'}`
    );
  }
  if (streamState.skippedColumnsCount > 0) {
    cleanupSummaryParts.push(
      `skipped ${streamState.skippedColumnsCount.toLocaleString()} extra ${streamState.skippedColumnsCount === 1 ? 'column' : 'columns'}`
    );
  }
  if (streamState.skippedRowsCount > 0) {
    cleanupSummaryParts.push(
      `skipped ${streamState.skippedRowsCount.toLocaleString()} corrupted ${streamState.skippedRowsCount === 1 ? 'row' : 'rows'}`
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
              onChange={(e) => {
                setSearchQuery(e.target.value);
                resetScrollTop();
              }}
              onKeyDown={(e) => {
                if (e.key === 'Escape' && searchQuery) {
                  e.stopPropagation();
                  setSearchQuery('');
                  resetScrollTop();
                }
              }}
              placeholder="Filter rows..."
              aria-label="Filter CSV rows"
              className="w-full pl-8 pr-7 py-1 text-xs rounded-md bg-white dark:bg-[#0d1117] border border-gray-300 dark:border-gray-700 text-gray-900 dark:text-gray-100 placeholder:text-gray-400 focus:outline-hidden focus:border-blue-500 dark:focus:border-blue-500"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  resetScrollTop();
                }}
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
              resetScrollTop();
            }}
            aria-label="Filter column"
            className="px-2 py-1 text-xs rounded-md bg-white dark:bg-[#0d1117] border border-gray-300 dark:border-gray-700 text-gray-700 dark:text-gray-200 focus:outline-hidden focus:border-blue-500 max-w-[160px] cursor-pointer"
          >
            <option value="all">All columns</option>
            {streamState.headers.map((header, idx) => (
              <option key={`${idx}-${header}`} value={String(idx)}>
                {header || `Column ${idx + 1}`}
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-2 text-xs text-gray-500 dark:text-gray-400 select-none">
          {streamState.isStreaming && (
            <span className="flex items-center gap-1 text-blue-600 dark:text-blue-400 font-medium">
              <Loader2 className="w-3 h-3 animate-spin" />
              <span>{streamState.progress}%</span>
            </span>
          )}
          <span>
            {deferredSearchQuery.trim()
              ? `Showing ${displayRows.length.toLocaleString()} of ${streamState.rows.length.toLocaleString()} rows`
              : `${streamState.rows.length.toLocaleString()} ${streamState.rows.length === 1 ? 'row' : 'rows'}`}
            {' • '}
            {streamState.headers.length} {streamState.headers.length === 1 ? 'col' : 'cols'}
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

      {/* Streaming Progress Bar */}
      {streamState.isStreaming && (
        <div className="h-0.5 w-full bg-gray-200 dark:bg-gray-800 shrink-0 overflow-hidden">
          <div
            className="h-full bg-blue-500 transition-all duration-150"
            style={{ width: `${Math.max(4, streamState.progress)}%` }}
          />
        </div>
      )}

      {/* Cleanup Notice Banner (when malformed rows or extra columns were sanitized) */}
      {!streamState.isStreaming && cleanupSummaryParts.length > 0 && (
        <div className="px-3 py-1.5 bg-amber-50/90 dark:bg-amber-950/30 border-b border-amber-200/80 dark:border-amber-900/50 text-[11px] text-amber-800 dark:text-amber-300 flex items-center gap-2 shrink-0">
          <Info className="w-3.5 h-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
          <span>
            CSV formatting adjusted on later rows: {cleanupSummaryParts.join(', ')}.
          </span>
        </div>
      )}

      {/* Virtualized Resizable Table Viewport */}
      <div
        ref={scrollContainerRef}
        onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
        className="flex-1 overflow-auto relative"
      >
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
              {streamState.headers.map((header, colIdx) => {
                const isSorted = activeSortColumn === colIdx && sortState.direction !== null;
                const isResizing = resizingColIdx === colIdx;
                const highlightColumnQuery =
                  activeSearchColumn === 'all' || activeSearchColumn === colIdx
                    ? deferredSearchQuery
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
                      className="absolute top-0 right-0 h-full w-2 translate-x-1/2 cursor-col-resize z-20 flex items-center justify-center group/handle"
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
                  colSpan={streamState.headers.length + 1}
                  className="px-4 py-12 text-center text-xs text-gray-500 dark:text-gray-400"
                >
                  {deferredSearchQuery.trim() ? (
                    <div className="flex flex-col items-center gap-2">
                      <span>No rows match &ldquo;{deferredSearchQuery}&rdquo;.</span>
                      <button
                        type="button"
                        onClick={() => {
                          setSearchQuery('');
                          resetScrollTop();
                        }}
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
              <>
                {topSpacerHeight > 0 && (
                  <tr aria-hidden="true">
                    <td
                      colSpan={streamState.headers.length + 1}
                      style={{ height: `${topSpacerHeight}px`, padding: 0, border: 0 }}
                    />
                  </tr>
                )}

                {visibleRows.map(({ row, originalIndex }) => (
                  <tr
                    key={`row-${originalIndex}`}
                    style={isWrapText ? undefined : { height: `${VIRTUAL_ROW_HEIGHT}px` }}
                    className={`hover:bg-blue-50/50 dark:hover:bg-blue-950/20 transition-colors ${
                      originalIndex % 2 === 0
                        ? 'bg-white dark:bg-[#0d1117]'
                        : 'bg-gray-50/40 dark:bg-[#161b22]/35'
                    }`}
                  >
                    <td className="px-2 py-1.5 text-center font-mono text-[11px] text-gray-400 dark:text-gray-500 border-r border-gray-200/80 dark:border-gray-800/80 sticky left-0 bg-inherit select-none">
                      {originalIndex + 1}
                    </td>
                    {streamState.headers.map((_, colIdx) => {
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
                            renderHighlightedText(cellValue, deferredSearchQuery)
                          ) : (
                            cellValue
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}

                {bottomSpacerHeight > 0 && (
                  <tr aria-hidden="true">
                    <td
                      colSpan={streamState.headers.length + 1}
                      style={{ height: `${bottomSpacerHeight}px`, padding: 0, border: 0 }}
                    />
                  </tr>
                )}
              </>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};

interface CsvTabContentProps extends ViewerProps {
  viewMode: CsvViewMode;
  onSwitchToEdit: () => void;
}

const CsvTabContent: React.FC<CsvTabContentProps> = ({
  tab,
  onContentChange,
  viewMode,
  onSwitchToEdit,
}) => {
  const { resolvedTheme } = useTheme();
  const { isWrapText } = useEditorSettings();

  const [streamState, setStreamState] = useState<CsvStreamState>({
    isStreaming: true,
    progress: 0,
    isValid: true,
    headers: [],
    rows: [],
    cleanedRowsCount: 0,
    skippedColumnsCount: 0,
    skippedRowsCount: 0,
  });

  const [blobTextState, setBlobTextState] = useState<{ blob: Blob; text: string } | null>(null);
  const viewModeRef = useRef(viewMode);

  useEffect(() => {
    viewModeRef.current = viewMode;
  }, [viewMode]);

  // Stream CSV content off disk (Blob) or in-memory string via Web Worker
  useEffect(() => {
    const delayMs = typeof tab.content === 'string' && viewModeRef.current === 'split' ? 280 : 0;
    let cancelStream: (() => void) | null = null;
    let isFirstBatchForJob = true;

    const timer = setTimeout(() => {
      cancelStream = startCsvStream(tab.content, {
        onBatch: (batch) => {
          const progress =
            batch.totalBytes > 0
              ? Math.min(99, Math.round((batch.bytesRead / batch.totalBytes) * 100))
              : 50;

          if (isFirstBatchForJob) {
            isFirstBatchForJob = false;
            setStreamState({
              isStreaming: true,
              progress,
              isValid: true,
              headers: batch.headers,
              rows: batch.rows,
              cleanedRowsCount: batch.cleanedRowsCount,
              skippedColumnsCount: batch.skippedColumnsCount,
              skippedRowsCount: batch.skippedRowsCount,
              error: undefined,
            });
          } else {
            setStreamState((prev) => ({
              ...prev,
              progress,
              rows: batch.rows.length > 0 ? prev.rows.concat(batch.rows) : prev.rows,
              cleanedRowsCount: batch.cleanedRowsCount,
              skippedColumnsCount: batch.skippedColumnsCount,
              skippedRowsCount: batch.skippedRowsCount,
            }));
          }
        },
        onDone: (done) => {
          if (!done.isValid) {
            setStreamState({
              isStreaming: false,
              progress: 100,
              isValid: false,
              headers: [],
              rows: [],
              cleanedRowsCount: 0,
              skippedColumnsCount: 0,
              skippedRowsCount: 0,
              error: done.error,
            });
            return;
          }

          if (isFirstBatchForJob) {
            isFirstBatchForJob = false;
            setStreamState({
              isStreaming: false,
              progress: 100,
              isValid: true,
              headers: done.headers,
              rows: done.rows,
              cleanedRowsCount: done.cleanedRowsCount,
              skippedColumnsCount: done.skippedColumnsCount,
              skippedRowsCount: done.skippedRowsCount,
              error: undefined,
            });
          } else {
            setStreamState((prev) => ({
              ...prev,
              isStreaming: false,
              progress: 100,
              isValid: true,
              headers: done.headers,
              rows: done.rows.length > 0 ? prev.rows.concat(done.rows) : prev.rows,
              cleanedRowsCount: done.cleanedRowsCount,
              skippedColumnsCount: done.skippedColumnsCount,
              skippedRowsCount: done.skippedRowsCount,
              error: undefined,
            }));
          }
        },
      });
    }, delayMs);

    return () => {
      clearTimeout(timer);
      if (cancelStream) {
        cancelStream();
      }
    };
  }, [tab.content]);

  // Publish live stats to CsvToolbar without re-parsing on main thread
  useEffect(() => {
    const detail: CsvStatsEventDetail = {
      tabId: tab.id,
      isValid: streamState.isValid,
      isStreaming: streamState.isStreaming,
      progress: streamState.progress,
      rowCount: streamState.rows.length,
      colCount: streamState.headers.length,
    };
    window.dispatchEvent(new CustomEvent('viewmd:csv-stats', { detail }));
  }, [
    tab.id,
    streamState.isValid,
    streamState.isStreaming,
    streamState.progress,
    streamState.rows.length,
    streamState.headers.length,
  ]);

  // Lazily decode Blob to string only when Edit or Split mode is active
  useEffect(() => {
    if (viewMode !== 'edit' && viewMode !== 'split') return;
    if (!(tab.content instanceof Blob)) return;

    const targetBlob = tab.content;
    if (blobTextState && blobTextState.blob === targetBlob) return;

    let active = true;
    void targetBlob.text().then((text) => {
      if (active) {
        setBlobTextState({ blob: targetBlob, text });
      }
    });

    return () => {
      active = false;
    };
  }, [viewMode, tab.content, blobTextState]);

  const editorText =
    typeof tab.content === 'string'
      ? tab.content
      : blobTextState && blobTextState.blob === tab.content
      ? blobTextState.text
      : null;

  const renderEditor = () => {
    if (editorText === null) {
      return (
        <div className="h-full w-full flex flex-col items-center justify-center bg-white dark:bg-[#1e1e1e] text-xs text-gray-500 dark:text-gray-400 select-none">
          <Loader2 className="w-5 h-5 animate-spin text-blue-500 mb-2" />
          <span>Loading raw CSV editor...</span>
        </div>
      );
    }

    return (
      <div className="h-full w-full overflow-hidden bg-white dark:bg-[#1e1e1e] flex flex-col">
        <div className="flex-1 overflow-auto">
          <CodeMirror
            value={editorText}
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
  };

  if (viewMode === 'edit') {
    return <div className="h-full w-full">{renderEditor()}</div>;
  }

  if (viewMode === 'preview') {
    return (
      <div className="h-full w-full">
        <CsvPreviewPane
          streamState={streamState}
          isWrapText={isWrapText}
          onSwitchToEdit={onSwitchToEdit}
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
            streamState={streamState}
            isWrapText={isWrapText}
            onSwitchToEdit={onSwitchToEdit}
          />
        </Panel>
      </Group>
    </div>
  );
};

export const CsvViewer: React.FC<ViewerProps> = ({ tab, onContentChange, onSave }) => {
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

  const handleSwitchToEdit = () => {
    setStoredCsvViewMode('edit');
    setViewMode('edit');
    window.dispatchEvent(new CustomEvent('viewmd:csv-viewmode-change', { detail: 'edit' }));
  };

  return (
    <CsvTabContent
      key={tab.id}
      tab={tab}
      onContentChange={onContentChange}
      onSave={onSave}
      viewMode={viewMode}
      onSwitchToEdit={handleSwitchToEdit}
    />
  );
};
