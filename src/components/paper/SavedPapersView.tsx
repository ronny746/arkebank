'use client';

import React, { useState, useEffect, useMemo } from 'react';
import { SavedPaper } from '@/types/paper';
import { 
  FolderOpen, 
  Trash2, 
  FileText, 
  Calendar, 
  RotateCw,
  ExternalLink,
  UploadCloud,
  Plus,
  Search,
  X
} from 'lucide-react';
import ExamCreatorModal from '@/components/exams/ExamCreatorModal';
import type { TenantBrand } from '@/lib/tenant';
import { t } from '@/lib/i18n';

interface SavedPapersViewProps {
  onLoadPaper: (paper: SavedPaper) => void;
  onNavigateToGenerator: () => void;
  showToast: (msg: string) => void;
  tenant: TenantBrand;
  canExams: boolean;
}

export default function SavedPapersView({
  onLoadPaper,
  onNavigateToGenerator,
  showToast,
  tenant,
  canExams,
}: SavedPapersViewProps) {
  const [papers, setPapers] = useState<SavedPaper[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [paperForExam, setPaperForExam] = useState<SavedPaper | null>(null);
  const [uploadingPaperId, setUploadingPaperId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<SavedPaper | null>(null);
  const [deleting, setDeleting] = useState(false);

  const fetchSavedPapers = async () => {
    setLoading(true);
    let loadedList: SavedPaper[] = [];

    // 1. Try fetching from MongoDB API (Redis-backed)
    try {
      const token = localStorage.getItem('arke_token');
      const headers: Record<string, string> = {};
      if (token) headers['Authorization'] = `Bearer ${token}`;

      const res = await fetch('/api/paper/saved?limit=200', {
        headers,
        credentials: 'include',
      });
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.papers)) {
          loadedList = data.papers;
        }
      }
    } catch (e) {
      console.warn('Could not fetch saved papers from the database', e);
    }

    setPapers(loadedList);
    setLoading(false);
  };

  useEffect(() => {
    fetchSavedPapers();
  }, []);

  const filteredPapers = useMemo(() => {
    if (!searchQuery.trim()) return papers;
    const q = searchQuery.toLowerCase();
    return papers.filter((p) => {
      return (
        p.title?.toLowerCase().includes(q) ||
        p.subject?.toLowerCase().includes(q) ||
        p.class_std?.toLowerCase().includes(q) ||
        p.instituteName?.toLowerCase().includes(q)
      );
    });
  }, [papers, searchQuery]);

  const handleOpenPaper = async (paper: SavedPaper) => {
    // If questions array is already loaded, open immediately
    if (paper.questions && paper.questions.length > 0) {
      onLoadPaper(paper);
      return;
    }

    // Otherwise fetch the full document instantly from Redis/MongoDB cache
    try {
      const token = localStorage.getItem('arke_token');
      const headers: Record<string, string> = {};
      if (token) headers['Authorization'] = `Bearer ${token}`;

      const res = await fetch(`/api/paper/saved/${paper.id}`, {
        headers,
        credentials: 'include',
      });
      if (res.ok) {
        const data = await res.json();
        if (data.paper) {
          onLoadPaper(data.paper);
          return;
        }
      }
    } catch (e) {
      console.error('Failed to load full paper', e);
    }

    onLoadPaper(paper);
  };

  const handleUploadToPortal = async (paper: SavedPaper) => {
    setUploadingPaperId(paper.id);
    try {
      let sourcePaper = paper;
      if (!sourcePaper.questions || sourcePaper.questions.length === 0) {
        const token = localStorage.getItem('arke_token');
        const headers: Record<string, string> = {};
        if (token) headers.Authorization = `Bearer ${token}`;
        const fullPaperResponse = await fetch(`/api/paper/saved/${paper.id}`, { headers, credentials: 'include', cache: 'no-store' });
        const fullPaper = await fullPaperResponse.json();
        if (!fullPaperResponse.ok || !fullPaper.paper) throw new Error(fullPaper?.error || 'Could not load the complete paper.');
        sourcePaper = fullPaper.paper;
      }

      const token = localStorage.getItem('arke_token');
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (token) headers.Authorization = `Bearer ${token}`;
      const importPath = tenant.id === 'prepzo'
        ? '/api/integrations/prepzo/import-paper'
        : '/api/integrations/arke/import-paper';
      const response = await fetch(importPath, {
        method: 'POST',
        headers,
        credentials: 'include',
        body: JSON.stringify({ paper: sourcePaper }),
      });
      const result = await response.json().catch(() => null);
      if (!response.ok) throw new Error(result?.error || `Could not import paper into ${tenant.portalName}.`);
      showToast(result?.alreadyImported ? `Paper already exists in ${tenant.portalName}.` : `Paper uploaded to ${tenant.portalName}.`);
    } catch (error) {
      showToast(error instanceof Error ? error.message : `Could not upload paper to ${tenant.portalName}.`);
    } finally {
      setUploadingPaperId(null);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    // Remove via the database API.
    try {
      const token = localStorage.getItem('arke_token');
      const headers: Record<string, string> = {};
      if (token) headers['Authorization'] = `Bearer ${token}`;

      const response = await fetch(`/api/paper/saved/${deleteTarget.id}`, {
        method: 'DELETE',
        headers,
        credentials: 'include',
      });
      if (!response.ok) {
        const data = await response.json().catch(() => null);
        throw new Error(data?.error || 'Could not delete the paper from the database.');
      }
      setPapers((prev) => prev.filter((p) => p.id !== deleteTarget.id));
      setDeleteTarget(null);
      showToast('Paper deleted from library.');
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Could not delete the paper from the database.');
    } finally { setDeleting(false); }
  };

  return (
    <div className="saved-papers-container">
      {/* Header */}
      <div className="saved-papers-header">
        <div className="header-left-col">
          <h2 className="saved-title">
            <FolderOpen size={20} className="text-emerald" />
            <span>Saved Question Papers Library</span>
          </h2>
          <p className="saved-desc">
            Ultra-fast indexed library. Search and manage any number of question papers with zero lag.
          </p>
        </div>

        <div className="header-right-actions">
          <button
            type="button"
            onClick={fetchSavedPapers}
            className="btn-refresh-saved"
            title="Refresh saved papers"
          >
            <RotateCw size={14} className={loading ? 'animate-spin' : ''} />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            onClick={onNavigateToGenerator}
            className="btn-create-new-paper"
          >
            <Plus size={14} />
            <span>Create New Paper</span>
          </button>
        </div>
      </div>

      {/* Fast Search & Stats Filter Row */}
      <div className="saved-papers-search-bar">
        <div className="search-input-wrap">
          <Search size={16} className="search-icon" />
          <input
            type="text"
            placeholder="Search papers by title, subject, class, or institute..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="saved-search-input"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="btn-clear-search"
              title="Clear search"
            >
              <X size={14} />
            </button>
          )}
        </div>
        <div className="saved-count-pill">
          Showing {filteredPapers.length} of {papers.length} Papers
        </div>
      </div>

      {/* Grid of Saved Papers */}
      {loading ? (
        <div className="saved-loading-state">
          <div className="spinner"></div>
          <span>Loading question papers from high-speed cache...</span>
        </div>
      ) : filteredPapers.length === 0 ? (
        <div className="saved-empty-state">
          <FileText size={48} className="empty-icon text-muted" />
          <h3>{searchQuery ? 'No Matching Papers Found' : 'No Saved Question Papers Yet'}</h3>
          <p>
            {searchQuery
              ? `No saved papers matched your search "${searchQuery}". Try another keyword or clear the search.`
              : "You haven't saved any question papers yet. Go to the Paper Generator to create your first examination paper!"}
          </p>
          {searchQuery ? (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="btn-empty-create"
            >
              <span>Clear Search Filter</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={onNavigateToGenerator}
              className="btn-empty-create"
            >
              <Plus size={15} />
              <span>Generate Examination Paper</span>
            </button>
          )}
        </div>
      ) : (
        <div className="saved-papers-grid">
          {filteredPapers.map((paper) => {
            const dateStr = paper.createdAt
              ? new Date(paper.createdAt).toLocaleDateString('en-IN', {
                  day: 'numeric',
                  month: 'short',
                  year: 'numeric',
                })
              : 'Recent';

            return (
              <div key={paper.id} className={`saved-paper-card saved-paper-card-${tenant.id}`}>
                <div className="card-badge-row">
                  <span className="class-subject-badge">
                    {paper.class_std || 'Class 12'} • {paper.subject || 'General'}
                  </span>
                  <span className="paper-date-badge">
                    <Calendar size={12} />
                    <span>{dateStr}</span>
                  </span>
                </div>
                {/* Which question bank the paper was built from (stored since Dec 2026). */}
                {paper.dataset && ['core_en_hi', 'third_dataset', 'testlypro', 'pyq', 'arke_original', 'all'].includes(paper.dataset) && (
                  <span className="paper-dataset-badge">{t('paper.savedCard.dataset', { dataset: t(`paper.dataset.${paper.dataset as 'core_en_hi' | 'third_dataset' | 'testlypro' | 'pyq' | 'arke_original' | 'all'}`) })}</span>
                )}

                <h3 className="paper-card-title">{paper.title}</h3>
                <div className="paper-institute-sub">{paper.instituteName || tenant.paperInstituteName}</div>

                <div className="paper-card-stats">
                  <div className="stat-item">
                    <span className="stat-label">Questions:</span>
                    <span className="stat-val">{paper.totalQuestions || paper.questions?.length || 0} Qs</span>
                  </div>
                  <div className="stat-item">
                    <span className="stat-label">Total Marks:</span>
                    <span className="stat-val">{paper.totalMarks || 0}</span>
                  </div>
                  <div className="stat-item">
                    <span className="stat-label">Time:</span>
                    <span className="stat-val">{paper.timeAllowed || '60 Mins'}</span>
                  </div>
                </div>

                <div className="paper-card-actions">
                  <button
                    type="button"
                    onClick={() => handleOpenPaper(paper)}
                    className="btn-open-paper"
                  >
                    <ExternalLink size={13} />
                    <span>Open in Studio</span>
                  </button>
                  {canExams && <>
                  <button type="button" onClick={() => setPaperForExam(paper)} className="btn-create-exam">
                    <span>Create Exam</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleUploadToPortal(paper)}
                    className={`btn-upload-arke btn-upload-${tenant.id}`}
                    disabled={uploadingPaperId === paper.id}
                    title={`Save this paper to the ${tenant.portalName} database`}
                  >
                    <UploadCloud size={13} />
                    <span>{uploadingPaperId === paper.id ? 'Uploading…' : `Upload to ${tenant.portalName}`}</span>
                  </button>
                  </>}
                  <button
                    type="button"
                    onClick={() => setDeleteTarget(paper)}
                    className="btn-del-paper"
                    title="Delete saved paper"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
      {paperForExam && <ExamCreatorModal paper={paperForExam} onClose={() => setPaperForExam(null)} showToast={showToast} />}
      {deleteTarget && <div className="exam-delete-dialog-backdrop" role="presentation">
        <section className="exam-delete-dialog" role="alertdialog" aria-modal="true" aria-labelledby="delete-paper-title" aria-describedby="delete-paper-description">
          <button className="exam-delete-dialog-close" type="button" aria-label="Close delete confirmation" disabled={deleting} onClick={() => setDeleteTarget(null)}><X size={18}/></button>
          <div className="exam-delete-dialog-icon"><Trash2 size={22}/></div>
          <p className="dashboard-eyebrow">PERMANENT ACTION</p>
          <h2 id="delete-paper-title">Delete this saved paper?</h2>
          <p id="delete-paper-description"><strong>{deleteTarget.title}</strong> will be permanently removed from this library. This cannot be undone.</p>
          <div className="exam-delete-dialog-summary"><span>{deleteTarget.totalQuestions || deleteTarget.questions?.length || 0} questions</span><span>{deleteTarget.totalMarks || 0} marks</span></div>
          <div className="exam-delete-dialog-actions"><button type="button" disabled={deleting} onClick={() => setDeleteTarget(null)}>Keep paper</button><button type="button" className="exam-delete-confirm" disabled={deleting} onClick={() => void handleDelete()}>{deleting ? 'Deleting…' : 'Delete permanently'}</button></div>
        </section>
      </div>}
    </div>
  );
}
