export type OutputFormat =
  | 'auto'
  | 'pdf'
  | 'docx'
  | 'xlsx'
  | 'pptx'
  | 'csv'
  | 'txt'
  | 'md'
  | 'json'
  | 'xml'
  | 'html'
  | 'svg';

export type ConcreteOutputFormat = Exclude<OutputFormat, 'auto'>;

export type NavSection =
  | 'dashboard'
  | 'workspace'
  | 'files'
  | 'generated'
  | 'activity'
  | 'templates'
  | 'settings';

export interface UploadedFileItem {
  id: string;
  name: string;
  mimeType: string;
  extension: string;
  sizeBytes: number;
  folder: string;
  status: 'uploading' | 'processing' | 'ready' | 'error';
  extractedTextPreview: string;
  extractedCharCount: number;
  chunkCount: number;
  summary: string;
  isMultimodalBinary: boolean;
  uploadedAt: string;
  errorMessage?: string;
}

export interface TableData {
  name: string;
  headers: string[];
  rows: (string | number | boolean | null)[][];
  calculatedColumn?: {
    header: string;
    formulaPattern: string;
    format?: 'number' | 'currency' | 'percent';
  };
}

export interface SlideSpec {
  layout: 'title' | 'bullets' | 'two-column' | 'metrics' | 'table' | 'chart' | 'closing';
  title: string;
  subtitle?: string;
  bullets?: string[];
  rightBullets?: string[];
  metrics?: { label: string; value: string; delta?: string }[];
  table?: TableData;
  chart?: {
    type: 'bar' | 'line' | 'pie';
    title: string;
    labels: string[];
    seriesName: string;
    values: number[];
  };
  speakerNotes?: string;
}

export interface GeneratedDocItem {
  id: string;
  title: string;
  prompt: string;
  outputFormat: ConcreteOutputFormat;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  status: 'completed' | 'failed';
  summaryText: string;
  sourceFileIds: string[];
  sourceFileNames: string[];
  previewMarkdown: string;
  previewTables: TableData[];
  previewMetrics: { label: string; value: string; note?: string }[];
  previewSlides: SlideSpec[];
  previewCharts: {
    title: string;
    labels: string[];
    seriesName: string;
    values: number[];
  }[];
  previewText?: string;
  previewSvg?: string;
  createdAt: string;
  errorMessage?: string;
}

export interface ActivityItem {
  id: string;
  action: 'upload' | 'generate' | 'download' | 'delete' | 'convert' | 'template';
  title: string;
  detail: string;
  targetFormat?: string;
  createdAt: string;
}

export interface WorkspaceTemplate {
  id: string;
  title: string;
  description: string;
  prompt: string;
  outputFormat: OutputFormat;
  category: string;
  image?: string;
  isCustom?: boolean;
}

export interface UploadQueueItem {
  tempId: string;
  name: string;
  sizeBytes: number;
  progress: number;
  status: 'uploading' | 'processing' | 'done' | 'error';
  error?: string;
}

export const FORMAT_OPTIONS: {
  id: OutputFormat;
  label: string;
  short: string;
  ext: string;
  desc: string;
}[] = [
  { id: 'auto', label: 'Auto Detect', short: 'Auto', ext: 'smart', desc: 'Match format mentioned in prompt' },
  { id: 'pdf', label: 'PDF Report', short: 'PDF', ext: '.pdf', desc: 'Styled executive document' },
  { id: 'docx', label: 'Word Document', short: 'Word', ext: '.docx', desc: 'Editable formatted report' },
  { id: 'xlsx', label: 'Excel Workbook', short: 'Excel', ext: '.xlsx', desc: 'Multi-sheet with formulas' },
  { id: 'pptx', label: 'PowerPoint Deck', short: 'PowerPoint', ext: '.pptx', desc: 'Widescreen slides & charts' },
  { id: 'csv', label: 'CSV Table', short: 'CSV', ext: '.csv', desc: 'Clean flat spreadsheet data' },
  { id: 'md', label: 'Markdown', short: 'Markdown', ext: '.md', desc: 'Structured readable text' },
  { id: 'txt', label: 'Plain Text', short: 'TXT', ext: '.txt', desc: 'Clean unformatted prose' },
  { id: 'json', label: 'JSON Schema', short: 'JSON', ext: '.json', desc: 'Structured machine data' },
  { id: 'xml', label: 'XML Export', short: 'XML', ext: '.xml', desc: 'Nested markup structure' },
  { id: 'html', label: 'Web Report', short: 'HTML', ext: '.html', desc: 'Standalone printable page' },
  { id: 'svg', label: 'Visual / Diagram', short: 'Image/SVG', ext: '.svg', desc: 'Editable vector infographic' },
];

