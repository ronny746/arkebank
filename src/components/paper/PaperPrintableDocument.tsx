'use client';

import React, { useMemo } from 'react';
import { t } from '@/lib/i18n';
import { QuestionItem, PaperMetadata } from '@/types/paper';
import MathRenderer from '../MathRenderer';
import { answerLines, answerWithUnit, drawingHeight, isCorrectOption, isUploadedQuestion, matchStem, questionBlock, shortAnswer } from '@/lib/uploaded-paper';

interface PaperPrintableDocumentProps {
  metadata: PaperMetadata;
  questions: QuestionItem[];
  mode: 'paper' | 'solutions'; // 'paper' = student test, 'solutions' = teacher booklet
  onImageZoom?: (url: string, title?: string) => void;
  optionFormat?: 'abcd' | '1234';
  columnsMode?: '1-col' | '2-col';
  optionsLayout?: '2-col' | '4-col' | '1-col';
}

export default function PaperPrintableDocument({
  metadata,
  questions,
  mode,
  onImageZoom,
  optionFormat = 'abcd',
  columnsMode = '1-col',
  optionsLayout = '2-col',
}: PaperPrintableDocumentProps) {
  const isSolutions = mode === 'solutions';
  const [printTimestamp, setPrintTimestamp] = React.useState('');

  React.useEffect(() => {
    setPrintTimestamp(new Intl.DateTimeFormat('en-IN', {
      day: '2-digit', month: '2-digit', year: 'numeric',
      hour: '2-digit', minute: '2-digit', hour12: false,
    }).format(new Date()));
  }, []);

  const printableQuestions = useMemo(() => {
    const seen = new Set<string>();
    const uniqueQuestions = questions.filter((question) => {
      const identity = String(question._id || question.id);
      if (seen.has(identity)) return false;
      seen.add(identity);
      return true;
    });

    // A multi-subject assessment must read like an actual paper, not a shuffled
    // question-bank export. Keep each subject together in a predictable exam
    // order while preserving the teacher's chosen order within that subject.
    const subjectOrder = ['Physics', 'Chemistry', 'Mathematics', 'Biology'];
    const subjectsInPaper = new Set(uniqueQuestions.map((question) => question.subject).filter(Boolean));
    if (subjectsInPaper.size < 2) return uniqueQuestions;

    return uniqueQuestions
      .map((question, originalIndex) => ({ question, originalIndex }))
      .sort((left, right) => {
        const leftSubject = left.question.subject || 'Other';
        const rightSubject = right.question.subject || 'Other';
        const leftRank = subjectOrder.indexOf(leftSubject);
        const rightRank = subjectOrder.indexOf(rightSubject);
        const leftPriority = leftRank === -1 ? subjectOrder.length : leftRank;
        const rightPriority = rightRank === -1 ? subjectOrder.length : rightRank;
        if (leftPriority !== rightPriority) return leftPriority - rightPriority;
        if (leftSubject !== rightSubject) return leftSubject.localeCompare(rightSubject);
        // Inside a subject, Section A (MCQ) prints before Section B (numerical).
        const sectionOrder = (left.question.section || '').localeCompare(right.question.section || '');
        if (sectionOrder !== 0 && left.question.section && right.question.section) return sectionOrder;
        return left.originalIndex - right.originalIndex;
      })
      .map(({ question }) => question);
  }, [questions]);

  const hasMultipleSubjects = new Set(printableQuestions.map((question) => question.subject).filter(Boolean)).size > 1;

  // Compute stats
  const totalQuestions = printableQuestions.length;
  const totalMarks = printableQuestions.reduce((sum, q) => sum + (Number(q.marks) || 4), 0);
  const brandName = metadata.brandName || 'ARKE SCHOLARS';
  const brandLogoSrc = metadata.brandLogoSrc || '/logo.png';
  const logoWidth = metadata.brandLogoWidth || 56;
  const logoHeight = metadata.brandLogoHeight || 44;
  const footerText = metadata.footerText || `${brandName} ASSESSMENT SYSTEM`;

  // Helper for option key display: A/B/C/D or 1/2/3/4
  const formatOptionKey = (key: string): string => {
    const lower = (key || '').toLowerCase();
    if (optionFormat === '1234') {
      if (lower === 'a') return '1';
      if (lower === 'b') return '2';
      if (lower === 'c') return '3';
      if (lower === 'd') return '4';
      return key;
    }
    return key.toUpperCase();
  };

  const renderSectionHeadings = (idx: number) => {
    const q = printableQuestions[idx];
    const previous = printableQuestions[idx - 1];
    const startsSubjectSection = hasMultipleSubjects && (idx === 0 || q.subject !== previous?.subject);
    const startsPatternSection = Boolean(q.section) && (idx === 0 || q.section !== previous?.section || q.subject !== previous?.subject);
    return (
      <>
        {startsSubjectSection && (
          <div className="paper-subject-section-heading" role="heading" aria-level={3}>
            <span>Subject</span>
            <strong>{q.subject}</strong>
          </div>
        )}
        {startsPatternSection && (
          <div className="paper-pattern-section-heading" role="heading" aria-level={4}>
            {t(q.section === 'B' ? 'paper.print.sectionB' : 'paper.print.sectionA')}
          </div>
        )}
      </>
    );
  };

  const renderQuestion = (idx: number) => {
    const q = printableQuestions[idx];
    const qNumber = idx + 1;
    const qMarks = Number(q.marks) || 4;
    const configuredNegativeMark = Number(q.negative_marks);
    const qNeg = Number.isFinite(configuredNegativeMark) ? configuredNegativeMark : 1;
    const uploaded = isUploadedQuestion(q);
    const type = uploaded ? q.question_type : undefined;
    const extraLines = (count: number) => Array.from({ length: count }, (_, line) => <i key={line} className="paper-answer-rule" />);

    return (
      <div className="paper-question-block">
      {/* Question Header Line */}
      <div className="paper-q-header">
        <div className="paper-q-num-box">
          <span className="paper-q-num">Q{qNumber}.</span>
          {isSolutions && q.topic && (
            <span className="paper-q-topic">[{q.topic}]</span>
          )}
        </div>
        <div className="paper-q-marks-box">
          <span className="marks-badge">{qNeg > 0 ? `[${qMarks} M | -${qNeg}]` : `[${qMarks} M]`}</span>
        </div>
      </div>

      {/* Question Body */}
      <div className="paper-q-body">
        <MathRenderer content={type === 'mat' ? matchStem(q) : q.question} />

        {/* Question Diagram / Image */}
        {q.question_image && (
          <div className="paper-q-image-container">
            <img
              src={q.question_image}
              alt={`Question ${qNumber} diagram`}
              className="paper-diagram-img"
              onClick={() => onImageZoom && onImageZoom(q.question_image || '', `Question ${qNumber} Diagram`)}
            />
          </div>
        )}
      </div>

      {type === 'mat' && (
        <div className="paper-match">
          <ol>{Object.entries(q.items || {}).map(([key, text]) => <li key={key}><b>{key}.</b><MathRenderer content={text} inline /></li>)}</ol>
          <ol>{Object.entries(q.matches || {}).map(([key, text]) => <li key={key}><b>{key}.</b><MathRenderer content={text} inline /></li>)}</ol>
        </div>
      )}
      {type === 'msq' && <p className="paper-type-note">{t(q.lang === 'hi' ? 'paper.print.multi.hi' : 'paper.print.multi.en')}</p>}
      {type === 'draw' && !isSolutions && <div className="paper-drawing-space" style={{ height: `${drawingHeight(qMarks)}mm` }} />}

      {/* Options Grid */}
      {(() => {
        const hasValidOptions = Array.isArray(q.options) && q.options.some((opt) => (opt.text && opt.text.trim().length > 0) || (opt.image && opt.image.trim().length > 0));
        if (hasValidOptions) {
          return (
        <div className={`paper-options-grid grid-${columnsMode === "2-col" && optionsLayout === "4-col" ? "2-col" : optionsLayout}`}>
          {q.options?.map((opt) => {
            const displayKey = formatOptionKey(opt.key);
            const isCorrect = isSolutions && isCorrectOption(q, opt.key);

            return (
              <div
                key={opt.key}
                className={`paper-option-item ${isCorrect ? 'option-correct-highlight' : ''}`}
              >
                <span className={`option-letter-badge ${isCorrect ? 'badge-correct' : ''}`}>
                  ({displayKey})
                </span>
                <div className="option-content-text">
                  {opt.text && <MathRenderer content={opt.text} inline />}
                  {opt.image && (
                    <div className="option-img-wrap">
                      <img
                        src={opt.image}
                        alt={`Option ${displayKey}`}
                        className="paper-option-img"
                        onClick={() => onImageZoom && onImageZoom(opt.image || '', `Option (${displayKey}) Diagram`)}
                      />
                    </div>
                  )}
                </div>
                {isCorrect && (
                  <span className="correct-check-icon">✓ Correct</span>
                )}
              </div>
            );
          })}
          {/* True/False for more than 1 mark also asks for a reason. */}
          {!isSolutions && type === 'tf' && qMarks > 1 && <div className="paper-answer-line">{extraLines(answerLines(type, qMarks) - 1)}</div>}
        </div>
          );
        } else {
          // Drawing has its own box and a blank is filled in the sentence.
          if (!isSolutions && (type === 'draw' || type === 'fib')) return null;
          if (!isSolutions && type) {
            return (
              <div className="paper-answer-line">
                <span>{t('paper.print.answerLine')}</span>
                {type === 'mat' ? Object.keys(q.items || {}).map((key) => <span key={key}>{key} – ______</span>) : <><i />{q.unit && <span>{q.unit}</span>}{extraLines(answerLines(type, qMarks) - 1)}</>}
              </div>
            );
          }
          return !isSolutions ? (
            <div className="paper-subjective-space" style={{ margin: '8px 0', fontSize: '0.84rem', color: '#64748B' }}>
              <span>Ans: ____________________________________________________________________</span>
            </div>
          ) : q.correct_answer ? (
            <div className="paper-numerical-answer" style={{ margin: '6px 0', fontSize: '0.86rem', color: '#047857' }}>
              {uploaded ? <>
                <b>{t('paper.print.answer')}</b> <MathRenderer content={answerWithUnit(q)} />
                {q.also_accept?.length ? <small>{t('paper.print.alsoAccept')} <MathRenderer content={q.also_accept.join('; ')} inline /></small> : null}
              </> : <><b>Correct Answer:</b> <MathRenderer content={String(q.correct_answer)} inline /></>}
            </div>
          ) : null;
        }
      })()}

      {/* Step-by-Step Solution & Explanation (Only in Solutions Booklet Mode) */}
      {isSolutions && (
        <div className="paper-solution-box">
          <div className="solution-box-header">
            {uploaded ? <span className="sol-heading">{t('paper.print.solution')}</span> : <>
              <span className="sol-badge">
                Correct: Option ({formatOptionKey(q.correct_option || q.correct_answer || '')})
              </span>
              <span className="sol-heading">Step-by-Step Editorial Solution</span>
            </>}
          </div>
          <div className="solution-box-body">
            {q.solution ? (
              <MathRenderer content={q.solution} />
            ) : (
              <p className="no-sol-text">
                Correct answer confirmed as Option ({formatOptionKey(q.correct_option || q.correct_answer || '')}).
              </p>
            )}

            {q.solution_image && (
              <div className="paper-sol-image-container">
                <img
                  src={q.solution_image}
                  alt={`Solution diagram for Q${qNumber}`}
                  className="paper-diagram-img"
                  onClick={() => onImageZoom && onImageZoom(q.solution_image || '', `Solution ${qNumber} Diagram`)}
                />
              </div>
            )}
          </div>
        </div>
      )}
      </div>
    );
  };

  return (
    <div className={`paper-printable-root ${isSolutions ? 'mode-solutions' : 'mode-paper'} layout-${columnsMode}`}>
      <div className="paper-print-timestamp" aria-label="Printed on">{printTimestamp}</div>
      {/* Watermark (for authentic official exam look) */}
      {metadata.showWatermark !== false && (
        <div className="paper-watermark-layer" aria-hidden="true">
          {Array.from({ length: 9 }, (_, index) => (
            <span className="paper-watermark" key={index}>
              {metadata.watermarkText || brandName}
            </span>
          ))}
        </div>
      )}

      {/* Official Exam Paper Header */}
      <div className="paper-exam-header">
        <div className="header-top-row">
          <div className="exam-logo-box">
            <img
              src={brandLogoSrc}
              alt={`${brandName} logo`}
              className="paper-header-logo"
              style={{ width: logoWidth, height: logoHeight }}
            />
          </div>
          <div className="exam-titles-box">
            <h1 className="exam-institute-name">{metadata.instituteName || brandName}</h1>
            <h2 className="exam-paper-title">{metadata.title || 'Comprehensive Assessment Examination'}</h2>
            {isSolutions && (
              <span className="exam-solutions-tag">TEACHER EVALUATION & DETAILED SOLUTIONS BOOKLET</span>
            )}
          </div>
        </div>

        {/* Exam Meta Specs Grid */}
        <div className="exam-meta-grid">
          <div className="meta-col">
            <span className="meta-label">Class:</span>
            <span className="meta-val">{metadata.class_std || 'All Classes'}</span>
          </div>
          <div className="meta-col">
            <span className="meta-label">{metadata.subjectLabel || 'Subject:'}</span>
            <span className="meta-val">{metadata.subject || 'General'}</span>
          </div>
          <div className="meta-col">
            <span className="meta-label">Time Allowed:</span>
            <span className="meta-val">{metadata.timeAllowed || '60 Mins'}</span>
          </div>
          <div className="meta-col">
            <span className="meta-label">Maximum Marks:</span>
            <span className="meta-val">{totalMarks} Marks</span>
          </div>
          <div className="meta-col">
            <span className="meta-label">Total Questions:</span>
            <span className="meta-val">{totalQuestions} Qs</span>
          </div>
          <div className="meta-col">
            <span className="meta-label">Date:</span>
            <span className="meta-val">{metadata.date || new Date().toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}</span>
          </div>
        </div>

        {/* Candidate Details Box (Student Examination Paper) */}
        {!isSolutions && (
          <div className="candidate-details-box">
            <div className="candidate-field">
              <span className="candidate-label">Candidate Name:</span>
              <span className="candidate-line"></span>
            </div>
            <div className="candidate-field">
              <span className="candidate-label">Roll Number:</span>
              <span className="candidate-line"></span>
            </div>
            <div className="candidate-field">
              <span className="candidate-label">Invigilator Sign:</span>
              <span className="candidate-line"></span>
            </div>
          </div>
        )}

        {/* General Instructions Box */}
        {metadata.instructions && metadata.instructions.length > 0 && (
          <div className="exam-instructions-box">
            <div className="instructions-header">GENERAL INSTRUCTIONS:</div>
            <ol className="instructions-list">
              {metadata.instructions.map((ins, i) => (
                <li key={i}>{ins}</li>
              ))}
            </ol>
          </div>
        )}
      </div>

      {/* Quick Answer Key Matrix for Solutions View */}
      {isSolutions && (
        <div className="quick-answer-matrix">
          <div className="matrix-title">QUICK ANSWER KEY GRID</div>
          <div className="matrix-grid">
            {printableQuestions.map((q, idx) => {
              const uploaded = isUploadedQuestion(q);
              const short = uploaded ? shortAnswer(q, formatOptionKey) : null;
              const rawOpt = q.correct_option || q.correct_answer || '-';
              const formattedOpt = uploaded ? short : formatOptionKey(rawOpt);
              return (
                <div key={`${q._id || q.id}-${idx}`} className="matrix-cell">
                  <span className="cell-num">Q{idx + 1}</span>
                  {/* A model answer is too long for the grid; it is printed with its question. */}
                  <span className="cell-opt">{formattedOpt === null ? t('paper.print.seeBelow') : `(${formattedOpt})`}</span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Questions Flow (Single Column or Dual Column Layout) */}
      <div className={`paper-questions-flow cols-${columnsMode}`}>
        {printableQuestions.map((q, idx) => {
          const [first, last] = questionBlock(printableQuestions, idx);
          // The first part prints the whole case.
          if (idx !== first) return null;
          return (
            <React.Fragment key={`${q._id || q.id}-${idx}`}>
              {renderSectionHeadings(idx)}
              {q.passage ? (
                <section className="paper-case-block">
                  <div className="paper-case-passage">
                    <b>{t(q.lang === 'hi' ? 'paper.print.case.hi' : 'paper.print.case.en', { from: first + 1, to: last + 1 })}</b>
                    <MathRenderer content={q.passage} />
                  </div>
                  {printableQuestions.slice(first, last + 1).map((part, offset) => <React.Fragment key={part._id || part.id}>{renderQuestion(first + offset)}</React.Fragment>)}
                </section>
              ) : renderQuestion(idx)}
            </React.Fragment>
          );
        })}
      </div>

      {/* Official End of Paper Line */}
      <div className="paper-exam-footer">
        <div className="footer-line"></div>
        <div className="footer-text">
          <span>*** END OF EXAMINATION PAPER - {footerText} ***</span>
        </div>
      </div>
    </div>
  );
}
