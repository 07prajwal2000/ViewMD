import type { FileEntry } from '../../types/fileSystem';

export interface LaunchParamsWithFiles {
  targetURL?: string;
  files?: FileSystemHandle[];
}

export interface LaunchQueueInterface {
  setConsumer(consumer: (launchParams: LaunchParamsWithFiles) => void | Promise<void>): void;
}

export function createDiskFileEntry(fileHandle: FileSystemFileHandle): FileEntry {
  return {
    id: `disk:${fileHandle.name}`,
    name: fileHandle.name,
    path: fileHandle.name,
    kind: 'file',
    handle: fileHandle,
    fileHandle,
  };
}

export async function consumeLaunchParams(
  launchParams: LaunchParamsWithFiles | undefined,
  openFile: (entry: FileEntry) => Promise<void>
): Promise<void> {
  if (!launchParams?.files || launchParams.files.length === 0) return;

  for (const handle of launchParams.files) {
    if (handle.kind !== 'file') continue;
    const fileHandle = handle as FileSystemFileHandle;
    const entry = createDiskFileEntry(fileHandle);
    try {
      await openFile(entry);
    } catch (err) {
      console.error('[PWA] Failed to open launched file handle:', err);
    }
  }
}

export function registerPwaLaunchConsumer(
  launchQueue: LaunchQueueInterface | undefined,
  getOpenFile: () => (entry: FileEntry) => Promise<void>
): boolean {
  if (!launchQueue || typeof launchQueue.setConsumer !== 'function') {
    return false;
  }

  launchQueue.setConsumer(async (launchParams) => {
    await consumeLaunchParams(launchParams, getOpenFile());
  });
  return true;
}
