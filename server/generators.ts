import type { Paragraph as DocxParagraph, Table as DocxTable } from 'docx';
import type PptxGenJS from 'pptxgenjs';
import type { ConcreteOutputFormat, SlideSpec, StructuredDocumentBlueprint, TableData } from './types.ts';

const EMERALD = '10B981';
const EMERALD_DEEP = '047857';
const EMERALD_LIGHT = 'ECFDF5';
const PURPLE = '8B5CF6';
const PURPLE_DEEP = '6D28D9';
const PURPLE_LIGHT = 'F5F3FF';
const INK = '171923';
const MUTED = '64748B';
const BORDER = 'E2E8F0';
const ALT_ROW = 'F8FAFC';

export interface GeneratedFileArtifact {
  buffer: Buffer;
  mimeType: string;
  extension: string;
  fileName: string;
  previewMarkdown: string;
  previewText?: string;
  previewSvg?: string;
}

export function slugifyFileName(title: string, ext: string): string {
  const base = (title || 'OmniCreate_Document')
    .replace(/[^a-zA-Z0-9\s_-]+/g, '')
    .trim()
    .replace(/\s+/g, '_')
    .slice(0, 72);
  return `${base || 'OmniCreate_Document'}.${ext}`;
}

export function buildMarkdownFromBlueprint(bp: StructuredDocumentBlueprint): string {
  const lines: string[] = [];
  lines.push(`# ${bp.title}`);
  if (bp.subtitle) lines.push(`*${bp.subtitle}*`);
  lines.push('');
  lines.push(`**Author:** ${bp.author || 'OmniCreate AI'} · **Date:** ${bp.date}`);
  lines.push('');

  if (bp.executiveSummary) {
    lines.push('## Executive Summary');
    lines.push(bp.executiveSummary);
    lines.push('');
  }

  if (bp.keyMetrics && bp.keyMetrics.length > 0) {
    lines.push('## Key Metrics');
    lines.push('| Metric | Value | Note |');
    lines.push('| --- | --- | --- |');
    for (const m of bp.keyMetrics) {
      lines.push(`| ${m.label} | **${m.value}** | ${m.note || ''} |`);
    }
    lines.push('');
  }

  for (const section of bp.sections || []) {
    const hashes = '#'.repeat(Math.min(Math.max(section.level || 2, 1), 3));
    lines.push(`${hashes} ${section.heading}`);
    for (const p of section.paragraphs || []) {
      lines.push(p);
      lines.push('');
    }
    for (const b of section.bullets || []) {
      lines.push(`- ${b}`);
    }
    if (section.callout) {
      lines.push('');
      lines.push(`> **Key Takeaway:** ${section.callout}`);
    }
    if (section.table && section.table.headers?.length) {
      lines.push('');
      lines.push(tableToMarkdown(section.table));
    }
    lines.push('');
  }

  if (bp.tables && bp.tables.length > 0 && !(bp.sections || []).some((s) => s.table)) {
    for (const t of bp.tables) {
      lines.push(`### ${t.name}`);
      lines.push(tableToMarkdown(t));
      lines.push('');
    }
  }

  return lines.join('\n').trim() + '\n';
}

