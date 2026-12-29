import { NextResponse } from 'next/server';
import { connectToDatabase } from '@/lib/mongodb';
import { extractAndVerifyToken } from '@/lib/auth-token';
import { cached } from '@/lib/cache';
import { QUESTION_TYPE_OPTIONS, withQuestionType } from '@/lib/question-types';
import { ARKE_ORIGINAL_DATASET, UPLOAD_TYPE_CODES } from '@/lib/question-upload';
import { applyTenantDatasetScope, tenantHiddenDatasets } from '@/lib/tenant';

export async function GET(req: Request) {
  try {
    // 1. Strict Token Verification: Block unauthenticated access to taxonomy & counts
    const authUser = extractAndVerifyToken(req);
    if (!authUser) {
      return NextResponse.json(
        {
          success: false,
          error: 'Access Denied: Valid administrator authentication token is required.',
        },
        { status: 401 }
      );
    }

    const { searchParams } = new URL(req.url);
    const class_std = searchParams.get('class_std');
    const dataset = searchParams.get('dataset');
    const subject = searchParams.get('subject');
    const topic = searchParams.get('topic');
    const withQuestions = searchParams.get('withQuestions') === 'true';
    const formatScope = searchParams.get('format_scope');
    const lang = searchParams.get('lang');
    const scopes = searchParams.getAll('scope')
      .map((value) => {
        const separator = value.indexOf('::');
        return separator > 0 ? { subject: value.slice(0, separator), topic: value.slice(separator + 2) } : null;
      })
      .filter((scope): scope is { subject: string; topic: string } => Boolean(scope?.subject && scope?.topic));
    const scopeKey = scopes
      .map((scope) => `${scope.subject}::${scope.topic}`)
      .sort()
      .join('|') || 'none';

    // Visible datasets differ per portal, so the tenant is part of the cache key.
    const cacheKey = `filters:${authUser.tenantId}:${dataset || 'all'}:${class_std || 'all'}:${subject || 'all'}:${topic || 'all'}:${scopeKey}:${withQuestions}:${formatScope || 'standard'}:${lang || 'all'}`;

    // Cache filters response in Redis/in-memory for 15 minutes (900 seconds)
    const result = await cached(cacheKey, 900, async () => {
      const { db } = await connectToDatabase();
      const syllabusCol = db.collection('syllabus');
      const questionsCol = db.collection('questions');

      // 1. Paper Studio must not offer empty streams. The bank can show the
      // complete taxonomy, but generator choices must have usable records.
      const classQuestionScope: Record<string, unknown> = {};
      applyTenantDatasetScope(classQuestionScope, authUser.tenantId, dataset);
      if (lang && lang !== 'all') classQuestionScope.lang = lang;
      const dynamicClasses = (withQuestions
        ? await questionsCol.distinct('class_std', classQuestionScope)
        : await syllabusCol.distinct('class_std')).filter(Boolean);
      const standardPriority = ['Class 6', 'Class 7', 'Class 8', 'Class 9', 'Class 10', 'Class 11', 'Class 12', 'JM', 'JA', 'NEET', 'Competitive Exam'];
      // Foundation classes stay selectable before their first content batch is
      // ingested, so the data team does not need a UI deployment to activate
      // Class 6–8 content later.
      // The uploaded ARKE questions exist only for Class 6–8. Exam buckets stay
      // listed so a competitive paper is never switched to a school class.
      const offeredClasses = dataset === ARKE_ORIGINAL_DATASET
        ? standardPriority.filter((item) => !['Class 9', 'Class 10', 'Class 11', 'Class 12'].includes(item))
        : [...standardPriority, ...dynamicClasses];
      const sortedClasses = Array.from(new Set(offeredClasses)).sort((a, b) => {
        const idxA = standardPriority.indexOf(a);
        const idxB = standardPriority.indexOf(b);
        if (idxA !== -1 && idxB !== -1) return idxA - idxB;
        if (idxA !== -1) return -1;
        if (idxB !== -1) return 1;
        return a.localeCompare(b);
      });

      // 2. Fetch dynamic subjects
      const syllabusQuery: any = {};
      if (class_std && class_std !== 'all') {
        syllabusQuery.class_std = class_std;
      }
      const questionScope: Record<string, unknown> = {};
      applyTenantDatasetScope(questionScope, authUser.tenantId, dataset);
      // Competitive full/part tests cover Class 11 + 12 material. Their
      // dedicated JA/JM/NEET buckets are retained, but are not the only
      // source because many valid hard questions live in the class buckets.
      const competitiveSource = formatScope === 'assessment' && ['JA', 'JM', 'NEET', 'JEE Main', 'JEE Advanced', 'Competitive Exam'].includes(class_std || '');
      if (class_std && class_std !== 'all') questionScope.class_std = competitiveSource
        ? { $in: [...new Set([class_std, 'Class 11', 'Class 12'])] }
        : class_std;
      if (lang && lang !== 'all') questionScope.lang = lang;
      const dynamicSubjects = (withQuestions
        ? await questionsCol.distinct('subject', questionScope)
        : await syllabusCol.distinct('subject', syllabusQuery)
      ).filter(Boolean).sort();

      // Show only formats that genuinely exist for the active class + subject.
      // Pattern availability is assessment-level for competitive tests. A
      // Mathematics numerical question must not disappear because the active
      // chapter list happens to be showing another subject.
      const typeScope: Record<string, unknown> = { ...questionScope };
      if (formatScope !== 'assessment' && subject && subject !== 'all') typeScope.subject = subject;
      // Only existence matters here. Full counts took 15–28 s each on the
      // unfiltered bank (the True/False check regex-scans every question);
      // a findOne stops at the first match and returns in milliseconds.
      // On a timeout (1 s) the format is listed anyway: offering a format is
      // harmless, while blocking the whole taxonomy response is not. Strict
      // numerical detection can need ~12 s to find a first match bank-wide.
      // Uploaded questions use their own exact types; the dataset is small
      // enough to list them directly.
      const typeAvailability = dataset === ARKE_ORIGINAL_DATASET && formatScope !== 'assessment'
        ? (await questionsCol.distinct('question_type', typeScope, { maxTimeMS: 5000 }).catch(() => [...UPLOAD_TYPE_CODES])).sort((a, b) => UPLOAD_TYPE_CODES.indexOf(a) - UPLOAD_TYPE_CODES.indexOf(b)).map((id) => ({ id, exists: true }))
        : await Promise.all(
        QUESTION_TYPE_OPTIONS.filter((item) => item.id !== 'all').map(async (item) => ({
          id: item.id,
          exists: await questionsCol
            .findOne(withQuestionType(typeScope, item.id), { projection: { _id: 1 }, maxTimeMS: 1000 })
            .then(Boolean)
            .catch(() => true),
        })),
      );
      const questionTypes = ['all', ...typeAvailability.filter((item) => item.exists).map((item) => item.id)];

      // 3. Fetch dynamic topics/chapters and subtopics from precomputed syllabus
      let topics: string[] = [];
      let subTopics: string[] = [];
      let scopeSubTopics: Array<{ subject: string; topic: string; subTopics: string[] }> = [];

      if (class_std && class_std !== 'all' && subject && subject !== 'all') {
        const syllabusDoc = await syllabusCol.findOne({ class_std, subject });
        if (syllabusDoc && Array.isArray(syllabusDoc.chapters)) {
          topics = syllabusDoc.chapters.map((ch: any) => ch.topic_name).filter(Boolean).sort();

          if (topic && topic !== 'all') {
            const matchingChapter = syllabusDoc.chapters.find((ch: any) => ch.topic_name === topic);
            if (matchingChapter && Array.isArray(matchingChapter.sub_topics)) {
              subTopics = matchingChapter.sub_topics.map((st: any) => st.sub_topic_name).filter(Boolean).sort();
            }
            if (withQuestions) {
              // A chapter may exist in syllabus before its questions are
              // ingested. The picker only exposes sub-topics that are usable.
              subTopics = (await questionsCol.distinct('sub_topic', {
                ...questionScope,
                subject,
                topic,
              })).filter(Boolean).sort();
            }
          }
        }
      } else if (class_std && class_std !== 'all') {
        const docs = await syllabusCol.find({ class_std }).toArray();
        const topicSet = new Set<string>();
        docs.forEach((doc: any) => {
          if (doc.chapters) {
            doc.chapters.forEach((ch: any) => {
              if (ch.topic_name) topicSet.add(ch.topic_name);
            });
          }
        });
        topics = Array.from(topicSet).sort();
      } else if (subject && subject !== 'all') {
        const docs = await syllabusCol.find({ subject }).toArray();
        const topicSet = new Set<string>();
        docs.forEach((doc: any) => {
          if (doc.chapters) {
            doc.chapters.forEach((ch: any) => {
              if (ch.topic_name) topicSet.add(ch.topic_name);
            });
          }
        });
        topics = Array.from(topicSet).sort();
      }

      // Paper Studio asks for only usable chapters. Syllabus can contain chapters
      // before question ingestion, so remove those empty taxonomy entries here.
      if (withQuestions && class_std && class_std !== 'all' && subject && subject !== 'all') {
        const topicScope: Record<string, unknown> = { ...questionScope, subject };
        const questionTopics = await questionsCol.distinct('topic', topicScope);
        const usableTopics = new Set(questionTopics.filter(Boolean));
        // For a competitive assessment, obtain taxonomy directly from its
        // combined question source rather than a thin JA/JM/NEET syllabus doc.
        // Uploaded questions use the new NCERT chapter names, which the older
        // syllabus docs spell differently, so their own list is the taxonomy.
        topics = competitiveSource || dataset === ARKE_ORIGINAL_DATASET ? [...usableTopics].sort() : topics.filter((item) => usableTopics.has(item));
      }

      // Multi-chapter Paper Studio requests pass exact Subject → Chapter pairs.
      // Grouping in Mongo keeps same-named chapters from different subjects apart
      // and returns only sub-topics that actually have question records.
      if (withQuestions && scopes.length) {
        const rows = await questionsCol.aggregate([
          { $match: { ...questionScope, $or: scopes.map((scope) => ({ subject: scope.subject, topic: scope.topic })) } },
          { $group: { _id: { subject: '$subject', topic: '$topic' }, subTopics: { $addToSet: '$sub_topic' } } },
        ]).toArray();
        scopeSubTopics = rows
          .map((row: { _id?: { subject?: unknown; topic?: unknown }; subTopics?: unknown }) => ({
            subject: String(row._id?.subject || ''),
            topic: String(row._id?.topic || ''),
            subTopics: (Array.isArray(row.subTopics) ? row.subTopics : []).filter(Boolean).sort(),
          }))
          .filter((row) => row.subject && row.topic)
          .sort((a, b) => `${a.subject}::${a.topic}`.localeCompare(`${b.subject}::${b.topic}`));
      }

      // 4. Fetch distinct years (sorted descending)
      // A `$nin` filter on distinct would scan millions of rows, so take the
      // index-backed distinct and then drop years that exist only in datasets
      // this portal hides (one bounded, indexed check per year).
      const hiddenForYears = tenantHiddenDatasets(authUser.tenantId);
      const candidateYears = (await questionsCol.distinct('year')).filter((y: unknown) => typeof y === 'number' && y > 1990);
      const rawYears = hiddenForYears.length
        ? (await Promise.all(candidateYears.map(async (y: number) =>
            (await questionsCol.countDocuments({ year: y, dataset: { $nin: hiddenForYears } }, { limit: 1 })) ? y : null)))
            .filter((y): y is number => y !== null)
        : candidateYears;
      const validYears = rawYears
        .filter((y: any) => typeof y === 'number' && y > 1990)
        .sort((a: number, b: number) => b - a);

      // Dynamic total question count using fast metadata, minus datasets this
      // portal hides (an indexed count, far cheaper than a filtered full count).
      const hidden = tenantHiddenDatasets(authUser.tenantId);
      const totalQuestions = Math.max(0, (await questionsCol.estimatedDocumentCount())
        - (hidden.length ? await questionsCol.countDocuments({ dataset: { $in: hidden } }) : 0));

      return {
        classes: sortedClasses,
        subjects: dynamicSubjects,
        questionTypes,
        topics,
        subTopics,
        scopeSubTopics,
        years: validYears,
        totalQuestions,
        difficulties: [
          { value: 'all', label: 'All Difficulties' },
          { value: '0', label: 'Tier 0 - Easy' },
          { value: '1', label: 'Tier 1 - Easy' },
          { value: '2', label: 'Tier 2 - Moderate' },
          { value: '3', label: 'Tier 3 - Tough' },
          { value: '4', label: 'Tier 4 - Expert' },
        ],
      };
    });

    return NextResponse.json(result);
  } catch (error: any) {
    console.error('Taxonomy Filters API error:', error);
    return NextResponse.json(
      { success: false, error: error.message || 'Failed to fetch filters' },
      { status: 500 }
    );
  }
}
