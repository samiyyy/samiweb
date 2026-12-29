import React, { useState } from 'react';
import { Loader2, Sparkles, Trash2, X, FolderInput } from 'lucide-react';
import { formatBytes, formatRelativeTime, type UploadedFileItem } from '../lib/types';

interface FilePreviewModalProps {
  file: UploadedFileItem | null;
  onClose: () => void;
  onAnalyze: (id: string) => Promise<void>;
  onMoveFolder: (id: string, folder: string) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onUseInWorkspace: (file: UploadedFileItem) => void;
}

const FOLDERS = ['General', 'Reports', 'Spreadsheets', 'Presentations', 'Scans & Media', 'Archives'];

export function FilePreviewModal({
  file,
  onClose,
  onAnalyze,
  onMoveFolder,
  onDelete,
  onUseInWorkspace,
}: FilePreviewModalProps) {
  const [analyzing, setAnalyzing] = useState(false);
  const [analysisError, setAnalysisError] = useState('');

  if (!file) return null;

  const isImage = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg'].includes(file.extension.toLowerCase());
  const isPdf = file.extension.toLowerCase() === 'pdf';

  const handleAnalyze = async () => {
    setAnalyzing(true);
    setAnalysisError('');
    try {
      await onAnalyze(file.id);
    } catch (err) {
      setAnalysisError(err instanceof Error ? err.message : 'Analysis failed.');
    } finally {
      setAnalyzing(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-[#171923]/40 backdrop-blur-[2px] flex items-center justify-center p-3 md:p-6"
      onClick={onClose}
    >
      <div
        className="w-full max-w-4xl max-h-[88vh] bg-white border border-slate-200 rounded-2xl shadow-2xl flex flex-col overflow-hidden animate-fade-in"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-6 py-4 border-b border-slate-200 bg-[#FAFAFC] flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-[#171923] truncate">{file.name}</h2>
            <p className="text-xs text-slate-500 mt-1">
              {file.extension.toUpperCase()}
              {' · '}
              <span className="tabular-nums">{formatBytes(file.sizeBytes)}</span>
              {' · '}
              {file.folder}
              {' · '}
              {formatRelativeTime(file.uploadedAt)}
            </p>
          </div>
          <button
            onClick={onClose}
            className="p-2 text-slate-500 hover:text-[#171923] hover:bg-slate-100 rounded-lg cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {/* AI Summary block */}
          <div className="bg-violet-50/60 border border-violet-200/70 rounded-xl p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
              <span className="text-xs font-semibold text-[#6D28D9]">Extracted Summary &amp; Insights</span>
              <button
                onClick={() => void handleAnalyze()}
                disabled={analyzing}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white text-[#6D28D9] border border-violet-200 rounded-lg hover:bg-violet-50 disabled:opacity-50 cursor-pointer"
              >
                {analyzing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                {analyzing ? 'Analyzing…' : 'Run AI Summary & OCR'}
              </button>
            </div>
            <p className="text-sm text-slate-700 whitespace-pre-wrap leading-relaxed">
              {file.summary || 'Click "Run AI Summary & OCR" to inspect this file with Gemini.'}
            </p>
            {analysisError && <p className="text-xs text-rose-600 mt-2">{analysisError}</p>}
          </div>

          {/* Native visual / PDF preview */}
          {isImage && (
            <div className="border border-slate-200 rounded-xl overflow-hidden bg-slate-50 flex items-center justify-center p-4">
              <img
                src={`/api/files/${file.id}/raw`}
                alt={file.name}
                className="max-h-[45vh] w-auto object-contain rounded-lg"
              />
            </div>
          )}

          {isPdf && (
            <div className="border border-slate-200 rounded-xl overflow-hidden h-[46vh]">
              <iframe
                src={`/api/files/${file.id}/raw`}
                title={file.name}
                className="w-full h-full bg-slate-100"
              />
            </div>
          )}

          {!isImage && !isPdf && (
            <div>
              <div className="flex items-center justify-between text-xs text-slate-500 mb-2">
                <span>Extracted Content Preview</span>
                <span className="tabular-nums">
                  {file.extractedCharCount.toLocaleString()} characters · {file.chunkCount} processing chunk{file.chunkCount === 1 ? '' : 's'}
                </span>
              </div>
              <pre className="bg-slate-50 border border-slate-200 rounded-xl p-4 text-xs font-mono text-slate-700 max-h-[38vh] overflow-auto whitespace-pre-wrap break-words leading-relaxed">
                {file.extractedTextPreview || 'No selectable text preview available.'}
              </pre>
            </div>
          )}
        </div>

        <div className="px-6 py-3.5 border-t border-slate-200 bg-[#FAFAFC] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <FolderInput className="w-4 h-4 text-slate-400" />
            <select
              value={file.folder}
              onChange={(e) => void onMoveFolder(file.id, e.target.value)}
              className="text-xs font-medium text-[#171923] bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 cursor-pointer"
            >
              {FOLDERS.map((f) => (
                <option key={f} value={f}>
                  {f}
                </option>
              ))}
            </select>
            <button
              onClick={() => void onDelete(file.id)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-rose-600 hover:bg-rose-50 rounded-lg transition-colors cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Remove
            </button>
          </div>

          <button
            onClick={() => {
              onUseInWorkspace(file);
              onClose();
            }}
            className="px-4 py-2 text-xs font-semibold text-white rounded-xl omni-gradient-btn cursor-pointer"
          >
            Use in AI Workspace
          </button>
        </div>
      </div>
    </div>
  );
}
