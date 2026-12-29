import fs from 'node:fs';
import path from 'node:path';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import mammoth from 'mammoth';
import { getExtension, resolveSafePath, UPLOADS_DIR } from './storage.ts';
import type { StoredFileMeta } from './types.ts';

export interface ExtractedFilePayload {
  fileId: string;
  fileName: string;
  extension: string;
  mimeType: string;
  sizeBytes: number;
  textContent: string;
  charCount: number;
  chunkCount: number;
  isMultimodalBinary: boolean;
  summary: string;
  inlinePart?: {
    type: 'image' | 'document';
    mime_type: string;
    data: string;
  };
}

const IMAGE_MIMES = new Map<string, string>([
  ['png', 'image/png'],
  ['jpg', 'image/jpeg'],
  ['jpeg', 'image/jpeg'],
  ['webp', 'image/webp'],
  ['gif', 'image/gif'],
]);

const TEXT_EXTENSIONS = new Set([
  'txt', 'md', 'markdown', 'json', 'xml', 'html', 'htm', 'svg',
  'yaml', 'yml', 'log', 'tsv', 'ini', 'cfg', 'env', 'sql',
  'js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx', 'py', 'java', 'go',
  'rs', 'rb', 'php', 'css', 'scss', 'sh', 'rtf',
]);

const MAX_ZIP_UNCOMPRESSED_BYTES = 80 * 1024 * 1024;
const MAX_ZIP_ENTRIES = 120;
const CHUNK_CHAR_SIZE = 18000;

function decodeXmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)));
}

function extractXmlTextRuns(xml: string): string[] {
  const runs: string[] = [];
  const pMatches = xml.match(/<a:p\b[^>]*>[\s\S]*?<\/a:p>/g) ?? [];
  if (pMatches.length > 0) {
    for (const p of pMatches) {
      const texts = Array.from(p.matchAll(/<a:t\b[^>]*>([\s\S]*?)<\/a:t>/g)).map((m) =>
        decodeXmlEntities(m[1])
      );
      const line = texts.join('').trim();
      if (line) runs.push(line);
    }
    return runs;
  }
  const tMatches = Array.from(xml.matchAll(/<(?:a:t|w:t)\b[^>]*>([\s\S]*?)<\/(?:a:t|w:t)>/g)).map(
    (m) => decodeXmlEntities(m[1]).trim()
  );
  return tMatches.filter(Boolean);
}

function formatExcelCellValue(val: ExcelJS.CellValue): string {
  if (val === null || val === undefined) return '';
  if (typeof val === 'object') {
    if ('formula' in val) {
      const result = 'result' in val && val.result !== undefined ? String(val.result) : '';
      return result ? `${result} [formula: =${val.formula}]` : `=${val.formula}`;
    }
    if ('richText' in val && Array.isArray(val.richText)) {
      return val.richText.map((r) => r.text).join('');
    }
    if ('text' in val && val.text !== undefined) {
      return String(val.text);
    }
    if (val instanceof Date) {
      return val.toISOString().split('T')[0];
    }
    return JSON.stringify(val);
  }
  return String(val);
}

async function parseSpreadsheetBuffer(buffer: Buffer, extension: string): Promise<string> {
  const workbook = new ExcelJS.Workbook();
  if (extension === 'csv') {
    const csvText = buffer.toString('utf8');
    return parseCsvToMarkdown(csvText);
  }
  try {
    await workbook.xlsx.load(buffer as unknown as ExcelJS.Buffer);
  } catch {
    // Fallback for plain CSV or text-based .xls exports
    const fallbackText = buffer.toString('utf8');
    if (fallbackText.includes(',') || fallbackText.includes('\t')) {
      return parseCsvToMarkdown(fallbackText);
    }
    return '[Binary legacy Excel file — please re-save as .xlsx or .csv for deep cell parsing]';
  }

  const sections: string[] = [];
  workbook.eachSheet((sheet) => {
    const rows: string[][] = [];
    let rowCount = 0;
    sheet.eachRow({ includeEmpty: false }, (row) => {
      rowCount += 1;
      if (rowCount > 400) return;
      const values = row.values;
      if (!Array.isArray(values)) return;
      const cells = values.slice(1).map((v) => formatExcelCellValue(v).replace(/\|/g, '\\|').trim());
      if (cells.some((c) => c.length > 0)) {
        rows.push(cells);
      }
    });

    if (rows.length === 0) return;
    const header = rows[0];
    const body = rows.slice(1);
    const mdLines = [
      `### Sheet: ${sheet.name} (${rowCount} rows)`,
      `| ${header.join(' | ')} |`,
      `| ${header.map(() => '---').join(' | ')} |`,
      ...body.map((r) => `| ${r.join(' | ')} |`),
    ];
    if (rowCount > 400) {
      mdLines.push(`*(Note: Showing first 400 of ${rowCount} rows for context budget)*`);
    }
    sections.push(mdLines.join('\n'));
  });

  return sections.join('\n\n') || '[Empty spreadsheet workbook]';
}

