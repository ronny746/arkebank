'use client';

import { useEffect, useMemo, useState } from 'react';
import { Sparkles } from 'lucide-react';
import { t } from '@/lib/i18n';
import { UPLOAD_TYPE_CODES, type UploadType } from '@/lib/question-upload';
import { MIX_LEVELS, mixKey } from '@/lib/uploaded-paper';
import type { QuestionItem } from '@/types/paper';

export type UploadScope = { class_std: string; lang: 'en' | 'hi'; subjects: string[]; scopes: Array<{ subject: string; topic: string }>; excludeIds: string[] };
type Cell = { type: UploadType; marks: number; level: string; available: number };

export async function postUploads(body: Record<string, unknown>, signal?: AbortSignal) {
  const token = localStorage.getItem('arke_token');
  const response = await fetch('/api/paper/uploads', {
    method: 'POST', credentials: 'include', signal,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.success) throw new Error(data.error || t('api.paper.failed'));
  return data as { questions: QuestionItem[]; cells: Cell[] };
}

/** "10 MCQ, 5 VSA, 3 LA": how many of each type, marks and level go into the paper. */
export default function UploadMixTable({ scope, type, onPicked }: { scope: UploadScope; type: string; onPicked: (questions: QuestionItem[]) => void }) {
  const scopeKey = JSON.stringify(scope);
  const [loaded, setLoaded] = useState<{ key: string; cells: Cell[]; error: string }>({ key: '', cells: [], error: '' });
  const [wanted, setWanted] = useState<Record<string, number>>({});
  const [picking, setPicking] = useState(false);
  const [pickError, setPickError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    postUploads({ ...JSON.parse(scopeKey), mode: 'counts' }, controller.signal)
      .then((data) => setLoaded({ key: scopeKey, cells: data.cells, error: '' }))
      .catch((error: Error) => { if (!controller.signal.aborted) setLoaded({ key: scopeKey, cells: [], error: error.message }); });
    return () => controller.abort();
  }, [scopeKey]);

  const loading = loaded.key !== scopeKey;
  const rows = useMemo(() => {
    const byRow = new Map<string, { type: UploadType; marks: number; levels: Record<string, number> }>();
    for (const cell of loaded.cells) {
      if (type !== 'all' && cell.type !== type) continue;
      const key = `${cell.type}|${cell.marks}`;
      const row = byRow.get(key) || { type: cell.type, marks: cell.marks, levels: {} };
      row.levels[cell.level] = cell.available;
      byRow.set(key, row);
    }
    return [...byRow.values()].sort((a, b) => UPLOAD_TYPE_CODES.indexOf(a.type) - UPLOAD_TYPE_CODES.indexOf(b.type) || a.marks - b.marks);
  }, [loaded.cells, type]);

  // A number typed for another scope never exceeds what this one has.
  const countOf = (row: { type: string; marks: number; levels: Record<string, number> }, level: string) =>
    Math.min(wanted[mixKey({ ...row, level })] || 0, row.levels[level] || 0);
  const chosen = rows.flatMap((row) => MIX_LEVELS.map((level) => ({ type: row.type, marks: row.marks, level, count: countOf(row, level) }))).filter((cell) => cell.count > 0);
  const totalCount = chosen.reduce((sum, cell) => sum + cell.count, 0);
  const totalMarks = chosen.reduce((sum, cell) => sum + cell.count * cell.marks, 0);

  const pick = async () => {
    setPicking(true);
    setPickError('');
    try {
      const { questions } = await postUploads({ ...scope, mode: 'pick', cells: chosen });
      setWanted({});
      onPicked(questions);
    } catch (error) {
      setPickError(error instanceof Error ? error.message : t('api.paper.failed'));
    } finally {
      setPicking(false);
    }
  };

  return (
    <section className="upload-mix" aria-labelledby="upload-mix-title">
      <h4 id="upload-mix-title">{t('paper.mix.title')}</h4>
      <p>{t('paper.mix.help')}</p>
      {loaded.error && !loading && <p className="upload-mix-error" role="alert">{loaded.error}</p>}
      {!rows.length ? <p role="status">{loading ? t('paper.difficulty.checking') : loaded.error ? '' : t('paper.mix.empty')}</p> : (
        <div className={`upload-mix-scroll ${loading ? 'is-loading' : ''}`}>
          <table>
            <thead><tr>
              <th scope="col">{t('upload.field.question_type')}</th>
              <th scope="col">{t('upload.field.marks')}</th>
              {MIX_LEVELS.map((level) => <th scope="col" key={level}>{t(`paper.mix.level.${level}`)}</th>)}
            </tr></thead>
            <tbody>{rows.map((row) => <tr key={`${row.type}|${row.marks}`}>
              <th scope="row">{t(`upload.type.${row.type}`)}{row.type === 'case' && <small>{t('paper.mix.caseNote')}</small>}</th>
              <td>{row.marks}</td>
              {MIX_LEVELS.map((level) => {
                const available = row.levels[level] || 0;
                return <td key={level}>{available === 0 ? <span className="upload-mix-none">{t('paper.mix.none')}</span> : <label>
                  <input
                    type="number" min={0} max={available} inputMode="numeric" placeholder="0" value={countOf(row, level) || ''}
                    aria-label={t('paper.mix.input', { type: t(`upload.type.${row.type}`), marks: row.marks, level: t(`paper.mix.level.${level}`), available })}
                    onChange={(event) => setWanted((previous) => ({ ...previous, [mixKey({ ...row, level })]: Math.max(0, Math.min(available, Number.parseInt(event.target.value, 10) || 0)) }))}
                  />
                  <span>{t('paper.mix.of', { available })}</span>
                </label>}</td>;
              })}
            </tr>)}</tbody>
          </table>
        </div>
      )}
      {pickError && <p className="upload-mix-error" role="alert">{pickError}</p>}
      <div className="upload-mix-footer">
        <b role="status">{t('paper.mix.total', { count: totalCount, marks: totalMarks })}</b>
        <button type="button" className="auto-select-primary" onClick={() => void pick()} disabled={!totalCount || picking || loading}>
          <Sparkles size={16} />{picking ? t('paper.autoSelect.working') : t('paper.mix.add')}
        </button>
      </div>
    </section>
  );
}
