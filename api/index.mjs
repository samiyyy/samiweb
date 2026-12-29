var __defProp = Object.defineProperty;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __esm = (fn, res) => function __init() {
  return fn && (res = (0, fn[__getOwnPropNames(fn)[0]])(fn = 0)), res;
};
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};

// server/ai.ts
import { GoogleGenAI } from "@google/genai";
function getAiClient() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY is not configured in the server environment. Please configure it in Settings > Secrets.");
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { "User-Agent": "aistudio-build" } }
  });
}
function detectOutputFormat(requested, prompt) {
  if (requested && requested !== "auto") return requested;
  const p = prompt.toLowerCase();
  if (/\b(excel|xlsx|xls|spreadsheet|workbook|formula|pivot|sheet)\b/.test(p)) return "xlsx";
  if (/\b(powerpoint|pptx|ppt|slide|slides|presentation|pitch deck|deck)\b/.test(p)) return "pptx";
  if (/\b(word|docx|doc file|word report|editable word|memo)\b/.test(p)) return "docx";
  if (/\b(pdf|pdf report|whitepaper|printable report)\b/.test(p)) return "pdf";
  if (/\b(csv|comma separated|flat table)\b/.test(p)) return "csv";
  if (/\b(json|api schema|structured json)\b/.test(p)) return "json";
  if (/\b(xml|soap|sitemap)\b/.test(p)) return "xml";
  if (/\b(html|web page|landing page|webpage)\b/.test(p)) return "html";
  if (/\b(svg|diagram|infographic|vector|chart image|visual|flowchart|image|poster)\b/.test(p)) return "svg";
  if (/\b(markdown|\.md|readme)\b/.test(p)) return "md";
  if (/\b(plain text|\.txt|text file|transcript)\b/.test(p)) return "txt";
  return "pdf";
}
async function condenseOversizedText(ai, fileName, text, userPrompt) {
  const chunkSize = 35e3;
  const maxChunks = 6;
  const chunks = [];
  for (let i = 0; i < text.length && chunks.length < maxChunks; i += chunkSize) {
    chunks.push(text.slice(i, i + chunkSize));
  }
  const summaries = [];
  for (let i = 0; i < chunks.length; i++) {
    const res = await ai.interactions.create({
      model: GEMINI_MODEL,
      system_instruction: "Extract every concrete fact, table row, figure, date, entity, and key point relevant to the user request. Preserve exact numbers and labels. Output concise structured notes.",
      input: `File: ${fileName} (Part ${i + 1} of ${chunks.length})
User Goal: ${userPrompt}

Content:
${chunks[i]}`,
      store: false
    });
    if (res.output_text) {
      summaries.push(`--- Part ${i + 1} ---
${res.output_text}`);
    }
  }
  return `[Synthesized across ${chunks.length} sections of ${fileName}]
${summaries.join("\n\n")}`;
}
async function generateDocumentBlueprint(opts) {
  const { prompt, targetFormat, extractedFiles, onProgress } = opts;
  const ai = getAiClient();
  onProgress?.("preparing", `Preparing ${extractedFiles.length} source file${extractedFiles.length === 1 ? "" : "s"} for analysis\u2026`);
  const contentBlocks = [];
  const totalTextLen = extractedFiles.reduce((acc, f) => acc + f.textContent.length, 0);
  const perFileBudget = extractedFiles.length > 0 ? Math.max(8e3, Math.floor(MAX_INLINE_TEXT_BUDGET / extractedFiles.length)) : MAX_INLINE_TEXT_BUDGET;
  for (let i = 0; i < extractedFiles.length; i++) {
    const f = extractedFiles[i];
    if (f.inlinePart) {
      contentBlocks.push(f.inlinePart);
    }
    let fileText = f.textContent;
    if (totalTextLen > MAX_INLINE_TEXT_BUDGET && fileText.length > perFileBudget && !f.inlinePart) {
      onProgress?.("chunking", `Processing large file "${f.fileName}" in batches\u2026`);
      try {
        fileText = await condenseOversizedText(ai, f.fileName, fileText, prompt);
      } catch {
        fileText = fileText.slice(0, perFileBudget) + "\n[Additional text omitted due to quota error]";
      }
    }
    contentBlocks.push({
      type: "text",
      text: `=== SOURCE FILE ${i + 1}: ${f.fileName} (${f.extension.toUpperCase()}) ===
${fileText}`
    });
  }
  onProgress?.("generating", `Drafting structured ${targetFormat.toUpperCase()} blueprint with OmniCreate AI\u2026`);
  const formatGuidance = {
    pdf: "Design a polished executive PDF report with rich sections, clear headings, bullet takeaways, key metrics, and clean structured tables.",
    docx: "Design a professionally formatted Microsoft Word report with logical heading levels, prose paragraphs, callout takeaways, and accurate tables.",
    xlsx: 'Prioritize rich, accurate structured tables with REAL numeric values (use pure numbers or clean numeric strings like "$1,250.00" / "18.5%" so Excel formats and SUM/AVERAGE formulas calculate cleanly). Provide meaningful tables and optional calculatedColumnFormula using Excel syntax with {r} row placeholders.',
    pptx: "Produce 6 to 10 crisp widescreen slides covering title, executive metrics, key findings, two-column comparisons, tables/charts (fill chartData), and closing next steps. Include concise presenter speakerNotes for every slide.",
    csv: "Put all primary structured records cleanly into tables[0] with consistent headers and clean rows.",
    md: "Produce richly structured sections, bullets, callouts, and Markdown-friendly tables.",
    txt: "Produce clear, readable prose and structured lists in rawText as well as sections.",
    json: "Produce a clean, valid, deeply accurate JSON string in jsonPayload reflecting all requested data structures from the source files.",
    xml: "Produce valid, well-formed, properly escaped XML in xmlPayload capturing the full requested content.",
    html: "Produce structured sections, metrics, and tables for a standalone printable HTML page.",
    svg: 'Create a stunning, clean, crisp, self-contained <svg viewBox="0 0 1200 675" width="1200" height="675" xmlns="http://www.w3.org/2000/svg">...</svg> vector infographic, diagram, or visual layout using Emerald Green (#10B981, #047857), Modern Purple (#8B5CF6, #6D28D9), crisp white cards (#FFFFFF), off-white canvas (#FAFAFC), and dark ink (#171923). No scripts or external URLs. Include clear labels, data bars/icons, and balanced whitespace.'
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
    type: "text",
    text: `USER INSTRUCTION:
${prompt}

REQUESTED OUTPUT FORMAT: ${targetFormat.toUpperCase()}

Generate the complete structured blueprint now.`
  });
  const interaction = await ai.interactions.create({
    model: GEMINI_MODEL,
    system_instruction: systemInstruction,
    input: contentBlocks,
    response_format: {
      type: "text",
      mime_type: "application/json",
      schema: BLUEPRINT_SCHEMA
    },
    store: false
  });
  const rawJson = interaction.output_text?.trim();
  if (!rawJson) {
    throw new Error("The AI engine returned an empty response. Please try refining your prompt.");
  }
  let parsed;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    throw new Error("Could not parse structured AI response. Please try regenerating.");
  }
  const normalizeTables = (input) => {
    if (!Array.isArray(input)) return [];
    return input.map((t, idx) => {
      const headers = Array.isArray(t.headers) ? t.headers.map(String) : [];
      const rawRows = Array.isArray(t.rows) ? t.rows : [];
      const rows = rawRows.map((r) => {
        if (!Array.isArray(r)) return [];
        return r.map((cell) => {
          if (typeof cell === "number" || typeof cell === "boolean" || cell === null) return cell;
          return String(cell ?? "");
        });
      });
      const calcHeader = typeof t.calculatedColumnHeader === "string" && t.calculatedColumnHeader.trim() ? t.calculatedColumnHeader.trim() : void 0;
      const calcFormula = typeof t.calculatedColumnFormula === "string" && t.calculatedColumnFormula.trim() ? t.calculatedColumnFormula.trim() : void 0;
      return {
        name: String(t.name || `Table ${idx + 1}`),
        headers,
        rows,
        ...calcHeader && calcFormula ? { calculatedColumn: { header: calcHeader, formulaPattern: calcFormula } } : {}
      };
    });
  };
  const tables = normalizeTables(parsed.tables);
  const sections = Array.isArray(parsed.sections) ? parsed.sections.map((s) => ({
    heading: String(s.heading || "Section"),
    level: s.level === 1 || s.level === 3 ? s.level : 2,
    paragraphs: Array.isArray(s.paragraphs) ? s.paragraphs.map(String) : [],
    bullets: Array.isArray(s.bullets) ? s.bullets.map(String) : [],
    callout: typeof s.callout === "string" && s.callout.trim() ? s.callout.trim() : void 0
  })) : [];
  const keyMetrics = Array.isArray(parsed.keyMetrics) ? parsed.keyMetrics.map((m) => ({
    label: String(m.label || "Metric"),
    value: String(m.value ?? "\u2014"),
    note: typeof m.note === "string" && m.note.trim() ? m.note.trim() : void 0
  })) : [];
  const chartData = Array.isArray(parsed.chartData) ? parsed.chartData.map((c) => ({
    title: String(c.title || "Data Chart"),
    labels: Array.isArray(c.labels) ? c.labels.map(String) : [],
    seriesName: String(c.seriesName || "Value"),
    values: Array.isArray(c.values) ? c.values.map((v) => Number(v) || 0) : []
  })).filter((c) => c.labels.length > 0 && c.values.length > 0) : [];
  if (chartData.length === 0 && tables.length > 0 && tables[0].rows.length >= 2 && tables[0].headers.length >= 2) {
    const t = tables[0];
    const numCol = t.headers.findIndex((_, ci) => {
      if (ci === 0) return false;
      const numericHits = t.rows.filter((r) => {
        const cleaned = String(r[ci] ?? "").replace(/[$,%\s,]/g, "");
        return cleaned !== "" && !Number.isNaN(Number(cleaned));
      }).length;
      return numericHits >= Math.max(2, Math.floor(t.rows.length * 0.6));
    });
    if (numCol >= 1) {
      const slice = t.rows.slice(0, 10);
      chartData.push({
        title: `${t.name}: ${t.headers[numCol]}`,
        labels: slice.map((r) => String(r[0] ?? "").slice(0, 20)),
        seriesName: t.headers[numCol],
        values: slice.map((r) => {
          const cleaned = String(r[numCol] ?? "").replace(/[$,%\s,]/g, "");
          return Number(cleaned) || 0;
        })
      });
    }
  }
  const rawSlides = Array.isArray(parsed.slides) ? parsed.slides : [];
  const slides = rawSlides.map((sl) => {
    const layoutStr = String(sl.layout || "bullets");
    const validLayouts = ["title", "bullets", "two-column", "metrics", "table", "chart", "closing"];
    const layout = validLayouts.includes(layoutStr) ? layoutStr : "bullets";
    return {
      layout,
      title: String(sl.title || "Slide"),
      subtitle: typeof sl.subtitle === "string" ? sl.subtitle : void 0,
      bullets: Array.isArray(sl.bullets) ? sl.bullets.map(String) : void 0,
      rightBullets: Array.isArray(sl.rightBullets) ? sl.rightBullets.map(String) : void 0,
      metrics: layout === "metrics" ? keyMetrics.slice(0, 4).map((m) => ({ label: m.label, value: m.value, delta: m.note })) : void 0,
      table: layout === "table" && tables[0] ? tables[0] : void 0,
      chart: layout === "chart" && chartData[0] ? { type: "bar", ...chartData[0] } : void 0,
      speakerNotes: typeof sl.speakerNotes === "string" ? sl.speakerNotes : void 0
    };
  });
  if (targetFormat === "pptx" && chartData.length > 0 && !slides.some((s) => s.layout === "chart")) {
    const insertIdx = Math.max(1, slides.length - 1);
    slides.splice(insertIdx, 0, {
      layout: "chart",
      title: chartData[0].title,
      subtitle: "Visualized from extracted source metrics",
      bullets: void 0,
      rightBullets: void 0,
      metrics: void 0,
      table: void 0,
      chart: { type: "bar", ...chartData[0] },
      speakerNotes: `Highlights key values for ${chartData[0].seriesName}.`
    });
  }
  return {
    title: String(parsed.title || "Generated Document").slice(0, 180),
    subtitle: String(parsed.subtitle || ""),
    author: String(parsed.author || "OmniCreate AI"),
    date: (/* @__PURE__ */ new Date()).toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" }),
    executiveSummary: String(parsed.executiveSummary || ""),
    keyMetrics,
    sections,
    tables,
    slides,
    chartData,
    rawText: typeof parsed.rawText === "string" ? parsed.rawText : "",
    jsonPayload: typeof parsed.jsonPayload === "string" ? parsed.jsonPayload : void 0,
    xmlPayload: typeof parsed.xmlPayload === "string" ? parsed.xmlPayload : void 0,
    svgMarkup: typeof parsed.svgMarkup === "string" ? parsed.svgMarkup : void 0
  };
}
async function quickAnalyzeFile(file) {
  const ai = getAiClient();
  const blocks = [];
  if (file.inlinePart) blocks.push(file.inlinePart);
  blocks.push({
    type: "text",
    text: `Summarize the uploaded file "${file.fileName}" in 3-5 concise bullet points covering document purpose, key tables/numbers, or OCR text if it is an image.

Extracted content:
${file.textContent.slice(0, 2e4)}`
  });
  const res = await ai.interactions.create({
    model: GEMINI_MODEL,
    input: blocks,
    store: false
  });
  return res.output_text?.trim() || "Analysis completed.";
}
var GEMINI_MODEL, MAX_INLINE_TEXT_BUDGET, BLUEPRINT_SCHEMA;
var init_ai = __esm({
  "server/ai.ts"() {
    GEMINI_MODEL = "gemini-helium";
    MAX_INLINE_TEXT_BUDGET = 12e4;
    BLUEPRINT_SCHEMA = {
      type: "object",
      properties: {
        title: { type: "string", description: "Clear, concise document title" },
        subtitle: { type: "string", description: "Short descriptive subtitle" },
        author: { type: "string", description: "Document author or OmniCreate AI" },
        executiveSummary: { type: "string", description: "Accurate executive summary grounded in the uploaded files" },
        keyMetrics: {
          type: "array",
          items: {
            type: "object",
            properties: {
              label: { type: "string" },
              value: { type: "string" },
              note: { type: "string" }
            },
            required: ["label", "value"]
          }
        },
        sections: {
          type: "array",
          items: {
            type: "object",
            properties: {
              heading: { type: "string" },
              level: { type: "integer" },
              paragraphs: { type: "array", items: { type: "string" } },
              bullets: { type: "array", items: { type: "string" } },
              callout: { type: "string" }
            },
            required: ["heading", "level", "paragraphs", "bullets"]
          }
        },
        tables: {
          type: "array",
          items: {
            type: "object",
            properties: {
              name: { type: "string" },
              headers: { type: "array", items: { type: "string" } },
              rows: {
                type: "array",
                items: {
                  type: "array",
                  items: { type: "string" }
                }
              },
              calculatedColumnHeader: { type: "string" },
              calculatedColumnFormula: {
                type: "string",
                description: "Optional Excel formula pattern using {r} for row index, e.g. =B{r}*C{r}"
              }
            },
            required: ["name", "headers", "rows"]
          }
        },
        slides: {
          type: "array",
          items: {
            type: "object",
            properties: {
              layout: {
                type: "string",
                description: "One of: title, bullets, two-column, metrics, table, chart, closing"
              },
              title: { type: "string" },
              subtitle: { type: "string" },
              bullets: { type: "array", items: { type: "string" } },
              rightBullets: { type: "array", items: { type: "string" } },
              speakerNotes: { type: "string" }
            },
            required: ["layout", "title"]
          }
        },
        chartData: {
          type: "array",
          items: {
            type: "object",
            properties: {
              title: { type: "string" },
              labels: { type: "array", items: { type: "string" } },
              seriesName: { type: "string" },
              values: { type: "array", items: { type: "number" } }
            },
            required: ["title", "labels", "seriesName", "values"]
          }
        },
        rawText: { type: "string", description: "Clean plain-text representation if txt format requested" },
        jsonPayload: { type: "string", description: "Stringified valid JSON payload when json format requested" },
        xmlPayload: { type: "string", description: "Valid XML string when xml format requested" },
        svgMarkup: { type: "string", description: "Complete valid <svg>...</svg> infographic or diagram markup when svg format requested" }
      },
      required: ["title", "subtitle", "executiveSummary", "keyMetrics", "sections", "tables"]
    };
  }
});

