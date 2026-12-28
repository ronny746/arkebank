import type { Issue, UploadStatus, UploadedQuestion } from '@/lib/question-upload';
import { checkAcrossFile, checkRecord, sheetRowToRecord, TEMPLATE_HEADINGS } from '@/lib/question-upload';
import { UPLOAD_CHAPTERS } from '@/lib/upload-chapters';

export type ReviewQuestion = UploadedQuestion & { _id: string; image_links: Record<string, string | null>; paper_ready: boolean };
export type ReviewPage = { questions: ReviewQuestion[]; total: number; totalPages: number; counts: Record<UploadStatus, number> };

export type FileRow = { line: number; questionId: string; record: Record<string, unknown> | null; question: UploadedQuestion | null; errors: Issue[]; warnings: Issue[] };
/** `sheet` and `headings` are problems with the whole file, so no row can be checked. */
export type FileProblem = 'sheet' | 'headings' | 'empty' | 'type' | 'unreadable';

/** Calls the portal API with the signed-in teacher's token; throws the server's message. */
export async function callApi<T>(url: string, init: RequestInit = {}): Promise<T> {
  const token = localStorage.getItem('arke_token');
  const headers = new Headers(init.headers);
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (typeof init.body === 'string') headers.set('Content-Type', 'application/json');
  const response = await fetch(url, { ...init, headers, credentials: 'include' });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data?.success) throw new Error(data?.error || response.statusText);
  return data as T;
}

type RawRow = { line: number; record: Record<string, unknown> | null; errors: Issue[] };

async function readSheetRows(file: File): Promise<RawRow[] | FileProblem> {
  // Loaded only when an Excel file is chosen.
  const { default: readWorkbook } = await import('read-excel-file/browser');
  const sheet = (await readWorkbook(file)).find((item) => item.sheet === 'Questions');
  if (!sheet) return 'sheet';
  const [headings = [], ...rows] = sheet.data;
  if (!TEMPLATE_HEADINGS.every((heading) => headings.includes(heading))) return 'headings';
  return rows.flatMap((cells, index) => {
    const row = sheetRowToRecord(Object.fromEntries(headings.map((heading, column) => [String(heading), cells[column]])));
    // +2: Excel counts from 1 and the first row holds the headings.
    return row ? [{ line: index + 2, ...row }] : [];
  });
}

async function readJsonLines(file: File): Promise<RawRow[]> {
  return (await file.text()).split('\n').flatMap((text, index): RawRow[] => {
    if (!text.trim()) return [];
    try {
      const record: unknown = JSON.parse(text);
      if (record && typeof record === 'object' && !Array.isArray(record)) return [{ line: index + 1, record: record as Record<string, unknown>, errors: [] }];
    } catch { /* reported below */ }
    return [{ line: index + 1, record: null, errors: [{ code: 'json_line', field: 'question_id' }] }];
  });
}

/** Reads and checks a whole file in the browser. Nothing is sent to the server. */
export async function checkFile(file: File): Promise<FileRow[] | FileProblem> {
  const isSheet = /\.xlsx$/i.test(file.name);
  if (!isSheet && !/\.jsonl$/i.test(file.name)) return 'type';
  let raw: RawRow[] | FileProblem;
  try {
    raw = isSheet ? await readSheetRows(file) : await readJsonLines(file);
  } catch {
    return 'unreadable';
  }
  if (!Array.isArray(raw)) return raw;
  if (!raw.length) return 'empty';
  const rows: FileRow[] = raw.map(({ line, record, errors }) => {
    const result = record ? checkRecord(record, UPLOAD_CHAPTERS) : { question: null, errors: [], warnings: [] };
    // A cell Excel turned into a date also fails as "required"; one message is enough.
    const readErrors = new Set(errors.map((issue) => issue.field));
    return { line, questionId: typeof record?.question_id === 'string' ? record.question_id : '', record, question: result.question, warnings: result.warnings, errors: [...errors, ...result.errors.filter((issue) => !readErrors.has(issue.field))] };
  });
  checkAcrossFile(rows.map((row) => row.question)).forEach((issues, index) => rows[index].errors.push(...issues));
  return rows;
}
