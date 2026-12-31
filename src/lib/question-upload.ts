// Class 6-12 question upload format v1.0: reading an Excel row, checking a
// record, and turning an approved record into a bank question.
//
// Pure and import-free on purpose: the browser runs it to show mistakes before
// anything is sent, the API runs the same code again (it never trusts the
// browser), and the unit tests load it directly.

export const FORMAT_VERSION = '1.0';
/** Dataset name of approved uploads inside the main `questions` collection. */
export const ARKE_ORIGINAL_DATASET = 'arke_original';

export type UploadLang = 'en' | 'hi';
export type UploadStatus = 'draft' | 'checked' | 'approved';
export const UPLOAD_STATUSES: UploadStatus[] = ['draft', 'checked', 'approved'];

type PaperFormat = 'mcq' | 'mcq_multi' | 'true_false' | 'numerical' | 'subjective';

export const UPLOAD_TYPES = {
  mcq: { format: 'mcq', marks: [1] },
  msq: { format: 'mcq_multi', marks: [2] },
  tf: { format: 'true_false', marks: [1] },
  fib: { format: 'subjective', marks: [1] },
  mat: { format: 'subjective', marks: [1] },
  ar: { format: 'mcq', marks: [1] },
  vsa: { format: 'subjective', marks: [2] },
  sa: { format: 'subjective', marks: [3] },
  la: { format: 'subjective', marks: [5] },
  case: { format: 'subjective', marks: [1, 2] },
  pic: { format: 'subjective', marks: [1, 2] },
  err: { format: 'subjective', marks: [2] },
  puz: { format: 'subjective', marks: [3] },
  num: { format: 'numerical', marks: [1, 2] },
  ord: { format: 'subjective', marks: [1, 2] },
  sort: { format: 'subjective', marks: [2] },
  lab: { format: 'subjective', marks: [2, 3] },
  draw: { format: 'subjective', marks: [2, 3, 5] },
  act: { format: 'subjective', marks: [3, 5] },
} as const satisfies Record<string, { format: PaperFormat; marks: readonly number[] }>;

export type UploadType = keyof typeof UPLOAD_TYPES;
export const UPLOAD_TYPE_CODES = Object.keys(UPLOAD_TYPES) as UploadType[];

const SKILLS = ['Recall', 'Understanding', 'Application', 'Word problem', 'Calculation', 'Reasoning', 'Data and graph reading', 'Experiment', 'Give reason', 'Difference between'];
const OPTION_LETTERS = ['A', 'B', 'C', 'D'] as const;

// AR questions leave the options blank in the sheet: they are always these four.
const AR_OPTIONS: Record<UploadLang, string[]> = {
  en: ['Both A and R are true, and R explains A', 'Both A and R are true, but R does not explain A', 'A is true, but R is false', 'A is false, but R is true'],
  hi: ['A और R दोनों सत्य हैं, और R, A की व्याख्या करता है', 'A और R दोनों सत्य हैं, लेकिन R, A की व्याख्या नहीं करता', 'A सत्य है, लेकिन R असत्य है', 'A असत्य है, लेकिन R सत्य है'],
};

export type UploadedQuestion = {
  question_id: string;
  lang: UploadLang;
  class_std: string;
  subject: string;
  chapter_no: number;
  topic: string;
  sub_topic: string;
  level: string;
  difficulty: string;
  question_type: UploadType;
  paper_format: PaperFormat;
  marks: number;
  case_id: string | null;
  case_part: number | null;
  passage: string | null;
  question: string;
  question_image: string | null;
  options: Array<{ key: string; text: string; image: string | null }>;
  items: Record<string, string> | null;
  matches: Record<string, string> | null;
  answer: string;
  answer_data: unknown;
  unit: string | null;
  also_accept: string[];
  solution: string;
  solution_image: string | null;
  mistake_tested: string | null;
  skill: string | null;
  source: string | null;
  checked_by: string | null;
  status: UploadStatus;
};

