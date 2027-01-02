/** Everything the activity list can show. Each one has an `activity.<name>` text. */
export const ACTIVITY_ACTIONS = [
  'login', 'login_failed', 'logout',
  'paper_generated', 'ai_paper_generated', 'paper_saved', 'paper_deleted', 'paper_printed', 'solutions_printed', 'paper_sent',
  'exam_created', 'exam_deleted',
  'question_edited', 'questions_uploaded', 'uploads_reviewed', 'uploads_deleted',
  'user_created', 'user_changed', 'user_enabled', 'user_disabled', 'password_reset',
] as const;
export type ActivityAction = (typeof ACTIVITY_ACTIONS)[number];
