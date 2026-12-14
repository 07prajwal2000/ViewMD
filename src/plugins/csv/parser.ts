export type CsvViewMode = 'preview' | 'split' | 'edit';

export interface CsvParseResult {
  isValid: boolean;
  headers: string[];
  rows: string[][];
  cleanedRowsCount: number;
  skippedColumnsCount: number;
  skippedRowsCount: number;
  error?: string;
}

export interface CsvStreamBatch {
  headers: string[];
  newRows: string[][];
  cleanedRowsCount: number;
  skippedColumnsCount: number;
  skippedRowsCount: number;
}

function isDisallowedControlCode(code: number): boolean {
  return (
    code === 0x7f ||
    (code >= 0x00 && code <= 0x08) ||
    code === 0x0b ||
    code === 0x0c ||
    (code >= 0x0e && code <= 0x1f)
  );
}

function stripControlChars(value: string): { cleaned: string; hadControlChars: boolean } {
  let firstBad = -1;
  for (let i = 0; i < value.length; i++) {
    if (isDisallowedControlCode(value.charCodeAt(i))) {
      firstBad = i;
      break;
    }
  }
  if (firstBad === -1) {
    return { cleaned: value, hadControlChars: false };
  }

  let cleaned = value.slice(0, firstBad);
  let segStart = firstBad + 1;
  for (let i = firstBad + 1; i < value.length; i++) {
    if (isDisallowedControlCode(value.charCodeAt(i))) {
      if (i > segStart) cleaned += value.slice(segStart, i);
      segStart = i + 1;
    }
  }
  if (segStart < value.length) {
    cleaned += value.slice(segStart);
  }
  return { cleaned, hadControlChars: true };
}

function countControlChars(text: string): number {
  let count = 0;
  for (let i = 0; i < text.length; i++) {
    if (isDisallowedControlCode(text.charCodeAt(i))) {
      count++;
    }
  }
  return count;
}

function hasControlChars(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    if (isDisallowedControlCode(text.charCodeAt(i))) {
      return true;
    }
  }
  return false;
}

function countReplacementChars(text: string): number {
  let count = 0;
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) === 0xfffd) {
      count++;
    }
  }
  return count;
}

function looksLikeNonCsvStructuredText(trimmed: string): string | null {
  if (
    (trimmed.startsWith('{') && trimmed.endsWith('}')) ||
    (trimmed.startsWith('[') && trimmed.endsWith(']'))
  ) {
    try {
      JSON.parse(trimmed);
      return 'File appears to be JSON rather than CSV.';
    } catch {
      // Not valid JSON, continue checking as CSV
    }
  }

  if (/^<(?:!doctype\s+html|html|head|body|\?xml)\b/i.test(trimmed)) {
    return 'File appears to be HTML or XML rather than CSV.';
  }

  return null;
}

interface StrictRecordResult {
  cells: string[];
  nextIndex: number;
  unclosedQuote: boolean;
  quoteError: boolean;
  spannedMultipleLines: boolean;
}

const MAX_BUFFERED_QUOTED_BYTES = 128 * 1024;
const MAX_BUFFERED_QUOTED_LINES = 50;

function tryScanStrictRecord(
  text: string,
  start: number,
  isEof: boolean
): StrictRecordResult | 'need_more' | 'recover_line' {
  const cells: string[] = [];
  let current = '';
  let segStart = start;
  let inQuotes = false;
  let atFieldStart = true;
  let quoteError = false;
  let newlineCount = 0;
  let i = start;

  while (i < text.length) {
    const ch = text.charCodeAt(i);

    if (inQuotes) {
      if (ch === 34 /* " */) {
        if (i + 1 >= text.length && !isEof) {
          // Could be an escaped quote "" split across chunk boundary
          return 'need_more';
        }
        if (text.charCodeAt(i + 1) === 34) {
          current += text.slice(segStart, i + 1);
          i += 2;
          segStart = i;
          continue;
        }
        current += text.slice(segStart, i);
        inQuotes = false;
        i++;
        segStart = i;
        continue;
      }
      if (ch === 10 /* \n */) {
        newlineCount++;
        if (newlineCount > MAX_BUFFERED_QUOTED_LINES) {
          return 'recover_line';
        }
      }
      if (i - start > MAX_BUFFERED_QUOTED_BYTES) {
        return 'recover_line';
      }
      i++;
      continue;
    }

    if (ch === 34 /* " */) {
      if (atFieldStart) {
        inQuotes = true;
        atFieldStart = false;
        i++;
        segStart = i;
        continue;
      }
      quoteError = true;
      i++;
      continue;
    }

    if (ch === 44 /* , */) {
      cells.push(current + text.slice(segStart, i));
      current = '';
      atFieldStart = true;
      i++;
      segStart = i;
      continue;
    }

    if (ch === 10 /* \n */) {
      cells.push(current + text.slice(segStart, i));
      return {
        cells,
        nextIndex: i + 1,
        unclosedQuote: false,
        quoteError,
        spannedMultipleLines: newlineCount > 0,
      };
    }

    atFieldStart = false;
    i++;
  }

  if (!isEof) {
    return 'need_more';
  }

  cells.push(current + text.slice(segStart, text.length));
  return {
    cells,
    nextIndex: text.length,
    unclosedQuote: inQuotes,
    quoteError,
    spannedMultipleLines: newlineCount > 0,
  };
}

