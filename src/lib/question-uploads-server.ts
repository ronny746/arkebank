import { link, mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import path from 'node:path';
import type { Db } from 'mongodb';
import { authorize, type AuthUser } from '@/lib/access';
import { delCachePattern } from '@/lib/cache';
import { isDatasetHiddenForTenant } from '@/lib/tenant';
import { ARKE_ORIGINAL_DATASET, bankIdFor, imagesOf, isImageName, toBankQuestion, uploadKey, wholeCaseParts, type UploadedQuestion } from '@/lib/question-upload';

/**
 * Uploads live in their own collection. The generator, bank and swap routes
 * read only `questions`, so a draft cannot reach a paper through any of them;
 * approval copies the question across and withdrawing approval removes it.
 */
export type StoredUpload = UploadedQuestion & { _id: string; uploaded_by: string; created_at: Date; updated_at: Date; reviewed_by?: string };
export const uploadsCollection = (db: Db) => db.collection<StoredUpload>('uploaded_questions');

/**
 * ARKE only: these are ARKE's own questions. Uploading and reviewing needs the
 * upload permission; using the approved ones only needs their dataset.
 */
export async function arkeFaculty(req: Request, need: 'upload' | 'dataset'): Promise<{ user: AuthUser } | { status: 401 | 403 }> {
  const user = await authorize(req);
  if (user?.tenantId !== 'arke') return { status: 401 };
  const allowed = need === 'upload' ? user.can.upload : !isDatasetHiddenForTenant(user, ARKE_ORIGINAL_DATASET);
  return allowed ? { user } : { status: 403 };
}

/**
 * Must be outside the app folder: each deploy swaps that folder, which would
 * take every uploaded picture with it. Hence no default.
 */
export const imageDir = (): string | null => process.env.QUESTION_IMAGE_DIR || null;

export function imagePath(name: string): string | null {
  const dir = imageDir();
  // isImageName allows no slashes and no dots before the extension.
  return dir && isImageName(name) ? path.join(/* turbopackIgnore: true */ dir, name) : null;
}

/**
 * File names follow the question ID, so a student could guess the solution's
 * picture. A link therefore also carries this key, which is derived from the
 * picture itself and only appears where the picture is meant to be seen.
 */
export const imageKey = (data: Buffer) => createHash('sha256').update(data).digest('hex').slice(0, 24);

/** Link for every picture the question uses; null when it is not uploaded yet. */
export async function imageLinks(question: UploadedQuestion): Promise<Record<string, string | null>> {
  return Object.fromEntries(await Promise.all(imagesOf(question).map(async (name) => {
    const file = imagePath(name);
    const data = file && await readFile(file).catch(() => null);
    return [name, data ? `/api/question-images/${name}?key=${imageKey(data)}` : null] as const;
  })));
}
export const hasMissingImage = async (question: UploadedQuestion) => Object.values(await imageLinks(question)).includes(null);

export async function saveImage(name: string, data: Buffer, replace: boolean): Promise<'saved' | 'same' | 'exists'> {
  const file = imagePath(name);
  if (!file) throw new Error('Picture folder is not configured');
  await mkdir(path.dirname(file), { recursive: true });
  const existing = await readFile(file).catch(() => null);
  if (existing?.equals(data)) return 'same';
  if (existing && !replace) return 'exists';
  // Write aside first, so a reader never sees half a picture.
  const temporary = `${file}.${randomUUID()}.tmp`;
  await writeFile(temporary, data);
  try {
    if (replace) { await rename(temporary, file); return 'saved'; }
    // link() fails if the name was taken meanwhile, unlike rename().
    await link(temporary, file);
    return 'saved';
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') return 'exists';
    throw error;
  } finally {
    await unlink(temporary).catch(() => {});
  }
}

// Absolute, because a saved paper can also be sent to the LMS.
const portalOrigin = () => (process.env.NEXT_PUBLIC_ARKE_EXAM_ORIGIN || '').replace(/\/$/, '');

/** Every stored part of the cases these questions belong to. */
async function partsOfCases(db: Db, questions: UploadedQuestion[]): Promise<StoredUpload[]> {
  const caseIds = [...new Set(questions.map((question) => question.case_id).filter((id): id is string => Boolean(id)))];
  if (!caseIds.length) return [];
  const languages = new Set(questions.filter((question) => question.case_id).map((question) => `${question.case_id}_${question.lang}`));
  return (await uploadsCollection(db).find({ case_id: { $in: caseIds } }).toArray()).filter((row) => languages.has(`${row.case_id}_${row.lang}`));
}

/**
 * Copies approved questions into the bank; a case waits until all its parts are
 * approved. Existing bank rows are never changed.
 */
export async function publish(db: Db, questions: UploadedQuestion[]): Promise<number> {
  const ready: UploadedQuestion[] = [...questions.filter((question) => !question.case_id), ...wholeCaseParts(await partsOfCases(db, questions))];
  if (!ready.length) return 0;
  const now = new Date();
  await db.collection<{ _id: string }>('questions').bulkWrite(await Promise.all(ready.map(async (question) => {
    const links = await imageLinks(question);
    return {
      updateOne: {
        filter: { _id: bankIdFor(uploadKey(question)) },
        update: { $setOnInsert: { ...toBankQuestion(question, (name) => (links[name] ? `${portalOrigin()}${links[name]}` : '')), created_at: now } },
        upsert: true,
      },
    };
  })), { ordered: false });
  // Another teacher may have withdrawn or deleted a question while it was being
  // copied. Whatever is no longer approved must not stay in the bank.
  const keys = ready.map(uploadKey);
  const approved = new Set((await uploadsCollection(db).find({ _id: { $in: keys }, status: 'approved' }, { projection: { _id: 1 } }).toArray()).map((row) => row._id));
  const withdrawn = keys.filter((key) => !approved.has(key));
  if (withdrawn.length) await unpublish(db, withdrawn);
  await refreshBankCaches();
  return ready.length - withdrawn.length;
}

/** Takes questions out of the bank. One part of a case takes the whole case with it. */
export async function unpublish(db: Db, keys: string[]): Promise<void> {
  const rows = await uploadsCollection(db).find({ _id: { $in: keys }, case_id: { $ne: null } }).toArray();
  const all = [...new Set([...keys, ...(await partsOfCases(db, rows)).map((row) => row._id)])];
  const { deletedCount } = await db.collection<{ _id: string }>('questions').deleteMany({ _id: { $in: all.map(bankIdFor) } });
  if (deletedCount) await refreshBankCaches();
}

// Chapter lists and question counts are cached for up to 15 minutes.
const refreshBankCaches = () => Promise.all([delCachePattern('filters:*'), delCachePattern('qcount:*')]);
