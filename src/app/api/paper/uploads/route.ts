import { NextResponse } from 'next/server';
import type { Document } from 'mongodb';
import { limitReached } from '@/lib/access-rules';
import { recordActivity } from '@/lib/activity';
import { connectToDatabase } from '@/lib/mongodb';
import { arkeFaculty } from '@/lib/question-uploads-server';
import { keepTeacherSafeQuestions } from '@/lib/question-quality';
import { ARKE_ORIGINAL_DATASET, UPLOAD_TYPE_CODES } from '@/lib/question-upload';
import { freeMixUnits, groupMixUnits, mixKey, readMixCells, type MixRow, type MixUnit } from '@/lib/uploaded-paper';
import { t } from '@/lib/i18n';

const MAX_QUESTIONS = 180;
const MAX_SCOPES = 400;

const refuse = (error: string, status: number) => NextResponse.json({ success: false, error }, { status });

function shuffled<T>(items: T[]): T[] {
  const copy = [...items];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const other = Math.floor(Math.random() * (index + 1));
    [copy[index], copy[other]] = [copy[other], copy[index]];
  }
  return copy;
}

/**
 * Uploaded Class 6-12 questions for a paper, chosen by type, marks and level.
 *   mode 'counts': what is free to pick in this scope
 *   mode 'pick':   random questions for the requested cells
 *   mode 'case':   every part of one case, for adding it by hand
 */
export async function POST(req: Request) {
  const access = await arkeFaculty(req, 'dataset');
  if ('status' in access) return refuse(t('api.upload.unauthorized'), access.status);
  const body = await req.json().catch(() => null) as Record<string, unknown> | null;
  const lang = body?.lang;
  const mode = body?.mode;
  if (!body || (lang !== 'en' && lang !== 'hi')) return refuse(t('api.upload.badRequest'), 400);
  const base = { dataset: ARKE_ORIGINAL_DATASET, lang };

  try {
    const { db } = await connectToDatabase();
    const bank = db.collection<Document & { _id: string }>('questions');

    if (mode === 'case') {
      if (typeof body.case_id !== 'string') return refuse(t('api.upload.badRequest'), 400);
      const stored = await bank.find({ ...base, case_id: body.case_id }).sort({ case_part: 1 }).toArray();
      const parts = await keepTeacherSafeQuestions(db, stored);
      // A case with a part held back for its formatting is not whole.
      return parts.length && parts.length === stored.length ? NextResponse.json({ success: true, questions: parts }) : refuse(t('api.paper.caseMissing'), 404);
    }

    // Only plain strings reach the query, never an operator object.
    const scopes = (Array.isArray(body.scopes) ? body.scopes : []).filter((scope): scope is { subject: string; topic: string } =>
      Boolean(scope) && typeof scope.subject === 'string' && typeof scope.topic === 'string');
    const subjects = (Array.isArray(body.subjects) ? body.subjects : []).filter((item): item is string => typeof item === 'string');
    if (typeof body.class_std !== 'string' || scopes.length > MAX_SCOPES || !(scopes.length || subjects.length)) return refuse(t('api.upload.badRequest'), 400);
    const match = {
      ...base, class_std: body.class_std,
      ...(scopes.length ? { $or: scopes.map(({ subject, topic }) => ({ subject, topic })) } : { subject: { $in: subjects } }),
    };
    const rows = await bank.find(match, { projection: { question_type: 1, marks: 1, difficulty: 1, case_id: 1, case_part: 1 } }).toArray() as unknown as MixRow[];
    const used = (Array.isArray(body.excludeIds) ? body.excludeIds : []).filter((id): id is string => typeof id === 'string');
    const units = freeMixUnits(groupMixUnits(rows), used);

    if (mode === 'counts') {
      const counts: Record<string, { type: string; marks: number; level: string; parts: number; available: number }> = {};
      for (const { type, marks, level, ids } of units) {
        const cell = { type, marks, level, parts: ids.length };
        counts[mixKey(cell)] = { ...cell, available: (counts[mixKey(cell)]?.available || 0) + 1 };
      }
      return NextResponse.json({ success: true, cells: Object.values(counts) });
    }
    const cells = mode === 'pick' ? readMixCells(body.cells, UPLOAD_TYPE_CODES) : null;
    // One question is a swap inside a paper, which stays possible.
    if (cells && cells.reduce((sum, cell) => sum + cell.count, 0) > 1 && limitReached(access.user, 'papers')) return refuse(t('api.access.paperLimit', { limit: access.user.limits.papers ?? 0 }), 403);
    if (!cells) return refuse(t('api.upload.badRequest'), 400);

    const questions: Document[] = [];
    const short: string[] = [];
    for (const cell of cells) {
      const waiting = shuffled(units.filter((unit) => mixKey({ ...unit, parts: cell.parts && unit.ids.length }) === mixKey(cell)));
      const chosen: Document[][] = [];
      // A question held back for its formatting is replaced by the next free one.
      while (chosen.length < cell.count && waiting.length) {
        const next: MixUnit[] = waiting.splice(0, cell.count - chosen.length);
        const safe = new Map((await keepTeacherSafeQuestions(db, await bank.find({ _id: { $in: next.flatMap((unit) => unit.ids) } }).toArray()))
          .map((question) => [question._id, question]));
        for (const unit of next) {
          const parts = unit.ids.map((id) => safe.get(id)).filter((part) => part !== undefined);
          if (parts.length === unit.ids.length) chosen.push(parts);
        }
      }
      if (chosen.length < cell.count) {
        short.push(t('api.paper.mixShort', { type: t(`upload.type.${cell.type}` as Parameters<typeof t>[0]), marks: cell.marks, level: cell.level, available: chosen.length, count: cell.count }));
      }
      questions.push(...chosen.flat());
    }
    // Never hand back a shorter paper than asked: say what is missing.
    if (short.length) return refuse(t('api.paper.mixShortfall', { details: short.join(', ') }), 422);
    if (questions.length > MAX_QUESTIONS) return refuse(t('api.paper.tooLarge'), 400);
    // One question is a swap inside a paper, not a new paper.
    if (cells.reduce((sum, cell) => sum + cell.count, 0) > 1) recordActivity(access.user, 'paper_generated', { class_std: body.class_std, subject: [...new Set([...scopes.map((scope) => scope.subject), ...subjects])].join(', '), count: questions.length, dataset: ARKE_ORIGINAL_DATASET });
    return NextResponse.json({ success: true, questions: questions.map((question) => ({ ...question, negative_marks: 0 })) });
  } catch (error) {
    console.error('Uploaded question selection error:', error);
    return refuse(t('api.paper.failed'), 500);
  }
}
