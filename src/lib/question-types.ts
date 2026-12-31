export const QUESTION_TYPE_OPTIONS = [
  { id: 'all', label: '🔀 Mix All Types', shortLabel: 'All', title: 'Use every available question format' },
  { id: 'mcq', label: '🔘 MCQ Only', shortLabel: 'MCQs', title: 'Multiple-choice questions' },
  { id: 'subjective', label: '✍️ Subjective / Theory', shortLabel: 'Subjective', title: 'Descriptive and theory questions' },
  { id: 'numerical', label: '🔢 Numerical / Integer', shortLabel: 'Numerical', title: 'Numerical and integer-answer questions' },
  { id: 'true_false', label: '⚖️ True / False', shortLabel: 'True/False', title: 'True-or-false statements' },
] as const;

/**
 * Types that only uploaded Class 6-12 questions have. `mcq` is missing because
 * every bank uses it. A unit test keeps this list equal to the upload format.
 */
export const UPLOADED_ONLY_TYPES = ['msq', 'tf', 'fib', 'mat', 'ar', 'vsa', 'sa', 'la', 'case', 'pic', 'err', 'puz', 'num', 'ord', 'sort', 'lab', 'draw', 'act'] as const;
export type UploadedOnlyType = (typeof UPLOADED_ONLY_TYPES)[number];
export const isUploadedOnlyType = (value: unknown): value is UploadedOnlyType => (UPLOADED_ONLY_TYPES as readonly unknown[]).includes(value);
/** Parts of a case are picked together, so random sampling must skip them. */
export const NO_CASE_PARTS = { question_type: { $ne: 'case' } };

export type QuestionType = (typeof QUESTION_TYPE_OPTIONS)[number]['id'] | UploadedOnlyType;

type QuestionForScoring = {
  question?: unknown;
  options?: Array<{ text?: unknown; image?: unknown }>;
  correct_answer?: unknown;
  correct_option?: unknown;
  dataset?: unknown;
};

/** True/false and descriptive responses must never receive an MCQ penalty. */
export function resolveQuestionNegativeMarks(question: QuestionForScoring, requestedNegativeMarks: unknown): number {
  // The upload format gives marks per question and never a penalty.
  if (question.dataset === 'arke_original') return 0;
  const choices = Array.isArray(question.options) ? question.options : [];
  const optionText = choices.map((option) => String(option?.text ?? '').trim().toLowerCase()).filter(Boolean);
  const hasOptions = choices.some((option) => Boolean(String(option?.text ?? '').trim() || String(option?.image ?? '').trim()));
  const isTrueFalse = /true\s*(?:or|\/)\s*false|सत्य\s*(?:या|\/)\s*असत्य/i.test(String(question.question ?? ''))
    || (optionText.length > 0 && optionText.every((value) => ['true', 'false', 'सत्य', 'असत्य'].includes(value)));
  const isSubjective = !hasOptions && !String(question.correct_answer ?? '').trim() && !String(question.correct_option ?? '').trim();
  if (isTrueFalse || isSubjective) return 0;
  const parsed = Number(requestedNegativeMarks);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

/**
 * The marks and penalty shared by every question of a paper, or null when they
 * differ. Missing values default as on the printed badge: 4 marks, 1 deducted.
 */
export function paperMarking(questions: { marks?: unknown; negative_marks?: unknown }[]): { marks: number | null; penalty: number | null } {
  const shared = (values: number[]) => (new Set(values).size === 1 ? values[0] : null);
  return {
    marks: shared(questions.map((question) => Number(question.marks) || 4)),
    penalty: shared(questions.map((question) => {
      const penalty = Number(question.negative_marks);
      return Number.isFinite(penalty) ? Math.max(0, penalty) : 1;
    })),
  };
}

/** A single source of truth for question-type availability and filtering. */
// A choice "has content" when it carries text OR an image. Image-option MCQs
// often have a blank first option text (and sometimes a blank first image,
// with images on B-D), so checking only option A misclassified them as
// numericals.
const OPTION_WITH_CONTENT = { $elemMatch: { $or: [{ text: { $nin: ['', null] } }, { image: { $nin: ['', null] } }] } };
// Integer/decimal answers as stored by the numerical banks ("3", "1.0", "$5$").
export const NUMERIC_ANSWER_PATTERN = '^\\s*\\$?\\s*-?\\d+(\\.\\d+)?\\s*\\$?\\s*$';

export function getQuestionTypeMatch(questionType: QuestionType | string | null | undefined): Record<string, unknown> {
  if (isUploadedOnlyType(questionType)) return { question_type: questionType };
  // Uploaded types such as True/False carry options but are not MCQs.
  if (questionType === 'mcq') return { options: OPTION_WITH_CONTENT, question_type: { $nin: [...UPLOADED_ONLY_TYPES] } };

  if (questionType === 'subjective') {
    return {
      $and: [
        { options: { $not: OPTION_WITH_CONTENT } },
        { $or: [{ correct_answer: { $exists: false } }, { correct_answer: '' }] },
      ],
    };
  }

  if (questionType === 'numerical') {
    // A true integer-answer question: no choice content at all, no option
    // letter as the key, and a number as the answer.
    return {
      $and: [
        { options: { $not: OPTION_WITH_CONTENT } },
        { $or: [{ correct_option: { $exists: false } }, { correct_option: { $in: [null, ''] } }] },
        { correct_answer: { $regex: NUMERIC_ANSWER_PATTERN } },
        // An uploaded blank can also have a number as its answer.
        { question_type: { $nin: UPLOADED_ONLY_TYPES.filter((type) => type !== 'num') } },
      ],
    };
  }

  if (questionType === 'true_false') {
    return {
      $or: [
        { question: { $regex: 'true or false|सत्य या असत्य|सत्य/असत्य', $options: 'i' } },
        { 'options.0.text': { $regex: '^true$|^false$|^सत्य$|^असत्य$', $options: 'i' } },
      ],
    };
  }

  return {};
}

export function withQuestionType<T extends Record<string, unknown>>(baseMatch: T, questionType: QuestionType | string | null | undefined): T & Record<string, unknown> {
  const typeMatch = getQuestionTypeMatch(questionType);
  return Object.keys(typeMatch).length ? { ...baseMatch, $and: [...(Array.isArray(baseMatch.$and) ? baseMatch.$and : []), typeMatch] } : baseMatch;
}
