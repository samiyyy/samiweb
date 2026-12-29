import { GoogleGenAI } from '@google/genai';
import type { ExtractedFilePayload } from './extractors.ts';
import type { ConcreteOutputFormat, OutputFormat, StructuredDocumentBlueprint } from './types.ts';

const GEMINI_MODEL = 'gemini-helium';
const MAX_INLINE_TEXT_BUDGET = 120_000;

function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured in the server environment. Please configure it in Settings > Secrets.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

export function detectOutputFormat(requested: OutputFormat, prompt: string): ConcreteOutputFormat {
  if (requested && requested !== 'auto') return requested;
  const p = prompt.toLowerCase();
  if (/\b(excel|xlsx|xls|spreadsheet|workbook|formula|pivot|sheet)\b/.test(p)) return 'xlsx';
  if (/\b(powerpoint|pptx|ppt|slide|slides|presentation|pitch deck|deck)\b/.test(p)) return 'pptx';
  if (/\b(word|docx|doc file|word report|editable word|memo)\b/.test(p)) return 'docx';
  if (/\b(pdf|pdf report|whitepaper|printable report)\b/.test(p)) return 'pdf';
  if (/\b(csv|comma separated|flat table)\b/.test(p)) return 'csv';
  if (/\b(json|api schema|structured json)\b/.test(p)) return 'json';
  if (/\b(xml|soap|sitemap)\b/.test(p)) return 'xml';
  if (/\b(html|web page|landing page|webpage)\b/.test(p)) return 'html';
  if (/\b(svg|diagram|infographic|vector|chart image|visual|flowchart|image|poster)\b/.test(p)) return 'svg';
  if (/\b(markdown|\.md|readme)\b/.test(p)) return 'md';
  if (/\b(plain text|\.txt|text file|transcript)\b/.test(p)) return 'txt';
  return 'pdf';
}

const BLUEPRINT_SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string', description: 'Clear, concise document title' },
    subtitle: { type: 'string', description: 'Short descriptive subtitle' },
    author: { type: 'string', description: 'Document author or OmniCreate AI' },
    executiveSummary: { type: 'string', description: 'Accurate executive summary grounded in the uploaded files' },
    keyMetrics: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          label: { type: 'string' },
          value: { type: 'string' },
          note: { type: 'string' },
        },
        required: ['label', 'value'],
      },
    },
    sections: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          heading: { type: 'string' },
          level: { type: 'integer' },
          paragraphs: { type: 'array', items: { type: 'string' } },
          bullets: { type: 'array', items: { type: 'string' } },
          callout: { type: 'string' },
        },
        required: ['heading', 'level', 'paragraphs', 'bullets'],
      },
    },
    tables: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          headers: { type: 'array', items: { type: 'string' } },
          rows: {
            type: 'array',
            items: {
              type: 'array',
              items: { type: 'string' },
            },
          },
          calculatedColumnHeader: { type: 'string' },
          calculatedColumnFormula: {
            type: 'string',
            description: 'Optional Excel formula pattern using {r} for row index, e.g. =B{r}*C{r}',
          },
        },
        required: ['name', 'headers', 'rows'],
      },
    },
    slides: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          layout: {
            type: 'string',
            description: 'One of: title, bullets, two-column, metrics, table, chart, closing',
          },
          title: { type: 'string' },
          subtitle: { type: 'string' },
          bullets: { type: 'array', items: { type: 'string' } },
          rightBullets: { type: 'array', items: { type: 'string' } },
          speakerNotes: { type: 'string' },
        },
        required: ['layout', 'title'],
      },
    },
    chartData: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          labels: { type: 'array', items: { type: 'string' } },
          seriesName: { type: 'string' },
          values: { type: 'array', items: { type: 'number' } },
        },
        required: ['title', 'labels', 'seriesName', 'values'],
      },
    },
    rawText: { type: 'string', description: 'Clean plain-text representation if txt format requested' },
    jsonPayload: { type: 'string', description: 'Stringified valid JSON payload when json format requested' },
    xmlPayload: { type: 'string', description: 'Valid XML string when xml format requested' },
    svgMarkup: { type: 'string', description: 'Complete valid <svg>...</svg> infographic or diagram markup when svg format requested' },
  },
  required: ['title', 'subtitle', 'executiveSummary', 'keyMetrics', 'sections', 'tables'],
};