/** `code` maps to the locale key `upload.issue.<code>`. */
export type IssueCode =
  | 'required' | 'too_long' | 'not_in_list' | 'id_format' | 'id_mismatch' | 'chapter_unknown' | 'marks_invalid'
  | 'options_missing' | 'options_not_used' | 'answer_letter' | 'answer_letters' | 'answer_true_false' | 'answer_number' | 'answer_blanks'
  | 'answer_pairs' | 'answer_order' | 'answer_groups' | 'answer_labels' | 'items_missing' | 'image_required' | 'image_name'
  | 'case_fields' | 'case_only' | 'checked_by_required' | 'version' | 'derived_mismatch' | 'excel_date' | 'json_line'
  | 'duplicate' | 'case_passage' | 'case_parts'
  | 'marks_unusual' | 'solution_image_missing';
export type Issue = { code: IssueCode; field: string; value?: string };
export type CheckResult = { question: UploadedQuestion | null; errors: Issue[]; warnings: Issue[] };
export type ChapterList = Record<string, Record<string, Record<number, string>>>;

const clean = (value: unknown): string => {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  // Excel turns a typed True / False into a real boolean.
  if (typeof value === 'boolean') return value ? 'True' : 'False';
  return typeof value === 'string' ? value.replace(/\r\n?/g, '\n').trim() : '';
};

/* ------------------------------------------------------------------ */
/* Excel row -> import record                                          */
/* ------------------------------------------------------------------ */

const COLUMNS: Record<string, string> = {
  'Question ID': 'question_id', 'Case ID': 'case_id', Part: 'case_part', Language: 'lang', Class: 'class_std', Subject: 'subject',
  'Chapter No': 'chapter_no', Chapter: 'topic', Subtopic: 'sub_topic', Level: 'level', Type: 'question_type', Marks: 'marks',
  Passage: 'passage', Question: 'question', 'Option A': 'option_a', 'Option B': 'option_b', 'Option C': 'option_c', 'Option D': 'option_d',
  Answer: 'answer', Unit: 'unit', 'Also accept': 'also_accept', Solution: 'solution', 'Mistake tested': 'mistake_tested', Skill: 'skill',
  'Question image': 'question_image', 'Option A image': 'option_a_image', 'Option B image': 'option_b_image', 'Option C image': 'option_c_image',
  'Option D image': 'option_d_image', 'Solution image': 'solution_image', Source: 'source', 'Checked by': 'checked_by', Status: 'status',
};
export const TEMPLATE_HEADINGS = Object.keys(COLUMNS);

// Typed "3/4" and "2 1/3" become stacked fractions. Dates (12/05/2026) and
// text already between $ signs are left alone.
function stackFractions(text: string): string {
  return text.split(/(\$[^$\n]+\$)/).map((part, index) => (index % 2 ? part : part.replace(
    /(?<![\d/.])(?:(\d{1,3}) +)?(\d+)\/(\d+)(?![\d/])/g,
    (_, whole: string | undefined, top: string, bottom: string) => `$${whole ?? ''}\\frac{${top}}{${bottom}}$`,
  ))).join('');
}

/** Sheet text -> bank HTML: `| a | b |` lines become a table, new lines `<br />`. */
export function sheetTextToHtml(value: string): string {
  const out: string[] = [];
  let table: string[] = [];
  const closeTable = () => {
    if (table.length) out.push(`<table>${table.join('')}</table>`);
    table = [];
  };
  for (const line of stackFractions(value).split('\n')) {
    const cells = /^\s*\|(.+)\|\s*$/.exec(line);
    if (cells) table.push(`<tr>${cells[1].split('|').map((cell) => `<td>${cell.trim()}</td>`).join('')}</tr>`);
    else { closeTable(); out.push(line); }
  }
  closeTable();
  // No line break next to a table: the table already starts its own block.
  return out.join('<br />').replace(/<br \/>(?=<table>)|(?<=<\/table>)<br \/>/g, '');
}