function parseCsvToMarkdown(csvText: string): string {
  const lines = csvText
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .filter((l) => l.trim().length > 0);
  if (lines.length === 0) return '[Empty CSV file]';

  const splitCsvLine = (line: string): string[] => {
    const cells: string[] = [];
    let current = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          current += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === ',' && !inQuotes) {
        cells.push(current.trim());
        current = '';
      } else {
        current += ch;
      }
    }
    cells.push(current.trim());
    return cells;
  };

  const maxRows = Math.min(lines.length, 500);
  const parsed = lines.slice(0, maxRows).map(splitCsvLine);
  const colCount = parsed.reduce((m, r) => Math.max(m, r.length), 0);
  const pad = (row: string[]) => {
    const copy = [...row];
    while (copy.length < colCount) copy.push('');
    return copy.map((c) => c.replace(/\|/g, '\\|'));
  };

  const header = pad(parsed[0]);
  const out = [
    `### CSV Table (${lines.length} rows × ${colCount} columns)`,
    `| ${header.join(' | ')} |`,
    `| ${header.map(() => '---').join(' | ')} |`,
    ...parsed.slice(1).map((r) => `| ${pad(r).join(' | ')} |`),
  ];
  if (lines.length > maxRows) {
    out.push(`*(Truncated preview at ${maxRows} of ${lines.length} rows)*`);
  }
  return out.join('\n');
}

async function parsePptxBuffer(buffer: Buffer): Promise<string> {
  const zip = await JSZip.loadAsync(buffer);
  const slidePaths = Object.keys(zip.files)
    .filter((name) => /^ppt\/slides\/slide\d+\.xml$/i.test(name))
    .sort((a, b) => {
      const na = Number(a.match(/slide(\d+)\.xml/i)?.[1] ?? 0);
      const nb = Number(b.match(/slide(\d+)\.xml/i)?.[1] ?? 0);
      return na - nb;
    });

  if (slidePaths.length === 0) {
    return '[PowerPoint archive contained no readable slide XML entries]';
  }

  const output: string[] = [];
  for (const slidePath of slidePaths) {
    const slideNum = slidePath.match(/slide(\d+)\.xml/i)?.[1] ?? '?';
    const xml = await zip.files[slidePath].async('string');
    const lines = extractXmlTextRuns(xml);
    const notesPath = `ppt/notesSlides/notesSlide${slideNum}.xml`;
    let notesText = '';
    if (zip.files[notesPath]) {
      const nXml = await zip.files[notesPath].async('string');
      notesText = extractXmlTextRuns(nXml).join(' ').trim();
    }
    output.push(
      `### Slide ${slideNum}\n${lines.map((l) => `- ${l}`).join('\n')}${
        notesText ? `\n*Speaker Notes:* ${notesText}` : ''
      }`
    );
  }
  return output.join('\n\n');
}

async function parseZipBuffer(buffer: Buffer): Promise<string> {
  const zip = await JSZip.loadAsync(buffer);
  const entries = Object.values(zip.files)
    .filter((entry) => !entry.dir && !entry.name.startsWith('__MACOSX/'))
    .slice(0, MAX_ZIP_ENTRIES);

  let totalBytes = 0;
  const parts: string[] = [`### ZIP Archive Contents (${entries.length} files)`];

  for (const entry of entries) {
    const safeEntryName = path.basename(entry.name);
    const ext = getExtension(safeEntryName);
    if (!ext) continue;
    try {
      const entryBuf = await entry.async('nodebuffer');
      totalBytes += entryBuf.length;
      if (totalBytes > MAX_ZIP_UNCOMPRESSED_BYTES) {
        parts.push(`*(Stopped extracting archive entries at safety limit of 80 MB)*`);
        break;
      }

      if (ext === 'docx') {
        const res = await mammoth.extractRawText({ buffer: entryBuf });
        parts.push(`#### File: ${entry.name}\n${res.value.slice(0, 12000)}`);
      } else if (ext === 'xlsx' || ext === 'csv') {
        const md = await parseSpreadsheetBuffer(entryBuf, ext);
        parts.push(`#### File: ${entry.name}\n${md.slice(0, 12000)}`);
      } else if (ext === 'pptx') {
        const ppt = await parsePptxBuffer(entryBuf);
        parts.push(`#### File: ${entry.name}\n${ppt.slice(0, 12000)}`);
      } else if (TEXT_EXTENSIONS.has(ext)) {
        const txt = entryBuf.toString('utf8');
        parts.push(`#### File: ${entry.name}\n${txt.slice(0, 12000)}`);
      } else {
        parts.push(`#### File: ${entry.name} (${ext.toUpperCase()}, ${entryBuf.length} bytes)`);
      }
    } catch {
      parts.push(`#### File: ${entry.name} (unable to parse entry)`);
    }
  }
  return parts.join('\n\n');
}

