'use client';

import { useEffect, useRef, useState } from 'react';
import { callApi } from '@/components/upload/upload-client';
import { LIMITED, LIMIT_CHOICES, NO_LIMITS, PERMISSIONS, readPermissions } from '@/lib/access-rules';
import { t } from '@/lib/i18n';
import type { Member } from './access-client';

/** Adds a user, or changes one. The server checks every field again. */
export default function MemberForm({ member, datasets, onCancel, onDone }: {
  member: Member | null;
  datasets: string[];
  onCancel: () => void;
  onDone: (member: Member, password?: string) => void;
}) {
  const [name, setName] = useState(member?.name || '');
  const [email, setEmail] = useState(member?.email || '');
  const [chosen, setChosen] = useState<string[]>(member?.datasets || []);
  const [can, setCan] = useState(() => readPermissions(member?.can));
  const [limits, setLimits] = useState(member?.limits || NO_LIMITS);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const nameRef = useRef<HTMLInputElement>(null);
  useEffect(() => { nameRef.current?.focus(); }, []);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setError('');
    try {
      const data = await callApi<{ user: Member; password?: string }>('/api/access/users', {
        method: member ? 'PATCH' : 'POST',
        body: JSON.stringify({ name, email, datasets: chosen, can, limits, ...(member ? { action: 'save' } : {}) }),
      });
      onDone(data.user, data.password);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : t('api.access.failed'));
      setSaving(false);
    }
  };

  return (
    <form noValidate className="upload-card access-form" onSubmit={submit} aria-labelledby="access-form-title">
      <h2 id="access-form-title">{member ? t('access.form.editTitle', { name: member.name }) : t('access.form.addTitle')}</h2>
      <div className="upload-filters">
        <label>{t('access.form.name')}<input ref={nameRef} value={name} maxLength={80} autoComplete="off" onChange={(event) => setName(event.target.value)} /></label>
        {/* The email is how someone signs in, so it is fixed once created. */}
        <label>{t('access.form.email')}<input type="email" value={email} maxLength={120} autoComplete="off" disabled={Boolean(member)} onChange={(event) => setEmail(event.target.value)} /></label>
      </div>
      <fieldset>
        <legend>{t('access.form.datasets')}</legend>
        <div className="access-choices">
          {datasets.map((id) => (
            <label key={id}>
              <input type="checkbox" checked={chosen.includes(id)} onChange={(event) => setChosen((current) => (event.target.checked ? [...current, id] : current.filter((item) => item !== id)))} />
              <span>{t(`access.dataset.${id}` as Parameters<typeof t>[0])}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend>{t('access.form.can')}</legend>
        <p>{t('access.form.canNote')}</p>
        <div className="access-choices">
          {PERMISSIONS.map((permission) => (
            <label key={permission}>
              <input type="checkbox" checked={can[permission]} onChange={(event) => setCan((current) => ({ ...current, [permission]: event.target.checked }))} />
              <span>{t(`access.can.${permission}`)}<small>{t(`access.can.${permission}.help`)}</small></span>
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend>{t('access.form.limits')}</legend>
        <p>{t('access.form.limitsNote')}</p>
        <div className="upload-filters access-limits">
          {LIMITED.map((what) => (
            <label key={what}>{t(`access.limit.${what}`)}
              {/* Without the exam permission there is nothing to limit. */}
              <select value={limits[what] ?? ''} disabled={what === 'exams' && !can.exams} onChange={(event) => setLimits((current) => ({ ...current, [what]: event.target.value ? Number(event.target.value) : null }))}>
                <option value="">{t('access.limit.none')}</option>
                {LIMIT_CHOICES.map((count) => <option key={count} value={count}>{t('access.limit.perMonth', { count })}</option>)}
              </select>
            </label>
          ))}
        </div>
      </fieldset>
      {error && <p className="upload-note is-error" role="alert">{error}</p>}
      <div className="access-actions">
        <button type="submit" className="upload-primary" disabled={saving}>{saving ? t('access.form.saving') : member ? t('access.form.save') : t('access.form.create')}</button>
        <button type="button" disabled={saving} onClick={onCancel}>{t('access.form.cancel')}</button>
      </div>
    </form>
  );
}
