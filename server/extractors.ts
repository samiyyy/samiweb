import fs from 'node:fs';
import path from 'node:path';
import { getExtension, resolveSafePath, UPLOADS_DIR } from './storage.ts';
import type { StoredFileMeta } from './types.ts';

async function loadJSZip() {
  const mod = await import('jszip');
  return ((mod as { default?: unknown }).default ?? mod) as typeof mod.default;
}

async function loadMammoth() {
  const mod = await import('mammoth');
  return ((mod as { default?: unknown }).default ?? mod) as typeof mod.default;
}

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

function colLettersToIndex(letters: string): number {
  let idx = 0;
  for (let i = 0; i < letters.length; i++) {
    idx = idx * 26 + (letters.charCodeAt(i) - 64);
  }
  return Math.max(0, idx - 1);
}

function extractTextTags(xmlSlice: string): string {
  let result = '';
  let pos = 0;
  while (pos < xmlSlice.length) {
    const tStart = xmlSlice.indexOf('<t', pos);
    if (tStart === -1) break;
    const afterT = xmlSlice[tStart + 2];
    if (afterT !== '>' && afterT !== ' ' && afterT !== '\t' && afterT !== '\r' && afterT !== '\n' && afterT !== '/') {
      pos = tStart + 2;
      continue;
    }
    const openEnd = xmlSlice.indexOf('>', tStart);
    if (openEnd === -1) break;
    if (xmlSlice[openEnd - 1] === '/') {
      pos = openEnd + 1;
      continue;
    }
    const tClose = xmlSlice.indexOf('</t>', openEnd + 1);
    if (tClose === -1) break;
    result += decodeXmlEntities(xmlSlice.slice(openEnd + 1, tClose));
    pos = tClose + 4;
  }
  return result;
}

function getXmlAttr(attrs: string, name: string): string {
  const needle = `${name}="`;
  const idx = attrs.indexOf(needle);
  if (idx !== -1) {
    const start = idx + needle.length;
    const end = attrs.indexOf('"', start);
    if (end !== -1) return attrs.slice(start, end);
  }
  const needleSq = `${name}='`;
  const idxSq = attrs.indexOf(needleSq);
  if (idxSq !== -1) {
    const start = idxSq + needleSq.length;
    const end = attrs.indexOf("'", start);
    if (end !== -1) return attrs.slice(start, end);
  }
  return '';
}

