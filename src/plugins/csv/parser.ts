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
  let cleaned = '';
  let hadControlChars = false;

  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (isDisallowedControlCode(code)) {
      hadControlChars = true;
    } else {
      cleaned += value[i];
    }
  }

  return { cleaned, hadControlChars };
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
    if (text[i] === '\uFFFD') {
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
}

function scanStrictRecord(text: string, start: number): StrictRecordResult {
  const cells: string[] = [];
  let current = '';
  let inQuotes = false;
  let atFieldStart = true;
  let quoteError = false;
  let i = start;

  while (i < text.length) {
    const ch = text[i];

    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          current += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        i++;
        continue;
      }
      current += ch;
      i++;
      continue;
    }

    if (ch === '"') {
      if (atFieldStart) {
        inQuotes = true;
        atFieldStart = false;
        i++;
        continue;
      }
      quoteError = true;
      current += ch;
      i++;
      continue;
    }

    if (ch === ',') {
      cells.push(current);
      current = '';
      atFieldStart = true;
      i++;
      continue;
    }

    if (ch === '\n') {
      cells.push(current);
      return {
        cells,
        nextIndex: i + 1,
        unclosedQuote: false,
        quoteError,
      };
    }

    atFieldStart = false;
    current += ch;
    i++;
  }

  cells.push(current);
  return {
    cells,
    nextIndex: text.length,
    unclosedQuote: inQuotes,
    quoteError,
  };
}

/**
 * Finds the closing quote index for a field starting at `quoteStart` if and only
 * if that closing quote is immediately followed by `,` or end-of-line.
 */