const PROSE_COLUMNS = new Set(['passage', 'question', 'option_a', 'option_b', 'option_c', 'option_d', 'solution']);
// Answers the portal can mark must keep exactly what the teacher typed.
const MODEL_ANSWER_TYPES = new Set(['vsa', 'sa', 'la', 'case', 'pic', 'err', 'puz', 'draw', 'act']);

/** Converts one row of the Questions tab. Returns null for an empty row. */
export function sheetRowToRecord(row: Record<string, unknown>): { record: Record<string, unknown>; errors: Issue[] } | null {
  const errors: Issue[] = [];
  const raw: Record<string, string> = {};
  for (const [heading, field] of Object.entries(COLUMNS)) {
    // Excel silently turns a typed "3/4" into a date, which destroys the value.
    if (row[heading] instanceof Date) errors.push({ code: 'excel_date', field });
    raw[field] = clean(row[heading]);
  }
  if (!errors.length && Object.values(raw).every((value) => !value)) return null;
  const type = raw.question_type.toLowerCase();
  const record: Record<string, unknown> = {};
  for (const [field, value] of Object.entries(raw)) {
    const prose = PROSE_COLUMNS.has(field) || (field === 'answer' && MODEL_ANSWER_TYPES.has(type));
    record[field] = !value ? null : prose ? sheetTextToHtml(value) : value;
  }
  const language = raw.lang.toLowerCase();
  record.format_version = FORMAT_VERSION;
  record.lang = language === 'english' ? 'en' : language === 'hindi' ? 'hi' : raw.lang;
  record.class_std = raw.class_std ? `Class ${raw.class_std.replace(/^class\s+/i, '')}` : null;
  record.question_type = type;
  record.status = raw.status.toLowerCase();
  record.also_accept = raw.also_accept ? raw.also_accept.split(';').map((item) => item.trim()).filter(Boolean) : [];
  return { record, errors };
}

/* ------------------------------------------------------------------ */
/* Checking a record                                                   */
/* ------------------------------------------------------------------ */

// Four digits only from 1000 up, so 001 and 0001 cannot be two questions with
// the same portal number.
const ID_START = '([MSPCB])([6-9]|1[0-2])-(\\d{2})';
const ID_PATTERN = new RegExp(`^${ID_START}-L([123])-(\\d{3}|[1-9]\\d{3})$`);
const CASE_ID_PATTERN = new RegExp(`^${ID_START}-C\\d{2,3}$`);
// The digit that stands for the subject letter in a portal number. Never
// change or reuse one: stored questions and saved papers carry these numbers.
const SUBJECT_DIGITS: Record<string, number> = { M: 1, S: 2, P: 3, C: 4, B: 5 };
const IMAGE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,118}\.(?:png|jpe?g)$/i;
export const isImageName = (value: unknown): value is string => typeof value === 'string' && IMAGE_PATTERN.test(value);

const lines = (html: string) => html.split(/<br\s*\/?>|\n/i).map((line) => line.trim());
function labelledLines(html: string, label: RegExp): Record<string, string> {
  const found: Record<string, string> = {};
  for (const line of lines(html)) {
    const match = label.exec(line);
    const text = match?.[2].trim();
    if (match && text && !(match[1] in found)) found[match[1]] = text;
  }
  return found;
}
const sameSet = (a: string[], b: string[]) => a.length === b.length && new Set(a).size === a.length && a.every((item) => b.includes(item));
// Key order must not matter when comparing answer_data objects.
const canonical = (value: unknown): string => JSON.stringify(value, (_, item) => (item && typeof item === 'object' && !Array.isArray(item)
  ? Object.fromEntries(Object.entries(item as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : 1))) : item));

