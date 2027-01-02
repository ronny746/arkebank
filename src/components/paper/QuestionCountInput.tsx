'use client';

import { useState } from 'react';

/** The generator and the uploads API both stop at this size. */
const MAX_QUESTIONS = 180;

/**
 * The number of questions in the paper. Keeps what is being typed, so an
 * emptied box stays empty: jumping to 1 turned a typed "40" into "140".
 */
export default function QuestionCountInput({ value, onCount, ...rest }: {
  value: number;
  onCount: (count: number) => void;
  disabled?: boolean;
  className?: string;
  title?: string;
}) {
  const [text, setText] = useState<string | null>(null);
  return <input
    {...rest}
    type="number" min={1} max={MAX_QUESTIONS} inputMode="numeric" value={text ?? value}
    onFocus={(event) => event.target.select()}
    onChange={(event) => {
      setText(event.target.value);
      const next = Number.parseInt(event.target.value, 10);
      if (next >= 1 && next <= MAX_QUESTIONS) onCount(next);
    }}
    // Leaving the box settles it on the nearest size that is possible.
    onBlur={() => {
      const typed = Number.parseInt(text ?? '', 10);
      if (Number.isFinite(typed)) onCount(Math.min(MAX_QUESTIONS, Math.max(1, typed)));
      setText(null);
    }}
  />;
}