function findValidClosingQuote(line: string, quoteStart: number): number {
  let i = quoteStart + 1;
  while (i < line.length) {
    if (line[i] === '"') {
      if (line[i + 1] === '"') {
        i += 2;
        continue;
      }
      const next = line[i + 1];
      if (next === undefined || next === ',') {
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
      // Trailing comma produces one final empty field
      if (line.endsWith(',')) {
        cells.push('');
      }
      break;
    }

    if (line[i] === '"') {
      const closingIdx = findValidClosingQuote(line, i);
      if (closingIdx !== -1) {
        const inner = line.slice(i + 1, closingIdx).replace(/""/g, '"');
        cells.push(inner);
        i = closingIdx + 1;
        if (line[i] === ',') {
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

      // Unclosed or malformed quote: strip opening quote and read until next comma
      hadQuoteRepair = true;
      i++;
      let value = '';
      while (i < line.length && line[i] !== ',') {
        if (line[i] !== '"') {
          value += line[i];
        }
        i++;
      }
      cells.push(value);
      if (line[i] === ',') {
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

    let value = '';
    while (i < line.length && line[i] !== ',') {
      if (line[i] === '"') {
        hadQuoteRepair = true;
      } else {
        value += line[i];
      }
      i++;
    }
    cells.push(value);
    if (line[i] === ',') {
      i++;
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

export function parseCsv(rawText: string): CsvParseResult {
  if (typeof rawText !== 'string') {
    return invalidResult('Invalid CSV content.');
  }

  // Strip UTF-8 BOM if present
  const withoutBom = rawText.startsWith('\uFEFF') ? rawText.slice(1) : rawText;

  if (withoutBom.includes('\x00')) {
    return invalidResult('File contains binary null bytes and cannot be viewed as CSV.');
  }

  const normalized = withoutBom.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const trimmed = normalized.trim();

  if (trimmed.length === 0) {
    return invalidResult('CSV file is empty.');
  }

  const controlCount = countControlChars(normalized);
  if (controlCount > 0 && (controlCount / normalized.length > 0.05 || controlCount >= 10)) {
    return invalidResult('File contains binary or control characters and cannot be viewed as CSV.');
  }

  const replacementCount = countReplacementChars(normalized);
  if (replacementCount >= 10 && replacementCount / normalized.length > 0.2) {
    return invalidResult('File appears corrupted or uses an unsupported binary encoding.');
  }

  const nonCsvError = looksLikeNonCsvStructuredText(trimmed);
  if (nonCsvError) {
    return invalidResult(nonCsvError);
  }

  // Skip leading blank lines to locate header row
  let cursor = 0;
  let headerCells: string[] | null = null;

  while (cursor < normalized.length) {
    const strict = scanStrictRecord(normalized, cursor);
    const isBlankRow = strict.cells.length === 1 && strict.cells[0].trim() === '';

    if (isBlankRow) {
      cursor = strict.nextIndex;
      continue;
    }

    if (strict.unclosedQuote) {
      return invalidResult('CSV header row has an unclosed quote and cannot be parsed.');
    }

    if (strict.quoteError) {
      return invalidResult('CSV header row contains malformed quoting.');
    }

    const cleanedHeaders: string[] = [];
    for (const cell of strict.cells) {
      if (cell.includes('\uFFFD') || hasControlChars(cell)) {
        return invalidResult('CSV header contains corrupted or invalid characters.');
      }
      cleanedHeaders.push(cell.replace(/\n/g, ' ').trim());
    }

    if (cleanedHeaders.length === 0 || cleanedHeaders.every((h) => h === '')) {
      return invalidResult('CSV header row has no column names.');
    }

    headerCells = cleanedHeaders;
    cursor = strict.nextIndex;
    break;
  }

  if (!headerCells) {
    return invalidResult('CSV file contains no valid header row.');
  }

  const expectedCols = headerCells.length;
  const rows: string[][] = [];
  let cleanedRowsCount = 0;
  let skippedColumnsCount = 0;
  let skippedRowsCount = 0;
  let totalDataRows = 0;
  let severelyBrokenRows = 0;
  let multiColOnSingleHeaderRows = 0;

  while (cursor < normalized.length) {
    const recordStart = cursor;
    const strict = scanStrictRecord(normalized, recordStart);
    const spannedMultipleLines = normalized.slice(recordStart, strict.nextIndex).includes('\n');

    let rawCells = strict.cells;
    let nextCursor = strict.nextIndex;
    let rowCleaned = false;
    let hadSevereQuoteIssue = false;

    const shouldRecoverSingleLine =
      strict.unclosedQuote ||
      (strict.quoteError && spannedMultipleLines) ||
      (spannedMultipleLines && strict.cells.length > expectedCols);

    if (shouldRecoverSingleLine) {
      const nlIdx = normalized.indexOf('\n', recordStart);
      const lineEnd = nlIdx === -1 ? normalized.length : nlIdx;
      const singleLine = normalized.slice(recordStart, lineEnd);
      const recovered = parseCsvLineLenient(singleLine);
      rawCells = recovered.cells;
      nextCursor = nlIdx === -1 ? normalized.length : nlIdx + 1;
      rowCleaned = true;
      hadSevereQuoteIssue = strict.unclosedQuote || recovered.hadQuoteRepair;
    } else if (strict.quoteError) {
      const nlIdx = normalized.indexOf('\n', recordStart);
      const lineEnd = nlIdx === -1 ? normalized.length : nlIdx;
      const singleLine = normalized.slice(recordStart, lineEnd);
      const recovered = parseCsvLineLenient(singleLine);
      rawCells = recovered.cells;
      nextCursor = nlIdx === -1 ? normalized.length : nlIdx + 1;
      rowCleaned = true;
      hadSevereQuoteIssue = true;
    }

    cursor = nextCursor;

    // Skip blank lines
    if (rawCells.length === 1 && rawCells[0].trim() === '') {
      continue;
    }

    totalDataRows++;

    if (expectedCols === 1 && rawCells.length > 1) {
      multiColOnSingleHeaderRows++;
    }

    // Clean cell values and check for cell-level corruption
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

    // If a row is overwhelmingly corrupted, skip the entire row
    if (
      corruptedCellCount > 0 &&
      (corruptedCellCount >= Math.ceil(sanitizedCells.length / 2) ||
        (sanitizedCells.length === 1 && corruptedCellCount === 1))
    ) {
      skippedRowsCount++;
      severelyBrokenRows++;
      continue;
    }

    // Reconcile column count with header
    let finalCells: string[];
    if (sanitizedCells.length > expectedCols) {
      skippedColumnsCount += sanitizedCells.length - expectedCols;
      finalCells = sanitizedCells.slice(0, expectedCols);
      rowCleaned = true;
    } else if (sanitizedCells.length < expectedCols) {
      finalCells = [
        ...sanitizedCells,
        ...Array<string>(expectedCols - sanitizedCells.length).fill(''),
      ];
      rowCleaned = true;
      if (expectedCols >= 2 && sanitizedCells.length === 1) {
        severelyBrokenRows++;
      }
    } else {
      finalCells = sanitizedCells;
    }

    if (hadSevereQuoteIssue && !shouldRecoverSingleLine) {
      severelyBrokenRows++;
    } else if (hadSevereQuoteIssue && expectedCols >= 2 && rawCells.length !== expectedCols) {
      severelyBrokenRows++;
    }

    if (rowCleaned) {
      cleanedRowsCount++;
    }

    rows.push(finalCells);
  }

  if (totalDataRows > 0 && rows.length === 0) {
    return invalidResult('All rows in this CSV file are corrupted or unreadable.');
  }

  if (expectedCols === 1 && totalDataRows >= 2 && multiColOnSingleHeaderRows / totalDataRows > 0.5) {
    return invalidResult('File structure does not match valid CSV formatting.');
  }

  if (expectedCols >= 2 && totalDataRows >= 2 && severelyBrokenRows / totalDataRows > 0.6) {
    return invalidResult('File appears malformed or is not valid CSV.');
  }

  return {
    isValid: true,
    headers: headerCells,
    rows,
    cleanedRowsCount,
    skippedColumnsCount,
    skippedRowsCount,
  };
}
