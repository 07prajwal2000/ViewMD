import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { FileEntry } from '../../types/fileSystem';
import {
  consumeLaunchParams,
  createDiskFileEntry,
  registerPwaLaunchConsumer,
  type LaunchParamsWithFiles,
  type LaunchQueueInterface,
} from './pwaLaunch';

function makeFileHandle(name: string): FileSystemFileHandle {
  return {
    kind: 'file',
    name,
    isSameEntry: async (other: FileSystemHandle) => other.name === name,
  } as unknown as FileSystemFileHandle;
}

describe('pwaLaunch', () => {
  test('createDiskFileEntry creates a disk entry with distinct id prefix', () => {
    const handle = makeFileHandle('notes.md');
    const entry = createDiskFileEntry(handle);

    expect(entry).toEqual({
      id: 'disk:notes.md',
      name: 'notes.md',
      path: 'notes.md',
      kind: 'file',
      handle,
      fileHandle: handle,
    });
  });

  test('consumeLaunchParams opens every file handle and ignores directories', async () => {
    const opened: FileEntry[] = [];
    const dirHandle = { kind: 'directory', name: 'docs' } as unknown as FileSystemDirectoryHandle;
    const mdHandle = makeFileHandle('guide.md');
    const mdpHandle = makeFileHandle('slides.mdp');

    await consumeLaunchParams(
      { files: [dirHandle, mdHandle, mdpHandle] },
      async (entry) => {
        opened.push(entry);
      }
    );

    expect(opened.map((e) => e.name)).toEqual(['guide.md', 'slides.mdp']);
    expect(opened[0].fileHandle).toBe(mdHandle);
    expect(opened[1].fileHandle).toBe(mdpHandle);
  });

  test('consumeLaunchParams continues opening remaining files if one throws', async () => {
    const opened: string[] = [];
    const first = makeFileHandle('broken.md');
    const second = makeFileHandle('healthy.md');

    const origError = console.error;
    console.error = () => {};
    try {
      await consumeLaunchParams({ files: [first, second] }, async (entry) => {
        if (entry.name === 'broken.md') {
          throw new Error('Permission denied');
        }
        opened.push(entry.name);
      });
    } finally {
      console.error = origError;
    }

    expect(opened).toEqual(['healthy.md']);
  });

  test('registerPwaLaunchConsumer resolves latest openFile handler dynamically', async () => {
    let registeredConsumer: ((params: LaunchParamsWithFiles) => void | Promise<void>) | null = null;
    const launchQueue: LaunchQueueInterface = {
      setConsumer(consumer) {
        registeredConsumer = consumer;
      },
    };

    const calls: string[] = [];
    let currentOpenFile = async (entry: FileEntry) => {
      calls.push(`initial:${entry.name}`);
    };

    const registered = registerPwaLaunchConsumer(launchQueue, () => currentOpenFile);
    expect(registered).toBe(true);
    expect(registeredConsumer).not.toBeNull();

    // Update handler after registration (simulates React ref update across renders)
    currentOpenFile = async (entry: FileEntry) => {
      calls.push(`latest:${entry.name}`);
    };

    await registeredConsumer!({ files: [makeFileHandle('readme.md')] });
    expect(calls).toEqual(['latest:readme.md']);
  });

  test('registerPwaLaunchConsumer returns false when launchQueue is unavailable', () => {
    expect(registerPwaLaunchConsumer(undefined, () => async () => {})).toBe(false);
  });

  test('manifest.webmanifest registers a consolidated file handler covering .md and .mdp without duplicate actions', () => {
    const manifestPath = join(process.cwd(), 'public', 'manifest.webmanifest');
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf-8')) as {
      launch_handler?: { client_mode?: string | string[] };
      file_handlers?: Array<{
        action: string;
        accept: Record<string, string[]>;
        launch_type?: string;
      }>;
    };

    expect(manifest.launch_handler?.client_mode).toEqual(['focus-existing', 'auto']);
    expect(manifest.file_handlers).toHaveLength(1);
    const handler = manifest.file_handlers![0];
    expect(handler.action).toBe('./');
    expect(handler.launch_type).toBe('single-client');
    expect(handler.accept['text/markdown']).toContain('.md');
    expect(handler.accept['text/markdown']).toContain('.mdp');
    expect(handler.accept['text/csv']).toContain('.csv');
  });
});
