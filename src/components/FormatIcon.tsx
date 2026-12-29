import React from 'react';
import {
  Archive,
  Code2,
  File,
  FileSpreadsheet,
  FileText,
  Globe,
  Image as ImageIcon,
  Presentation,
  Sparkles,
  Table2,
} from 'lucide-react';

export function getFormatAccent(fmt: string): { text: string; bg: string } {
  const f = (fmt || '').toLowerCase();
  if (f === 'xlsx' || f === 'xls' || f === 'csv') return { text: 'text-[#047857]', bg: 'bg-emerald-50' };
  if (f === 'pdf') return { text: 'text-rose-700', bg: 'bg-rose-50' };
  if (f === 'docx' || f === 'doc') return { text: 'text-blue-700', bg: 'bg-blue-50' };
  if (f === 'pptx' || f === 'ppt') return { text: 'text-amber-700', bg: 'bg-amber-50' };
  if (['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg'].includes(f)) return { text: 'text-[#6D28D9]', bg: 'bg-violet-50' };
  if (f === 'json' || f === 'xml') return { text: 'text-indigo-700', bg: 'bg-indigo-50' };
  if (f === 'html' || f === 'htm') return { text: 'text-teal-700', bg: 'bg-teal-50' };
  if (f === 'zip') return { text: 'text-slate-700', bg: 'bg-slate-100' };
  if (f === 'auto') return { text: 'text-[#059669]', bg: 'bg-emerald-50' };
  return { text: 'text-slate-700', bg: 'bg-slate-100' };
}

export function FormatIcon({ format, className = 'w-4 h-4' }: { format: string; className?: string }) {
  const f = (format || '').toLowerCase();
  if (f === 'xlsx' || f === 'xls') return <FileSpreadsheet className={className} />;
  if (f === 'csv') return <Table2 className={className} />;
  if (f === 'pptx' || f === 'ppt') return <Presentation className={className} />;
  if (['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg'].includes(f)) return <ImageIcon className={className} />;
  if (f === 'json' || f === 'xml') return <Code2 className={className} />;
  if (f === 'html' || f === 'htm') return <Globe className={className} />;
  if (f === 'zip') return <Archive className={className} />;
  if (f === 'auto') return <Sparkles className={className} />;
  if (f === 'pdf' || f === 'docx' || f === 'doc' || f === 'md' || f === 'txt') return <FileText className={className} />;
  return <File className={className} />;
}
