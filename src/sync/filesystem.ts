/**
 * Sieve File System Access Sync Service (Phase 8)
 *
 * Implements client-side encrypted backup mirroring to local disk using
 * the native browser File System Access API (showDirectoryPicker / Blob download).
 * Guarantees zero intermediary cloud uploads and enforces .sievevault extensions.
 * Physical line ceiling: <= 250 lines.
 */

export interface MockWritableStream {
  write(chunk: Uint8Array | ArrayBuffer | Blob | string): Promise<void>;
  close(): Promise<void>;
}

export interface MockFileHandle {
  createWritable(): Promise<MockWritableStream>;
}

export interface MockDirectoryHandle {
  getFileHandle(name: string, options?: { create?: boolean }): Promise<MockFileHandle>;
}

export interface FileSyncResult {
  success: boolean;
  filename: string;
  bytesWritten: number;
  timestamp: number;
}

/**
 * Normalizes vault filename ensuring a safe basename with .sievevault extension.
 */
export function normalizeVaultFilename(filename: string): string {
  const baseName = filename.trim().replace(/^.*[\\/]/, '');
  const cleanName = baseName.length > 0 ? baseName : 'sieve_backup';
  if (cleanName.toLowerCase().endsWith('.sievevault')) {
    return cleanName;
  }
  return `${cleanName}.sievevault`;
}

/**
 * Mirrors an encrypted vault payload to a selected local directory handle.
 */
export async function syncVaultToLocalDirectory(
  directoryHandle: FileSystemDirectoryHandle | MockDirectoryHandle,
  filename: string,
  payload: Uint8Array
): Promise<FileSyncResult> {
  const normalizedName = normalizeVaultFilename(filename);

  const fileHandle = await directoryHandle.getFileHandle(normalizedName, { create: true });
  const writable = await fileHandle.createWritable();

  try {
    // Slice to exact payload bounds so subarray views never leak surrounding buffer bytes
    const exactBuffer = payload.buffer.slice(payload.byteOffset, payload.byteOffset + payload.byteLength);
    await writable.write(exactBuffer as ArrayBuffer);
  } finally {
    await writable.close();
  }

  return {
    success: true,
    filename: normalizedName,
    bytesWritten: payload.byteLength,
    timestamp: Date.now(),
  };
}

/**
 * Client-side directory picker wrapper.
 */
export async function pickLocalDirectory(): Promise<FileSystemDirectoryHandle | null> {
  if (typeof window !== 'undefined' && 'showDirectoryPicker' in window) {
    try {
      return await (
        window as unknown as {
          showDirectoryPicker: (options?: unknown) => Promise<FileSystemDirectoryHandle>;
        }
      ).showDirectoryPicker({
        mode: 'readwrite',
      });
    } catch (err: unknown) {
      if (err instanceof Error && err.name === 'AbortError') return null;
      throw err;
    }
  }
  return null;
}

/**
 * Fallback browser file download trigger for environments where File System Access API is restricted.
 */
export function triggerBrowserVaultDownload(payload: Uint8Array, filename: string): void {
  const normalizedName = normalizeVaultFilename(filename);
  const exactBytes = payload.slice();
  const blob = new Blob([exactBytes], { type: 'application/octet-stream' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = normalizedName;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
