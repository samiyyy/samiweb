import React, { useRef, useState } from 'react';
import { CheckCircle2, FileUp, Loader2, AlertCircle, UploadCloud } from 'lucide-react';
import { formatBytes, type UploadQueueItem } from '../lib/types';

interface FileDropzoneProps {
  onFilesSelected: (files: File[], folder: string) => void;
  uploadQueue: UploadQueueItem[];
  compact?: boolean;
  defaultFolder?: string;
  folders?: string[];
}

export function FileDropzone({
  onFilesSelected,
  uploadQueue,
  compact = false,
  defaultFolder = 'General',
  folders = ['General', 'Reports', 'Spreadsheets', 'Presentations', 'Scans & Media', 'Archives'],
}: FileDropzoneProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [targetFolder, setTargetFolder] = useState(defaultFolder);

  const handleFiles = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    onFilesSelected(Array.from(fileList), targetFolder);
    if (inputRef.current) inputRef.current.value = '';
  };

  const activeQueue = uploadQueue.filter((q) => q.status !== 'done' || Date.now() > 0).slice(0, 6);

  return (
    <div className="space-y-3">
      <div
        role="button"
        tabIndex={0}
        onClick={() => inputRef.current?.click()}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            inputRef.current?.click();
          }
        }}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          handleFiles(e.dataTransfer.files);
        }}
        className={`relative group rounded-2xl border-2 border-dashed transition-all duration-200 cursor-pointer focus-visible:ring-2 focus-visible:ring-[#10B981] ${
          dragging
            ? 'border-[#10B981] bg-emerald-50/70'
            : 'border-slate-200 hover:border-[#10B981]/60 bg-white hover:bg-emerald-50/20'
        } ${compact ? 'px-5 py-6' : 'px-6 py-9 md:py-11'}`}
      >
        <input
          ref={inputRef}
          type="file"
          multiple
          className="hidden"
          onChange={(e) => handleFiles(e.target.files)}
          aria-label="Upload files"
        />

        <div className="flex flex-col items-center text-center">
          <div
            className={`rounded-2xl flex items-center justify-center mb-3.5 transition-transform duration-200 group-hover:scale-105 ${
              dragging ? 'bg-[#10B981] text-white' : 'bg-gradient-to-br from-emerald-50 to-violet-50 text-[#059669]'
            } ${compact ? 'w-11 h-11' : 'w-14 h-14'}`}
          >
            {dragging ? <FileUp className={compact ? 'w-5 h-5' : 'w-6 h-6'} /> : <UploadCloud className={compact ? 'w-5 h-5' : 'w-7 h-7'} />}
          </div>

          <h3 className={`font-semibold text-[#171923] ${compact ? 'text-sm' : 'text-base md:text-lg'}`}>
            {dragging ? 'Release to add files to your workspace' : 'Drop any number of files here, or click to browse'}
          </h3>
          <p className="text-xs md:text-sm text-slate-500 mt-1.5 max-w-xl leading-relaxed">
            PDF · Word · Excel · CSV · PowerPoint · PNG, JPG, WEBP, SVG · TXT &amp; Markdown · JSON &amp; XML · ZIP archives
          </p>

          <div className="mt-4 flex flex-wrap items-center justify-center gap-3" onClick={(e) => e.stopPropagation()}>
            <label className="inline-flex items-center gap-2 text-xs text-slate-600">
              <span>Folder:</span>
              <select
                value={targetFolder}
                onChange={(e) => setTargetFolder(e.target.value)}
                className="text-xs font-medium text-[#171923] bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 cursor-pointer hover:border-slate-300"
              >
                {folders.map((f) => (
                  <option key={f} value={f}>
                    {f}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              className="px-4 py-1.5 text-xs font-semibold text-[#047857] bg-emerald-50 hover:bg-emerald-100 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Select Files
            </button>
          </div>
        </div>
      </div>

      {activeQueue.length > 0 && (
        <div className="space-y-2">
          {activeQueue.map((item) => (
            <div
              key={item.tempId}
              className="flex items-center gap-3 px-4 py-2.5 rounded-xl bg-white border border-slate-200"
            >
              {item.status === 'done' ? (
                <CheckCircle2 className="w-4 h-4 text-[#10B981] shrink-0" />
              ) : item.status === 'error' ? (
                <AlertCircle className="w-4 h-4 text-rose-500 shrink-0" />
              ) : (
                <Loader2 className="w-4 h-4 text-[#8B5CF6] animate-spin shrink-0" />
              )}
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-medium text-[#171923] truncate">{item.name}</span>
                  <span className="text-slate-500 tabular-nums whitespace-nowrap shrink-0">
                    {item.status === 'processing'
                      ? 'Extracting…'
                      : item.status === 'done'
                        ? 'Ready'
                        : item.status === 'error'
                          ? item.error || 'Error'
                          : `${item.progress}%`}
                    {' · '}
                    {formatBytes(item.sizeBytes)}
                  </span>
                </div>
                {item.status !== 'done' && item.status !== 'error' && (
                  <div className="mt-1.5 h-1.5 w-full bg-slate-100 rounded-full overflow-hidden">
                    <div
                      className="h-full rounded-full transition-all duration-200"
                      style={{
                        width: `${Math.max(item.progress, 6)}%`,
                        background: 'linear-gradient(90deg, #10B981, #8B5CF6)',
                      }}
                    />
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
