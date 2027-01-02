'use client';

import { useEffect, useMemo, useState } from 'react';
import { Sparkles } from 'lucide-react';
import { allocateDifficultyTargets, DIFFICULTY_LEVELS, planMix, type DifficultyLevel } from '@/lib/difficulty-split';
import { t } from '@/lib/i18n';
import { UPLOAD_TYPE_CODES, type UploadType } from '@/lib/question-upload';
import { MIX_LEVELS, mixKey } from '@/lib/uploaded-paper';
import type { QuestionItem } from '@/types/paper';

export type UploadScope = { class_std: string; lang: 'en' | 'hi'; subjects: string[]; scopes: Array<{ subject: string; topic: string }>; excludeIds: string[] };
type Cell = { type: UploadType; marks: number; level: string; parts: number; available: number };
type Row = { type: UploadType; marks: number; parts: number; levels: Record<string, number> };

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

/**
 * Fills a paper from ARKE Original to exactly `target` questions: by percentage,
 * or by the teacher's own number for each type, marks and level.
 */
export default function UploadMixTable({ scope, type, target, inPaper, split, onSplit, onPicked }: {
  scope: UploadScope;
  type: string;
  /** Questions the finished paper must have, and how many it has now. */
  target: number;
  inPaper: number;
  split: Record<DifficultyLevel, number>;
  onSplit: (level: DifficultyLevel, value: string) => void;
  onPicked: (questions: QuestionItem[]) => void;
}) {
  const scopeKey = JSON.stringify(scope);
  const [loaded, setLoaded] = useState<{ key: string; cells: Cell[]; error: string }>({ key: '', cells: [], error: '' });
  // Null while the percentages decide; the teacher's own numbers after that.
  const [wanted, setWanted] = useState<Record<string, number> | null>(null);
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
  const left = Math.max(0, target - inPaper);
  const cells = useMemo(() => loaded.cells.filter((cell) => type === 'all' || cell.type === type)
    .sort((a, b) => UPLOAD_TYPE_CODES.indexOf(a.type) - UPLOAD_TYPE_CODES.indexOf(b.type) || a.marks - b.marks || a.parts - b.parts), [loaded.cells, type]);
  const rows = useMemo(() => {
    const byRow = new Map<string, Row>();
    for (const cell of cells) {
      const key = `${cell.type}|${cell.marks}|${cell.parts}`;
      const row = byRow.get(key) || { type: cell.type, marks: cell.marks, parts: cell.parts, levels: {} };
      row.levels[cell.level] = cell.available;
      byRow.set(key, row);
    }
    return [...byRow.values()];
  }, [cells]);

  const { easy, medium, hard } = split;
  const counts = useMemo(() => Object.fromEntries((wanted
    // A number typed for another scope never exceeds what this one has.
    ? cells.map((cell) => Math.min(wanted[mixKey(cell)] || 0, cell.available))
    : planMix(cells, left, [easy, medium, hard])).map((count, index) => [mixKey(cells[index]), count])), [cells, wanted, left, easy, medium, hard]);
  const chosen = cells.map(({ type: cellType, marks, level, parts }) => ({ type: cellType, marks, level, parts, count: counts[mixKey({ type: cellType, marks, level, parts })] || 0 })).filter((cell) => cell.count > 0);
  const totalCount = chosen.reduce((sum, cell) => sum + cell.count * cell.parts, 0);
  const totalMarks = chosen.reduce((sum, cell) => sum + cell.count * cell.marks, 0);
  const available = cells.reduce((sum, cell) => sum + cell.available * cell.parts, 0);
  const gap = left - totalCount;
  const targets = allocateDifficultyTargets(left, [easy, medium, hard]);
  const levelCounts = MIX_LEVELS.map((level) => chosen.filter((cell) => cell.level === level).reduce((sum, cell) => sum + cell.count * cell.parts, 0));
  const moved = !wanted && gap === 0 && levelCounts.some((count, index) => count !== targets[index]);
  const fillRest = () => {
    const filled = planMix(cells, left, [easy, medium, hard], cells.map((cell) => counts[mixKey(cell)] || 0));
    setWanted(Object.fromEntries(filled.map((count, index) => [mixKey(cells[index]), count])));
  };

  const pick = async () => {
    setPicking(true);
    setPickError('');
    try {
      const { questions } = await postUploads({ ...scope, mode: 'pick', cells: chosen });
      // After part of a paper the teacher carries on choosing from zero.
      setWanted((current) => (current ? {} : null));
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
      <div className="upload-mix-controls">
        {/* Shown only: the size is chosen once, in Blueprint. */}
        <p className="upload-mix-target">
          <b>{t('paper.mix.target', { count: target })}</b>
          {inPaper > 0 && <small>{t('paper.mix.inPaper', { count: inPaper, left })}</small>}
        </p>
        <div className="upload-mix-mode" role="group" aria-label={t('paper.mix.mode')}>
          <button type="button" aria-pressed={!wanted} onClick={() => setWanted(null)}>{t('paper.mix.mode.auto')}</button>
          <button type="button" aria-pressed={Boolean(wanted)} onClick={() => setWanted((current) => current || {})}>{t('paper.mix.mode.manual')}</button>
        </div>
      </div>
      {!wanted && <div className="difficulty-inputs">
        <p>{t('paper.difficulty.sliderHelp')} {t('paper.mix.auto.help')}</p>
        {DIFFICULTY_LEVELS.map((level, index) => {
          const label = t(`paper.mix.level.${MIX_LEVELS[index]}`);
          return <div className={`difficulty-input difficulty-input-${level}`} key={level}>
            <span>{label} · {levelCounts[index]}</span>
            <input type="range" min={0} max={100} value={split[level]} aria-label={t('paper.difficulty.sliderLabel', { label })} aria-valuetext={`${split[level]}%`} onChange={(event) => onSplit(level, event.target.value)} />
            <input type="number" min={0} max={100} inputMode="numeric" value={split[level]} aria-label={t('paper.difficulty.sliderNumber', { label })} onFocus={(event) => event.target.select()} onChange={(event) => onSplit(level, event.target.value)} />
            <b>%</b>
          </div>;
        })}
        {moved && <p role="status">{t('paper.mix.auto.moved')}</p>}
      </div>}
      {loaded.error && !loading && <p className="upload-mix-error" role="alert">{loaded.error}</p>}
      {!rows.length ? <p role="status">{loading ? t('paper.difficulty.checking') : loaded.error ? '' : t('paper.mix.empty')}</p> : (
        <div className={`upload-mix-scroll ${loading ? 'is-loading' : ''}`}>
          <table>
            <thead><tr>
              <th scope="col">{t('upload.field.question_type')}</th>
              <th scope="col">{t('upload.field.marks')}</th>
              {MIX_LEVELS.map((level) => <th scope="col" key={level}>{t(`paper.mix.level.${level}`)}</th>)}
            </tr></thead>
            <tbody>{rows.map((row) => <tr key={`${row.type}|${row.marks}|${row.parts}`}>
              <th scope="row">{t(`upload.type.${row.type}`)}{row.parts > 1 && <small>{t('paper.mix.caseNote', { count: row.parts })}</small>}</th>
              <td>{row.marks}</td>
              {MIX_LEVELS.map((level) => {
                const stock = row.levels[level] || 0;
                const key = mixKey({ ...row, level });
                return <td key={level}>{stock === 0 ? <span className="upload-mix-none">{t('paper.mix.none')}</span> : <label>
                  <input
                    type="number" min={0} max={stock} inputMode="numeric" placeholder="0" value={counts[key] || ''}
                    aria-label={t('paper.mix.input', { type: t(`upload.type.${row.type}`), marks: row.marks, level: t(`paper.mix.level.${level}`), available: stock })}
                    onFocus={(event) => event.target.select()}
                    onChange={(event) => setWanted({ ...counts, [key]: Math.max(0, Math.min(stock, Number.parseInt(event.target.value, 10) || 0)) })}
                  />
                  <span>{t('paper.mix.of', { available: stock })}</span>
                </label>}</td>;
              })}
            </tr>)}</tbody>
          </table>
        </div>
      )}
      {pickError && <p className="upload-mix-error" role="alert">{pickError}</p>}
      {!loading && rows.length > 0 && (left === 0
        ? <p role="status">{t('paper.mix.full', { count: inPaper })}</p>
        : available < left ? <p className="upload-mix-error" role="alert">{t('paper.mix.notEnough', { available, target: left })}</p>
          : !wanted && gap > 0 ? <p className="upload-mix-error" role="alert">{t('paper.mix.caseOnly', { target, nearest: inPaper + totalCount })}</p>
          : gap < 0 && <p className="upload-mix-error" role="alert">{t('paper.mix.over', { count: -gap })}</p>)}
      <div className="upload-mix-footer">
        <b role="status">{t('paper.mix.total', { count: totalCount, target: left, marks: totalMarks })}{gap > 0 && totalCount > 0 && ` · ${t('paper.mix.under', { count: gap })}`}</b>
        <div>
          {gap > 0 && totalCount > 0 && <button type="button" className="upload-mix-secondary" onClick={() => void pick()} disabled={picking || loading}>{t('paper.mix.addPart', { count: totalCount })}</button>}
          {wanted && gap > 0 && available > totalCount && <button type="button" className="upload-mix-secondary" onClick={fillRest} disabled={picking || loading}>{t('paper.mix.fillRest', { count: gap })}</button>}
          {/* Only an exact match makes the paper. */}
          <button type="button" className="auto-select-primary" onClick={() => void pick()} disabled={!totalCount || gap !== 0 || picking || loading}>
            <Sparkles size={16} />{picking ? t('paper.autoSelect.working') : t('paper.mix.add', { count: target })}
          </button>
        </div>
      </div>
    </section>
  );
}