export function checkRecord(input: unknown, chapters: ChapterList): CheckResult {
  const errors: Issue[] = [];
  const warnings: Issue[] = [];
  const fail = (code: IssueCode, field: string, value?: string) => { errors.push({ code, field, ...(value ? { value: value.slice(0, 80) } : {}) }); };
  const source = (input && typeof input === 'object' && !Array.isArray(input) ? input : {}) as Record<string, unknown>;
  const read = (field: string, max: number, required = false): string => {
    const value = clean(source[field]);
    if (required && !value) fail('required', field);
    if (value.length > max) fail('too_long', field);
    // Cut as well as report: the patterns below must never see unbounded text.
    return value.slice(0, max);
  };
  const readImage = (field: string): string | null => {
    const value = read(field, 200);
    if (value && !isImageName(value)) fail('image_name', field, value);
    return value || null;
  };

  if (clean(source.format_version) !== FORMAT_VERSION) fail('version', 'format_version', clean(source.format_version));

  const questionId = read('question_id', 40, true);
  const lang = read('lang', 10, true);
  const classStd = read('class_std', 20, true);
  const subject = read('subject', 40, true);
  const topic = read('topic', 200, true);
  const level = read('level', 4, true);
  const chapterNo = Number(read('chapter_no', 4, true));
  if (lang && lang !== 'en' && lang !== 'hi') fail('not_in_list', 'lang', lang);
  if (classStd && !Object.hasOwn(chapters, classStd)) fail('not_in_list', 'class_std', classStd);
  else if (classStd && subject && !Object.hasOwn(chapters[classStd], subject)) fail('not_in_list', 'subject', subject);
  else if (classStd && subject && topic && chapters[classStd][subject][chapterNo] !== topic) fail('chapter_unknown', 'topic', `${chapterNo} · ${topic}`);
  if (level && !/^L[123]$/.test(level)) fail('not_in_list', 'level', level);

  // The ID carries subject, class, chapter and level; a mismatch means a row
  // was copied without updating its ID.
  const id = ID_PATTERN.exec(questionId);
  if (questionId && !id) fail('id_format', 'question_id', questionId);
  if (id && (id[1] !== subject.charAt(0) || `Class ${id[2]}` !== classStd || Number(id[3]) !== chapterNo || `L${id[4]}` !== level)) fail('id_mismatch', 'question_id', questionId);

  const typeCode = read('question_type', 8, true).toLowerCase();
  const type = Object.hasOwn(UPLOAD_TYPES, typeCode) ? (typeCode as UploadType) : null;
  if (typeCode && !type) fail('not_in_list', 'question_type', typeCode);

  const marks = Number(clean(source.marks));
  if (!(marks > 0 && marks <= 20 && Number.isInteger(marks * 2))) fail('marks_invalid', 'marks', clean(source.marks));
  else if (type && !(UPLOAD_TYPES[type].marks as readonly number[]).includes(marks)) warnings.push({ code: 'marks_unusual', field: 'marks', value: String(marks) });

  const question = read('question', 20000, true);
  const typedAnswer = read('answer', 20000, true);
  // "b" and "a, c" are clearly option letters.
  const answer = type === 'mcq' || type === 'ar' || type === 'msq' ? typedAnswer.toUpperCase() : typedAnswer;
  const solution = read('solution', 20000, true);
  const questionImage = readImage('question_image');
  const solutionImage = readImage('solution_image');

  // Options
  const wantsOptions = type === 'mcq' || type === 'msq';
  let options = OPTION_LETTERS.map((key) => ({ key, text: read(`option_${key.toLowerCase()}`, 5000), image: readImage(`option_${key.toLowerCase()}_image`) }));
  const filled = options.filter((option) => option.text || option.image);
  if (wantsOptions && filled.length < 4) fail('options_missing', 'options');
  if (type === 'ar') options = OPTION_LETTERS.map((key, index) => ({ key, text: AR_OPTIONS[lang === 'hi' ? 'hi' : 'en'][index], image: null }));
  else if (type && !wantsOptions && filled.length) fail('options_not_used', 'options');

  // Answer, and the same answer in a form the portal can mark
  let items: Record<string, string> | null = null;
  let matches: Record<string, string> | null = null;
  let answerData: unknown = null;
  if (type && answer) {
    if (type === 'mcq' || type === 'ar') {
      if (/^[A-D]$/.test(answer)) answerData = [answer];
      else fail('answer_letter', 'answer', answer);
    } else if (type === 'msq') {
      const letters = answer.split(',').map((letter) => letter.trim());
      if (letters.length >= 2 && letters.every((letter) => /^[A-D]$/.test(letter)) && new Set(letters).size === letters.length) answerData = letters;
      else fail('answer_letters', 'answer', answer);
    } else if (type === 'tf') {
      if (/^(?:true|सत्य)$/i.test(answer)) answerData = true;
      else if (/^(?:false|असत्य)$/i.test(answer)) answerData = false;
      else fail('answer_true_false', 'answer', answer);
    } else if (type === 'num') {
      if (/^-?\d+(?:\.\d+)?$/.test(answer)) answerData = Number(answer);
      else fail('answer_number', 'answer', answer);
    } else if (type === 'fib') {
      const blanks = (question.match(/_{4,}/g) || []).length;
      const words = answer.split(';').map((word) => word.trim());
      if (blanks >= 1 && blanks <= 3 && words.length === blanks && words.every(Boolean)) answerData = words;
      else fail('answer_blanks', 'answer', answer);
    } else if (type === 'mat') {
      items = labelledLines(question, /^([P-U])\.(.+)$/);
      matches = labelledLines(question, /^([1-6])\.(.+)$/);
      const pairs = answer.split(',').map((pair) => /^\s*([P-U])\s*-\s*([1-6])\s*$/.exec(pair));
      const letters = pairs.map((pair) => pair?.[1] || '');
      const numbers = pairs.map((pair) => pair?.[2] || '');
      if (Object.keys(items).length < 4 || Object.keys(matches).length < 4) fail('items_missing', 'question');
      else if (!sameSet(letters, Object.keys(items)) || !sameSet(numbers, Object.keys(matches))) fail('answer_pairs', 'answer', answer);
      else answerData = Object.fromEntries(letters.map((letter, index) => [letter, numbers[index]]));
    } else if (type === 'ord') {
      items = labelledLines(question, /^([P-U])\.(.+)$/);
      const order = answer.split(',').map((letter) => letter.trim());
      if (Object.keys(items).length < 4) fail('items_missing', 'question');
      else if (!sameSet(order, Object.keys(items))) fail('answer_order', 'answer', answer);
      else answerData = order;
    } else if (type === 'sort') {
      const groups = answer.split('|').map((group) => /^([^:]+):(.+)$/.exec(group.trim()));
      const names = groups.map((group) => group?.[1].trim() || '');
      if (groups.length >= 2 && names.every(Boolean) && new Set(names).size === names.length) {
        answerData = Object.fromEntries(groups.map((group, index) => [names[index], group![2].split(',').map((item) => item.trim()).filter(Boolean)]));
      } else fail('answer_groups', 'answer', answer);
    } else if (type === 'lab') {
      const labels = answer.split(';').map((label) => /^([A-Z])\s*=(.*\S)$/.exec(label.trim()));
      if (labels.length && labels.every(Boolean) && new Set(labels.map((label) => label![1])).size === labels.length) answerData = Object.fromEntries(labels.map((label) => [label![1], label![2].trim()]));
      else fail('answer_labels', 'answer', answer);
    }
  }
  if ((type === 'pic' || type === 'lab') && !questionImage) fail('image_required', 'question_image');
  if (type === 'draw' && !solutionImage) warnings.push({ code: 'solution_image_missing', field: 'solution_image' });

  // Case fields
  const caseId = read('case_id', 40);
  const passage = read('passage', 20000);
  const casePart = Number(clean(source.case_part));
  if (type === 'case') {
    if (!CASE_ID_PATTERN.test(caseId) || !passage || !(Number.isInteger(casePart) && casePart >= 1 && casePart <= 10)) fail('case_fields', 'case_id', caseId);
  } else if (type && (caseId || passage || clean(source.case_part))) fail('case_only', 'case_id', caseId);

  const skill = read('skill', 60);
  if (skill && !SKILLS.includes(skill)) fail('not_in_list', 'skill', skill);
  const status = read('status', 12, true);
  if (status && !UPLOAD_STATUSES.includes(status as UploadStatus)) fail('not_in_list', 'status', status);
  const checkedBy = read('checked_by', 120);
  if (status === 'approved' && !checkedBy) fail('checked_by_required', 'checked_by');
  const alternatives = typeof source.also_accept === 'string' ? source.also_accept.split(';') : source.also_accept;
  const alsoAccept = Array.isArray(alternatives) ? alternatives.slice(0, 20).map((item) => clean(item).slice(0, 300)).filter(Boolean) : [];
  const subTopic = read('sub_topic', 300, true);
  const unit = read('unit', 20);
  const mistake = read('mistake_tested', 500);
  const origin = read('source', 200);

  // An import file repeats values this checker works out itself. If they
  // disagree the file was edited by hand, so ask rather than guess.
  const derived: Record<string, unknown> = { difficulty: level.slice(1), paper_format: type ? UPLOAD_TYPES[type].format : null, answer_data: answerData };
  if (!errors.length) {
    for (const [field, expected] of Object.entries(derived)) {
      if (source[field] !== undefined && source[field] !== null && canonical(source[field]) !== canonical(expected)) fail('derived_mismatch', field, canonical(source[field]));
    }
  }
  if (errors.length || !type) return { question: null, errors, warnings };

  return {
    errors,
    warnings,
    question: {
      question_id: questionId, lang: lang as UploadLang, class_std: classStd, subject, chapter_no: chapterNo, topic, sub_topic: subTopic,
      level, difficulty: level.slice(1), question_type: type, paper_format: UPLOAD_TYPES[type].format, marks,
      case_id: caseId || null, case_part: type === 'case' ? casePart : null, passage: passage || null,
      question, question_image: questionImage, options: wantsOptions || type === 'ar' ? options : [], items, matches,
      answer, answer_data: answerData, unit: unit || null, also_accept: alsoAccept,
      solution, solution_image: solutionImage, mistake_tested: mistake || null, skill: skill || null, source: origin || null,
      checked_by: checkedBy || null, status: status as UploadStatus,
    },
  };
}