function summarizeExtracted(fileName: string, ext: string, text: string, isBinary: boolean): string {
  if (isBinary && !text.trim()) {
    return `${ext.toUpperCase()} media/document ready for multimodal AI understanding and OCR.`;
  }
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) {
    return `Uploaded ${fileName} (${ext.toUpperCase()}).`;
  }
  return clean.slice(0, 260) + (clean.length > 260 ? '…' : '');
}

export async function extractFileFromDisk(meta: StoredFileMeta): Promise<ExtractedFilePayload> {
  const filePath = resolveSafePath(UPLOADS_DIR, meta.diskName);
  const buffer = fs.readFileSync(filePath);
  const ext = getExtension(meta.name);
  let textContent = '';
  let isMultimodalBinary = false;
  let inlinePart: ExtractedFilePayload['inlinePart'];

  if (ext === 'pdf') {
    isMultimodalBinary = true;
    const inlineLimit = 18 * 1024 * 1024;
    if (buffer.length <= inlineLimit) {
      inlinePart = {
        type: 'document',
        mime_type: 'application/pdf',
        data: buffer.toString('base64'),
      };
      textContent = `[PDF Document attached for direct multimodal reading, layout parsing, and table extraction: ${meta.name}]`;
    } else {
      textContent = `[Large PDF Document: ${meta.name} (${Math.round(buffer.length / (1024 * 1024))} MB). Exceeds single inline multimodal payload limit — consider splitting into smaller page sections for full verbatim reading.]`;
    }
  } else if (IMAGE_MIMES.has(ext)) {
    isMultimodalBinary = true;
    const mime = IMAGE_MIMES.get(ext)!;
    if (buffer.length <= 15 * 1024 * 1024) {
      inlinePart = {
        type: 'image',
        mime_type: mime,
        data: buffer.toString('base64'),
      };
    }
    textContent = `[Image attached for visual analysis, layout understanding, and OCR: ${meta.name}]`;
  } else if (ext === 'docx' || ext === 'doc') {
    try {
      const res = await mammoth.extractRawText({ buffer });
      textContent = res.value || '[No selectable text extracted from Word document]';
    } catch {
      const printable = buffer.toString('latin1').replace(/[^\x20-\x7E\n\r\t]+/g, ' ').replace(/\s{3,}/g, ' ').trim();
      textContent = printable.slice(0, 20000) || '[Legacy binary .doc file — please save as .docx for highest fidelity parsing]';
    }
  } else if (ext === 'xlsx' || ext === 'xls' || ext === 'csv') {
    textContent = await parseSpreadsheetBuffer(buffer, ext);
  } else if (ext === 'pptx' || ext === 'ppt') {
    try {
      textContent = await parsePptxBuffer(buffer);
    } catch {
      textContent = '[Legacy binary .ppt file — please save as .pptx for slide-by-slide XML extraction]';
    }
  } else if (ext === 'zip') {
    textContent = await parseZipBuffer(buffer);
  } else if (TEXT_EXTENSIONS.has(ext)) {
    textContent = buffer.toString('utf8');
  } else {
    // Attempt UTF-8 decoding gracefully for unknown text-like formats
    const sample = buffer.subarray(0, 2048);
    const hasNulls = sample.includes(0);
    if (!hasNulls) {
      textContent = buffer.toString('utf8');
    } else {
      textContent = `[Binary file ${meta.name} (${ext.toUpperCase() || 'unknown'}, ${buffer.length} bytes)]`;
    }
  }

  const charCount = textContent.length;
  const chunkCount = Math.max(1, Math.ceil(charCount / CHUNK_CHAR_SIZE));

  return {
    fileId: meta.id,
    fileName: meta.name,
    extension: ext || 'file',
    mimeType: meta.mimeType,
    sizeBytes: meta.sizeBytes,
    textContent,
    charCount,
    chunkCount,
    isMultimodalBinary,
    summary: summarizeExtracted(meta.name, ext || 'file', textContent, isMultimodalBinary),
    inlinePart,
  };
}
