'use client';

import { useState } from 'react';
import { t } from '@/lib/i18n';
import UploadImportPanel from './UploadImportPanel';
import UploadReviewPanel from './UploadReviewPanel';

/** Class 6-12 question upload (format v1.0): check a file, import it, then review and approve. */
export default function QuestionUploadView({ showToast }: { showToast: (message: string) => void }) {
  const [version, setVersion] = useState(0);
  return (
    <main className="upload-page">
      <header><h1>{t('upload.title')}</h1><p>{t('upload.intro')}</p></header>
      <UploadImportPanel onImported={() => setVersion((value) => value + 1)} />
      <UploadReviewPanel version={version} showToast={showToast} />
    </main>
  );
}
