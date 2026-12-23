import { describe, expect, test } from 'bun:test';
import {
  isRelativeAssetPath,
  isLocalRelativeAssetPath,
  normalizeRelativeAssetPath,
  resolveUrlAgainstOrigin,
  collectRelativeAssetPaths,
  extractHashFragment,
  ensureBlobMimeType,
  readRelativeAssetBlob,
} from './relativeAssets';

describe('isRelativeAssetPath', () => {
  test('accepts relative and root-relative paths', () => {
    expect(isRelativeAssetPath('image.png')).toBe(true);
    expect(isRelativeAssetPath('./image.png')).toBe(true);
    expect(isRelativeAssetPath('../assets/video.mp4')).toBe(true);
    expect(isRelativeAssetPath('assets/sub/pic.webp')).toBe(true);
    expect(isRelativeAssetPath('/static/logo.svg')).toBe(true);
  });

  test('rejects external URLs, data/blob URIs, anchors, and empty strings', () => {
    expect(isRelativeAssetPath('')).toBe(false);
    expect(isRelativeAssetPath('   ')).toBe(false);
    expect(isRelativeAssetPath('#section-1')).toBe(false);
    expect(isRelativeAssetPath('https://example.com/a.png')).toBe(false);
    expect(isRelativeAssetPath('http://example.com/a.png')).toBe(false);
    expect(isRelativeAssetPath('//cdn.example.com/a.png')).toBe(false);
    expect(isRelativeAssetPath('data:image/png;base64,abc')).toBe(false);
    expect(isRelativeAssetPath('blob:https://example.com/123')).toBe(false);
    expect(isRelativeAssetPath('mailto:a@b.com')).toBe(false);
    expect(isRelativeAssetPath('C:\\Users\\a.png')).toBe(false);
  });
});

describe('isLocalRelativeAssetPath', () => {
  test('excludes root-relative paths', () => {
    expect(isLocalRelativeAssetPath('./photo.png')).toBe(true);
    expect(isLocalRelativeAssetPath('assets/video.mp4')).toBe(true);
    expect(isLocalRelativeAssetPath('/web/root/logo.png')).toBe(false);
  });
});

describe('normalizeRelativeAssetPath', () => {
  test('resolves relative to document directory', () => {
    expect(normalizeRelativeAssetPath('docs/guide/intro.md', 'pic.png')).toBe('docs/guide/pic.png');
    expect(normalizeRelativeAssetPath('docs/guide/intro.md', './pic.png')).toBe('docs/guide/pic.png');
    expect(normalizeRelativeAssetPath('docs/guide/intro.md', '../images/pic.png')).toBe('docs/images/pic.png');
    expect(normalizeRelativeAssetPath('deck.mdp', 'media/demo.mp4')).toBe('media/demo.mp4');
  });

  test('resolves root-relative paths against base directory root', () => {
    expect(normalizeRelativeAssetPath('docs/guide/intro.md', '/assets/logo.svg')).toBe('assets/logo.svg');
  });

  test('decodes percent-encoding and strips query/hash suffixes', () => {
    expect(normalizeRelativeAssetPath('notes.md', './my%20photo.png?v=1#frag')).toBe('my photo.png');
    expect(extractHashFragment('./demo.mp4#t=10')).toBe('#t=10');
  });

  test('normalizes Windows backslashes', () => {
    expect(normalizeRelativeAssetPath('docs\\a.md', '..\\img\\b.png')).toBe('img/b.png');
  });

  test('returns null when escaping above root or given non-relative URL', () => {
    expect(normalizeRelativeAssetPath('deck.mdp', '../outside.png')).toBeNull();
    expect(normalizeRelativeAssetPath('a/b.md', '../../../outside.png')).toBeNull();
    expect(normalizeRelativeAssetPath('deck.mdp', 'https://example.com/a.png')).toBeNull();
  });
});

