// Rules for putting uploaded Class 6-12 questions into papers: choosing by type,
// marks and level, keeping a case together, and reading answers for print.
//
// Pure, with type-only imports, so the browser, the API and the unit tests all
// run the same code.
import type { QuestionItem } from '@/types/paper';

type Level = '1' | '2' | '3';
export const MIX_LEVELS: Level[] = ['1', '2', '3'];

/** One row of the bank, reduced to what choosing needs. */
export type MixRow = { _id: string; question_type: string; marks: number; difficulty: string; case_id?: string | null; case_part?: number | null };
/** What is picked as one thing: a question, or a whole case with all its parts. */
export type MixUnit = { type: string; marks: number; level: string; ids: string[] };
/** `parts` is the questions in one unit, so cases of another size are never mixed in. */
export type MixCell = { type: string; marks: number; level: string; count: number; parts?: number };

export const isUploadedQuestion = (question: { dataset?: unknown } | null | undefined): boolean => question?.dataset === 'arke_original';
export const mixKey = (cell: { type: string; marks: number; level: string; parts?: number }) => `${cell.type}|${cell.marks}|${cell.level}${cell.parts && cell.parts > 1 ? `|${cell.parts}` : ''}`;

/** Marks of a case are the sum of its parts; its level is that of the first part. */
export function groupMixUnits(rows: MixRow[]): MixUnit[] {
  const units: MixUnit[] = [];
  const cases = new Map<string, MixRow[]>();
  for (const row of rows) {
    if (row.case_id) cases.set(row.case_id, [...(cases.get(row.case_id) || []), row]);
    else units.push({ type: row.question_type, marks: Number(row.marks), level: String(row.difficulty), ids: [row._id] });
  }
  for (const parts of cases.values()) {
    parts.sort((a, b) => Number(a.case_part) - Number(b.case_part));
    units.push({
      type: 'case', marks: parts.reduce((sum, part) => sum + Number(part.marks), 0),
      level: String(parts[0].difficulty), ids: parts.map((part) => part._id),
    });
  }
  return units;
}

/** Units free to pick. A case with one part already in the paper is not free. */
export const freeMixUnits = (units: MixUnit[], usedIds: Iterable<string>): MixUnit[] => {
  const used = new Set(usedIds);
  return units.filter((unit) => !unit.ids.some((id) => used.has(id)));
};

/** Reads the requested cells from an untrusted body. Null when anything is off. */
export function readMixCells(value: unknown, types: readonly string[]): MixCell[] | null {
  if (!Array.isArray(value) || !value.length || value.length > 200) return null;
  const cells: MixCell[] = [];
  for (const item of value) {
    const { type, marks, level, count, parts } = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
    if (typeof type !== 'string' || !types.includes(type) || !MIX_LEVELS.includes(level as Level)) return null;
    if (typeof marks !== 'number' || !(marks > 0) || !Number.isInteger(count) || (count as number) < 1 || (count as number) > 180) return null;
    if (parts !== undefined && (!Number.isInteger(parts) || (parts as number) < 1)) return null;
    cells.push({ type, marks, level: level as string, count: count as number, ...(parts === undefined ? {} : { parts: parts as number }) });
  }
  return new Set(cells.map(mixKey)).size === cells.length ? cells : null;
}

/** First and last position of the block at `index`: one question, or every part of its case. */
export function questionBlock(questions: Array<Pick<QuestionItem, 'case_id' | 'lang'>>, index: number): [number, number] {
  const current = questions[index];
  const sameCase = (other?: Pick<QuestionItem, 'case_id' | 'lang'>) => Boolean(current?.case_id) && other?.case_id === current.case_id && other?.lang === current.lang;
  let start = index;
  let end = index;
  while (sameCase(questions[start - 1])) start -= 1;
  while (sameCase(questions[end + 1])) end += 1;
  return [start, end];
}

