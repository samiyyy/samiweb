import fs from 'node:fs';
import express from 'express';
import { z } from 'zod';
import { detectOutputFormat, generateDocumentBlueprint, quickAnalyzeFile } from './ai.ts';
import { extractFileFromDisk } from './extractors.ts';
import { generateOutputArtifact } from './generators.ts';
import {
  appendActivity,
  CHUNKS_DIR,
  createUploadSession,
  deleteGeneratedOutput,
  deleteStoredFile,
  deleteUploadSession,
  ensureStorageDirs,
  formatBytes,
  getExtension,
  getGeneratedOutput,
  getStoredFile,
  getUploadSession,
  isValidSafeId,
  listActivity,
  listGeneratedOutputs,
  listStoredFiles,
  makeSafeId,
  markChunkReceived,
  OUTPUTS_DIR,
  renameGeneratedOutput,
  resolveSafePath,
  sanitizeFileName,
  updateStoredFileMeta,
  UPLOADS_DIR,
  upsertGeneratedOutput,
  upsertStoredFile,
} from './storage.ts';
import type { ConcreteOutputFormat, OutputFormat, StoredFileMeta } from './types.ts';

function bodyToBuffer(body: unknown): Buffer {
  if (Buffer.isBuffer(body)) return body;
  if (body instanceof Uint8Array) return Buffer.from(body);
  if (body instanceof ArrayBuffer) return Buffer.from(new Uint8Array(body));
  if (typeof body === 'string') return Buffer.from(body, 'utf8');
  if (body && typeof body === 'object') {
    return Buffer.from(JSON.stringify(body), 'utf8');
  }
  return Buffer.alloc(0);
}