// server/storage.ts
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
function ensureStorageDirs() {
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
  fs.mkdirSync(CHUNKS_DIR, { recursive: true });
  fs.mkdirSync(OUTPUTS_DIR, { recursive: true });
  if (!fs.existsSync(DB_PATH)) {
    const initial = { files: [], outputs: [], sessions: {}, activity: [] };
    fs.writeFileSync(DB_PATH, JSON.stringify(initial, null, 2), "utf8");
  }
}
function isValidSafeId(id) {
  return typeof id === "string" && SAFE_ID_REGEX.test(id);
}
function makeSafeId(prefix = "id") {
  return `${prefix}_${crypto.randomBytes(8).toString("hex")}`;
}
function sanitizeFileName(raw) {
  const base = path.basename(raw || "untitled");
  const cleaned = base.replace(/[\x00-\x1f\x7f<>:"/\\|?*]+/g, "_").replace(/\s+/g, " ").trim();
  return (cleaned || "untitled").slice(0, 180);
}
function resolveSafePath(baseDir, relativeName) {
  const normalizedBase = path.resolve(baseDir);
  const resolved = path.resolve(normalizedBase, relativeName);
  if (!resolved.startsWith(normalizedBase + path.sep)) {
    throw new Error("Invalid file path detected.");
  }
  return resolved;
}
function getExtension(fileName) {
  const ext = path.extname(fileName || "").toLowerCase().replace(".", "");
  return ext.slice(0, 20);
}
function readDb() {
  ensureStorageDirs();
  try {
    const raw = fs.readFileSync(DB_PATH, "utf8");
    const parsed = JSON.parse(raw);
    return {
      files: Array.isArray(parsed.files) ? parsed.files : [],
      outputs: Array.isArray(parsed.outputs) ? parsed.outputs : [],
      sessions: parsed.sessions && typeof parsed.sessions === "object" ? parsed.sessions : {},
      activity: Array.isArray(parsed.activity) ? parsed.activity : []
    };
  } catch {
    return { files: [], outputs: [], sessions: {}, activity: [] };
  }
}
function writeDb(db) {
  ensureStorageDirs();
  const payload = JSON.stringify(db, null, 2);
  const tmpPath = `${DB_PATH}.${crypto.randomBytes(6).toString("hex")}.tmp`;
  try {
    fs.writeFileSync(tmpPath, payload, "utf8");
    fs.renameSync(tmpPath, DB_PATH);
  } catch {
    fs.writeFileSync(DB_PATH, payload, "utf8");
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
    }
  }
}
function listStoredFiles() {
  return readDb().files;
}
function getStoredFile(id) {
  if (!isValidSafeId(id)) return void 0;
  return readDb().files.find((f) => f.id === id);
}
function upsertStoredFile(meta) {
  const db = readDb();
  const idx = db.files.findIndex((f) => f.id === meta.id);
  if (idx >= 0) {
    db.files[idx] = meta;
  } else {
    db.files.unshift(meta);
  }
  writeDb(db);
  return meta;
}
function updateStoredFileMeta(id, patch) {
  const db = readDb();
  const idx = db.files.findIndex((f) => f.id === id);
  if (idx < 0) return void 0;
  db.files[idx] = { ...db.files[idx], ...patch };
  writeDb(db);
  return db.files[idx];
}
function deleteStoredFile(id) {
  if (!isValidSafeId(id)) return void 0;
  const db = readDb();
  const idx = db.files.findIndex((f) => f.id === id);
  if (idx < 0) return void 0;
  const [removed] = db.files.splice(idx, 1);
  writeDb(db);
  if (removed?.diskName) {
    try {
      const target = resolveSafePath(UPLOADS_DIR, removed.diskName);
      if (fs.existsSync(target)) fs.unlinkSync(target);
    } catch {
    }
  }
  return removed;
}
function listGeneratedOutputs() {
  return readDb().outputs;
}
function getGeneratedOutput(id) {
  if (!isValidSafeId(id)) return void 0;
  return readDb().outputs.find((o) => o.id === id);
}
function upsertGeneratedOutput(meta) {
  const db = readDb();
  const idx = db.outputs.findIndex((o) => o.id === meta.id);
  if (idx >= 0) {
    db.outputs[idx] = meta;
  } else {
    db.outputs.unshift(meta);
  }
  writeDb(db);
  return meta;
}
function renameGeneratedOutput(id, title) {
  const db = readDb();
  const idx = db.outputs.findIndex((o) => o.id === id);
  if (idx < 0) return void 0;
  db.outputs[idx] = { ...db.outputs[idx], title: title.trim().slice(0, 180) };
  writeDb(db);
  return db.outputs[idx];
}
function deleteGeneratedOutput(id) {
  if (!isValidSafeId(id)) return void 0;
  const db = readDb();
  const idx = db.outputs.findIndex((o) => o.id === id);
  if (idx < 0) return void 0;
  const [removed] = db.outputs.splice(idx, 1);
  writeDb(db);
  if (removed?.diskName) {
    try {
      const target = resolveSafePath(OUTPUTS_DIR, removed.diskName);
      if (fs.existsSync(target)) fs.unlinkSync(target);
    } catch {
    }
  }
  return removed;
}
function createUploadSession(session) {
  const db = readDb();
  db.sessions[session.uploadId] = session;
  writeDb(db);
  const sessionDir = resolveSafePath(CHUNKS_DIR, session.uploadId);
  fs.mkdirSync(sessionDir, { recursive: true });
  return session;
}
function getUploadSession(uploadId) {
  if (!isValidSafeId(uploadId)) return void 0;
  return readDb().sessions[uploadId];
}
function markChunkReceived(uploadId, chunkIndex) {
  const db = readDb();
  const session = db.sessions[uploadId];
  if (!session) return void 0;
  if (!session.receivedChunks.includes(chunkIndex)) {
    session.receivedChunks.push(chunkIndex);
    session.receivedChunks.sort((a, b) => a - b);
    writeDb(db);
  }
  return session;
}
function deleteUploadSession(uploadId) {
  const db = readDb();
  if (db.sessions[uploadId]) {
    delete db.sessions[uploadId];
    writeDb(db);
  }
  try {
    const sessionDir = resolveSafePath(CHUNKS_DIR, uploadId);
    if (fs.existsSync(sessionDir)) fs.rmSync(sessionDir, { recursive: true, force: true });
  } catch {
  }
}
function appendActivity(entry) {
  const db = readDb();
  const record = {
    id: makeSafeId("act"),
    ...entry,
    createdAt: (/* @__PURE__ */ new Date()).toISOString()
  };
  db.activity.unshift(record);
  if (db.activity.length > 250) {
    db.activity = db.activity.slice(0, 250);
  }
  writeDb(db);
  return record;
}
function listActivity() {
  return readDb().activity;
}
function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  const exp = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const val = bytes / Math.pow(1024, exp);
  return `${val < 10 && exp > 0 ? val.toFixed(1) : Math.round(val)} ${units[exp]}`;
}
var DATA_ROOT, UPLOADS_DIR, CHUNKS_DIR, OUTPUTS_DIR, DB_PATH, SAFE_ID_REGEX;
var init_storage = __esm({
  "server/storage.ts"() {
    DATA_ROOT = process.env.OMNICREATE_DATA_DIR ? path.resolve(process.env.OMNICREATE_DATA_DIR) : process.env.VERCEL ? path.join(os.tmpdir(), "omnicreate_data") : path.resolve(process.cwd(), ".omnicreate_data");
    UPLOADS_DIR = path.join(DATA_ROOT, "uploads");
    CHUNKS_DIR = path.join(DATA_ROOT, "chunks");
    OUTPUTS_DIR = path.join(DATA_ROOT, "outputs");
    DB_PATH = path.join(DATA_ROOT, "workspace_db.json");
    SAFE_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;
  }
});

