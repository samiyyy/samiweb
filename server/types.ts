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

export interface StoredFileMeta {
  id: string;
  name: string;
  mimeType: string;
  extension: string;
  sizeBytes: number;
  folder: string;
  status: 'uploading' | 'processing' | 'ready' | 'error';
  diskName: string;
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
  summaryFormula?: {
    label: string;
    operation: 'SUM' | 'AVERAGE' | 'COUNT' | 'MAX' | 'MIN';
    columnIndex: number;
    format?: 'number' | 'currency' | 'percent';
  }[];
  calculatedColumn?: {
    header: string;
    formulaPattern: string; // e.g. "={C}{r}-{D}{r}"
    format?: 'number' | 'currency' | 'percent';
  };
}

export interface DocumentSection {
  heading: string;
  level: 1 | 2 | 3;
  paragraphs: string[];
  bullets: string[];
  callout?: string;
  table?: TableData;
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

export interface StructuredDocumentBlueprint {
  title: string;
  subtitle: string;
  author: string;
  date: string;
  executiveSummary: string;
  keyMetrics: { label: string; value: string; note?: string }[];
  sections: DocumentSection[];
  tables: TableData[];
  slides: SlideSpec[];
  chartData?: {
    title: string;
    labels: string[];
    seriesName: string;
    values: number[];
  }[];
  rawText: string;
  jsonPayload?: string;
  xmlPayload?: string;
  svgMarkup?: string;
  htmlBody?: string;
  notes?: string;
}

export interface GeneratedOutputMeta {
  id: string;
  title: string;
  prompt: string;
  outputFormat: ConcreteOutputFormat;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  status: 'completed' | 'failed';
  diskName: string;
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

export interface UploadSession {
  uploadId: string;
  fileName: string;
  mimeType: string;
  totalSize: number;
  totalChunks: number;
  receivedChunks: number[];
  folder: string;
  createdAt: string;
}

export interface ServerActivityEntry {
  id: string;
  action: 'upload' | 'generate' | 'download' | 'delete' | 'convert' | 'template';
  title: string;
  detail: string;
  targetFormat?: string;
  createdAt: string;
}
