export const IMAGE_EXTENSIONS = [
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.svg',
  '.bmp',
  '.ico',
  '.avif',
] as const;

export type ImageViewMode = 'preview' | 'split' | 'edit';

const IMAGE_VIEW_MODE_STORAGE_KEY = 'viewmd_image_view_mode';

export function isSvgFile(fileName: string): boolean {
  return fileName.toLowerCase().endsWith('.svg');
}

export function isImageFile(fileName: string): boolean {
  const lower = fileName.toLowerCase();
  return IMAGE_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

export function getStoredImageViewMode(): ImageViewMode {
  try {
    const val = localStorage.getItem(IMAGE_VIEW_MODE_STORAGE_KEY);
    if (val === 'preview' || val === 'split' || val === 'edit') {
      return val;
    }
  } catch {
    // Ignore storage errors
  }
  return 'preview';
}

export function setStoredImageViewMode(mode: ImageViewMode): void {
  try {
    localStorage.setItem(IMAGE_VIEW_MODE_STORAGE_KEY, mode);
  } catch {
    // Ignore storage errors
  }
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
