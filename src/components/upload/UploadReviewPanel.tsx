'use client';

import { useEffect, useState } from 'react';
import { t } from '@/lib/i18n';
import { UPLOAD_STATUSES, UPLOAD_TYPE_CODES, type UploadStatus } from '@/lib/question-upload';
import { UPLOAD_CHAPTERS } from '@/lib/upload-chapters';
import { callApi, type ReviewPage } from './upload-client';
import UploadQuestionPreview from './UploadQuestionPreview';

const subjectsOf = (classStd: string) => [...new Set((classStd ? [UPLOAD_CHAPTERS[classStd]] : Object.values(UPLOAD_CHAPTERS)).flatMap((subjects) => Object.keys(subjects)))];

export default function UploadReviewPanel({ version, showToast }: { version: number; showToast: (message: string) => void }) {
  const [filters, setFilters] = useState({ status: 'draft', class_std: '', subject: '', type: '', search: '' });
  const [page, setPage] = useState(1);
  const [refresh, setRefresh] = useState(0);
  const [loaded, setLoaded] = useState<{ key: string; data: ReviewPage | null; error: string } | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  const query = new URLSearchParams({ ...filters, page: String(page) }).toString();
  const key = `${query}|${version}|${refresh}`;
  // Keep the previous page on screen while the next one loads.
  const loading = loaded?.key !== key;
  const data = loaded?.data;

  useEffect(() => {
    const controller = new AbortController();
    // A short pause so typing an ID does not send a request per letter.
    const timer = window.setTimeout(() => {
      callApi<ReviewPage>(`/api/uploads/questions?${query}`, { signal: controller.signal })
        .then((result) => setLoaded({ key, data: result, error: '' }))
        .catch((reason) => { if (!controller.signal.aborted) setLoaded({ key, data: null, error: reason instanceof Error ? reason.message : t('api.upload.failed') }); });
    }, 200);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [key, query]);

  const filter = (name: keyof typeof filters, value: string) => {
    // A subject the new class does not have would only show an empty list.
    setFilters((current) => ({ ...current, [name]: value, ...(name === 'class_std' && !subjectsOf(value).includes(current.subject) ? { subject: '' } : {}) }));
    setPage(1);
    setSelected([]);
  };
  const goTo = (next: number) => { setPage(next); setSelected([]); };
  const run = async (action: () => Promise<string>) => {
    setBusy(true);
    try { showToast(await action()); setSelected([]); setRefresh((value) => value + 1); } catch (reason) { showToast(reason instanceof Error ? reason.message : t('api.upload.failed')); }
    setBusy(false);
  };
  const setStatus = (ids: string[], status: UploadStatus) => run(async () => {
    const result = await callApi<{ updated: number; blocked: string[] }>('/api/uploads/questions', { method: 'PATCH', body: JSON.stringify({ ids, status }) });
    return `${t('upload.review.updated', { count: result.updated, status: t(`upload.status.${status}`) })}${result.blocked.length ? ` ${t('upload.review.blocked', { count: result.blocked.length })}` : ''}`;
  });
  const remove = (ids: string[]) => {
    if (!window.confirm(t('upload.review.deleteConfirm', { count: ids.length }))) return;
    void run(async () => t('upload.review.deleted', { count: (await callApi<{ deleted: number }>('/api/uploads/questions', { method: 'DELETE', body: JSON.stringify({ ids }) })).deleted }));
  };

  const ids = data?.questions.map((question) => question._id) || [];
  const allSelected = ids.length > 0 && ids.every((id) => selected.includes(id));

  return (
    <section className="upload-card" aria-labelledby="upload-review-title">
      <h2 id="upload-review-title">{t('upload.review.title')}</h2>
      <p>{t('upload.review.help')}</p>
      <div className="upload-status-tabs" role="group" aria-label={t('upload.field.status')}>
        {UPLOAD_STATUSES.map((status) => <button key={status} type="button" aria-pressed={filters.status === status} onClick={() => filter('status', status)}>{t(`upload.status.${status}`)} <b>{data ? data.counts[status].toLocaleString('en-IN') : '…'}</b></button>)}
      </div>
      <div className="upload-filters">
        <label>{t('upload.field.class_std')}<select value={filters.class_std} onChange={(event) => filter('class_std', event.target.value)}><option value="">{t('upload.filter.all')}</option>{Object.keys(UPLOAD_CHAPTERS).map((name) => <option key={name}>{name}</option>)}</select></label>
        <label>{t('upload.field.subject')}<select value={filters.subject} onChange={(event) => filter('subject', event.target.value)}><option value="">{t('upload.filter.all')}</option>{subjectsOf(filters.class_std).map((name) => <option key={name}>{name}</option>)}</select></label>
        <label>{t('upload.field.question_type')}<select value={filters.type} onChange={(event) => filter('type', event.target.value)}><option value="">{t('upload.filter.all')}</option>{UPLOAD_TYPE_CODES.map((type) => <option key={type} value={type}>{t(`upload.type.${type}`)}</option>)}</select></label>
        <label>{t('upload.field.question_id')}<input type="search" value={filters.search} placeholder="M6-01" onChange={(event) => filter('search', event.target.value)} /></label>
      </div>

      {ids.length > 0 && <div className="upload-bulk">
        <label><input type="checkbox" checked={allSelected} onChange={() => setSelected(allSelected ? [] : ids)} /> {t('upload.review.selectPage', { count: selected.length })}</label>
        <button type="button" disabled={busy || !selected.length || filters.status === 'approved'} className="upload-primary" onClick={() => void setStatus(selected, 'approved')}>{t('upload.review.approve')}</button>
        {filters.status !== 'checked' && <button type="button" disabled={busy || !selected.length} onClick={() => void setStatus(selected, 'checked')}>{t('upload.review.toChecked')}</button>}
        {filters.status !== 'draft' && <button type="button" disabled={busy || !selected.length} onClick={() => void setStatus(selected, 'draft')}>{t('upload.review.toDraft')}</button>}
        {filters.status !== 'approved' && <button type="button" disabled={busy || !selected.length} className="upload-danger" onClick={() => remove(selected)}>{t('upload.review.delete')}</button>}
      </div>}

      <div aria-busy={loading} className={loading ? 'upload-list is-loading' : 'upload-list'}>
        {!loaded && <p className="upload-muted" role="status">{t('upload.review.loading')}</p>}
        {!loading && loaded?.error && <p className="upload-note is-error">{loaded.error}</p>}
        {!loading && data && !ids.length && <p className="upload-muted">{t('upload.review.empty')}</p>}
        {data?.questions.map((question) => <article key={question._id} className="upload-question">
          <header>
            <label><input type="checkbox" checked={selected.includes(question._id)} onChange={() => setSelected((current) => (current.includes(question._id) ? current.filter((id) => id !== question._id) : [...current, question._id]))} /> <b>{question.question_id}</b></label>
            <span className="upload-tag">{t(`upload.type.${question.question_type}`)}</span>
            <span className="upload-tag">{question.level}</span>
            <span className="upload-tag">{t('upload.review.marks', { count: question.marks })}</span>
            {question.lang === 'hi' && <span className="upload-tag">{t('paper.language.hi')}</span>}
            {question.status === 'approved' && !question.in_papers && <span className="upload-tag is-later">{t('upload.review.later')}</span>}
          </header>
          <p className="upload-muted">{question.class_std} · {question.subject} · {question.chapter_no}. {question.topic} · {question.sub_topic}</p>
          <UploadQuestionPreview question={question} imageLinks={question.image_links} />
          {question.checked_by && <p className="upload-muted">{t('upload.review.checkedBy', { name: question.checked_by })}</p>}
        </article>)}
      </div>
      {data && data.totalPages > 1 && <nav className="upload-pages" aria-label={t('upload.nav.pages')}>
        <button type="button" disabled={page <= 1 || loading} onClick={() => goTo(page - 1)}>{t('upload.nav.previous')}</button>
        <span>{t('upload.nav.page', { page, total: data.totalPages })}</span>
        <button type="button" disabled={page >= data.totalPages || loading} onClick={() => goTo(page + 1)}>{t('upload.nav.next')}</button>
      </nav>}
    </section>
  );
}
