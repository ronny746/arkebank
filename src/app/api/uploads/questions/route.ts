import { NextResponse } from 'next/server';
import { MongoBulkWriteError } from 'mongodb';
import { connectToDatabase } from '@/lib/mongodb';
import { t } from '@/lib/i18n';
import { UPLOAD_CHAPTERS } from '@/lib/upload-chapters';
import { ARKE_ORIGINAL_DATASET, UPLOAD_STATUSES, UPLOAD_TYPES, bankIdFor, checkRecord, isUploadKey, uploadKey, type UploadStatus, type UploadedQuestion } from '@/lib/question-upload';
import { recordActivity } from '@/lib/activity';
import { arkeFaculty, hasMissingImage, imageLinks, publish, unpublish, uploadsCollection, type StoredUpload } from '@/lib/question-uploads-server';

const PAGE_SIZE = 20;
/** Large files arrive in batches, which also keeps each request under nginx's 10 MB. */
const MAX_BATCH = 200;

const refuse = (key: 'api.upload.unauthorized' | 'api.upload.badRequest' | 'api.upload.failed', status: number) =>
  NextResponse.json({ success: false, error: t(key) }, { status });

const failed = (error: unknown) => {
  console.error('Question upload error:', error);
  return refuse('api.upload.failed', 500);
};

const keysFrom = (value: unknown): string[] | null =>
  (Array.isArray(value) && value.length > 0 && value.length <= MAX_BATCH && value.every(isUploadKey) ? [...new Set(value as string[])] : null);

export async function GET(req: Request) {
  const params = new URL(req.url).searchParams;
  // Paper Studio only needs the size of its ARKE Original tab.
  const summary = params.get('summary') === '1';
  const access = await arkeFaculty(req, summary ? 'dataset' : 'upload');
  if ('status' in access) return refuse('api.upload.unauthorized', access.status);
  try {
    if (summary) {
      const { db } = await connectToDatabase();
      return NextResponse.json({ success: true, published: await db.collection('questions').countDocuments({ dataset: ARKE_ORIGINAL_DATASET }) });
    }
    const query: Record<string, unknown> = {};
    const status = params.get('status') || '';
    const type = params.get('type') || '';
    const classStd = params.get('class_std') || '';
    const subject = params.get('subject') || '';
    const search = (params.get('search') || '').trim().slice(0, 40);
    if (UPLOAD_STATUSES.includes(status as UploadStatus)) query.status = status;
    if (Object.hasOwn(UPLOAD_TYPES, type)) query.question_type = type;
    if (classStd) query.class_std = classStd;
    if (subject) query.subject = subject;
    // Question IDs are upper case; an anchored prefix can use the index.
    if (search) query.question_id = { $regex: `^${search.toUpperCase().replace(/[^A-Z0-9-]/g, '')}` };
    const page = Math.max(1, Number.parseInt(params.get('page') || '1', 10) || 1);

    const { db } = await connectToDatabase();
    const uploads = uploadsCollection(db);
    const [rows, total, counts] = await Promise.all([
      uploads.find(query).sort({ question_id: 1, lang: 1 }).skip((page - 1) * PAGE_SIZE).limit(PAGE_SIZE).toArray(),
      uploads.countDocuments(query),
      uploads.aggregate<{ _id: UploadStatus; n: number }>([{ $group: { _id: '$status', n: { $sum: 1 } } }]).toArray(),
    ]);
    const inPapers = new Set((await db.collection<{ _id: string }>('questions').find({ _id: { $in: rows.map((row) => bankIdFor(row._id)) } }, { projection: { _id: 1 } }).toArray()).map((row) => row._id));
    const questions = await Promise.all(rows.map(async (row) => ({ ...row, image_links: await imageLinks(row), in_papers: inPapers.has(bankIdFor(row._id)) })));
    return NextResponse.json({
      success: true, questions, total, page, totalPages: Math.max(1, Math.ceil(total / PAGE_SIZE)),
      counts: Object.fromEntries(UPLOAD_STATUSES.map((name) => [name, counts.find((row) => row._id === name)?.n || 0])),
    });
  } catch (error) { return failed(error); }
}