describe('resolveUrlAgainstOrigin', () => {
  test('resolves relative and root-relative paths against originUrl', () => {
    const origin = 'https://example.com/docs/guide/readme.md';
    expect(resolveUrlAgainstOrigin('./hero.png', origin)).toBe('https://example.com/docs/guide/hero.png');
    expect(resolveUrlAgainstOrigin('../img/a.png', origin)).toBe('https://example.com/docs/img/a.png');
    expect(resolveUrlAgainstOrigin('/assets/logo.png', origin)).toBe('https://example.com/assets/logo.png');
  });

  test('leaves absolute, data, blob, and anchor URLs unchanged', () => {
    const origin = 'https://example.com/docs/readme.md';
    expect(resolveUrlAgainstOrigin('https://other.com/a.png', origin)).toBe('https://other.com/a.png');
    expect(resolveUrlAgainstOrigin('data:image/png;base64,abc', origin)).toBe('data:image/png;base64,abc');
    expect(resolveUrlAgainstOrigin('blob:https://app/id', origin)).toBe('blob:https://app/id');
    expect(resolveUrlAgainstOrigin('#top', origin)).toBe('#top');
  });
});

describe('collectRelativeAssetPaths', () => {
  test('collects markdown images, HTML media/embed tags, and CSS url()', () => {
    const md = `
# Demo

![Alt](./cover.png "right")
![Space](<images/my photo.jpg>)
![External](https://example.com/remote.png)
![Inline](data:image/png;base64,abc)

<video src="./demo.mp4" poster="thumb.jpg" controls>
  <source src="assets/demo.webm" type="video/webm" />
</video>
<audio src='./clip.mp3'></audio>
<embed src=slides.pdf />
<iframe src="./widget.html"></iframe>
<div style="background-image: url('bg/pattern.svg')"></div>

\`\`\`markdown
![Ignored](./inside-code-block.png)
\`\`\`

Inline \`![Also ignored](./inline.png)\`.
`;

    expect(collectRelativeAssetPaths(md)).toEqual([
      './cover.png',
      'images/my photo.jpg',
      './demo.mp4',
      'thumb.jpg',
      'assets/demo.webm',
      './clip.mp3',
      'slides.pdf',
      './widget.html',
      'bg/pattern.svg',
    ]);
  });
});

describe('ensureBlobMimeType & readRelativeAssetBlob', () => {
  test('infers MIME type when File.type is empty', () => {
    const svg = new File(['<svg/>'], 'icon.svg', { type: '' });
    expect(ensureBlobMimeType(svg).type).toBe('image/svg+xml');

    const mp4 = new File(['data'], 'clip.mp4', { type: 'video/mp4' });
    expect(ensureBlobMimeType(mp4).type).toBe('video/mp4');
  });

  test('reads a nested relative asset from a mock directory handle', async () => {
    const fakeFile = new File(['png-bytes'], 'hero.png', { type: 'image/png' });
    const fakeFileHandle = {
      kind: 'file',
      name: 'hero.png',
      getFile: async () => fakeFile,
    } as unknown as FileSystemFileHandle;

    const imagesDir = {
      kind: 'directory',
      name: 'images',
      getFileHandle: async (name: string) => {
        if (name === 'hero.png') return fakeFileHandle;
        throw new Error('NotFound');
      },
      getDirectoryHandle: async () => {
        throw new Error('NotFound');
      },
    } as unknown as FileSystemDirectoryHandle;

    const rootDir = {
      kind: 'directory',
      name: 'root',
      getDirectoryHandle: async (name: string) => {
        if (name === 'images') return imagesDir;
        throw new Error('NotFound');
      },
      getFileHandle: async () => {
        throw new Error('NotFound');
      },
    } as unknown as FileSystemDirectoryHandle;

    const blob = await readRelativeAssetBlob(rootDir, 'docs/intro.md', '../images/hero.png');
    expect(blob).not.toBeNull();
    expect(await blob!.text()).toBe('png-bytes');
    expect(blob!.type).toBe('image/png');

    expect(await readRelativeAssetBlob(rootDir, 'docs/intro.md', '../../outside.png')).toBeNull();
    expect(await readRelativeAssetBlob(rootDir, 'docs/intro.md', '../images/missing.png')).toBeNull();
  });
});
