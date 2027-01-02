import { NextResponse } from 'next/server';
import { connectToDatabase } from '@/lib/mongodb';
import { authorize } from '@/lib/access';
import { limitReached } from '@/lib/access-rules';
import { recordActivity } from '@/lib/activity';
import { NO_CASE_PARTS, resolveQuestionNegativeMarks, withQuestionType } from '@/lib/question-types';
import { keepTeacherSafeQuestions } from '@/lib/question-quality';
import { applyTenantDatasetScope, tenantHiddenDatasets } from '@/lib/tenant';
import { ARKE_ORIGINAL_DATASET } from '@/lib/question-upload';
import { questionIdVariants } from '@/lib/question-ids';
import { allocateDifficultyTargets, DIFFICULTY_LEVELS, NEAREST_LEVELS, fillTargets, type DifficultyAvailability, type DifficultyLevel } from '@/lib/difficulty-split';
import { t } from '@/lib/i18n';
import { isUploadedQuestion } from '@/lib/uploaded-paper';
import { buildSubjectPlan, planSlices, planTotal, withoutPicked, type PlanFormat, type SubjectPlanEntry } from '@/lib/paper-plan';

// Upper bound for any single query, so a slow scope fails fast and clearly.
const QUERY_TIME_LIMIT_MS = 20000;
const MAX_SUBJECTS = 6;
const MAX_SCOPES = 400;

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

    // Said before the work, not after it: this paper could not be saved.
    if (limitReached(authUser, 'papers')) return NextResponse.json({ success: false, error: t('api.access.paperLimit', { limit: authUser.limits.papers ?? 0 }) }, { status: 403 });

    const body = await req.json();
    const {
      class_std: rawClassStd = 'all',
      dataset = 'all',
      subject: rawSubject = 'all',
      subjects = [],
      topics: rawTopics = [],
      scopes = [],
      totalQuestions = 25,
      difficultyDistribution = { easy: 30, medium: 50, hard: 20 },
      lang: rawLang = 'all',
      hasImageOnly = false,
      pyqOnly = false,
      questionType = 'all', // 'all' (mix) | 'mcq' | 'subjective' | 'numerical' | 'true_false'
      marksPerQuestion = 4,
      negativeMarks = 1,
      assessmentTarget = 'school',
      assessmentType = 'chapter',
      competitiveExam = '',
      enforceAssessmentRule = true,
    } = body;
    // Opt-in: a level that runs short is filled from the nearest level. Without
    // it the split is exact and a shortage is an error.
    const autoFill = body?.autoFill === true;
    // 'availability' answers "how many questions exist per level for this
    // scope?" without sampling, so Paper Studio can warn before generating.
    const availabilityOnly = body?.mode === 'availability';
    // Body values go straight into Mongo filters: accept only plain strings so
    // an object such as {"$regex": ...} cannot become a query operator.
    const asText = (value: unknown, fallback: string) => (typeof value === 'string' && value ? value : fallback);
    const class_std = asText(rawClassStd, 'all');
    const subject = asText(rawSubject, 'all');
    const lang = asText(rawLang, 'all');
    const exactScopesInput: unknown[] = Array.isArray(scopes) ? scopes : [];
    const topics: string[] = Array.isArray(rawTopics)
      ? rawTopics.filter((item: unknown): item is string => typeof item === 'string' && Boolean(item))
      : [];

    const competitive = assessmentTarget === 'competitive';
    const requestedSubjects = Array.isArray(subjects) && subjects.length
      ? subjects.filter((item: unknown): item is string => typeof item === 'string' && Boolean(item.trim()))
      : (subject && subject !== 'all' ? [subject] : []);
    // PCM is preselected for JEE Advanced in the blueprint, but a faculty
    // member may deliberately tailor the bank paper to a subset. Respect the
    // submitted subject scope instead of restoring deselected subjects.
    const officialFullSyllabusSubjects = competitiveExam === 'NEET'
      ? ['Physics', 'Chemistry', 'Biology']
      : ['Physics', 'Chemistry', 'Mathematics'];
    // Official full-syllabus JEE Main/NEET papers have a fixed subject scope.
    // JEE Advanced intentionally remains teacher-configurable.
    const subjectList = competitive && assessmentType === 'full' && enforceAssessmentRule && competitiveExam !== 'JEE Advanced'
      ? officialFullSyllabusSubjects
      : requestedSubjects;
    // Competitive full/part papers follow the official per-subject plan;
    // school papers and chapter tests honour the teacher's own count (a CBSE
    // "Full syllabus · 35 questions" paper must deliver 35, not a fixed 50).
    const requestedTotal = Math.max(1, Math.min(180, parseInt(String(totalQuestions), 10) || 25));
    // Questions already in the paper: never sampled again, and counted towards
    // the subject plan, so paper plus top-up is exactly the chosen size.
    const inPaper = (Array.isArray(body.inPaper) ? body.inPaper as unknown[] : []).slice(0, 400)
      .filter((item): item is { id: string; subject: string; format: string } => Boolean(item) && typeof (item as { id?: unknown }).id === 'string' && typeof (item as { subject?: unknown }).subject === 'string')
      .map((item) => ({ id: item.id, subject: item.subject, format: (item.format === 'numerical' ? 'numerical' : 'mcq') as PlanFormat }));
    const fullPlan = buildSubjectPlan({
      competitive: competitive && enforceAssessmentRule,
      competitiveExam,
      assessmentType,
      subjects: subjectList.length ? subjectList : (subject !== 'all' ? [subject] : []),
      total: requestedTotal + inPaper.length,
      questionType,
    });
    const plan = inPaper.length ? withoutPicked(fullPlan, inPaper, requestedTotal) : fullPlan;
    // No subject chosen at all: one pooled slice over the whole scope.
    // Zero-count entries (more subjects than questions) are dropped: they add
    // work and a count with limit 0 is rejected by MongoDB.
    const effectivePlan: SubjectPlanEntry[] = (plan.length ? plan : [{ subject: '', count: requestedTotal }]).filter((entry) => entry.count > 0);
    // Every slice fans out into several parallel queries, so the request is
    // bounded: real papers have at most a handful of subjects and 180 questions.
    if (subjectList.length > MAX_SUBJECTS || exactScopesInput.length > MAX_SCOPES || planTotal(effectivePlan) > 180) {
      return NextResponse.json({ success: false, error: t('api.paper.tooLarge') }, { status: 400 });
    }
    const totalCount = planTotal(effectivePlan);

    // Calculate count per difficulty
    const percentage = (value: unknown, fallback: number) => {
      const parsed = Number(value);
      return Number.isFinite(parsed) && parsed >= 0 && parsed <= 100 ? Math.floor(parsed) : fallback;
    };
    // Do not use `value || fallback` here: 0% is an intentional selection.
    const easyPct = percentage(difficultyDistribution?.easy, 30);
    const medPct = percentage(difficultyDistribution?.medium, 50);
    const hardPct = percentage(difficultyDistribution?.hard, 20);
    const sumPct = easyPct + medPct + hardPct;
    if (sumPct !== 100) {
      return NextResponse.json({ success: false, error: `Difficulty split must total exactly 100% (received ${sumPct}%).` }, { status: 400 });
    }

    // Filters shared by every subject slice.
    const baseMatch: Record<string, any> = {};
    const inPaperIds = questionIdVariants(inPaper.map((question) => question.id));
    if (inPaperIds.length) baseMatch._id = { $nin: inPaperIds };
    // Tenant comes from the verified token: ARKE never samples TestlyPro.
    // Uploaded questions carry school marks and no penalty, which would break
    // the +4 / −1 scoring of a JEE or NEET paper.
    applyTenantDatasetScope(baseMatch, authUser, dataset, competitive ? [ARKE_ORIGINAL_DATASET] : []);

    if (class_std && class_std !== 'all') {
      const competitiveSource = competitive && ['JEE Main', 'JEE Advanced', 'NEET'].includes(competitiveExam);
      baseMatch.class_std = competitiveSource
        ? { $in: [...new Set([class_std, 'Class 11', 'Class 12'])] }
        : class_std;
    }
    // Only uploaded questions have cases. Where they cannot appear the extra
    // condition would only stop Mongo from counting inside its index.
    const mayHaveCases = !competitive && ['all', ARKE_ORIGINAL_DATASET].includes(dataset) && !tenantHiddenDatasets(authUser).includes(ARKE_ORIGINAL_DATASET);
    if (mayHaveCases) Object.assign(baseMatch, NO_CASE_PARTS);
    const exactScopes = exactScopesInput.filter((scope: unknown): scope is { subject: string; topic: string } =>
        Boolean(scope) && typeof (scope as { subject?: unknown }).subject === 'string' && typeof (scope as { topic?: unknown }).topic === 'string',
      );
    // A selected chapter is an explicit teacher instruction. Only fall back to
    // the selected subject pool when no chapter/topic scope was selected.
    if (!exactScopes.length && topics.length > 0) {
      baseMatch.topic = { $in: topics };
    }
    if (lang && lang !== 'all') {
      baseMatch.lang = lang;
    }
    if (hasImageOnly) {
      baseMatch.$or = [
        { question_image: { $ne: '' } },
        { solution_image: { $ne: '' } },
      ];
    }
    if (pyqOnly) {
      baseMatch.year = { $gt: 1990 };
    }

    // One slice per subject × format (e.g. JEE Main Physics MCQ 20, Physics
    // numerical 5). Each slice gets its own Easy/Moderate/Tough split, so the
    // difficulty mix holds inside every subject, not just across the paper.
    type Slice = { subject: string; format: string; count: number; sectioned: boolean; match: Record<string, unknown>; targets: Record<DifficultyLevel, number> };
    const slices: Slice[] = effectivePlan.flatMap((entry) => {
      const subjectScopes = entry.subject ? exactScopes.filter((scope) => scope.subject === entry.subject) : exactScopes;
      return planSlices(entry, questionType).map(({ format, count }) => {
        let match: Record<string, unknown> = { ...baseMatch };
        if (entry.subject) match.subject = entry.subject;
        match = withQuestionType(match, format);
        // A subject with no chapter picked (e.g. Biology in a NEET part test
        // where only P/C chapters were ticked) samples from the whole subject.
        if (subjectScopes.length) {
          match.$and = [
            ...(Array.isArray(match.$and) ? match.$and : []),
            { $or: subjectScopes.map((scope) => ({ subject: scope.subject, topic: scope.topic })) },
          ];
        }
        const [easy, medium, hard] = allocateDifficultyTargets(count, [easyPct, medPct, hardPct]);
        return { subject: entry.subject, format, count, sectioned: Boolean(entry.formats), match, targets: { easy, medium, hard } };
      });
    });

    const { db } = await connectToDatabase();
    const questionsCol = db.collection('questions');

    // Single source of truth for which stored tiers make up each level, shared
    // by sampling and availability counts. Counts are an upper bound: sampling
    // also drops the rare record with unsafe formatting (~0.1% in production).
    // Standard/Advanced papers may use Tier 3–4; JEE Main and NEET deliberately
    // stop at Tier 3 (no Expert tier).
    const toughTiers = competitive && ['JEE Main', 'NEET'].includes(competitiveExam)
      ? ['3', 3]
      : ['3', '4', 3, 4];
    // PYQ papers use the simpler teacher-facing mapping (PYQ rows only carry
    // Tiers 0–2): Tier 0 = Easy, Tier 1 = Medium, Tier 2 = Hard. Standard papers
    // keep the broader Easy (0–1) / Moderate (2) / Tough (3–4) bands.
    const levelTiers: Record<DifficultyLevel, unknown[]> = pyqOnly
      ? { easy: ['0', 0], medium: ['1', 1], hard: ['2', 2] }
      : { easy: ['0', '1', 0, 1], medium: ['2', 2], hard: toughTiers };

    // Per slice and level. Each count is capped at the slice size: anything
    // above it is "enough", and a bounded count stays cheap on huge scopes.
    // Totals per level feed the "Adjust split" panel; slice rows say exactly
    // which subject/format is short.
    // Auto-fill may also use a sibling format's spare questions, so there "enough"
    // means enough for the whole subject.
    const countLimit = (slice: Slice) => (autoFill
      ? slices.filter((other) => other.subject === slice.subject).reduce((sum, other) => sum + other.count, 0)
      : slice.count);
    const countAvailability = async (): Promise<DifficultyAvailability & { slices: Array<{ subject: string; format: string; level: DifficultyLevel; needed: number; available: number }> }> => {
      const rows = await Promise.all(slices.flatMap((slice) => DIFFICULTY_LEVELS.map(async (level) => ({
        subject: slice.subject,
        format: slice.format,
        level,
        needed: slice.targets[level],
        available: await questionsCol.countDocuments({ ...slice.match, difficulty: { $in: levelTiers[level] } }, { limit: countLimit(slice), maxTimeMS: QUERY_TIME_LIMIT_MS }),
      }))));
      const levels = Object.fromEntries(DIFFICULTY_LEVELS.map((level) => {
        const levelRows = rows.filter((row) => row.level === level);
        return [level, {
          needed: levelRows.reduce((sum, row) => sum + row.needed, 0),
          available: levelRows.reduce((sum, row) => sum + row.available, 0),
        }];
      })) as DifficultyAvailability['levels'];
      if (!autoFill) return { requested: totalCount, levels, slices: rows };

      // Filled per subject, as sampling does: one subject's spare questions must
      // not hide another subject's gap, but its formats stand in for each other.
      let missing = 0;
      const filled = [...new Set(slices.map((slice) => slice.subject))].map((name) => {
        const perLevel = (key: 'needed' | 'available') => Object.fromEntries(DIFFICULTY_LEVELS.map((level) => [level,
          rows.filter((row) => row.subject === name && row.level === level).reduce((sum, row) => sum + row[key], 0)])) as Record<DifficultyLevel, number>;
        const targets = perLevel('needed');
        const available = perLevel('available');
        const total = (counts: Record<DifficultyLevel, number>) => DIFFICULTY_LEVELS.reduce((sum, level) => sum + counts[level], 0);
        missing += Math.max(0, total(targets) - total(available));
        return fillTargets(targets, available);
      });
      for (const level of DIFFICULTY_LEVELS) {
        levels[level].planned = levels[level].needed;
        levels[level].needed = filled.reduce((sum, targets) => sum + targets[level], 0);
      }
      return { requested: totalCount, levels, slices: rows, missing };
    };

    if (availabilityOnly) {
      return NextResponse.json({ success: true, availability: await countAvailability(), plan: effectivePlan });
    }

    // Sampling helper using MongoDB aggregation $sample
    const sampleTier = async (match: Record<string, unknown>, diffCondition: unknown, count: number) => {
      if (count <= 0) return [];
      const tierMatch: Record<string, unknown> = { ...match, difficulty: diffCondition };
      // Teacher-safe filtering happens after retrieval. Sampling only exactly
      // `count` records could therefore return 74/75 even when the database
      // contains more valid questions. Sample a bounded surplus and retry a
      // couple of times before reporting a genuine availability shortage.
      const safe: any[] = [];
      const seen = new Set<string>();
      for (let attempt = 0; attempt < 3 && safe.length < count; attempt += 1) {
        const needed = count - safe.length;
        if (seen.size) {
          // String + ObjectId forms, so retries skip rows already picked, on top
          // of the paper's own questions that a top-up excludes.
          const excluded = (match._id as { $nin?: unknown[] } | undefined)?.$nin || [];
          tierMatch._id = { $nin: [...excluded, ...questionIdVariants([...seen])] };
        }
        const size = Math.min(240, Math.max(needed * 3, 20));
        const pipeline = [
          { $match: tierMatch },
          { $sample: { size } },
        ];
        const sampled = await questionsCol.aggregate(pipeline, { maxTimeMS: QUERY_TIME_LIMIT_MS }).toArray();
        const safeSample = await keepTeacherSafeQuestions(db, sampled);
        safeSample.forEach((doc) => {
          const id = String(doc._id || doc.id);
          if (!seen.has(id) && safe.length < count) {
            seen.add(id);
            safe.push(doc);
          }
        });
        // Fewer than asked means that was everything: another try scans the same
        // rows for nothing (seconds each for Mathematics numericals).
        if (sampled.length < size) break;
      }
      return safe;
    };

    // Slices and levels never overlap (different subject, format or tier), so
    // everything is sampled in parallel and appended in plan order:
    // subject → format → Easy → Moderate → Tough.
    const sliceDocs = await Promise.all(slices.map((slice) =>
      Promise.all(DIFFICULTY_LEVELS.map((level) => sampleTier(slice.match, { $in: levelTiers[level] }, slice.targets[level])))));
    // Fixed format sections (JEE Main 20 MCQ + 5 numerical) can be short in a
    // level, e.g. Core EN/HI has no Tough Mathematics numerical. Fill such a
    // gap from a sibling format of the SAME subject and SAME level: subject
    // quota and difficulty split stay exact, only the format split shifts,
    // and the teacher is told. With auto-fill, other levels come after that.
    const formatSwaps: string[] = [];
    for (let index = 0; index < slices.length; index += 1) {
      const slice = slices[index];
      const siblings = slices.map((other, otherIndex) => ({ other, otherIndex }))
        .filter(({ other, otherIndex }) => otherIndex !== index && other.subject === slice.subject);
      if (!siblings.length && !autoFill) continue;
      for (let levelIndex = 0; levelIndex < DIFFICULTY_LEVELS.length; levelIndex += 1) {
        const level = DIFFICULTY_LEVELS[levelIndex];
        let missing = slice.targets[level] - sliceDocs[index][levelIndex].length;
        const sameLevel = siblings.map((sibling) => ({ ...sibling, from: level }));
        const sources = autoFill
          ? [
            ...sameLevel,
            ...NEAREST_LEVELS[level].flatMap((from) => [{ other: slice, otherIndex: index, from }, ...siblings.map((sibling) => ({ ...sibling, from }))]),
          ]
          : sameLevel;
        for (const { other, otherIndex, from } of sources) {
          if (missing <= 0) break;
          const taken = new Set(sliceDocs.flat(2).map((doc) => String(doc._id || doc.id)));
          const extra = await sampleTier({ ...other.match, _id: { $nin: [...inPaperIds, ...questionIdVariants([...taken])] } }, { $in: levelTiers[from] }, missing);
          sliceDocs[otherIndex][DIFFICULTY_LEVELS.indexOf(from)].push(...extra);
          if (extra.length && otherIndex !== index) formatSwaps.push(t('api.paper.formatSwap', { subject: slice.subject, count: extra.length, from: slice.format, to: other.format, level: t(`paper.difficulty.label.${level}`), toLevel: t(`paper.difficulty.label.${from}`) }));
          missing -= extra.length;
        }
      }
    }

    const collectedIds = new Set<string>();
    const allQuestions: any[] = [];
    sliceDocs.forEach((levelDocs, sliceIndex) => {
      const slice = slices[sliceIndex];
      for (const docs of levelDocs) {
        docs.forEach((doc) => {
          const idStr = String(doc._id || doc.id);
          if (!collectedIds.has(idStr)) {
            collectedIds.add(idStr);
            // Pattern papers print as Section A (MCQ) / Section B (numerical)
            // per subject. A gap filled from the MCQ slice lands in Section A.
            allQuestions.push(slice?.sectioned ? { ...doc, section: slice.format === 'numerical' ? 'B' : 'A' } : doc);
          }
        });
      }
    });

    // Without auto-fill a missing difficulty is never backfilled, and we never hand
    // back fewer questions than asked: the teacher is told exactly which
    // subject/level is short so Paper Studio can offer a split that fits.
    const deficit = totalCount - allQuestions.length;
    if (deficit > 0) {
      // If the count itself fails (e.g. maxTimeMS), still return the 422 with a
      // generic shortfall rather than turning it into a 500.
      const availability = await countAvailability().catch(() => null);
      const details = !availability ? '' : availability.slices
        .filter((row) => row.available < row.needed)
        .map((row) => t('api.paper.shortfallLevel', {
          label: [row.subject, row.format !== 'all' && slices.some((slice) => slice.subject === row.subject && slice.format !== row.format) ? row.format : '', t(`paper.difficulty.label.${row.level}`)].filter(Boolean).join(' '),
          available: row.available,
          needed: row.needed,
        }))
        .join(', ');
      return NextResponse.json({
        success: false,
        // With auto-fill every level was already tried, so a new split cannot help.
        error: autoFill
          ? t('paper.difficulty.notEnoughTotal', { available: allQuestions.length, requested: totalCount })
          : t('api.paper.shortfall', { details: details || `${allQuestions.length}/${totalCount}` }),
        available: allQuestions.length,
        requested: totalCount,
        ...(availability ? { availability } : {}),
      }, { status: 422 });
    }

    // Format questions with default marks and numbering
    const formattedQuestions = allQuestions.map((q, idx) => ({
      ...q,
      orderIndex: idx + 1,
      marks: (isUploadedQuestion(q) && Number(q.marks)) || Number(marksPerQuestion) || 4,
      negative_marks: resolveQuestionNegativeMarks(q, negativeMarks),
    }));

    recordActivity(authUser, 'paper_generated', { class_std: competitive ? competitiveExam : class_std, subject: effectivePlan.map((entry) => entry.subject).filter(Boolean).join(', '), count: formattedQuestions.length, dataset: asText(dataset, 'all') });
    return NextResponse.json({
      success: true,
      totalGenerated: formattedQuestions.length,
      requestedCount: totalCount,
      available: formattedQuestions.length,
      plan: effectivePlan,
      ...(formatSwaps.length ? { warning: formatSwaps.join(' ') } : {}),
      questions: formattedQuestions,
    });
  } catch (error: any) {
    // A query that hits the time limit (e.g. a format filter that cannot use
    // an index over a full syllabus) returns a clear, retryable message
    // instead of a 500 that leaves Paper Studio in a broken state.
    if (error?.code === 50 || error?.codeName === 'MaxTimeMSExpired') {
      return NextResponse.json({ success: false, error: t('api.paper.timeout') }, { status: 503 });
    }
    console.error('Paper Generation Error:', error);
    // Raw driver/Mongo messages stay in the server log, not in the response.
    return NextResponse.json(
      { success: false, error: t('api.paper.failed') },
      { status: 500 }
    );
  }
}
