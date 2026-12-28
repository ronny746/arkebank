'use client';

import { useState } from 'react';
import { AlertTriangle, CheckCircle2, FileSpreadsheet, ImageUp, UploadCloud } from 'lucide-react';
import { t } from '@/lib/i18n';
import { imagesOf, UPLOAD_TYPE_CODES, type Issue } from '@/lib/question-upload';
import { callApi, checkFile, type FileProblem, type FileRow } from './upload-client';
import UploadQuestionPreview from './UploadQuestionPreview';

const BATCH = 200;
const ISSUES_SHOWN = 200;

const issueText = (issue: Issue) => t(`upload.issue.${issue.code}`, { field: t(`upload.field.${issue.field}` as 'upload.field.answer'), value: issue.value || '' });

type ImportTotals = { inserted: number; skipped: number; held: number };
type PictureResult = { name: string; error: string | null };

export default function UploadImportPanel({ onImported }: { onImported: () => void }) {
  const [fileName, setFileName] = useState('');
  const [rows, setRows] = useState<FileRow[] | null>(null);
  const [problem, setProblem] = useState<FileProblem | null>(null);
  const [checking, setChecking] = useState(false);
  const [sent, setSent] = useState<number | null>(null);
  const [totals, setTotals] = useState<ImportTotals | null>(null);
  const [error, setError] = useState('');
  const [previewAt, setPreviewAt] = useState(0);
  const [pictures, setPictures] = useState<PictureResult[]>([]);
  const [picturesLeft, setPicturesLeft] = useState(0);

  const badRows = rows?.filter((row) => row.errors.length) || [];
  const warningRows = rows?.filter((row) => row.warnings.length) || [];
  const pictureNames = new Set(rows?.flatMap((row) => (row.question ? imagesOf(row.question) : [])));
  const ready = Boolean(rows?.length) && !badRows.length && sent === null && !totals;
  const previewRow = ready ? rows?.[previewAt] : null;

  const chooseFile = async (file: File | undefined) => {
    if (!file) return;
    setFileName(file.name); setRows(null); setProblem(null); setTotals(null); setError(''); setPreviewAt(0); setChecking(true);
    const result = await checkFile(file);
    if (Array.isArray(result)) setRows(result); else setProblem(result);
    setChecking(false);
  };

  const importRows = async () => {
    if (!rows) return;
    setError(''); setSent(0);
    const sum: ImportTotals = { inserted: 0, skipped: 0, held: 0 };
    try {
      for (let start = 0; start < rows.length; start += BATCH) {
        const records = rows.slice(start, start + BATCH).map((row) => row.record);
        const data = await callApi<{ inserted: number; skipped: string[]; heldForPictures: number }>('/api/uploads/questions', { method: 'POST', body: JSON.stringify({ records }) });
        sum.inserted += data.inserted; sum.skipped += data.skipped.length; sum.held += data.heldForPictures;
        setSent(Math.min(start + BATCH, rows.length));
      }
      setTotals(sum);
    } catch (reason) {
      // Batches already saved are skipped on a retry, so sending again is safe.
      setError(t('upload.import.stopped', { done: sum.inserted, reason: reason instanceof Error ? reason.message : '' }));
    }
    setSent(null);
    onImported();
  };

  const uploadPictures = async (files: File[]) => {
    setPictures([]); setPicturesLeft(files.length);
    for (const file of files) {
      const body = new FormData();
      body.append('file', file);
      const failure = await callApi('/api/uploads/images', { method: 'POST', body }).then(() => null, (reason) => (reason instanceof Error ? reason.message : t('api.upload.failed')));
      setPictures((done) => [...done, { name: file.name, error: failure }]);
      setPicturesLeft((left) => left - 1);
    }
    onImported();
  };
  const failedPictures = pictures.filter((picture) => picture.error);

  return (
    <div className="upload-import">
      <section className="upload-card" aria-labelledby="upload-file-title">
        <h2 id="upload-file-title"><FileSpreadsheet size={18} /> {t('upload.file.title')}</h2>
        <p>{t('upload.file.help')}</p>
        <label className="upload-drop" onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); if (!checking && sent === null) void chooseFile(event.dataTransfer.files[0]); }}>
          <UploadCloud size={24} />
          <b>{checking ? t('upload.file.checking') : fileName || t('upload.file.choose')}</b>
          <span>{t('upload.file.types')}</span>
          <input type="file" accept=".xlsx,.jsonl" disabled={checking || sent !== null} onChange={(event) => { void chooseFile(event.target.files?.[0]); event.target.value = ''; }} />
        </label>

        <div aria-live="polite">
          {problem && <p className="upload-note is-error"><AlertTriangle size={16} /> {t(`upload.problem.${problem}`)}</p>}
          {rows && badRows.length > 0 && <p className="upload-note is-error"><AlertTriangle size={16} /> {t('upload.result.errors', { bad: badRows.length, total: rows.length })}</p>}
          {ready && <p className="upload-note is-ok"><CheckCircle2 size={16} /> {t('upload.result.ok', { total: rows!.length })}</p>}
          {totals && <p className="upload-note is-ok"><CheckCircle2 size={16} /> {t('upload.import.done', { inserted: totals.inserted, skipped: totals.skipped })}{totals.held > 0 && ` ${t('upload.import.held', { held: totals.held })}`}</p>}
          {error && <p className="upload-note is-error"><AlertTriangle size={16} /> {error}</p>}
        </div>

        {badRows.length > 0 && <div className="upload-table-wrap" tabIndex={0} role="region" aria-label={t('upload.result.errorList')}>
          <table className="upload-issues">
            <thead><tr><th scope="col">{t('upload.col.row')}</th><th scope="col">{t('upload.field.question_id')}</th><th scope="col">{t('upload.col.fix')}</th></tr></thead>
            <tbody>{badRows.slice(0, ISSUES_SHOWN).map((row) => <tr key={row.line}><td>{row.line}</td><td>{row.questionId || '—'}</td><td>{row.errors.map((issue, index) => <div key={index}>{issueText(issue)}</div>)}</td></tr>)}</tbody>
          </table>
          {badRows.length > ISSUES_SHOWN && <p className="upload-muted">{t('upload.result.more', { shown: ISSUES_SHOWN, total: badRows.length })}</p>}
        </div>}

        {ready && <>
          <ul className="upload-types" aria-label={t('upload.result.byType')}>
            {UPLOAD_TYPE_CODES.map((type) => [type, rows!.filter((row) => row.question?.question_type === type).length] as const).filter(([, count]) => count).map(([type, count]) => <li key={type}>{t(`upload.type.${type}`)} <b>{count}</b></li>)}
          </ul>
          {pictureNames.size > 0 && <p className="upload-muted">{t('upload.result.pictures', { count: pictureNames.size })}</p>}
          {warningRows.length > 0 && <details className="upload-warnings"><summary>{t('upload.result.warnings', { count: warningRows.length })}</summary>
            {warningRows.slice(0, ISSUES_SHOWN).map((row) => <div key={row.line}><b>{row.questionId}</b> {row.warnings.map(issueText).join(' ')}</div>)}
          </details>}
          {previewRow?.question && <div className="upload-sample">
            <div className="upload-sample-head">
              <b>{previewRow.question.question_id}</b><span>{t(`upload.type.${previewRow.question.question_type}`)}</span>
              <div><button type="button" disabled={previewAt === 0} onClick={() => setPreviewAt(previewAt - 1)}>{t('upload.nav.previous')}</button><span>{previewAt + 1} / {rows!.length}</span><button type="button" disabled={previewAt >= rows!.length - 1} onClick={() => setPreviewAt(previewAt + 1)}>{t('upload.nav.next')}</button></div>
            </div>
            <UploadQuestionPreview question={previewRow.question} imageLinks={{}} />
          </div>}
          <button type="button" className="upload-primary" onClick={() => void importRows()}><UploadCloud size={16} /> {t('upload.import.button', { total: rows!.length })}</button>
        </>}
        {sent !== null && <div className="upload-progress" role="status"><progress max={rows?.length || 1} value={sent} /> {t('upload.import.progress', { sent, total: rows?.length || 0 })}</div>}
      </section>

      <section className="upload-card" aria-labelledby="upload-picture-title">
        <h2 id="upload-picture-title"><ImageUp size={18} /> {t('upload.picture.title')}</h2>
        <p>{t('upload.picture.help')}</p>
        <label className="upload-drop is-small">
          <b>{picturesLeft ? t('upload.picture.progress', { left: picturesLeft }) : t('upload.picture.choose')}</b>
          <span>{t('upload.picture.types')}</span>
          <input type="file" accept=".png,.jpg,.jpeg" multiple disabled={picturesLeft > 0} onChange={(event) => { const files = Array.from(event.target.files || []); event.target.value = ''; if (files.length) void uploadPictures(files); }} />
        </label>
        <div aria-live="polite">
          {pictures.length > 0 && !picturesLeft && <p className={`upload-note ${failedPictures.length ? 'is-error' : 'is-ok'}`}>{t('upload.picture.done', { saved: pictures.length - failedPictures.length, failed: failedPictures.length })}</p>}
        </div>
        {failedPictures.length > 0 && <ul className="upload-picture-errors">{failedPictures.map((picture, index) => <li key={index}><b>{picture.name}</b> {picture.error}</li>)}</ul>}
      </section>
    </div>
  );
}