async function condenseOversizedText(
  ai: GoogleGenAI,
  fileName: string,
  text: string,
  userPrompt: string
): Promise<string> {
  const chunkSize = 35_000;
  const maxChunks = 6;
  const chunks: string[] = [];
  for (let i = 0; i < text.length && chunks.length < maxChunks; i += chunkSize) {
    chunks.push(text.slice(i, i + chunkSize));
  }

  const summaries: string[] = [];
  for (let i = 0; i < chunks.length; i++) {
    const res = await ai.interactions.create({
      model: GEMINI_MODEL,
      system_instruction:
        'Extract every concrete fact, table row, figure, date, entity, and key point relevant to the user request. Preserve exact numbers and labels. Output concise structured notes.',
      input: `File: ${fileName} (Part ${i + 1} of ${chunks.length})\nUser Goal: ${userPrompt}\n\nContent:\n${chunks[i]}`,
      store: false,
    });
    if (res.output_text) {
      summaries.push(`--- Part ${i + 1} ---\n${res.output_text}`);
    }
  }
  return `[Synthesized across ${chunks.length} sections of ${fileName}]\n${summaries.join('\n\n')}`;
}

export async function generateDocumentBlueprint(opts: {
  prompt: string;
  targetFormat: ConcreteOutputFormat;
  extractedFiles: ExtractedFilePayload[];
  onProgress?: (stage: string, message: string) => void;
}): Promise<StructuredDocumentBlueprint> {
  const { prompt, targetFormat, extractedFiles, onProgress } = opts;
  const ai = getAiClient();

  onProgress?.('preparing', `Preparing ${extractedFiles.length} source file${extractedFiles.length === 1 ? '' : 's'} for analysis…`);

  // Build multimodal input blocks with smart context budgeting (chunking oversized text files)
  const contentBlocks: Array<
    | { type: 'text'; text: string }
    | { type: 'image'; mime_type: string; data: string }
    | { type: 'document'; mime_type: string; data: string }
  > = [];

  const totalTextLen = extractedFiles.reduce((acc, f) => acc + f.textContent.length, 0);
  const perFileBudget =
    extractedFiles.length > 0
      ? Math.max(8000, Math.floor(MAX_INLINE_TEXT_BUDGET / extractedFiles.length))
      : MAX_INLINE_TEXT_BUDGET;

  for (let i = 0; i < extractedFiles.length; i++) {
    const f = extractedFiles[i];
    if (f.inlinePart) {
      contentBlocks.push(f.inlinePart);
    }

    let fileText = f.textContent;
    if (totalTextLen > MAX_INLINE_TEXT_BUDGET && fileText.length > perFileBudget && !f.inlinePart) {
      onProgress?.('chunking', `Processing large file "${f.fileName}" in batches…`);
      try {
        fileText = await condenseOversizedText(ai, f.fileName, fileText, prompt);
      } catch {
        fileText = fileText.slice(0, perFileBudget) + '\n[Additional text omitted due to quota error]';
      }
    }

    contentBlocks.push({
      type: 'text',
      text: `=== SOURCE FILE ${i + 1}: ${f.fileName} (${f.extension.toUpperCase()}) ===\n${fileText}`,
    });
  }

  onProgress?.('generating', `Drafting structured ${targetFormat.toUpperCase()} blueprint with OmniCreate AI…`);

  const formatGuidance: Record<ConcreteOutputFormat, string> = {
    pdf: 'Design a polished executive PDF report with rich sections, clear headings, bullet takeaways, key metrics, and clean structured tables.',
    docx: 'Design a professionally formatted Microsoft Word report with logical heading levels, prose paragraphs, callout takeaways, and accurate tables.',
    xlsx: 'Prioritize rich, accurate structured tables with REAL numeric values (use pure numbers or clean numeric strings like "$1,250.00" / "18.5%" so Excel formats and SUM/AVERAGE formulas calculate cleanly). Provide meaningful tables and optional calculatedColumnFormula using Excel syntax with {r} row placeholders.',
    pptx: 'Produce 6 to 10 crisp widescreen slides covering title, executive metrics, key findings, two-column comparisons, tables/charts (fill chartData), and closing next steps. Include concise presenter speakerNotes for every slide.',
    csv: 'Put all primary structured records cleanly into tables[0] with consistent headers and clean rows.',
    md: 'Produce richly structured sections, bullets, callouts, and Markdown-friendly tables.',
    txt: 'Produce clear, readable prose and structured lists in rawText as well as sections.',
    json: 'Produce a clean, valid, deeply accurate JSON string in jsonPayload reflecting all requested data structures from the source files.',
    xml: 'Produce valid, well-formed, properly escaped XML in xmlPayload capturing the full requested content.',
    html: 'Produce structured sections, metrics, and tables for a standalone printable HTML page.',
    svg: 'Create a stunning, clean, crisp, self-contained <svg viewBox="0 0 1200 675" width="1200" height="675" xmlns="http://www.w3.org/2000/svg">...</svg> vector infographic, diagram, or visual layout using Emerald Green (#10B981, #047857), Modern Purple (#8B5CF6, #6D28D9), crisp white cards (#FFFFFF), off-white canvas (#FAFAFC), and dark ink (#171923). No scripts or external URLs. Include clear labels, data bars/icons, and balanced whitespace.',
  };

  const systemInstruction = `You are OmniCreate AI, an enterprise-grade document and content automation engine.
Your job is to accurately transform the user's uploaded source files (and/or natural-language instructions) into a complete, strictly grounded structured document blueprint for output format: ${targetFormat.toUpperCase()}.

Core Rules:
1. Ground EVERY fact, number, date, table row, and quote faithfully in the uploaded source files when provided. Never fabricate metrics if source files contain real ones.
2. If no source files were provided, generate a thorough, realistic, immediately useful document answering the user's request.
3. Preserve tables with clean columns and consistent row lengths.
4. For numeric columns in Excel/CSV/Charts, keep numbers consistent and parseable.
5. Format-specific instruction: ${formatGuidance[targetFormat]}
6. Return valid JSON strictly conforming to the schema.`;

  contentBlocks.push({
    type: 'text',
    text: `USER INSTRUCTION:\n${prompt}\n\nREQUESTED OUTPUT FORMAT: ${targetFormat.toUpperCase()}\n\nGenerate the complete structured blueprint now.`,
  });

  const interaction = await ai.interactions.create({
    model: GEMINI_MODEL,
    system_instruction: systemInstruction,
    input: contentBlocks,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: BLUEPRINT_SCHEMA,
    },
    store: false,
  });

  const rawJson = interaction.output_text?.trim();
  if (!rawJson) {
    throw new Error('The AI engine returned an empty response. Please try refining your prompt.');
  }

  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(rawJson) as Record<string, unknown>;
  } catch {
    throw new Error('Could not parse structured AI response. Please try regenerating.');
  }

  const normalizeTables = (input: unknown) => {
    if (!Array.isArray(input)) return [];
    return input.map((t: Record<string, unknown>, idx) => {
      const headers = Array.isArray(t.headers) ? t.headers.map(String) : [];
      const rawRows = Array.isArray(t.rows) ? t.rows : [];
      const rows = rawRows.map((r) => {
        if (!Array.isArray(r)) return [];
        return r.map((cell) => {
          if (typeof cell === 'number' || typeof cell === 'boolean' || cell === null) return cell;
          return String(cell ?? '');
        });
      });
      const calcHeader = typeof t.calculatedColumnHeader === 'string' && t.calculatedColumnHeader.trim()
        ? t.calculatedColumnHeader.trim()
        : undefined;
      const calcFormula = typeof t.calculatedColumnFormula === 'string' && t.calculatedColumnFormula.trim()
        ? t.calculatedColumnFormula.trim()
        : undefined;

      return {
        name: String(t.name || `Table ${idx + 1}`),
        headers,
        rows,
        ...(calcHeader && calcFormula
          ? { calculatedColumn: { header: calcHeader, formulaPattern: calcFormula } }
          : {}),
      };
    });
  };

  const tables = normalizeTables(parsed.tables);
  const sections = Array.isArray(parsed.sections)
    ? parsed.sections.map((s: Record<string, unknown>) => ({
        heading: String(s.heading || 'Section'),
        level: (s.level === 1 || s.level === 3 ? s.level : 2) as 1 | 2 | 3,
        paragraphs: Array.isArray(s.paragraphs) ? s.paragraphs.map(String) : [],
        bullets: Array.isArray(s.bullets) ? s.bullets.map(String) : [],
        callout: typeof s.callout === 'string' && s.callout.trim() ? s.callout.trim() : undefined,
      }))
    : [];

  const keyMetrics = Array.isArray(parsed.keyMetrics)
    ? parsed.keyMetrics.map((m: Record<string, unknown>) => ({
        label: String(m.label || 'Metric'),
        value: String(m.value ?? '—'),
        note: typeof m.note === 'string' && m.note.trim() ? m.note.trim() : undefined,
      }))
    : [];

  const chartData = Array.isArray(parsed.chartData)
    ? parsed.chartData
        .map((c: Record<string, unknown>) => ({
          title: String(c.title || 'Data Chart'),
          labels: Array.isArray(c.labels) ? c.labels.map(String) : [],
          seriesName: String(c.seriesName || 'Value'),
          values: Array.isArray(c.values) ? c.values.map((v) => Number(v) || 0) : [],
        }))
        .filter((c) => c.labels.length > 0 && c.values.length > 0)
    : [];

  // Auto-derive chartData from the first numeric table if AI omitted it
  if (chartData.length === 0 && tables.length > 0 && tables[0].rows.length >= 2 && tables[0].headers.length >= 2) {
    const t = tables[0];
    const numCol = t.headers.findIndex((_, ci) => {
      if (ci === 0) return false;
      const numericHits = t.rows.filter((r) => {
        const cleaned = String(r[ci] ?? '').replace(/[$,%\s,]/g, '');
        return cleaned !== '' && !Number.isNaN(Number(cleaned));
      }).length;
      return numericHits >= Math.max(2, Math.floor(t.rows.length * 0.6));
    });
    if (numCol >= 1) {
      const slice = t.rows.slice(0, 10);
      chartData.push({
        title: `${t.name}: ${t.headers[numCol]}`,
        labels: slice.map((r) => String(r[0] ?? '').slice(0, 20)),
        seriesName: t.headers[numCol],
        values: slice.map((r) => {
          const cleaned = String(r[numCol] ?? '').replace(/[$,%\s,]/g, '');
          return Number(cleaned) || 0;
        }),
      });
    }
  }

  const rawSlides = Array.isArray(parsed.slides) ? parsed.slides : [];
  const slides = rawSlides.map((sl: Record<string, unknown>) => {
    const layoutStr = String(sl.layout || 'bullets');
    const validLayouts = ['title', 'bullets', 'two-column', 'metrics', 'table', 'chart', 'closing'] as const;
    const layout = validLayouts.includes(layoutStr as (typeof validLayouts)[number])
      ? (layoutStr as (typeof validLayouts)[number])
      : 'bullets';

    return {
      layout,
      title: String(sl.title || 'Slide'),
      subtitle: typeof sl.subtitle === 'string' ? sl.subtitle : undefined,
      bullets: Array.isArray(sl.bullets) ? sl.bullets.map(String) : undefined,
      rightBullets: Array.isArray(sl.rightBullets) ? sl.rightBullets.map(String) : undefined,
      metrics: layout === 'metrics' ? keyMetrics.slice(0, 4).map((m) => ({ label: m.label, value: m.value, delta: m.note })) : undefined,
      table: layout === 'table' && tables[0] ? tables[0] : undefined,
      chart: layout === 'chart' && chartData[0] ? { type: 'bar' as const, ...chartData[0] } : undefined,
      speakerNotes: typeof sl.speakerNotes === 'string' ? sl.speakerNotes : undefined,
    };
  });

  // Ensure chart slide exists in PPTX if we have chart data
  if (targetFormat === 'pptx' && chartData.length > 0 && !slides.some((s) => s.layout === 'chart')) {
    const insertIdx = Math.max(1, slides.length - 1);
    slides.splice(insertIdx, 0, {
      layout: 'chart',
      title: chartData[0].title,
      subtitle: 'Visualized from extracted source metrics',
      bullets: undefined,
      rightBullets: undefined,
      metrics: undefined,
      table: undefined,
      chart: { type: 'bar', ...chartData[0] },
      speakerNotes: `Highlights key values for ${chartData[0].seriesName}.`,
    });
  }

  return {
    title: String(parsed.title || 'Generated Document').slice(0, 180),
    subtitle: String(parsed.subtitle || ''),
    author: String(parsed.author || 'OmniCreate AI'),
    date: new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' }),
    executiveSummary: String(parsed.executiveSummary || ''),
    keyMetrics,
    sections,
    tables,
    slides,
    chartData,
    rawText: typeof parsed.rawText === 'string' ? parsed.rawText : '',
    jsonPayload: typeof parsed.jsonPayload === 'string' ? parsed.jsonPayload : undefined,
    xmlPayload: typeof parsed.xmlPayload === 'string' ? parsed.xmlPayload : undefined,
    svgMarkup: typeof parsed.svgMarkup === 'string' ? parsed.svgMarkup : undefined,
  };
}

export async function quickAnalyzeFile(file: ExtractedFilePayload): Promise<string> {
  const ai = getAiClient();
  const blocks: Array<
    | { type: 'text'; text: string }
    | { type: 'image'; mime_type: string; data: string }
    | { type: 'document'; mime_type: string; data: string }
  > = [];

  if (file.inlinePart) blocks.push(file.inlinePart);
  blocks.push({
    type: 'text',
    text: `Summarize the uploaded file "${file.fileName}" in 3-5 concise bullet points covering document purpose, key tables/numbers, or OCR text if it is an image.\n\nExtracted content:\n${file.textContent.slice(0, 20000)}`,
  });

  const res = await ai.interactions.create({
    model: GEMINI_MODEL,
    input: blocks,
    store: false,
  });

  return res.output_text?.trim() || 'Analysis completed.';
}
