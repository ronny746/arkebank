import { delCache, delCachePattern } from '@/lib/cache';
import { NextResponse } from 'next/server';
import { connectToDatabase } from '@/lib/mongodb';
import { authorize, ownerQuery } from '@/lib/access';
import { claimOne } from '@/lib/access-quota';
import { recordActivity } from '@/lib/activity';
import { t } from '@/lib/i18n';
import { tenantDocumentQuery } from '@/lib/tenant';

export async function POST(req: Request) {
  try {
    const authUser = await authorize(req);
    if (!authUser) {
      return NextResponse.json(
        {
          success: false,
          error: 'Access Denied: Valid administrator authentication token is required.',
        },
        { status: 401 }
      );
    }

    const paper = await req.json();

    if (!paper || !paper.title || !Array.isArray(paper.questions) || paper.questions.length === 0) {
      return NextResponse.json(
        { success: false, error: 'Invalid paper data. Title and questions are required.' },
        { status: 400 }
      );
    }

    // The paper lists print these, an administrator's list included, so one
    // malformed paper must not be able to break somebody else's page.
    const printed = [paper.title, paper.class_std, paper.subject, paper.instituteName, paper.timeAllowed, paper.totalMarks, paper.totalQuestions, paper.dataset, paper.createdAt];
    if (printed.some((value) => typeof value === 'object' && value !== null)) {
      return NextResponse.json({ success: false, error: t('api.access.badRequest') }, { status: 400 });
    }

    // A string only: an object here would act as a query on other papers.
    const paperId = (typeof paper.id === 'string' && paper.id) || `paper_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    const nowIso = new Date().toISOString();

    // MongoDB's internal `_id` is immutable. Saved-paper documents can carry
    // it back from a read, so never include it in the replacement `$set`.
    // Who made it is decided below, never by the request.
    const { _id: _ignoredMongoId, createdBy: _ignoredOwner, ...paperFields } = paper;
    const paperDoc = {
      ...paperFields,
      id: paperId,
      tenantId: authUser.tenantId,
      updatedAt: nowIso,
      createdAt: paper.createdAt || nowIso,
    };

    const { db } = await connectToDatabase();
    const papersCol = db.collection('papers');

    // Only a new paper counts towards the month; saving it again does not.
    const ownPaper = { id: paperId, ...tenantDocumentQuery(authUser.tenantId), ...ownerQuery(authUser) };
    const isNew = !(await papersCol.findOne(ownPaper, { projection: { _id: 1 } }));
    const giveBack = isNew ? await claimOne(authUser, 'papers') : undefined;
    if (giveBack === null) return NextResponse.json({ success: false, error: t('api.access.paperLimit', { limit: authUser.limits.papers ?? 0 }) }, { status: 403 });

    await delCachePattern('papers:*');
    // Must match the key GET /api/paper/saved/[id] writes, or reopening the
    // paper within the cache TTL shows the pre-edit copy.
    await delCache(`paper:${authUser.tenantId}:id:${paperId}`);

    // The maker stays the maker: an administrator correcting a teacher's paper
    // must not take it out of that teacher's list.
    const saved = await papersCol.updateOne(
      ownPaper,
      { $set: paperDoc, ...(authUser.isAdmin ? { $setOnInsert: { createdBy: authUser.email } } : {}) },
      { upsert: true }
    ).catch(async (error: { code?: number }) => {
      if (error.code !== 11000) {
        await giveBack?.();
        throw error;
      }
      // The id is taken: by a second click on Save a moment ago, or by somebody else.
      const again = await papersCol.updateOne(ownPaper, { $set: paperDoc });
      return again.matchedCount ? again : null;
    });
    // Two saves of one new paper at once: both counted it, only one made it.
    if (!saved?.upsertedCount) await giveBack?.();
    if (!saved) return NextResponse.json({ success: false, error: t('api.access.notYourPaper') }, { status: 403 });
    recordActivity(authUser, 'paper_saved', { title: String(paper.title), class_std: paper.class_std, subject: paper.subject, count: paper.questions.length });

    return NextResponse.json({
      success: true,
      paperId,
      message: 'Paper saved successfully to database.',
      paper: paperDoc,
    });
  } catch (error: any) {
    console.error('Save Paper Error:', error);
    return NextResponse.json(
      { success: false, error: error.message || 'Failed to save question paper' },
      { status: 500 }
    );
  }
}