function tableToMarkdown(table: TableData): string {
  const headers = table.headers || [];
  if (headers.length === 0) return '';
  const esc = (v: unknown) => String(v ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ');
  const out = [
    `| ${headers.map(esc).join(' | ')} |`,
    `| ${headers.map(() => '---').join(' | ')} |`,
    ...(table.rows || []).map((row) => `| ${headers.map((_, i) => esc(row[i])).join(' | ')} |`),
  ];
  return out.join('\n');
}

function escapeCsvCell(val: unknown): string {
  const s = String(val ?? '');
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function buildCsvBuffer(bp: StructuredDocumentBlueprint): Buffer {
  const table = bp.tables?.[0] ?? bp.sections?.find((s) => s.table)?.table;
  if (table && table.headers?.length) {
    const lines = [
      table.headers.map(escapeCsvCell).join(','),
      ...(table.rows || []).map((r) => table.headers.map((_, i) => escapeCsvCell(r[i])).join(',')),
    ];
    return Buffer.from('\uFEFF' + lines.join('\r\n'), 'utf8');
  }
  // Fallback: turn key metrics / sections into tabular CSV
  const rows: string[][] = [['Section', 'Item', 'Value/Detail']];
  for (const m of bp.keyMetrics || []) {
    rows.push(['Metric', m.label, `${m.value}${m.note ? ` (${m.note})` : ''}`]);
  }
  for (const s of bp.sections || []) {
    for (const p of s.paragraphs || []) rows.push([s.heading, 'Paragraph', p]);
    for (const b of s.bullets || []) rows.push([s.heading, 'Point', b]);
  }
  return Buffer.from('\uFEFF' + rows.map((r) => r.map(escapeCsvCell).join(',')).join('\r\n'), 'utf8');
}

function escapeXml(str: string): string {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function buildXmlString(bp: StructuredDocumentBlueprint): string {
  if (bp.xmlPayload && bp.xmlPayload.trim().startsWith('<')) {
    return bp.xmlPayload.trim();
  }
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<document>',
    `  <title>${escapeXml(bp.title)}</title>`,
    `  <subtitle>${escapeXml(bp.subtitle)}</subtitle>`,
    `  <author>${escapeXml(bp.author || 'OmniCreate AI')}</author>`,
    `  <date>${escapeXml(bp.date)}</date>`,
    `  <executiveSummary>${escapeXml(bp.executiveSummary)}</executiveSummary>`,
    '  <metrics>',
    ...(bp.keyMetrics || []).map(
      (m) => `    <metric label="${escapeXml(m.label)}" value="${escapeXml(m.value)}">${escapeXml(m.note || '')}</metric>`
    ),
    '  </metrics>',
    '  <sections>',
    ...(bp.sections || []).flatMap((s) => [
      `    <section heading="${escapeXml(s.heading)}" level="${s.level || 2}">`,
      ...(s.paragraphs || []).map((p) => `      <paragraph>${escapeXml(p)}</paragraph>`),
      ...(s.bullets || []).map((b) => `      <item>${escapeXml(b)}</item>`),
      '    </section>',
    ]),
    '  </sections>',
    '  <tables>',
    ...(bp.tables || []).flatMap((t) => [
      `    <table name="${escapeXml(t.name)}">`,
      ...(t.rows || []).map(
        (r) =>
          `      <row>${t.headers
            .map((h, i) => `<cell column="${escapeXml(h)}">${escapeXml(String(r[i] ?? ''))}</cell>`)
            .join('')}</row>`
      ),
      '    </table>',
    ]),
    '  </tables>',
    '</document>',
  ];
  return lines.join('\n');
}

function escapeHtml(s: string): string {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildHtmlDocument(bp: StructuredDocumentBlueprint): string {
  const metricsHtml = (bp.keyMetrics || [])
    .map(
      (m) => `<div class="kpi"><div class="kpi-label">${escapeHtml(m.label)}</div><div class="kpi-val">${escapeHtml(m.value)}</div>${
        m.note ? `<div class="kpi-note">${escapeHtml(m.note)}</div>` : ''
      }</div>`
    )
    .join('');

  const renderTable = (t: TableData) => `
    <div class="table-wrap">
      ${t.name ? `<h3>${escapeHtml(t.name)}</h3>` : ''}
      <table>
        <thead><tr>${(t.headers || []).map((h) => `<th>${escapeHtml(h)}</th>`).join('')}</tr></thead>
        <tbody>
          ${(t.rows || [])
            .map((row) => `<tr>${(t.headers || []).map((_, i) => `<td>${escapeHtml(String(row[i] ?? ''))}</td>`).join('')}</tr>`)
            .join('')}
        </tbody>
      </table>
    </div>`;

  const sectionsHtml = (bp.sections || [])
    .map(
      (s) => `
      <section>
        <h2>${escapeHtml(s.heading)}</h2>
        ${(s.paragraphs || []).map((p) => `<p>${escapeHtml(p)}</p>`).join('')}
        ${s.bullets?.length ? `<ul>${s.bullets.map((b) => `<li>${escapeHtml(b)}</li>`).join('')}</ul>` : ''}
        ${s.callout ? `<div class="callout">${escapeHtml(s.callout)}</div>` : ''}
        ${s.table ? renderTable(s.table) : ''}
      </section>`
    )
    .join('');

  const extraTables = (bp.tables || []).length > 0 && !(bp.sections || []).some((s) => s.table)
    ? bp.tables.map(renderTable).join('')
    : '';

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>${escapeHtml(bp.title)}</title>
<style>
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; color: #171923; background: #FAFAFC; margin: 0; padding: 40px 24px; line-height: 1.65; }
  .sheet { max-width: 920px; margin: 0 auto; background: #fff; border: 1px solid #E2E8F0; border-radius: 16px; overflow: hidden; }
  .hero { padding: 44px 48px; background: linear-gradient(135deg, #ECFDF5 0%, #FFFFFF 55%, #F5F3FF 100%); border-bottom: 3px solid #10B981; }
  .brand { font-size: 12px; font-weight: 600; color: #047857; letter-spacing: 0.04em; margin-bottom: 10px; }
  h1 { margin: 0 0 8px; font-size: 30px; line-height: 1.2; color: #171923; }
  .subtitle { margin: 0 0 12px; font-size: 16px; color: #475569; }
  .meta { font-size: 13px; color: #64748B; }
  .content { padding: 36px 48px 48px; }
  .summary { background: #F5F3FF; border: 1px solid #DDD6FE; border-radius: 12px; padding: 20px 24px; margin-bottom: 28px; }
  .kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 14px; margin-bottom: 30px; }
  .kpi { border: 1px solid #E2E8F0; border-radius: 12px; padding: 16px; background: #FAFAFC; }
  .kpi-label { font-size: 12px; color: #64748B; }
  .kpi-val { font-size: 22px; font-weight: 700; color: #047857; margin: 4px 0; font-variant-numeric: tabular-nums; }
  .kpi-note { font-size: 12px; color: #6D28D9; }
  h2 { font-size: 20px; margin: 28px 0 10px; color: #171923; border-bottom: 1px solid #E2E8F0; padding-bottom: 6px; }
  .callout { background: #ECFDF5; border: 1px solid #A7F3D0; border-radius: 10px; padding: 14px 18px; margin: 14px 0; color: #065F46; font-size: 14px; }
  .table-wrap { overflow-x: auto; margin: 18px 0; }
  table { width: 100%; border-collapse: collapse; font-size: 14px; }
  th { text-align: left; background: #047857; color: #fff; padding: 10px 12px; font-weight: 600; }
  td { padding: 9px 12px; border-bottom: 1px solid #E2E8F0; }
  tr:nth-child(even) td { background: #F8FAFC; }
  footer { padding: 18px 48px; border-top: 1px solid #E2E8F0; font-size: 12px; color: #64748B; display: flex; justify-content: space-between; }
</style>
</head>
<body>
  <article class="sheet">
    <header class="hero">
      <div class="brand">OmniCreate AI Studio Document</div>
      <h1>${escapeHtml(bp.title)}</h1>
      ${bp.subtitle ? `<p class="subtitle">${escapeHtml(bp.subtitle)}</p>` : ''}
      <div class="meta">${escapeHtml(bp.author || 'OmniCreate AI')} · ${escapeHtml(bp.date)}</div>
    </header>
    <div class="content">
      ${bp.executiveSummary ? `<div class="summary"><strong>Executive Summary</strong><p style="margin:6px 0 0">${escapeHtml(bp.executiveSummary)}</p></div>` : ''}
      ${metricsHtml ? `<div class="kpis">${metricsHtml}</div>` : ''}
      ${sectionsHtml}
      ${extraTables}
    </div>
    <footer><span>Generated by OmniCreate AI</span><span>${escapeHtml(bp.date)}</span></footer>
  </article>
</body>
</html>`;
}

function sanitizeSvgMarkup(rawSvg: string, title: string): string {
  if (!rawSvg || !rawSvg.includes('<svg')) {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 675" width="1200" height="675">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#ECFDF5"/>
      <stop offset="50%" stop-color="#FAFAFC"/>
      <stop offset="100%" stop-color="#F5F3FF"/>
    </linearGradient>
  </defs>
  <rect width="1200" height="675" fill="url(#bg)"/>
  <rect x="64" y="64" width="1072" height="547" rx="24" fill="#FFFFFF" stroke="#E2E8F0" stroke-width="2"/>
  <rect x="110" y="110" width="90" height="8" rx="4" fill="#10B981"/>
  <rect x="210" y="110" width="54" height="8" rx="4" fill="#8B5CF6"/>
  <text x="110" y="185" font-family="Plus Jakarta Sans, sans-serif" font-size="38" font-weight="700" fill="#171923">${escapeXml(title.slice(0, 48))}</text>
  <text x="110" y="230" font-family="DM Sans, sans-serif" font-size="20" fill="#64748B">Generated visual asset by OmniCreate AI</text>
</svg>`;
  }
  const cleaned = rawSvg
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, '')
    .replace(/\son[a-z]+\s*=\s*"[^"]*"/gi, '')
    .replace(/\son[a-z]+\s*=\s*'[^']*'/gi, '')
    .replace(/javascript:/gi, '');
  const match = cleaned.match(/<svg[\s\S]*<\/svg>/i);
  return match ? match[0] : cleaned;
}

function colLetter(index1Based: number): string {
  let n = index1Based;
  let result = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    result = String.fromCharCode(65 + rem) + result;
    n = Math.floor((n - 1) / 26);
  }
  return result;
}

async function buildExcelBuffer(bp: StructuredDocumentBlueprint): Promise<Buffer> {
  const excelMod = await import('exceljs');
  const ExcelJS = ((excelMod as unknown as { default?: typeof excelMod }).default ?? excelMod) as typeof excelMod;
  const wb = new ExcelJS.Workbook();
  wb.creator = 'OmniCreate AI';
  wb.created = new Date();

  const tables: TableData[] = [];
  for (const t of bp.tables || []) {
    if (t.headers?.length) tables.push(t);
  }
  for (const s of bp.sections || []) {
    if (s.table?.headers?.length && !tables.some((t) => t.name === s.table!.name)) {
      tables.push(s.table);
    }
  }
  if (tables.length === 0) {
    tables.push({
      name: 'Summary Data',
      headers: ['Section', 'Item', 'Value / Notes'],
      rows: [
        ...(bp.keyMetrics || []).map((m) => ['Key Metric', m.label, `${m.value}${m.note ? ` — ${m.note}` : ''}`]),
        ...(bp.sections || []).flatMap((s) =>
          (s.bullets?.length ? s.bullets : s.paragraphs || []).map((line) => [s.heading, 'Insight', line])
        ),
      ],
    });
  }

  // Sheet 1: Executive Dashboard with live Excel formulas
  const dash = wb.addWorksheet('Dashboard', { views: [{ showGridLines: false }] });
  dash.getColumn(1).width = 4;
  dash.getColumn(2).width = 28;
  dash.getColumn(3).width = 22;
  dash.getColumn(4).width = 22;
  dash.getColumn(5).width = 24;
  dash.getColumn(6).width = 24;

  // Title banner
  dash.mergeCells('B2:F2');
  const titleCell = dash.getCell('B2');
  titleCell.value = bp.title;
  titleCell.font = { name: 'Calibri', size: 20, bold: true, color: { argb: `FF${INK}` } };
  dash.getRow(2).height = 34;

  dash.mergeCells('B3:F3');
  const subCell = dash.getCell('B3');
  subCell.value = `${bp.subtitle || 'Executive Workbook & Automated Calculations'}  ·  ${bp.date}`;
  subCell.font = { name: 'Calibri', size: 11, color: { argb: `FF${MUTED}` } };

  // Emerald-Purple Accent Bar
  for (let c = 2; c <= 4; c++) {
    dash.getCell(4, c).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: `FF${EMERALD}` } };
  }
  for (let c = 5; c <= 6; c++) {
    dash.getCell(4, c).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: `FF${PURPLE}` } };
  }
  dash.getRow(4).height = 4;

  // Executive Summary Box
  if (bp.executiveSummary) {
    dash.mergeCells('B6:F7');
    const sumCell = dash.getCell('B6');
    sumCell.value = bp.executiveSummary;
    sumCell.alignment = { wrapText: true, vertical: 'middle', horizontal: 'left' };
    sumCell.font = { name: 'Calibri', size: 10.5, color: { argb: `FF${INK}` } };
    sumCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: `FF${PURPLE_LIGHT}` } };
    sumCell.border = {
      top: { style: 'thin', color: { argb: 'FFDDD6FE' } },
      bottom: { style: 'thin', color: { argb: 'FFDDD6FE' } },
      left: { style: 'thin', color: { argb: 'FFDDD6FE' } },
      right: { style: 'thin', color: { argb: 'FFDDD6FE' } },
    };
    dash.getRow(6).height = 28;
    dash.getRow(7).height = 28;
  }

  // KPI cards row
  const kpis = (bp.keyMetrics || []).slice(0, 5);
  if (kpis.length > 0) {
    dash.getRow(9).height = 18;
    dash.getRow(10).height = 28;
    dash.getRow(11).height = 18;
    kpis.forEach((k, idx) => {
      const col = 2 + idx;
      const lbl = dash.getCell(9, col);
      lbl.value = k.label;
      lbl.font = { name: 'Calibri', size: 9.5, color: { argb: `FF${MUTED}` }, bold: true };
      lbl.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: `FF${EMERALD_LIGHT}` } };
      lbl.alignment = { horizontal: 'left', vertical: 'bottom' };

      const val = dash.getCell(10, col);
      val.value = k.value;
      val.font = { name: 'Calibri', size: 16, bold: true, color: { argb: `FF${EMERALD_DEEP}` } };
      val.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: `FF${EMERALD_LIGHT}` } };
      val.alignment = { horizontal: 'left', vertical: 'middle' };

      const note = dash.getCell(11, col);
      note.value = k.note || '';
      note.font = { name: 'Calibri', size: 8.5, color: { argb: `FF${PURPLE_DEEP}` } };
      note.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: `FF${EMERALD_LIGHT}` } };
      note.alignment = { horizontal: 'left', vertical: 'top' };
    });
  }

  // Workbook Directory & Live Formula Metrics table on Dashboard
  const dirStartRow = 13;
  dash.getCell(dirStartRow, 2).value = 'Sheet Name';
  dash.getCell(dirStartRow, 3).value = 'Total Rows';
  dash.getCell(dirStartRow, 4).value = 'Total Columns';
  dash.getCell(dirStartRow, 5).value = 'Numeric Sum (First Metric)';
  dash.getCell(dirStartRow, 6).value = 'Average Value';
  for (let c = 2; c <= 6; c++) {
    const cell = dash.getCell(dirStartRow, c);
    cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: `FF${EMERALD_DEEP}` } };
    cell.alignment = { vertical: 'middle', horizontal: c === 2 ? 'left' : 'right' };
  }
  dash.getRow(dirStartRow).height = 24;

  const usedSheetNames = new Set<string>(['Dashboard']);
  const safeSheetName = (raw: string, idx: number): string => {
    const cleaned = (raw || `Data ${idx + 1}`).replace(/[\\/*?:[\]]/g, ' ').trim().slice(0, 28) || `Data ${idx + 1}`;
    let candidate = cleaned;
    let n = 2;
    while (usedSheetNames.has(candidate.toLowerCase())) {
      candidate = `${cleaned.slice(0, 24)} ${n}`;
      n++;
    }
    usedSheetNames.add(candidate.toLowerCase());
    return candidate;
  };

  // Build each data sheet with real Excel formulas
  tables.forEach((table, tIdx) => {
    const sheetName = safeSheetName(table.name, tIdx);
    const ws = wb.addWorksheet(sheetName, {
      views: [{ state: 'frozen', ySplit: 1 }],
    });

    const headers = [...(table.headers || [])];
    const hasCalculatedCol =
      table.calculatedColumn && table.calculatedColumn.header && table.calculatedColumn.formulaPattern;
    if (hasCalculatedCol) {
      headers.push(table.calculatedColumn!.header);
    }

    const headerRow = ws.addRow(headers);
    headerRow.height = 26;
    headerRow.eachCell((cell) => {
      cell.font = { name: 'Calibri', size: 10.5, bold: true, color: { argb: 'FFFFFFFF' } };
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: tIdx % 2 === 0 ? `FF${EMERALD_DEEP}` : `FF${PURPLE_DEEP}` },
      };
      cell.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true };
      cell.border = {
        bottom: { style: 'medium', color: { argb: `FF${EMERALD}` } },
      };
    });

    const numericColIndexes = new Set<number>();
    const rows = table.rows || [];

    rows.forEach((rawRow, rIdx) => {
      const excelRowNum = rIdx + 2;
      const converted = table.headers.map((_, cIdx) => {
        const v = rawRow[cIdx];
        if (typeof v === 'number' && Number.isFinite(v)) {
          numericColIndexes.add(cIdx);
          return v;
        }
        if (typeof v === 'string') {
          const trimmed = v.trim();
          const numCandidate = trimmed.replace(/[$,%]/g, '').replace(/,/g, '');
          if (numCandidate && /^-?\d+(\.\d+)?$/.test(numCandidate) && !trimmed.startsWith('0') && !/^\d{4}-\d{2}/.test(trimmed)) {
            if (trimmed.startsWith('$') || trimmed.endsWith('%') || trimmed.includes(',')) {
              numericColIndexes.add(cIdx);
              return Number(numCandidate) * (trimmed.endsWith('%') ? 0.01 : 1);
            }
          }
          return v;
        }
        return v ?? '';
      });

      const row = ws.addRow(converted);
      row.height = 21;
      converted.forEach((val, cIdx) => {
        const cell = row.getCell(cIdx + 1);
        const orig = rawRow[cIdx];
        cell.font = { name: 'Calibri', size: 10, color: { argb: `FF${INK}` } };
        if (rIdx % 2 === 1) {
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: `FF${ALT_ROW}` } };
        }
        cell.border = {
          bottom: { style: 'thin', color: { argb: `FF${BORDER}` } },
        };
        if (typeof val === 'number') {
          cell.alignment = { horizontal: 'right', vertical: 'middle' };
          if (typeof orig === 'string' && orig.includes('$')) {
            cell.numFmt = '$#,##0.00';
          } else if (typeof orig === 'string' && orig.includes('%')) {
            cell.numFmt = '0.0%';
          } else {
            cell.numFmt = Number.isInteger(val) ? '#,##0' : '#,##0.00';
          }
        } else {
          cell.alignment = { horizontal: 'left', vertical: 'middle', wrapText: true };
        }
      });

      if (hasCalculatedCol) {
        const formulaStr = table.calculatedColumn!.formulaPattern
          .replace(/^=/, '')
          .replace(/\{r\}/g, String(excelRowNum));
        const calcCell = row.getCell(headers.length);
        calcCell.value = { formula: formulaStr };
        calcCell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: `FF${PURPLE_DEEP}` } };
        calcCell.alignment = { horizontal: 'right', vertical: 'middle' };
        if (table.calculatedColumn!.format === 'currency') calcCell.numFmt = '$#,##0.00';
        else if (table.calculatedColumn!.format === 'percent') calcCell.numFmt = '0.0%';
        else calcCell.numFmt = '#,##0.00';
      }
    });

    // Live Totals Row using Excel SUM / AVERAGE formulas
    const lastDataRow = rows.length + 1;
    if (rows.length > 0 && numericColIndexes.size > 0) {
      const totalRow = ws.addRow([]);
      totalRow.height = 24;
      totalRow.getCell(1).value = 'TOTAL / SUMMARY';
      totalRow.getCell(1).font = { name: 'Calibri', size: 10, bold: true, color: { argb: `FF${EMERALD_DEEP}` } };

      for (let cIdx = 0; cIdx < table.headers.length; cIdx++) {
        const colL = colLetter(cIdx + 1);
        const cell = totalRow.getCell(cIdx + 1);
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: `FF${EMERALD_LIGHT}` } };
        cell.border = {
          top: { style: 'thin', color: { argb: `FF${EMERALD}` } },
          bottom: { style: 'double', color: { argb: `FF${EMERALD_DEEP}` } },
        };
        if (numericColIndexes.has(cIdx)) {
          cell.value = { formula: `SUM(${colL}2:${colL}${lastDataRow})` };
          cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: `FF${EMERALD_DEEP}` } };
          cell.alignment = { horizontal: 'right', vertical: 'middle' };
          cell.numFmt = '#,##0.00';
        }
      }

      const avgRow = ws.addRow([]);
      avgRow.height = 22;
      avgRow.getCell(1).value = 'AVERAGE';
      avgRow.getCell(1).font = { name: 'Calibri', size: 10, bold: true, color: { argb: `FF${PURPLE_DEEP}` } };
      for (let cIdx = 0; cIdx < table.headers.length; cIdx++) {
        const colL = colLetter(cIdx + 1);
        const cell = avgRow.getCell(cIdx + 1);
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: `FF${PURPLE_LIGHT}` } };
        if (numericColIndexes.has(cIdx)) {
          cell.value = { formula: `AVERAGE(${colL}2:${colL}${lastDataRow})` };
          cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: `FF${PURPLE_DEEP}` } };
          cell.alignment = { horizontal: 'right', vertical: 'middle' };
          cell.numFmt = '#,##0.00';
        }
      }
    }

    // Auto-fit column widths nicely
    headers.forEach((h, cIdx) => {
      let maxLen = h.length + 4;
      for (const r of rows.slice(0, 60)) {
        const len = String(r[cIdx] ?? '').length;
        if (len > maxLen) maxLen = len;
      }
      ws.getColumn(cIdx + 1).width = Math.min(Math.max(maxLen + 3, 14), 48);
    });

    // Enable Excel AutoFilter
    if (rows.length > 0) {
      ws.autoFilter = {
        from: { row: 1, column: 1 },
        to: { row: lastDataRow, column: headers.length },
      };
    }

    // Add live cross-sheet reference formulas to Dashboard directory!
    const dirRow = dirStartRow + 1 + tIdx;
    const escapedSheet = `'${sheetName.replace(/'/g, "''")}'`;
    const firstNumColIdx = Array.from(numericColIndexes).sort((a, b) => a - b)[0];

    dash.getCell(dirRow, 2).value = sheetName;
    dash.getCell(dirRow, 2).font = { name: 'Calibri', size: 10, bold: true, color: { argb: `FF${INK}` } };
    dash.getCell(dirRow, 3).value = { formula: `COUNTA(${escapedSheet}!A2:A${Math.max(lastDataRow, 2)})` };
    dash.getCell(dirRow, 3).alignment = { horizontal: 'right' };
    dash.getCell(dirRow, 4).value = headers.length;
    dash.getCell(dirRow, 4).alignment = { horizontal: 'right' };

    if (firstNumColIdx !== undefined && rows.length > 0) {
      const fCol = colLetter(firstNumColIdx + 1);
      dash.getCell(dirRow, 5).value = { formula: `SUM(${escapedSheet}!${fCol}2:${fCol}${lastDataRow})` };
      dash.getCell(dirRow, 5).numFmt = '#,##0.00';
      dash.getCell(dirRow, 5).alignment = { horizontal: 'right' };
      dash.getCell(dirRow, 6).value = { formula: `AVERAGE(${escapedSheet}!${fCol}2:${fCol}${lastDataRow})` };
      dash.getCell(dirRow, 6).numFmt = '#,##0.00';
      dash.getCell(dirRow, 6).alignment = { horizontal: 'right' };
    } else {
      dash.getCell(dirRow, 5).value = '—';
      dash.getCell(dirRow, 5).alignment = { horizontal: 'right' };
      dash.getCell(dirRow, 6).value = '—';
      dash.getCell(dirRow, 6).alignment = { horizontal: 'right' };
    }
    for (let c = 2; c <= 6; c++) {
      dash.getCell(dirRow, c).border = { bottom: { style: 'thin', color: { argb: `FF${BORDER}` } } };
    }
    dash.getRow(dirRow).height = 22;
  });

  // Key Takeaways section on Dashboard
  const notesStart = dirStartRow + tables.length + 3;
  dash.getCell(notesStart, 2).value = 'Document Highlights & Notes';
  dash.getCell(notesStart, 2).font = { name: 'Calibri', size: 12, bold: true, color: { argb: `FF${INK}` } };
  let curRow = notesStart + 1;
  for (const s of (bp.sections || []).slice(0, 6)) {
    dash.mergeCells(curRow, 2, curRow, 6);
    const cell = dash.getCell(curRow, 2);
    cell.value = `${s.heading}: ${(s.bullets?.[0] || s.paragraphs?.[0] || '').slice(0, 220)}`;
    cell.font = { name: 'Calibri', size: 10, color: { argb: `FF${MUTED}` } };
    cell.alignment = { wrapText: true, vertical: 'middle' };
    dash.getRow(curRow).height = 22;
    curRow++;
  }

  const arr = await wb.xlsx.writeBuffer();
  return Buffer.from(arr);
}

async function buildDocxBuffer(bp: StructuredDocumentBlueprint): Promise<Buffer> {
  const {
    AlignmentType,
    BorderStyle,
    Document,
    Footer,
    Header,
    HeadingLevel,
    Packer,
    PageNumber,
    Paragraph,
    ShadingType,
    Table,
    TableCell,
    TableRow,
    TextRun,
    WidthType,
  } = await import('docx');
  const children: (DocxParagraph | DocxTable)[] = [];

  // Kicker
  children.push(
    new Paragraph({
      spacing: { after: 80 },
      children: [
        new TextRun({
          text: 'OMNICREATE AI STUDIO',
          bold: true,
          size: 18,
          color: EMERALD_DEEP,
          font: 'Calibri',
        }),
      ],
    })
  );

  // Title
  children.push(
    new Paragraph({
      heading: HeadingLevel.TITLE,
      spacing: { after: 100 },
      children: [
        new TextRun({
          text: bp.title,
          bold: true,
          size: 52,
          color: INK,
          font: 'Calibri',
        }),
      ],
    })
  );

  if (bp.subtitle) {
    children.push(
      new Paragraph({
        spacing: { after: 140 },
        children: [
          new TextRun({
            text: bp.subtitle,
            italics: true,
            size: 26,
            color: '475569',
            font: 'Calibri',
          }),
        ],
      })
    );
  }

  children.push(
    new Paragraph({
      spacing: { after: 280 },
      border: {
        bottom: { color: EMERALD, size: 18, style: BorderStyle.SINGLE, space: 10 },
      },
      children: [
        new TextRun({
          text: `${bp.author || 'OmniCreate AI'}  ·  ${bp.date}`,
          size: 20,
          color: MUTED,
          font: 'Calibri',
        }),
      ],
    })
  );

  // Executive Summary shaded callout
  if (bp.executiveSummary) {
    children.push(
      new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        rows: [
          new TableRow({
            children: [
              new TableCell({
                shading: { fill: PURPLE_LIGHT, type: ShadingType.CLEAR },
                margins: { top: 180, bottom: 180, left: 220, right: 220 },
                borders: {
                  top: { style: BorderStyle.SINGLE, size: 6, color: 'DDD6FE' },
                  bottom: { style: BorderStyle.SINGLE, size: 6, color: 'DDD6FE' },
                  left: { style: BorderStyle.SINGLE, size: 18, color: PURPLE },
                  right: { style: BorderStyle.SINGLE, size: 6, color: 'DDD6FE' },
                },
                children: [
                  new Paragraph({
                    spacing: { after: 80 },
                    children: [
                      new TextRun({ text: 'Executive Summary', bold: true, size: 22, color: PURPLE_DEEP }),
                    ],
                  }),
                  new Paragraph({
                    children: [new TextRun({ text: bp.executiveSummary, size: 21, color: INK })],
                  }),
                ],
              }),
            ],
          }),
        ],
      })
    );
    children.push(new Paragraph({ spacing: { after: 220 } }));
  }

  // Key Metrics grid table
  if (bp.keyMetrics?.length) {
    children.push(
      new Paragraph({
        heading: HeadingLevel.HEADING_2,
        spacing: { before: 120, after: 120 },
        children: [new TextRun({ text: 'Key Metrics Snapshot', bold: true, color: INK })],
      })
    );
    const metricRow = new TableRow({
      children: bp.keyMetrics.slice(0, 4).map(
        (m) =>
          new TableCell({
            shading: { fill: EMERALD_LIGHT, type: ShadingType.CLEAR },
            margins: { top: 140, bottom: 140, left: 160, right: 160 },
            borders: {
              top: { style: BorderStyle.SINGLE, size: 4, color: 'A7F3D0' },
              bottom: { style: BorderStyle.SINGLE, size: 4, color: 'A7F3D0' },
              left: { style: BorderStyle.SINGLE, size: 4, color: 'A7F3D0' },
              right: { style: BorderStyle.SINGLE, size: 4, color: 'A7F3D0' },
            },
            children: [
              new Paragraph({
                spacing: { after: 40 },
                children: [new TextRun({ text: m.label, size: 17, color: MUTED })],
              }),
              new Paragraph({
                spacing: { after: 20 },
                children: [new TextRun({ text: m.value, bold: true, size: 30, color: EMERALD_DEEP })],
              }),
              ...(m.note
                ? [
                    new Paragraph({
                      children: [new TextRun({ text: m.note, size: 16, color: PURPLE_DEEP })],
                    }),
                  ]
                : []),
            ],
          })
      ),
    });
    children.push(
      new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        rows: [metricRow],
      })
    );
    children.push(new Paragraph({ spacing: { after: 220 } }));
  }

  const makeDocxTable = (t: TableData): DocxTable =>
    new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      rows: [
        new TableRow({
          tableHeader: true,
          children: (t.headers || []).map(
            (h) =>
              new TableCell({
                shading: { fill: EMERALD_DEEP, type: ShadingType.CLEAR },
                margins: { top: 100, bottom: 100, left: 120, right: 120 },
                borders: {
                  top: { style: BorderStyle.SINGLE, size: 4, color: EMERALD_DEEP },
                  bottom: { style: BorderStyle.SINGLE, size: 8, color: EMERALD },
                  left: { style: BorderStyle.NONE },
                  right: { style: BorderStyle.NONE },
                },
                children: [
                  new Paragraph({
                    children: [new TextRun({ text: h, bold: true, color: 'FFFFFF', size: 19 })],
                  }),
                ],
              })
          ),
        }),
        ...(t.rows || []).map(
          (row, rIdx) =>
            new TableRow({
              children: (t.headers || []).map(
                (_, cIdx) =>
                  new TableCell({
                    shading: rIdx % 2 === 1 ? { fill: ALT_ROW, type: ShadingType.CLEAR } : undefined,
                    margins: { top: 80, bottom: 80, left: 120, right: 120 },
                    borders: {
                      top: { style: BorderStyle.NONE },
                      bottom: { style: BorderStyle.SINGLE, size: 4, color: BORDER },
                      left: { style: BorderStyle.NONE },
                      right: { style: BorderStyle.NONE },
                    },
                    children: [
                      new Paragraph({
                        children: [new TextRun({ text: String(row[cIdx] ?? ''), size: 19, color: INK })],
                      }),
                    ],
                  })
              ),
            })
        ),
      ],
    });

  // Sections
  for (const s of bp.sections || []) {
    const level =
      s.level === 1 ? HeadingLevel.HEADING_1 : s.level === 3 ? HeadingLevel.HEADING_3 : HeadingLevel.HEADING_2;
    children.push(
      new Paragraph({
        heading: level,
        spacing: { before: 240, after: 100 },
        children: [new TextRun({ text: s.heading, bold: true, color: s.level === 1 ? EMERALD_DEEP : INK })],
      })
    );
    for (const p of s.paragraphs || []) {
      children.push(
        new Paragraph({
          spacing: { after: 120, line: 300 },
          children: [new TextRun({ text: p, size: 21, color: INK })],
        })
      );
    }
    for (const b of s.bullets || []) {
      children.push(
        new Paragraph({
          bullet: { level: 0 },
          spacing: { after: 60 },
          children: [new TextRun({ text: b, size: 21, color: INK })],
        })
      );
    }
    if (s.callout) {
      children.push(
        new Paragraph({
          spacing: { before: 100, after: 140 },
          shading: { fill: EMERALD_LIGHT, type: ShadingType.CLEAR },
          indent: { left: 220, right: 220 },
          children: [
            new TextRun({ text: 'Takeaway: ', bold: true, color: EMERALD_DEEP, size: 20 }),
            new TextRun({ text: s.callout, color: '065F46', size: 20 }),
          ],
        })
      );
    }
    if (s.table?.headers?.length) {
      children.push(makeDocxTable(s.table));
      children.push(new Paragraph({ spacing: { after: 140 } }));
    }
  }

  // Standalone tables
  if (bp.tables?.length && !(bp.sections || []).some((s) => s.table)) {
    for (const t of bp.tables) {
      children.push(
        new Paragraph({
          heading: HeadingLevel.HEADING_2,
          spacing: { before: 220, after: 100 },
          children: [new TextRun({ text: t.name, bold: true, color: INK })],
        })
      );
      children.push(makeDocxTable(t));
      children.push(new Paragraph({ spacing: { after: 160 } }));
    }
  }

  const doc = new Document({
    creator: 'OmniCreate AI',
    title: bp.title,
    description: bp.subtitle,
    sections: [
      {
        headers: {
          default: new Header({
            children: [
              new Paragraph({
                alignment: AlignmentType.RIGHT,
                children: [
                  new TextRun({ text: `${bp.title}  ·  OmniCreate AI`, size: 16, color: MUTED }),
                ],
              }),
            ],
          }),
        },
        footers: {
          default: new Footer({
            children: [
              new Paragraph({
                alignment: AlignmentType.RIGHT,
                children: [
                  new TextRun({ text: 'Page ', size: 16, color: MUTED }),
                  new TextRun({ children: [PageNumber.CURRENT], size: 16, color: MUTED }),
                  new TextRun({ text: ' of ', size: 16, color: MUTED }),
                  new TextRun({ children: [PageNumber.TOTAL_PAGES], size: 16, color: MUTED }),
                ],
              }),
            ],
          }),
        },
        children,
      },
    ],
  });

  return await Packer.toBuffer(doc);
}

async function buildPptxBuffer(bp: StructuredDocumentBlueprint): Promise<Buffer> {
  const pptxMod = await import('pptxgenjs');
  const PptxGenJSCtor = ((pptxMod as { default?: unknown }).default ?? pptxMod) as unknown as typeof PptxGenJS;
  const pptx = new PptxGenJSCtor();
  pptx.layout = 'LAYOUT_WIDE'; // 13.33 x 7.5 in
  pptx.author = 'OmniCreate AI';
  pptx.title = bp.title;
  pptx.subject = bp.subtitle;

  const slides: SlideSpec[] = bp.slides?.length
    ? bp.slides
    : [
        { layout: 'title', title: bp.title, subtitle: bp.subtitle },
        ...(bp.keyMetrics?.length
          ? [
              {
                layout: 'metrics' as const,
                title: 'Key Metrics Overview',
                metrics: bp.keyMetrics.map((m) => ({ label: m.label, value: m.value, delta: m.note })),
              },
            ]
          : []),
        ...(bp.sections || []).map((s) => ({
          layout: 'bullets' as const,
          title: s.heading,
          bullets: s.bullets?.length ? s.bullets : s.paragraphs || [],
        })),
        { layout: 'closing', title: 'Summary & Next Steps', bullets: [bp.executiveSummary] },
      ];

  const addBrandChrome = (slide: PptxGenJS.Slide, slideNum: number, total: number) => {
    slide.addShape(pptx.ShapeType.rect, { x: 0, y: 0, w: 8.5, h: 0.08, fill: { color: EMERALD } });
    slide.addShape(pptx.ShapeType.rect, { x: 8.5, y: 0, w: 4.83, h: 0.08, fill: { color: PURPLE } });
    slide.addText('OmniCreate AI', {
      x: 0.65,
      y: 7.02,
      w: 3,
      h: 0.3,
      fontSize: 9,
      color: MUTED,
      fontFace: 'Calibri',
    });
    slide.addText(`${slideNum} / ${total}`, {
      x: 11.4,
      y: 7.02,
      w: 1.3,
      h: 0.3,
      align: 'right',
      fontSize: 9,
      color: MUTED,
      fontFace: 'Calibri',
    });
  };

  slides.forEach((spec, idx) => {
    const slide = pptx.addSlide();
    const isCover = spec.layout === 'title' || idx === 0;

    if (isCover) {
      slide.background = { color: INK };
      slide.addShape(pptx.ShapeType.rect, { x: 0, y: 0, w: 13.33, h: 0.14, fill: { color: EMERALD } });
      slide.addShape(pptx.ShapeType.rect, { x: 9.8, y: -0.5, w: 4.2, h: 8.5, fill: { color: '1F2233' }, rotate: 8 });
      slide.addShape(pptx.ShapeType.rect, { x: 0.85, y: 1.85, w: 1.1, h: 0.08, fill: { color: EMERALD } });
      slide.addShape(pptx.ShapeType.rect, { x: 2.05, y: 1.85, w: 0.55, h: 0.08, fill: { color: PURPLE } });

      slide.addText(spec.title || bp.title, {
        x: 0.85,
        y: 2.2,
        w: 9.6,
        h: 1.9,
        fontSize: 40,
        bold: true,
        color: 'FFFFFF',
        fontFace: 'Calibri',
        valign: 'top',
      });
      slide.addText(spec.subtitle || bp.subtitle || 'Generated Presentation Deck', {
        x: 0.85,
        y: 4.25,
        w: 8.8,
        h: 0.9,
        fontSize: 18,
        color: 'CBD5E1',
        fontFace: 'Calibri',
      });
      slide.addText(`${bp.author || 'OmniCreate AI'}  ·  ${bp.date}`, {
        x: 0.85,
        y: 6.2,
        w: 6,
        h: 0.4,
        fontSize: 12,
        color: EMERALD,
        fontFace: 'Calibri',
      });
    } else {
      slide.background = { color: 'FAFAFC' };
      addBrandChrome(slide, idx + 1, slides.length);

      slide.addText(spec.title, {
        x: 0.65,
        y: 0.45,
        w: 11.9,
        h: 0.75,
        fontSize: 28,
        bold: true,
        color: INK,
        fontFace: 'Calibri',
      });
      if (spec.subtitle) {
        slide.addText(spec.subtitle, {
          x: 0.65,
          y: 1.15,
          w: 11.5,
          h: 0.4,
          fontSize: 13.5,
          color: MUTED,
          fontFace: 'Calibri',
        });
      }

      if (spec.layout === 'metrics' && spec.metrics?.length) {
        const items = spec.metrics.slice(0, 4);
        const cardW = (12.0 - 0.3 * (items.length - 1)) / items.length;
        items.forEach((m, mi) => {
          const x = 0.65 + mi * (cardW + 0.3);
          slide.addShape(pptx.ShapeType.roundRect, {
            x,
            y: 2.0,
            w: cardW,
            h: 2.7,
            rectRadius: 0.14,
            fill: { color: mi % 2 === 0 ? EMERALD_LIGHT : PURPLE_LIGHT },
            line: { color: mi % 2 === 0 ? 'A7F3D0' : 'DDD6FE', width: 1 },
          });
          slide.addText(m.label, {
            x: x + 0.25,
            y: 2.35,
            w: cardW - 0.5,
            h: 0.5,
            fontSize: 13,
            bold: true,
            color: MUTED,
          });
          slide.addText(m.value, {
            x: x + 0.25,
            y: 2.95,
            w: cardW - 0.5,
            h: 0.9,
            fontSize: 32,
            bold: true,
            color: mi % 2 === 0 ? EMERALD_DEEP : PURPLE_DEEP,
          });
          if (m.delta) {
            slide.addText(m.delta, {
              x: x + 0.25,
              y: 3.95,
              w: cardW - 0.5,
              h: 0.4,
              fontSize: 12,
              color: INK,
            });
          }
        });
      } else if (spec.layout === 'two-column') {
        const left = (spec.bullets || []).map((t) => ({ text: t, options: { bullet: true, breakLine: true } }));
        const right = (spec.rightBullets || []).map((t) => ({ text: t, options: { bullet: true, breakLine: true } }));
        slide.addShape(pptx.ShapeType.roundRect, {
          x: 0.65, y: 1.75, w: 5.8, h: 4.8, rectRadius: 0.12, fill: { color: 'FFFFFF' }, line: { color: BORDER, width: 1 },
        });
        slide.addText(left, { x: 0.95, y: 2.05, w: 5.2, h: 4.2, fontSize: 15, color: INK, valign: 'top', paraSpaceAfter: 10 });

        slide.addShape(pptx.ShapeType.roundRect, {
          x: 6.85, y: 1.75, w: 5.8, h: 4.8, rectRadius: 0.12, fill: { color: 'FFFFFF' }, line: { color: BORDER, width: 1 },
        });
        slide.addText(right, { x: 7.15, y: 2.05, w: 5.2, h: 4.2, fontSize: 15, color: INK, valign: 'top', paraSpaceAfter: 10 });
      } else if (spec.layout === 'table' && spec.table?.headers?.length) {
        const tblRows: PptxGenJS.TableRow[] = [
          spec.table.headers.map((h) => ({
            text: h,
            options: { bold: true, color: 'FFFFFF', fill: { color: EMERALD_DEEP }, fontSize: 11.5 },
          })),
          ...(spec.table.rows || []).slice(0, 12).map((row, ri) =>
            spec.table!.headers.map((_, ci) => ({
              text: String(row[ci] ?? ''),
              options: {
                color: INK,
                fill: { color: ri % 2 === 1 ? ALT_ROW : 'FFFFFF' },
                fontSize: 10.5,
              },
            }))
          ),
        ];
        slide.addTable(tblRows, {
          x: 0.65,
          y: 1.75,
          w: 12.0,
          border: { pt: 0.5, color: BORDER },
          margin: 0.08,
        });
      } else if (spec.layout === 'chart' && spec.chart?.labels?.length && spec.chart?.values?.length) {
        const chartType =
          spec.chart.type === 'line'
            ? pptx.ChartType.line
            : spec.chart.type === 'pie'
              ? pptx.ChartType.pie
              : pptx.ChartType.bar;
        slide.addChart(
          chartType,
          [
            {
              name: spec.chart.seriesName || 'Value',
              labels: spec.chart.labels,
              values: spec.chart.values,
            },
          ],
          {
            x: 0.8,
            y: 1.75,
            w: 11.7,
            h: 4.85,
            showTitle: true,
            title: spec.chart.title,
            chartColors: [EMERALD, PURPLE, '059669', '7C3AED', '34D399', 'A78BFA'],
            showLegend: spec.chart.type === 'pie',
          }
        );
      } else {
        slide.addShape(pptx.ShapeType.roundRect, {
          x: 0.65, y: 1.75, w: 12.0, h: 4.85, rectRadius: 0.14, fill: { color: 'FFFFFF' }, line: { color: BORDER, width: 1 },
        });
        const items = (spec.bullets || []).map((b) => ({ text: b, options: { bullet: true, breakLine: true } }));
        slide.addText(items.length ? items : [{ text: bp.executiveSummary || 'Content summary' }], {
          x: 1.05,
          y: 2.1,
          w: 11.2,
          h: 4.2,
          fontSize: 16.5,
          color: INK,
          valign: 'top',
          paraSpaceAfter: 12,
        });
      }
    }

    if (spec.speakerNotes) {
      slide.addNotes(spec.speakerNotes);
    }
  });

  const out = await pptx.write({ outputType: 'nodebuffer' });
  return Buffer.from(out as ArrayBuffer);
}

async function buildPdfBuffer(bp: StructuredDocumentBlueprint): Promise<Buffer> {
  const pdfMod = await import('pdfkit');
  const PDFDocument = ((pdfMod as { default?: unknown }).default ?? pdfMod) as typeof pdfMod.default;
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      margin: 50,
      bufferPages: true,
      info: {
        Title: bp.title,
        Author: bp.author || 'OmniCreate AI',
        Subject: bp.subtitle || 'AI Generated Report',
      },
    });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const pageW = doc.page.width - 100;

    // Header accent bar
    doc.rect(0, 0, doc.page.width * 0.62, 7).fill(`#${EMERALD}`);
    doc.rect(doc.page.width * 0.62, 0, doc.page.width * 0.38, 7).fill(`#${PURPLE}`);

    doc.fontSize(9.5).fillColor(`#${EMERALD_DEEP}`).font('Helvetica-Bold').text('OMNICREATE AI STUDIO REPORT', 50, 46);
    doc.moveDown(0.5);
    doc.fontSize(24).fillColor(`#${INK}`).font('Helvetica-Bold').text(bp.title, { width: pageW });
    if (bp.subtitle) {
      doc.moveDown(0.25);
      doc.fontSize(12).fillColor('#475569').font('Helvetica').text(bp.subtitle, { width: pageW });
    }
    doc.moveDown(0.35);
    doc.fontSize(9.5).fillColor(`#${MUTED}`).font('Helvetica').text(`${bp.author || 'OmniCreate AI'}  ·  ${bp.date}`);

    // Divider line
    const lineY = doc.y + 10;
    doc.moveTo(50, lineY).lineTo(50 + pageW, lineY).strokeColor(`#${BORDER}`).lineWidth(1).stroke();
    doc.y = lineY + 18;

    // Executive Summary card
    if (bp.executiveSummary) {
      const boxY = doc.y;
      const textHeight = doc.font('Helvetica').fontSize(10).heightOfString(bp.executiveSummary, { width: pageW - 28 });
      const boxH = textHeight + 38;
      doc.roundedRect(50, boxY, pageW, boxH, 8).fillAndStroke(`#${PURPLE_LIGHT}`, '#DDD6FE');
      doc.font('Helvetica-Bold').fontSize(10).fillColor(`#${PURPLE_DEEP}`).text('Executive Summary', 64, boxY + 12);
      doc.font('Helvetica').fontSize(10).fillColor(`#${INK}`).text(bp.executiveSummary, 64, boxY + 28, { width: pageW - 28 });
      doc.y = boxY + boxH + 18;
    }

    // Key metrics row
    if (bp.keyMetrics?.length) {
      const items = bp.keyMetrics.slice(0, 4);
      const gap = 10;
      const cardW = (pageW - gap * (items.length - 1)) / items.length;
      const mY = doc.y;
      if (mY > doc.page.height - 130) {
        doc.addPage();
      }
      const startY = doc.y;
      items.forEach((m, i) => {
        const x = 50 + i * (cardW + gap);
        doc.roundedRect(x, startY, cardW, 58, 6).fillAndStroke(`#${EMERALD_LIGHT}`, '#A7F3D0');
        doc.font('Helvetica').fontSize(8).fillColor(`#${MUTED}`).text(m.label, x + 8, startY + 9, { width: cardW - 16, lineBreak: false, ellipsis: true });
        doc.font('Helvetica-Bold').fontSize(14).fillColor(`#${EMERALD_DEEP}`).text(m.value, x + 8, startY + 23, { width: cardW - 16, lineBreak: false, ellipsis: true });
        if (m.note) {
          doc.font('Helvetica').fontSize(7.5).fillColor(`#${PURPLE_DEEP}`).text(m.note, x + 8, startY + 42, { width: cardW - 16, lineBreak: false, ellipsis: true });
        }
      });
      doc.y = startY + 74;
    }

    const drawPdfTable = (t: TableData) => {
      if (!t.headers?.length) return;
      const colW = pageW / t.headers.length;
      const checkPage = (h: number) => {
        if (doc.y + h > doc.page.height - 65) doc.addPage();
      };
      if (t.name) {
        checkPage(24);
        doc.font('Helvetica-Bold').fontSize(11).fillColor(`#${INK}`).text(t.name, 50, doc.y);
        doc.moveDown(0.3);
      }
      checkPage(26);
      const hy = doc.y;
      doc.rect(50, hy, pageW, 22).fill(`#${EMERALD_DEEP}`);
      t.headers.forEach((h, i) => {
        doc.font('Helvetica-Bold').fontSize(8.5).fillColor('#FFFFFF').text(h, 50 + i * colW + 5, hy + 6, {
          width: colW - 10,
          lineBreak: false,
          ellipsis: true,
        });
      });
      doc.y = hy + 22;

      for (const [rIdx, row] of (t.rows || []).slice(0, 80).entries()) {
        checkPage(22);
        const ry = doc.y;
        if (rIdx % 2 === 1) {
          doc.rect(50, ry, pageW, 20).fill(`#${ALT_ROW}`);
        }
        t.headers.forEach((_, ci) => {
          doc.font('Helvetica').fontSize(8.5).fillColor(`#${INK}`).text(String(row[ci] ?? ''), 50 + ci * colW + 5, ry + 5, {
            width: colW - 10,
            lineBreak: false,
            ellipsis: true,
          });
        });
        doc.moveTo(50, ry + 20).lineTo(50 + pageW, ry + 20).strokeColor(`#${BORDER}`).lineWidth(0.5).stroke();
        doc.y = ry + 20;
      }
      doc.moveDown(0.8);
    };

    for (const s of bp.sections || []) {
      if (doc.y > doc.page.height - 110) doc.addPage();
      doc.font('Helvetica-Bold').fontSize(s.level === 1 ? 15 : 13).fillColor(s.level === 1 ? `#${EMERALD_DEEP}` : `#${INK}`).text(s.heading, 50, doc.y);
      doc.moveDown(0.35);

      for (const p of s.paragraphs || []) {
        doc.font('Helvetica').fontSize(10).fillColor(`#${INK}`).text(p, 50, doc.y, { width: pageW, lineGap: 2.5 });
        doc.moveDown(0.45);
      }
      for (const b of s.bullets || []) {
        if (doc.y > doc.page.height - 70) doc.addPage();
        doc.font('Helvetica').fontSize(10).fillColor(`#${INK}`).text(`•  ${b}`, 58, doc.y, { width: pageW - 12, lineGap: 2 });
        doc.moveDown(0.25);
      }
      if (s.callout) {
        doc.moveDown(0.2);
        const cy = doc.y;
        const ch = doc.font('Helvetica').fontSize(9.5).heightOfString(s.callout, { width: pageW - 24 }) + 18;
        doc.roundedRect(50, cy, pageW, ch, 5).fillAndStroke(`#${EMERALD_LIGHT}`, '#A7F3D0');
        doc.font('Helvetica-Bold').fontSize(9.5).fillColor(`#${EMERALD_DEEP}`).text(`Takeaway: ${s.callout}`, 62, cy + 9, { width: pageW - 24 });
        doc.y = cy + ch + 10;
      }
      if (s.table?.headers?.length) {
        doc.moveDown(0.3);
        drawPdfTable(s.table);
      }
      doc.moveDown(0.6);
    }

    if (bp.tables?.length && !(bp.sections || []).some((s) => s.table)) {
      for (const t of bp.tables) {
        drawPdfTable(t);
      }
    }

    // Add page footers
    const range = doc.bufferedPageRange();
    for (let i = 0; i < range.count; i++) {
      doc.switchToPage(range.start + i);
      doc.font('Helvetica').fontSize(8.5).fillColor(`#${MUTED}`).text(
        `OmniCreate AI  ·  ${bp.title.slice(0, 48)}  ·  Page ${i + 1} of ${range.count}`,
        50,
        doc.page.height - 34,
        { width: pageW, align: 'center', lineBreak: false }
      );
    }

    doc.end();
  });
}

export async function generateOutputArtifact(
  format: ConcreteOutputFormat,
  bp: StructuredDocumentBlueprint
): Promise<GeneratedFileArtifact> {
  const previewMarkdown = buildMarkdownFromBlueprint(bp);

  switch (format) {
    case 'pdf': {
      const buffer = await buildPdfBuffer(bp);
      return {
        buffer,
        mimeType: 'application/pdf',
        extension: 'pdf',
        fileName: slugifyFileName(bp.title, 'pdf'),
        previewMarkdown,
      };
    }
    case 'docx': {
      const buffer = await buildDocxBuffer(bp);
      return {
        buffer,
        mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        extension: 'docx',
        fileName: slugifyFileName(bp.title, 'docx'),
        previewMarkdown,
      };
    }
    case 'xlsx': {
      const buffer = await buildExcelBuffer(bp);
      return {
        buffer,
        mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        extension: 'xlsx',
        fileName: slugifyFileName(bp.title, 'xlsx'),
        previewMarkdown,
      };
    }
    case 'pptx': {
      const buffer = await buildPptxBuffer(bp);
      return {
        buffer,
        mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        extension: 'pptx',
        fileName: slugifyFileName(bp.title, 'pptx'),
        previewMarkdown,
      };
    }
    case 'csv': {
      const buffer = buildCsvBuffer(bp);
      return {
        buffer,
        mimeType: 'text/csv; charset=utf-8',
        extension: 'csv',
        fileName: slugifyFileName(bp.title, 'csv'),
        previewMarkdown,
        previewText: buffer.toString('utf8').replace(/^\uFEFF/, ''),
      };
    }
    case 'md': {
      const md = previewMarkdown;
      return {
        buffer: Buffer.from(md, 'utf8'),
        mimeType: 'text/markdown; charset=utf-8',
        extension: 'md',
        fileName: slugifyFileName(bp.title, 'md'),
        previewMarkdown: md,
        previewText: md,
      };
    }
    case 'txt': {
      const txt = (bp.rawText && bp.rawText.trim()) || previewMarkdown.replace(/^#{1,6}\s*/gm, '').replace(/\*\*/g, '');
      return {
        buffer: Buffer.from(txt, 'utf8'),
        mimeType: 'text/plain; charset=utf-8',
        extension: 'txt',
        fileName: slugifyFileName(bp.title, 'txt'),
        previewMarkdown,
        previewText: txt,
      };
    }
    case 'json': {
      let jsonStr = bp.jsonPayload?.trim();
      if (jsonStr) {
        try {
          jsonStr = JSON.stringify(JSON.parse(jsonStr), null, 2);
        } catch {
          jsonStr = JSON.stringify(bp, null, 2);
        }
      } else {
        jsonStr = JSON.stringify(
          {
            title: bp.title,
            subtitle: bp.subtitle,
            date: bp.date,
            executiveSummary: bp.executiveSummary,
            keyMetrics: bp.keyMetrics,
            sections: bp.sections,
            tables: bp.tables,
          },
          null,
          2
        );
      }
      return {
        buffer: Buffer.from(jsonStr, 'utf8'),
        mimeType: 'application/json; charset=utf-8',
        extension: 'json',
        fileName: slugifyFileName(bp.title, 'json'),
        previewMarkdown,
        previewText: jsonStr,
      };
    }
    case 'xml': {
      const xml = buildXmlString(bp);
      return {
        buffer: Buffer.from(xml, 'utf8'),
        mimeType: 'application/xml; charset=utf-8',
        extension: 'xml',
        fileName: slugifyFileName(bp.title, 'xml'),
        previewMarkdown,
        previewText: xml,
      };
    }
    case 'html': {
      const html = buildHtmlDocument(bp);
      return {
        buffer: Buffer.from(html, 'utf8'),
        mimeType: 'text/html; charset=utf-8',
        extension: 'html',
        fileName: slugifyFileName(bp.title, 'html'),
        previewMarkdown,
        previewText: html,
      };
    }
    case 'svg': {
      const svg = sanitizeSvgMarkup(bp.svgMarkup || '', bp.title);
      return {
        buffer: Buffer.from(svg, 'utf8'),
        mimeType: 'image/svg+xml; charset=utf-8',
        extension: 'svg',
        fileName: slugifyFileName(bp.title, 'svg'),
        previewMarkdown,
        previewSvg: svg,
        previewText: svg,
      };
    }
  }
}
