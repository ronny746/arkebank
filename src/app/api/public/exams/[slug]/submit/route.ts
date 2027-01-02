import { NextResponse } from 'next/server';
import { connectToDatabase } from '@/lib/mongodb';
import { assessAttempt, calculateRank } from '@/lib/exam-results';
import { readAnswers, readSession, readViolations } from '@/lib/exam-session';
import type { QuestionItem } from '@/types/paper';
import { getTenantForRequest, tenantDocumentQuery } from '@/lib/tenant';

export async function POST(req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params; const body = await req.json().catch(() => null);
  const session = readSession(body);
  if (!session) return NextResponse.json({ success: false, error: 'Invalid or already submitted exam session.' }, { status: 401 });
  const { db } = await connectToDatabase(); const tenant = getTenantForRequest(req);
  const exam = await db.collection('exams').findOne({ slug, ...tenantDocumentQuery(tenant.id) }); const attempt = await db.collection('exam_attempts').findOne({ ...session, status: 'in_progress', ...tenantDocumentQuery(tenant.id) });
  if (!exam || !attempt || String(attempt.examId) !== String(exam.id)) return NextResponse.json({ success: false, error: 'Invalid or already submitted exam session.' }, { status: 401 });
  const answers = readAnswers(body.answers) || {};
  const { result, responseReview } = assessAttempt((exam.questions || []) as QuestionItem[], answers);
  const submittedAt = new Date().toISOString();
  await db.collection('exam_attempts').updateOne({ _id: attempt._id }, { $set: { answers, violations: readViolations(body.violations) || attempt.violations, submittedAt, updatedAt: submittedAt, status: body.autoSubmitted ? 'auto_submitted' : 'submitted', result } });
  const submittedAttempts = await db.collection('exam_attempts').find(
    { examId: String(exam.id), status: { $in: ['submitted', 'auto_submitted'] }, ...tenantDocumentQuery(tenant.id) },
    { projection: { 'result.score': 1 } },
  ).toArray();
  const ranking = calculateRank(result.score, submittedAttempts.map(item => Number(item.result?.score) || 0));
  // Result review is part of the student delivery contract. This remains true
  // for historic exams that were created before the result-visibility switch
  // existed (and may therefore have this field set to false or absent).
  return NextResponse.json({ success: true, result: { ...result, ...ranking, responseReview }, attempt: { student: attempt.student, startedAt: attempt.startedAt, submittedAt, status: body.autoSubmitted ? 'auto_submitted' : 'submitted' } });
}
