import type { Db } from 'mongodb';
import { isUploadedQuestion } from '@/lib/uploaded-paper';

type QuestionLike = {
  _id?: unknown;
  id?: unknown;
  question?: unknown;
  solution?: unknown;
  correct_answer?: unknown;
  passage?: unknown;
  dataset?: unknown;
  options?: Array<{ text?: unknown }>;
};

const htmlTagPattern = /<\/?(?:p|div|span|img|script|style|table|tr|td|iframe|html|body|svg)\b/i;
const rawLatexPattern = /\\(?:begin|end|left|right|frac|sqrt|text|mathrm|mathbf|omega|alpha|beta|gamma)\b/;
const mathDelimiterPattern = /\$\$[\s\S]*?\$\$|\$[^$\n\r]+\$|\\\([\s\S]*?\\\)|\\\[[\s\S]*?\\\]/;

/**
 * Uploaded questions may hold a data table, always as bare tags. MathRenderer
 * prints exactly those tags and escapes the rest, so they are not a problem.
 */
const withoutBareTables = (value: string) => value.replace(/<\/?(?:table|tr|td)>/gi, '');

function decoded(value: unknown) {
  return String(value || '')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&amp;/gi, '&')
    .trim();
}

/**
 * Imports sometimes wrap otherwise valid question copy in presentational tags
 * such as <p> and <div>. Faculty cards render through MathRenderer, so retain
 * only text/LaTeX here and never pass imported markup to the browser.
 */
function importedMarkupToText(value: unknown, tablesAllowed = false): string {
  const source = String(value ?? '');
  if (!htmlTagPattern.test(tablesAllowed ? withoutBareTables(source) : source)) return source;

  return source
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(tablesAllowed ? /<\/(?:p|div|li|h[1-6])\s*>/gi : /<\/(?:p|div|li|tr|h[1-6])\s*>/gi, '\n')
    .replace(tablesAllowed ? /<(?!\/?(?:table|tr|td)>)[^>]*>/gi : /<[^>]*>/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function normalizeImportedQuestion<T extends QuestionLike>(question: T): T {
  const tables = isUploadedQuestion(question);
  return {
    ...question,
    question: importedMarkupToText(question.question, tables),
    solution: importedMarkupToText(question.solution, tables),
    correct_answer: importedMarkupToText(question.correct_answer, tables),
    ...(question.passage ? { passage: importedMarkupToText(question.passage, tables) } : {}),
    options: question.options?.map((option) => ({
      ...option,
      text: importedMarkupToText(option?.text, tables),
    })),
  } as T;
}

/**
 * Database imports can contain source HTML or undelimited LaTex. Those records
 * cannot be reviewed safely by a teacher, so keep them out of faculty views
 * until an administrator corrects their source formatting.
 */
export function getTeacherVisibleQuestionIssue(question: QuestionLike): string | null {
  const fields: Array<[string, string]> = [
    ['question', decoded(question.question)],
    ['solution', decoded(question.solution)],
    ['passage', decoded(question.passage)],
    ...(question.options || []).map((option, index) => [`option ${index + 1}`, decoded(option?.text)] as [string, string]),
  ];

  for (const [field, text] of fields) {
    const value = isUploadedQuestion(question) ? withoutBareTables(text) : text;
    if (!value) continue;
    if (htmlTagPattern.test(value) || /```/.test(value)) return `${field} contains raw HTML or source-code markup`;
    if (rawLatexPattern.test(value) && !mathDelimiterPattern.test(value)) return `${field} contains undelimited LaTeX source`;
  }
  return null;
}

export async function keepTeacherSafeQuestions<T extends QuestionLike>(db: Db, questions: T[]): Promise<T[]> {
  // Normalize harmless formatting wrappers first. This makes legacy/TestlyPro
  // questions readable while keeping every imported HTML tag out of faculty UI.
  const normalizedQuestions = questions.map(normalizeImportedQuestion);
  const unsafe = normalizedQuestions
    .map((question) => ({ question, issue: getTeacherVisibleQuestionIssue(question) }))
    .filter((item): item is { question: T; issue: string } => Boolean(item.issue));

  if (unsafe.length) {
    const now = new Date();
    await Promise.all(unsafe.map(({ question, issue }) => db.collection('question_quality_flags').updateOne(
      { questionId: String(question._id || question.id) },
      {
        $set: {
          questionId: String(question._id || question.id),
          questionNumericId: typeof question.id === 'number' ? question.id : null,
          reason: issue,
          status: 'open',
          lastSeenAt: now,
        },
        $setOnInsert: { createdAt: now, source: 'faculty-question-safety' },
      },
      { upsert: true },
    )));
  }

  return normalizedQuestions.filter((question) => !getTeacherVisibleQuestionIssue(question));
}
