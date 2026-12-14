import { describe, expect, test } from 'bun:test';
import { initializePlugins, pluginRegistry } from '../index';
import { CsvStreamParser, parseCsv } from './parser';
import { startCsvStream } from './streamClient';
import {
  computeAutoFitColumnWidth,
  computeInitialColumnWidths,
  filterCsvRows,
  isCsvFile,
  sortCsvRows,
} from './utils';
import { isSearchableTextFile } from '../../services/search/workspaceSearch';

describe('csv plugin & utilities', () => {
  test('registers csvPlugin for .csv files and marks them searchable', () => {
    initializePlugins();
    expect(pluginRegistry.getForFile('data.csv').id).toBe('csv');
    expect(pluginRegistry.getForFile('REPORT.CSV').id).toBe('csv');
    expect(isCsvFile('export.csv')).toBe(true);
    expect(isCsvFile('notes.md')).toBe(false);
    expect(isSearchableTextFile('data.csv')).toBe(true);
  });

  test('parses standard CSV with quotes, escaped quotes, BOM, CRLF, and multiline fields', () => {
    const csv =
      '\uFEFFid,name,notes\r\n' +
      '1,"Alice, Bob","Likes ""quotes"""\r\n' +
      '2,Charlie,"Line 1\nLine 2"\r\n';

    const result = parseCsv(csv);
    expect(result.isValid).toBe(true);
    expect(result.headers).toEqual(['id', 'name', 'notes']);
    expect(result.rows).toEqual([
      ['1', 'Alice, Bob', 'Likes "quotes"'],
      ['2', 'Charlie', 'Line 1\nLine 2'],
    ]);
    expect(result.cleanedRowsCount).toBe(0);
    expect(result.skippedColumnsCount).toBe(0);
    expect(result.skippedRowsCount).toBe(0);
  });

  test('parses header-only CSV cleanly', () => {
    const result = parseCsv('id,name,email\n');
    expect(result.isValid).toBe(true);
    expect(result.headers).toEqual(['id', 'name', 'email']);
    expect(result.rows).toEqual([]);
  });

  test('cleans up later rows by skipping extra columns and padding short rows', () => {
    const csv = [
      'id,name,role',
      '1,Alice,Admin',
      '2,Bob,User,extra-1,extra-2',
      '3,Charlie',
      '4,Dana,Editor',
    ].join('\n');

    const result = parseCsv(csv);
    expect(result.isValid).toBe(true);
    expect(result.headers).toEqual(['id', 'name', 'role']);
    expect(result.rows).toEqual([
      ['1', 'Alice', 'Admin'],
      ['2', 'Bob', 'User'],
      ['3', 'Charlie', ''],
      ['4', 'Dana', 'Editor'],
    ]);
    expect(result.cleanedRowsCount).toBe(2);
    expect(result.skippedColumnsCount).toBe(2);
  });

  test('recovers from unclosed quotes on later rows without corrupting following rows', () => {
    const csv = [
      'id,name,status',
      '1,Alice,active',
      '2,"Bob,pending',
      '3,Charlie,active',
      '4,"Dana",paused',
    ].join('\n');

    const result = parseCsv(csv);
    expect(result.isValid).toBe(true);
    expect(result.rows).toEqual([
      ['1', 'Alice', 'active'],
      ['2', 'Bob', 'pending'],
      ['3', 'Charlie', 'active'],
      ['4', 'Dana', 'paused'],
    ]);
    expect(result.cleanedRowsCount).toBe(1);
  });

  test('cleans control characters and skips isolated corrupted rows', () => {
    const csv = [
      'id,name,notes',
      '1,Alice,ok',
      '2,Bob,clean\x07note',
      '3,\uFFFD\uFFFD,\uFFFD\uFFFD',
      '4,Dana,fine',
    ].join('\n');

    const result = parseCsv(csv);
    expect(result.isValid).toBe(true);
    expect(result.rows).toEqual([
      ['1', 'Alice', 'ok'],
      ['2', 'Bob', 'cleannote'],
      ['4', 'Dana', 'fine'],
    ]);
    expect(result.cleanedRowsCount).toBe(1);
    expect(result.skippedRowsCount).toBe(1);
  });

  test('rejects empty, binary, JSON, HTML, and corrupted files completely', () => {
    expect(parseCsv('').isValid).toBe(false);
    expect(parseCsv('   \n\t  ').isValid).toBe(false);
    expect(parseCsv('a,b\n1,\x002').isValid).toBe(false);
    expect(parseCsv('{"a": 1, "b": [2, 3]}').isValid).toBe(false);
    expect(parseCsv('<!DOCTYPE html><html><body>Hi</body></html>').isValid).toBe(false);
    expect(parseCsv('"unclosed_header,col2\n1,2').isValid).toBe(false);
    expect(parseCsv(',,,\n1,2,3,4').isValid).toBe(false);
    expect(parseCsv('a,b\n\uFFFD\uFFFD\uFFFD\uFFFD\uFFFD\uFFFD').isValid).toBe(false);
  });

  test('rejects non-CSV prose/files where majority of rows contradict CSV structure', () => {
    const markdownAsCsv = [
      '# Document Title',
      'This is a sentence, with some commas, inside it.',
      'Another line, also with, extra, commas, everywhere.',
      'And one more, with two.',
    ].join('\n');

    const result = parseCsv(markdownAsCsv);
    expect(result.isValid).toBe(false);
    expect(result.rows).toEqual([]);
  });

  test('filters rows globally or by specific column and preserves original row index', () => {
    const rows = [
      ['1', 'Alice', 'Engineering'],
      ['2', 'Bob', 'Marketing'],
      ['3', 'Charlie', 'Engineering'],
    ];

    const globalMatches = filterCsvRows(rows, 'eng', 'all');
    expect(globalMatches.map((r) => r.originalIndex)).toEqual([0, 2]);

    const nameMatches = filterCsvRows(rows, 'bob', 1);
    expect(nameMatches.map((r) => r.originalIndex)).toEqual([1]);

    const wrongColMatches = filterCsvRows(rows, 'bob', 2);
    expect(wrongColMatches).toEqual([]);
  });

  test('sorts rows numerically and lexicographically', () => {
    const indexed = [
      { row: ['10', 'Charlie'], originalIndex: 0 },
      { row: ['2', 'alice'], originalIndex: 1 },
      { row: ['1', 'Bob'], originalIndex: 2 },
    ];

    const ascNum = sortCsvRows(indexed, 0, 'asc');
    expect(ascNum.map((r) => r.row[0])).toEqual(['1', '2', '10']);

    const descName = sortCsvRows(indexed, 1, 'desc');
    expect(descName.map((r) => r.row[1])).toEqual(['Charlie', 'Bob', 'alice']);
  });

  test('computes bounded column widths for initial and auto-fit views', () => {
    const headers = ['id', 'description'];
    const rows = [['1', 'A very long description that exceeds typical column width limits in a spreadsheet view']];

    const initial = computeInitialColumnWidths(headers, rows);
    expect(initial[0]).toBeGreaterThanOrEqual(96);
    expect(initial[1]).toBeLessThanOrEqual(300);

    const fit = computeAutoFitColumnWidth('description', rows, 1);
    expect(fit).toBeGreaterThan(initial[1]);
    expect(fit).toBeLessThanOrEqual(480);
  });

  test('CsvStreamParser handles CRLF, escaped quotes, and multiline quotes split across arbitrary chunks', () => {
    const csv =
      '\uFEFFid,name,notes\r\n' +
      '1,"Alice, Bob","Likes ""quotes"""\r\n' +
      '2,Charlie,"Line 1\nLine 2"\r\n' +
      '3,Dana,ok,extra-col\r\n';

    const parser = new CsvStreamParser();
    const collectedRows: string[][] = [];
    let headers: string[] = [];

    // Feed tiny 7-character chunks to force splits mid-CRLF, mid-quote, mid-header
    for (let i = 0; i < csv.length; i += 7) {
      const res = parser.pushChunk(csv.slice(i, i + 7));
      expect(res.abortedError).toBeUndefined();
      if (res.batch) {
        headers = res.batch.headers;
        collectedRows.push(...res.batch.newRows);
      }
    }

    const done = parser.finish();
    expect(done.isValid).toBe(true);
    headers = done.headers;
    collectedRows.push(...done.newRows);

    expect(headers).toEqual(['id', 'name', 'notes']);
    expect(collectedRows).toEqual([
      ['1', 'Alice, Bob', 'Likes "quotes"'],
      ['2', 'Charlie', 'Line 1\nLine 2'],
      ['3', 'Dana', 'ok'],
    ]);
    expect(done.skippedColumnsCount).toBe(1);
    expect(done.cleanedRowsCount).toBe(1);
  });

  test('streams a Blob via startCsvStream and parses 140k rows quickly', async () => {
    const header = 'id,name,email,department,salary,notes\n';
    const rowTemplate = (i: number) =>
      `${i},"User ${i}",user${i}@example.com,Engineering,${50000 + (i % 50000)},"Standard record ${i}"\n`;

    const lines: string[] = [header];
    for (let i = 0; i < 140_000; i++) {
      lines.push(rowTemplate(i));
    }
    const blob = new Blob(lines, { type: 'text/csv' });

    const startTime = performance.now();
    const streamedRows: string[][] = [];
    let doneHeaders: string[] = [];
    let isValid = false;

    await new Promise<void>((resolve) => {
      startCsvStream(blob, {
        onBatch: (batch) => {
          streamedRows.push(...batch.rows);
        },
        onDone: (done) => {
          isValid = done.isValid;
          doneHeaders = done.headers;
          streamedRows.push(...done.rows);
          resolve();
        },
      });
    });

    const elapsedMs = performance.now() - startTime;
    expect(isValid).toBe(true);
    expect(doneHeaders).toEqual(['id', 'name', 'email', 'department', 'salary', 'notes']);
    expect(streamedRows.length).toBe(140_000);
    expect(elapsedMs).toBeLessThan(5000);
  });
});
