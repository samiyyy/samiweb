import type {
  ActivityItem,
  ConcreteOutputFormat,
  GeneratedDocItem,
  OutputFormat,
  UploadedFileItem,
} from './types';

const CHUNK_SIZE = 2 * 1024 * 1024; // 2 MB chunks for large files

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
  if (!res.ok) throw new Error('Failed to load uploaded files.');
  return res.json();
}

export async function uploadFileSmart(
  file: File,
  folder: string,
  onProgress?: (pct: number, status: 'uploading' | 'processing') => void
): Promise<UploadedFileItem> {
  // Use fast direct route for files <= 2 MB, chunked streaming upload for anything larger!
  if (file.size <= CHUNK_SIZE) {
    onProgress?.(20, 'uploading');
    const qs = new URLSearchParams({
      name: file.name,
      mimeType: file.type || 'application/octet-stream',
      folder,
    });
    const res = await fetch(`/api/uploads/direct?${qs.toString()}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: file,
    });
    onProgress?.(90, 'processing');
    if (!res.ok) {
      const err = await res.json().catch(() => ({ error: 'Upload failed.' }));
      throw new Error(err.error || 'Upload failed.');
    }
    const meta = (await res.json()) as UploadedFileItem;
    onProgress?.(100, 'processing');
    return meta;
  }

  // Chunked upload for large files
  const totalChunks = Math.ceil(file.size / CHUNK_SIZE);
  const initRes = await fetch('/api/uploads/init', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      fileName: file.name,
      mimeType: file.type || 'application/octet-stream',
      totalSize: file.size,
      totalChunks,
      folder,
    }),
  });
  if (!initRes.ok) {
    const err = await initRes.json().catch(() => ({ error: 'Failed to initialize upload.' }));
    throw new Error(err.error || 'Failed to initialize upload.');
  }
  const session = (await initRes.json()) as { uploadId: string };

  for (let i = 0; i < totalChunks; i++) {
    const start = i * CHUNK_SIZE;
    const end = Math.min(start + CHUNK_SIZE, file.size);
    const slice = file.slice(start, end);
    const chunkRes = await fetch(`/api/uploads/chunk/${session.uploadId}/${i}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: slice,
    });
    if (!chunkRes.ok) {
      const err = await chunkRes.json().catch(() => ({ error: `Chunk ${i + 1} failed.` }));
      throw new Error(err.error || `Failed uploading chunk ${i + 1}.`);
    }
    const pct = Math.round(((i + 1) / totalChunks) * 85);
    onProgress?.(pct, 'uploading');
  }

  onProgress?.(92, 'processing');
  const completeRes = await fetch(`/api/uploads/complete/${session.uploadId}`, {
    method: 'POST',
  });
  if (!completeRes.ok) {
    const err = await completeRes.json().catch(() => ({ error: 'Upload assembly failed.' }));
    throw new Error(err.error || 'Upload assembly failed.');
  }
  const meta = (await completeRes.json()) as UploadedFileItem;
  onProgress?.(100, 'processing');
  return meta;
}

export async function analyzeFile(id: string): Promise<UploadedFileItem> {
  const res = await fetch(`/api/files/${id}/analyze`, { method: 'POST' });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: 'AI analysis failed.' }));
    throw new Error(err.error || 'AI analysis failed.');
  }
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
  if (!res.ok) throw new Error('Failed to update file.');
  return res.json();
}

export async function removeFile(id: string): Promise<void> {
  const res = await fetch(`/api/files/${id}`, { method: 'DELETE' });
  if (!res.ok) throw new Error('Failed to remove file.');
}

export async function fetchOutputs(): Promise<GeneratedDocItem[]> {
  const res = await fetch('/api/outputs');
  if (!res.ok) throw new Error('Failed to load generated documents.');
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
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: 'Conversion failed.' }));
    throw new Error(err.error || 'Conversion failed.');
  }
  return res.json();
}

export async function renameOutput(id: string, title: string): Promise<GeneratedDocItem> {
  const res = await fetch(`/api/outputs/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title }),
  });
  if (!res.ok) throw new Error('Failed to rename document.');
  return res.json();
}

export async function removeOutput(id: string): Promise<void> {
  const res = await fetch(`/api/outputs/${id}`, { method: 'DELETE' });
  if (!res.ok) throw new Error('Failed to delete document.');
}

export async function fetchActivity(): Promise<ActivityItem[]> {
  const res = await fetch('/api/activity');
  if (!res.ok) throw new Error('Failed to load activity.');
  return res.json();
}

export async function generateDocumentStream(opts: {
  prompt: string;
  outputFormat: OutputFormat;
  fileIds: string[];
  onProgress: (info: { stage: string; message: string; format?: string }) => void;
}): Promise<GeneratedDocItem> {
  const res = await fetch('/api/generate/stream', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      prompt: opts.prompt,
      outputFormat: opts.outputFormat,
      fileIds: opts.fileIds,
    }),
  });

  if (!res.ok || !res.body) {
    const err = await res.json().catch(() => ({ error: 'Generation request failed.' }));
    throw new Error(err.error || 'Generation request failed.');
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
