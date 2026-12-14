import type { CsvViewMode } from './parser';

export const CSV_EXTENSIONS = ['.csv'] as const;

const CSV_VIEW_MODE_STORAGE_KEY = 'viewmd_csv_view_mode';

export const MIN_COLUMN_WIDTH = 64;
export const MAX_COLUMN_WIDTH = 960;
export const DEFAULT_MAX_AUTO_WIDTH = 300;
export const ROW_NUMBER_COL_WIDTH = 52;

export interface IndexedCsvRow {
  row: string[];
  originalIndex: number;
}

export type SortDirection = 'asc' | 'desc' | null;

export function isCsvFile(fileName: string): boolean {
  const lower = fileName.toLowerCase();
  return CSV_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

export function getStoredCsvViewMode(): CsvViewMode {
  try {
    const val = localStorage.getItem(CSV_VIEW_MODE_STORAGE_KEY);
    if (val === 'preview' || val === 'split' || val === 'edit') {
      return val;
    }
  } catch {
    // Ignore storage errors
  }
  return 'preview';
}

export function setStoredCsvViewMode(mode: CsvViewMode): void {
  try {
    localStorage.setItem(CSV_VIEW_MODE_STORAGE_KEY, mode);
  } catch {
    // Ignore storage errors
  }
}

/**
 * Estimates initial pixel widths for each column based on header and first 50 rows.
 */
export function computeInitialColumnWidths(headers: string[], rows: string[][]): number[] {
  const sampleRows = rows.slice(0, 50);

  return headers.map((header, colIdx) => {
    let maxLen = header.length + 3; // space for sort icon / padding
    for (const row of sampleRows) {
      const cell = row[colIdx] ?? '';
      const firstLineLen = cell.split('\n')[0].length;
      if (firstLineLen > maxLen) {
        maxLen = firstLineLen;
      }
    }
    const estimated = Math.round(maxLen * 7.5 + 28);
    return Math.max(96, Math.min(DEFAULT_MAX_AUTO_WIDTH, estimated));
  });
}

/**
 * Computes auto-fit width for a single column across all visible rows.
 */
export function computeAutoFitColumnWidth(
  header: string,
  rows: string[][],
  colIdx: number
): number {
  let maxLen = header.length + 4;
  const limit = Math.min(rows.length, 500);
  for (let i = 0; i < limit; i++) {
    const cell = rows[i][colIdx] ?? '';
    const firstLineLen = cell.split('\n')[0].length;
    if (firstLineLen > maxLen) {
      maxLen = firstLineLen;
    }
  }
  return Math.max(MIN_COLUMN_WIDTH, Math.min(480, Math.round(maxLen * 7.5 + 32)));
}

/**
 * Filters CSV rows by case-insensitive substring match across all columns or a specific column.
 */
export function filterCsvRows(
  rows: string[][],
  query: string,
  columnIndex: number | 'all' = 'all'
): IndexedCsvRow[] {
  const cleanQuery = query.trim().toLowerCase();

  if (!cleanQuery) {
    return rows.map((row, originalIndex) => ({ row, originalIndex }));
  }

  const results: IndexedCsvRow[] = [];
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (columnIndex === 'all') {
      const matched = row.some((cell) => cell.toLowerCase().includes(cleanQuery));
      if (matched) {
        results.push({ row, originalIndex: i });
      }
    } else {
      const cell = row[columnIndex] ?? '';
      if (cell.toLowerCase().includes(cleanQuery)) {
        results.push({ row, originalIndex: i });
      }
    }
  }
  return results;
}

/**
 * Sorts indexed CSV rows by a specific column using numeric comparison when both values are numbers.
 */
export function sortCsvRows(
  indexedRows: IndexedCsvRow[],
  sortColumn: number | null,
  direction: SortDirection
): IndexedCsvRow[] {
  if (sortColumn === null || direction === null) {
    return indexedRows;
  }

  const multiplier = direction === 'asc' ? 1 : -1;
  return [...indexedRows].sort((a, b) => {
    const valA = (a.row[sortColumn] ?? '').trim();
    const valB = (b.row[sortColumn] ?? '').trim();

    if (valA === '' && valB === '') return 0;
    if (valA === '') return 1;
    if (valB === '') return -1;

    const numA = Number(valA);
    const numB = Number(valB);
    if (!Number.isNaN(numA) && !Number.isNaN(numB)) {
      return (numA - numB) * multiplier;
    }

    return valA.localeCompare(valB, undefined, { numeric: true, sensitivity: 'base' }) * multiplier;
  });
}
