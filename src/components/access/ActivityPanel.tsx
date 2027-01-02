'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { callApi } from '@/components/upload/upload-client';
import { ACTIVITY_ACTIONS } from '@/lib/activity-actions';
import { t } from '@/lib/i18n';
import { showTime, type ActivityPage, type ActivityRow, type MemberList } from './access-client';

type Key = Parameters<typeof t>[0];
const DATASETS = ['core_en_hi', 'third_dataset', 'pyq', 'arke_original', 'testlypro'];

/** One line about what was touched, from the few facts the server keeps. */
function describe({ detail }: ActivityRow): string {
  const { target, title, question, class_std, subject, count, status, dataset } = detail;
  return [
    target, title,
    question !== undefined && t('access.activity.question', { id: question }),
    class_std, subject,
    count !== undefined && t('access.activity.questions', { count }),
    status && t(`upload.status.${status}` as Key),
    dataset && (DATASETS.includes(String(dataset)) ? t(`access.dataset.${dataset}` as Key) : t('paper.dataset.all')),
  ].filter(Boolean).join(' · ');
}

export default function ActivityPanel({ list, person, onPerson, version }: {
  list: MemberList | null;
  person: string;
  onPerson: (email: string) => void;
  /** Goes up after a change here, so the change itself shows in the list. */
  version: number;
}) {
  const [page, setPage] = useState<ActivityPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const latest = useRef(0);

  const load = useCallback(async (before?: string) => {
    const turn = ++latest.current;
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({ ...(person ? { email: person } : {}), ...(before ? { before } : {}) });
      const next = await callApi<ActivityPage>(`/api/access/activity?${params}`);
      // Another person may have been chosen while this was loading.
      if (turn !== latest.current) return;
      setPage((current) => (before && current ? { ...current, activity: [...current.activity, ...next.activity], more: next.more } : next));
    } catch (problem) {
      if (turn === latest.current) setError(problem instanceof Error ? problem.message : t('api.access.failed'));
    } finally { if (turn === latest.current) setLoading(false); }
  }, [person]);
  useEffect(() => { setPage(null); void load(); }, [load, version]);

  const names = new Map(list?.users.map((member) => [member.email, member.name]));
  const totals = ACTIVITY_ACTIONS.filter((action) => page?.totals[action]);

  return (
    <section className="upload-card" aria-labelledby="access-activity-title">
      <h2 id="access-activity-title">{t('access.activity.title')}</h2>
      <div className="upload-filters">
        <label>{t('access.activity.person')}
          <select value={person} onChange={(event) => onPerson(event.target.value)}>
            <option value="">{t('access.activity.everyone')}</option>
            {list?.users.map((member) => <option key={member.email} value={member.email}>{member.name} ({member.email})</option>)}
            {list?.admins.map((email) => <option key={email} value={email}>{t('access.activity.admin', { email })}</option>)}
          </select>
        </label>
      </div>
      {error && <div className="access-actions"><p className="upload-note is-error" role="alert">{error}</p><button type="button" onClick={() => void load()}>{t('access.retry')}</button></div>}
      {!page && loading && <p role="status">{t('access.activity.loading')}</p>}
      {page && !page.activity.length && <p>{t('access.activity.empty')}</p>}
      {totals.length > 0 && <ul className="upload-types">{totals.map((action) => <li key={action}>{t(`activity.${action}`)} <b>{page?.totals[action]?.toLocaleString('en-IN')}</b></li>)}</ul>}
      {page && page.activity.length > 0 && (
        <div className="access-table-wrap">
          <table className="access-table">
            <thead><tr><th scope="col">{t('access.activity.when')}</th>{!person && <th scope="col">{t('access.activity.who')}</th>}<th scope="col">{t('access.activity.what')}</th><th scope="col">{t('access.activity.details')}</th></tr></thead>
            <tbody>
              {page.activity.map((row) => (
                <tr key={row.id}>
                  <td data-label={t('access.activity.when')}>{showTime(row.at)}</td>
                  {!person && <td data-label={t('access.activity.who')}>{names.get(row.email) || row.email}</td>}
                  <td data-label={t('access.activity.what')}>{t(`activity.${row.action}`)}</td>
                  <td data-label={t('access.activity.details')}>{describe(row)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {page?.more && <button type="button" disabled={loading} onClick={() => void load(page.activity[page.activity.length - 1].id)}>{t('access.activity.more')}</button>}
    </section>
  );
}