/** Imports one batch. An existing question_id + lang is reported, never overwritten. */
export async function POST(req: Request) {
  const access = await arkeFaculty(req, 'upload');
  if ('status' in access) return refuse('api.upload.unauthorized', access.status);
  const { user } = access;
  const body = await req.json().catch(() => null) as { records?: unknown } | null;
  if (!Array.isArray(body?.records) || !body.records.length || body.records.length > MAX_BATCH) return refuse('api.upload.badRequest', 400);
  try {
    const checked = body.records.map((record) => checkRecord(record, UPLOAD_CHAPTERS));
    const questions = checked.map((result) => result.question).filter((question): question is UploadedQuestion => question !== null);
    // The page only sends clean files, so any mistake here means the request
    // did not come from it: import nothing.
    if (questions.length !== checked.length) return refuse('api.upload.badRequest', 400);

    // Approved in the sheet, but its picture is not on the server yet: hold it
    // at Checked instead of printing a paper with a hole in it.
    const held = new Set<string>();
    const now = new Date();
    const documents: StoredUpload[] = await Promise.all(questions.map(async (question) => {
      const hold = question.status === 'approved' && await hasMissingImage(question);
      if (hold) held.add(uploadKey(question));
      return { ...question, status: hold ? 'checked' : question.status, _id: uploadKey(question), uploaded_by: user.email, created_at: now, updated_at: now };
    }));

    const { db } = await connectToDatabase();
    const skipped = new Set<string>();
    try {
      await uploadsCollection(db).insertMany(documents, { ordered: false });
    } catch (error) {
      if (!(error instanceof MongoBulkWriteError)) throw error;
      const writeErrors = Array.isArray(error.writeErrors) ? error.writeErrors : [error.writeErrors];
      if (writeErrors.some((item) => item.code !== 11000)) throw error;
      writeErrors.forEach((item) => skipped.add(documents[item.index]._id));
    }
    const inserted = documents.filter((document) => !skipped.has(document._id));
    // Skipped rows are published from what is stored, not from this file. That
    // repairs an earlier import that saved approved rows but failed to copy them.
    const stored = skipped.size ? await uploadsCollection(db).find({ _id: { $in: [...skipped] }, status: 'approved' }).toArray() : [];
    const published = await publish(db, [...inserted.filter((document) => document.status === 'approved'), ...stored]);
    if (inserted.length) recordActivity(user, 'questions_uploaded', { count: inserted.length });
    return NextResponse.json({ success: true, inserted: inserted.length, skipped: [...skipped], heldForPictures: inserted.filter((document) => held.has(document._id)).length, published });
  } catch (error) { return failed(error); }
}

/** Changes the review status of the selected questions. */
export async function PATCH(req: Request) {
  const access = await arkeFaculty(req, 'upload');
  if ('status' in access) return refuse('api.upload.unauthorized', access.status);
  const { user } = access;
  const body = await req.json().catch(() => null) as { ids?: unknown; status?: unknown } | null;
  const keys = keysFrom(body?.ids);
  const status = body?.status as UploadStatus;
  if (!keys || !UPLOAD_STATUSES.includes(status)) return refuse('api.upload.badRequest', 400);
  try {
    const { db } = await connectToDatabase();
    const uploads = uploadsCollection(db);
    const rows = await uploads.find({ _id: { $in: keys } }).toArray();
    const blocked = status === 'approved'
      ? (await Promise.all(rows.map(async (row) => ((await hasMissingImage(row)) ? row._id : null)))).filter((key): key is string => key !== null)
      : [];
    const allowed = rows.filter((row) => !blocked.includes(row._id));
    const allowedKeys = allowed.map((row) => row._id);
    // Withdraw from papers before the status says so, never after.
    if (status !== 'approved') await unpublish(db, allowedKeys);
    await uploads.updateMany({ _id: { $in: allowedKeys } }, { $set: { status, reviewed_by: user.email, updated_at: new Date() } });
    // Keep the teacher named in the sheet; otherwise record who checked it here.
    if (status !== 'draft') await uploads.updateMany({ _id: { $in: allowedKeys }, checked_by: null }, { $set: { checked_by: user.email } });
    let published = 0;
    if (status === 'approved') {
      try {
        published = await publish(db, allowed);
      } catch (error) {
        // Never show Approved for a question that did not reach the bank.
        await uploads.updateMany({ _id: { $in: allowedKeys } }, { $set: { status: 'checked' } });
        throw error;
      }
    }
    if (allowed.length) recordActivity(user, 'uploads_reviewed', { count: allowed.length, status });
    return NextResponse.json({ success: true, updated: allowed.length, blocked, published });
  } catch (error) { return failed(error); }
}

/** Removes uploads that are not approved, so a corrected row can be uploaded again. */
export async function DELETE(req: Request) {
  const access = await arkeFaculty(req, 'upload');
  if ('status' in access) return refuse('api.upload.unauthorized', access.status);
  const body = await req.json().catch(() => null) as { ids?: unknown } | null;
  const keys = keysFrom(body?.ids);
  if (!keys) return refuse('api.upload.badRequest', 400);
  try {
    const { db } = await connectToDatabase();
    const { deletedCount } = await uploadsCollection(db).deleteMany({ _id: { $in: keys }, status: { $ne: 'approved' } });
    if (deletedCount) recordActivity(access.user, 'uploads_deleted', { count: deletedCount });
    return NextResponse.json({ success: true, deleted: deletedCount });
  } catch (error) { return failed(error); }
}
