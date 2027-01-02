'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { KeyRound, UserPlus } from 'lucide-react';
import { callApi } from '@/components/upload/upload-client';
import { LIMITED, PERMISSIONS } from '@/lib/access-rules';
import { t } from '@/lib/i18n';
import ActivityPanel from './ActivityPanel';
import MemberForm from './MemberForm';
import { showTime, type Member, type MemberList } from './access-client';

type Pending = { member: Member; action: 'disable' | 'reset' };
export const datasetName = (id: string) => t(`access.dataset.${id}` as Parameters<typeof t>[0]);

/** For the main administrator only; the API refuses everyone else. */
export default function UsersAccessView({ showToast }: { showToast: (message: string) => void }) {
  const [list, setList] = useState<MemberList | null>(null);
  const [error, setError] = useState('');
  // 'new' opens an empty form, a member opens theirs.
  const [editing, setEditing] = useState<'new' | Member | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [busy, setBusy] = useState(false);
  const [issued, setIssued] = useState<{ member: Member; password: string } | null>(null);
  const [person, setPerson] = useState('');
  const [version, setVersion] = useState(0);
  const activityRef = useRef<HTMLDivElement>(null);
  const noticeRef = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    try {
      setList(await callApi<MemberList>('/api/access/users'));
      setError('');
    } catch (problem) { setError(problem instanceof Error ? problem.message : t('api.access.failed')); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  // The question or the new password opens above the list: take the reader there.
  useEffect(() => { if (pending || issued) noticeRef.current?.focus(); }, [pending, issued]);

  const changed = (member: Member, password?: string) => {
    setEditing(null);
    setPending(null);
    if (password) setIssued({ member, password });
    setVersion((value) => value + 1);
    void load();
  };

  const act = async (member: Member, action: 'enable' | 'disable' | 'reset') => {
    setBusy(true);
    try {
      const data = await callApi<{ user: Member; password?: string }>('/api/access/users', { method: 'PATCH', body: JSON.stringify({ email: member.email, action }) });
      // A password shown for someone who was just turned off would be useless.
      setIssued(null);
      changed(data.user, data.password);
      if (action === 'enable') showToast(t('access.toast.enabled', { name: member.name }));
      if (action === 'disable') showToast(t('access.toast.disabled', { name: member.name }));
    } catch (problem) { showToast(problem instanceof Error ? problem.message : t('api.access.failed')); } finally { setBusy(false); }
  };

  const copyDetails = async () => {
    if (!issued) return;
    try {
      await navigator.clipboard.writeText(t('access.password.message', { url: window.location.origin, email: issued.member.email, password: issued.password }));
      showToast(t('access.password.copied'));
    } catch { showToast(t('access.password.copyFailed')); }
  };

  const showActivity = (email: string) => {
    setPerson(email);
    activityRef.current?.scrollIntoView({ block: 'start' });
  };

  return (
    <main className="upload-page access-page">
      <header className="access-head">
        <div><h1>{t('access.title')}</h1><p>{t('access.intro')}</p></div>
        {editing !== 'new' && <button type="button" className="upload-primary" disabled={!list} onClick={() => setEditing('new')}><UserPlus size={16} />{t('access.add')}</button>}
      </header>

      {issued && (
        <section ref={noticeRef} tabIndex={-1} className="upload-card access-password" aria-labelledby="access-password-title">
          <h2 id="access-password-title"><KeyRound size={17} />{t('access.password.title', { name: issued.member.name })}</h2>
          <code>{issued.password}</code>
          <p>{t('access.password.note', { email: issued.member.email })}</p>
          <div className="access-actions">
            <button type="button" className="upload-primary" onClick={() => void copyDetails()}>{t('access.password.copy')}</button>
            <button type="button" onClick={() => setIssued(null)}>{t('access.password.done')}</button>
          </div>
        </section>
      )}

      {pending && (
        <section ref={noticeRef} tabIndex={-1} className="upload-card" role="alertdialog" aria-labelledby="access-confirm-text">
          <p id="access-confirm-text">{t(`access.confirm.${pending.action}`, { name: pending.member.name })}</p>
          <div className="access-actions">
            <button type="button" className="upload-danger" disabled={busy} onClick={() => void act(pending.member, pending.action)}>{t(`access.confirm.yes.${pending.action}`)}</button>
            <button type="button" disabled={busy} onClick={() => setPending(null)}>{t('access.form.cancel')}</button>
          </div>
        </section>
      )}

      {editing && list && (
        <MemberForm
          key={editing === 'new' ? 'new' : editing.email}
          member={editing === 'new' ? null : editing}
          datasets={list.datasets}
          onCancel={() => setEditing(null)}
          onDone={(member, password) => {
            if (!password) showToast(t('access.toast.saved', { name: member.name }));
            changed(member, password);
          }}
        />
      )}

      <section className="upload-card" aria-labelledby="access-users-title">
        <h2 id="access-users-title">{t('access.users.title')}</h2>
        {error && <div className="access-actions"><p className="upload-note is-error" role="alert">{error}</p><button type="button" onClick={() => void load()}>{t('access.retry')}</button></div>}
        {!list && !error && <p role="status">{t('access.users.loading')}</p>}
        {list && !list.users.length && <p>{t('access.users.empty')}</p>}
        {list && list.users.length > 0 && (
          <div className="access-table-wrap">
            <table className="access-table">
              <thead><tr>
                <th scope="col">{t('access.column.user')}</th><th scope="col">{t('access.column.datasets')}</th>
                <th scope="col">{t('access.column.can')}</th><th scope="col">{t('access.column.month')}</th><th scope="col">{t('access.column.lastActive')}</th><th scope="col">{t('access.column.actions')}</th>
              </tr></thead>
              <tbody>
                {list.users.map((member) => {
                  const allowed = PERMISSIONS.filter((name) => member.can[name]);
                  const label = (action: string) => t('access.forUser', { action, name: member.name });
                  return (
                    <tr key={member.email} className={member.active ? '' : 'is-off'}>
                      <th scope="row"><b>{member.name}</b><small>{member.email}</small>{!member.active && <span className="upload-tag is-later">{t('access.status.off')}</span>}</th>
                      <td data-label={t('access.column.datasets')}><ul className="upload-types">{member.datasets.map((id) => <li key={id}>{datasetName(id)}</li>)}</ul></td>
                      <td data-label={t('access.column.can')}>{allowed.length ? <ul className="upload-types">{allowed.map((name) => <li key={name}>{t(`access.can.${name}.short`)}</li>)}</ul> : <span className="upload-muted">{t('access.papersOnly')}</span>}</td>
                      <td data-label={t('access.column.month')}><ul className="access-month">{LIMITED.filter((what) => what === 'papers' || member.can.exams).map((what) => (
                        <li key={what}>{t(member.limits[what] === null ? `access.month.${what}` : `access.month.${what}.of`, { used: member.used[what], limit: member.limits[what] ?? 0 })}</li>
                      ))}</ul></td>
                      <td data-label={t('access.column.lastActive')}>{member.lastActiveAt ? showTime(member.lastActiveAt) : t('access.never')}</td>
                      <td>
                        <div className="access-actions">
                          <button type="button" aria-label={label(t('access.viewActivity'))} onClick={() => showActivity(member.email)}>{t('access.viewActivity')}</button>
                          <button type="button" aria-label={label(t('access.edit'))} onClick={() => setEditing(member)}>{t('access.edit')}</button>
                          {member.active && <button type="button" disabled={busy} aria-label={label(t('access.reset'))} onClick={() => setPending({ member, action: 'reset' })}>{t('access.reset')}</button>}
                          {member.active
                            ? <button type="button" className="upload-danger" disabled={busy} aria-label={label(t('access.disable'))} onClick={() => setPending({ member, action: 'disable' })}>{t('access.disable')}</button>
                            : <button type="button" disabled={busy} aria-label={label(t('access.enable'))} onClick={() => void act(member, 'enable')}>{t('access.enable')}</button>}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <div ref={activityRef} className="access-activity-anchor">
        <ActivityPanel list={list} person={person} onPerson={setPerson} version={version} />
      </div>
    </main>
  );
}