/** Checks that need the whole file: repeated IDs and broken cases. Keys are positions in `questions`. */
export function checkAcrossFile(questions: Array<UploadedQuestion | null>): Map<number, Issue[]> {
  const issues = new Map<number, Issue[]>();
  const add = (index: number, issue: Issue) => issues.set(index, [...(issues.get(index) || []), issue]);
  const seen = new Set<string>();
  const cases = new Map<string, number[]>();
  questions.forEach((question, index) => {
    if (!question) return;
    const key = uploadKey(question);
    if (seen.has(key)) add(index, { code: 'duplicate', field: 'question_id', value: question.question_id });
    seen.add(key);
    if (question.case_id) {
      const caseKey = `${question.case_id}_${question.lang}`;
      cases.set(caseKey, [...(cases.get(caseKey) || []), index]);
    }
  });
  for (const rows of cases.values()) {
    const first = questions[rows[0]]!;
    for (const index of rows) {
      const row = questions[index]!;
      if (row.passage !== first.passage || row.topic !== first.topic || row.class_std !== first.class_std) add(index, { code: 'case_passage', field: 'passage', value: row.case_id! });
    }
    const parts = rows.map((index) => questions[index]!.case_part!).sort((a, b) => a - b);
    if (parts.some((part, position) => part !== position + 1)) add(rows[0], { code: 'case_parts', field: 'case_part', value: `${first.case_id}: ${parts.join(', ')}` });
  }
  return issues;
}