// server/extractors.ts
import fs2 from "node:fs";
import path2 from "node:path";
async function loadJSZip() {
  const mod = await import("jszip");
  return mod.default ?? mod;
}
async function loadMammoth() {
  const mod = await import("mammoth");
  return mod.default ?? mod;
}
function decodeXmlEntities(input) {
  return input.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)));
}
function extractXmlTextRuns(xml) {
  const runs = [];
  const pMatches = xml.match(/<a:p\b[^>]*>[\s\S]*?<\/a:p>/g) ?? [];
  if (pMatches.length > 0) {
    for (const p of pMatches) {
      const texts = Array.from(p.matchAll(/<a:t\b[^>]*>([\s\S]*?)<\/a:t>/g)).map(
        (m) => decodeXmlEntities(m[1])
      );
      const line = texts.join("").trim();
      if (line) runs.push(line);
    }
    return runs;
  }
  const tMatches = Array.from(xml.matchAll(/<(?:a:t|w:t)\b[^>]*>([\s\S]*?)<\/(?:a:t|w:t)>/g)).map(
    (m) => decodeXmlEntities(m[1]).trim()
  );
  return tMatches.filter(Boolean);
}
function colLettersToIndex(letters) {
  let idx = 0;
  for (let i = 0; i < letters.length; i++) {
    idx = idx * 26 + (letters.charCodeAt(i) - 64);
  }
  return Math.max(0, idx - 1);
}
function extractTextTags(xmlSlice) {
  let result = "";
  let pos = 0;
  while (pos < xmlSlice.length) {
    const tStart = xmlSlice.indexOf("<t", pos);
    if (tStart === -1) break;
    const afterT = xmlSlice[tStart + 2];
    if (afterT !== ">" && afterT !== " " && afterT !== "	" && afterT !== "\r" && afterT !== "\n" && afterT !== "/") {
      pos = tStart + 2;
      continue;
    }
    const openEnd = xmlSlice.indexOf(">", tStart);
    if (openEnd === -1) break;
    if (xmlSlice[openEnd - 1] === "/") {
      pos = openEnd + 1;
      continue;
    }
    const tClose = xmlSlice.indexOf("</t>", openEnd + 1);
    if (tClose === -1) break;
    result += decodeXmlEntities(xmlSlice.slice(openEnd + 1, tClose));
    pos = tClose + 4;
  }
  return result;
}
function getXmlAttr(attrs, name) {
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
  return "";
}
async function parseXlsxFastViaZip(buffer) {
  const JSZip = await loadJSZip();
  const zip = await JSZip.loadAsync(buffer);
  const sheetNames = [];
  if (zip.files["xl/workbook.xml"]) {
    const wbXml = await zip.files["xl/workbook.xml"].async("string");
    for (const m of wbXml.matchAll(/<sheet\b[^>]*\bname="([^"]*)"/g)) {
      sheetNames.push(decodeXmlEntities(m[1]));
    }
  }
  const sharedStrings = [];
  if (zip.files["xl/sharedStrings.xml"]) {
    const ssXml = await zip.files["xl/sharedStrings.xml"].async("string");
    let pos = 0;
    const maxStrings = 6e4;
    while (pos < ssXml.length && sharedStrings.length < maxStrings) {
      const siStart = ssXml.indexOf("<si", pos);
      if (siStart === -1) break;
      const openEnd = ssXml.indexOf(">", siStart);
      if (openEnd === -1) break;
      if (ssXml[openEnd - 1] === "/") {
        sharedStrings.push("");
        pos = openEnd + 1;
        continue;
      }
      const siClose = ssXml.indexOf("</si>", openEnd + 1);
      if (siClose === -1) break;
      sharedStrings.push(extractTextTags(ssXml.slice(openEnd + 1, siClose)));
      pos = siClose + 5;
    }
  }
  const sheetFiles = Object.keys(zip.files).filter((n) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(n)).sort((a, b) => {
    const na = Number(a.match(/sheet(\d+)\.xml/i)?.[1] ?? 0);
    const nb = Number(b.match(/sheet(\d+)\.xml/i)?.[1] ?? 0);
    return na - nb;
  });
  if (sheetFiles.length === 0) {
    return "[Excel workbook contained no readable worksheet XML entries]";
  }
  const sections = [];
  const MAX_PREVIEW_ROWS = 300;
  const MAX_PREVIEW_COLS = 30;
  for (let sIdx = 0; sIdx < sheetFiles.length; sIdx++) {
    const sheetPath = sheetFiles[sIdx];
    const sheetName = sheetNames[sIdx] || `Sheet ${sIdx + 1}`;
    const xml = await zip.files[sheetPath].async("string");
    const rows = [];
    let totalRows = 0;
    let pos = 0;
    while (pos < xml.length) {
      const rStart = xml.indexOf("<row", pos);
      if (rStart === -1) break;
      const afterRow = xml[rStart + 4];
      if (afterRow !== ">" && afterRow !== " " && afterRow !== "	" && afterRow !== "\r" && afterRow !== "\n" && afterRow !== "/") {
        pos = rStart + 4;
        continue;
      }
      const rOpenEnd = xml.indexOf(">", rStart);
      if (rOpenEnd === -1) break;
      totalRows++;
      if (xml[rOpenEnd - 1] === "/") {
        pos = rOpenEnd + 1;
        continue;
      }
      const rClose = xml.indexOf("</row>", rOpenEnd + 1);
      if (rClose === -1) break;
      if (rows.length < MAX_PREVIEW_ROWS) {
        const rowXml = xml.slice(rOpenEnd + 1, rClose);
        const rowCells = [];
        let cPos = 0;
        while (cPos < rowXml.length) {
          const cStart = rowXml.indexOf("<c", cPos);
          if (cStart === -1) break;
          const afterC = rowXml[cStart + 2];
          if (afterC !== ">" && afterC !== " " && afterC !== "	" && afterC !== "\r" && afterC !== "\n" && afterC !== "/") {
            cPos = cStart + 2;
            continue;
          }
          const cOpenEnd = rowXml.indexOf(">", cStart);
          if (cOpenEnd === -1) break;
          const attrs = rowXml.slice(cStart + 2, cOpenEnd);
          const ref = getXmlAttr(attrs, "r");
          const cellType = getXmlAttr(attrs, "t");
          const lettersMatch = ref.match(/^([A-Z]+)/);
          const colIdx = lettersMatch ? colLettersToIndex(lettersMatch[1]) : rowCells.length;
          if (rowXml[cOpenEnd - 1] === "/") {
            if (colIdx < MAX_PREVIEW_COLS) {
              while (rowCells.length <= colIdx) rowCells.push("");
            }
            cPos = cOpenEnd + 1;
            continue;
          }
          const cClose = rowXml.indexOf("</c>", cOpenEnd + 1);
          if (cClose === -1) break;
          if (colIdx < MAX_PREVIEW_COLS) {
            const body2 = rowXml.slice(cOpenEnd + 1, cClose);
            let val = "";
            if (cellType === "inlineStr") {
              val = extractTextTags(body2);
            } else {
              const vStart = body2.indexOf("<v");
              if (vStart !== -1) {
                const vOpenEnd = body2.indexOf(">", vStart);
                if (vOpenEnd !== -1 && body2[vOpenEnd - 1] !== "/") {
                  const vClose = body2.indexOf("</v>", vOpenEnd + 1);
                  if (vClose !== -1) {
                    const rawV = decodeXmlEntities(body2.slice(vOpenEnd + 1, vClose));
                    if (cellType === "s") {
                      const idx = Number(rawV);
                      val = Number.isInteger(idx) && idx < sharedStrings.length ? sharedStrings[idx] : rawV;
                    } else if (cellType === "b") {
                      val = rawV === "1" ? "TRUE" : "FALSE";
                    } else {
                      val = rawV;
                    }
                  }
                }
              }
            }
            while (rowCells.length <= colIdx) rowCells.push("");
            rowCells[colIdx] = val.replace(/\|/g, "\\|").replace(/\r?\n/g, " ").trim();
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
    const pad = (r) => {
      const copy = [...r];
      while (copy.length < colCount) copy.push("");
      return copy.slice(0, MAX_PREVIEW_COLS);
    };
    const header = pad(rows[0]);
    const body = rows.slice(1);
    const mdLines = [
      `### Sheet: ${sheetName} (${totalRows.toLocaleString()} total rows \xD7 ${colCount} columns)`,
      `| ${header.join(" | ")} |`,
      `| ${header.map(() => "---").join(" | ")} |`,
      ...body.map((r) => `| ${pad(r).join(" | ")} |`)
    ];
    if (totalRows > MAX_PREVIEW_ROWS) {
      mdLines.push(`*(Previewing first ${MAX_PREVIEW_ROWS} of ${totalRows.toLocaleString()} rows to preserve speed and memory)*`);
    }
    sections.push(mdLines.join("\n"));
  }
  return sections.join("\n\n") || "[Empty spreadsheet workbook]";
}
async function parseSpreadsheetBuffer(buffer, extension) {
  if (extension === "csv") {
    const csvText = buffer.toString("utf8");
    return parseCsvToMarkdown(csvText);
  }
  try {
    return await parseXlsxFastViaZip(buffer);
  } catch {
    const fallbackText = buffer.toString("utf8");
    if (fallbackText.includes(",") || fallbackText.includes("	")) {
      return parseCsvToMarkdown(fallbackText);
    }
    return "[Binary legacy Excel file \u2014 please re-save as .xlsx or .csv for deep cell parsing]";
  }
}
function parseCsvToMarkdown(csvText) {
  const lines = csvText.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n").filter((l) => l.trim().length > 0);
  if (lines.length === 0) return "[Empty CSV file]";
  const splitCsvLine = (line) => {
    const cells = [];
    let current = "";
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
      } else if (ch === "," && !inQuotes) {
        cells.push(current.trim());
        current = "";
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
  const pad = (row) => {
    const copy = [...row];
    while (copy.length < colCount) copy.push("");
    return copy.map((c) => c.replace(/\|/g, "\\|"));
  };
  const header = pad(parsed[0]);
  const out = [
    `### CSV Table (${lines.length} rows \xD7 ${colCount} columns)`,
    `| ${header.join(" | ")} |`,
    `| ${header.map(() => "---").join(" | ")} |`,
    ...parsed.slice(1).map((r) => `| ${pad(r).join(" | ")} |`)
  ];
  if (lines.length > maxRows) {
    out.push(`*(Truncated preview at ${maxRows} of ${lines.length} rows)*`);
  }
  return out.join("\n");
}
async function parsePptxBuffer(buffer) {
  const JSZip = await loadJSZip();
  const zip = await JSZip.loadAsync(buffer);
  const slidePaths = Object.keys(zip.files).filter((name) => /^ppt\/slides\/slide\d+\.xml$/i.test(name)).sort((a, b) => {
    const na = Number(a.match(/slide(\d+)\.xml/i)?.[1] ?? 0);
    const nb = Number(b.match(/slide(\d+)\.xml/i)?.[1] ?? 0);
    return na - nb;
  });
  if (slidePaths.length === 0) {
    return "[PowerPoint archive contained no readable slide XML entries]";
  }
  const output = [];
  for (const slidePath of slidePaths) {
    const slideNum = slidePath.match(/slide(\d+)\.xml/i)?.[1] ?? "?";
    const xml = await zip.files[slidePath].async("string");
    const lines = extractXmlTextRuns(xml);
    const notesPath = `ppt/notesSlides/notesSlide${slideNum}.xml`;
    let notesText = "";
    if (zip.files[notesPath]) {
      const nXml = await zip.files[notesPath].async("string");
      notesText = extractXmlTextRuns(nXml).join(" ").trim();
    }
    output.push(
      `### Slide ${slideNum}
${lines.map((l) => `- ${l}`).join("\n")}${notesText ? `
*Speaker Notes:* ${notesText}` : ""}`
    );
  }
  return output.join("\n\n");
}
async function parseZipBuffer(buffer) {
  const JSZip = await loadJSZip();
  const zip = await JSZip.loadAsync(buffer);
  const entries = Object.values(zip.files).filter((entry) => !entry.dir && !entry.name.startsWith("__MACOSX/")).slice(0, MAX_ZIP_ENTRIES);
  let totalBytes = 0;
  const parts = [`### ZIP Archive Contents (${entries.length} files)`];
  for (const entry of entries) {
    const safeEntryName = path2.basename(entry.name);
    const ext = getExtension(safeEntryName);
    if (!ext) continue;
    try {
      const entryBuf = await entry.async("nodebuffer");
      totalBytes += entryBuf.length;
      if (totalBytes > MAX_ZIP_UNCOMPRESSED_BYTES) {
        parts.push(`*(Stopped extracting archive entries at safety limit of 80 MB)*`);
        break;
      }
      if (ext === "docx") {
        const mammoth = await loadMammoth();
        const res = await mammoth.extractRawText({ buffer: entryBuf });
        parts.push(`#### File: ${entry.name}
${res.value.slice(0, 12e3)}`);
      } else if (ext === "xlsx" || ext === "csv") {
        const md = await parseSpreadsheetBuffer(entryBuf, ext);
        parts.push(`#### File: ${entry.name}
${md.slice(0, 12e3)}`);
      } else if (ext === "pptx") {
        const ppt = await parsePptxBuffer(entryBuf);
        parts.push(`#### File: ${entry.name}
${ppt.slice(0, 12e3)}`);
      } else if (TEXT_EXTENSIONS.has(ext)) {
        const txt = entryBuf.toString("utf8");
        parts.push(`#### File: ${entry.name}
${txt.slice(0, 12e3)}`);
      } else {
        parts.push(`#### File: ${entry.name} (${ext.toUpperCase()}, ${entryBuf.length} bytes)`);
      }
    } catch {
      parts.push(`#### File: ${entry.name} (unable to parse entry)`);
    }
  }
  return parts.join("\n\n");
}
function summarizeExtracted(fileName, ext, text, isBinary) {
  if (isBinary && !text.trim()) {
    return `${ext.toUpperCase()} media/document ready for multimodal AI understanding and OCR.`;
  }
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean) {
    return `Uploaded ${fileName} (${ext.toUpperCase()}).`;
  }
  return clean.slice(0, 260) + (clean.length > 260 ? "\u2026" : "");
}
async function extractFileFromDisk(meta) {
  const filePath = resolveSafePath(UPLOADS_DIR, meta.diskName);
  const buffer = fs2.readFileSync(filePath);
  const ext = getExtension(meta.name);
  let textContent = "";
  let isMultimodalBinary = false;
  let inlinePart;
  if (ext === "pdf") {
    isMultimodalBinary = true;
    const inlineLimit = 18 * 1024 * 1024;
    if (buffer.length <= inlineLimit) {
      inlinePart = {
        type: "document",
        mime_type: "application/pdf",
        data: buffer.toString("base64")
      };
      textContent = `[PDF Document attached for direct multimodal reading, layout parsing, and table extraction: ${meta.name}]`;
    } else {
      textContent = `[Large PDF Document: ${meta.name} (${Math.round(buffer.length / (1024 * 1024))} MB). Exceeds single inline multimodal payload limit \u2014 consider splitting into smaller page sections for full verbatim reading.]`;
    }
  } else if (IMAGE_MIMES.has(ext)) {
    isMultimodalBinary = true;
    const mime = IMAGE_MIMES.get(ext);
    if (buffer.length <= 15 * 1024 * 1024) {
      inlinePart = {
        type: "image",
        mime_type: mime,
        data: buffer.toString("base64")
      };
    }
    textContent = `[Image attached for visual analysis, layout understanding, and OCR: ${meta.name}]`;
  } else if (ext === "docx" || ext === "doc") {
    try {
      const mammoth = await loadMammoth();
      const res = await mammoth.extractRawText({ buffer });
      textContent = res.value || "[No selectable text extracted from Word document]";
    } catch {
      const printable = buffer.toString("latin1").replace(/[^\x20-\x7E\n\r\t]+/g, " ").replace(/\s{3,}/g, " ").trim();
      textContent = printable.slice(0, 2e4) || "[Legacy binary .doc file \u2014 please save as .docx for highest fidelity parsing]";
    }
  } else if (ext === "xlsx" || ext === "xls" || ext === "csv") {
    textContent = await parseSpreadsheetBuffer(buffer, ext);
  } else if (ext === "pptx" || ext === "ppt") {
    try {
      textContent = await parsePptxBuffer(buffer);
    } catch {
      textContent = "[Legacy binary .ppt file \u2014 please save as .pptx for slide-by-slide XML extraction]";
    }
  } else if (ext === "zip") {
    textContent = await parseZipBuffer(buffer);
  } else if (TEXT_EXTENSIONS.has(ext)) {
    textContent = buffer.toString("utf8");
  } else {
    const sample = buffer.subarray(0, 2048);
    const hasNulls = sample.includes(0);
    if (!hasNulls) {
      textContent = buffer.toString("utf8");
    } else {
      textContent = `[Binary file ${meta.name} (${ext.toUpperCase() || "unknown"}, ${buffer.length} bytes)]`;
    }
  }
  const charCount = textContent.length;
  const chunkCount = Math.max(1, Math.ceil(charCount / CHUNK_CHAR_SIZE));
  return {
    fileId: meta.id,
    fileName: meta.name,
    extension: ext || "file",
    mimeType: meta.mimeType,
    sizeBytes: meta.sizeBytes,
    textContent,
    charCount,
    chunkCount,
    isMultimodalBinary,
    summary: summarizeExtracted(meta.name, ext || "file", textContent, isMultimodalBinary),
    inlinePart
  };
}
var IMAGE_MIMES, TEXT_EXTENSIONS, MAX_ZIP_UNCOMPRESSED_BYTES, MAX_ZIP_ENTRIES, CHUNK_CHAR_SIZE;
var init_extractors = __esm({
  "server/extractors.ts"() {
    init_storage();
    IMAGE_MIMES = /* @__PURE__ */ new Map([
      ["png", "image/png"],
      ["jpg", "image/jpeg"],
      ["jpeg", "image/jpeg"],
      ["webp", "image/webp"],
      ["gif", "image/gif"]
    ]);
    TEXT_EXTENSIONS = /* @__PURE__ */ new Set([
      "txt",
      "md",
      "markdown",
      "json",
      "xml",
      "html",
      "htm",
      "svg",
      "yaml",
      "yml",
      "log",
      "tsv",
      "ini",
      "cfg",
      "env",
      "sql",
      "js",
      "mjs",
      "cjs",
      "ts",
      "tsx",
      "jsx",
      "py",
      "java",
      "go",
      "rs",
      "rb",
      "php",
      "css",
      "scss",
      "sh",
      "rtf"
    ]);
    MAX_ZIP_UNCOMPRESSED_BYTES = 80 * 1024 * 1024;
    MAX_ZIP_ENTRIES = 120;
    CHUNK_CHAR_SIZE = 18e3;
  }
});

// server/generators.ts
function slugifyFileName(title, ext) {
  const base = (title || "OmniCreate_Document").replace(/[^a-zA-Z0-9\s_-]+/g, "").trim().replace(/\s+/g, "_").slice(0, 72);
  return `${base || "OmniCreate_Document"}.${ext}`;
}
function buildMarkdownFromBlueprint(bp) {
  const lines = [];
  lines.push(`# ${bp.title}`);
  if (bp.subtitle) lines.push(`*${bp.subtitle}*`);
  lines.push("");
  lines.push(`**Author:** ${bp.author || "OmniCreate AI"} \xB7 **Date:** ${bp.date}`);
  lines.push("");
  if (bp.executiveSummary) {
    lines.push("## Executive Summary");
    lines.push(bp.executiveSummary);
    lines.push("");
  }
  if (bp.keyMetrics && bp.keyMetrics.length > 0) {
    lines.push("## Key Metrics");
    lines.push("| Metric | Value | Note |");
    lines.push("| --- | --- | --- |");
    for (const m of bp.keyMetrics) {
      lines.push(`| ${m.label} | **${m.value}** | ${m.note || ""} |`);
    }
    lines.push("");
  }
  for (const section of bp.sections || []) {
    const hashes = "#".repeat(Math.min(Math.max(section.level || 2, 1), 3));
    lines.push(`${hashes} ${section.heading}`);
    for (const p of section.paragraphs || []) {
      lines.push(p);
      lines.push("");
    }
    for (const b of section.bullets || []) {
      lines.push(`- ${b}`);
    }
    if (section.callout) {
      lines.push("");
      lines.push(`> **Key Takeaway:** ${section.callout}`);
    }
    if (section.table && section.table.headers?.length) {
      lines.push("");
      lines.push(tableToMarkdown(section.table));
    }
    lines.push("");
  }
  if (bp.tables && bp.tables.length > 0 && !(bp.sections || []).some((s) => s.table)) {
    for (const t of bp.tables) {
      lines.push(`### ${t.name}`);
      lines.push(tableToMarkdown(t));
      lines.push("");
    }
  }
  return lines.join("\n").trim() + "\n";
}
function tableToMarkdown(table) {
  const headers = table.headers || [];
  if (headers.length === 0) return "";
  const esc = (v) => String(v ?? "").replace(/\|/g, "\\|").replace(/\n/g, " ");
  const out = [
    `| ${headers.map(esc).join(" | ")} |`,
    `| ${headers.map(() => "---").join(" | ")} |`,
    ...(table.rows || []).map((row) => `| ${headers.map((_, i) => esc(row[i])).join(" | ")} |`)
  ];
  return out.join("\n");
}
function escapeCsvCell(val) {
  const s = String(val ?? "");
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}
function buildCsvBuffer(bp) {
  const table = bp.tables?.[0] ?? bp.sections?.find((s) => s.table)?.table;
  if (table && table.headers?.length) {
    const lines = [
      table.headers.map(escapeCsvCell).join(","),
      ...(table.rows || []).map((r) => table.headers.map((_, i) => escapeCsvCell(r[i])).join(","))
    ];
    return Buffer.from("\uFEFF" + lines.join("\r\n"), "utf8");
  }
  const rows = [["Section", "Item", "Value/Detail"]];
  for (const m of bp.keyMetrics || []) {
    rows.push(["Metric", m.label, `${m.value}${m.note ? ` (${m.note})` : ""}`]);
  }
  for (const s of bp.sections || []) {
    for (const p of s.paragraphs || []) rows.push([s.heading, "Paragraph", p]);
    for (const b of s.bullets || []) rows.push([s.heading, "Point", b]);
  }
  return Buffer.from("\uFEFF" + rows.map((r) => r.map(escapeCsvCell).join(",")).join("\r\n"), "utf8");
}
function escapeXml(str) {
  return String(str ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
}
function buildXmlString(bp) {
  if (bp.xmlPayload && bp.xmlPayload.trim().startsWith("<")) {
    return bp.xmlPayload.trim();
  }
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    "<document>",
    `  <title>${escapeXml(bp.title)}</title>`,
    `  <subtitle>${escapeXml(bp.subtitle)}</subtitle>`,
    `  <author>${escapeXml(bp.author || "OmniCreate AI")}</author>`,
    `  <date>${escapeXml(bp.date)}</date>`,
    `  <executiveSummary>${escapeXml(bp.executiveSummary)}</executiveSummary>`,
    "  <metrics>",
    ...(bp.keyMetrics || []).map(
      (m) => `    <metric label="${escapeXml(m.label)}" value="${escapeXml(m.value)}">${escapeXml(m.note || "")}</metric>`
    ),
    "  </metrics>",
    "  <sections>",
    ...(bp.sections || []).flatMap((s) => [
      `    <section heading="${escapeXml(s.heading)}" level="${s.level || 2}">`,
      ...(s.paragraphs || []).map((p) => `      <paragraph>${escapeXml(p)}</paragraph>`),
      ...(s.bullets || []).map((b) => `      <item>${escapeXml(b)}</item>`),
      "    </section>"
    ]),
    "  </sections>",
    "  <tables>",
    ...(bp.tables || []).flatMap((t) => [
      `    <table name="${escapeXml(t.name)}">`,
      ...(t.rows || []).map(
        (r) => `      <row>${t.headers.map((h, i) => `<cell column="${escapeXml(h)}">${escapeXml(String(r[i] ?? ""))}</cell>`).join("")}</row>`
      ),
      "    </table>"
    ]),
    "  </tables>",
    "</document>"
  ];
  return lines.join("\n");
}
function escapeHtml(s) {
  return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
function buildHtmlDocument(bp) {
  const metricsHtml = (bp.keyMetrics || []).map(
    (m) => `<div class="kpi"><div class="kpi-label">${escapeHtml(m.label)}</div><div class="kpi-val">${escapeHtml(m.value)}</div>${m.note ? `<div class="kpi-note">${escapeHtml(m.note)}</div>` : ""}</div>`
  ).join("");
  const renderTable = (t) => `
    <div class="table-wrap">
      ${t.name ? `<h3>${escapeHtml(t.name)}</h3>` : ""}
      <table>
        <thead><tr>${(t.headers || []).map((h) => `<th>${escapeHtml(h)}</th>`).join("")}</tr></thead>
        <tbody>
          ${(t.rows || []).map((row) => `<tr>${(t.headers || []).map((_, i) => `<td>${escapeHtml(String(row[i] ?? ""))}</td>`).join("")}</tr>`).join("")}
        </tbody>
      </table>
    </div>`;
  const sectionsHtml = (bp.sections || []).map(
    (s) => `
      <section>
        <h2>${escapeHtml(s.heading)}</h2>
        ${(s.paragraphs || []).map((p) => `<p>${escapeHtml(p)}</p>`).join("")}
        ${s.bullets?.length ? `<ul>${s.bullets.map((b) => `<li>${escapeHtml(b)}</li>`).join("")}</ul>` : ""}
        ${s.callout ? `<div class="callout">${escapeHtml(s.callout)}</div>` : ""}
        ${s.table ? renderTable(s.table) : ""}
      </section>`
  ).join("");
  const extraTables = (bp.tables || []).length > 0 && !(bp.sections || []).some((s) => s.table) ? bp.tables.map(renderTable).join("") : "";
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
      ${bp.subtitle ? `<p class="subtitle">${escapeHtml(bp.subtitle)}</p>` : ""}
      <div class="meta">${escapeHtml(bp.author || "OmniCreate AI")} \xB7 ${escapeHtml(bp.date)}</div>
    </header>
    <div class="content">
      ${bp.executiveSummary ? `<div class="summary"><strong>Executive Summary</strong><p style="margin:6px 0 0">${escapeHtml(bp.executiveSummary)}</p></div>` : ""}
      ${metricsHtml ? `<div class="kpis">${metricsHtml}</div>` : ""}
      ${sectionsHtml}
      ${extraTables}
    </div>
    <footer><span>Generated by OmniCreate AI</span><span>${escapeHtml(bp.date)}</span></footer>
  </article>
</body>
</html>`;
}
function sanitizeSvgMarkup(rawSvg, title) {
  if (!rawSvg || !rawSvg.includes("<svg")) {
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
  const cleaned = rawSvg.replace(/<script[\s\S]*?<\/script>/gi, "").replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, "").replace(/\son[a-z]+\s*=\s*"[^"]*"/gi, "").replace(/\son[a-z]+\s*=\s*'[^']*'/gi, "").replace(/javascript:/gi, "");
  const match = cleaned.match(/<svg[\s\S]*<\/svg>/i);
  return match ? match[0] : cleaned;
}
function colLetter(index1Based) {
  let n = index1Based;
  let result = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    result = String.fromCharCode(65 + rem) + result;
    n = Math.floor((n - 1) / 26);
  }
  return result;
}
async function buildExcelBuffer(bp) {
  const excelMod = await import("exceljs");
  const ExcelJS = excelMod.default ?? excelMod;
  const wb = new ExcelJS.Workbook();
  wb.creator = "OmniCreate AI";
  wb.created = /* @__PURE__ */ new Date();
  const tables = [];
  for (const t of bp.tables || []) {
    if (t.headers?.length) tables.push(t);
  }
  for (const s of bp.sections || []) {
    if (s.table?.headers?.length && !tables.some((t) => t.name === s.table.name)) {
      tables.push(s.table);
    }
  }
  if (tables.length === 0) {
    tables.push({
      name: "Summary Data",
      headers: ["Section", "Item", "Value / Notes"],
      rows: [
        ...(bp.keyMetrics || []).map((m) => ["Key Metric", m.label, `${m.value}${m.note ? ` \u2014 ${m.note}` : ""}`]),
        ...(bp.sections || []).flatMap(
          (s) => (s.bullets?.length ? s.bullets : s.paragraphs || []).map((line) => [s.heading, "Insight", line])
        )
      ]
    });
  }
  const dash = wb.addWorksheet("Dashboard", { views: [{ showGridLines: false }] });
  dash.getColumn(1).width = 4;
  dash.getColumn(2).width = 28;
  dash.getColumn(3).width = 22;
  dash.getColumn(4).width = 22;
  dash.getColumn(5).width = 24;
  dash.getColumn(6).width = 24;
  dash.mergeCells("B2:F2");
  const titleCell = dash.getCell("B2");
  titleCell.value = bp.title;
  titleCell.font = { name: "Calibri", size: 20, bold: true, color: { argb: `FF${INK}` } };
  dash.getRow(2).height = 34;
  dash.mergeCells("B3:F3");
  const subCell = dash.getCell("B3");
  subCell.value = `${bp.subtitle || "Executive Workbook & Automated Calculations"}  \xB7  ${bp.date}`;
  subCell.font = { name: "Calibri", size: 11, color: { argb: `FF${MUTED}` } };
  for (let c = 2; c <= 4; c++) {
    dash.getCell(4, c).fill = { type: "pattern", pattern: "solid", fgColor: { argb: `FF${EMERALD}` } };
  }
  for (let c = 5; c <= 6; c++) {
    dash.getCell(4, c).fill = { type: "pattern", pattern: "solid", fgColor: { argb: `FF${PURPLE}` } };
  }
  dash.getRow(4).height = 4;
  if (bp.executiveSummary) {
    dash.mergeCells("B6:F7");
    const sumCell = dash.getCell("B6");
    sumCell.value = bp.executiveSummary;
    sumCell.alignment = { wrapText: true, vertical: "middle", horizontal: "left" };
    sumCell.font = { name: "Calibri", size: 10.5, color: { argb: `FF${INK}` } };
    sumCell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: `FF${PURPLE_LIGHT}` } };
    sumCell.border = {
      top: { style: "thin", color: { argb: "FFDDD6FE" } },
      bottom: { style: "thin", color: { argb: "FFDDD6FE" } },
      left: { style: "thin", color: { argb: "FFDDD6FE" } },
      right: { style: "thin", color: { argb: "FFDDD6FE" } }
    };
    dash.getRow(6).height = 28;
    dash.getRow(7).height = 28;
  }
  const kpis = (bp.keyMetrics || []).slice(0, 5);
  if (kpis.length > 0) {
    dash.getRow(9).height = 18;
    dash.getRow(10).height = 28;
    dash.getRow(11).height = 18;
    kpis.forEach((k, idx) => {
      const col = 2 + idx;
      const lbl = dash.getCell(9, col);
      lbl.value = k.label;
      lbl.font = { name: "Calibri", size: 9.5, color: { argb: `FF${MUTED}` }, bold: true };
      lbl.fill = { type: "pattern", pattern: "solid", fgColor: { argb: `FF${EMERALD_LIGHT}` } };
      lbl.alignment = { horizontal: "left", vertical: "bottom" };
      const val = dash.getCell(10, col);
      val.value = k.value;
      val.font = { name: "Calibri", size: 16, bold: true, color: { argb: `FF${EMERALD_DEEP}` } };
      val.fill = { type: "pattern", pattern: "solid", fgColor: { argb: `FF${EMERALD_LIGHT}` } };
      val.alignment = { horizontal: "left", vertical: "middle" };
      const note = dash.getCell(11, col);
      note.value = k.note || "";
      note.font = { name: "Calibri", size: 8.5, color: { argb: `FF${PURPLE_DEEP}` } };
      note.fill = { type: "pattern", pattern: "solid", fgColor: { argb: `FF${EMERALD_LIGHT}` } };
      note.alignment = { horizontal: "left", vertical: "top" };
    });
  }
  const dirStartRow = 13;
  dash.getCell(dirStartRow, 2).value = "Sheet Name";
  dash.getCell(dirStartRow, 3).value = "Total Rows";
  dash.getCell(dirStartRow, 4).value = "Total Columns";
  dash.getCell(dirStartRow, 5).value = "Numeric Sum (First Metric)";
  dash.getCell(dirStartRow, 6).value = "Average Value";
  for (let c = 2; c <= 6; c++) {
    const cell = dash.getCell(dirStartRow, c);
    cell.font = { name: "Calibri", size: 10, bold: true, color: { argb: "FFFFFFFF" } };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: `FF${EMERALD_DEEP}` } };
    cell.alignment = { vertical: "middle", horizontal: c === 2 ? "left" : "right" };
  }
  dash.getRow(dirStartRow).height = 24;
  const usedSheetNames = /* @__PURE__ */ new Set(["Dashboard"]);
  const safeSheetName = (raw, idx) => {
    const cleaned = (raw || `Data ${idx + 1}`).replace(/[\\/*?:[\]]/g, " ").trim().slice(0, 28) || `Data ${idx + 1}`;
    let candidate = cleaned;
    let n = 2;
    while (usedSheetNames.has(candidate.toLowerCase())) {
      candidate = `${cleaned.slice(0, 24)} ${n}`;
      n++;
    }
    usedSheetNames.add(candidate.toLowerCase());
    return candidate;
  };
  tables.forEach((table, tIdx) => {
    const sheetName = safeSheetName(table.name, tIdx);
    const ws = wb.addWorksheet(sheetName, {
      views: [{ state: "frozen", ySplit: 1 }]
    });
    const headers = [...table.headers || []];
    const hasCalculatedCol = table.calculatedColumn && table.calculatedColumn.header && table.calculatedColumn.formulaPattern;
    if (hasCalculatedCol) {
      headers.push(table.calculatedColumn.header);
    }
    const headerRow = ws.addRow(headers);
    headerRow.height = 26;
    headerRow.eachCell((cell) => {
      cell.font = { name: "Calibri", size: 10.5, bold: true, color: { argb: "FFFFFFFF" } };
      cell.fill = {
        type: "pattern",
        pattern: "solid",
        fgColor: { argb: tIdx % 2 === 0 ? `FF${EMERALD_DEEP}` : `FF${PURPLE_DEEP}` }
      };
      cell.alignment = { vertical: "middle", horizontal: "left", wrapText: true };
      cell.border = {
        bottom: { style: "medium", color: { argb: `FF${EMERALD}` } }
      };
    });
    const numericColIndexes = /* @__PURE__ */ new Set();
    const rows = table.rows || [];
    rows.forEach((rawRow, rIdx) => {
      const excelRowNum = rIdx + 2;
      const converted = table.headers.map((_, cIdx) => {
        const v = rawRow[cIdx];
        if (typeof v === "number" && Number.isFinite(v)) {
          numericColIndexes.add(cIdx);
          return v;
        }
        if (typeof v === "string") {
          const trimmed = v.trim();
          const numCandidate = trimmed.replace(/[$,%]/g, "").replace(/,/g, "");
          if (numCandidate && /^-?\d+(\.\d+)?$/.test(numCandidate) && !trimmed.startsWith("0") && !/^\d{4}-\d{2}/.test(trimmed)) {
            if (trimmed.startsWith("$") || trimmed.endsWith("%") || trimmed.includes(",")) {
              numericColIndexes.add(cIdx);
              return Number(numCandidate) * (trimmed.endsWith("%") ? 0.01 : 1);
            }
          }
          return v;
        }
        return v ?? "";
      });
      const row = ws.addRow(converted);
      row.height = 21;
      converted.forEach((val, cIdx) => {
        const cell = row.getCell(cIdx + 1);
        const orig = rawRow[cIdx];
        cell.font = { name: "Calibri", size: 10, color: { argb: `FF${INK}` } };
        if (rIdx % 2 === 1) {
          cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: `FF${ALT_ROW}` } };
        }
        cell.border = {
          bottom: { style: "thin", color: { argb: `FF${BORDER}` } }
        };
        if (typeof val === "number") {
          cell.alignment = { horizontal: "right", vertical: "middle" };
          if (typeof orig === "string" && orig.includes("$")) {
            cell.numFmt = "$#,##0.00";
          } else if (typeof orig === "string" && orig.includes("%")) {
            cell.numFmt = "0.0%";
          } else {
            cell.numFmt = Number.isInteger(val) ? "#,##0" : "#,##0.00";
          }
        } else {
          cell.alignment = { horizontal: "left", vertical: "middle", wrapText: true };
        }
      });
      if (hasCalculatedCol) {
        const formulaStr = table.calculatedColumn.formulaPattern.replace(/^=/, "").replace(/\{r\}/g, String(excelRowNum));
        const calcCell = row.getCell(headers.length);
        calcCell.value = { formula: formulaStr };
        calcCell.font = { name: "Calibri", size: 10, bold: true, color: { argb: `FF${PURPLE_DEEP}` } };
        calcCell.alignment = { horizontal: "right", vertical: "middle" };
        if (table.calculatedColumn.format === "currency") calcCell.numFmt = "$#,##0.00";
        else if (table.calculatedColumn.format === "percent") calcCell.numFmt = "0.0%";
        else calcCell.numFmt = "#,##0.00";
      }
    });
    const lastDataRow = rows.length + 1;
    if (rows.length > 0 && numericColIndexes.size > 0) {
      const totalRow = ws.addRow([]);
      totalRow.height = 24;
      totalRow.getCell(1).value = "TOTAL / SUMMARY";
      totalRow.getCell(1).font = { name: "Calibri", size: 10, bold: true, color: { argb: `FF${EMERALD_DEEP}` } };
      for (let cIdx = 0; cIdx < table.headers.length; cIdx++) {
        const colL = colLetter(cIdx + 1);
        const cell = totalRow.getCell(cIdx + 1);
        cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: `FF${EMERALD_LIGHT}` } };
        cell.border = {
          top: { style: "thin", color: { argb: `FF${EMERALD}` } },
          bottom: { style: "double", color: { argb: `FF${EMERALD_DEEP}` } }
        };
        if (numericColIndexes.has(cIdx)) {
          cell.value = { formula: `SUM(${colL}2:${colL}${lastDataRow})` };
          cell.font = { name: "Calibri", size: 10, bold: true, color: { argb: `FF${EMERALD_DEEP}` } };
          cell.alignment = { horizontal: "right", vertical: "middle" };
          cell.numFmt = "#,##0.00";
        }
      }
      const avgRow = ws.addRow([]);
      avgRow.height = 22;
      avgRow.getCell(1).value = "AVERAGE";
      avgRow.getCell(1).font = { name: "Calibri", size: 10, bold: true, color: { argb: `FF${PURPLE_DEEP}` } };
      for (let cIdx = 0; cIdx < table.headers.length; cIdx++) {
        const colL = colLetter(cIdx + 1);
        const cell = avgRow.getCell(cIdx + 1);
        cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: `FF${PURPLE_LIGHT}` } };
        if (numericColIndexes.has(cIdx)) {
          cell.value = { formula: `AVERAGE(${colL}2:${colL}${lastDataRow})` };
          cell.font = { name: "Calibri", size: 10, bold: true, color: { argb: `FF${PURPLE_DEEP}` } };
          cell.alignment = { horizontal: "right", vertical: "middle" };
          cell.numFmt = "#,##0.00";
        }
      }
    }
    headers.forEach((h, cIdx) => {
      let maxLen = h.length + 4;
      for (const r of rows.slice(0, 60)) {
        const len = String(r[cIdx] ?? "").length;
        if (len > maxLen) maxLen = len;
      }
      ws.getColumn(cIdx + 1).width = Math.min(Math.max(maxLen + 3, 14), 48);
    });
    if (rows.length > 0) {
      ws.autoFilter = {
        from: { row: 1, column: 1 },
        to: { row: lastDataRow, column: headers.length }
      };
    }
    const dirRow = dirStartRow + 1 + tIdx;
    const escapedSheet = `'${sheetName.replace(/'/g, "''")}'`;
    const firstNumColIdx = Array.from(numericColIndexes).sort((a, b) => a - b)[0];
    dash.getCell(dirRow, 2).value = sheetName;
    dash.getCell(dirRow, 2).font = { name: "Calibri", size: 10, bold: true, color: { argb: `FF${INK}` } };
    dash.getCell(dirRow, 3).value = { formula: `COUNTA(${escapedSheet}!A2:A${Math.max(lastDataRow, 2)})` };
    dash.getCell(dirRow, 3).alignment = { horizontal: "right" };
    dash.getCell(dirRow, 4).value = headers.length;
    dash.getCell(dirRow, 4).alignment = { horizontal: "right" };
    if (firstNumColIdx !== void 0 && rows.length > 0) {
      const fCol = colLetter(firstNumColIdx + 1);
      dash.getCell(dirRow, 5).value = { formula: `SUM(${escapedSheet}!${fCol}2:${fCol}${lastDataRow})` };
      dash.getCell(dirRow, 5).numFmt = "#,##0.00";
      dash.getCell(dirRow, 5).alignment = { horizontal: "right" };
      dash.getCell(dirRow, 6).value = { formula: `AVERAGE(${escapedSheet}!${fCol}2:${fCol}${lastDataRow})` };
      dash.getCell(dirRow, 6).numFmt = "#,##0.00";
      dash.getCell(dirRow, 6).alignment = { horizontal: "right" };
    } else {
      dash.getCell(dirRow, 5).value = "\u2014";
      dash.getCell(dirRow, 5).alignment = { horizontal: "right" };
      dash.getCell(dirRow, 6).value = "\u2014";
      dash.getCell(dirRow, 6).alignment = { horizontal: "right" };
    }
    for (let c = 2; c <= 6; c++) {
      dash.getCell(dirRow, c).border = { bottom: { style: "thin", color: { argb: `FF${BORDER}` } } };
    }
    dash.getRow(dirRow).height = 22;
  });
  const notesStart = dirStartRow + tables.length + 3;
  dash.getCell(notesStart, 2).value = "Document Highlights & Notes";
  dash.getCell(notesStart, 2).font = { name: "Calibri", size: 12, bold: true, color: { argb: `FF${INK}` } };
  let curRow = notesStart + 1;
  for (const s of (bp.sections || []).slice(0, 6)) {
    dash.mergeCells(curRow, 2, curRow, 6);
    const cell = dash.getCell(curRow, 2);
    cell.value = `${s.heading}: ${(s.bullets?.[0] || s.paragraphs?.[0] || "").slice(0, 220)}`;
    cell.font = { name: "Calibri", size: 10, color: { argb: `FF${MUTED}` } };
    cell.alignment = { wrapText: true, vertical: "middle" };
    dash.getRow(curRow).height = 22;
    curRow++;
  }
  const arr = await wb.xlsx.writeBuffer();
  return Buffer.from(arr);
}
async function buildDocxBuffer(bp) {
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
    WidthType
  } = await import("docx");
  const children = [];
  children.push(
    new Paragraph({
      spacing: { after: 80 },
      children: [
        new TextRun({
          text: "OMNICREATE AI STUDIO",
          bold: true,
          size: 18,
          color: EMERALD_DEEP,
          font: "Calibri"
        })
      ]
    })
  );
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
          font: "Calibri"
        })
      ]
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
            color: "475569",
            font: "Calibri"
          })
        ]
      })
    );
  }
  children.push(
    new Paragraph({
      spacing: { after: 280 },
      border: {
        bottom: { color: EMERALD, size: 18, style: BorderStyle.SINGLE, space: 10 }
      },
      children: [
        new TextRun({
          text: `${bp.author || "OmniCreate AI"}  \xB7  ${bp.date}`,
          size: 20,
          color: MUTED,
          font: "Calibri"
        })
      ]
    })
  );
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
                  top: { style: BorderStyle.SINGLE, size: 6, color: "DDD6FE" },
                  bottom: { style: BorderStyle.SINGLE, size: 6, color: "DDD6FE" },
                  left: { style: BorderStyle.SINGLE, size: 18, color: PURPLE },
                  right: { style: BorderStyle.SINGLE, size: 6, color: "DDD6FE" }
                },
                children: [
                  new Paragraph({
                    spacing: { after: 80 },
                    children: [
                      new TextRun({ text: "Executive Summary", bold: true, size: 22, color: PURPLE_DEEP })
                    ]
                  }),
                  new Paragraph({
                    children: [new TextRun({ text: bp.executiveSummary, size: 21, color: INK })]
                  })
                ]
              })
            ]
          })
        ]
      })
    );
    children.push(new Paragraph({ spacing: { after: 220 } }));
  }
  if (bp.keyMetrics?.length) {
    children.push(
      new Paragraph({
        heading: HeadingLevel.HEADING_2,
        spacing: { before: 120, after: 120 },
        children: [new TextRun({ text: "Key Metrics Snapshot", bold: true, color: INK })]
      })
    );
    const metricRow = new TableRow({
      children: bp.keyMetrics.slice(0, 4).map(
        (m) => new TableCell({
          shading: { fill: EMERALD_LIGHT, type: ShadingType.CLEAR },
          margins: { top: 140, bottom: 140, left: 160, right: 160 },
          borders: {
            top: { style: BorderStyle.SINGLE, size: 4, color: "A7F3D0" },
            bottom: { style: BorderStyle.SINGLE, size: 4, color: "A7F3D0" },
            left: { style: BorderStyle.SINGLE, size: 4, color: "A7F3D0" },
            right: { style: BorderStyle.SINGLE, size: 4, color: "A7F3D0" }
          },
          children: [
            new Paragraph({
              spacing: { after: 40 },
              children: [new TextRun({ text: m.label, size: 17, color: MUTED })]
            }),
            new Paragraph({
              spacing: { after: 20 },
              children: [new TextRun({ text: m.value, bold: true, size: 30, color: EMERALD_DEEP })]
            }),
            ...m.note ? [
              new Paragraph({
                children: [new TextRun({ text: m.note, size: 16, color: PURPLE_DEEP })]
              })
            ] : []
          ]
        })
      )
    });
    children.push(
      new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        rows: [metricRow]
      })
    );
    children.push(new Paragraph({ spacing: { after: 220 } }));
  }
  const makeDocxTable = (t) => new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    rows: [
      new TableRow({
        tableHeader: true,
        children: (t.headers || []).map(
          (h) => new TableCell({
            shading: { fill: EMERALD_DEEP, type: ShadingType.CLEAR },
            margins: { top: 100, bottom: 100, left: 120, right: 120 },
            borders: {
              top: { style: BorderStyle.SINGLE, size: 4, color: EMERALD_DEEP },
              bottom: { style: BorderStyle.SINGLE, size: 8, color: EMERALD },
              left: { style: BorderStyle.NONE },
              right: { style: BorderStyle.NONE }
            },
            children: [
              new Paragraph({
                children: [new TextRun({ text: h, bold: true, color: "FFFFFF", size: 19 })]
              })
            ]
          })
        )
      }),
      ...(t.rows || []).map(
        (row, rIdx) => new TableRow({
          children: (t.headers || []).map(
            (_, cIdx) => new TableCell({
              shading: rIdx % 2 === 1 ? { fill: ALT_ROW, type: ShadingType.CLEAR } : void 0,
              margins: { top: 80, bottom: 80, left: 120, right: 120 },
              borders: {
                top: { style: BorderStyle.NONE },
                bottom: { style: BorderStyle.SINGLE, size: 4, color: BORDER },
                left: { style: BorderStyle.NONE },
                right: { style: BorderStyle.NONE }
              },
              children: [
                new Paragraph({
                  children: [new TextRun({ text: String(row[cIdx] ?? ""), size: 19, color: INK })]
                })
              ]
            })
          )
        })
      )
    ]
  });
  for (const s of bp.sections || []) {
    const level = s.level === 1 ? HeadingLevel.HEADING_1 : s.level === 3 ? HeadingLevel.HEADING_3 : HeadingLevel.HEADING_2;
    children.push(
      new Paragraph({
        heading: level,
        spacing: { before: 240, after: 100 },
        children: [new TextRun({ text: s.heading, bold: true, color: s.level === 1 ? EMERALD_DEEP : INK })]
      })
    );
    for (const p of s.paragraphs || []) {
      children.push(
        new Paragraph({
          spacing: { after: 120, line: 300 },
          children: [new TextRun({ text: p, size: 21, color: INK })]
        })
      );
    }
    for (const b of s.bullets || []) {
      children.push(
        new Paragraph({
          bullet: { level: 0 },
          spacing: { after: 60 },
          children: [new TextRun({ text: b, size: 21, color: INK })]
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
            new TextRun({ text: "Takeaway: ", bold: true, color: EMERALD_DEEP, size: 20 }),
            new TextRun({ text: s.callout, color: "065F46", size: 20 })
          ]
        })
      );
    }
    if (s.table?.headers?.length) {
      children.push(makeDocxTable(s.table));
      children.push(new Paragraph({ spacing: { after: 140 } }));
    }
  }
  if (bp.tables?.length && !(bp.sections || []).some((s) => s.table)) {
    for (const t of bp.tables) {
      children.push(
        new Paragraph({
          heading: HeadingLevel.HEADING_2,
          spacing: { before: 220, after: 100 },
          children: [new TextRun({ text: t.name, bold: true, color: INK })]
        })
      );
      children.push(makeDocxTable(t));
      children.push(new Paragraph({ spacing: { after: 160 } }));
    }
  }
  const doc = new Document({
    creator: "OmniCreate AI",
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
                  new TextRun({ text: `${bp.title}  \xB7  OmniCreate AI`, size: 16, color: MUTED })
                ]
              })
            ]
          })
        },
        footers: {
          default: new Footer({
            children: [
              new Paragraph({
                alignment: AlignmentType.RIGHT,
                children: [
                  new TextRun({ text: "Page ", size: 16, color: MUTED }),
                  new TextRun({ children: [PageNumber.CURRENT], size: 16, color: MUTED }),
                  new TextRun({ text: " of ", size: 16, color: MUTED }),
                  new TextRun({ children: [PageNumber.TOTAL_PAGES], size: 16, color: MUTED })
                ]
              })
            ]
          })
        },
        children
      }
    ]
  });
  return await Packer.toBuffer(doc);
}
async function buildPptxBuffer(bp) {
  const pptxMod = await import("pptxgenjs");
  const PptxGenJSCtor = pptxMod.default ?? pptxMod;
  const pptx = new PptxGenJSCtor();
  pptx.layout = "LAYOUT_WIDE";
  pptx.author = "OmniCreate AI";
  pptx.title = bp.title;
  pptx.subject = bp.subtitle;
  const slides = bp.slides?.length ? bp.slides : [
    { layout: "title", title: bp.title, subtitle: bp.subtitle },
    ...bp.keyMetrics?.length ? [
      {
        layout: "metrics",
        title: "Key Metrics Overview",
        metrics: bp.keyMetrics.map((m) => ({ label: m.label, value: m.value, delta: m.note }))
      }
    ] : [],
    ...(bp.sections || []).map((s) => ({
      layout: "bullets",
      title: s.heading,
      bullets: s.bullets?.length ? s.bullets : s.paragraphs || []
    })),
    { layout: "closing", title: "Summary & Next Steps", bullets: [bp.executiveSummary] }
  ];
  const addBrandChrome = (slide, slideNum, total) => {
    slide.addShape(pptx.ShapeType.rect, { x: 0, y: 0, w: 8.5, h: 0.08, fill: { color: EMERALD } });
    slide.addShape(pptx.ShapeType.rect, { x: 8.5, y: 0, w: 4.83, h: 0.08, fill: { color: PURPLE } });
    slide.addText("OmniCreate AI", {
      x: 0.65,
      y: 7.02,
      w: 3,
      h: 0.3,
      fontSize: 9,
      color: MUTED,
      fontFace: "Calibri"
    });
    slide.addText(`${slideNum} / ${total}`, {
      x: 11.4,
      y: 7.02,
      w: 1.3,
      h: 0.3,
      align: "right",
      fontSize: 9,
      color: MUTED,
      fontFace: "Calibri"
    });
  };
  slides.forEach((spec, idx) => {
    const slide = pptx.addSlide();
    const isCover = spec.layout === "title" || idx === 0;
    if (isCover) {
      slide.background = { color: INK };
      slide.addShape(pptx.ShapeType.rect, { x: 0, y: 0, w: 13.33, h: 0.14, fill: { color: EMERALD } });
      slide.addShape(pptx.ShapeType.rect, { x: 9.8, y: -0.5, w: 4.2, h: 8.5, fill: { color: "1F2233" }, rotate: 8 });
      slide.addShape(pptx.ShapeType.rect, { x: 0.85, y: 1.85, w: 1.1, h: 0.08, fill: { color: EMERALD } });
      slide.addShape(pptx.ShapeType.rect, { x: 2.05, y: 1.85, w: 0.55, h: 0.08, fill: { color: PURPLE } });
      slide.addText(spec.title || bp.title, {
        x: 0.85,
        y: 2.2,
        w: 9.6,
        h: 1.9,
        fontSize: 40,
        bold: true,
        color: "FFFFFF",
        fontFace: "Calibri",
        valign: "top"
      });
      slide.addText(spec.subtitle || bp.subtitle || "Generated Presentation Deck", {
        x: 0.85,
        y: 4.25,
        w: 8.8,
        h: 0.9,
        fontSize: 18,
        color: "CBD5E1",
        fontFace: "Calibri"
      });
      slide.addText(`${bp.author || "OmniCreate AI"}  \xB7  ${bp.date}`, {
        x: 0.85,
        y: 6.2,
        w: 6,
        h: 0.4,
        fontSize: 12,
        color: EMERALD,
        fontFace: "Calibri"
      });
    } else {
      slide.background = { color: "FAFAFC" };
      addBrandChrome(slide, idx + 1, slides.length);
      slide.addText(spec.title, {
        x: 0.65,
        y: 0.45,
        w: 11.9,
        h: 0.75,
        fontSize: 28,
        bold: true,
        color: INK,
        fontFace: "Calibri"
      });
      if (spec.subtitle) {
        slide.addText(spec.subtitle, {
          x: 0.65,
          y: 1.15,
          w: 11.5,
          h: 0.4,
          fontSize: 13.5,
          color: MUTED,
          fontFace: "Calibri"
        });
      }
      if (spec.layout === "metrics" && spec.metrics?.length) {
        const items = spec.metrics.slice(0, 4);
        const cardW = (12 - 0.3 * (items.length - 1)) / items.length;
        items.forEach((m, mi) => {
          const x = 0.65 + mi * (cardW + 0.3);
          slide.addShape(pptx.ShapeType.roundRect, {
            x,
            y: 2,
            w: cardW,
            h: 2.7,
            rectRadius: 0.14,
            fill: { color: mi % 2 === 0 ? EMERALD_LIGHT : PURPLE_LIGHT },
            line: { color: mi % 2 === 0 ? "A7F3D0" : "DDD6FE", width: 1 }
          });
          slide.addText(m.label, {
            x: x + 0.25,
            y: 2.35,
            w: cardW - 0.5,
            h: 0.5,
            fontSize: 13,
            bold: true,
            color: MUTED
          });
          slide.addText(m.value, {
            x: x + 0.25,
            y: 2.95,
            w: cardW - 0.5,
            h: 0.9,
            fontSize: 32,
            bold: true,
            color: mi % 2 === 0 ? EMERALD_DEEP : PURPLE_DEEP
          });
          if (m.delta) {
            slide.addText(m.delta, {
              x: x + 0.25,
              y: 3.95,
              w: cardW - 0.5,
              h: 0.4,
              fontSize: 12,
              color: INK
            });
          }
        });
      } else if (spec.layout === "two-column") {
        const left = (spec.bullets || []).map((t) => ({ text: t, options: { bullet: true, breakLine: true } }));
        const right = (spec.rightBullets || []).map((t) => ({ text: t, options: { bullet: true, breakLine: true } }));
        slide.addShape(pptx.ShapeType.roundRect, {
          x: 0.65,
          y: 1.75,
          w: 5.8,
          h: 4.8,
          rectRadius: 0.12,
          fill: { color: "FFFFFF" },
          line: { color: BORDER, width: 1 }
        });
        slide.addText(left, { x: 0.95, y: 2.05, w: 5.2, h: 4.2, fontSize: 15, color: INK, valign: "top", paraSpaceAfter: 10 });
        slide.addShape(pptx.ShapeType.roundRect, {
          x: 6.85,
          y: 1.75,
          w: 5.8,
          h: 4.8,
          rectRadius: 0.12,
          fill: { color: "FFFFFF" },
          line: { color: BORDER, width: 1 }
        });
        slide.addText(right, { x: 7.15, y: 2.05, w: 5.2, h: 4.2, fontSize: 15, color: INK, valign: "top", paraSpaceAfter: 10 });
      } else if (spec.layout === "table" && spec.table?.headers?.length) {
        const tblRows = [
          spec.table.headers.map((h) => ({
            text: h,
            options: { bold: true, color: "FFFFFF", fill: { color: EMERALD_DEEP }, fontSize: 11.5 }
          })),
          ...(spec.table.rows || []).slice(0, 12).map(
            (row, ri) => spec.table.headers.map((_, ci) => ({
              text: String(row[ci] ?? ""),
              options: {
                color: INK,
                fill: { color: ri % 2 === 1 ? ALT_ROW : "FFFFFF" },
                fontSize: 10.5
              }
            }))
          )
        ];
        slide.addTable(tblRows, {
          x: 0.65,
          y: 1.75,
          w: 12,
          border: { pt: 0.5, color: BORDER },
          margin: 0.08
        });
      } else if (spec.layout === "chart" && spec.chart?.labels?.length && spec.chart?.values?.length) {
        const chartType = spec.chart.type === "line" ? pptx.ChartType.line : spec.chart.type === "pie" ? pptx.ChartType.pie : pptx.ChartType.bar;
        slide.addChart(
          chartType,
          [
            {
              name: spec.chart.seriesName || "Value",
              labels: spec.chart.labels,
              values: spec.chart.values
            }
          ],
          {
            x: 0.8,
            y: 1.75,
            w: 11.7,
            h: 4.85,
            showTitle: true,
            title: spec.chart.title,
            chartColors: [EMERALD, PURPLE, "059669", "7C3AED", "34D399", "A78BFA"],
            showLegend: spec.chart.type === "pie"
          }
        );
      } else {
        slide.addShape(pptx.ShapeType.roundRect, {
          x: 0.65,
          y: 1.75,
          w: 12,
          h: 4.85,
          rectRadius: 0.14,
          fill: { color: "FFFFFF" },
          line: { color: BORDER, width: 1 }
        });
        const items = (spec.bullets || []).map((b) => ({ text: b, options: { bullet: true, breakLine: true } }));
        slide.addText(items.length ? items : [{ text: bp.executiveSummary || "Content summary" }], {
          x: 1.05,
          y: 2.1,
          w: 11.2,
          h: 4.2,
          fontSize: 16.5,
          color: INK,
          valign: "top",
          paraSpaceAfter: 12
        });
      }
    }
    if (spec.speakerNotes) {
      slide.addNotes(spec.speakerNotes);
    }
  });
  const out = await pptx.write({ outputType: "nodebuffer" });
  return Buffer.from(out);
}
async function buildPdfBuffer(bp) {
  const pdfMod = await import("pdfkit");
  const PDFDocument = pdfMod.default ?? pdfMod;
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: "A4",
      margin: 50,
      bufferPages: true,
      info: {
        Title: bp.title,
        Author: bp.author || "OmniCreate AI",
        Subject: bp.subtitle || "AI Generated Report"
      }
    });
    const chunks = [];
    doc.on("data", (chunk) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
    const pageW = doc.page.width - 100;
    doc.rect(0, 0, doc.page.width * 0.62, 7).fill(`#${EMERALD}`);
    doc.rect(doc.page.width * 0.62, 0, doc.page.width * 0.38, 7).fill(`#${PURPLE}`);
    doc.fontSize(9.5).fillColor(`#${EMERALD_DEEP}`).font("Helvetica-Bold").text("OMNICREATE AI STUDIO REPORT", 50, 46);
    doc.moveDown(0.5);
    doc.fontSize(24).fillColor(`#${INK}`).font("Helvetica-Bold").text(bp.title, { width: pageW });
    if (bp.subtitle) {
      doc.moveDown(0.25);
      doc.fontSize(12).fillColor("#475569").font("Helvetica").text(bp.subtitle, { width: pageW });
    }
    doc.moveDown(0.35);
    doc.fontSize(9.5).fillColor(`#${MUTED}`).font("Helvetica").text(`${bp.author || "OmniCreate AI"}  \xB7  ${bp.date}`);
    const lineY = doc.y + 10;
    doc.moveTo(50, lineY).lineTo(50 + pageW, lineY).strokeColor(`#${BORDER}`).lineWidth(1).stroke();
    doc.y = lineY + 18;
    if (bp.executiveSummary) {
      const boxY = doc.y;
      const textHeight = doc.font("Helvetica").fontSize(10).heightOfString(bp.executiveSummary, { width: pageW - 28 });
      const boxH = textHeight + 38;
      doc.roundedRect(50, boxY, pageW, boxH, 8).fillAndStroke(`#${PURPLE_LIGHT}`, "#DDD6FE");
      doc.font("Helvetica-Bold").fontSize(10).fillColor(`#${PURPLE_DEEP}`).text("Executive Summary", 64, boxY + 12);
      doc.font("Helvetica").fontSize(10).fillColor(`#${INK}`).text(bp.executiveSummary, 64, boxY + 28, { width: pageW - 28 });
      doc.y = boxY + boxH + 18;
    }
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
        doc.roundedRect(x, startY, cardW, 58, 6).fillAndStroke(`#${EMERALD_LIGHT}`, "#A7F3D0");
        doc.font("Helvetica").fontSize(8).fillColor(`#${MUTED}`).text(m.label, x + 8, startY + 9, { width: cardW - 16, lineBreak: false, ellipsis: true });
        doc.font("Helvetica-Bold").fontSize(14).fillColor(`#${EMERALD_DEEP}`).text(m.value, x + 8, startY + 23, { width: cardW - 16, lineBreak: false, ellipsis: true });
        if (m.note) {
          doc.font("Helvetica").fontSize(7.5).fillColor(`#${PURPLE_DEEP}`).text(m.note, x + 8, startY + 42, { width: cardW - 16, lineBreak: false, ellipsis: true });
        }
      });
      doc.y = startY + 74;
    }
    const drawPdfTable = (t) => {
      if (!t.headers?.length) return;
      const colW = pageW / t.headers.length;
      const checkPage = (h) => {
        if (doc.y + h > doc.page.height - 65) doc.addPage();
      };
      if (t.name) {
        checkPage(24);
        doc.font("Helvetica-Bold").fontSize(11).fillColor(`#${INK}`).text(t.name, 50, doc.y);
        doc.moveDown(0.3);
      }
      checkPage(26);
      const hy = doc.y;
      doc.rect(50, hy, pageW, 22).fill(`#${EMERALD_DEEP}`);
      t.headers.forEach((h, i) => {
        doc.font("Helvetica-Bold").fontSize(8.5).fillColor("#FFFFFF").text(h, 50 + i * colW + 5, hy + 6, {
          width: colW - 10,
          lineBreak: false,
          ellipsis: true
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
          doc.font("Helvetica").fontSize(8.5).fillColor(`#${INK}`).text(String(row[ci] ?? ""), 50 + ci * colW + 5, ry + 5, {
            width: colW - 10,
            lineBreak: false,
            ellipsis: true
          });
        });
        doc.moveTo(50, ry + 20).lineTo(50 + pageW, ry + 20).strokeColor(`#${BORDER}`).lineWidth(0.5).stroke();
        doc.y = ry + 20;
      }
      doc.moveDown(0.8);
    };
    for (const s of bp.sections || []) {
      if (doc.y > doc.page.height - 110) doc.addPage();
      doc.font("Helvetica-Bold").fontSize(s.level === 1 ? 15 : 13).fillColor(s.level === 1 ? `#${EMERALD_DEEP}` : `#${INK}`).text(s.heading, 50, doc.y);
      doc.moveDown(0.35);
      for (const p of s.paragraphs || []) {
        doc.font("Helvetica").fontSize(10).fillColor(`#${INK}`).text(p, 50, doc.y, { width: pageW, lineGap: 2.5 });
        doc.moveDown(0.45);
      }
      for (const b of s.bullets || []) {
        if (doc.y > doc.page.height - 70) doc.addPage();
        doc.font("Helvetica").fontSize(10).fillColor(`#${INK}`).text(`\u2022  ${b}`, 58, doc.y, { width: pageW - 12, lineGap: 2 });
        doc.moveDown(0.25);
      }
      if (s.callout) {
        doc.moveDown(0.2);
        const cy = doc.y;
        const ch = doc.font("Helvetica").fontSize(9.5).heightOfString(s.callout, { width: pageW - 24 }) + 18;
        doc.roundedRect(50, cy, pageW, ch, 5).fillAndStroke(`#${EMERALD_LIGHT}`, "#A7F3D0");
        doc.font("Helvetica-Bold").fontSize(9.5).fillColor(`#${EMERALD_DEEP}`).text(`Takeaway: ${s.callout}`, 62, cy + 9, { width: pageW - 24 });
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
    const range = doc.bufferedPageRange();
    for (let i = 0; i < range.count; i++) {
      doc.switchToPage(range.start + i);
      doc.font("Helvetica").fontSize(8.5).fillColor(`#${MUTED}`).text(
        `OmniCreate AI  \xB7  ${bp.title.slice(0, 48)}  \xB7  Page ${i + 1} of ${range.count}`,
        50,
        doc.page.height - 34,
        { width: pageW, align: "center", lineBreak: false }
      );
    }
    doc.end();
  });
}
async function generateOutputArtifact(format, bp) {
  const previewMarkdown = buildMarkdownFromBlueprint(bp);
  switch (format) {
    case "pdf": {
      const buffer = await buildPdfBuffer(bp);
      return {
        buffer,
        mimeType: "application/pdf",
        extension: "pdf",
        fileName: slugifyFileName(bp.title, "pdf"),
        previewMarkdown
      };
    }
    case "docx": {
      const buffer = await buildDocxBuffer(bp);
      return {
        buffer,
        mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        extension: "docx",
        fileName: slugifyFileName(bp.title, "docx"),
        previewMarkdown
      };
    }
    case "xlsx": {
      const buffer = await buildExcelBuffer(bp);
      return {
        buffer,
        mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        extension: "xlsx",
        fileName: slugifyFileName(bp.title, "xlsx"),
        previewMarkdown
      };
    }
    case "pptx": {
      const buffer = await buildPptxBuffer(bp);
      return {
        buffer,
        mimeType: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        extension: "pptx",
        fileName: slugifyFileName(bp.title, "pptx"),
        previewMarkdown
      };
    }
    case "csv": {
      const buffer = buildCsvBuffer(bp);
      return {
        buffer,
        mimeType: "text/csv; charset=utf-8",
        extension: "csv",
        fileName: slugifyFileName(bp.title, "csv"),
        previewMarkdown,
        previewText: buffer.toString("utf8").replace(/^\uFEFF/, "")
      };
    }
    case "md": {
      const md = previewMarkdown;
      return {
        buffer: Buffer.from(md, "utf8"),
        mimeType: "text/markdown; charset=utf-8",
        extension: "md",
        fileName: slugifyFileName(bp.title, "md"),
        previewMarkdown: md,
        previewText: md
      };
    }
    case "txt": {
      const txt = bp.rawText && bp.rawText.trim() || previewMarkdown.replace(/^#{1,6}\s*/gm, "").replace(/\*\*/g, "");
      return {
        buffer: Buffer.from(txt, "utf8"),
        mimeType: "text/plain; charset=utf-8",
        extension: "txt",
        fileName: slugifyFileName(bp.title, "txt"),
        previewMarkdown,
        previewText: txt
      };
    }
    case "json": {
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
            tables: bp.tables
          },
          null,
          2
        );
      }
      return {
        buffer: Buffer.from(jsonStr, "utf8"),
        mimeType: "application/json; charset=utf-8",
        extension: "json",
        fileName: slugifyFileName(bp.title, "json"),
        previewMarkdown,
        previewText: jsonStr
      };
    }
    case "xml": {
      const xml = buildXmlString(bp);
      return {
        buffer: Buffer.from(xml, "utf8"),
        mimeType: "application/xml; charset=utf-8",
        extension: "xml",
        fileName: slugifyFileName(bp.title, "xml"),
        previewMarkdown,
        previewText: xml
      };
    }
    case "html": {
      const html = buildHtmlDocument(bp);
      return {
        buffer: Buffer.from(html, "utf8"),
        mimeType: "text/html; charset=utf-8",
        extension: "html",
        fileName: slugifyFileName(bp.title, "html"),
        previewMarkdown,
        previewText: html
      };
    }
    case "svg": {
      const svg = sanitizeSvgMarkup(bp.svgMarkup || "", bp.title);
      return {
        buffer: Buffer.from(svg, "utf8"),
        mimeType: "image/svg+xml; charset=utf-8",
        extension: "svg",
        fileName: slugifyFileName(bp.title, "svg"),
        previewMarkdown,
        previewSvg: svg,
        previewText: svg
      };
    }
  }
}
var EMERALD, EMERALD_DEEP, EMERALD_LIGHT, PURPLE, PURPLE_DEEP, PURPLE_LIGHT, INK, MUTED, BORDER, ALT_ROW;
var init_generators = __esm({
  "server/generators.ts"() {
    EMERALD = "10B981";
    EMERALD_DEEP = "047857";
    EMERALD_LIGHT = "ECFDF5";
    PURPLE = "8B5CF6";
    PURPLE_DEEP = "6D28D9";
    PURPLE_LIGHT = "F5F3FF";
    INK = "171923";
    MUTED = "64748B";
    BORDER = "E2E8F0";
    ALT_ROW = "F8FAFC";
  }
});

