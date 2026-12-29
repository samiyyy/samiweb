import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  AlertCircle,
  ArrowRight,
  ArrowUpRight,
  Check,
  CheckSquare,
  Clock,
  Download,
  Eye,
  FilePlus2,
  FolderOpen,
  Loader2,
  Menu,
  Plus,
  Search,
  Sparkles,
  Square,
  Trash2,
  Wand2,
} from 'lucide-react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { FileDropzone } from './components/FileDropzone';
import { FilePreviewModal } from './components/FilePreviewModal';
import { FormatIcon, getFormatAccent } from './components/FormatIcon';
import { ResultPreviewModal } from './components/ResultPreviewModal';
import { Sidebar } from './components/Sidebar';
import {
  analyzeFile,
  convertOutputFormat,
  fetchActivity,
  fetchFiles,
  fetchHealth,
  fetchOutputs,
  generateDocumentStream,
  removeFile,
  removeOutput,
  renameOutput,
  triggerDownload,
  updateFile,
  uploadFileSmart,
} from './lib/api';
import { auth, db, googleProvider, handleFirestoreError, OperationType } from './lib/firebase';
import {
  BUILTIN_TEMPLATES,
  FORMAT_OPTIONS,
  formatBytes,
  formatRelativeTime,
  type ActivityItem,
  type ConcreteOutputFormat,
  type GeneratedDocItem,
  type NavSection,
  type OutputFormat,
  type UploadedFileItem,
  type UploadQueueItem,
  type WorkspaceTemplate,
} from './lib/types';

const PROMPT_SUGGESTIONS = [
  'Convert this PDF into a professional Excel spreadsheet with SUM and AVERAGE formulas.',
  'Generate a polished Word report analyzing the uploaded Excel data.',
  'Create an 8-slide PowerPoint presentation summarizing these documents with charts.',
  'Extract all tables from the uploaded files into one clean Excel workbook.',
  'Combine multiple documents into one executive summary PDF report.',
  'Convert the uploaded image into an editable Word document.',
];

