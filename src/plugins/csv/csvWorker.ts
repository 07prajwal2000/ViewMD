import { CsvStreamParser } from './parser';

export interface CsvWorkerRequest {
  id: number;
  source: Blob | string;
}

export interface CsvWorkerBatchMessage {
  type: 'batch';
  id: number;
  headers: string[];
  rows: string[][];
  bytesRead: number;
  totalBytes: number;
  cleanedRowsCount: number;
  skippedColumnsCount: number;
  skippedRowsCount: number;
}

export interface CsvWorkerDoneMessage {
  type: 'done';
  id: number;
  isValid: boolean;
  headers: string[];
  rows: string[][];
  cleanedRowsCount: number;
  skippedColumnsCount: number;
  skippedRowsCount: number;
  error?: string;
}

export type CsvWorkerResponse = CsvWorkerBatchMessage | CsvWorkerDoneMessage;

interface WorkerGlobalLike {
  postMessage: (message: CsvWorkerResponse) => void;
  addEventListener: (
    type: 'message',
    listener: (event: MessageEvent<CsvWorkerRequest>) => void
  ) => void;
}

const workerScope = globalThis as unknown as WorkerGlobalLike;

const BATCH_ROW_THRESHOLD = 4000;
const BATCH_MS_THRESHOLD = 60;
const STRING_CHUNK_SIZE = 256 * 1024;

let activeJobId = 0;

function postDoneInvalid(id: number, error: string): void {
  workerScope.postMessage({
    type: 'done',
    id,
    isValid: false,
    headers: [],
    rows: [],
    cleanedRowsCount: 0,
    skippedColumnsCount: 0,
    skippedRowsCount: 0,
    error,
  });
}

async function processJob(id: number, source: Blob | string): Promise<void> {
  const parser = new CsvStreamParser();
  let headers: string[] = [];
  let pendingRows: string[][] = [];
  let cleanedRowsCount = 0;
  let skippedColumnsCount = 0;
  let skippedRowsCount = 0;
  let bytesRead = 0;
  const totalBytes = source instanceof Blob ? source.size : source.length;
  let lastFlushTime = performance.now();

  const flushBatch = (force = false) => {
    if (headers.length === 0) return;
    const now = performance.now();
    if (
      force ||
      pendingRows.length >= BATCH_ROW_THRESHOLD ||
      (pendingRows.length > 0 && now - lastFlushTime >= BATCH_MS_THRESHOLD)
    ) {
      workerScope.postMessage({
        type: 'batch',
        id,
        headers,
        rows: pendingRows,
        bytesRead,
        totalBytes,
        cleanedRowsCount,
        skippedColumnsCount,
        skippedRowsCount,
      });
      pendingRows = [];
      lastFlushTime = now;
    }
  };

  if (source instanceof Blob) {
    const reader = source.stream().getReader();
    const decoder = new TextDecoder('utf-8', { fatal: false });

    try {
      while (true) {
        if (activeJobId !== id) {
          await reader.cancel();
          return;
        }

        const { done, value } = await reader.read();
        if (done) {
          const tail = decoder.decode();
          if (tail.length > 0) {
            const tailRes = parser.pushChunk(tail);
            if (tailRes.abortedError) {
              postDoneInvalid(id, tailRes.abortedError);
              return;
            }
            if (tailRes.batch) {
              headers = tailRes.batch.headers;
              if (tailRes.batch.newRows.length > 0) {
                pendingRows.push(...tailRes.batch.newRows);
              }
              cleanedRowsCount = tailRes.batch.cleanedRowsCount;
              skippedColumnsCount = tailRes.batch.skippedColumnsCount;
              skippedRowsCount = tailRes.batch.skippedRowsCount;
            }
          }
          break;
        }

        bytesRead += value.byteLength;
        const textChunk = decoder.decode(value, { stream: true });
        if (textChunk.length === 0) continue;

        const res = parser.pushChunk(textChunk);
        if (res.abortedError) {
          await reader.cancel();
          postDoneInvalid(id, res.abortedError);
          return;
        }

        if (res.batch) {
          headers = res.batch.headers;
          if (res.batch.newRows.length > 0) {
            pendingRows.push(...res.batch.newRows);
          }
          cleanedRowsCount = res.batch.cleanedRowsCount;
          skippedColumnsCount = res.batch.skippedColumnsCount;
          skippedRowsCount = res.batch.skippedRowsCount;
          flushBatch(false);
        }
      }
    } catch (err) {
      postDoneInvalid(
        id,
        err instanceof Error ? err.message : 'Failed to stream CSV file.'
      );
      return;
    }
  } else {
    for (let offset = 0; offset < source.length; offset += STRING_CHUNK_SIZE) {
      if (activeJobId !== id) return;

      const chunk = source.slice(offset, offset + STRING_CHUNK_SIZE);
      bytesRead = Math.min(source.length, offset + chunk.length);

      const res = parser.pushChunk(chunk);
      if (res.abortedError) {
        postDoneInvalid(id, res.abortedError);
        return;
      }

      if (res.batch) {
        headers = res.batch.headers;
        if (res.batch.newRows.length > 0) {
          pendingRows.push(...res.batch.newRows);
        }
        cleanedRowsCount = res.batch.cleanedRowsCount;
        skippedColumnsCount = res.batch.skippedColumnsCount;
        skippedRowsCount = res.batch.skippedRowsCount;
        flushBatch(false);
      }
    }
  }

  if (activeJobId !== id) return;

  const doneRes = parser.finish();
  if (!doneRes.isValid) {
    postDoneInvalid(id, doneRes.error || 'Invalid CSV content.');
    return;
  }

  if (doneRes.newRows.length > 0) {
    pendingRows.push(...doneRes.newRows);
  }

  workerScope.postMessage({
    type: 'done',
    id,
    isValid: true,
    headers: doneRes.headers,
    rows: pendingRows,
    cleanedRowsCount: doneRes.cleanedRowsCount,
    skippedColumnsCount: doneRes.skippedColumnsCount,
    skippedRowsCount: doneRes.skippedRowsCount,
  });
}

workerScope.addEventListener('message', (event: MessageEvent<CsvWorkerRequest>) => {
  const { id, source } = event.data;
  activeJobId = id;
  void processJob(id, source);
});