/* ------------------------------------------------------------------ */
/* Stored record -> bank question                                      */
/* ------------------------------------------------------------------ */

export const uploadKey = (question: Pick<UploadedQuestion, 'question_id' | 'lang'>) => `${question.question_id}_${question.lang}`;
export const isUploadKey = (value: unknown): value is string => typeof value === 'string' && /_(?:en|hi)$/.test(value) && ID_PATTERN.test(value.slice(0, -3));
export const bankIdFor = (key: string) => `arke_${key}`;

/**
 * The bank sorts and pairs EN/HI by a numeric `id`. Every part of a question
 * ID is a digit once the subject letter is, so the number is derived, not
 * counted: Hindi and English match, and a re-import cannot change it.
 */
export function portalNumber(questionId: string): number {
  const id = ID_PATTERN.exec(questionId);
  if (!id) throw new Error('Invalid question id');
  return Number(`9${SUBJECT_DIGITS[id[1]]}${id[2]}${id[3]}${id[4]}${id[5].padStart(4, '0')}`);
}

export const imagesOf = (question: UploadedQuestion): string[] => [
  ...new Set([question.question_image, question.solution_image, ...question.options.map((option) => option.image)].filter((name): name is string => Boolean(name))),
];

/** Shape used by the existing `questions` collection. `imageUrl` turns a file name into its link. */
export function toBankQuestion(question: UploadedQuestion, imageUrl: (name: string) => string) {
  const image = (name: string | null) => (name ? imageUrl(name) : '');
  const trueFalse = question.lang === 'hi' ? ['सत्य', 'असत्य'] : ['True', 'False'];
  const options = question.question_type === 'tf'
    ? trueFalse.map((text, index) => ({ key: 'ab'[index], text, image: '' }))
    : question.options.map((option) => ({ key: option.key.toLowerCase(), text: option.text, image: image(option.image) }));
  // Only choice questions have a right letter; the rest keep a model answer.
  const correct = question.question_type === 'tf' ? (question.answer_data ? 'A' : 'B') : options.length ? question.answer : '';
  const letters = correct.split(',').map((letter) => letter.trim().toLowerCase());
  return {
    id: portalNumber(question.question_id), lang: question.lang, class_std: question.class_std, subject: question.subject, subject_id: null,
    topic: question.topic, topic_id: null, sub_topic: question.sub_topic, sub_topic_id: null, difficulty: question.difficulty,
    year: 0, paper: '', question_exams: [] as string[], question: question.question, question_image: image(question.question_image), options,
    correct_option: correct, correct_answer: options.length ? options.filter((option) => letters.includes(option.key)).map((option) => option.text).filter(Boolean).join('; ') : question.answer,
    solution: question.solution, solution_image: image(question.solution_image), question_type: question.question_type,
    case_id: question.case_id, case_part: question.case_part, passage: question.passage, items: question.items, matches: question.matches,
    unit: question.unit, also_accept: question.also_accept,
    marks: question.marks, level: question.level, upload_id: question.question_id, dataset: ARKE_ORIGINAL_DATASET,
  };
}

/**
 * A case goes into papers only as a whole: every part approved, numbered 1, 2,
 * 3 with none missing, and all with the same passage. `uploads` holds every
 * stored part of the cases concerned.
 */
export function wholeCaseParts<T extends UploadedQuestion>(uploads: T[]): T[] {
  const cases = new Map<string, T[]>();
  for (const row of uploads) {
    if (!row.case_id) continue;
    const key = `${row.case_id}_${row.lang}`;
    cases.set(key, [...(cases.get(key) || []), row]);
  }
  return [...cases.values()].flatMap((rows) => {
    const parts = rows.sort((a, b) => a.case_part! - b.case_part!);
    return parts.every((row, index) => row.status === 'approved' && row.case_part === index + 1 && row.passage === parts[0].passage) ? parts : [];
  });
}
