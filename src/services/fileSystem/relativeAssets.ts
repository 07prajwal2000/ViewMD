import { resolvePath } from './fileAccess';

const SCHEME_REGEX = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;
const FENCED_CODE_REGEX = /(```[\s\S]*?```|~~~[\s\S]*?~~~|``[\s\S]*?``|`[^`\r\n]*`)/g;
const MARKDOWN_IMAGE_REGEX =
  /!\[[^\]]*\]\(\s*(?:<([^>]+)>|([^\s)]+))(?:\s+["'][^"']*["'])?\s*\)/g;
const HTML_MEDIA_TAG_REGEX = /<(?:img|video|audio|source|embed|iframe)\b[^>]*>/gi;
const MEDIA_ATTR_REGEX =
  /\b(?:src|poster)\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>"']+))/gi;
const CSS_URL_REGEX = /url\(\s*["']?([^"')]+)["']?\s*\)/gi;

const MIME_BY_EXTENSION: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  bmp: 'image/bmp',
  ico: 'image/x-icon',
  avif: 'image/avif',
  mp4: 'video/mp4',
  webm: 'video/webm',
  ogg: 'video/ogg',
  ogv: 'video/ogg',
  mov: 'video/quicktime',
  m4v: 'video/mp4',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  m4a: 'audio/mp4',
  flac: 'audio/flac',
  aac: 'audio/aac',
  pdf: 'application/pdf',
};

/**
 * Returns true if the asset reference is a relative path (not empty, hash-only,
 * protocol-relative, or containing a URL scheme / Windows drive prefix).
 */
export function isRelativeAssetPath(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('#')) return false;
  if (trimmed.startsWith('//')) return false;
  if (SCHEME_REGEX.test(trimmed)) return false;
  return true;
}

/**
 * Splits a raw asset reference into its path portion and optional query/hash suffix.
 */
function splitPathAndSuffix(raw: string): { pathPart: string; hash: string } {
  let pathPart = raw.trim();
  let hash = '';

  const hashIdx = pathPart.indexOf('#');
  if (hashIdx !== -1) {
    hash = pathPart.slice(hashIdx);
    pathPart = pathPart.slice(0, hashIdx);
  }

  const queryIdx = pathPart.indexOf('?');
  if (queryIdx !== -1) {
    pathPart = pathPart.slice(0, queryIdx);
  }

  return { pathPart, hash };
}

/**
 * Safely decodes percent-encoded path segments so filenames with spaces work on disk.
 */
function safeDecodePath(pathStr: string): string {
  try {
    return decodeURIComponent(pathStr);
  } catch {
    return pathStr;
  }
}

/**
 * Resolves a relative asset path against a document's path inside a base directory.
 * Returns a normalized slash-separated path from the base directory root,
 * or null if the reference is not relative or escapes above the base directory root.
 */
export function normalizeRelativeAssetPath(docPath: string, assetSrc: string): string | null {
  if (!isRelativeAssetPath(assetSrc)) return null;

  const { pathPart } = splitPathAndSuffix(assetSrc);
  const decoded = safeDecodePath(pathPart).replace(/\\/g, '/');
  if (!decoded) return null;

  // Root-relative paths (e.g. "/assets/logo.png") resolve from the base directory root
  const isRootRelative = decoded.startsWith('/');
  const baseSegments = isRootRelative
    ? []
    : docPath
        .replace(/\\/g, '/')
        .split('/')
        .filter((s) => s.length > 0)
        .slice(0, -1);

  const combined = [...baseSegments, ...decoded.split('/')];
  const resolved: string[] = [];

  for (const segment of combined) {
    if (!segment || segment === '.') continue;
    if (segment === '..') {
      if (resolved.length === 0) {
        return null; // Escapes above root directory
      }
      resolved.pop();
    } else {
      resolved.push(segment);
    }
  }

  return resolved.length > 0 ? resolved.join('/') : null;
}

/**
 * Extracts the hash fragment (e.g. "#t=10") from a URL/path so media fragments
 * are preserved when rewritten to blob URLs.
 */
export function extractHashFragment(raw: string): string {
  return splitPathAndSuffix(raw).hash;
}

/**
 * Resolves a relative asset reference against a remote origin URL.
 * Non-relative URLs (http/https/data/blob/#anchors) are returned unchanged.
 */
export function resolveUrlAgainstOrigin(raw: string, originUrl: string): string {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.startsWith('#') || SCHEME_REGEX.test(trimmed) || trimmed.startsWith('//')) {
    return raw;
  }

  try {
    return new URL(trimmed, originUrl).href;
  } catch {
    return raw;
  }
}

/**
 * Extracts unique relative asset paths referenced in markdown, HTML media/embed tags,
 * and CSS url(...) declarations. Code blocks and inline code spans are ignored.
 */
export function collectRelativeAssetPaths(content: string): string[] {
  if (!content) return [];

  const stripped = content.replace(FENCED_CODE_REGEX, '');
  const found = new Set<string>();

  const addIfRelative = (candidate: string | undefined) => {
    if (!candidate) return;
    const trimmed = candidate.trim();
    if (isRelativeAssetPath(trimmed)) {
      found.add(trimmed);
    }
  };

  for (const match of stripped.matchAll(MARKDOWN_IMAGE_REGEX)) {
    addIfRelative(match[1] ?? match[2]);
  }

  for (const tagMatch of stripped.matchAll(HTML_MEDIA_TAG_REGEX)) {
    for (const attrMatch of tagMatch[0].matchAll(MEDIA_ATTR_REGEX)) {
      addIfRelative(attrMatch[1] ?? attrMatch[2] ?? attrMatch[3]);
    }
  }

  for (const match of stripped.matchAll(CSS_URL_REGEX)) {
    addIfRelative(match[1]);
  }

  return Array.from(found);
}

/**
 * Returns true if a relative asset path should trigger a "grant folder access" prompt
 * when a standalone file is opened without a folder.
 * Excludes root-relative "/..." paths which typically target web server roots.
 */
export function isLocalRelativeAssetPath(raw: string): boolean {
  const trimmed = raw.trim();
  return isRelativeAssetPath(trimmed) && !trimmed.startsWith('/');
}

/**
 * Returns a Blob with a best-effort MIME type fallback if the File object has an empty type.
 */
export function ensureBlobMimeType(file: File): Blob {
  if (file.type) return file;
  const ext = file.name.split('.').pop()?.toLowerCase();
  const mime = ext ? MIME_BY_EXTENSION[ext] : undefined;
  return mime ? file.slice(0, file.size, mime) : file;
}

/**
 * Reads a relative asset from a directory handle and returns a Blob, or null if not found.
 */
export async function readRelativeAssetBlob(
  baseDir: FileSystemDirectoryHandle,
  docPath: string,
  assetSrc: string
): Promise<Blob | null> {
  const normalized = normalizeRelativeAssetPath(docPath, assetSrc);
  if (!normalized) return null;

  const resolved = await resolvePath(baseDir, normalized);
  if (!resolved?.fileHandle) return null;

  const file = await resolved.fileHandle.getFile();
  return ensureBlobMimeType(file);
}
