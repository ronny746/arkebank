// Single source of truth for "how many questions of which subject (and, for
// JEE Main, which format)" a bank paper must contain. The generation API uses
// it to sample each subject separately (so a NEET paper really is 45/45/90),
// and Paper Studio uses the same function to describe the plan.

export type PlanFormat = 'mcq' | 'numerical';

export type SubjectPlanEntry = {
  subject: string;
  count: number;
  /** Fixed format split inside the subject (JEE Main: 20 MCQ + 5 numerical). */
  formats?: Partial<Record<PlanFormat, number>>;
};

export type PlanInput = {
  competitive: boolean;
  competitiveExam?: string;
  assessmentType: string;
  subjects: string[];
  /** Total for school papers and competitive chapter tests. */
  total: number;
  questionType: string;
};

// Official subject order on competitive papers.
const EXAM_ORDER: Record<string, string[]> = {
  NEET: ['Physics', 'Chemistry', 'Biology'],
  'JEE Main': ['Physics', 'Chemistry', 'Mathematics'],
  'JEE Advanced': ['Physics', 'Chemistry', 'Mathematics'],
};

function competitiveSubjectCount(exam: string, subject: string): number {
  if (exam === 'NEET') return subject === 'Biology' ? 90 : 45;
  if (exam === 'JEE Advanced') return 18;
  return 25; // JEE Main
}

/** Splits `total` across `parts` as evenly as possible (earlier parts get the remainder). */
export function splitEvenly(total: number, parts: number): number[] {
  if (parts <= 0) return [];
  const base = Math.floor(total / parts);
  return Array.from({ length: parts }, (_, index) => base + (index < total % parts ? 1 : 0));
}

export function buildSubjectPlan(input: PlanInput): SubjectPlanEntry[] {
  const unique = [...new Set(input.subjects.filter((subject) => typeof subject === 'string' && subject.trim()))];
  const exam = input.competitiveExam || '';
  const multiSubjectTest = input.assessmentType === 'part' || input.assessmentType === 'full';

  // hasOwn: a value such as "constructor" must not match a prototype key.
  if (input.competitive && multiSubjectTest && unique.length > 0 && Object.hasOwn(EXAM_ORDER, exam)) {
    const order = EXAM_ORDER[exam];
    const ordered = [...unique].sort((a, b) => (order.indexOf(a) + 1 || 99) - (order.indexOf(b) + 1 || 99));
    return ordered.map((subject) => {
      const count = competitiveSubjectCount(exam, subject);
      // JEE Main sections: 20 MCQ + 5 numerical per subject when the teacher
      // keeps "Mix All Types"; an explicit single format overrides it.
      const formats = exam === 'JEE Main' && input.questionType === 'all' && count === 25
        ? { mcq: 20, numerical: 5 }
        : undefined;
      return { subject, count, ...(formats ? { formats } : {}) };
    });
  }

  if (unique.length <= 1) {
    return unique.length ? [{ subject: unique[0], count: input.total }] : [];
  }
  // School multi-subject papers share the teacher's total evenly.
  return splitEvenly(input.total, unique.length).map((count, index) => ({ subject: unique[index], count }));
}

export function planTotal(plan: SubjectPlanEntry[]): number {
  return plan.reduce((sum, entry) => sum + entry.count, 0);
}

/** Format slices inside one subject: either the fixed split or one slice of the chosen type. */
export function planSlices(entry: SubjectPlanEntry, questionType: string): Array<{ format: string; count: number }> {
  if (entry.formats) {
    return (Object.entries(entry.formats) as Array<[PlanFormat, number]>)
      .filter(([, count]) => count > 0)
      .map(([format, count]) => ({ format, count }));
  }
  return [{ format: questionType || 'all', count: entry.count }];
}

/**
 * Takes the questions already in the paper out of the plan, so a top-up gives
 * each subject (and section) only what it still needs and the paper ends at
 * exactly the chosen size. `remaining` is how many questions may still be added.
 */
export function withoutPicked(plan: SubjectPlanEntry[], picked: Array<{ subject: string; format: PlanFormat }>, remaining: number): SubjectPlanEntry[] {
  const left = plan.map((entry) => {
    const own = picked.filter((question) => question.subject === entry.subject);
    if (!entry.formats) return { ...entry, count: Math.max(0, entry.count - own.length) };
    const formats = Object.fromEntries(Object.entries(entry.formats).map(([format, count]) => [format, Math.max(0, count - own.filter((question) => question.format === format).length)]));
    return { ...entry, formats, count: Object.values(formats).reduce((sum, count) => sum + count, 0) };
  });
  // More picked than one subject's share: the others give up a place.
  for (let extra = planTotal(left) - remaining; extra > 0; extra -= 1) {
    const largest = left.reduce((best, entry) => (entry.count > best.count ? entry : best));
    largest.count -= 1;
    if (largest.formats) {
      const format = (largest.formats.mcq || 0) >= (largest.formats.numerical || 0) ? 'mcq' : 'numerical';
      largest.formats = { ...largest.formats, [format]: (largest.formats[format] || 0) - 1 };
    }
  }
  return left;
}
