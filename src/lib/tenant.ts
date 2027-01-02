import type { DatasetAccess } from '@/lib/access-rules';

export type TenantId = 'arke' | 'prepzo';

/** Every dataset the `questions` collection holds. */
const BANK_DATASET_IDS = ['core_en_hi', 'third_dataset', 'pyq', 'arke_original', 'testlypro'];

export type TenantBrand = {
  id: TenantId;
  hostnames: string[];
  name: string;
  portalName: string;
  subtitle: string;
  logoSrc: string;
  logoWidth: number;
  logoHeight: number;
  logoIncludesWordmark?: boolean;
  paperInstituteName: string;
  paperFooterText: string;
  /** Question datasets this portal must never show (bank, preview, generation). */
  hiddenDatasets: string[];
};

const brands: Record<TenantId, TenantBrand> = {
  arke: {
    id: 'arke',
    hostnames: ['bank.arkescholar.com', 'arkescholar.com', 'www.arkescholar.com'],
    name: 'ARKE SCHOLARS',
    portalName: 'ARKE SCHOLARS',
    subtitle: 'Question Bank & Assessment Intelligence',
    logoSrc: '/logo.png',
    logoWidth: 65,
    logoHeight: 50,
    paperInstituteName: 'ARKE SCHOLARS ACADEMY',
    paperFooterText: 'ARKE SCHOLARS ASSESSMENT SYSTEM',
    // Business rule: TestlyPro content is licensed for Prepzo only.
    hiddenDatasets: ['testlypro'],
  },
  prepzo: {
    id: 'prepzo',
    hostnames: ['bank.theprepzo.com', 'theprepzo.com', 'www.theprepzo.com'],
    name: 'Prepzo',
    portalName: 'PREPZO',
    subtitle: 'Smart prep, learn anytime anywhere',
    logoSrc: '/prepzo-logo-horizontal.png',
    logoWidth: 142,
    logoHeight: 43,
    logoIncludesWordmark: true,
    paperInstituteName: 'Prepzo',
    paperFooterText: 'PREPZO ASSESSMENT SYSTEM',
    // ARKE's own uploaded questions stay on the ARKE portal.
    hiddenDatasets: ['arke_original'],
  },
};

/**
 * Applies the dataset visibility of a portal, or of one signed-in user, to a
 * questions query. Always pass the user from `authorize`, never anything from
 * the request body, so a client cannot ask for a dataset it must not see.
 */
export function applyTenantDatasetScope<T extends Record<string, unknown>>(
  query: T,
  viewer: TenantId | DatasetAccess,
  requestedDataset?: unknown,
  /** Datasets this one query must also leave out. */
  alsoHidden: string[] = [],
): T {
  const { tenantId, datasets } = accessOf(viewer);
  const hidden = [...new Set([...brands[tenantId].hiddenDatasets, ...alsoHidden])];
  const visible = datasets && datasets.filter((id) => !hidden.includes(id));
  const requested = typeof requestedDataset === 'string' && requestedDataset && requestedDataset !== 'all'
    ? requestedDataset
    : null;
  const scoped: Record<string, unknown> = query;
  if (requested) {
    // An explicitly requested hidden dataset matches nothing rather than erroring,
    // so stale browser state degrades to an empty result.
    scoped.dataset = (visible ? visible.includes(requested) : !hidden.includes(requested)) ? requested : { $in: [] };
  } else if (visible) {
    // A list of what is allowed, so a dataset added later stays closed.
    scoped.dataset = { $in: visible };
  } else if (hidden.length) {
    scoped.dataset = { $nin: hidden };
  }
  return query;
}

const accessOf = (viewer: TenantId | DatasetAccess): DatasetAccess => (typeof viewer === 'string' ? { tenantId: viewer, datasets: null } : viewer);

export function isDatasetHiddenForTenant(viewer: TenantId | DatasetAccess, dataset: unknown): boolean {
  const { tenantId, datasets } = accessOf(viewer);
  if (datasets && !datasets.includes(String(dataset))) return true;
  return typeof dataset === 'string' && brands[tenantId].hiddenDatasets.includes(dataset);
}

export function tenantHiddenDatasets(viewer: TenantId | DatasetAccess): string[] {
  const { tenantId, datasets } = accessOf(viewer);
  const hidden = brands[tenantId].hiddenDatasets;
  return datasets ? BANK_DATASET_IDS.filter((id) => hidden.includes(id) || !datasets.includes(id)) : hidden;
}

/** Datasets an administrator of this portal can give to a user. */
export const tenantDatasets = (tenantId: TenantId): string[] => BANK_DATASET_IDS.filter((id) => !brands[tenantId].hiddenDatasets.includes(id));

export function getTenantForHost(host: string | null | undefined): TenantBrand {
  const hostname = String(host || '').toLowerCase().split(':')[0];
  return brands.prepzo.hostnames.includes(hostname) ? brands.prepzo : brands.arke;
}

export function getTenantForRequest(request: Request): TenantBrand {
  return getTenantForHost(request.headers.get('x-forwarded-host') || request.headers.get('host'));
}

export function tenantDocumentQuery(tenantId: TenantId): Record<string, unknown> {
  // Existing documents were created before tenancy and therefore belong to ARKE.
  return tenantId === 'arke'
    ? { $or: [{ tenantId: 'arke' }, { tenantId: { $exists: false } }] }
    : { tenantId };
}

function emailsFromEnv(variable: string, fallback: string[]): string[] {
  const raw = process.env[variable];
  if (!raw) return fallback;
  return raw.split(',').map(email => email.trim().toLowerCase()).filter(Boolean);
}

export function tenantAdminEmails(tenantId: TenantId): string[] {
  if (tenantId === 'prepzo') return emailsFromEnv('PREPZO_ADMIN_EMAILS', []);
  return emailsFromEnv('ARKE_ADMIN_EMAILS', ['admin@arkescholar.com', 'rohit@arkescholar.com']);
}

/** Who may open Users & Access. They must be ARKE administrators as well. */
export const userManagerEmails = (): string[] => emailsFromEnv('ARKE_USER_MANAGER_EMAILS', ['admin@arkescholar.com']);