/**
 * Finds the closing quote index for a field starting at `quoteStart` if and only
 * if that closing quote is immediately followed by `,` or end-of-line.
 */
function findValidClosingQuote(line: string, quoteStart: number): number {
  let i = quoteStart + 1;
  while (i < line.length) {
    if (line.charCodeAt(i) === 34 /* " */) {
      if (line.charCodeAt(i + 1) === 34) {
        i += 2;
        continue;
      }
      const next = line.charCodeAt(i + 1);
      if (Number.isNaN(next) || next === 44 /* , */) {
        return i;
      }
    }
    i++;
  }
  return -1;
}

function parseCsvLineLenient(line: string): { cells: string[]; hadQuoteRepair: boolean } {
  const cells: string[] = [];
  let hadQuoteRepair = false;
  let i = 0;

  while (i <= line.length) {
    if (i === line.length) {
      if (line.endsWith(',')) {
        cells.push('');
      }
      break;
    }

    if (line.charCodeAt(i) === 34 /* " */) {
      const closingIdx = findValidClosingQuote(line, i);
      if (closingIdx !== -1) {
        const inner = line.slice(i + 1, closingIdx).replace(/""/g, '"');
        cells.push(inner);
        i = closingIdx + 1;
        if (line.charCodeAt(i) === 44 /* , */) {
          i++;
          if (i === line.length) {
            cells.push('');
            break;
          }
        } else {
          break;
        }
        continue;
      }

      hadQuoteRepair = true;
      i++;
      const commaIdx = line.indexOf(',', i);
      const fieldEnd = commaIdx === -1 ? line.length : commaIdx;
      const rawSlice = line.slice(i, fieldEnd);
      cells.push(rawSlice.includes('"') ? rawSlice.replace(/"/g, '') : rawSlice);
      if (commaIdx !== -1) {
        i = commaIdx + 1;
        if (i === line.length) {
          cells.push('');
          break;
        }
      } else {
        break;
      }
      continue;
    }

    const commaIdx = line.indexOf(',', i);
    const fieldEnd = commaIdx === -1 ? line.length : commaIdx;
    const rawSlice = line.slice(i, fieldEnd);
    if (rawSlice.includes('"')) {
      hadQuoteRepair = true;
      cells.push(rawSlice.replace(/"/g, ''));
    } else {
      cells.push(rawSlice);
    }

    if (commaIdx !== -1) {
      i = commaIdx + 1;
      if (i === line.length) {
        cells.push('');
        break;
      }
    } else {
      break;
    }
  }

  return { cells, hadQuoteRepair };
}

function invalidResult(error: string): CsvParseResult {
  return {
    isValid: false,
    headers: [],
    rows: [],
    cleanedRowsCount: 0,
    skippedColumnsCount: 0,
    skippedRowsCount: 0,
    error,
  };
}

/**
 * Stateful incremental CSV parser designed for streaming chunks off disk or in a Web Worker.
 */
export class CsvStreamParser {
  private buffer = '';
  private cursor = 0;
  private isFirstChunk = true;
  private pendingCr = false;
  private headerCells: string[] | null = null;
  private abortedError: string | null = null;

  private totalChars = 0;
  private totalControlChars = 0;
  private totalReplacementChars = 0;
  private sampleLeadingText = '';

  private cleanedRowsCount = 0;
  private skippedColumnsCount = 0;
  private skippedRowsCount = 0;
  private totalDataRows = 0;
  private emittedRowsCount = 0;
  private severelyBrokenRows = 0;
  private multiColOnSingleHeaderRows = 0;

  pushChunk(rawChunk: string): {
    abortedError?: string;
    batch?: CsvStreamBatch;
  } {
    if (this.abortedError) {
      return { abortedError: this.abortedError };
    }

    let chunk = rawChunk;
    if (this.isFirstChunk) {
      this.isFirstChunk = false;
      if (chunk.startsWith('\uFEFF')) {
        chunk = chunk.slice(1);
      }
    }

    if (this.pendingCr) {
      this.pendingCr = false;
      if (chunk.startsWith('\n')) {
        chunk = chunk.slice(1);
      }
    }

    if (chunk.includes('\x00')) {
      this.abortedError = 'File contains binary null bytes and cannot be viewed as CSV.';
      return { abortedError: this.abortedError };
    }

    let normalizedChunk = chunk;
    if (normalizedChunk.endsWith('\r')) {
      this.pendingCr = true;
      normalizedChunk = normalizedChunk.slice(0, -1).replace(/\r\n/g, '\n').replace(/\r/g, '\n') + '\n';
    } else {
      normalizedChunk = normalizedChunk.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    }

    this.totalChars += normalizedChunk.length;
    this.totalControlChars += countControlChars(normalizedChunk);
    this.totalReplacementChars += countReplacementChars(normalizedChunk);

    if (
      this.totalControlChars > 0 &&
      (this.totalControlChars / Math.max(1, this.totalChars) > 0.05 || this.totalControlChars >= 10)
    ) {
      this.abortedError = 'File contains binary or control characters and cannot be viewed as CSV.';
      return { abortedError: this.abortedError };
    }

    if (
      this.totalReplacementChars >= 10 &&
      this.totalReplacementChars / Math.max(1, this.totalChars) > 0.2
    ) {
      this.abortedError = 'File appears corrupted or uses an unsupported binary encoding.';
      return { abortedError: this.abortedError };
    }

    if (this.sampleLeadingText.length < 4096) {
      this.sampleLeadingText += normalizedChunk.slice(0, 4096 - this.sampleLeadingText.length);
    }

    if (this.cursor > 0) {
      this.buffer = this.buffer.slice(this.cursor) + normalizedChunk;
      this.cursor = 0;
    } else {
      this.buffer += normalizedChunk;
    }

    const newRows = this.drainBuffer(false);
    if (this.abortedError) {
      return { abortedError: this.abortedError };
    }

    if (!this.headerCells) {
      return {};
    }

    return {
      batch: {
        headers: this.headerCells,
        newRows,
        cleanedRowsCount: this.cleanedRowsCount,
        skippedColumnsCount: this.skippedColumnsCount,
        skippedRowsCount: this.skippedRowsCount,
      },
    };
  }

  finish(): {
    isValid: boolean;
    headers: string[];
    newRows: string[][];
    cleanedRowsCount: number;
    skippedColumnsCount: number;
    skippedRowsCount: number;
    error?: string;
  } {
    if (this.abortedError) {
      return {
        isValid: false,
        headers: [],
        newRows: [],
        cleanedRowsCount: 0,
        skippedColumnsCount: 0,
        skippedRowsCount: 0,
        error: this.abortedError,
      };
    }

    if (this.buffer.slice(this.cursor).trim().length === 0 && !this.headerCells) {
      return {
        isValid: false,
        headers: [],
        newRows: [],
        cleanedRowsCount: 0,
        skippedColumnsCount: 0,
        skippedRowsCount: 0,
        error: 'CSV file is empty.',
      };
    }

    const trimmedSample = (this.buffer.length <= 65536 ? this.buffer : this.sampleLeadingText).trim();
    const nonCsvError = looksLikeNonCsvStructuredText(trimmedSample);
    if (nonCsvError) {
      return {
        isValid: false,
        headers: [],
        newRows: [],
        cleanedRowsCount: 0,
        skippedColumnsCount: 0,
        skippedRowsCount: 0,
        error: nonCsvError,
      };
    }

    const newRows = this.drainBuffer(true);
    if (this.abortedError) {
      return {
        isValid: false,
        headers: [],
        newRows: [],
        cleanedRowsCount: 0,
        skippedColumnsCount: 0,
        skippedRowsCount: 0,
        error: this.abortedError,
      };
    }

    if (!this.headerCells) {
      return {
        isValid: false,
        headers: [],
        newRows: [],
        cleanedRowsCount: 0,
        skippedColumnsCount: 0,
        skippedRowsCount: 0,
        error: 'CSV file contains no valid header row.',
      };
    }

    const expectedCols = this.headerCells.length;

    if (this.totalDataRows > 0 && this.emittedRowsCount === 0) {
      return {
        isValid: false,
        headers: [],
        newRows: [],
        cleanedRowsCount: 0,
        skippedColumnsCount: 0,
        skippedRowsCount: 0,
        error: 'All rows in this CSV file are corrupted or unreadable.',
      };
    }

    if (
      expectedCols === 1 &&
      this.totalDataRows >= 2 &&
      this.multiColOnSingleHeaderRows / this.totalDataRows > 0.5
    ) {
      return {
        isValid: false,
        headers: [],
        newRows: [],
        cleanedRowsCount: 0,
        skippedColumnsCount: 0,
        skippedRowsCount: 0,
        error: 'File structure does not match valid CSV formatting.',
      };
    }

    if (
      expectedCols >= 2 &&
      this.totalDataRows >= 2 &&
      this.severelyBrokenRows / this.totalDataRows > 0.6
    ) {
      return {
        isValid: false,
        headers: [],
        newRows: [],
        cleanedRowsCount: 0,
        skippedColumnsCount: 0,
        skippedRowsCount: 0,
        error: 'File appears malformed or is not valid CSV.',
      };
    }

    return {
      isValid: true,
      headers: this.headerCells,
      newRows,
      cleanedRowsCount: this.cleanedRowsCount,
      skippedColumnsCount: this.skippedColumnsCount,
      skippedRowsCount: this.skippedRowsCount,
    };
  }

  private drainBuffer(isEof: boolean): string[][] {
    const newRows: string[][] = [];

    // Locate header row first if not yet parsed
    while (!this.headerCells && this.cursor < this.buffer.length) {
      const scan = tryScanStrictRecord(this.buffer, this.cursor, isEof);
      if (scan === 'need_more') {
        return newRows;
      }
      if (scan === 'recover_line') {
        this.abortedError = 'CSV header row is too large or has an unclosed quote.';
        return newRows;
      }

      const isBlankRow = scan.cells.length === 1 && scan.cells[0].trim() === '';
      if (isBlankRow) {
        this.cursor = scan.nextIndex;
        continue;
      }

      if (scan.unclosedQuote) {
        this.abortedError = 'CSV header row has an unclosed quote and cannot be parsed.';
        return newRows;
      }

      if (scan.quoteError) {
        this.abortedError = 'CSV header row contains malformed quoting.';
        return newRows;
      }

      const cleanedHeaders: string[] = [];
      for (const cell of scan.cells) {
        if (cell.includes('\uFFFD') || hasControlChars(cell)) {
          this.abortedError = 'CSV header contains corrupted or invalid characters.';
          return newRows;
        }
        cleanedHeaders.push(cell.replace(/\n/g, ' ').trim());
      }

      if (cleanedHeaders.length === 0 || cleanedHeaders.every((h) => h === '')) {
        this.abortedError = 'CSV header row has no column names.';
        return newRows;
      }

      // Check HTML/XML/JSON early once header line is read
      const earlyNonCsv = looksLikeNonCsvStructuredText(this.buffer.trim());
      if (isEof && earlyNonCsv) {
        this.abortedError = earlyNonCsv;
        return newRows;
      }
      if (!isEof && /^<(?:!doctype\s+html|html|head|body|\?xml)\b/i.test(this.buffer.trimStart())) {
        this.abortedError = 'File appears to be HTML or XML rather than CSV.';
        return newRows;
      }

      this.headerCells = cleanedHeaders;
      this.cursor = scan.nextIndex;
    }

    if (!this.headerCells) {
      return newRows;
    }

    const expectedCols = this.headerCells.length;

    while (this.cursor < this.buffer.length) {
      const recordStart = this.cursor;
      const scan = tryScanStrictRecord(this.buffer, recordStart, isEof);

      if (scan === 'need_more') {
        break;
      }

      let rawCells: string[];
      let nextCursor: number;
      let rowCleaned = false;
      let hadSevereQuoteIssue = false;
      let recoveredFromLine = false;

      if (scan === 'recover_line') {
        const nlIdx = this.buffer.indexOf('\n', recordStart);
        if (nlIdx === -1 && !isEof) {
          break;
        }
        const lineEnd = nlIdx === -1 ? this.buffer.length : nlIdx;
        const singleLine = this.buffer.slice(recordStart, lineEnd);
        const recovered = parseCsvLineLenient(singleLine);
        rawCells = recovered.cells;
        nextCursor = nlIdx === -1 ? this.buffer.length : nlIdx + 1;
        rowCleaned = true;
        hadSevereQuoteIssue = true;
        recoveredFromLine = true;
      } else {
        const shouldRecoverSingleLine =
          scan.unclosedQuote ||
          (scan.quoteError && scan.spannedMultipleLines) ||
          (scan.spannedMultipleLines && scan.cells.length > expectedCols);

        if (shouldRecoverSingleLine || scan.quoteError) {
          const nlIdx = this.buffer.indexOf('\n', recordStart);
          const lineEnd = nlIdx === -1 ? this.buffer.length : nlIdx;
          const singleLine = this.buffer.slice(recordStart, lineEnd);
          const recovered = parseCsvLineLenient(singleLine);
          rawCells = recovered.cells;
          nextCursor = nlIdx === -1 ? this.buffer.length : nlIdx + 1;
          rowCleaned = true;
          hadSevereQuoteIssue = scan.unclosedQuote || recovered.hadQuoteRepair || scan.quoteError;
          recoveredFromLine = shouldRecoverSingleLine;
        } else {
          rawCells = scan.cells;
          nextCursor = scan.nextIndex;
        }
      }

      this.cursor = nextCursor;

      if (rawCells.length === 1 && rawCells[0].trim() === '') {
        continue;
      }

      this.totalDataRows++;

      if (expectedCols === 1 && rawCells.length > 1) {
        this.multiColOnSingleHeaderRows++;
      }

      let corruptedCellCount = 0;
      const sanitizedCells: string[] = [];

      for (const rawCell of rawCells) {
        const { cleaned, hadControlChars } = stripControlChars(rawCell);
        if (hadControlChars) {
          rowCleaned = true;
        }
        if (cleaned.includes('\uFFFD')) {
          corruptedCellCount++;
          rowCleaned = true;
          sanitizedCells.push('');
        } else {
          sanitizedCells.push(cleaned);
        }
      }

      if (
        corruptedCellCount > 0 &&
        (corruptedCellCount >= Math.ceil(sanitizedCells.length / 2) ||
          (sanitizedCells.length === 1 && corruptedCellCount === 1))
      ) {
        this.skippedRowsCount++;
        this.severelyBrokenRows++;
        continue;
      }

      let finalCells: string[];
      if (sanitizedCells.length > expectedCols) {
        this.skippedColumnsCount += sanitizedCells.length - expectedCols;
        finalCells = sanitizedCells.slice(0, expectedCols);
        rowCleaned = true;
      } else if (sanitizedCells.length < expectedCols) {
        finalCells = [
          ...sanitizedCells,
          ...Array<string>(expectedCols - sanitizedCells.length).fill(''),
        ];
        rowCleaned = true;
        if (expectedCols >= 2 && sanitizedCells.length === 1) {
          this.severelyBrokenRows++;
        }
      } else {
        finalCells = sanitizedCells;
      }

      if (hadSevereQuoteIssue && !recoveredFromLine) {
        this.severelyBrokenRows++;
      } else if (hadSevereQuoteIssue && expectedCols >= 2 && rawCells.length !== expectedCols) {
        this.severelyBrokenRows++;
      }

      if (rowCleaned) {
        this.cleanedRowsCount++;
      }

      this.emittedRowsCount++;
      newRows.push(finalCells);
    }

    return newRows;
  }
}

export function parseCsv(rawText: string): CsvParseResult {
  if (typeof rawText !== 'string') {
    return invalidResult('Invalid CSV content.');
  }

  const parser = new CsvStreamParser();
  const pushRes = parser.pushChunk(rawText);
  if (pushRes.abortedError) {
    return invalidResult(pushRes.abortedError);
  }

  const doneRes = parser.finish();
  if (!doneRes.isValid) {
    return invalidResult(doneRes.error || 'Invalid CSV content.');
  }

  const initialRows = pushRes.batch?.newRows ?? [];
  const rows =
    doneRes.newRows.length > 0 ? [...initialRows, ...doneRes.newRows] : initialRows;

  return {
    isValid: true,
    headers: doneRes.headers,
    rows,
    cleanedRowsCount: doneRes.cleanedRowsCount,
    skippedColumnsCount: doneRes.skippedColumnsCount,
    skippedRowsCount: doneRes.skippedRowsCount,
  };
}
