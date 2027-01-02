import { LIMITED, limitReached } from '@/lib/access-rules';
import { t } from '@/lib/i18n';
import type { Quota } from './access-client';

/** How many papers and exams this teacher has left. Nothing for people without a limit. */
export default function QuotaNote({ quota, canExams }: { quota: Quota | null; canExams: boolean }) {
  const shown = quota ? LIMITED.filter((what) => quota.limits[what] !== null && (what === 'papers' || canExams)) : [];
  if (!quota || !shown.length) return null;
  return <div className="quota-note hide-print" role="status">
    {shown.map((what) => {
      const full = limitReached(quota, what);
      return <span key={what} className={full ? 'is-full' : ''}>{t(full ? `access.quota.${what}.full` : `access.quota.${what}`, { used: quota.used[what], limit: quota.limits[what]! })}</span>;
    })}
  </div>;
}
