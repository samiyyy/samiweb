import type {
  ActivityItem,
  ConcreteOutputFormat,
  GeneratedDocItem,
  OutputFormat,
  UploadedFileItem,
} from './types';

const JSON_UPLOAD_LIMIT = 2.6 * 1024 * 1024; // ~3.5 MB base64, safely under Vercel's 4.5 MB limit
const CHUNK_SIZE = 1.5 * 1024 * 1024;

// Keep recently uploaded small files in memory so stateless serverless cold starts never break generation
const cachedFileBlobs = new Map<string, { name: string; mimeType: string; contentBase64: string }>();

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return btoa(binary);
}

async function extractErrorMessage(res: Response, fallback: string): Promise<string> {
  const text = await res.text().catch(() => '');
  if (!text) return `${fallback} (HTTP ${res.status})`;
  try {
    const parsed = JSON.parse(text) as { error?: string; message?: string };
    if (parsed.error) return parsed.error;
    if (parsed.message) return parsed.message;
  } catch {
    // Non-JSON response (e.g., proxy or Vercel HTML error)
  }
  if (res.status === 413) return 'File is too large for a single serverless request (limit ~3 MB per request).';
  if (res.status === 404) return 'Upload API route not found on server. Verify Vercel deployment configuration.';
  if (res.status === 504) return 'Server timed out while processing the file.';
  const clean = text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 140);
  return clean ? `${fallback}: ${clean}` : `${fallback} (HTTP ${res.status})`;
}

export async function fetchHealth(): Promise<{
  ok: boolean;
  geminiConfigured: boolean;
  fileCount: number;
  outputCount: number;
}> {
  const res = await fetch('/api/health');
  if (!res.ok) throw new Error('Server health check failed.');
  return res.json();
}

export async function fetchFiles(): Promise<UploadedFileItem[]> {
  const res = await fetch('/api/files');
  if (!res.ok) throw new Error(await extractErrorMessage(res, 'Failed to load uploaded files'));
  return res.json();
}

export async function uploadFileSmart(
  file: File,
  folder: string,
  onProgress?: (pct: number, status: 'uploading' | 'processing') => void
): Promise<UploadedFileItem> {
  const safeMime = file.type || 'application/octet-stream';

  // Route 1: Clean Base64 JSON upload for files <= 2.6 MB (100% reliable on Vercel, proxies, Safari/Chrome)
  if (file.size <= JSON_UPLOAD_LIMIT) {
    onProgress?.(18, 'uploading');
    const arrayBuffer = await file.arrayBuffer();
    const contentBase64 = arrayBufferToBase64(arrayBuffer);
    onProgress?.(45, 'uploading');

    const res = await fetch('/api/uploads/json', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fileName: file.name,
        mimeType: safeMime,
        folder,
        contentBase64,
      }),
    });
    onProgress?.(88, 'processing');

    if (!res.ok) {
      throw new Error(await extractErrorMessage(res, 'Upload failed'));
    }

    const meta = (await res.json()) as UploadedFileItem;
    cachedFileBlobs.set(meta.id, { name: meta.name, mimeType: meta.mimeType, contentBase64 });
    onProgress?.(100, 'processing');
    return meta;
  }

  // Route 2: Chunked binary upload for large files (> 2.6 MB)
  const totalChunks = Math.ceil(file.size / CHUNK_SIZE);
  const initRes = await fetch('/api/uploads/init', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      fileName: file.name,
      mimeType: safeMime,
      totalSize: file.size,
      totalChunks,
      folder,
    }),
  });
  if (!initRes.ok) {
    throw new Error(await extractErrorMessage(initRes, 'Failed to start chunked upload'));
  }
  const session = (await initRes.json()) as { uploadId: string };

  for (let i = 0; i < totalChunks; i++) {
    const start = i * CHUNK_SIZE;
    const end = Math.min(start + CHUNK_SIZE, file.size);
    const chunkBytes = await file.slice(start, end).arrayBuffer();
    const chunkRes = await fetch(`/api/uploads/chunk/${session.uploadId}/${i}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: chunkBytes,
    });
    if (!chunkRes.ok) {
      throw new Error(await extractErrorMessage(chunkRes, `Failed uploading part ${i + 1}`));
    }
    const pct = Math.round(((i + 1) / totalChunks) * 85);
    onProgress?.(pct, 'uploading');
  }

  onProgress?.(92, 'processing');
  const completeRes = await fetch(`/api/uploads/complete/${session.uploadId}`, {
    method: 'POST',
  });
  if (!completeRes.ok) {
    throw new Error(await extractErrorMessage(completeRes, 'Failed finalizing upload'));
  }
  const meta = (await completeRes.json()) as UploadedFileItem;
  onProgress?.(100, 'processing');
  return meta;
}

export async function analyzeFile(id: string): Promise<UploadedFileItem> {
  const res = await fetch(`/api/files/${id}/analyze`, { method: 'POST' });
  if (!res.ok) throw new Error(await extractErrorMessage(res, 'AI analysis failed'));
  return res.json();
}

export async function updateFile(
  id: string,
  patch: { name?: string; folder?: string }
): Promise<UploadedFileItem> {
  const res = await fetch(`/api/files/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  if (!res.ok) throw new Error(await extractErrorMessage(res, 'Failed to update file'));
  return res.json();
}

export async function removeFile(id: string): Promise<void> {
  cachedFileBlobs.delete(id);
  const res = await fetch(`/api/files/${id}`, { method: 'DELETE' });
  if (!res.ok) throw new Error(await extractErrorMessage(res, 'Failed to remove file'));
}

export async function fetchOutputs(): Promise<GeneratedDocItem[]> {
  const res = await fetch('/api/outputs');
  if (!res.ok) throw new Error(await extractErrorMessage(res, 'Failed to load generated documents'));
  return res.json();
}

export async function convertOutputFormat(
  genId: string,
  outputFormat: ConcreteOutputFormat
): Promise<GeneratedDocItem> {
  const res = await fetch(`/api/generate/convert/${genId}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ outputFormat }),
  });
  if (!res.ok) throw new Error(await extractErrorMessage(res, 'Conversion failed'));
  return res.json();
}

export async function renameOutput(id: string, title: string): Promise<GeneratedDocItem> {
  const res = await fetch(`/api/outputs/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title }),
  });
  if (!res.ok) throw new Error(await extractErrorMessage(res, 'Failed to rename document'));
  return res.json();
}

