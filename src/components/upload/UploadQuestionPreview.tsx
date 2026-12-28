'use client';

import MathRenderer from '@/components/MathRenderer';
import { t } from '@/lib/i18n';
import type { UploadedQuestion } from '@/lib/question-upload';

function Picture({ name, link }: { name: string; link?: string | null }) {
  if (!link) return <span className="upload-missing-picture">{t('upload.picture.missing', { name })}</span>;
  // Served by our own route with a fixed size cap; next/image adds nothing here.
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={link} alt={t('upload.picture.alt', { name })} loading="lazy" />;
}

/** One question as a teacher should read it while reviewing: text, choices, answer and working. */
export default function UploadQuestionPreview({ question, imageLinks }: { question: UploadedQuestion; imageLinks: Record<string, string | null> }) {
  const picture = (name: string | null) => (name ? <Picture name={name} link={imageLinks[name]} /> : null);
  return (
    <div className="upload-preview">
      {question.passage && <div className="upload-passage"><b>{t('upload.preview.passage', { part: question.case_part || 1 })}</b><MathRenderer content={question.passage} /></div>}
      <MathRenderer content={question.question} className="upload-preview-stem" />
      {picture(question.question_image)}
      {question.options.length > 0 && <ol className="upload-options">
        {question.options.map((option) => <li key={option.key}><b>{option.key}</b><div>{option.text && <MathRenderer content={option.text} />}{picture(option.image)}</div></li>)}
      </ol>}
      <dl className="upload-answer">
        <div><dt>{t('upload.field.answer')}</dt><dd><MathRenderer content={[question.answer, question.unit].filter(Boolean).join(' ')} /></dd></div>
        <div><dt>{t('upload.field.solution')}</dt><dd><MathRenderer content={question.solution} />{picture(question.solution_image)}</dd></div>
        {question.mistake_tested && <div><dt>{t('upload.field.mistake_tested')}</dt><dd>{question.mistake_tested}</dd></div>}
      </dl>
    </div>
  );
}