function OmniCreateApp() {
  const [activeNav, setActiveNav] = useState<NavSection>('dashboard');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  // Backend readiness
  const [geminiReady, setGeminiReady] = useState<boolean>(true);
  const [loadingInitial, setLoadingInitial] = useState(true);

  // Auth & Firebase cloud sync
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [customTemplates, setCustomTemplates] = useState<WorkspaceTemplate[]>([]);
  const [defaultFormat, setDefaultFormat] = useState<OutputFormat>('auto');

  // Workspace data
  const [files, setFiles] = useState<UploadedFileItem[]>([]);
  const [outputs, setOutputs] = useState<GeneratedDocItem[]>([]);
  const [activity, setActivity] = useState<ActivityItem[]>([]);
  const [uploadQueue, setUploadQueue] = useState<UploadQueueItem[]>([]);

  // Composer state
  const [prompt, setPrompt] = useState('');
  const [outputFormat, setOutputFormat] = useState<OutputFormat>('auto');
  const [selectedFileIds, setSelectedFileIds] = useState<string[]>([]);
  const [generating, setGenerating] = useState(false);
  const [genProgress, setGenProgress] = useState<{ stage: string; message: string } | null>(null);
  const [genError, setGenError] = useState<string | null>(null);

  // Filtering / Search
  const [fileSearch, setFileSearch] = useState('');
  const [fileFolderFilter, setFileFolderFilter] = useState('All');
  const [genSearch, setGenSearch] = useState('');
  const [genFormatFilter, setGenFormatFilter] = useState('all');
  const [templateCategory, setTemplateCategory] = useState('All');

  // Modals
  const [previewDoc, setPreviewDoc] = useState<GeneratedDocItem | null>(null);
  const [previewFile, setPreviewFile] = useState<UploadedFileItem | null>(null);
  const [converting, setConverting] = useState(false);

  // New template creator modal state
  const [showNewTemplate, setShowNewTemplate] = useState(false);
  const [tplDraft, setTplDraft] = useState({
    title: '',
    description: '',
    prompt: '',
    outputFormat: 'pdf' as OutputFormat,
    category: 'Custom',
  });

  // Toast feedback
  const [toast, setToast] = useState<{ text: string; kind: 'ok' | 'err' } | null>(null);
  const notify = useCallback((text: string, kind: 'ok' | 'err' = 'ok') => {
    setToast({ text, kind });
    setTimeout(() => setToast(null), 3200);
  }, []);

  // Refresh server workspace
  const refreshAll = useCallback(async () => {
    try {
      const [h, f, o, a] = await Promise.all([fetchHealth(), fetchFiles(), fetchOutputs(), fetchActivity()]);
      setGeminiReady(h.geminiConfigured);
      setFiles(f);
      setOutputs(o);
      setActivity(a);
    } catch (err) {
      console.error(err);
    } finally {
      setLoadingInitial(false);
    }
  }, []);

  useEffect(() => {
    void refreshAll();
  }, [refreshAll]);

  // Firebase Auth subscription & Firestore profile/templates load
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (fbUser) => {
      setUser(fbUser);
      setAuthReady(true);
      if (!fbUser) {
        setCustomTemplates([]);
        return;
      }
      try {
        const userRef = doc(db, 'users', fbUser.uid);
        const snap = await getDoc(userRef);
        if (!snap.exists()) {
          await setDoc(userRef, {
            uid: fbUser.uid,
            displayName: (fbUser.displayName || 'Workspace User').slice(0, 120),
            email: (fbUser.email || 'user@example.com').slice(0, 200),
            defaultFormat: 'auto',
            themeAccent: 'emerald-purple',
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } else {
          const data = snap.data();
          if (typeof data.defaultFormat === 'string') {
            setDefaultFormat(data.defaultFormat as OutputFormat);
            setOutputFormat(data.defaultFormat as OutputFormat);
          }
        }
        // Load saved custom templates
        const tplQuery = query(
          collection(db, 'users', fbUser.uid, 'templates'),
          where('ownerId', '==', fbUser.uid),
          orderBy('createdAt', 'desc'),
          limit(50)
        );
        const tplSnap = await getDocs(tplQuery);
        const loaded: WorkspaceTemplate[] = tplSnap.docs.map((d) => {
          const data = d.data();
          return {
            id: d.id,
            title: String(data.title || 'Template'),
            description: String(data.description || ''),
            prompt: String(data.prompt || ''),
            outputFormat: (data.outputFormat || 'auto') as OutputFormat,
            category: String(data.category || 'Custom'),
            isCustom: true,
          };
        });
        setCustomTemplates(loaded);
      } catch (err) {
        console.warn('Firestore profile sync skipped:', err);
      }
    });
    return unsub;
  }, []);

  // Cloud metadata helper when authenticated
  const syncGenerationToCloud = useCallback(
    async (record: GeneratedDocItem) => {
      if (!user || !user.emailVerified) return;
      try {
        const docRef = doc(db, 'users', user.uid, 'generations', record.id);
        await setDoc(docRef, {
          id: record.id,
          ownerId: user.uid,
          title: record.title.slice(0, 200),
          prompt: record.prompt.slice(0, 4000),
          outputFormat: record.outputFormat,
          fileName: record.fileName.slice(0, 260),
          mimeType: record.mimeType.slice(0, 160),
          sizeBytes: record.sizeBytes,
          status: 'completed',
          summaryText: (record.summaryText || '').slice(0, 2000),
          sourceFileCount: record.sourceFileIds.length,
          serverGenId: record.id,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        console.warn('Cloud generation sync warning:', err);
      }
    },
    [user]
  );

  const syncFileToCloud = useCallback(
    async (item: UploadedFileItem) => {
      if (!user || !user.emailVerified) return;
      try {
        const fileRef = doc(db, 'users', user.uid, 'files', item.id);
        await setDoc(fileRef, {
          id: item.id,
          ownerId: user.uid,
          name: item.name.slice(0, 260),
          mimeType: (item.mimeType || 'application/octet-stream').slice(0, 160),
          extension: item.extension.slice(0, 24),
          sizeBytes: item.sizeBytes,
          folder: item.folder.slice(0, 120),
          status: item.status,
          summary: (item.summary || '').slice(0, 1500),
          serverFileId: item.id,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        console.warn('Cloud file sync warning:', err);
      }
    },
    [user]
  );

  const handleSignIn = async () => {
    try {
      await signInWithPopup(auth, googleProvider);
      notify('Signed in and connected to cloud workspace sync.');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Sign-in cancelled.', 'err');
    }
  };

  const handleSignOut = async () => {
    await signOut(auth);
    notify('Signed out.');
  };

  // Multi-file chunked upload handler (unlimited files!)
  const handleFilesSelected = async (incomingFiles: File[], folder: string) => {
    const newEntries: UploadQueueItem[] = incomingFiles.map((f, idx) => ({
      tempId: `q_${Date.now()}_${idx}`,
      name: f.name,
      sizeBytes: f.size,
      progress: 4,
      status: 'uploading',
    }));
    setUploadQueue((prev) => [...newEntries, ...prev]);

    const uploadedIds: string[] = [];
    await Promise.all(
      incomingFiles.map(async (file, idx) => {
        const tempId = newEntries[idx].tempId;
        try {
          const meta = await uploadFileSmart(file, folder, (pct, st) => {
            setUploadQueue((prev) =>
              prev.map((q) => (q.tempId === tempId ? { ...q, progress: pct, status: st } : q))
            );
          });
          setUploadQueue((prev) =>
            prev.map((q) => (q.tempId === tempId ? { ...q, progress: 100, status: 'done' } : q))
          );
          setFiles((prev) => [meta, ...prev.filter((x) => x.id !== meta.id)]);
          uploadedIds.push(meta.id);
          void syncFileToCloud(meta);
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Upload failed';
          setUploadQueue((prev) =>
            prev.map((q) => (q.tempId === tempId ? { ...q, status: 'error', error: msg } : q))
          );
          notify(`${file.name}: ${msg}`, 'err');
        }
      })
    );

    if (uploadedIds.length > 0) {
      setSelectedFileIds((prev) => Array.from(new Set([...uploadedIds, ...prev])));
      notify(`Uploaded ${uploadedIds.length} file${uploadedIds.length === 1 ? '' : 's'} and queued for AI context.`);
      void fetchActivity().then(setActivity).catch(() => {});
      setTimeout(() => {
        setUploadQueue((prev) => prev.filter((q) => q.status !== 'done'));
      }, 3200);
    }
  };

  // Toggle file selection for generation
  const toggleFileSelection = (id: string) => {
    setSelectedFileIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  // Main AI Generation handler (SSE streaming!)
  const handleGenerate = async (override?: { prompt?: string; format?: OutputFormat; fileIds?: string[] }) => {
    const usePrompt = (override?.prompt ?? prompt).trim();
    const useFormat = override?.format ?? outputFormat;
    const useFileIds = override?.fileIds ?? selectedFileIds;

    if (!usePrompt) {
      setGenError('Describe what you want OmniCreate AI to create or convert.');
      return;
    }

    setGenerating(true);
    setGenError(null);
    setGenProgress({ stage: 'starting', message: 'Initializing AI generation pipeline…' });

    try {
      const record = await generateDocumentStream({
        prompt: usePrompt,
        outputFormat: useFormat,
        fileIds: useFileIds,
        onProgress: (info) => setGenProgress({ stage: info.stage, message: info.message }),
      });

      setOutputs((prev) => [record, ...prev.filter((o) => o.id !== record.id)]);
      setPreviewDoc(record);
      void syncGenerationToCloud(record);
      void fetchActivity().then(setActivity).catch(() => {});
      notify(`Generated ${record.fileName}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Generation failed.';
      setGenError(msg);
      notify(msg, 'err');
    } finally {
      setGenerating(false);
      setGenProgress(null);
    }
  };

  const handleConvertFormat = async (sourceDoc: GeneratedDocItem, format: ConcreteOutputFormat) => {
    setConverting(true);
    try {
      const next = await convertOutputFormat(sourceDoc.id, format);
      setOutputs((prev) => [next, ...prev.filter((o) => o.id !== next.id)]);
      setPreviewDoc(next);
      void syncGenerationToCloud(next);
      void fetchActivity().then(setActivity).catch(() => {});
      notify(`Converted to ${next.fileName}`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Conversion failed.', 'err');
    } finally {
      setConverting(false);
    }
  };

  const handleRenameOutput = async (id: string, title: string) => {
    try {
      const updated = await renameOutput(id, title);
      setOutputs((prev) => prev.map((o) => (o.id === id ? updated : o)));
      setPreviewDoc((prev) => (prev?.id === id ? updated : prev));
      if (user && user.emailVerified) {
        try {
          await updateDoc(doc(db, 'users', user.uid, 'generations', id), {
            title: title.slice(0, 200),
            updatedAt: serverTimestamp(),
          });
        } catch {
          // Ignore cloud rename error if doc only local
        }
      }
      notify('Document renamed.');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Rename failed.', 'err');
    }
  };

  const handleDeleteOutput = async (id: string) => {
    try {
      await removeOutput(id);
      setOutputs((prev) => prev.filter((o) => o.id !== id));
      if (previewDoc?.id === id) setPreviewDoc(null);
      if (user && user.emailVerified) {
        deleteDoc(doc(db, 'users', user.uid, 'generations', id)).catch(() => {});
      }
      void fetchActivity().then(setActivity).catch(() => {});
      notify('Generated document removed.');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Delete failed.', 'err');
    }
  };

  const handleDeleteFile = async (id: string) => {
    try {
      await removeFile(id);
      setFiles((prev) => prev.filter((f) => f.id !== id));
      setSelectedFileIds((prev) => prev.filter((x) => x !== id));
      if (previewFile?.id === id) setPreviewFile(null);
      if (user && user.emailVerified) {
        deleteDoc(doc(db, 'users', user.uid, 'files', id)).catch(() => {});
      }
      void fetchActivity().then(setActivity).catch(() => {});
      notify('File removed.');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Delete failed.', 'err');
    }
  };

  const handleMoveFolder = async (id: string, folder: string) => {
    try {
      const updated = await updateFile(id, { folder });
      setFiles((prev) => prev.map((f) => (f.id === id ? updated : f)));
      setPreviewFile((prev) => (prev?.id === id ? updated : prev));
      notify(`Moved to ${folder}.`);
    } catch {
      notify('Could not move file.', 'err');
    }
  };

  const handleAnalyzeFile = async (id: string) => {
    const updated = await analyzeFile(id);
    setFiles((prev) => prev.map((f) => (f.id === id ? updated : f)));
    setPreviewFile((prev) => (prev?.id === id ? updated : prev));
    notify('AI summary and OCR updated.');
  };

  const handleSaveDefaultFormat = async (fmt: OutputFormat) => {
    setDefaultFormat(fmt);
    setOutputFormat(fmt);
    if (user && user.emailVerified) {
      try {
        await updateDoc(doc(db, 'users', user.uid), {
          defaultFormat: fmt,
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `users/${user.uid}`);
      }
    }
    notify(`Default output format saved (${fmt.toUpperCase()}).`);
  };

  const handleSaveCustomTemplate = async () => {
    if (!tplDraft.title.trim() || !tplDraft.prompt.trim()) {
      notify('Please enter a template title and prompt.', 'err');
      return;
    }
    const id = `tpl_${Date.now()}`;
    const nextTpl: WorkspaceTemplate = {
      id,
      title: tplDraft.title.trim(),
      description: tplDraft.description.trim() || 'Saved custom prompt template',
      prompt: tplDraft.prompt.trim(),
      outputFormat: tplDraft.outputFormat,
      category: tplDraft.category || 'Custom',
      isCustom: true,
    };

    if (user && user.emailVerified) {
      try {
        await setDoc(doc(db, 'users', user.uid, 'templates', id), {
          id,
          ownerId: user.uid,
          title: nextTpl.title.slice(0, 120),
          description: nextTpl.description.slice(0, 300),
          prompt: nextTpl.prompt.slice(0, 3000),
          outputFormat: nextTpl.outputFormat,
          category: nextTpl.category.slice(0, 60),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, `users/${user.uid}/templates/${id}`);
      }
    }

    setCustomTemplates((prev) => [nextTpl, ...prev]);
    setShowNewTemplate(false);
    setTplDraft({ title: '', description: '', prompt: '', outputFormat: 'pdf', category: 'Custom' });
    notify('Template saved.');
  };

  const allTemplates = useMemo(() => [...customTemplates, ...BUILTIN_TEMPLATES], [customTemplates]);
  const templateCategories = useMemo(
    () => ['All', ...Array.from(new Set(allTemplates.map((t) => t.category)))],
    [allTemplates]
  );

  const filteredFiles = useMemo(() => {
    return files.filter((f) => {
      const matchFolder = fileFolderFilter === 'All' || f.folder === fileFolderFilter;
      const q = fileSearch.trim().toLowerCase();
      const matchSearch = !q || f.name.toLowerCase().includes(q) || f.extension.toLowerCase().includes(q);
      return matchFolder && matchSearch;
    });
  }, [files, fileSearch, fileFolderFilter]);

  const filteredOutputs = useMemo(() => {
    return outputs.filter((o) => {
      const matchFmt = genFormatFilter === 'all' || o.outputFormat === genFormatFilter;
      const q = genSearch.trim().toLowerCase();
      const matchSearch = !q || o.title.toLowerCase().includes(q) || o.fileName.toLowerCase().includes(q) || o.prompt.toLowerCase().includes(q);
      return matchFmt && matchSearch;
    });
  }, [outputs, genSearch, genFormatFilter]);

  const foldersList = useMemo(
    () => ['All', ...Array.from(new Set(['General', 'Reports', 'Spreadsheets', 'Presentations', 'Scans & Media', 'Archives', ...files.map((f) => f.folder)]))],
    [files]
  );

  const totalStorageBytes = useMemo(() => files.reduce((s, f) => s + (f.sizeBytes || 0), 0), [files]);

  const navTitle: Record<NavSection, string> = {
    dashboard: 'Dashboard',
    workspace: 'AI Workspace',
    files: 'My Files',
    generated: 'Generated Documents',
    activity: 'Recent Activity',
    templates: 'Templates',
    settings: 'Settings',
  };

  // Reusable Prompt + Format Composer Block
  const renderComposer = (variant: 'dashboard' | 'workspace') => (
    <div className="bg-white border border-slate-200 rounded-2xl p-5 md:p-6 space-y-5">
      {/* Attached source files summary */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-4 border-b border-slate-100">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <span className="text-xs font-semibold text-[#171923]">Source Files:</span>
          {selectedFileIds.length === 0 ? (
            <span className="text-xs text-slate-500">
              None attached — AI will create directly from your instructions (or select uploaded files below)
            </span>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              {selectedFileIds.slice(0, 6).map((id) => {
                const f = files.find((item) => item.id === id);
                if (!f) return null;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => toggleFileSelection(id)}
                    className="inline-flex items-center gap-1.5 text-xs text-[#047857] bg-emerald-50 hover:bg-emerald-100 px-2.5 py-1 rounded-lg transition-colors max-w-[180px] cursor-pointer"
                    title="Click to remove from context"
                  >
                    <FormatIcon format={f.extension} className="w-3 h-3 shrink-0" />
                    <span className="truncate">{f.name}</span>
                  </button>
                );
              })}
              {selectedFileIds.length > 6 && (
                <span className="text-xs text-slate-500 tabular-nums">+{selectedFileIds.length - 6} more</span>
              )}
              <button
                type="button"
                onClick={() => setSelectedFileIds([])}
                className="text-xs text-slate-500 hover:text-rose-600 cursor-pointer underline underline-offset-2"
              >
                Clear
              </button>
            </div>
          )}
        </div>
        {files.length > 0 && selectedFileIds.length < files.length && (
          <button
            type="button"
            onClick={() => setSelectedFileIds(files.map((f) => f.id))}
            className="text-xs font-medium text-[#6D28D9] hover:text-[#5B21B6] whitespace-nowrap cursor-pointer"
          >
            Select all ({files.length})
          </button>
        )}
      </div>

      {/* Prompt textarea */}
      <div>
        <label htmlFor={`prompt-${variant}`} className="sr-only">
          Describe what you want OmniCreate AI to create
        </label>
        <textarea
          id={`prompt-${variant}`}
          rows={variant === 'workspace' ? 5 : 4}
          value={prompt}
          onChange={(e) => {
            setPrompt(e.target.value);
            if (genError) setGenError(null);
          }}
          placeholder="Tell OmniCreate AI what to create or convert — e.g. 'Extract all tables from these PDFs into a formatted Excel workbook with SUM formulas and an executive summary sheet.'"
          className="w-full resize-y bg-[#FAFAFC] border border-slate-200 focus:border-[#10B981] focus:bg-white rounded-xl px-4 py-3.5 text-[14.5px] text-[#171923] placeholder:text-slate-400 leading-relaxed transition-colors outline-none"
        />

        {/* Quick prompt chips */}
        <div className="mt-2.5 flex flex-wrap gap-2">
          {PROMPT_SUGGESTIONS.slice(0, variant === 'workspace' ? 6 : 3).map((s, idx) => (
            <button
              key={idx}
              type="button"
              onClick={() => setPrompt(s)}
              className="text-left text-xs text-slate-600 hover:text-[#047857] bg-slate-50 hover:bg-emerald-50 border border-slate-200/80 rounded-lg px-2.5 py-1.5 transition-colors line-clamp-1 max-w-[360px] cursor-pointer"
            >
              {s}
            </button>
          ))}
        </div>
      </div>

      {/* Output format selector */}
      <div>
        <div className="flex items-center justify-between mb-2">
          <span className="text-xs font-semibold text-[#171923]">Output Format</span>
          <span className="text-xs text-slate-500">
            {FORMAT_OPTIONS.find((f) => f.id === outputFormat)?.desc}
          </span>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {FORMAT_OPTIONS.map((opt) => {
            const active = outputFormat === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => setOutputFormat(opt.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border transition-all whitespace-nowrap cursor-pointer ${
                  active
                    ? 'bg-[#171923] text-white border-[#171923]'
                    : 'bg-white text-slate-700 border-slate-200 hover:border-[#8B5CF6]/50 hover:text-[#6D28D9]'
                }`}
              >
                <FormatIcon format={opt.id} className="w-3.5 h-3.5" />
                {opt.short}
              </button>
            );
          })}
        </div>
      </div>

      {genError && (
        <div className="flex items-start gap-2.5 text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-4 py-3">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{genError}</span>
        </div>
      )}

      {generating && genProgress && (
        <div className="flex items-center gap-3 text-xs text-[#6D28D9] bg-violet-50 border border-violet-200 rounded-xl px-4 py-3">
          <Loader2 className="w-4 h-4 animate-spin shrink-0" />
          <span className="font-medium">{genProgress.message}</span>
        </div>
      )}

      {/* Primary Generate bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
        <p className="text-xs text-slate-500">
          {selectedFileIds.length > 0
            ? `Grounded in ${selectedFileIds.length} selected file${selectedFileIds.length === 1 ? '' : 's'} with full content extraction`
            : 'Generates real, downloadable binary files directly in your selected format'}
        </p>
        <button
          type="button"
          disabled={generating}
          onClick={() => void handleGenerate()}
          className="inline-flex items-center gap-2 px-6 py-2.5 text-sm font-semibold text-white rounded-xl omni-gradient-btn disabled:opacity-60 transition-opacity shadow-sm whitespace-nowrap shrink-0 cursor-pointer"
        >
          {generating ? <Loader2 className="w-4 h-4 animate-spin" /> : <Wand2 className="w-4 h-4" />}
          {generating ? 'Generating…' : 'Generate File'}
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#FAFAFC] text-[#171923] flex">
      <Sidebar
        active={activeNav}
        onSelect={setActiveNav}
        fileCount={files.length}
        outputCount={outputs.length}
        user={user}
        onSignIn={() => void handleSignIn()}
        onSignOut={() => void handleSignOut()}
        mobileOpen={mobileNavOpen}
        onCloseMobile={() => setMobileNavOpen(false)}
      />

      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top bar — clean contextual header */}
        <header className="sticky top-0 z-30 h-16 bg-white/90 backdrop-blur-md border-b border-slate-200/80 px-4 md:px-8 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              onClick={() => setMobileNavOpen(true)}
              className="lg:hidden p-2 text-slate-600 hover:text-[#171923] rounded-lg cursor-pointer"
              aria-label="Open menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <h1 className="font-display text-lg font-semibold text-[#171923] truncate">
              {navTitle[activeNav]}
            </h1>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {activeNav !== 'workspace' && (
              <button
                onClick={() => setActiveNav('workspace')}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white rounded-xl omni-gradient-btn whitespace-nowrap shrink-0 cursor-pointer"
              >
                <FilePlus2 className="w-3.5 h-3.5" />
                New Generation
              </button>
            )}
          </div>
        </header>

        {/* Main content viewport */}
        <main className="flex-1 w-full max-w-[1240px] mx-auto px-4 md:px-8 py-6 md:py-8 space-y-8 animate-fade-in">
          {!geminiReady && (
            <div className="flex items-center justify-between gap-3 px-4 py-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-800">
              <span>
                Server AI key is not detected yet. Add <strong>GEMINI_API_KEY</strong> in <strong>Settings &gt; Secrets</strong> to enable document generation.
              </span>
            </div>
          )}

          {/* ==================== DASHBOARD ==================== */}
          {activeNav === 'dashboard' && (
            <>
              {/* Hero Split Banner */}
              <section className="grid grid-cols-1 lg:grid-cols-12 rounded-2xl bg-white border border-slate-200 overflow-hidden items-stretch">
                <div className="lg:col-span-7 p-6 md:p-9 flex flex-col justify-center">
                  <p className="text-xs font-semibold text-[#047857] tracking-wide mb-2">
                    All-in-One AI Document Studio
                  </p>
                  <h2 className="font-display text-3xl md:text-[36px] font-bold tracking-tight leading-[1.15] text-[#171923]">
                    Upload anything,{' '}
                    <span className="omni-gradient-text">generate any format.</span>
                  </h2>
                  <p className="text-[14.5px] text-slate-600 mt-3 max-w-xl leading-relaxed">
                    Drop unlimited PDFs, Word reports, Excel sheets, PowerPoint decks, images, or ZIP archives.
                    Describe what you need in plain English and download finished, formatted files.
                  </p>
                  <div className="mt-6 flex flex-wrap items-center gap-6 text-xs text-slate-500">
                    <div>
                      <span className="block text-xl font-bold text-[#171923] tabular-nums">{files.length}</span>
                      Source files
                    </div>
                    <div className="h-7 w-px bg-slate-200" />
                    <div>
                      <span className="block text-xl font-bold text-[#171923] tabular-nums">{outputs.length}</span>
                      Generated outputs
                    </div>
                    <div className="h-7 w-px bg-slate-200" />
                    <div>
                      <span className="block text-xl font-bold text-[#171923] tabular-nums">
                        {formatBytes(totalStorageBytes)}
                      </span>
                      Workspace storage
                    </div>
                  </div>
                </div>
                <div className="lg:col-span-5 relative min-h-[200px] lg:min-h-full bg-gradient-to-br from-emerald-50 to-violet-50">
                  <img
                    src="/src/assets/images/hero_studio_banner_1798567033120.jpg"
                    alt="Layered translucent glass documents with emerald and violet light refraction"
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                </div>
              </section>

              {/* Upload Dropzone */}
              <section>
                <FileDropzone onFilesSelected={(f, folder) => void handleFilesSelected(f, folder)} uploadQueue={uploadQueue} />
              </section>

              {/* AI Prompt + Format Selector */}
              <section>{renderComposer('dashboard')}</section>

              {/* Quick Action Cards */}
              <section>
                <div className="flex items-center justify-between mb-4">
                  <h3 className="font-display text-lg font-semibold text-[#171923]">Quick Workflows</h3>
                  <button
                    onClick={() => setActiveNav('templates')}
                    className="text-xs font-medium text-[#6D28D9] hover:text-[#5B21B6] inline-flex items-center gap-1 cursor-pointer"
                  >
                    View all templates
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
                  {BUILTIN_TEMPLATES.slice(0, 3).map((tpl) => (
                    <button
                      key={tpl.id}
                      onClick={() => {
                        setPrompt(tpl.prompt);
                        setOutputFormat(tpl.outputFormat);
                        setActiveNav('workspace');
                      }}
                      className="text-left bg-white border border-slate-200 hover:border-[#10B981]/60 rounded-2xl overflow-hidden transition-all group cursor-pointer flex flex-col"
                    >
                      {tpl.image && (
                        <div className="aspect-[16/10] w-full overflow-hidden bg-slate-100">
                          <img
                            src={tpl.image}
                            alt={tpl.title}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                          />
                        </div>
                      )}
                      <div className="p-5 flex-1 flex flex-col">
                        <p className="text-xs text-slate-500 mb-1">
                          {tpl.category} · {tpl.outputFormat.toUpperCase()}
                        </p>
                        <h4 className="font-semibold text-[15px] text-[#171923] group-hover:text-[#047857] transition-colors">
                          {tpl.title}
                        </h4>
                        <p className="text-xs text-slate-600 mt-1.5 leading-relaxed flex-1">
                          {tpl.description}
                        </p>
                      </div>
                    </button>
                  ))}
                </div>
              </section>

              {/* Recent Generated Documents */}
              <section>
                <div className="flex items-center justify-between mb-4">
                  <h3 className="font-display text-lg font-semibold text-[#171923]">Recent Generated Files</h3>
                  {outputs.length > 0 && (
                    <button
                      onClick={() => setActiveNav('generated')}
                      className="text-xs font-medium text-[#047857] hover:text-[#065F46] inline-flex items-center gap-1 cursor-pointer"
                    >
                      Open Download Center
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                {loadingInitial ? (
                  <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center text-sm text-slate-500">
                    Loading workspace…
                  </div>
                ) : outputs.length === 0 ? (
                  <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center">
                    <Sparkles className="w-7 h-7 text-[#8B5CF6] mx-auto mb-3 opacity-80" />
                    <p className="text-sm font-medium text-[#171923]">No generated documents yet</p>
                    <p className="text-xs text-slate-500 mt-1">
                      Upload source files or enter an instruction above to create your first downloadable PDF, Word, Excel, or PowerPoint file.
                    </p>
                  </div>
                ) : (
                  <div className="bg-white border border-slate-200 rounded-2xl divide-y divide-slate-100 overflow-hidden">
                    {outputs.slice(0, 5).map((docItem) => {
                      const accent = getFormatAccent(docItem.outputFormat);
                      return (
                        <div
                          key={docItem.id}
                          className="px-5 py-3.5 flex items-center justify-between gap-4 hover:bg-slate-50/70 transition-colors"
                        >
                          <button
                            onClick={() => setPreviewDoc(docItem)}
                            className="flex items-center gap-3.5 min-w-0 flex-1 text-left cursor-pointer"
                          >
                            <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${accent.bg} ${accent.text}`}>
                              <FormatIcon format={docItem.outputFormat} className="w-4 h-4" />
                            </div>
                            <div className="min-w-0">
                              <div className="text-sm font-semibold text-[#171923] truncate">{docItem.title}</div>
                              <div className="text-xs text-slate-500 truncate mt-0.5">
                                {docItem.fileName} · {docItem.outputFormat.toUpperCase()} ·{' '}
                                <span className="tabular-nums">{formatBytes(docItem.sizeBytes)}</span> ·{' '}
                                {formatRelativeTime(docItem.createdAt)}
                              </div>
                            </div>
                          </button>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              onClick={() => setPreviewDoc(docItem)}
                              className="px-3 py-1.5 text-xs font-medium text-slate-600 hover:text-[#171923] hover:bg-slate-100 rounded-lg cursor-pointer whitespace-nowrap"
                            >
                              Preview
                            </button>
                            <button
                              onClick={() => triggerDownload(docItem.id, docItem.fileName)}
                              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-[#047857] bg-emerald-50 hover:bg-emerald-100 rounded-lg cursor-pointer whitespace-nowrap"
                            >
                              <Download className="w-3.5 h-3.5" />
                              Download
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            </>
          )}

          {/* ==================== AI WORKSPACE ==================== */}
          {activeNav === 'workspace' && (
            <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
              <div className="xl:col-span-8 space-y-5">
                {renderComposer('workspace')}
                <FileDropzone
                  compact
                  onFilesSelected={(f, folder) => void handleFilesSelected(f, folder)}
                  uploadQueue={uploadQueue}
                />
              </div>

              <aside className="xl:col-span-4 space-y-5">
                <div className="bg-white border border-slate-200 rounded-2xl p-5">
                  <div className="flex items-center justify-between mb-3">
                    <h3 className="text-sm font-semibold text-[#171923]">
                      Context Files ({selectedFileIds.length}/{files.length})
                    </h3>
                    {files.length > 0 && (
                      <button
                        onClick={() =>
                          setSelectedFileIds(selectedFileIds.length === files.length ? [] : files.map((f) => f.id))
                        }
                        className="text-xs font-medium text-[#6D28D9] cursor-pointer"
                      >
                        {selectedFileIds.length === files.length ? 'Clear all' : 'Select all'}
                      </button>
                    )}
                  </div>

                  {files.length === 0 ? (
                    <p className="text-xs text-slate-500 py-4 text-center">
                      Uploaded files appear here so you can toggle any combination into the AI context.
                    </p>
                  ) : (
                    <div className="space-y-1.5 max-h-[340px] overflow-y-auto pr-1">
                      {files.map((f) => {
                        const checked = selectedFileIds.includes(f.id);
                        return (
                          <div
                            key={f.id}
                            className={`flex items-center gap-2.5 px-2.5 py-2 rounded-xl transition-colors ${
                              checked ? 'bg-emerald-50/70' : 'hover:bg-slate-50'
                            }`}
                          >
                            <button
                              onClick={() => toggleFileSelection(f.id)}
                              className="text-[#10B981] cursor-pointer shrink-0"
                              aria-label={`Toggle ${f.name}`}
                            >
                              {checked ? <CheckSquare className="w-4 h-4" /> : <Square className="w-4 h-4 text-slate-300" />}
                            </button>
                            <button
                              onClick={() => toggleFileSelection(f.id)}
                              className="min-w-0 flex-1 text-left cursor-pointer"
                            >
                              <div className="text-xs font-medium text-[#171923] truncate">{f.name}</div>
                              <div className="text-[11px] text-slate-500 tabular-nums">
                                {f.extension.toUpperCase()} · {formatBytes(f.sizeBytes)}
                              </div>
                            </button>
                            <button
                              onClick={() => setPreviewFile(f)}
                              className="p-1 text-slate-400 hover:text-[#171923] cursor-pointer"
                              title="Preview file"
                            >
                              <Eye className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                <div className="bg-white border border-slate-200 rounded-2xl p-5">
                  <h3 className="text-sm font-semibold text-[#171923] mb-3">Latest Outputs</h3>
                  {outputs.length === 0 ? (
                    <p className="text-xs text-slate-500">Generated documents will appear right here for instant preview &amp; download.</p>
                  ) : (
                    <div className="space-y-2">
                      {outputs.slice(0, 5).map((o) => (
                        <button
                          key={o.id}
                          onClick={() => setPreviewDoc(o)}
                          className="w-full text-left flex items-center justify-between gap-2 px-3 py-2 rounded-xl hover:bg-slate-50 transition-colors cursor-pointer"
                        >
                          <div className="min-w-0">
                            <div className="text-xs font-medium text-[#171923] truncate">{o.title}</div>
                            <div className="text-[11px] text-slate-500">
                              {o.outputFormat.toUpperCase()} · {formatRelativeTime(o.createdAt)}
                            </div>
                          </div>
                          <ArrowUpRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </aside>
            </div>
          )}

          {/* ==================== MY FILES ==================== */}
          {activeNav === 'files' && (
            <div className="space-y-6">
              <FileDropzone
                compact
                onFilesSelected={(f, folder) => void handleFilesSelected(f, folder)}
                uploadQueue={uploadQueue}
              />

              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto">
                  {foldersList.map((folder) => (
                    <button
                      key={folder}
                      onClick={() => setFileFolderFilter(folder)}
                      className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                        fileFolderFilter === folder
                          ? 'bg-white text-[#171923] shadow-sm'
                          : 'text-slate-600 hover:text-[#171923]'
                      }`}
                    >
                      {folder}
                    </button>
                  ))}
                </div>

                <div className="relative w-full sm:w-64">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    value={fileSearch}
                    onChange={(e) => setFileSearch(e.target.value)}
                    placeholder="Search uploaded files…"
                    className="w-full pl-9 pr-3 py-2 text-xs bg-white border border-slate-200 rounded-xl outline-none focus:border-[#10B981]"
                  />
                </div>
              </div>

              {filteredFiles.length === 0 ? (
                <div className="bg-white border border-slate-200 rounded-2xl p-12 text-center">
                  <FolderOpen className="w-8 h-8 text-slate-300 mx-auto mb-3" />
                  <p className="text-sm font-medium text-[#171923]">No matching files</p>
                  <p className="text-xs text-slate-500 mt-1">Upload any document, spreadsheet, deck, image, or ZIP above to get started.</p>
                </div>
              ) : (
                <div className="bg-white border border-slate-200 rounded-2xl overflow-x-auto">
                  <table className="w-full text-sm text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 bg-[#FAFAFC] text-xs font-semibold text-slate-500">
                        <th className="px-5 py-3">File Name</th>
                        <th className="px-4 py-3">Type</th>
                        <th className="px-4 py-3">Folder</th>
                        <th className="px-4 py-3 text-right">Size</th>
                        <th className="px-4 py-3">Status</th>
                        <th className="px-4 py-3 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredFiles.map((file) => {
                        const accent = getFormatAccent(file.extension);
                        return (
                          <tr key={file.id} className="hover:bg-slate-50/70 transition-colors">
                            <td className="px-5 py-3">
                              <button
                                onClick={() => setPreviewFile(file)}
                                className="flex items-center gap-3 text-left max-w-[340px] cursor-pointer"
                              >
                                <div className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${accent.bg} ${accent.text}`}>
                                  <FormatIcon format={file.extension} className="w-4 h-4" />
                                </div>
                                <span className="font-medium text-[#171923] truncate">{file.name}</span>
                              </button>
                            </td>
                            <td className="px-4 py-3 text-xs text-slate-600 uppercase">{file.extension}</td>
                            <td className="px-4 py-3 text-xs text-slate-600">{file.folder}</td>
                            <td className="px-4 py-3 text-xs text-slate-600 text-right tabular-nums whitespace-nowrap">
                              {formatBytes(file.sizeBytes)}
                            </td>
                            <td className="px-4 py-3 text-xs capitalize text-slate-600">{file.status}</td>
                            <td className="px-4 py-3">
                              <div className="flex items-center justify-end gap-1.5">
                                <button
                                  onClick={() => {
                                    setSelectedFileIds((prev) => Array.from(new Set([file.id, ...prev])));
                                    setActiveNav('workspace');
                                  }}
                                  className="px-2.5 py-1 text-xs font-medium text-[#047857] bg-emerald-50 hover:bg-emerald-100 rounded-lg cursor-pointer whitespace-nowrap"
                                >
                                  Use
                                </button>
                                <button
                                  onClick={() => setPreviewFile(file)}
                                  className="p-1.5 text-slate-500 hover:text-[#171923] rounded-lg cursor-pointer"
                                  title="Preview"
                                >
                                  <Eye className="w-4 h-4" />
                                </button>
                                <button
                                  onClick={() => void handleDeleteFile(file.id)}
                                  className="p-1.5 text-slate-400 hover:text-rose-600 rounded-lg cursor-pointer"
                                  title="Delete"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* ==================== GENERATED DOCUMENTS ==================== */}
          {activeNav === 'generated' && (
            <div className="space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto">
                  {['all', 'pdf', 'docx', 'xlsx', 'pptx', 'csv', 'json', 'svg'].map((fmt) => (
                    <button
                      key={fmt}
                      onClick={() => setGenFormatFilter(fmt)}
                      className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors uppercase whitespace-nowrap cursor-pointer ${
                        genFormatFilter === fmt
                          ? 'bg-white text-[#171923] shadow-sm'
                          : 'text-slate-600 hover:text-[#171923]'
                      }`}
                    >
                      {fmt === 'all' ? 'All' : fmt}
                    </button>
                  ))}
                </div>

                <div className="relative w-full sm:w-64">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    value={genSearch}
                    onChange={(e) => setGenSearch(e.target.value)}
                    placeholder="Search generated files…"
                    className="w-full pl-9 pr-3 py-2 text-xs bg-white border border-slate-200 rounded-xl outline-none focus:border-[#10B981]"
                  />
                </div>
              </div>

              {filteredOutputs.length === 0 ? (
                <div className="bg-white border border-slate-200 rounded-2xl p-12 text-center">
                  <Sparkles className="w-8 h-8 text-[#8B5CF6] mx-auto mb-3 opacity-70" />
                  <p className="text-sm font-medium text-[#171923]">No generated documents match</p>
                  <p className="text-xs text-slate-500 mt-1 mb-5">
                    Create formatted reports, workbooks, presentations, or data exports in the AI Workspace.
                  </p>
                  <button
                    onClick={() => setActiveNav('workspace')}
                    className="px-4 py-2 text-xs font-semibold text-white rounded-xl omni-gradient-btn cursor-pointer"
                  >
                    Open AI Workspace
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
                  {filteredOutputs.map((item) => {
                    const accent = getFormatAccent(item.outputFormat);
                    return (
                      <div
                        key={item.id}
                        className="bg-white border border-slate-200 rounded-2xl p-5 flex flex-col justify-between gap-4 hover:border-[#8B5CF6]/40 transition-colors"
                      >
                        <div>
                          <div className="flex items-center justify-between gap-2 mb-3">
                            <div className={`w-9 h-9 rounded-xl flex items-center justify-center ${accent.bg} ${accent.text}`}>
                              <FormatIcon format={item.outputFormat} className="w-4 h-4" />
                            </div>
                            <span className="text-xs text-slate-500 tabular-nums">
                              {item.outputFormat.toUpperCase()} · {formatBytes(item.sizeBytes)}
                            </span>
                          </div>
                          <h3 className="font-semibold text-[15px] text-[#171923] line-clamp-2 leading-snug">
                            {item.title}
                          </h3>
                          <p className="text-xs text-slate-500 mt-1.5 line-clamp-2 leading-relaxed">
                            {item.summaryText || item.prompt}
                          </p>
                          <p className="text-[11px] text-slate-400 mt-2.5">
                            {formatRelativeTime(item.createdAt)} · {item.sourceFileNames.length} source file{item.sourceFileNames.length === 1 ? '' : 's'}
                          </p>
                        </div>

                        <div className="flex items-center gap-2 pt-3 border-t border-slate-100">
                          <button
                            onClick={() => setPreviewDoc(item)}
                            className="flex-1 py-2 text-xs font-medium text-slate-700 bg-slate-50 hover:bg-slate-100 rounded-lg cursor-pointer"
                          >
                            Preview
                          </button>
                          <button
                            onClick={() => triggerDownload(item.id, item.fileName)}
                            className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 text-xs font-semibold text-white rounded-lg omni-gradient-btn cursor-pointer"
                          >
                            <Download className="w-3.5 h-3.5" />
                            Download
                          </button>
                          <button
                            onClick={() => void handleDeleteOutput(item.id)}
                            className="p-2 text-slate-400 hover:text-rose-600 rounded-lg cursor-pointer"
                            title="Delete"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* ==================== RECENT ACTIVITY ==================== */}
          {activeNav === 'activity' && (
            <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
              {activity.length === 0 ? (
                <div className="p-12 text-center">
                  <Clock className="w-8 h-8 text-slate-300 mx-auto mb-3" />
                  <p className="text-sm font-medium text-[#171923]">No activity recorded yet</p>
                  <p className="text-xs text-slate-500 mt-1">Uploads, AI generations, format conversions, and downloads appear here chronologically.</p>
                </div>
              ) : (
                <div className="divide-y divide-slate-100">
                  {activity.map((entry) => (
                    <div key={entry.id} className="px-6 py-4 flex items-center justify-between gap-4">
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-[#171923] truncate">{entry.title}</div>
                        <div className="text-xs text-slate-500 mt-0.5 truncate">
                          {entry.action.charAt(0).toUpperCase() + entry.action.slice(1)} · {entry.detail}
                        </div>
                      </div>
                      <span className="text-xs text-slate-400 whitespace-nowrap shrink-0 tabular-nums">
                        {formatRelativeTime(entry.createdAt)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* ==================== TEMPLATES ==================== */}
          {activeNav === 'templates' && (
            <div className="space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto">
                  {templateCategories.map((cat) => (
                    <button
                      key={cat}
                      onClick={() => setTemplateCategory(cat)}
                      className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                        templateCategory === cat
                          ? 'bg-white text-[#171923] shadow-sm'
                          : 'text-slate-600 hover:text-[#171923]'
                      }`}
                    >
                      {cat}
                    </button>
                  ))}
                </div>

                <button
                  onClick={() => setShowNewTemplate(true)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white rounded-xl omni-gradient-btn whitespace-nowrap cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Save Custom Template
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
                {allTemplates
                  .filter((t) => templateCategory === 'All' || t.category === templateCategory)
                  .map((tpl) => (
                    <div
                      key={tpl.id}
                      className="bg-white border border-slate-200 rounded-2xl overflow-hidden flex flex-col justify-between hover:border-[#10B981]/60 transition-colors"
                    >
                      {tpl.image && (
                        <div className="aspect-[16/9] bg-slate-100 overflow-hidden">
                          <img
                            src={tpl.image}
                            alt={tpl.title}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
                          />
                        </div>
                      )}
                      <div className="p-5 flex-1 flex flex-col">
                        <div className="text-xs text-slate-500 mb-1">
                          {tpl.category} · {tpl.outputFormat.toUpperCase()}
                          {tpl.isCustom ? ' · Saved' : ''}
                        </div>
                        <h3 className="font-semibold text-[15px] text-[#171923]">{tpl.title}</h3>
                        <p className="text-xs text-slate-600 mt-1.5 leading-relaxed flex-1">
                          {tpl.description}
                        </p>
                        <button
                          onClick={() => {
                            setPrompt(tpl.prompt);
                            setOutputFormat(tpl.outputFormat);
                            setActiveNav('workspace');
                          }}
                          className="mt-4 w-full py-2 text-xs font-semibold text-[#047857] bg-emerald-50 hover:bg-emerald-100 rounded-lg transition-colors cursor-pointer"
                        >
                          Use Template
                        </button>
                      </div>
                    </div>
                  ))}
              </div>
            </div>
          )}

          {/* ==================== SETTINGS ==================== */}
          {activeNav === 'settings' && (
            <div className="max-w-3xl space-y-6">
              <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4">
                <h2 className="font-display text-base font-semibold text-[#171923]">Generation Defaults</h2>
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <div className="text-sm font-medium text-[#171923]">Default Output Format</div>
                    <div className="text-xs text-slate-500 mt-0.5">Pre-selected format when opening the AI Workspace.</div>
                  </div>
                  <select
                    value={defaultFormat}
                    onChange={(e) => void handleSaveDefaultFormat(e.target.value as OutputFormat)}
                    className="text-xs font-medium text-[#171923] bg-[#FAFAFC] border border-slate-200 rounded-xl px-3.5 py-2 cursor-pointer"
                  >
                    {FORMAT_OPTIONS.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.label} ({opt.ext})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4">
                <h2 className="font-display text-base font-semibold text-[#171923]">Account &amp; Cloud Sync</h2>
                {user ? (
                  <div className="flex flex-wrap items-center justify-between gap-4">
                    <div className="flex items-center gap-3">
                      <img
                        src={user.photoURL || '/src/assets/images/avatar_workspace_user_1798567034314.jpg'}
                        alt={user.displayName || 'User'}
                        referrerPolicy="no-referrer"
                        className="w-10 h-10 rounded-full object-cover"
                      />
                      <div>
                        <div className="text-sm font-semibold text-[#171923]">{user.displayName}</div>
                        <div className="text-xs text-slate-500">{user.email} · Synced to cloud database</div>
                      </div>
                    </div>
                    <button
                      onClick={() => void handleSignOut()}
                      className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-xl cursor-pointer"
                    >
                      Sign Out
                    </button>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center justify-between gap-4">
                    <div>
                      <div className="text-sm font-medium text-[#171923]">Cloud History &amp; Saved Templates</div>
                      <div className="text-xs text-slate-500 mt-0.5">
                        Sign in with Google to persist custom templates and generation history to your private cloud profile.
                      </div>
                    </div>
                    <button
                      onClick={() => void handleSignIn()}
                      className="px-4 py-2 text-xs font-semibold text-white rounded-xl omni-gradient-btn cursor-pointer"
                    >
                      Sign in with Google
                    </button>
                  </div>
                )}
              </div>

              <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-3">
                <h2 className="font-display text-base font-semibold text-[#171923]">Storage &amp; Processing</h2>
                <dl className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-1 text-xs">
                  <div className="p-3.5 rounded-xl bg-[#FAFAFC]">
                    <dt className="text-slate-500">Upload Mode</dt>
                    <dd className="text-sm font-semibold text-[#171923] mt-1">Chunked Streaming (2 MB)</dd>
                  </div>
                  <div className="p-3.5 rounded-xl bg-[#FAFAFC]">
                    <dt className="text-slate-500">Workspace Files</dt>
                    <dd className="text-sm font-semibold text-[#171923] mt-1 tabular-nums">{files.length} stored</dd>
                  </div>
                  <div className="p-3.5 rounded-xl bg-[#FAFAFC]">
                    <dt className="text-slate-500">AI Service Status</dt>
                    <dd className="text-sm font-semibold text-[#047857] mt-1">
                      {geminiReady ? 'Configured (server-managed)' : 'Key required in Secrets'}
                    </dd>
                  </div>
                </dl>
                <p className="text-xs text-slate-500 pt-1">
                  File parsing, document generation, and AI calls execute securely on the server. Platform credentials are managed externally in <strong>Settings &gt; Secrets</strong>.
                </p>
              </div>
            </div>
          )}
        </main>
      </div>

      {/* Results & Download Center Modal */}
      <ResultPreviewModal
        doc={previewDoc}
        onClose={() => setPreviewDoc(null)}
        onRegenerate={(d) => {
          setPreviewDoc(null);
          void handleGenerate({ prompt: d.prompt, format: d.outputFormat, fileIds: d.sourceFileIds });
        }}
        onEditPrompt={(d) => {
          setPrompt(d.prompt);
          setOutputFormat(d.outputFormat);
          setSelectedFileIds(d.sourceFileIds);
          setPreviewDoc(null);
          setActiveNav('workspace');
        }}
        onConvertFormat={handleConvertFormat}
        onRename={handleRenameOutput}
        converting={converting}
      />

      {/* Uploaded File Preview Modal */}
      <FilePreviewModal
        file={previewFile}
        onClose={() => setPreviewFile(null)}
        onAnalyze={handleAnalyzeFile}
        onMoveFolder={handleMoveFolder}
        onDelete={handleDeleteFile}
        onUseInWorkspace={(file) => {
          setSelectedFileIds((prev) => Array.from(new Set([file.id, ...prev])));
          setActiveNav('workspace');
        }}
      />

      {/* Custom Template Creator Modal */}
      {showNewTemplate && (
        <div
          className="fixed inset-0 z-50 bg-[#171923]/40 backdrop-blur-[2px] flex items-center justify-center p-4"
          onClick={() => setShowNewTemplate(false)}
        >
          <div
            className="w-full max-w-lg bg-white border border-slate-200 rounded-2xl p-6 space-y-4 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="font-display text-lg font-semibold text-[#171923]">Save Custom Template</h3>
            <div className="space-y-3">
              <input
                value={tplDraft.title}
                onChange={(e) => setTplDraft((p) => ({ ...p, title: e.target.value }))}
                placeholder="Template name (e.g., Monthly Board Pack)"
                className="w-full px-3.5 py-2.5 text-sm border border-slate-200 rounded-xl outline-none focus:border-[#10B981]"
              />
              <input
                value={tplDraft.description}
                onChange={(e) => setTplDraft((p) => ({ ...p, description: e.target.value }))}
                placeholder="Short description"
                className="w-full px-3.5 py-2.5 text-sm border border-slate-200 rounded-xl outline-none focus:border-[#10B981]"
              />
              <div className="grid grid-cols-2 gap-3">
                <select
                  value={tplDraft.outputFormat}
                  onChange={(e) => setTplDraft((p) => ({ ...p, outputFormat: e.target.value as OutputFormat }))}
                  className="px-3 py-2 text-xs border border-slate-200 rounded-xl"
                >
                  {FORMAT_OPTIONS.map((f) => (
                    <option key={f.id} value={f.id}>{f.label}</option>
                  ))}
                </select>
                <input
                  value={tplDraft.category}
                  onChange={(e) => setTplDraft((p) => ({ ...p, category: e.target.value }))}
                  placeholder="Category"
                  className="px-3 py-2 text-xs border border-slate-200 rounded-xl"
                />
              </div>
              <textarea
                rows={4}
                value={tplDraft.prompt}
                onChange={(e) => setTplDraft((p) => ({ ...p, prompt: e.target.value }))}
                placeholder="Reusable prompt instruction…"
                className="w-full px-3.5 py-2.5 text-sm border border-slate-200 rounded-xl outline-none focus:border-[#10B981]"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                onClick={() => setShowNewTemplate(false)}
                className="px-4 py-2 text-xs font-medium text-slate-600 hover:bg-slate-100 rounded-xl cursor-pointer"
              >
                Cancel
              </button>
              <button
                onClick={() => void handleSaveCustomTemplate()}
                className="px-5 py-2 text-xs font-semibold text-white rounded-xl omni-gradient-btn cursor-pointer"
              >
                Save Template
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Toast notification */}
      {toast && (
        <div
          className={`fixed bottom-5 right-5 z-50 px-4 py-3 rounded-xl shadow-lg border text-xs font-medium flex items-center gap-2 animate-fade-in ${
            toast.kind === 'err'
              ? 'bg-rose-50 border-rose-200 text-rose-800'
              : 'bg-[#171923] border-[#171923] text-white'
          }`}
        >
          {toast.kind === 'err' ? <AlertCircle className="w-4 h-4 shrink-0" /> : <Check className="w-4 h-4 text-[#10B981] shrink-0" />}
          <span>{toast.text}</span>
        </div>
      )}

      {/* Keep authReady visibly consumed without clutter */}
      {!authReady && null}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <OmniCreateApp />
    </ErrorBoundary>
  );
}