export async function removeOutput(id: string): Promise<void> {
  const res = await fetch(`/api/outputs/${id}`, { method: 'DELETE' });
  if (!res.ok) throw new Error(await extractErrorMessage(res, 'Failed to delete document'));
}

export async function fetchActivity(): Promise<ActivityItem[]> {
  const res = await fetch('/api/activity');
  if (!res.ok) throw new Error(await extractErrorMessage(res, 'Failed to load activity'));
  return res.json();
}

export async function generateDocumentStream(opts: {
  prompt: string;
  outputFormat: OutputFormat;
  fileIds: string[];
  onProgress: (info: { stage: string; message: string; format?: string }) => void;
}): Promise<GeneratedDocItem> {
  // Attach cached small files inline (respecting total payload budget) so Vercel cold starts never lose context
  const inlineFiles: { id: string; name: string; mimeType: string; contentBase64: string }[] = [];
  let runningBytes = 0;
  for (const id of opts.fileIds) {
    const cached = cachedFileBlobs.get(id);
    if (!cached) continue;
    if (runningBytes + cached.contentBase64.length > 3_400_000) break;
    inlineFiles.push({ id, ...cached });
    runningBytes += cached.contentBase64.length;
  }

  const res = await fetch('/api/generate/stream', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      prompt: opts.prompt,
      outputFormat: opts.outputFormat,
      fileIds: opts.fileIds,
      inlineFiles,
    }),
  });

  if (!res.ok || !res.body) {
    throw new Error(await extractErrorMessage(res, 'Generation request failed'));
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let resultDoc: GeneratedDocItem | null = null;
  let streamError: string | null = null;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const parts = buffer.split('\n\n');
    buffer = parts.pop() || '';

    for (const block of parts) {
      const lines = block.split('\n');
      let eventName = 'message';
      let dataStr = '';
      for (const line of lines) {
        if (line.startsWith('event:')) eventName = line.slice(6).trim();
        else if (line.startsWith('data:')) dataStr += line.slice(5).trim();
      }
      if (!dataStr) continue;
      try {
        const payload = JSON.parse(dataStr);
        if (eventName === 'progress') {
          opts.onProgress(payload);
        } else if (eventName === 'completed') {
          resultDoc = payload as GeneratedDocItem;
        } else if (eventName === 'error') {
          streamError = payload.error || 'Generation failed.';
        }
      } catch {
        // Ignore malformed SSE chunk
      }
    }
  }

  if (streamError) throw new Error(streamError);
  if (!resultDoc) throw new Error('Generation stream ended before producing a document.');
  return resultDoc;
}

export function triggerDownload(outputId: string, fileName: string): void {
  const link = document.createElement('a');
  link.href = `/api/outputs/${outputId}/download`;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

export function exportSvgToPng(svgMarkup: string, fileName: string): void {
  const svgBlob = new Blob([svgMarkup], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(svgBlob);
  const img = new Image();
  img.onload = () => {
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth || 1200;
    canvas.height = img.naturalHeight || 675;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const pngUrl = canvas.toDataURL('image/png');
      const a = document.createElement('a');
      a.href = pngUrl;
      a.download = fileName.replace(/\.svg$/i, '.png');
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    }
    URL.revokeObjectURL(url);
  };
  img.onerror = () => URL.revokeObjectURL(url);
  img.src = url;
}