export const BUILTIN_TEMPLATES: WorkspaceTemplate[] = [
  {
    id: 'tpl-pdf-to-excel',
    title: 'Extract Tables to Excel',
    description: 'Pull financial or operational tables from PDFs and images into a formula-ready workbook.',
    prompt: 'Extract all tables and numeric records from the uploaded files into a clean multi-sheet Excel workbook. Include an Executive Dashboard sheet with SUM, AVERAGE, and COUNTA summary formulas plus cleanly formatted currency and percentage columns.',
    outputFormat: 'xlsx',
    category: 'Data & Excel',
    image: '/src/assets/images/template_spreadsheet_dash_1798567033173.jpg',
  },
  {
    id: 'tpl-exec-pdf',
    title: 'Executive Summary Report',
    description: 'Synthesize multiple uploaded files into a board-ready formatted PDF report.',
    prompt: 'Analyze all uploaded files together and produce a comprehensive executive summary PDF report with clear findings, key metrics snapshot, risks and opportunities, structured comparison tables, and prioritized next steps.',
    outputFormat: 'pdf',
    category: 'Reports',
    image: '/src/assets/images/template_exec_report_1798567033354.jpg',
  },
  {
    id: 'tpl-pptx-deck',
    title: 'Stakeholder Presentation Deck',
    description: 'Transform raw documents, data, or notes into a styled PowerPoint deck with charts.',
    prompt: 'Create a polished 8-slide PowerPoint presentation summarizing the uploaded documents. Include a title slide, key metrics overview, core insights, two-column comparison, data chart slide, summary table, and actionable closing slide with presenter notes.',
    outputFormat: 'pptx',
    category: 'Presentations',
    image: '/src/assets/images/template_pitch_deck_1798567033936.jpg',
  },
  {
    id: 'tpl-excel-to-word',
    title: 'Data Narrative in Word',
    description: 'Turn spreadsheets and CSV metrics into an editable, richly formatted Word report.',
    prompt: 'Generate a professionally formatted Microsoft Word report interpreting the uploaded Excel/CSV data. Highlight trends, anomalies, top performers, summary tables, and executive recommendations.',
    outputFormat: 'docx',
    category: 'Reports',
  },
  {
    id: 'tpl-meeting-minutes',
    title: 'Meeting Minutes & Actions',
    description: 'Convert transcripts or notes into clean decisions, owners, and deadline tables.',
    prompt: 'Convert the uploaded transcript or notes into structured meeting minutes in Word format with attendees, agenda summary, key decisions, open questions, and an action-items table listing Owner, Task, Priority, and Due Date.',
    outputFormat: 'docx',
    category: 'Operations',
  },
  {
    id: 'tpl-image-ocr',
    title: 'Image & Scan to Document',
    description: 'Run OCR and layout understanding on uploaded images to create editable files.',
    prompt: 'Extract all visible text, tables, labels, and structured details from the uploaded image(s) accurately and format the output as a clean, editable Word document preserving structure.',
    outputFormat: 'docx',
    category: 'Conversion',
  },
  {
    id: 'tpl-doc-compare',
    title: 'Multi-Document Comparison',
    description: 'Compare revisions, contracts, or vendor proposals side by side in a table.',
    prompt: 'Compare all uploaded documents side by side. Identify agreements, differences, pricing or term changes, missing clauses, and risk highlights in a structured PDF comparison report with a comparison matrix table.',
    outputFormat: 'pdf',
    category: 'Analysis',
  },
  {
    id: 'tpl-data-json',
    title: 'Clean & Export to JSON',
    description: 'Normalize messy text, tables, or XML records into validated structured JSON.',
    prompt: 'Clean, deduplicate, and normalize the data from the uploaded files into a strictly valid, well-structured JSON dataset preserving all key fields, numbers, dates, and relationships.',
    outputFormat: 'json',
    category: 'Data & Excel',
  },
  {
    id: 'tpl-visual-infographic',
    title: 'Visual Summary Infographic',
    description: 'Generate a crisp, editable emerald & purple vector SVG summary graphic.',
    prompt: 'Design a clean, modern SVG visual summary infographic highlighting the top 4 metrics, key workflow stages, and core takeaway from the uploaded files.',
    outputFormat: 'svg',
    category: 'Visuals',
  },
];

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const exp = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const val = bytes / Math.pow(1024, exp);
  return `${val < 10 && exp > 0 ? val.toFixed(1) : Math.round(val)} ${units[exp]}`;
}

export function formatRelativeTime(iso: string): string {
  const diffMs = Date.now() - new Date(iso).getTime();
  const min = Math.floor(diffMs / 60000);
  if (min < 1) return 'Just now';
  if (min < 60) return `${min}m ago`;
  const hrs = Math.floor(min / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}
