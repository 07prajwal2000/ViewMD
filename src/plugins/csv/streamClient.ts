import { CsvStreamParser } from './parser';
import type {
  CsvWorkerBatchMessage,
  CsvWorkerDoneMessage,
  CsvWorkerResponse,
} from './csvWorker';

export interface CsvStreamCallbacks {
  onBatch: (batch: Omit<CsvWorkerBatchMessage, 'type' | 'id'>) => void;
  onDone: (done: Omit<CsvWorkerDoneMessage, 'type' | 'id'>) => void;
}

let nextJobId = 1;

async function streamOnMainThreadFallback(
  source: Blob | string,
  callbacks: CsvStreamCallbacks,
  isCancelled: () => boolean
): Promise<void> {
  const parser = new CsvStreamParser();
  let headers: string[] = [];
  let bytesRead = 0;
  const totalBytes = source instanceof Blob ? source.size : source.length;
  const CHUNK_SIZE = 256 * 1024;

  const yieldFrame = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

  if (source instanceof Blob) {
    const reader = source.stream().getReader();
    const decoder = new TextDecoder('utf-8', { fatal: false });

    while (true) {
      if (isCancelled()) {
        await reader.cancel();
        return;
      }

      const { done, value } = await reader.read();
      if (done) {
        const tail = decoder.decode();
        if (tail.length > 0) {
          const res = parser.pushChunk(tail);
          if (res.abortedError) {
            callbacks.onDone({
              isValid: false,
              headers: [],
              rows: [],
              cleanedRowsCount: 0,
              skippedColumnsCount: 0,
              skippedRowsCount: 0,
              error: res.abortedError,
            });
            return;
          }
          if (res.batch) {
            headers = res.batch.headers;
            callbacks.onBatch({
              headers,
              rows: res.batch.newRows,
              bytesRead,
              totalBytes,
              cleanedRowsCount: res.batch.cleanedRowsCount,
              skippedColumnsCount: res.batch.skippedColumnsCount,
              skippedRowsCount: res.batch.skippedRowsCount,
            });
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
        callbacks.onDone({
          isValid: false,
          headers: [],
          rows: [],
          cleanedRowsCount: 0,
          skippedColumnsCount: 0,
          skippedRowsCount: 0,
          error: res.abortedError,
        });
        return;
      }

      if (res.batch) {
        headers = res.batch.headers;
        callbacks.onBatch({
          headers,
          rows: res.batch.newRows,
          bytesRead,
          totalBytes,
          cleanedRowsCount: res.batch.cleanedRowsCount,
          skippedColumnsCount: res.batch.skippedColumnsCount,
          skippedRowsCount: res.batch.skippedRowsCount,
        });
      }

      await yieldFrame();
    }
  } else {
    for (let offset = 0; offset < source.length; offset += CHUNK_SIZE) {
      if (isCancelled()) return;

      const chunk = source.slice(offset, offset + CHUNK_SIZE);
      bytesRead = Math.min(source.length, offset + chunk.length);

      const res = parser.pushChunk(chunk);
      if (res.abortedError) {
        callbacks.onDone({
          isValid: false,
          headers: [],
          rows: [],
          cleanedRowsCount: 0,
          skippedColumnsCount: 0,
          skippedRowsCount: 0,
          error: res.abortedError,
        });
        return;
      }

      if (res.batch) {
        headers = res.batch.headers;
        callbacks.onBatch({
          headers,
          rows: res.batch.newRows,
          bytesRead,
          totalBytes,
          cleanedRowsCount: res.batch.cleanedRowsCount,
          skippedColumnsCount: res.batch.skippedColumnsCount,
          skippedRowsCount: res.batch.skippedRowsCount,
        });
      }

      if (offset + CHUNK_SIZE < source.length) {
        await yieldFrame();
      }
    }
  }

  if (isCancelled()) return;

  const doneRes = parser.finish();
  callbacks.onDone({
    isValid: doneRes.isValid,
    headers: doneRes.headers,
    rows: doneRes.newRows,
    cleanedRowsCount: doneRes.cleanedRowsCount,
    skippedColumnsCount: doneRes.skippedColumnsCount,
    skippedRowsCount: doneRes.skippedRowsCount,
    error: doneRes.error,
  });
}

export function startCsvStream(
  source: Blob | string,
  callbacks: CsvStreamCallbacks
): () => void {
  const jobId = nextJobId++;
  let cancelled = false;

  if (typeof Worker !== 'undefined') {
    try {
      const worker = new Worker(new URL('./csvWorker.ts', import.meta.url), {
        type: 'module',
      });

      worker.onmessage = (event: MessageEvent<CsvWorkerResponse>) => {
        if (cancelled || event.data.id !== jobId) return;

        if (event.data.type === 'batch') {
          callbacks.onBatch({
            headers: event.data.headers,
            rows: event.data.rows,
            bytesRead: event.data.bytesRead,
            totalBytes: event.data.totalBytes,
            cleanedRowsCount: event.data.cleanedRowsCount,
            skippedColumnsCount: event.data.skippedColumnsCount,
            skippedRowsCount: event.data.skippedRowsCount,
          });
        } else {
          callbacks.onDone({
            isValid: event.data.isValid,
            headers: event.data.headers,
            rows: event.data.rows,
            cleanedRowsCount: event.data.cleanedRowsCount,
            skippedColumnsCount: event.data.skippedColumnsCount,
            skippedRowsCount: event.data.skippedRowsCount,
            error: event.data.error,
          });
          worker.terminate();
        }
      };

      worker.onerror = () => {
        if (cancelled) return;
        worker.terminate();
        void streamOnMainThreadFallback(source, callbacks, () => cancelled);
      };

      worker.postMessage({ id: jobId, source });

      return () => {
        cancelled = true;
        worker.terminate();
      };
    } catch {
      // Fallback below if worker creation is blocked
    }
  }

  void streamOnMainThreadFallback(source, callbacks, () => cancelled);

  return () => {
    cancelled = true;
  };
}