async function parseXlsxFastViaZip(buffer: Buffer): Promise<string> {
  const JSZip = await loadJSZip();
  const zip = await JSZip.loadAsync(buffer);

  // Extract sheet display names from xl/workbook.xml
  const sheetNames: string[] = [];
  if (zip.files['xl/workbook.xml']) {
    const wbXml = await zip.files['xl/workbook.xml'].async('string');
    for (const m of wbXml.matchAll(/<sheet\b[^>]*\bname="([^"]*)"/g)) {
      sheetNames.push(decodeXmlEntities(m[1]));
    }
  }

  // Extract shared strings table using single-pass indexOf (no backtracking, bounded memory)
  const sharedStrings: string[] = [];
  if (zip.files['xl/sharedStrings.xml']) {
    const ssXml = await zip.files['xl/sharedStrings.xml'].async('string');
    let pos = 0;
    const maxStrings = 60_000;
    while (pos < ssXml.length && sharedStrings.length < maxStrings) {
      const siStart = ssXml.indexOf('<si', pos);
      if (siStart === -1) break;
      const openEnd = ssXml.indexOf('>', siStart);
      if (openEnd === -1) break;
      if (ssXml[openEnd - 1] === '/') {
        sharedStrings.push('');
        pos = openEnd + 1;
        continue;
      }
      const siClose = ssXml.indexOf('</si>', openEnd + 1);
      if (siClose === -1) break;
      sharedStrings.push(extractTextTags(ssXml.slice(openEnd + 1, siClose)));
      pos = siClose + 5;
    }
  }

  const sheetFiles = Object.keys(zip.files)
    .filter((n) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(n))
    .sort((a, b) => {
      const na = Number(a.match(/sheet(\d+)\.xml/i)?.[1] ?? 0);
      const nb = Number(b.match(/sheet(\d+)\.xml/i)?.[1] ?? 0);
      return na - nb;
    });

  if (sheetFiles.length === 0) {
    return '[Excel workbook contained no readable worksheet XML entries]';
  }

  const sections: string[] = [];
  const MAX_PREVIEW_ROWS = 300;
  const MAX_PREVIEW_COLS = 30;

  for (let sIdx = 0; sIdx < sheetFiles.length; sIdx++) {
    const sheetPath = sheetFiles[sIdx];
    const sheetName = sheetNames[sIdx] || `Sheet ${sIdx + 1}`;
    const xml = await zip.files[sheetPath].async('string');

    const rows: string[][] = [];
    let totalRows = 0;
    let pos = 0;

    while (pos < xml.length) {
      const rStart = xml.indexOf('<row', pos);
      if (rStart === -1) break;
      const afterRow = xml[rStart + 4];
      if (afterRow !== '>' && afterRow !== ' ' && afterRow !== '\t' && afterRow !== '\r' && afterRow !== '\n' && afterRow !== '/') {
        pos = rStart + 4;
        continue;
      }
      const rOpenEnd = xml.indexOf('>', rStart);
      if (rOpenEnd === -1) break;
      totalRows++;

      if (xml[rOpenEnd - 1] === '/') {
        pos = rOpenEnd + 1;
        continue;
      }
      const rClose = xml.indexOf('</row>', rOpenEnd + 1);
      if (rClose === -1) break;

      if (rows.length < MAX_PREVIEW_ROWS) {
        const rowXml = xml.slice(rOpenEnd + 1, rClose);
        const rowCells: string[] = [];
        let cPos = 0;

        while (cPos < rowXml.length) {
          const cStart = rowXml.indexOf('<c', cPos);
          if (cStart === -1) break;
          const afterC = rowXml[cStart + 2];
          if (afterC !== '>' && afterC !== ' ' && afterC !== '\t' && afterC !== '\r' && afterC !== '\n' && afterC !== '/') {
            cPos = cStart + 2;
            continue;
          }
          const cOpenEnd = rowXml.indexOf('>', cStart);
          if (cOpenEnd === -1) break;
          const attrs = rowXml.slice(cStart + 2, cOpenEnd);
          const ref = getXmlAttr(attrs, 'r');
          const cellType = getXmlAttr(attrs, 't');
          const lettersMatch = ref.match(/^([A-Z]+)/);
          const colIdx = lettersMatch ? colLettersToIndex(lettersMatch[1]) : rowCells.length;

          if (rowXml[cOpenEnd - 1] === '/') {
            if (colIdx < MAX_PREVIEW_COLS) {
              while (rowCells.length <= colIdx) rowCells.push('');
            }
            cPos = cOpenEnd + 1;
            continue;
          }

          const cClose = rowXml.indexOf('</c>', cOpenEnd + 1);
          if (cClose === -1) break;

          if (colIdx < MAX_PREVIEW_COLS) {
            const body = rowXml.slice(cOpenEnd + 1, cClose);
            let val = '';
            if (cellType === 'inlineStr') {
              val = extractTextTags(body);
            } else {
              const vStart = body.indexOf('<v');
              if (vStart !== -1) {
                const vOpenEnd = body.indexOf('>', vStart);
                if (vOpenEnd !== -1 && body[vOpenEnd - 1] !== '/') {
                  const vClose = body.indexOf('</v>', vOpenEnd + 1);
                  if (vClose !== -1) {
                    const rawV = decodeXmlEntities(body.slice(vOpenEnd + 1, vClose));
                    if (cellType === 's') {
                      const idx = Number(rawV);
                      val = Number.isInteger(idx) && idx < sharedStrings.length ? sharedStrings[idx] : rawV;
                    } else if (cellType === 'b') {
                      val = rawV === '1' ? 'TRUE' : 'FALSE';
                    } else {
                      val = rawV;
                    }
                  }
                }
              }
            }
            while (rowCells.length <= colIdx) rowCells.push('');
            rowCells[colIdx] = val.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').trim();
          }
          cPos = cClose + 4;
        }

        if (rowCells.some((c) => c.length > 0)) {
          rows.push(rowCells);
        }
      }

      pos = rClose + 6;
    }

    if (rows.length === 0) continue;
    const colCount = rows.reduce((m, r) => Math.max(m, r.length), 0);
    const pad = (r: string[]) => {
      const copy = [...r];
      while (copy.length < colCount) copy.push('');
      return copy.slice(0, MAX_PREVIEW_COLS);
    };

    const header = pad(rows[0]);
    const body = rows.slice(1);
    const mdLines = [
      `### Sheet: ${sheetName} (${totalRows.toLocaleString()} total rows × ${colCount} columns)`,
      `| ${header.join(' | ')} |`,
      `| ${header.map(() => '---').join(' | ')} |`,
      ...body.map((r) => `| ${pad(r).join(' | ')} |`),
    ];
    if (totalRows > MAX_PREVIEW_ROWS) {
      mdLines.push(`*(Previewing first ${MAX_PREVIEW_ROWS} of ${totalRows.toLocaleString()} rows to preserve speed and memory)*`);
    }
    sections.push(mdLines.join('\n'));
  }

  return sections.join('\n\n') || '[Empty spreadsheet workbook]';
}

async function parseSpreadsheetBuffer(buffer: Buffer, extension: string): Promise<string> {
  if (extension === 'csv') {
    const csvText = buffer.toString('utf8');
    return parseCsvToMarkdown(csvText);
  }
  try {
    return await parseXlsxFastViaZip(buffer);
  } catch {
    // Fallback for CSV or text-based .xls exports
    const fallbackText = buffer.toString('utf8');
    if (fallbackText.includes(',') || fallbackText.includes('\t')) {
      return parseCsvToMarkdown(fallbackText);
    }
    return '[Binary legacy Excel file — please re-save as .xlsx or .csv for deep cell parsing]';
  }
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
  const JSZip = await loadJSZip();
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
  const JSZip = await loadJSZip();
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
        const mammoth = await loadMammoth();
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
      const mammoth = await loadMammoth();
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