export function createApiApp(): express.Express {
  ensureStorageDirs();

  const app = express();

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    next();
  });

  // Only parse JSON on routes that are NOT raw binary upload routes, and skip if serverless proxy already parsed req.body
  const jsonParser = express.json({ limit: '4.2mb' });
  app.use('/api', (req, res, next) => {
    if (
      req.path === '/uploads/direct' ||
      req.path.startsWith('/uploads/chunk/') ||
      req.body !== undefined
    ) {
      next();
      return;
    }
    jsonParser(req, res, next);
  });

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim().length > 0),
      storageReady: true,
      runtime: process.env.VERCEL ? 'vercel' : 'node',
      fileCount: listStoredFiles().length,
      outputCount: listGeneratedOutputs().length,
    });
  });

  async function processUploadedFile(fileMeta: StoredFileMeta): Promise<void> {
    try {
      const extracted = await extractFileFromDisk(fileMeta);
      upsertStoredFile({
        ...fileMeta,
        status: 'ready',
        extractedTextPreview: extracted.textContent.slice(0, 12000),
        extractedCharCount: extracted.charCount,
        chunkCount: extracted.chunkCount,
        summary: extracted.summary,
        isMultimodalBinary: extracted.isMultimodalBinary,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Extraction failed.';
      updateStoredFileMeta(fileMeta.id, { status: 'error', errorMessage: msg });
    }
  }

  async function persistAndExtractBuffer(opts: {
    fileName: string;
    mimeType: string;
    folder: string;
    buffer: Buffer;
    customId?: string;
  }): Promise<StoredFileMeta> {
    ensureStorageDirs();
    const safeName = sanitizeFileName(opts.fileName);
    const ext = getExtension(safeName);
    const fileId = opts.customId && isValidSafeId(opts.customId) ? opts.customId : makeSafeId('file');
    const diskName = `${fileId}${ext ? `.${ext}` : ''}`;
    const targetPath = resolveSafePath(UPLOADS_DIR, diskName);

    fs.writeFileSync(targetPath, opts.buffer);

    const meta: StoredFileMeta = {
      id: fileId,
      name: safeName,
      mimeType: opts.mimeType || 'application/octet-stream',
      extension: ext || 'file',
      sizeBytes: opts.buffer.length,
      folder: opts.folder.trim().slice(0, 120) || 'General',
      status: 'processing',
      diskName,
      extractedTextPreview: '',
      extractedCharCount: 0,
      chunkCount: 1,
      summary: 'Processing document structure and content…',
      isMultimodalBinary: false,
      uploadedAt: new Date().toISOString(),
    };

    upsertStoredFile(meta);
    await processUploadedFile(meta);
    const finalMeta = getStoredFile(fileId) ?? meta;

    appendActivity({
      action: 'upload',
      title: `Uploaded ${finalMeta.name}`,
      detail: `${formatBytes(finalMeta.sizeBytes)} · ${finalMeta.folder}`,
      targetFormat: finalMeta.extension,
    });

    return finalMeta;
  }

  // ---------- Bulletproof Base64 JSON Upload (best for Vercel & proxies <= 3 MB) ----------
  const jsonUploadSchema = z.object({
    fileName: z.string().min(1).max(260),
    mimeType: z.string().max(160).optional().default('application/octet-stream'),
    folder: z.string().max(120).optional().default('General'),
    contentBase64: z.string(),
  });

  app.post('/api/uploads/json', async (req, res) => {
    const parsed = jsonUploadSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid upload payload.' });
      return;
    }
    try {
      const buffer = Buffer.from(parsed.data.contentBase64, 'base64');
      const finalMeta = await persistAndExtractBuffer({
        fileName: parsed.data.fileName,
        mimeType: parsed.data.mimeType,
        folder: parsed.data.folder,
        buffer,
      });
      res.json(finalMeta);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Upload processing failed.';
      res.status(500).json({ error: msg });
    }
  });

  // ---------- Chunked Upload System (for large files) ----------
  const initUploadSchema = z.object({
    fileName: z.string().min(1).max(260),
    mimeType: z.string().max(160).optional().default('application/octet-stream'),
    totalSize: z.number().int().min(0),
    totalChunks: z.number().int().min(1).max(20000),
    folder: z.string().max(120).optional().default('General'),
  });

  app.post('/api/uploads/init', (req, res) => {
    const parsed = initUploadSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid upload initialization payload.' });
      return;
    }
    const uploadId = makeSafeId('upl');
    const session = createUploadSession({
      uploadId,
      fileName: sanitizeFileName(parsed.data.fileName),
      mimeType: parsed.data.mimeType || 'application/octet-stream',
      totalSize: parsed.data.totalSize,
      totalChunks: parsed.data.totalChunks,
      receivedChunks: [],
      folder: parsed.data.folder.trim() || 'General',
      createdAt: new Date().toISOString(),
    });
    res.json(session);
  });

  app.put(
    '/api/uploads/chunk/:uploadId/:chunkIndex',
    express.raw({ type: '*/*', limit: '25mb' }),
    (req, res) => {
      const { uploadId, chunkIndex } = req.params;
      const idx = Number(chunkIndex);
      if (!isValidSafeId(uploadId) || !Number.isInteger(idx) || idx < 0) {
        res.status(400).json({ error: 'Invalid upload ID or chunk index.' });
        return;
      }
      const session = getUploadSession(uploadId);
      if (!session || idx >= session.totalChunks) {
        res.status(404).json({ error: 'Upload session not found. On serverless hosts, retry with a smaller file (< 2.5 MB).' });
        return;
      }
      const buf = bodyToBuffer(req.body);
      const sessionDir = resolveSafePath(CHUNKS_DIR, uploadId);
      fs.mkdirSync(sessionDir, { recursive: true });
      const chunkPath = resolveSafePath(sessionDir, `chunk_${idx}`);
      fs.writeFileSync(chunkPath, buf);
      const updated = markChunkReceived(uploadId, idx);
      res.json({
        uploadId,
        chunkIndex: idx,
        receivedCount: updated?.receivedChunks.length ?? 0,
        totalChunks: session.totalChunks,
      });
    }
  );

  app.post('/api/uploads/complete/:uploadId', async (req, res) => {
    const { uploadId } = req.params;
    if (!isValidSafeId(uploadId)) {
      res.status(400).json({ error: 'Invalid upload ID.' });
      return;
    }
    const session = getUploadSession(uploadId);
    if (!session) {
      res.status(404).json({ error: 'Upload session expired or moved across serverless instances.' });
      return;
    }

    const sessionDir = resolveSafePath(CHUNKS_DIR, uploadId);
    try {
      const chunks: Buffer[] = [];
      for (let i = 0; i < session.totalChunks; i++) {
        const chunkPath = resolveSafePath(sessionDir, `chunk_${i}`);
        if (!fs.existsSync(chunkPath)) {
          throw new Error(`Missing chunk ${i + 1} of ${session.totalChunks} during assembly.`);
        }
        chunks.push(fs.readFileSync(chunkPath));
      }
      const combined = Buffer.concat(chunks);
      deleteUploadSession(uploadId);

      const finalMeta = await persistAndExtractBuffer({
        fileName: session.fileName,
        mimeType: session.mimeType,
        folder: session.folder,
        buffer: combined,
      });

      res.json(finalMeta);
    } catch (err) {
      deleteUploadSession(uploadId);
      const msg = err instanceof Error ? err.message : 'Failed to assemble uploaded file.';
      res.status(500).json({ error: msg });
    }
  });

  // Raw binary direct upload (also safe if proxy/JSON middleware pre-parsed req.body)
  app.post(
    '/api/uploads/direct',
    express.raw({ type: '*/*', limit: '25mb' }),
    async (req, res) => {
      const rawName = typeof req.query.name === 'string' ? req.query.name : 'uploaded_file';
      const mimeType = typeof req.query.mimeType === 'string' ? req.query.mimeType : 'application/octet-stream';
      const folder =
        typeof req.query.folder === 'string' && req.query.folder.trim()
          ? req.query.folder.trim().slice(0, 120)
          : 'General';

      try {
        const buf = bodyToBuffer(req.body);
        const finalMeta = await persistAndExtractBuffer({
          fileName: rawName,
          mimeType,
          folder,
          buffer: buf,
        });
        res.json(finalMeta);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Direct upload failed.';
        res.status(500).json({ error: msg });
      }
    }
  );

  // ---------- File Management ----------
  app.get('/api/files', (_req, res) => {
    res.json(listStoredFiles());
  });

  app.get('/api/files/:id/preview', (req, res) => {
    const meta = getStoredFile(req.params.id);
    if (!meta) {
      res.status(404).json({ error: 'File not found.' });
      return;
    }
    res.json({
      ...meta,
      rawUrl: `/api/files/${meta.id}/raw`,
    });
  });

  app.get('/api/files/:id/raw', (req, res) => {
    const meta = getStoredFile(req.params.id);
    if (!meta) {
      res.status(404).json({ error: 'File not found.' });
      return;
    }
    try {
      const filePath = resolveSafePath(UPLOADS_DIR, meta.diskName);
      if (!fs.existsSync(filePath)) {
        res.status(404).json({ error: 'File binary missing from storage.' });
        return;
      }
      res.setHeader('Content-Type', meta.mimeType || 'application/octet-stream');
      res.setHeader('Content-Disposition', `inline; filename="${meta.name.replace(/"/g, '')}"`);
      fs.createReadStream(filePath).pipe(res);
    } catch {
      res.status(400).json({ error: 'Invalid file reference.' });
    }
  });

  app.post('/api/files/:id/analyze', async (req, res) => {
    const meta = getStoredFile(req.params.id);
    if (!meta) {
      res.status(404).json({ error: 'File not found.' });
      return;
    }
    try {
      const extracted = await extractFileFromDisk(meta);
      const summary = await quickAnalyzeFile(extracted);
      const updated = updateStoredFileMeta(meta.id, { summary, status: 'ready' });
      res.json(updated ?? { ...meta, summary });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'AI analysis failed.';
      res.status(500).json({ error: msg });
    }
  });

  const patchFileSchema = z.object({
    name: z.string().min(1).max(260).optional(),
    folder: z.string().min(1).max(120).optional(),
  });

  app.patch('/api/files/:id', (req, res) => {
    const parsed = patchFileSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid file update payload.' });
      return;
    }
    const patch: Partial<Pick<StoredFileMeta, 'name' | 'folder'>> = {};
    if (parsed.data.name) patch.name = sanitizeFileName(parsed.data.name);
    if (parsed.data.folder) patch.folder = parsed.data.folder.trim();
    const updated = updateStoredFileMeta(req.params.id, patch);
    if (!updated) {
      res.status(404).json({ error: 'File not found.' });
      return;
    }
    res.json(updated);
  });

  app.delete('/api/files/:id', (req, res) => {
    const removed = deleteStoredFile(req.params.id);
    if (!removed) {
      res.status(404).json({ error: 'File not found.' });
      return;
    }
    appendActivity({
      action: 'delete',
      title: `Removed ${removed.name}`,
      detail: `Deleted from ${removed.folder}`,
      targetFormat: removed.extension,
    });
    res.json({ deleted: true, id: removed.id });
  });

  // ---------- AI Generation (SSE Streaming) ----------
  const inlineFileSchema = z.object({
    id: z.string().optional(),
    name: z.string().min(1).max(260),
    mimeType: z.string().max(160).optional().default('application/octet-stream'),
    contentBase64: z.string(),
  });

  const generateSchema = z.object({
    prompt: z.string().min(2).max(10000),
    outputFormat: z
      .enum(['auto', 'pdf', 'docx', 'xlsx', 'pptx', 'csv', 'txt', 'md', 'json', 'xml', 'html', 'svg'])
      .optional()
      .default('auto'),
    fileIds: z.array(z.string()).optional().default([]),
    inlineFiles: z.array(inlineFileSchema).optional().default([]),
  });

  app.post('/api/generate/stream', async (req, res) => {
    const parsed = generateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Please provide a clear prompt for generation.' });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const sendEvent = (event: string, data: unknown) => {
      if (!res.writableEnded) {
        res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      }
    };

    try {
      const { prompt, outputFormat, fileIds, inlineFiles } = parsed.data;
      const targetFormat = detectOutputFormat(outputFormat as OutputFormat, prompt);

      sendEvent('progress', {
        stage: 'detecting',
        format: targetFormat,
        message: `Target format selected: ${targetFormat.toUpperCase()}`,
      });

      const metas: StoredFileMeta[] = [];
      const resolvedIds = new Set<string>();
      for (const id of fileIds) {
        if (!isValidSafeId(id)) continue;
        const meta = getStoredFile(id);
        if (meta) {
          metas.push(meta);
          resolvedIds.add(id);
        }
      }

      // Restore any files supplied inline (handles Vercel stateless cold starts seamlessly)
      for (const inline of inlineFiles) {
        if (inline.id && resolvedIds.has(inline.id)) continue;
        const buf = Buffer.from(inline.contentBase64, 'base64');
        const restored = await persistAndExtractBuffer({
          fileName: inline.name,
          mimeType: inline.mimeType,
          folder: 'General',
          buffer: buf,
          customId: inline.id,
        });
        metas.push(restored);
      }

      const extractedFiles = [];
      if (metas.length > 0) {
        sendEvent('progress', {
          stage: 'extracting',
          message: `Reading and extracting content from ${metas.length} uploaded file${metas.length === 1 ? '' : 's'}…`,
        });
        for (const meta of metas) {
          const extracted = await extractFileFromDisk(meta);
          extractedFiles.push(extracted);
        }
      }

      const blueprint = await generateDocumentBlueprint({
        prompt,
        targetFormat,
        extractedFiles,
        onProgress: (stage, message) => sendEvent('progress', { stage, message }),
      });

      sendEvent('progress', {
        stage: 'rendering',
        message: `Building downloadable ${targetFormat.toUpperCase()} file with formatting and formulas…`,
      });

      const artifact = await generateOutputArtifact(targetFormat, blueprint);
      const genId = makeSafeId('gen');
      const diskName = `${genId}.${artifact.extension}`;
      const targetPath = resolveSafePath(OUTPUTS_DIR, diskName);
      fs.writeFileSync(targetPath, artifact.buffer);

      const record = upsertGeneratedOutput({
        id: genId,
        title: blueprint.title,
        prompt,
        outputFormat: targetFormat,
        fileName: artifact.fileName,
        mimeType: artifact.mimeType,
        sizeBytes: artifact.buffer.length,
        status: 'completed',
        diskName,
        summaryText: blueprint.executiveSummary.slice(0, 1800),
        sourceFileIds: metas.map((m) => m.id),
        sourceFileNames: metas.map((m) => m.name),
        previewMarkdown: artifact.previewMarkdown,
        previewTables: blueprint.tables || [],
        previewMetrics: blueprint.keyMetrics || [],
        previewSlides: blueprint.slides || [],
        previewCharts: blueprint.chartData || [],
        previewText: artifact.previewText,
        previewSvg: artifact.previewSvg,
        createdAt: new Date().toISOString(),
      });

      appendActivity({
        action: 'generate',
        title: `Generated ${record.fileName}`,
        detail: `${targetFormat.toUpperCase()} · ${formatBytes(record.sizeBytes)} · ${metas.length} source file${metas.length === 1 ? '' : 's'}`,
        targetFormat,
      });

      sendEvent('completed', record);
      res.end();
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Generation failed unexpectedly.';
      sendEvent('error', { error: message });
      res.end();
    }
  });

  const convertSchema = z.object({
    outputFormat: z.enum(['pdf', 'docx', 'xlsx', 'pptx', 'csv', 'txt', 'md', 'json', 'xml', 'html', 'svg']),
  });

  app.post('/api/generate/convert/:genId', async (req, res) => {
    const parsed = convertSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid target output format.' });
      return;
    }
    const source = getGeneratedOutput(req.params.genId);
    if (!source) {
      res.status(404).json({ error: 'Source generated document not found.' });
      return;
    }
    const targetFormat = parsed.data.outputFormat as ConcreteOutputFormat;

    try {
      if (targetFormat === 'svg' && !source.previewSvg) {
        const extractedFiles = [];
        for (const id of source.sourceFileIds) {
          const meta = getStoredFile(id);
          if (meta) extractedFiles.push(await extractFileFromDisk(meta));
        }
        const bp = await generateDocumentBlueprint({
          prompt: `Create a clean visual SVG infographic/diagram summarizing: ${source.title}. ${source.prompt}`,
          targetFormat: 'svg',
          extractedFiles,
        });
        const artifact = await generateOutputArtifact('svg', bp);
        const genId = makeSafeId('gen');
        const diskName = `${genId}.${artifact.extension}`;
        fs.writeFileSync(resolveSafePath(OUTPUTS_DIR, diskName), artifact.buffer);
        const record = upsertGeneratedOutput({
          id: genId,
          title: `${source.title} (Visual)`,
          prompt: source.prompt,
          outputFormat: 'svg',
          fileName: artifact.fileName,
          mimeType: artifact.mimeType,
          sizeBytes: artifact.buffer.length,
          status: 'completed',
          diskName,
          summaryText: bp.executiveSummary.slice(0, 1800),
          sourceFileIds: source.sourceFileIds,
          sourceFileNames: source.sourceFileNames,
          previewMarkdown: artifact.previewMarkdown,
          previewTables: bp.tables || [],
          previewMetrics: bp.keyMetrics || [],
          previewSlides: bp.slides || [],
          previewCharts: bp.chartData || [],
          previewSvg: artifact.previewSvg,
          previewText: artifact.previewText,
          createdAt: new Date().toISOString(),
        });
        appendActivity({
          action: 'convert',
          title: `Converted to ${record.fileName}`,
          detail: `From ${source.outputFormat.toUpperCase()} to SVG`,
          targetFormat: 'svg',
        });
        res.json(record);
        return;
      }

      const paragraphsFromMd = source.previewMarkdown
        .split(/\n{2,}/)
        .filter((blk) => !blk.startsWith('#') && !blk.startsWith('|') && blk.trim().length > 0)
        .slice(0, 20);

      const bp = {
        title: source.title,
        subtitle: `Converted from ${source.outputFormat.toUpperCase()} · OmniCreate AI`,
        author: 'OmniCreate AI',
        date: new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' }),
        executiveSummary: source.summaryText,
        keyMetrics: source.previewMetrics || [],
        sections: paragraphsFromMd.length
          ? [
              {
                heading: 'Overview & Key Content',
                level: 2 as const,
                paragraphs: paragraphsFromMd.filter((p) => !p.startsWith('- ')),
                bullets: paragraphsFromMd
                  .filter((p) => p.startsWith('- '))
                  .flatMap((blk) => blk.split('\n').map((l) => l.replace(/^-\s*/, '').trim()))
                  .filter(Boolean),
              },
            ]
          : [],
        tables: source.previewTables || [],
        slides: source.previewSlides || [],
        chartData: source.previewCharts || [],
        rawText: source.previewText || source.previewMarkdown,
        svgMarkup: source.previewSvg,
      };

      const artifact = await generateOutputArtifact(targetFormat, bp);
      const genId = makeSafeId('gen');
      const diskName = `${genId}.${artifact.extension}`;
      fs.writeFileSync(resolveSafePath(OUTPUTS_DIR, diskName), artifact.buffer);

      const record = upsertGeneratedOutput({
        id: genId,
        title: source.title,
        prompt: source.prompt,
        outputFormat: targetFormat,
        fileName: artifact.fileName,
        mimeType: artifact.mimeType,
        sizeBytes: artifact.buffer.length,
        status: 'completed',
        diskName,
        summaryText: source.summaryText,
        sourceFileIds: source.sourceFileIds,
        sourceFileNames: source.sourceFileNames,
        previewMarkdown: artifact.previewMarkdown,
        previewTables: source.previewTables,
        previewMetrics: source.previewMetrics,
        previewSlides: source.previewSlides,
        previewCharts: source.previewCharts,
        previewText: artifact.previewText,
        previewSvg: artifact.previewSvg,
        createdAt: new Date().toISOString(),
      });

      appendActivity({
        action: 'convert',
        title: `Exported ${record.fileName}`,
        detail: `Converted ${source.outputFormat.toUpperCase()} → ${targetFormat.toUpperCase()}`,
        targetFormat,
      });

      res.json(record);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Format conversion failed.';
      res.status(500).json({ error: msg });
    }
  });

  // ---------- Generated Outputs ----------
  app.get('/api/outputs', (_req, res) => {
    res.json(listGeneratedOutputs());
  });

  app.get('/api/outputs/:id', (req, res) => {
    const out = getGeneratedOutput(req.params.id);
    if (!out) {
      res.status(404).json({ error: 'Generated document not found.' });
      return;
    }
    res.json(out);
  });

  app.get('/api/outputs/:id/download', (req, res) => {
    const out = getGeneratedOutput(req.params.id);
    if (!out) {
      res.status(404).json({ error: 'Generated document not found.' });
      return;
    }
    try {
      const filePath = resolveSafePath(OUTPUTS_DIR, out.diskName);
      if (!fs.existsSync(filePath)) {
        res.status(404).json({ error: 'Generated file binary not found on server.' });
        return;
      }
      appendActivity({
        action: 'download',
        title: `Downloaded ${out.fileName}`,
        detail: `${out.outputFormat.toUpperCase()} · ${formatBytes(out.sizeBytes)}`,
        targetFormat: out.outputFormat,
      });
      res.setHeader('Content-Type', out.mimeType || 'application/octet-stream');
      res.setHeader('Content-Disposition', `attachment; filename="${out.fileName.replace(/"/g, '')}"`);
      fs.createReadStream(filePath).pipe(res);
    } catch {
      res.status(400).json({ error: 'Invalid download reference.' });
    }
  });

  app.patch('/api/outputs/:id', (req, res) => {
    const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
    if (!title) {
      res.status(400).json({ error: 'Title is required.' });
      return;
    }
    const updated = renameGeneratedOutput(req.params.id, title);
    if (!updated) {
      res.status(404).json({ error: 'Document not found.' });
      return;
    }
    res.json(updated);
  });

  app.delete('/api/outputs/:id', (req, res) => {
    const removed = deleteGeneratedOutput(req.params.id);
    if (!removed) {
      res.status(404).json({ error: 'Document not found.' });
      return;
    }
    appendActivity({
      action: 'delete',
      title: `Deleted ${removed.fileName}`,
      detail: `Removed generated ${removed.outputFormat.toUpperCase()} output`,
      targetFormat: removed.outputFormat,
    });
    res.json({ deleted: true, id: removed.id });
  });

  app.get('/api/activity', (_req, res) => {
    res.json(listActivity());
  });

  // Always return clean JSON on API errors (never HTML stack pages)
  app.use('/api', (err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    const status =
      typeof err === 'object' && err !== null && 'status' in err && typeof (err as { status: unknown }).status === 'number'
        ? (err as { status: number }).status
        : 500;
    const msg = err instanceof Error ? err.message : 'Unexpected server error.';
    if (status === 413) {
      res.status(413).json({ error: 'File payload exceeds server limit. Please split or compress the file.' });
      return;
    }
    res.status(status).json({ error: msg });
  });

  return app;
}