// server/app.ts
var app_exports = {};
__export(app_exports, {
  createApiApp: () => createApiApp
});
import fs3 from "node:fs";
import express from "express";
import { z } from "zod";
function bodyToBuffer(body) {
  if (Buffer.isBuffer(body)) return body;
  if (body instanceof Uint8Array) return Buffer.from(body);
  if (body instanceof ArrayBuffer) return Buffer.from(new Uint8Array(body));
  if (typeof body === "string") return Buffer.from(body, "utf8");
  if (body && typeof body === "object") {
    return Buffer.from(JSON.stringify(body), "utf8");
  }
  return Buffer.alloc(0);
}
function createApiApp() {
  ensureStorageDirs();
  const app = express();
  app.use((_req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    next();
  });
  const jsonParser = express.json({ limit: "4.2mb" });
  app.use("/api", (req, res, next) => {
    if (req.path === "/uploads/direct" || req.path.startsWith("/uploads/chunk/") || req.body !== void 0) {
      next();
      return;
    }
    jsonParser(req, res, next);
  });
  app.get("/api/health", (_req, res) => {
    res.json({
      ok: true,
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim().length > 0),
      storageReady: true,
      runtime: process.env.VERCEL ? "vercel" : "node",
      fileCount: listStoredFiles().length,
      outputCount: listGeneratedOutputs().length
    });
  });
  async function processUploadedFile(fileMeta) {
    try {
      const extracted = await extractFileFromDisk(fileMeta);
      upsertStoredFile({
        ...fileMeta,
        status: "ready",
        extractedTextPreview: extracted.textContent.slice(0, 12e3),
        extractedCharCount: extracted.charCount,
        chunkCount: extracted.chunkCount,
        summary: extracted.summary,
        isMultimodalBinary: extracted.isMultimodalBinary
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Extraction failed.";
      updateStoredFileMeta(fileMeta.id, { status: "error", errorMessage: msg });
    }
  }
  async function persistAndExtractBuffer(opts) {
    ensureStorageDirs();
    const safeName = sanitizeFileName(opts.fileName);
    const ext = getExtension(safeName);
    const fileId = opts.customId && isValidSafeId(opts.customId) ? opts.customId : makeSafeId("file");
    const diskName = `${fileId}${ext ? `.${ext}` : ""}`;
    const targetPath = resolveSafePath(UPLOADS_DIR, diskName);
    fs3.writeFileSync(targetPath, opts.buffer);
    const meta = {
      id: fileId,
      name: safeName,
      mimeType: opts.mimeType || "application/octet-stream",
      extension: ext || "file",
      sizeBytes: opts.buffer.length,
      folder: opts.folder.trim().slice(0, 120) || "General",
      status: "processing",
      diskName,
      extractedTextPreview: "",
      extractedCharCount: 0,
      chunkCount: 1,
      summary: "Processing document structure and content\u2026",
      isMultimodalBinary: false,
      uploadedAt: (/* @__PURE__ */ new Date()).toISOString()
    };
    upsertStoredFile(meta);
    await processUploadedFile(meta);
    const finalMeta = getStoredFile(fileId) ?? meta;
    appendActivity({
      action: "upload",
      title: `Uploaded ${finalMeta.name}`,
      detail: `${formatBytes(finalMeta.sizeBytes)} \xB7 ${finalMeta.folder}`,
      targetFormat: finalMeta.extension
    });
    return finalMeta;
  }
  const jsonUploadSchema = z.object({
    fileName: z.string().min(1).max(260),
    mimeType: z.string().max(160).optional().default("application/octet-stream"),
    folder: z.string().max(120).optional().default("General"),
    contentBase64: z.string()
  });
  app.post("/api/uploads/json", async (req, res) => {
    const parsed = jsonUploadSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid upload payload." });
      return;
    }
    try {
      const buffer = Buffer.from(parsed.data.contentBase64, "base64");
      const finalMeta = await persistAndExtractBuffer({
        fileName: parsed.data.fileName,
        mimeType: parsed.data.mimeType,
        folder: parsed.data.folder,
        buffer
      });
      res.json(finalMeta);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Upload processing failed.";
      res.status(500).json({ error: msg });
    }
  });
  const initUploadSchema = z.object({
    fileName: z.string().min(1).max(260),
    mimeType: z.string().max(160).optional().default("application/octet-stream"),
    totalSize: z.number().int().min(0),
    totalChunks: z.number().int().min(1).max(2e4),
    folder: z.string().max(120).optional().default("General")
  });
  app.post("/api/uploads/init", (req, res) => {
    const parsed = initUploadSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid upload initialization payload." });
      return;
    }
    const uploadId = makeSafeId("upl");
    const session = createUploadSession({
      uploadId,
      fileName: sanitizeFileName(parsed.data.fileName),
      mimeType: parsed.data.mimeType || "application/octet-stream",
      totalSize: parsed.data.totalSize,
      totalChunks: parsed.data.totalChunks,
      receivedChunks: [],
      folder: parsed.data.folder.trim() || "General",
      createdAt: (/* @__PURE__ */ new Date()).toISOString()
    });
    res.json(session);
  });
  app.put(
    "/api/uploads/chunk/:uploadId/:chunkIndex",
    express.raw({ type: "*/*", limit: "25mb" }),
    (req, res) => {
      const { uploadId, chunkIndex } = req.params;
      const idx = Number(chunkIndex);
      if (!isValidSafeId(uploadId) || !Number.isInteger(idx) || idx < 0) {
        res.status(400).json({ error: "Invalid upload ID or chunk index." });
        return;
      }
      const session = getUploadSession(uploadId);
      if (!session || idx >= session.totalChunks) {
        res.status(404).json({ error: "Upload session not found. On serverless hosts, retry with a smaller file (< 2.5 MB)." });
        return;
      }
      const buf = bodyToBuffer(req.body);
      const sessionDir = resolveSafePath(CHUNKS_DIR, uploadId);
      fs3.mkdirSync(sessionDir, { recursive: true });
      const chunkPath = resolveSafePath(sessionDir, `chunk_${idx}`);
      fs3.writeFileSync(chunkPath, buf);
      const updated = markChunkReceived(uploadId, idx);
      res.json({
        uploadId,
        chunkIndex: idx,
        receivedCount: updated?.receivedChunks.length ?? 0,
        totalChunks: session.totalChunks
      });
    }
  );
  app.post("/api/uploads/complete/:uploadId", async (req, res) => {
    const { uploadId } = req.params;
    if (!isValidSafeId(uploadId)) {
      res.status(400).json({ error: "Invalid upload ID." });
      return;
    }
    const session = getUploadSession(uploadId);
    if (!session) {
      res.status(404).json({ error: "Upload session expired or moved across serverless instances." });
      return;
    }
    const sessionDir = resolveSafePath(CHUNKS_DIR, uploadId);
    try {
      const chunks = [];
      for (let i = 0; i < session.totalChunks; i++) {
        const chunkPath = resolveSafePath(sessionDir, `chunk_${i}`);
        if (!fs3.existsSync(chunkPath)) {
          throw new Error(`Missing chunk ${i + 1} of ${session.totalChunks} during assembly.`);
        }
        chunks.push(fs3.readFileSync(chunkPath));
      }
      const combined = Buffer.concat(chunks);
      deleteUploadSession(uploadId);
      const finalMeta = await persistAndExtractBuffer({
        fileName: session.fileName,
        mimeType: session.mimeType,
        folder: session.folder,
        buffer: combined
      });
      res.json(finalMeta);
    } catch (err) {
      deleteUploadSession(uploadId);
      const msg = err instanceof Error ? err.message : "Failed to assemble uploaded file.";
      res.status(500).json({ error: msg });
    }
  });
  app.post(
    "/api/uploads/direct",
    express.raw({ type: "*/*", limit: "25mb" }),
    async (req, res) => {
      const rawName = typeof req.query.name === "string" ? req.query.name : "uploaded_file";
      const mimeType = typeof req.query.mimeType === "string" ? req.query.mimeType : "application/octet-stream";
      const folder = typeof req.query.folder === "string" && req.query.folder.trim() ? req.query.folder.trim().slice(0, 120) : "General";
      try {
        const buf = bodyToBuffer(req.body);
        const finalMeta = await persistAndExtractBuffer({
          fileName: rawName,
          mimeType,
          folder,
          buffer: buf
        });
        res.json(finalMeta);
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Direct upload failed.";
        res.status(500).json({ error: msg });
      }
    }
  );
  app.get("/api/files", (_req, res) => {
    res.json(listStoredFiles());
  });
  app.get("/api/files/:id/preview", (req, res) => {
    const meta = getStoredFile(req.params.id);
    if (!meta) {
      res.status(404).json({ error: "File not found." });
      return;
    }
    res.json({
      ...meta,
      rawUrl: `/api/files/${meta.id}/raw`
    });
  });
  app.get("/api/files/:id/raw", (req, res) => {
    const meta = getStoredFile(req.params.id);
    if (!meta) {
      res.status(404).json({ error: "File not found." });
      return;
    }
    try {
      const filePath = resolveSafePath(UPLOADS_DIR, meta.diskName);
      if (!fs3.existsSync(filePath)) {
        res.status(404).json({ error: "File binary missing from storage." });
        return;
      }
      res.setHeader("Content-Type", meta.mimeType || "application/octet-stream");
      res.setHeader("Content-Disposition", `inline; filename="${meta.name.replace(/"/g, "")}"`);
      fs3.createReadStream(filePath).pipe(res);
    } catch {
      res.status(400).json({ error: "Invalid file reference." });
    }
  });
  app.post("/api/files/:id/analyze", async (req, res) => {
    const meta = getStoredFile(req.params.id);
    if (!meta) {
      res.status(404).json({ error: "File not found." });
      return;
    }
    try {
      const extracted = await extractFileFromDisk(meta);
      const summary = await quickAnalyzeFile(extracted);
      const updated = updateStoredFileMeta(meta.id, { summary, status: "ready" });
      res.json(updated ?? { ...meta, summary });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "AI analysis failed.";
      res.status(500).json({ error: msg });
    }
  });
  const patchFileSchema = z.object({
    name: z.string().min(1).max(260).optional(),
    folder: z.string().min(1).max(120).optional()
  });
  app.patch("/api/files/:id", (req, res) => {
    const parsed = patchFileSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid file update payload." });
      return;
    }
    const patch = {};
    if (parsed.data.name) patch.name = sanitizeFileName(parsed.data.name);
    if (parsed.data.folder) patch.folder = parsed.data.folder.trim();
    const updated = updateStoredFileMeta(req.params.id, patch);
    if (!updated) {
      res.status(404).json({ error: "File not found." });
      return;
    }
    res.json(updated);
  });
  app.delete("/api/files/:id", (req, res) => {
    const removed = deleteStoredFile(req.params.id);
    if (!removed) {
      res.status(404).json({ error: "File not found." });
      return;
    }
    appendActivity({
      action: "delete",
      title: `Removed ${removed.name}`,
      detail: `Deleted from ${removed.folder}`,
      targetFormat: removed.extension
    });
    res.json({ deleted: true, id: removed.id });
  });
  const inlineFileSchema = z.object({
    id: z.string().optional(),
    name: z.string().min(1).max(260),
    mimeType: z.string().max(160).optional().default("application/octet-stream"),
    contentBase64: z.string()
  });
  const generateSchema = z.object({
    prompt: z.string().min(2).max(1e4),
    outputFormat: z.enum(["auto", "pdf", "docx", "xlsx", "pptx", "csv", "txt", "md", "json", "xml", "html", "svg"]).optional().default("auto"),
    fileIds: z.array(z.string()).optional().default([]),
    inlineFiles: z.array(inlineFileSchema).optional().default([])
  });
  app.post("/api/generate/stream", async (req, res) => {
    const parsed = generateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Please provide a clear prompt for generation." });
      return;
    }
    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders?.();
    const sendEvent = (event, data) => {
      if (!res.writableEnded) {
        res.write(`event: ${event}
data: ${JSON.stringify(data)}

`);
      }
    };
    try {
      const { prompt, outputFormat, fileIds, inlineFiles } = parsed.data;
      const targetFormat = detectOutputFormat(outputFormat, prompt);
      sendEvent("progress", {
        stage: "detecting",
        format: targetFormat,
        message: `Target format selected: ${targetFormat.toUpperCase()}`
      });
      const metas = [];
      const resolvedIds = /* @__PURE__ */ new Set();
      for (const id of fileIds) {
        if (!isValidSafeId(id)) continue;
        const meta = getStoredFile(id);
        if (meta) {
          metas.push(meta);
          resolvedIds.add(id);
        }
      }
      for (const inline of inlineFiles) {
        if (inline.id && resolvedIds.has(inline.id)) continue;
        const buf = Buffer.from(inline.contentBase64, "base64");
        const restored = await persistAndExtractBuffer({
          fileName: inline.name,
          mimeType: inline.mimeType,
          folder: "General",
          buffer: buf,
          customId: inline.id
        });
        metas.push(restored);
      }
      const extractedFiles = [];
      if (metas.length > 0) {
        sendEvent("progress", {
          stage: "extracting",
          message: `Reading and extracting content from ${metas.length} uploaded file${metas.length === 1 ? "" : "s"}\u2026`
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
        onProgress: (stage, message) => sendEvent("progress", { stage, message })
      });
      sendEvent("progress", {
        stage: "rendering",
        message: `Building downloadable ${targetFormat.toUpperCase()} file with formatting and formulas\u2026`
      });
      const artifact = await generateOutputArtifact(targetFormat, blueprint);
      const genId = makeSafeId("gen");
      const diskName = `${genId}.${artifact.extension}`;
      const targetPath = resolveSafePath(OUTPUTS_DIR, diskName);
      fs3.writeFileSync(targetPath, artifact.buffer);
      const record = upsertGeneratedOutput({
        id: genId,
        title: blueprint.title,
        prompt,
        outputFormat: targetFormat,
        fileName: artifact.fileName,
        mimeType: artifact.mimeType,
        sizeBytes: artifact.buffer.length,
        status: "completed",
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
        createdAt: (/* @__PURE__ */ new Date()).toISOString()
      });
      appendActivity({
        action: "generate",
        title: `Generated ${record.fileName}`,
        detail: `${targetFormat.toUpperCase()} \xB7 ${formatBytes(record.sizeBytes)} \xB7 ${metas.length} source file${metas.length === 1 ? "" : "s"}`,
        targetFormat
      });
      sendEvent("completed", record);
      res.end();
    } catch (err) {
      const message = err instanceof Error ? err.message : "Generation failed unexpectedly.";
      sendEvent("error", { error: message });
      res.end();
    }
  });
  const convertSchema = z.object({
    outputFormat: z.enum(["pdf", "docx", "xlsx", "pptx", "csv", "txt", "md", "json", "xml", "html", "svg"])
  });
  app.post("/api/generate/convert/:genId", async (req, res) => {
    const parsed = convertSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid target output format." });
      return;
    }
    const source = getGeneratedOutput(req.params.genId);
    if (!source) {
      res.status(404).json({ error: "Source generated document not found." });
      return;
    }
    const targetFormat = parsed.data.outputFormat;
    try {
      if (targetFormat === "svg" && !source.previewSvg) {
        const extractedFiles = [];
        for (const id of source.sourceFileIds) {
          const meta = getStoredFile(id);
          if (meta) extractedFiles.push(await extractFileFromDisk(meta));
        }
        const bp2 = await generateDocumentBlueprint({
          prompt: `Create a clean visual SVG infographic/diagram summarizing: ${source.title}. ${source.prompt}`,
          targetFormat: "svg",
          extractedFiles
        });
        const artifact2 = await generateOutputArtifact("svg", bp2);
        const genId2 = makeSafeId("gen");
        const diskName2 = `${genId2}.${artifact2.extension}`;
        fs3.writeFileSync(resolveSafePath(OUTPUTS_DIR, diskName2), artifact2.buffer);
        const record2 = upsertGeneratedOutput({
          id: genId2,
          title: `${source.title} (Visual)`,
          prompt: source.prompt,
          outputFormat: "svg",
          fileName: artifact2.fileName,
          mimeType: artifact2.mimeType,
          sizeBytes: artifact2.buffer.length,
          status: "completed",
          diskName: diskName2,
          summaryText: bp2.executiveSummary.slice(0, 1800),
          sourceFileIds: source.sourceFileIds,
          sourceFileNames: source.sourceFileNames,
          previewMarkdown: artifact2.previewMarkdown,
          previewTables: bp2.tables || [],
          previewMetrics: bp2.keyMetrics || [],
          previewSlides: bp2.slides || [],
          previewCharts: bp2.chartData || [],
          previewSvg: artifact2.previewSvg,
          previewText: artifact2.previewText,
          createdAt: (/* @__PURE__ */ new Date()).toISOString()
        });
        appendActivity({
          action: "convert",
          title: `Converted to ${record2.fileName}`,
          detail: `From ${source.outputFormat.toUpperCase()} to SVG`,
          targetFormat: "svg"
        });
        res.json(record2);
        return;
      }
      const paragraphsFromMd = source.previewMarkdown.split(/\n{2,}/).filter((blk) => !blk.startsWith("#") && !blk.startsWith("|") && blk.trim().length > 0).slice(0, 20);
      const bp = {
        title: source.title,
        subtitle: `Converted from ${source.outputFormat.toUpperCase()} \xB7 OmniCreate AI`,
        author: "OmniCreate AI",
        date: (/* @__PURE__ */ new Date()).toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" }),
        executiveSummary: source.summaryText,
        keyMetrics: source.previewMetrics || [],
        sections: paragraphsFromMd.length ? [
          {
            heading: "Overview & Key Content",
            level: 2,
            paragraphs: paragraphsFromMd.filter((p) => !p.startsWith("- ")),
            bullets: paragraphsFromMd.filter((p) => p.startsWith("- ")).flatMap((blk) => blk.split("\n").map((l) => l.replace(/^-\s*/, "").trim())).filter(Boolean)
          }
        ] : [],
        tables: source.previewTables || [],
        slides: source.previewSlides || [],
        chartData: source.previewCharts || [],
        rawText: source.previewText || source.previewMarkdown,
        svgMarkup: source.previewSvg
      };
      const artifact = await generateOutputArtifact(targetFormat, bp);
      const genId = makeSafeId("gen");
      const diskName = `${genId}.${artifact.extension}`;
      fs3.writeFileSync(resolveSafePath(OUTPUTS_DIR, diskName), artifact.buffer);
      const record = upsertGeneratedOutput({
        id: genId,
        title: source.title,
        prompt: source.prompt,
        outputFormat: targetFormat,
        fileName: artifact.fileName,
        mimeType: artifact.mimeType,
        sizeBytes: artifact.buffer.length,
        status: "completed",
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
        createdAt: (/* @__PURE__ */ new Date()).toISOString()
      });
      appendActivity({
        action: "convert",
        title: `Exported ${record.fileName}`,
        detail: `Converted ${source.outputFormat.toUpperCase()} \u2192 ${targetFormat.toUpperCase()}`,
        targetFormat
      });
      res.json(record);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Format conversion failed.";
      res.status(500).json({ error: msg });
    }
  });
  app.get("/api/outputs", (_req, res) => {
    res.json(listGeneratedOutputs());
  });
  app.get("/api/outputs/:id", (req, res) => {
    const out = getGeneratedOutput(req.params.id);
    if (!out) {
      res.status(404).json({ error: "Generated document not found." });
      return;
    }
    res.json(out);
  });
  app.get("/api/outputs/:id/download", (req, res) => {
    const out = getGeneratedOutput(req.params.id);
    if (!out) {
      res.status(404).json({ error: "Generated document not found." });
      return;
    }
    try {
      const filePath = resolveSafePath(OUTPUTS_DIR, out.diskName);
      if (!fs3.existsSync(filePath)) {
        res.status(404).json({ error: "Generated file binary not found on server." });
        return;
      }
      appendActivity({
        action: "download",
        title: `Downloaded ${out.fileName}`,
        detail: `${out.outputFormat.toUpperCase()} \xB7 ${formatBytes(out.sizeBytes)}`,
        targetFormat: out.outputFormat
      });
      res.setHeader("Content-Type", out.mimeType || "application/octet-stream");
      res.setHeader("Content-Disposition", `attachment; filename="${out.fileName.replace(/"/g, "")}"`);
      fs3.createReadStream(filePath).pipe(res);
    } catch {
      res.status(400).json({ error: "Invalid download reference." });
    }
  });
  app.patch("/api/outputs/:id", (req, res) => {
    const title = typeof req.body?.title === "string" ? req.body.title.trim() : "";
    if (!title) {
      res.status(400).json({ error: "Title is required." });
      return;
    }
    const updated = renameGeneratedOutput(req.params.id, title);
    if (!updated) {
      res.status(404).json({ error: "Document not found." });
      return;
    }
    res.json(updated);
  });
  app.delete("/api/outputs/:id", (req, res) => {
    const removed = deleteGeneratedOutput(req.params.id);
    if (!removed) {
      res.status(404).json({ error: "Document not found." });
      return;
    }
    appendActivity({
      action: "delete",
      title: `Deleted ${removed.fileName}`,
      detail: `Removed generated ${removed.outputFormat.toUpperCase()} output`,
      targetFormat: removed.outputFormat
    });
    res.json({ deleted: true, id: removed.id });
  });
  app.get("/api/activity", (_req, res) => {
    res.json(listActivity());
  });
  app.use("/api", (err, _req, res, _next) => {
    const status = typeof err === "object" && err !== null && "status" in err && typeof err.status === "number" ? err.status : 500;
    const msg = err instanceof Error ? err.message : "Unexpected server error.";
    if (status === 413) {
      res.status(413).json({ error: "File payload exceeds server limit. Please split or compress the file." });
      return;
    }
    res.status(status).json({ error: msg });
  });
  return app;
}
var init_app = __esm({
  "server/app.ts"() {
    init_ai();
    init_extractors();
    init_generators();
    init_storage();
  }
});

// server/vercel-entry.ts
var cachedApp = null;
async function handler(req, res) {
  try {
    if (!cachedApp) {
      const mod = await Promise.resolve().then(() => (init_app(), app_exports));
      cachedApp = mod.createApiApp();
    }
    return cachedApp(req, res);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const code = typeof err === "object" && err !== null && "code" in err ? String(err.code) : void 0;
    res.statusCode = 500;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.end(
      JSON.stringify({
        error: `Server initialization failed${code ? ` (${code})` : ""}: ${message}`
      })
    );
  }
}
export {
  handler as default
};
