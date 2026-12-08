import { describe, expect, test } from 'bun:test';
import { initializePlugins, pluginRegistry } from '../index';
import { formatBytes, isImageFile, isSvgFile } from './utils';
import { isSearchableTextFile } from '../../services/search/workspaceSearch';

describe('image plugin & utilities', () => {
  test('registers imagePlugin for all supported image extensions', () => {
    initializePlugins();
    for (const fileName of [
      'photo.png',
      'photo.PNG',
      'pic.jpg',
      'pic.jpeg',
      'anim.gif',
      'hero.webp',
      'icon.svg',
      'icon.SVG',
      'bitmap.bmp',
      'favicon.ico',
      'modern.avif',
    ]) {
      expect(pluginRegistry.getForFile(fileName).id).toBe('image');
    }
  });

  test('isSvgFile only matches .svg files', () => {
    expect(isSvgFile('logo.svg')).toBe(true);
    expect(isSvgFile('LOGO.SVG')).toBe(true);
    expect(isSvgFile('logo.svgz')).toBe(false);
    expect(isSvgFile('photo.png')).toBe(false);
  });

  test('isImageFile matches supported image extensions', () => {
    expect(isImageFile('banner.webp')).toBe(true);
    expect(isImageFile('diagram.svg')).toBe(true);
    expect(isImageFile('notes.md')).toBe(false);
    expect(isImageFile('doc.pdf')).toBe(false);
  });

  test('formatBytes formats bytes, kilobytes, and megabytes', () => {
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(2048)).toBe('2.0 KB');
    expect(formatBytes(1024 * 1024 * 1.5)).toBe('1.50 MB');
  });

  test('workspace search treats SVG as searchable text and raster images as binary', () => {
    expect(isSearchableTextFile('icon.svg')).toBe(true);
    expect(isSearchableTextFile('photo.png')).toBe(false);
    expect(isSearchableTextFile('modern.avif')).toBe(false);
  });
});
