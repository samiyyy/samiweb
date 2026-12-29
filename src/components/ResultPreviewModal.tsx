import React, { useEffect, useState } from 'react';
import {
  ArrowRightLeft,
  Check,
  Copy,
  Download,
  FileText,
  ImageDown,
  Loader2,
  Pencil,
  Presentation,
  RefreshCw,
  Table2,
  X,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { exportSvgToPng, triggerDownload } from '../lib/api';
import {
  FORMAT_OPTIONS,
  formatBytes,
  formatRelativeTime,
  type ConcreteOutputFormat,
  type GeneratedDocItem,
} from '../lib/types';
import { MarkdownView } from './MarkdownView';

interface ResultPreviewModalProps {
  doc: GeneratedDocItem | null;
  onClose: () => void;
  onRegenerate: (doc: GeneratedDocItem) => void;
  onEditPrompt: (doc: GeneratedDocItem) => void;
  onConvertFormat: (doc: GeneratedDocItem, format: ConcreteOutputFormat) => Promise<void>;
  onRename: (id: string, title: string) => Promise<void>;
  converting: boolean;
}

type PreviewTab = 'document' | 'data' | 'slides' | 'source' | 'visual';

export function ResultPreviewModal({
  doc,
  onClose,
  onRegenerate,
  onEditPrompt,
  onConvertFormat,
  onRename,
  converting,
}: ResultPreviewModalProps) {
  const [tab, setTab] = useState<PreviewTab>('document');
  const [copied, setCopied] = useState(false);
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState('');
  const [targetConvertFormat, setTargetConvertFormat] = useState<ConcreteOutputFormat>('pdf');

  useEffect(() => {
    if (!doc) return;
    setTitleDraft(doc.title);
    setEditingTitle(false);
    if (doc.outputFormat === 'svg' && doc.previewSvg) {
      setTab('visual');
    } else if (doc.outputFormat === 'pptx' && doc.previewSlides?.length) {
      setTab('slides');
    } else if ((doc.outputFormat === 'xlsx' || doc.outputFormat === 'csv') && doc.previewTables?.length) {
      setTab('data');
    } else if (['json', 'xml', 'html'].includes(doc.outputFormat) && doc.previewText) {
      setTab('source');
    } else {
      setTab('document');
    }
    const nextFmt = doc.outputFormat === 'pdf' ? 'docx' : doc.outputFormat === 'xlsx' ? 'pdf' : 'xlsx';
    setTargetConvertFormat(nextFmt);
  }, [doc?.id]);

  if (!doc) return null;

  const hasTablesOrCharts = (doc.previewTables?.length ?? 0) > 0 || (doc.previewCharts?.length ?? 0) > 0;
  const hasSlides = (doc.previewSlides?.length ?? 0) > 0;
  const hasVisual = Boolean(doc.previewSvg);
  const rawCopyText = doc.previewText || doc.previewMarkdown || '';

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(rawCopyText);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard failures
    }
  };

  const handleSaveTitle = async () => {
    if (!titleDraft.trim() || titleDraft.trim() === doc.title) {
      setEditingTitle(false);
      return;
    }
    await onRename(doc.id, titleDraft.trim());
    setEditingTitle(false);
  };

  const chartDataForRecharts =
    doc.previewCharts?.[0]?.labels?.map((label, i) => ({
      name: label,
      value: doc.previewCharts[0].values[i] ?? 0,
    })) ?? [];

  return (
    <div
      className="fixed inset-0 z-50 bg-[#171923]/40 backdrop-blur-[2px] flex items-center justify-center p-3 md:p-6"
      onClick={onClose}
    >
      <div
        className="w-full max-w-5xl h-[90vh] bg-white rounded-2xl border border-slate-200 shadow-2xl flex flex-col overflow-hidden animate-fade-in"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 md:px-6 py-4 border-b border-slate-200 flex items-start justify-between gap-4 bg-[#FAFAFC]">
          <div className="min-w-0 flex-1">
            {editingTitle ? (
              <div className="flex items-center gap-2">
                <input
                  value={titleDraft}
                  onChange={(e) => setTitleDraft(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && void handleSaveTitle()}
                  className="text-lg font-semibold text-[#171923] bg-white border border-[#10B981] rounded-lg px-2.5 py-1 flex-1 min-w-0"
                  autoFocus
                />
                <button
                  onClick={() => void handleSaveTitle()}
                  className="px-3 py-1.5 text-xs font-medium bg-[#10B981] text-white rounded-lg cursor-pointer whitespace-nowrap"
                >
                  Save
                </button>
                <button
                  onClick={() => setEditingTitle(false)}
                  className="px-2.5 py-1.5 text-xs text-slate-600 hover:text-slate-900 cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            ) : (
              <div className="flex items-center gap-2">
                <h2 className="text-lg font-semibold text-[#171923] truncate">{doc.title}</h2>
                <button
                  onClick={() => setEditingTitle(true)}
                  className="p-1 text-slate-400 hover:text-[#171923] rounded-md transition-colors cursor-pointer shrink-0"
                  title="Rename document"
                >
                  <Pencil className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
            <p className="text-xs text-slate-500 mt-1 truncate">
              {doc.fileName}
              {' · '}
              {doc.outputFormat.toUpperCase()}
              {' · '}
              <span className="tabular-nums">{formatBytes(doc.sizeBytes)}</span>
              {' · '}
              {doc.sourceFileNames.length > 0
                ? `From ${doc.sourceFileNames.length} source file${doc.sourceFileNames.length === 1 ? '' : 's'}`
                : 'Generated from prompt'}
              {' · '}
              {formatRelativeTime(doc.createdAt)}
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {doc.outputFormat === 'svg' && doc.previewSvg && (
              <button
                onClick={() => exportSvgToPng(doc.previewSvg!, doc.fileName)}
                className="hidden sm:inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#6D28D9] bg-violet-50 hover:bg-violet-100 rounded-xl transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <ImageDown className="w-4 h-4" />
                PNG
              </button>
            )}
            <button
              onClick={() => triggerDownload(doc.id, doc.fileName)}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white rounded-xl omni-gradient-btn transition-opacity whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-4 h-4" />
              Download {doc.outputFormat.toUpperCase()}
            </button>
            <button
              onClick={onClose}
              className="p-2 text-slate-500 hover:text-[#171923] hover:bg-slate-100 rounded-lg transition-colors cursor-pointer"
              aria-label="Close preview"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Sub-toolbar: view tabs + quick actions */}
        <div className="px-5 md:px-6 py-2.5 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3 bg-white">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto">
            <button
              onClick={() => setTab('document')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                tab === 'document' ? 'bg-white text-[#171923] shadow-sm' : 'text-slate-600 hover:text-[#171923]'
              }`}
            >
              <FileText className="w-3.5 h-3.5" />
              Preview
            </button>
            {hasVisual && (
              <button
                onClick={() => setTab('visual')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  tab === 'visual' ? 'bg-white text-[#171923] shadow-sm' : 'text-slate-600 hover:text-[#171923]'
                }`}
              >
                Visual
              </button>
            )}
            {hasTablesOrCharts && (
              <button
                onClick={() => setTab('data')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  tab === 'data' ? 'bg-white text-[#171923] shadow-sm' : 'text-slate-600 hover:text-[#171923]'
                }`}
              >
                <Table2 className="w-3.5 h-3.5" />
                Tables &amp; Charts
              </button>
            )}
            {hasSlides && (
              <button
                onClick={() => setTab('slides')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  tab === 'slides' ? 'bg-white text-[#171923] shadow-sm' : 'text-slate-600 hover:text-[#171923]'
                }`}
              >
                <Presentation className="w-3.5 h-3.5" />
                Slides ({doc.previewSlides.length})
              </button>
            )}
            <button
              onClick={() => setTab('source')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                tab === 'source' ? 'bg-white text-[#171923] shadow-sm' : 'text-slate-600 hover:text-[#171923]'
              }`}
            >
              Raw Text
            </button>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={() => void handleCopy()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-600 hover:text-[#171923] bg-slate-50 hover:bg-slate-100 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-[#10B981]" /> : <Copy className="w-3.5 h-3.5" />}
              {copied ? 'Copied' : 'Copy'}
            </button>
            <button
              onClick={() => onEditPrompt(doc)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-600 hover:text-[#171923] bg-slate-50 hover:bg-slate-100 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
            >
              Edit Prompt
            </button>
            <button
              onClick={() => onRegenerate(doc)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#047857] bg-emerald-50 hover:bg-emerald-100 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Regenerate
            </button>
          </div>
        </div>

        {/* Main Content Viewport */}
        <div className="flex-1 overflow-y-auto bg-[#FAFAFC] p-5 md:p-8">
          {tab === 'document' && (
            <div className="max-w-3xl mx-auto bg-white border border-slate-200 rounded-2xl p-6 md:p-10">
              {doc.previewMetrics?.length > 0 && (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pb-6 mb-6 border-b border-slate-100">
                  {doc.previewMetrics.slice(0, 4).map((m, i) => (
                    <div key={i}>
                      <div className="text-xs text-slate-500">{m.label}</div>
                      <div className="text-xl font-bold text-[#047857] mt-1 tabular-nums">{m.value}</div>
                      {m.note && <div className="text-xs text-[#6D28D9] mt-0.5">{m.note}</div>}
                    </div>
                  ))}
                </div>
              )}
              <MarkdownView content={doc.previewMarkdown} />
            </div>
          )}

          {tab === 'visual' && doc.previewSvg && (
            <div className="max-w-4xl mx-auto bg-white border border-slate-200 rounded-2xl p-6">
              <div className="rounded-xl overflow-hidden border border-slate-100 bg-[#FAFAFC] flex items-center justify-center">
                <img
                  src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(doc.previewSvg)}`}
                  alt={doc.title}
                  className="w-full h-auto max-h-[60vh] object-contain"
                />
              </div>
              <p className="text-xs text-slate-500 mt-3 text-center">
                Editable vector SVG rendered cleanly. Download as SVG or export high-resolution PNG above.
              </p>
            </div>
          )}

          {tab === 'data' && (
            <div className="max-w-4xl mx-auto space-y-6">
              {chartDataForRecharts.length > 0 && (
                <div className="bg-white border border-slate-200 rounded-2xl p-6">
                  <h3 className="text-sm font-semibold text-[#171923] mb-4">
                    {doc.previewCharts[0].title}
                  </h3>
                  <div className="h-64 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={chartDataForRecharts} margin={{ top: 8, right: 16, left: 0, bottom: 8 }}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                        <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#64748B' }} axisLine={false} tickLine={false} />
                        <YAxis tick={{ fontSize: 11, fill: '#64748B' }} axisLine={false} tickLine={false} />
                        <Tooltip
                          contentStyle={{
                            borderRadius: 10,
                            border: '1px solid #E2E8F0',
                            fontSize: 12,
                          }}
                        />
                        <Bar dataKey="value" fill="#10B981" radius={[6, 6, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              )}

              {doc.previewTables.map((table, tIdx) => (
                <div key={tIdx} className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
                  <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between">
                    <h3 className="text-sm font-semibold text-[#171923]">{table.name}</h3>
                    <span className="text-xs text-slate-500 tabular-nums">
                      {table.rows.length} rows · {table.headers.length} columns
                    </span>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm text-left border-collapse">
                      <thead>
                        <tr className="bg-slate-50 border-b border-slate-200">
                          {table.headers.map((h, hi) => (
                            <th key={hi} className="px-4 py-2.5 text-xs font-semibold text-slate-700 whitespace-nowrap">
                              {h}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {table.rows.map((row, ri) => (
                          <tr key={ri} className="border-b border-slate-100 last:border-b-0 hover:bg-emerald-50/20">
                            {table.headers.map((_, ci) => (
                              <td key={ci} className="px-4 py-2 text-slate-700 tabular-nums whitespace-nowrap">
                                {String(row[ci] ?? '')}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              ))}
            </div>
          )}

          {tab === 'slides' && (
            <div className="max-w-4xl mx-auto grid grid-cols-1 md:grid-cols-2 gap-5">
              {doc.previewSlides.map((slide, idx) => (
                <div
                  key={idx}
                  className={`rounded-2xl border p-6 flex flex-col justify-between aspect-[16/10] overflow-hidden ${
                    idx === 0 || slide.layout === 'title'
                      ? 'bg-[#171923] border-[#171923] text-white'
                      : 'bg-white border-slate-200 text-[#171923]'
                  }`}
                >
                  <div>
                    <div className="flex items-center justify-between text-[11px] opacity-65 mb-2">
                      <span>Slide {idx + 1}</span>
                      <span className="capitalize">{slide.layout}</span>
                    </div>
                    <h4 className="font-semibold text-base leading-snug line-clamp-2">{slide.title}</h4>
                    {slide.subtitle && (
                      <p className={`text-xs mt-1 line-clamp-2 ${idx === 0 ? 'text-slate-300' : 'text-slate-500'}`}>
                        {slide.subtitle}
                      </p>
                    )}
                    {slide.bullets && slide.bullets.length > 0 && (
                      <ul className={`mt-3 space-y-1 text-xs list-disc pl-4 ${idx === 0 ? 'text-slate-200' : 'text-slate-600'}`}>
                        {slide.bullets.slice(0, 4).map((b, bi) => (
                          <li key={bi} className="line-clamp-2">{b}</li>
                        ))}
                      </ul>
                    )}
                    {slide.layout === 'metrics' && slide.metrics && (
                      <div className="mt-3 grid grid-cols-2 gap-2">
                        {slide.metrics.slice(0, 4).map((m, mi) => (
                          <div key={mi} className="bg-emerald-50 rounded-lg px-2.5 py-1.5">
                            <div className="text-[10px] text-slate-500 truncate">{m.label}</div>
                            <div className="text-sm font-bold text-[#047857] tabular-nums">{m.value}</div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                  {slide.speakerNotes && (
                    <p className={`text-[10.5px] pt-2 border-t truncate ${idx === 0 ? 'border-white/10 text-slate-400' : 'border-slate-100 text-slate-400'}`}>
                      Notes: {slide.speakerNotes}
                    </p>
                  )}
                </div>
              ))}
            </div>
          )}

          {tab === 'source' && (
            <div className="max-w-4xl mx-auto">
              <pre className="bg-[#171923] text-emerald-100 font-mono text-xs leading-relaxed p-6 rounded-2xl overflow-x-auto whitespace-pre-wrap break-words">
                {rawCopyText}
              </pre>
            </div>
          )}
        </div>

        {/* Footer: Generate in another format */}
        <div className="px-5 md:px-6 py-3.5 border-t border-slate-200 bg-white flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs text-slate-500 truncate max-w-md">
            Prompt: <span className="text-slate-700">{doc.prompt}</span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <span className="text-xs text-slate-500 hidden sm:inline">Also export as:</span>
            <select
              value={targetConvertFormat}
              onChange={(e) => setTargetConvertFormat(e.target.value as ConcreteOutputFormat)}
              className="text-xs font-medium text-[#171923] bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 cursor-pointer"
            >
              {FORMAT_OPTIONS.filter((f) => f.id !== 'auto' && f.id !== doc.outputFormat).map((f) => (
                <option key={f.id} value={f.id}>
                  {f.label} ({f.ext})
                </option>
              ))}
            </select>
            <button
              disabled={converting}
              onClick={() => void onConvertFormat(doc, targetConvertFormat)}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-[#6D28D9] bg-violet-50 hover:bg-violet-100 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
            >
              {converting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <ArrowRightLeft className="w-3.5 h-3.5" />
              )}
              {converting ? 'Converting…' : 'Convert Format'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