/** Swaps a block with its neighbour, so a move never lands inside a case. */
export function moveQuestionBlock<T extends Pick<QuestionItem, 'case_id' | 'lang'>>(questions: T[], index: number, direction: 'up' | 'down'): T[] {
  const [start, end] = questionBlock(questions, index);
  const neighbour = direction === 'up' ? start - 1 : end + 1;
  if (neighbour < 0 || neighbour >= questions.length) return questions;
  const [otherStart, otherEnd] = questionBlock(questions, neighbour);
  const [first, second] = direction === 'up' ? [[otherStart, otherEnd], [start, end]] : [[start, end], [otherStart, otherEnd]];
  return [
    ...questions.slice(0, first[0]), ...questions.slice(second[0], second[1] + 1),
    ...questions.slice(first[0], first[1] + 1), ...questions.slice(second[1] + 1),
  ];
}

const letters = (value: unknown) => String(value ?? '').toLowerCase().split(',').map((letter) => letter.trim()).filter(Boolean).sort();
/** Several right letters ("A, C") must match as a set, whatever the order. */
export const sameLetters = (a: unknown, b: unknown) =>
  // A public exam can send any text; never sort more than letters could need.
  String(a ?? '').length <= 40 && letters(a).join() === letters(b).join();
/** Adds or removes one letter of a "more than one correct" response. */
export const toggleLetter = (value: string, key: string) => {
  const chosen = letters(value);
  const letter = key.toLowerCase();
  return (chosen.includes(letter) ? chosen.filter((item) => item !== letter) : [...chosen, letter].sort()).join(', ');
};

export function isCorrectOption(question: QuestionItem, key: string | undefined): boolean {
  if (!key) return false;
  if (isUploadedQuestion(question)) return letters(question.correct_option).includes(key.toLowerCase());
  // Older banks keep the letter in either field.
  return [question.correct_option, question.correct_answer].some((answer) => Boolean(answer) && String(answer).toLowerCase() === key.toLowerCase());
}

/** Answer with its unit, and the other answers a teacher may accept. */
export const answerWithUnit = (question: QuestionItem) => [question.correct_answer, question.unit].filter(Boolean).join(' ');

const LONG_ANSWER = 28;
/** Answer for the quick key: letters or a short value. Null means it is too long for the grid. */
export function shortAnswer(question: QuestionItem, optionLabel: (key: string) => string): string | null {
  if (question.correct_option) return letters(question.correct_option).map(optionLabel).join(', ');
  const answer = answerWithUnit(question);
  // The grid prints plain text, so formulas and line breaks do not belong in it.
  return answer && answer.length <= LONG_ANSWER && !/[<$\\]/.test(answer) ? answer : null;
}

/** The text of a match question without its lists, which are printed as two columns. */
export function matchStem(question: Pick<QuestionItem, 'question' | 'items' | 'matches'>): string {
  const listed = (line: string) => {
    const label = /^\s*([P-U]|[1-6])\./.exec(line)?.[1];
    return Boolean(label && (question.items?.[label] || question.matches?.[label]));
  };
  return question.question.split(/<br\s*\/?>|\n/i).filter((line) => !listed(line)).join('<br />');
}

/** Drawing space in millimetres: more marks, more to draw. */
export const drawingHeight = (marks: number) => Math.min(110, 40 + marks * 14);

// Their answer is a number or an order, however many marks it carries.
const ONE_LINE_TYPES = ['num', 'ord', 'sort'];
/** Ruled lines under a question: 1 mark 1 line, 2 marks 3, 3 marks 5, 5 marks 9. */
export function answerLines(type: string | undefined, marks: number): number {
  if (!type || ONE_LINE_TYPES.includes(type)) return 1;
  return Math.min(12, Math.max(1, Math.round(marks * 2 - 1)));
}

const UPLOAD_FIELDS = ['dataset', 'question_type', 'case_id', 'case_part', 'passage', 'items', 'matches', 'unit', 'also_accept'] as const;
/** The extra fields of an uploaded question, for routes that rebuild a question field by field. */
export const uploadFieldsOf = (question: Record<string, unknown>): Record<string, unknown> =>
  (isUploadedQuestion(question) ? Object.fromEntries(UPLOAD_FIELDS.filter((field) => question[field] !== undefined).map((field) => [field, question[field]])) : {});
