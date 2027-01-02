'use client';

import React, { useState, useCallback, useEffect, useMemo, useRef } from 'react';
import { 
  QuestionItem, 
  PaperMetadata, 
  PaperBlueprintConfig,
  SavedPaper,
} from '@/types/paper';
import MathRenderer from '../MathRenderer';
import PaperPrintableDocument from './PaperPrintableDocument';
import AiPaperStudioView from './AiPaperStudioView';
import { callApi } from '@/components/upload/upload-client';
import ExamCreatorModal from '../exams/ExamCreatorModal';
import QuotaNote from '../access/QuotaNote';
import type { Quota } from '../access/access-client';
import { paperMarking, QUESTION_TYPE_OPTIONS, resolveQuestionNegativeMarks, type QuestionType } from '@/lib/question-types';
import type { TenantBrand } from '@/lib/tenant';
import { DIFFICULTY_LEVELS, fitSplitToAvailability, hasShortfall, moveSplit, type DifficultyAvailability, type DifficultyLevel } from '@/lib/difficulty-split';
import { t } from '@/lib/i18n';
import { answerWithUnit, groupMixUnits, isCorrectOption, isUploadedQuestion, moveQuestionBlock, questionBlock, type MixRow } from '@/lib/uploaded-paper';
import { isUploadedOnlyType } from '@/lib/question-types';
import type { UploadType } from '@/lib/question-upload';
import UploadMixTable, { postUploads } from './UploadMixTable';
import QuestionCountInput from './QuestionCountInput';
import { 
  Sparkles, 
  Printer, 
  Save, 
  RotateCcw, 
  ArrowUp, 
  ArrowDown, 
  Trash2, 
  RefreshCw, 
  FileText, 
  CheckCircle2, 
  Clock, 
  Award, 
  Layers, 
  Sliders, 
  Eye, 
  ChevronRight, 
  Plus, 
  HelpCircle,
  Copy,
  BookOpen,
  Filter,
  Check,
  Search,
  Zap,
  Target,
  Stethoscope,
  GraduationCap,
  Settings2,
  Calendar,
  Pencil,
  ChevronDown,
  ChevronUp,
  Columns,
  LayoutList,
  Languages,
  ShieldCheck,
  Minimize2,
} from 'lucide-react';

interface PaperGeneratorViewProps {
  classesList: string[];
  subjectsList: string[];
  topicsList: string[];
  onImageZoom: (url: string, title?: string) => void;
  showToast: (msg: string) => void;
  onNavigateToBank: () => void;
  paperId?: string;
  tenant: TenantBrand;
  /** Reports the question count of the active dataset tab (header counter). */
  onDatasetCountChange?: (count: number) => void;
  canExams: boolean;
}

/** Label of a format, including the types only uploaded questions have. */
const questionTypeOption = (id: QuestionType) => {
  if (!isUploadedOnlyType(id)) return QUESTION_TYPE_OPTIONS.find((item) => item.id === id)!;
  const label = t(`upload.type.${id}`);
  return { id, label, shortLabel: label, title: label };
};

/** A part of a case never enters a paper alone: replace it with the whole case. */
const withWholeCases = async (questions: QuestionItem[]) => {
  const cases = new Map<string, Promise<QuestionItem[]>>();
  const lists = await Promise.all(questions.map((question) => {
    if (!question.case_id) return [question];
    // Two ticked parts of one case need only one request.
    const key = `${question.case_id}|${question.lang}`;
    if (!cases.has(key)) cases.set(key, postUploads({ mode: 'case', case_id: question.case_id, lang: question.lang }).then((data) => data.questions));
    return cases.get(key)!;
  }));
  return dedupeQuestions(lists.flat());
};

const dedupeQuestions = (questions: QuestionItem[]) => {
  const seen = new Set<string>();
  return questions.filter((question) => {
    const identity = String(question._id || question.id);
    if (seen.has(identity)) return false;
    seen.add(identity);
    return true;
  });
};

type QuestionUsage = {
  paperId: string;
  title: string;
  updatedAt?: string;
};

type TopicScope = {
  subject: string;
  topic: string;
};

type AssessmentTarget = 'school' | 'competitive';
type AssessmentType = 'viva' | 'chapter' | 'part' | 'full';
type CompetitiveExam = 'JEE Main' | 'JEE Advanced' | 'NEET';
type BlueprintPreset = 'balanced' | 'foundation' | 'advanced' | 'jee_main' | 'neet' | 'cbse';
type BankDataset = 'all' | 'core_en_hi' | 'testlypro' | 'third_dataset' | 'pyq' | 'arke_original';
// Counts are a production snapshot (24 Nov 2026). "All" is derived per portal
// as the sum of the datasets it may show.
const BANK_DATASETS: Array<{ id: BankDataset; label: string; count: number }> = [
  { id: 'all', label: 'All datasets', count: 0 },
  { id: 'core_en_hi', label: 'Core EN/HI', count: 527562 },
  { id: 'testlypro', label: 'TestlyPro', count: 238177 },
  { id: 'third_dataset', label: 'Third dataset', count: 2809775 },
  { id: 'pyq', label: 'PYQ', count: 7799 },
  // Grows as teachers approve uploads, so its count is fetched, not listed here.
  { id: 'arke_original', label: t('paper.dataset.arke_original'), count: 0 },
];

const EXAM_CLASS_VALUE: Record<CompetitiveExam, string> = {
  'JEE Main': 'JM',
  'JEE Advanced': 'JA',
  NEET: 'NEET',
};

const COMPETITIVE_FORMATS: Record<CompetitiveExam, QuestionType[]> = {
  'JEE Main': ['all', 'mcq', 'numerical'],
  'JEE Advanced': ['all', 'mcq', 'numerical'],
  // NEET papers are MCQ-only; offering "Mix" only invited numericals.
  NEET: ['mcq'],
};

const difficultyBand = (difficulty: QuestionItem['difficulty'], pyqMode = false) => {
  const tier = Number(difficulty);
  // PYQ rows only carry Tiers 0–2, shown with the simpler Easy/Medium/Hard scale.
  if (pyqMode) {
    if (tier === 0) return 'Easy · Tier 0';
    if (tier === 1) return 'Medium · Tier 1';
    return `Hard · Tier ${Number.isFinite(tier) ? tier : 2}`;
  }
  if (tier <= 1) return `Easy · Tier ${Number.isFinite(tier) ? tier : 0} (Easy band: 0–1)`;
  if (tier === 2) return 'Moderate · Tier 2';
  if (tier === 3) return 'Tough · Tier 3';
  return 'Expert · Tier 4';
};

// Someone without Core EN/HI starts on the first dataset they do have.
const firstVisibleDataset = (tenant: TenantBrand) => BANK_DATASETS.find(({ id }) => id !== 'all' && !tenant.hiddenDatasets.includes(id))?.id || 'all';

export default function PaperGeneratorView({
  classesList,
  subjectsList,
  topicsList,
  onImageZoom,
  showToast,
  onNavigateToBank,
  paperId,
  tenant,
  onDatasetCountChange,
  canExams,
}: PaperGeneratorViewProps) {
  const [studioSource, setStudioSource] = useState<'bank' | 'ai'>('bank');
  const [quota, setQuota] = useState<Quota | null>(null);
  const loadQuota = useCallback(async () => {
    // Only a notice: the server decides, so the studio works without it too.
    return callApi<{ user: Quota }>('/api/auth/me').then(({ user }) => { setQuota(user); return user; }).catch(() => null);
  }, []);
  useEffect(() => { void loadQuota(); }, [loadQuota, studioSource]);
  // Core EN/HI is the reviewed bank; "All datasets" also mixes the lower-
  // quality third dataset, so it is opt-in rather than the default.
  const [bankDataset, setBankDataset] = useState<BankDataset>(() => firstVisibleDataset(tenant));
  // Active Studio Tab: editor | preview (student paper) | solutions (teacher key)
  const [studioTab, setStudioTab] = useState<'editor' | 'preview' | 'solutions'>('editor');
  const [builderMode, setBuilderMode] = useState<'configure' | 'edit'>('configure');
  const [builderStep, setBuilderStep] = useState<1 | 2 | 3>(1);

  // A blueprint starts with the assessment rule, not a loose collection of
  // fields. Competitive patterns lock their delivery rules; school tests keep
  // the teacher in control where the school pattern permits it.
  const [assessmentTarget, setAssessmentTarget] = useState<AssessmentTarget>('school');
  const [selectedBoard, setSelectedBoard] = useState('CBSE');
  const [selectedStateBoard, setSelectedStateBoard] = useState('UP Board');
  const [stateBoards, setStateBoards] = useState<string[]>(['UP Board', 'MP Board', 'Karnataka Board']);
  const [newStateBoard, setNewStateBoard] = useState('');
  const [stateBoardSaving, setStateBoardSaving] = useState(false);
  const [assessmentType, setAssessmentType] = useState<AssessmentType>('chapter');
  const [competitiveExam, setCompetitiveExam] = useState<CompetitiveExam>('JEE Main');

  // Paper Formatting Options
  const [optionFormat, setOptionFormat] = useState<'abcd' | '1234'>('abcd');
  const [columnsMode, setColumnsMode] = useState<'1-col' | '2-col'>('1-col');
  const [optionsLayout, setOptionsLayout] = useState<'2-col' | '4-col' | '1-col'>('2-col');

  // Generator Blueprint State
  const [selectedClass, setSelectedClass] = useState<string>(classesList[0] || 'Class 12');
  const [selectedSubject, setSelectedSubject] = useState<string>(subjectsList[0] || 'Physics');
  const [selectedSubjects, setSelectedSubjects] = useState<string[]>([subjectsList[0] || 'Physics']);
  const [pickerSubject, setPickerSubject] = useState<string>(subjectsList[0] || 'Physics');
  const [availableClasses, setAvailableClasses] = useState<string[]>([]);
  const [availableSubjects, setAvailableSubjects] = useState<string[]>([]);
  const [availableTopics, setAvailableTopics] = useState<string[]>([]);
  const [taxonomyLoading, setTaxonomyLoading] = useState<boolean>(true);
  const [taxonomyError, setTaxonomyError] = useState<string>('');
  const [topicSelections, setTopicSelections] = useState<TopicScope[]>([]);
  const [selectingFullSyllabus, setSelectingFullSyllabus] = useState(false);
  const [chapterSearch, setChapterSearch] = useState<string>('');
  const [showAllTopics, setShowAllTopics] = useState(false);
  const [manualQuestionId, setManualQuestionId] = useState<string>('');
  const [addingQuestion, setAddingQuestion] = useState<boolean>(false);
  const [previewTopic, setPreviewTopic] = useState<string>('');
  const [previewSelectedScope, setPreviewSelectedScope] = useState(false);
  const [topicPreviewQuestions, setTopicPreviewQuestions] = useState<QuestionItem[]>([]);
  const [checkedPreviewIds, setCheckedPreviewIds] = useState<string[]>([]);
  const [previewLoading, setPreviewLoading] = useState<boolean>(false);
  const [previewLoadingMore, setPreviewLoadingMore] = useState<boolean>(false);
  const [previewNextCursor, setPreviewNextCursor] = useState<string | null>(null);
  const [previewHasMore, setPreviewHasMore] = useState(false);
  const previewRequestController = useRef<AbortController | null>(null);
  const topicScopeRef = useRef<string>('');
  const multiSubjectPlanInitializedRef = useRef<string>('');
  const selectedSubjectsRef = useRef<string[]>(selectedSubjects);
  const [totalQuestions, setTotalQuestions] = useState<number>(25);
  const [timeAllowed, setTimeAllowed] = useState<string>('60 Mins');
  const [examTitle, setExamTitle] = useState<string>('Comprehensive Assessment Test 2026');
  const [instituteName, setInstituteName] = useState<string>(tenant.paperInstituteName);
  const [instituteLogoUrl, setInstituteLogoUrl] = useState<string>('');
  const [watermarkText, setWatermarkText] = useState<string>(tenant.portalName);
  const [showWatermark, setShowWatermark] = useState(true);
  const [paperBrandSaving, setPaperBrandSaving] = useState(false);
  // The studio opens on a school paper, so start with the school marking.
  const [marksPerQuestion, setMarksPerQuestion] = useState<number>(1);
  const [negativeMarks, setNegativeMarks] = useState<number>(0);
  const [selectedLang, setSelectedLang] = useState<'en' | 'hi'>('en');
  const [switchingLang, setSwitchingLang] = useState(false);
  const [pyqOnly, setPyqOnly] = useState<boolean>(false);
  const [hasImageOnly, setHasImageOnly] = useState<boolean>(false);
  const [questionType, setQuestionType] = useState<QuestionType>('all');
  const [availableQuestionTypes, setAvailableQuestionTypes] = useState<QuestionType[]>(['all']);
  const [selectedPreset, setSelectedPreset] = useState<BlueprintPreset | ''>('');
  // A teacher may intentionally clear the multi-subject scope. Keep that
  // choice through a taxonomy refresh instead of silently restoring all
  // available subjects.
  const hasSubjectSelectionBeenEditedRef = useRef(false);
  const taxonomyRequestRef = useRef(0);

  useEffect(() => {
    selectedSubjectsRef.current = selectedSubjects;
  }, [selectedSubjects]);

  // Chapters are dataset-specific labels. Never carry an old source's chapter
  // scope into a newly selected bank, where it can produce a misleading empty
  // question picker.
  useEffect(() => {
    setTopicSelections([]);
    setPreviewTopic('');
    setPreviewSelectedScope(false);
    setTopicPreviewQuestions([]);
    setCheckedPreviewIds([]);
    setPreviewNextCursor(null);
    setPreviewHasMore(false);
  }, [bankDataset]);

  useEffect(() => {
    const controller = new AbortController();
    const token = localStorage.getItem('arke_token');
    void fetch('/api/profile/paper-brand', { headers: token ? { Authorization: `Bearer ${token}` } : {}, credentials: 'include', signal: controller.signal })
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok || !data.profile || controller.signal.aborted) return;
        const profile = data.profile as { instituteName?: string; logoUrl?: string; watermarkText?: string; showWatermark?: boolean };
        if (profile.instituteName) setInstituteName(profile.instituteName);
        setInstituteLogoUrl(profile.logoUrl || '');
        setWatermarkText(profile.watermarkText || tenant.portalName);
        setShowWatermark(profile.showWatermark !== false);
      }).catch(() => undefined);
    return () => controller.abort();
  }, [tenant.portalName]);

  const isCompetitive = assessmentTarget === 'competitive';
  // Uploaded questions are chosen by type, marks and level, by hand or by percentage.
  const isUploadMix = bankDataset === 'arke_original' && !isCompetitive;
  const activeBoardName = selectedBoard === 'State board' ? selectedStateBoard : selectedBoard;
  // Combined Part tests and Full-syllabus papers can span multiple subjects.
  // Competitive variants add official count/time rules on top of the same flow.
  const isMultiSubjectExam = assessmentType === 'part' || assessmentType === 'full';
  // JEE Advanced starts with the PCM scope selected, but faculty can tailor
  // the question-bank paper to a smaller subject scope when needed.
  const isJeeAdvancedPlan = isMultiSubjectExam && isCompetitive && competitiveExam === 'JEE Advanced';
  const hasLockedFullSyllabusSubjects = isCompetitive && assessmentType === 'full' && competitiveExam !== 'JEE Advanced';
  const minimumSubjectsForPart = 1;
  const selectedTopics = useMemo(
    () => [...new Set(topicSelections.map((selection) => selection.topic))],
    [topicSelections],
  );
  const selectedScopeGroups = useMemo(() => {
    const groups = new Map<string, number>();
    topicSelections.forEach(({ subject }) => groups.set(subject, (groups.get(subject) || 0) + 1));
    return [...groups.entries()].map(([subject, count]) => ({ subject, count }));
  }, [topicSelections]);
  // A persisted/returned plan can have selected chapters without an active
  // preview tab. Treat that state as a combined preview so the question pane
  // never falls back to an empty instruction screen.
  const isCombinedPreview = previewSelectedScope || (!previewTopic && topicSelections.length > 0);
  const activePreviewScopes = useMemo(() => {
    if (isCombinedPreview) return topicSelections;
    return previewTopic ? [{ subject: pickerSubject, topic: previewTopic }] : [];
  }, [isCombinedPreview, pickerSubject, previewTopic, topicSelections]);
  const activePreviewScopeKey = useMemo(
    () => activePreviewScopes.map((scope) => `${scope.subject}::${scope.topic}`).join('|'),
    [activePreviewScopes],
  );
  const hasPreviewScope = activePreviewScopes.length > 0;
  const eligibleSubjects = useMemo(() => {
    if (selectedClass === 'NEET') return availableSubjects.filter(subject => ['Physics', 'Chemistry', 'Biology'].includes(subject));
    if (['JM', 'JA', 'JEE Main', 'JEE Advanced'].includes(selectedClass)) return availableSubjects.filter(subject => ['Physics', 'Chemistry', 'Mathematics'].includes(subject));
    return availableSubjects;
  }, [selectedClass, availableSubjects]);

  // Covers a page restored while a combined plan is already selected
  // (including a hot refresh). Initialise it once per assessment/class/type;
  // later teacher removals remain respected.
  useEffect(() => {
    if (!isMultiSubjectExam || eligibleSubjects.length < 1) return;
    const planKey = `${assessmentTarget}|${competitiveExam}|${selectedClass}|${assessmentType}`;
    const shouldStartWithAllSubjects = isCompetitive || assessmentType === 'part';
    const initialSubjects = hasLockedFullSyllabusSubjects || shouldStartWithAllSubjects
      ? eligibleSubjects
      : eligibleSubjects.slice(0, 1);
    const lockedScopeNeedsSync = hasLockedFullSyllabusSubjects && (
      selectedSubjects.length !== initialSubjects.length || initialSubjects.some((subject) => !selectedSubjects.includes(subject))
    );
    if (lockedScopeNeedsSync) {
      setSelectedSubjects(initialSubjects);
      setSelectedSubject(initialSubjects[0]);
      setPickerSubject(initialSubjects[0]);
      return;
    }
    if (multiSubjectPlanInitializedRef.current === planKey) return;
    multiSubjectPlanInitializedRef.current = planKey;
    hasSubjectSelectionBeenEditedRef.current = false;
    if (initialSubjects.length && selectedSubjects.length === 0) {
      setSelectedSubjects(initialSubjects);
      setSelectedSubject(initialSubjects[0]);
      setPickerSubject(initialSubjects[0]);
    }
  }, [assessmentTarget, assessmentType, competitiveExam, eligibleSubjects, hasLockedFullSyllabusSubjects, isCompetitive, isMultiSubjectExam, selectedClass, selectedSubjects.length]);

  const assessmentRule = useMemo(() => {
    if (!isCompetitive) {
      return {
        locked: false,
        duration: null,
        count: null,
        formats: assessmentType === 'viva' ? (['mcq'] as QuestionType[]) : null,
        summary: assessmentType === 'viva'
          ? 'Viva uses objective questions. You choose the time and question count.'
          : assessmentType === 'full'
            ? 'Full-syllabus board paper keeps your chosen duration and question count. Select the complete syllabus in Step 2.'
            : 'You control duration, question count and chapter scope for this school assessment.',
      };
    }

    const subjectCount = Math.max(1, selectedSubjects.length);
    if (assessmentType === 'full') {
      const fullCount = competitiveExam === 'NEET' ? 180 : competitiveExam === 'JEE Main' ? 75 : 18 * subjectCount;
      const fullSummary = competitiveExam === 'JEE Advanced'
        ? `JEE Advanced full syllabus: 3 hours. PCM is selected by default; tailor the subject scope if required.`
        : `${competitiveExam} full syllabus: 3 hours and the official pattern are fixed.`;
      const fullFormats: QuestionType[] = competitiveExam === 'NEET' ? ['mcq'] : competitiveExam === 'JEE Main' ? ['all', 'mcq'] : COMPETITIVE_FORMATS[competitiveExam];
      return { locked: true, duration: '180 Mins', count: fullCount, formats: fullFormats, summary: fullSummary };
    }
    if (assessmentType === 'chapter') {
      const chapterCount = competitiveExam === 'NEET'
        ? (selectedSubject === 'Biology' ? 90 : 45)
        : competitiveExam === 'JEE Advanced' ? 18 : 25;
      // Chapter tests start from the exam's usual size but stay editable, so
      // a 20-question NEET chapter drill is possible. Format stays exam-valid.
      return { locked: false, defaultsOnly: true, duration: '60 Mins', count: chapterCount, formats: COMPETITIVE_FORMATS[competitiveExam], summary: t('paper.rules.chapterEditable', { exam: competitiveExam }) };
    }
    const minutes = competitiveExam === 'JEE Advanced'
      ? 180
      : subjectCount * 60;
    const perSubject = competitiveExam === 'NEET'
      ? selectedSubjects.reduce((sum, subject) => sum + (subject === 'Biology' ? 90 : 45), 0)
      : competitiveExam === 'JEE Advanced' ? 18 * subjectCount : 25 * subjectCount;
    return { locked: true, duration: `${minutes} Mins`, count: perSubject, formats: COMPETITIVE_FORMATS[competitiveExam], summary: competitiveExam === 'JEE Advanced' ? `JEE Advanced Part test: ${subjectCount} selected subject${subjectCount === 1 ? '' : 's'} · 18 questions per subject.` : `${competitiveExam} part test: ${subjectCount} selected subject${subjectCount === 1 ? '' : 's'} determine duration and count.` };
  }, [assessmentType, competitiveExam, isCompetitive, selectedSubject, selectedSubjects]);

  // Board/theory papers should not imply a penalty that their pattern does not
  // prescribe. JEE Main and NEET objective questions use the standard +4/−1
  // scoring model; the field is therefore shown only for those patterns.
  // JEE Advanced objective questions carry a penalty too (single-correct
  // MCQ: +3 / −1), so it is no longer forced to 0.
  const supportsNegativeMarking = isCompetitive
    && (competitiveExam === 'JEE Main' || competitiveExam === 'NEET' || competitiveExam === 'JEE Advanced')
    && questionType !== 'subjective'
    && questionType !== 'true_false';

  useEffect(() => {
    if (!supportsNegativeMarking) {
      setNegativeMarks(0);
      return;
    }
    setNegativeMarks((current) => current > 0 ? current : 1);
  }, [supportsNegativeMarking]);

  const blueprintMissingRequirements = useMemo(() => {
    const missing: string[] = [];
    if (!selectedClass) missing.push('target class');
    if (!isCompetitive && !activeBoardName) missing.push('board');
    if (isCompetitive && !competitiveExam) missing.push('target exam');
    if (taxonomyLoading && eligibleSubjects.length === 0) missing.push('subjects to finish loading');
    else if (!selectedSubjects.length) missing.push('at least one subject');
    if (!examTitle.trim()) missing.push('exam title');
    if (!instituteName.trim()) missing.push('institute name');
    if (!assessmentRule.locked && (!Number.isFinite(totalQuestions) || totalQuestions < 1)) missing.push('question count');
    if (!assessmentRule.locked && !timeAllowed.trim()) missing.push('duration');
    return missing;
  }, [activeBoardName, assessmentRule.locked, competitiveExam, eligibleSubjects.length, examTitle, instituteName, isCompetitive, selectedClass, selectedSubjects.length, taxonomyLoading, timeAllowed, totalQuestions]);
  const isBlueprintComplete = blueprintMissingRequirements.length === 0;
  const hasRequiredChapterScope = assessmentType !== 'chapter' || topicSelections.length > 0;

  const goToQuestionPicker = () => {
    if (!isBlueprintComplete) {
      showToast(`Complete the blueprint first: ${blueprintMissingRequirements.join(', ')}.`);
      return;
    }
    setBuilderStep(2);
  };

  const patternOptions = useMemo(() => {
    if (isUploadMix) return [...new Set([...availableQuestionTypes, questionType])].map(questionTypeOption);
    const formats = assessmentRule.formats;
    const base = formats
      ? QUESTION_TYPE_OPTIONS.filter((item) => formats.includes(item.id))
      : QUESTION_TYPE_OPTIONS.filter((item) => availableQuestionTypes.includes(item.id));
    const cbseMaths = !isCompetitive && selectedBoard === 'CBSE' && selectedSubjects.includes('Mathematics');
    const withCbseNumerical = cbseMaths && !base.some((item) => item.id === 'numerical')
      ? [...base, QUESTION_TYPE_OPTIONS.find((item) => item.id === 'numerical')!]
      : base;
    // A taxonomy request can temporarily have no result while the teacher is
    // switching subject/class. Keep their explicit Blueprint choice visible;
    // do not quietly change MCQ-only into a mixed paper.
    if (!withCbseNumerical.some((item) => item.id === questionType)) {
      const selected = QUESTION_TYPE_OPTIONS.find((item) => item.id === questionType);
      return selected ? [selected, ...withCbseNumerical] : withCbseNumerical;
    }
    return withCbseNumerical;
  }, [assessmentRule.formats, availableQuestionTypes, isCompetitive, isUploadMix, questionType, selectedBoard, selectedSubjects]);

  useEffect(() => {
    if (assessmentTarget !== 'school' || selectedBoard !== 'State board') return;
    const controller = new AbortController();
    const token = localStorage.getItem('arke_token');
    void fetch('/api/boards', {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      credentials: 'include',
      signal: controller.signal,
    }).then(async (response) => {
      const data = await response.json();
      if (!response.ok || !Array.isArray(data.boards)) throw new Error(data.error || 'Could not load state boards.');
      setStateBoards(data.boards);
      if (!data.boards.includes(selectedStateBoard)) setSelectedStateBoard(data.boards[0] || 'UP Board');
    }).catch((error) => {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      showToast(error instanceof Error ? error.message : 'Could not load state boards.');
    });
    return () => controller.abort();
  }, [assessmentTarget, selectedBoard, selectedStateBoard, showToast]);

  const addStateBoard = async () => {
    const name = newStateBoard.trim();
    if (!name) return;
    setStateBoardSaving(true);
    try {
      const token = localStorage.getItem('arke_token');
      const response = await fetch('/api/boards', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        credentials: 'include',
        body: JSON.stringify({ name }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not add the state board.');
      const boardName = String(data.name || name);
      setStateBoards((current) => Array.from(new Set([...current, boardName])).sort());
      setSelectedStateBoard(boardName);
      setNewStateBoard('');
      showToast(`${boardName} is available for future papers.`);
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Could not add the state board.');
    } finally {
      setStateBoardSaving(false);
    }
  };

  // Locked rules are re-applied whenever they change. Chapter-test defaults
  // are applied once per exam/subject, then the teacher may edit them.
  const appliedRuleDefaultsRef = useRef('');
  useEffect(() => {
    if (assessmentRule.formats && !assessmentRule.formats.includes(questionType)) setQuestionType(assessmentRule.formats[0]);
    if (!assessmentRule.locked) {
      const defaultsKey = `${competitiveExam}|${assessmentType}|${selectedSubject}`;
      if (!('defaultsOnly' in assessmentRule && assessmentRule.defaultsOnly) || appliedRuleDefaultsRef.current === defaultsKey) return;
      appliedRuleDefaultsRef.current = defaultsKey;
    }
    if (assessmentRule.duration) setTimeAllowed(assessmentRule.duration);
    if (assessmentRule.count) setTotalQuestions(assessmentRule.count);
  }, [assessmentRule, assessmentType, competitiveExam, questionType, selectedSubject]);

  // Default marking per target: competitive objective papers use +4/−1;
  // school papers default to 1 mark and no negative marking.
  const applyTargetMarking = (target: AssessmentTarget) => {
    setMarksPerQuestion(target === 'school' ? 1 : 4);
    setNegativeMarks(target === 'school' ? 0 : 1);
  };

  const selectCompetitiveExam = (exam: CompetitiveExam) => {
    if (assessmentTarget !== 'competitive') applyTargetMarking('competitive');
    setAssessmentTarget('competitive');
    setCompetitiveExam(exam);
    setSelectedClass(EXAM_CLASS_VALUE[exam]);
    setSelectedSubjects([]);
    setSelectedSubject('');
    setAvailableSubjects([]);
    setAvailableTopics([]);
    setPickerSubject('');
    setTopicSelections([]);
    setPreviewTopic('');
    setTopicPreviewQuestions([]);
  };

  const selectSchoolTarget = () => {
    if (assessmentTarget !== 'school') applyTargetMarking('school');
    setAssessmentTarget('school');
    if (['NEET', 'JM', 'JA', 'JEE Main', 'JEE Advanced', 'Competitive Exam'].includes(selectedClass)) {
      const fallbackClass = availableClasses.find((item) => !['NEET', 'JM', 'JA', 'JEE Main', 'JEE Advanced', 'Competitive Exam'].includes(item)) || classesList[0] || 'Class 12';
      setSelectedClass(fallbackClass);
      setSelectedSubjects([]);
      setSelectedSubject('');
      setAvailableSubjects([]);
      setAvailableTopics([]);
      setPickerSubject('');
      setTopicSelections([]);
      setPreviewTopic('');
      setTopicPreviewQuestions([]);
    }
  };

  const selectAssessmentType = (type: AssessmentType) => {
    setAssessmentType(type);
    if (type !== 'part' && type !== 'full') return;

    // Part tests begin broad; a school full-syllabus paper starts with one
    // subject so it never silently turns into an all-subject paper.
    const combinedSubjects = eligibleSubjects.length ? eligibleSubjects : selectedSubjects;
    if (!combinedSubjects.length) return;
    const nextSubjects = isCompetitive || type === 'part' ? combinedSubjects : combinedSubjects.slice(0, 1);
    setSelectedSubjects(nextSubjects);
    setSelectedSubject(nextSubjects[0]);
    setPickerSubject(nextSubjects[0]);
  };

  // The split the teacher sees is what is sent. Moving one level changes the
  // nearest one only, so the total is always 100 and a 100% tough paper stays so.
  const [easyPct, setEasyPct] = useState<number>(30);
  const [medPct, setMedPct] = useState<number>(50);
  const [hardPct, setHardPct] = useState<number>(20);
  const includesExpertTier = !isCompetitive || competitiveExam === 'JEE Advanced';
  // On by default: most papers stopped because one level had too few questions.
  const [autoFillLevels, setAutoFillLevels] = useState(true);
  const updateDifficulty = (level: DifficultyLevel, rawValue: string) => {
    const next = moveSplit({ easy: easyPct, medium: medPct, hard: hardPct }, level, Number(rawValue));
    setEasyPct(next.easy);
    setMedPct(next.medium);
    setHardPct(next.hard);
  };

  // Active Questions in Paper
  const [paperQuestions, setPaperQuestions] = useState<QuestionItem[]>([]);
  const [activePaperId, setActivePaperId] = useState<string | null>(null);
  const [activePaperCreatedAt, setActivePaperCreatedAt] = useState<string | null>(null);
  const [questionUsage, setQuestionUsage] = useState<Record<string, QuestionUsage[]>>({});
  // Only a saved paper with its own list (AI papers) sets this; every other
  // paper gets a list worked out from the marks its questions really carry.
  const [ownInstructions, setOwnInstructions] = useState<string[] | null>(null);
  const hasUploaded = paperQuestions.some(isUploadedQuestion);
  const marking = paperMarking(paperQuestions);
  // What the generator must not pick again, and what its subject plan already has.
  const inPaperForPlan = useMemo(() => paperQuestions.map((question) => ({
    id: String(question._id || question.id), subject: question.subject || '', format: question.options?.length ? 'mcq' : 'numerical',
  })), [paperQuestions]);
  const paperInstructions = (!hasUploaded && ownInstructions) || [
    t('paper.instructions.compulsory'),
    marking.marks === null ? t('paper.instructions.marks') : t('paper.instructions.marksEach', { marks: marking.marks }),
    marking.penalty === null
      ? t('paper.instructions.penaltyVaries')
      : marking.penalty > 0 ? t('paper.instructions.penaltyEach', { marks: marking.penalty }) : t('paper.instructions.noPenalty'),
    ...(hasUploaded ? [] : [t('paper.instructions.noCalculator')]),
  ];

  // Loading States
  const [generating, setGenerating] = useState<boolean>(false);
  const [generationError, setGenerationError] = useState<{ message: string; available?: number; requested?: number } | null>(null);
  const [swappingId, setSwappingId] = useState<string | number | null>(null);
  const [saving, setSaving] = useState<boolean>(false);
  const [examCreatorOpen, setExamCreatorOpen] = useState(false);
  const [studioFocusMode, setStudioFocusMode] = useState(false);

  // Editing a completed paper is a focused faculty task. Default it to the
  // full-screen studio, while keeping an explicit exit control in the toolbar.
  useEffect(() => {
    if (builderMode === 'edit') setStudioFocusMode(true);
  }, [builderMode]);

  // Deep-linking a saved paper fetches its authoritative MongoDB document
  // after navigation, so Studio opens directly in final edit mode.
  useEffect(() => {
    if (!paperId) return;
    const controller = new AbortController();
    const loadPaperForEditing = async () => {
      try {
        const token = localStorage.getItem('arke_token');
        const response = await fetch(`/api/paper/saved/${encodeURIComponent(paperId)}`, {
          headers: token ? { Authorization: `Bearer ${token}` } : {},
          credentials: 'include',
          signal: controller.signal,
          cache: 'no-store',
        });
        const data = await response.json();
        if (!response.ok || !data.paper) throw new Error(data.error || 'Could not load this saved paper.');
        if (controller.signal.aborted) return;
        const paper = data.paper as SavedPaper;
        setPaperQuestions(dedupeQuestions(paper.questions || []));
        setActivePaperId(paper.id);
        setActivePaperCreatedAt(paper.createdAt || null);
        setExamTitle(paper.title || 'Untitled paper');
        setInstituteName(paper.instituteName || tenant.paperInstituteName);
        setTimeAllowed(paper.timeAllowed || '60 Mins');
        setSelectedClass(paper.class_std || 'all');
        setSelectedSubject(paper.subject || 'all');
        // The calculator line marks our own list. Older papers saved it with a
        // fixed +4 / −1, so it is worked out again instead of being reused.
        setOwnInstructions(paper.instructions?.includes(t('paper.instructions.noCalculator')) ? null : paper.instructions || []);
        setBuilderMode('edit');
        setStudioTab('editor');
      } catch (error) {
        if (!controller.signal.aborted) showToast(error instanceof Error ? error.message : 'Could not load this saved paper.');
      }
    };
    void loadPaperForEditing();
    return () => controller.abort();
  }, [paperId]);

  // Editing single question state via EditTaggingModal
  const [replacementIndex, setReplacementIndex] = useState<number | null>(null);
  // Difficulty filter for the Replace picker ('all' | Easy 0–1 | Moderate 2 | Tough 3–4).
  const [replaceBand, setReplaceBand] = useState<'all' | 'easy' | 'medium' | 'hard'>('all');
  const [openSolutions, setOpenSolutions] = useState<Record<string | number, boolean>>({});

  // A saved-paper lookup is deliberately separate from the question picker:
  // it adds a lightweight reuse warning without exposing other paper content.
  useEffect(() => {
    const questionIds = [...new Set(paperQuestions.map((question) => String(question._id || question.id)).filter(Boolean))];
    if (!questionIds.length) {
      setQuestionUsage({});
      return;
    }

    const controller = new AbortController();
    const loadQuestionUsage = async () => {
      try {
        const token = localStorage.getItem('arke_token');
        const response = await fetch('/api/paper/usage', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
          credentials: 'include',
          signal: controller.signal,
          body: JSON.stringify({ questionIds, excludePaperId: activePaperId }),
        });
        const data = await response.json();
        if (response.ok && data.success && !controller.signal.aborted) setQuestionUsage(data.usage || {});
      } catch (error) {
        if (!controller.signal.aborted) console.warn('Question reuse check unavailable', error);
      }
    };
    void loadQuestionUsage();
    return () => controller.abort();
  }, [paperQuestions, activePaperId]);

  // Load topics dynamically when class/subject changes
  useEffect(() => {
    // AI Studio has its own prompt-only source. Do not keep refreshing question
    // bank taxonomy in the background while the faculty member is composing an
    // AI brief.
    if (studioSource !== 'bank') return;
    const controller = new AbortController();
    const requestId = ++taxonomyRequestRef.current;
    async function fetchDynamicTopics() {
      // Keep the previous valid taxonomy visible during later filter changes.
      // Only the first load owns the full skeleton, preventing a distracting
      // loading flash after every subject, format, or scope adjustment.
      if (!selectedSubjectsRef.current.length) setTaxonomyLoading(true);
      setTaxonomyError('');
      try {
        const token = localStorage.getItem('arke_token');
        const headers: Record<string, string> = {};
        if (token) headers['Authorization'] = `Bearer ${token}`;

        const res = await fetch(
          `/api/filters?dataset=${bankDataset}&class_std=${encodeURIComponent(selectedClass)}&subject=${encodeURIComponent(pickerSubject)}&lang=${selectedLang}&withQuestions=true${isCompetitive ? '&format_scope=assessment' : ''}`,
          { headers, credentials: 'include', signal: controller.signal }
        );
        if (!res.ok) throw new Error('Could not load available subjects and chapters.');
        if (res.ok) {
          const data = await res.json();
          // A fast target/class switch may finish requests out of order. Only
          // the newest taxonomy response may change a blueprint choice.
          if (controller.signal.aborted || requestId !== taxonomyRequestRef.current) return;
          if (Array.isArray(data.classes) && data.classes.length > 0) {
            setAvailableClasses(data.classes);
            if (!data.classes.includes(selectedClass)) setSelectedClass(data.classes[0]);
          }
          if (Array.isArray(data.subjects)) {
            setAvailableSubjects(data.subjects);
            const returnedSubjects = data.subjects as string[];
            // The taxonomy response contains every subject that has questions.
            // Preserve a teacher's multi-subject Part-test selection instead of
            // reducing it to the minimum requirement whenever a subject tab
            // refreshes. On first load, seed a Part test with every valid
            // subject so the multi-select state is visible immediately.
            const eligible = selectedClass === 'NEET'
              ? returnedSubjects.filter((subject) => ['Physics', 'Chemistry', 'Biology'].includes(subject))
              : ['JM', 'JA', 'JEE Main', 'JEE Advanced'].includes(selectedClass)
                ? returnedSubjects.filter((subject) => ['Physics', 'Chemistry', 'Mathematics'].includes(subject))
                : returnedSubjects;
            const retainedSubjects = selectedSubjectsRef.current.filter((subject) => eligible.includes(subject));
            const nextSubjects = isMultiSubjectExam
              ? (retainedSubjects.length ? retainedSubjects : (hasSubjectSelectionBeenEditedRef.current ? [] : eligible))
              : (retainedSubjects.length ? [retainedSubjects[0]] : eligible.slice(0, 1));
            if (nextSubjects.join('|') !== selectedSubjectsRef.current.join('|')) setSelectedSubjects(nextSubjects);
            setSelectedSubject(nextSubjects[0] || '');
            if (!nextSubjects.includes(pickerSubject)) setPickerSubject(nextSubjects[0] || '');
          }
          if (Array.isArray(data.questionTypes)) {
            const nextTypes = data.questionTypes.filter((type: unknown): type is QuestionType =>
              isUploadedOnlyType(type) || QUESTION_TYPE_OPTIONS.some((option) => option.id === type),
            );
            setAvailableQuestionTypes(nextTypes.length ? nextTypes : ['all']);
            // Availability is informative only. The teacher-selected format is
            // the source of truth for preview and generation. Falling back to
            // "all" here caused MCQ-only blueprints to show mixed questions.
          }
          setShowAllTopics(false);
          const nextScope = `${selectedClass}|${selectedLang}`;
          const scopeChanged = Boolean(topicScopeRef.current) && topicScopeRef.current !== nextScope;
          topicScopeRef.current = nextScope;

          if (scopeChanged) {
            // A class or language change creates a new blueprint. Switching the
            // subject tab must not silently throw away chapters picked earlier.
            setTopicSelections([]);
            setPreviewTopic('');
            setPreviewSelectedScope(false);
            setTopicPreviewQuestions([]);
          }

          if (Array.isArray(data.topics) && data.topics.length > 0) {
            setAvailableTopics(data.topics);
          } else {
            setAvailableTopics([]);
          }
        }
      } catch (err) {
        if (!controller.signal.aborted) {
          console.error('Error fetching topics:', err);
          setTaxonomyError('Available subjects could not be loaded. Try again in a moment.');
        }
      } finally {
        if (!controller.signal.aborted) setTaxonomyLoading(false);
      }
    }
    void fetchDynamicTopics();
    return () => controller.abort();
  }, [bankDataset, studioSource, pickerSubject, selectedClass, selectedLang, isMultiSubjectExam, isCompetitive, isJeeAdvancedPlan]);

  // Filtered topics based on search input
  const filteredTopics = useMemo(() => {
    if (!chapterSearch.trim()) return availableTopics;
    const term = chapterSearch.toLowerCase().trim();
    return availableTopics.filter((t) => t.toLowerCase().includes(term));
  }, [availableTopics, chapterSearch]);
  const visibleTopics = useMemo(() => chapterSearch.trim() || showAllTopics ? filteredTopics : filteredTopics.slice(0, 18), [chapterSearch, filteredTopics, showAllTopics]);
  const noChapterDataForSubject = !taxonomyLoading && !taxonomyError && Boolean(pickerSubject) && availableTopics.length === 0;

  // Apply Blueprint Presets. Each preset fully defines the paper (target,
  // exam/board, class, test type, subjects, format, count, duration, marking
  // and split) and clears any earlier chapter scope, so the result never
  // depends on what was selected before.
  type PresetSpec = {
    target: AssessmentTarget;
    exam?: CompetitiveExam;
    className: string;
    type: AssessmentType;
    subjects: string[];
    format: QuestionType;
    count: number;
    duration: string;
    marks: number;
    negative: number;
    split: [number, number, number];
    title: string;
  };
  const PRESETS: Record<BlueprintPreset, PresetSpec> = {
    balanced: { target: 'school', className: 'Class 10', type: 'chapter', subjects: ['Science'], format: 'all', count: 25, duration: '60 Mins', marks: 1, negative: 0, split: [30, 50, 20], title: 'Science Balanced Assessment' },
    foundation: { target: 'school', className: 'Class 9', type: 'chapter', subjects: ['Science'], format: 'mcq', count: 20, duration: '45 Mins', marks: 1, negative: 0, split: [60, 40, 0], title: 'Science Foundation Concept Test' },
    cbse: { target: 'school', className: 'Class 12', type: 'full', subjects: ['Physics'], format: 'all', count: 35, duration: '180 Mins', marks: 3, negative: 0, split: [45, 45, 10], title: 'CBSE Board Pattern Mock - Physics' },
    jee_main: { target: 'competitive', exam: 'JEE Main', className: EXAM_CLASS_VALUE['JEE Main'], type: 'full', subjects: ['Physics', 'Chemistry', 'Mathematics'], format: 'all', count: 75, duration: '180 Mins', marks: 4, negative: 1, split: [25, 50, 25], title: 'JEE Main Full Mock Test' },
    neet: { target: 'competitive', exam: 'NEET', className: EXAM_CLASS_VALUE.NEET, type: 'full', subjects: ['Physics', 'Chemistry', 'Biology'], format: 'mcq', count: 180, duration: '180 Mins', marks: 4, negative: 1, split: [40, 45, 15], title: 'NEET Full Mock Test' },
    advanced: { target: 'competitive', exam: 'JEE Advanced', className: EXAM_CLASS_VALUE['JEE Advanced'], type: 'chapter', subjects: ['Physics'], format: 'mcq', count: 18, duration: '60 Mins', marks: 3, negative: 1, split: [15, 45, 40], title: 'JEE Advanced Ranker Test - Physics' },
  };
  const applyPreset = (preset: BlueprintPreset) => {
    const spec = PRESETS[preset];
    setAssessmentTarget(spec.target);
    if (spec.exam) setCompetitiveExam(spec.exam);
    if (spec.target === 'school') setSelectedBoard('CBSE');
    setSelectedClass(spec.className);
    setAssessmentType(spec.type);
    // The teacher (via the preset) chose these subjects; a taxonomy refresh
    // must not replace them.
    hasSubjectSelectionBeenEditedRef.current = true;
    setSelectedSubjects(spec.subjects);
    setSelectedSubject(spec.subjects[0]);
    setPickerSubject(spec.subjects[0]);
    setTopicSelections([]);
    setPreviewTopic('');
    setPreviewSelectedScope(false);
    setTopicPreviewQuestions([]);
    setQuestionType(spec.format);
    setTotalQuestions(spec.count);
    setTimeAllowed(spec.duration);
    setMarksPerQuestion(spec.marks);
    setNegativeMarks(spec.negative);
    setEasyPct(spec.split[0]);
    setMedPct(spec.split[1]);
    setHardPct(spec.split[2]);
    setExamTitle(spec.title);
    setSelectedPreset(preset);
    showToast(t('paper.preset.loaded'));
  };

  const handleToggleTopic = (topicName: string) => {
    const exists = topicSelections.some((selection) => selection.subject === pickerSubject && selection.topic === topicName);
    if (exists) {
      setPreviewTopic(topicName);
      setPreviewSelectedScope(false);
      return;
    }

    const nextSelections = [...topicSelections, { subject: pickerSubject, topic: topicName }];
    setTopicSelections(nextSelections);
    // The first chapter opens directly. Every additional chapter switches to
    // the combined scope so the teacher immediately reviews the real pool.
    setPreviewSelectedScope(nextSelections.length > 1);
    setPreviewTopic(nextSelections.length > 1 ? '' : topicName);
  };

  const handleInspectScope = (scope: TopicScope) => {
    setPickerSubject(scope.subject);
    setPreviewTopic(scope.topic);
    setPreviewSelectedScope(false);
  };

  const handleUnselectTopic = (scope: TopicScope) => {
    const nextSelections = topicSelections.filter((selection) => !(selection.subject === scope.subject && selection.topic === scope.topic));
    setTopicSelections(nextSelections);

    if (nextSelections.length > 1) {
      setPreviewSelectedScope(true);
      setPreviewTopic('');
    } else if (nextSelections.length === 1) {
      setPickerSubject(nextSelections[0].subject);
      setPreviewTopic(nextSelections[0].topic);
      setPreviewSelectedScope(false);
    } else {
      setPreviewTopic('');
      setPreviewSelectedScope(false);
      setTopicPreviewQuestions([]);
    }
    showToast(`${scope.topic} was removed from the selected scope. Questions already added to the paper remain unchanged.`);
  };

  const handleSelectAllTopics = () => {
    const retained = topicSelections.filter((selection) => selection.subject !== pickerSubject);
    const nextSelections = [...retained, ...availableTopics.map((topic) => ({ subject: pickerSubject, topic }))];
    setTopicSelections(nextSelections);
    setPreviewSelectedScope(nextSelections.length > 1);
    setPreviewTopic(nextSelections.length > 1 ? '' : nextSelections[0]?.topic || '');
  };
  const handleSelectFullSyllabus = async () => {
    if (!selectedSubjects.length) return showToast('Choose at least one subject first.');
    setSelectingFullSyllabus(true);
    try {
      const token = localStorage.getItem('arke_token');
      const headers: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {};
      const responses = await Promise.all(selectedSubjects.map(async (subject) => {
        const query = new URLSearchParams({ dataset: bankDataset, class_std: selectedClass, subject, lang: selectedLang, withQuestions: 'true' });
        if (isCompetitive) query.set('format_scope', 'assessment');
        const response = await fetch(`/api/filters?${query.toString()}`, { headers, credentials: 'include' });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || `Could not load chapters for ${subject}.`);
        return { subject, topics: Array.isArray(data.topics) ? data.topics as string[] : [] };
      }));
      const fullScope = responses.flatMap(({ subject, topics }) => topics.map((topic) => ({ subject, topic })));
      if (!fullScope.length) throw new Error('No chapters with questions are available for the selected full-syllabus plan.');
      setTopicSelections(fullScope);
      setPreviewTopic('');
      setPreviewSelectedScope(true);
      setPickerSubject(fullScope[0].subject);
      showToast(`Full syllabus selected: ${fullScope.length} chapters with available questions across ${selectedSubjects.length} subject${selectedSubjects.length === 1 ? '' : 's'}.`);
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Could not select the full syllabus.');
    } finally {
      setSelectingFullSyllabus(false);
    }
  };
  const handleClearAllTopics = () => {
    setTopicSelections([]);
    setPreviewTopic('');
    setPreviewSelectedScope(false);
    setTopicPreviewQuestions([]);
  };
  const handleSubjectsDropdown = (event: React.ChangeEvent<HTMLSelectElement>) => {
    const requested = Array.from(event.currentTarget.selectedOptions, (option) => option.value);
    const resolved = isMultiSubjectExam ? requested : requested.slice(-1);
    if (!resolved.length) return;
    if (isCompetitive && isMultiSubjectExam && resolved.length < minimumSubjectsForPart) {
      showToast(`${competitiveExam} ${assessmentType} papers need at least ${minimumSubjectsForPart} subject${minimumSubjectsForPart === 1 ? '' : 's'}.`);
      return;
    }
    const removedSubjects = selectedSubjects.filter((subject) => !resolved.includes(subject));
    if (removedSubjects.length) {
      setTopicSelections((selections) => selections.filter((selection) => !removedSubjects.includes(selection.subject)));
    }
    setSelectedSubjects(resolved);
    setSelectedSubject(resolved[0]);
    setPickerSubject(resolved[resolved.length - 1]);
    setPreviewTopic('');
    setPreviewSelectedScope(false);
  };

  const toggleSubjectCheckbox = (subject: string, checked: boolean) => {
    if (hasLockedFullSyllabusSubjects) {
      showToast(`${competitiveExam} full syllabus has an official fixed subject scope.`);
      return;
    }
    const next = checked
      ? Array.from(new Set([...selectedSubjects, subject]))
      : selectedSubjects.filter((item) => item !== subject);
    hasSubjectSelectionBeenEditedRef.current = true;
    if (!checked) {
      setTopicSelections((selections) => selections.filter((selection) => selection.subject !== subject));
    }
    setSelectedSubjects(next);
    setSelectedSubject(next[0]);
    setPickerSubject(checked ? subject : next[0]);
    setPreviewTopic('');
    setPreviewSelectedScope(false);
  };

  const selectAllSubjects = () => {
    if (hasLockedFullSyllabusSubjects) return;
    const next = [...eligibleSubjects];
    hasSubjectSelectionBeenEditedRef.current = true;
    setSelectedSubjects(next);
    setSelectedSubject(next[0] || '');
    setPickerSubject(next[0] || pickerSubject);
    setPreviewTopic('');
    setPreviewSelectedScope(false);
  };

  const clearAllSubjects = () => {
    if (hasLockedFullSyllabusSubjects) return;
    hasSubjectSelectionBeenEditedRef.current = true;
    setSelectedSubjects([]);
    setTopicSelections([]);
    setPreviewTopic('');
    setPreviewSelectedScope(false);
    setTopicPreviewQuestions([]);
  };

  const openBalanceStep = () => {
    if (assessmentType === 'chapter' && topicSelections.length === 0) {
      setBuilderStep(2);
      showToast('Choose at least one chapter in Step 2 before setting paper balance.');
      return;
    }
    // The chosen question count stays: picking 3 of 25 by hand leaves 22 to
    // generate. "Open paper" is there for a paper of only the picked ones.
    setBuilderStep(3);
  };

  const handleAddQuestionById = async () => {
    const questionId = manualQuestionId.trim();
    if (!questionId) return showToast('Enter a question ID to add it to this paper.');
    if (paperQuestions.length >= totalQuestions) return showToast(`This paper already has its target of ${totalQuestions} questions.`);
    setAddingQuestion(true);
    try {
      const token = localStorage.getItem('arke_token');
      const response = await fetch(`/api/questions/${encodeURIComponent(questionId)}`, { headers: token ? { Authorization: `Bearer ${token}` } : {}, credentials: 'include' });
      const data = await response.json();
      if (!response.ok || !data.question) throw new Error(data.error || 'Question not found.');
      const candidate = data.question as QuestionItem;
      const candidateId = String(candidate._id || candidate.id);
      if (paperQuestions.some(question => String(question._id || question.id) === candidateId)) throw new Error('This question is already in the paper.');
      if (candidate.case_id) {
        await addWholeCase(candidate);
        setManualQuestionId('');
        return;
      }
      setPaperQuestions(previous => [...previous, { ...candidate, marks: Number(candidate.marks) || marksPerQuestion, negative_marks: resolveQuestionNegativeMarks(candidate, negativeMarks) }]);
      setManualQuestionId('');
      showToast(`Question #${candidate.id} added to the paper.`);
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Could not add question.');
    } finally {
      setAddingQuestion(false);
    }
  };

  const addUploaded = (questions: QuestionItem[]) => {
    // Functional update: the teacher may have edited the paper while these loaded.
    setPaperQuestions((previous) => dedupeQuestions([...previous, ...questions.map((question) => (isUploadedQuestion(question) ? { ...question, negative_marks: 0 } : question))]));
    const existingIds = new Set(paperQuestions.map((question) => String(question._id || question.id)));
    const count = questions.filter((question) => !existingIds.has(String(question._id || question.id))).length;
    return count;
  };

  // A case is never cut, so one that does not fit is refused instead.
  const fitsInPaper = (questions: QuestionItem[]) => {
    const inPaper = new Set(paperQuestions.map((question) => String(question._id || question.id)));
    return paperQuestions.length + questions.filter((question) => !inPaper.has(String(question._id || question.id))).length <= totalQuestions;
  };

  const addWholeCase = async (part: QuestionItem) => {
    const parts = await withWholeCases([part]);
    if (!fitsInPaper(parts)) return showToast(t('paper.mix.caseTooBig', { count: parts.length, left: Math.max(0, totalQuestions - paperQuestions.length) }));
    showToast(t('paper.mix.caseAdded', { count: addUploaded(parts) }));
  };

  const handleAddPreviewQuestion = async (candidate: QuestionItem) => {
    const candidateId = String(candidate._id || candidate.id);
    if (paperQuestions.some(question => String(question._id || question.id) === candidateId)) return showToast('This question is already in the paper.');
    if (replacementIndex !== null) {
      const currentQuestion = paperQuestions[replacementIndex];
      if (!currentQuestion) return;
      let replacements: QuestionItem[];
      try {
        replacements = await withWholeCases([candidate]);
      } catch (error) {
        return showToast(error instanceof Error ? error.message : t('api.paper.failed'));
      }
      // A whole case stands where one question did only if both are the same size.
      const [first, last] = questionBlock(paperQuestions, replacementIndex);
      if (replacements.length !== last - first + 1) return showToast(t('paper.mix.replaceSize', { count: replacements.length, old: last - first + 1 }));
      replaceBlock(replacementIndex, replacements.map((question) => ({
        ...question,
        // An uploaded question keeps the marks its own sheet gives it.
        marks: (isUploadedQuestion(question) && Number(question.marks)) || Number(currentQuestion.marks) || marksPerQuestion,
        negative_marks: resolveQuestionNegativeMarks(question, negativeMarks),
      })));
      setReplacementIndex(null);
      setBuilderMode('edit');
      setStudioTab('editor');
      showToast(`Question ${replacementIndex + 1} replaced with #${candidate.id}.`);
      return;
    }
    if (paperQuestions.length >= totalQuestions) return showToast(`This paper already has its target of ${totalQuestions} questions.`);
    if (candidate.case_id) {
      await addWholeCase(candidate).catch((error: Error) => showToast(error.message));
      return;
    }
    setPaperQuestions(previous => [...previous, { ...candidate, marks: Number(candidate.marks) || marksPerQuestion, negative_marks: resolveQuestionNegativeMarks(candidate, negativeMarks) }]);
    showToast(`Question #${candidate.id} added. Paper now has ${paperQuestions.length + 1} questions.`);
  };

  const openChapterReplacementPicker = (index: number) => {
    const currentQuestion = paperQuestions[index];
    if (!currentQuestion) return;
    const chapter = currentQuestion.topic || selectedTopics[0] || '';
    // Start the replacement list on the same difficulty band, so swapping a
    // Tough question offers Tough candidates first.
    const tier = Number(currentQuestion.difficulty);
    setReplaceBand(!Number.isFinite(tier) ? 'all'
      : pyqOnly ? (tier === 0 ? 'easy' : tier === 1 ? 'medium' : 'hard')
        : tier <= 1 ? 'easy' : tier === 2 ? 'medium' : 'hard');
    setReplacementIndex(index);
    // Open the chapter list of the replaced question's own subject; otherwise
    // the picker showed another subject's list and "Data not found".
    if (currentQuestion.subject) setPickerSubject(currentQuestion.subject);
    setBuilderMode('configure');
    setBuilderStep(2);
    if (chapter) {
      setTopicSelections((previous) => previous.some((selection) => selection.subject === (currentQuestion.subject || pickerSubject) && selection.topic === chapter)
        ? previous
        : [...previous, { subject: currentQuestion.subject || pickerSubject, topic: chapter }]);
      setPreviewTopic(chapter);
      setPreviewSelectedScope(false);
    } else {
      setPreviewTopic('');
      setTopicPreviewQuestions([]);
    }
  };

  const handleAddVisibleTopicQuestions = () => {
    const existingIds = new Set(paperQuestions.map(question => String(question._id || question.id)));
    const remaining = Math.max(0, totalQuestions - paperQuestions.length);
    if (!remaining) return showToast(`This paper already has its target of ${totalQuestions} questions.`);
    const additions = topicPreviewQuestions
      .filter(question => !existingIds.has(String(question._id || question.id)))
      .slice(0, remaining)
      .map(question => ({
        ...question,
        marks: Number(question.marks) || marksPerQuestion,
        negative_marks: resolveQuestionNegativeMarks(question, negativeMarks),
      }));

    if (!additions.length) return showToast(`All visible questions from ${isCombinedPreview ? 'the selected scope' : 'this chapter'} are already in the paper.`);
    setPaperQuestions(previous => [...previous, ...additions]);
    showToast(`${additions.length} questions from ${isCombinedPreview ? 'the selected scope' : previewTopic} added. ${Math.max(0, totalQuestions - paperQuestions.length - additions.length)} slots remain.`);
  };

  const handleAddCheckedPreviewQuestions = async () => {
    const remaining = Math.max(0, totalQuestions - paperQuestions.length);
    if (!remaining) return showToast(`This paper already has its target of ${totalQuestions} questions.`);
    const existingIds = new Set(paperQuestions.map(question => String(question._id || question.id)));
    const additions = topicPreviewQuestions
      .filter(question => checkedPreviewIds.includes(String(question._id || question.id)) && !existingIds.has(String(question._id || question.id)))
      .slice(0, remaining)
      .map(question => ({ ...question, marks: Number(question.marks) || marksPerQuestion, negative_marks: resolveQuestionNegativeMarks(question, negativeMarks) }));
    if (!additions.length) return showToast('Tick one or more new questions first.');
    if (additions.some((question) => question.case_id)) {
      try {
        const fitting: QuestionItem[] = [];
        let skipped = false;
        for (const question of additions) {
          const next = dedupeQuestions([...fitting, ...await withWholeCases([question])]);
          if (fitsInPaper(next)) fitting.splice(0, fitting.length, ...next);
          else skipped = true;
        }
        const count = addUploaded(fitting);
        setCheckedPreviewIds([]);
        showToast(skipped ? t('paper.mix.caseSkipped', { count }) : t('paper.mix.added', { count, total: paperQuestions.length + count }));
      } catch (error) {
        showToast(error instanceof Error ? error.message : t('api.paper.failed'));
      }
      return;
    }
    setPaperQuestions(previous => [...previous, ...additions]);
    setCheckedPreviewIds([]);
    showToast(`${additions.length} selected questions added to the paper.`);
  };

  const handleFillFromPreviewTopic = async () => {
    if (!hasPreviewScope) return;
    const remaining = totalQuestions - paperQuestions.length;
    if (remaining <= 0) return showToast(t('paper.autoSelect.full', { count: paperQuestions.length }));
    setGenerating(true);
    try {
      const token = localStorage.getItem('arke_token');
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (token) headers.Authorization = `Bearer ${token}`;
      const response = await fetch('/api/paper/generate', {
        method: 'POST', headers, credentials: 'include',
        body: JSON.stringify({
          // Only the previewed chapters' subjects: sending every paper subject
          // made the server fill other subjects from their whole pools.
          class_std: selectedClass, subject: pickerSubject, subjects: [...new Set(activePreviewScopes.map((scope) => scope.subject))],
          topics: activePreviewScopes.map((scope) => scope.topic),
          scopes: activePreviewScopes,
          totalQuestions: remaining, inPaper: inPaperForPlan, lang: selectedLang,
          difficultyDistribution: { easy: easyPct, medium: medPct, hard: hardPct }, autoFill: autoFillLevels,
          dataset: bankDataset, hasImageOnly, pyqOnly, questionType, marksPerQuestion, negativeMarks,
          assessmentTarget, assessmentType, competitiveExam: isCompetitive ? competitiveExam : undefined,
          enforceAssessmentRule: false,
        }),
      });
      const data = await response.json();
      if (!response.ok || !data.success) throw new Error(data.error || 'Could not add questions from this chapter.');
      const existingIds = new Set(paperQuestions.map(question => String(question._id || question.id)));
      const additions = (data.questions || []).filter((question: QuestionItem) => !existingIds.has(String(question._id || question.id)));
      if (!additions.length) throw new Error('No new questions were found in this chapter.');
      setPaperQuestions(previous => [...previous, ...additions]);
      showToast(`${additions.length} questions from ${isCombinedPreview ? 'the selected chapters' : previewTopic} added to the paper.`);
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Could not add questions from this chapter.');
    } finally { setGenerating(false); }
  };

  const handleRemovePreviewTopicQuestions = () => {
    if (!hasPreviewScope) return;
    const before = paperQuestions.length;
    const scopeKeys = new Set(activePreviewScopes.map((scope) => `${scope.subject}::${scope.topic}`));
    const remainingQuestions = paperQuestions.filter((question) => !scopeKeys.has(`${question.subject || ''}::${question.topic || ''}`));
    const removed = before - remainingQuestions.length;
    if (removed) setPaperQuestions(remainingQuestions);
    setTopicSelections((previous) => previous.filter((selection) => !scopeKeys.has(`${selection.subject}::${selection.topic}`)));
    if (!isCombinedPreview) setPreviewTopic('');
    setCheckedPreviewIds([]);
    showToast(removed ? `Removed ${removed} questions from the selected scope.` : 'Selected chapter scope removed from the paper plan.');
  };

  const previewTopicQuestionCount = useMemo(
    () => {
      const scopeKeys = new Set(activePreviewScopes.map((scope) => `${scope.subject}::${scope.topic}`));
      return paperQuestions.filter((question) => scopeKeys.has(`${question.subject || ''}::${question.topic || ''}`)).length;
    },
    [activePreviewScopes, paperQuestions],
  );

  const loadTopicPreview = async (append = false) => {
    if (!hasPreviewScope || (append && !previewNextCursor)) return;
    previewRequestController.current?.abort();
    const controller = new AbortController();
    previewRequestController.current = controller;
    if (append) setPreviewLoadingMore(true);
    else setPreviewLoading(true);
    try {
      const token = localStorage.getItem('arke_token');
      const queryParams: Record<string, string> = {
        limit: '12', pagination: 'cursor', dataset: bankDataset, class_std: selectedClass, lang: selectedLang,
      };
      if (isCompetitive) queryParams.format_scope = 'assessment';
      if (isCompetitive && ['JEE Main', 'NEET'].includes(competitiveExam)) queryParams.max_difficulty = '3';
      if (append && previewNextCursor) queryParams.cursor = previewNextCursor;
      if (questionType !== 'all') queryParams.question_type = questionType;
      if (replacementIndex !== null && replaceBand !== 'all') {
        // Same tiers the generator uses: PYQ 0/1/2, JEE Main & NEET stop at
        // Tier 3, everything else Tough = 3–4.
        const toughTiers = isCompetitive && ['JEE Main', 'NEET'].includes(competitiveExam) ? '3' : '3,4';
        queryParams.difficulty = pyqOnly
          ? (replaceBand === 'easy' ? '0' : replaceBand === 'medium' ? '1' : '2')
          : (replaceBand === 'easy' ? '0,1' : replaceBand === 'medium' ? '2' : toughTiers);
      }
      // POST, not GET: a full-syllabus scope (185 chapters) made the query
      // string too long and the server answered 414 "URI Too Long".
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (token) headers.Authorization = `Bearer ${token}`;
      const response = await fetch('/api/questions', {
        method: 'POST',
        headers,
        credentials: 'include',
        signal: controller.signal,
        body: JSON.stringify({ ...queryParams, scope: activePreviewScopes.map((scope) => `${scope.subject}::${scope.topic}`) }),
      });
      if (controller.signal.aborted) return;
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      const incoming = data.questions || [];
      setTopicPreviewQuestions((previous) => append ? dedupeQuestions([...previous, ...incoming]) : incoming);
      setPreviewNextCursor(data.nextCursor || null);
      setPreviewHasMore(Boolean(data.hasMore));
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      if (!append) setTopicPreviewQuestions([]);
      showToast(error instanceof Error ? error.message : 'Could not load topic questions.');
    } finally {
      if (previewRequestController.current === controller) {
        setPreviewLoading(false);
        setPreviewLoadingMore(false);
      }
    }
  };

  useEffect(() => {
    setCheckedPreviewIds([]);
    setPreviewNextCursor(null);
    setPreviewHasMore(false);
    if (!hasPreviewScope) { setTopicPreviewQuestions([]); return; }
    void loadTopicPreview();
  // Topic selection is explicit; this fetch is intentionally scoped to its latest selection.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activePreviewScopeKey, bankDataset, competitiveExam, isCombinedPreview, isCompetitive, selectedClass, selectedLang, questionType, replaceBand, replacementIndex]);

  // One request body for both the availability preview and real generation, so
  // the counts shown to the teacher describe exactly what Generate will sample.
  const remainingSlots = totalQuestions - paperQuestions.length;
  const bankGenerateBody = useMemo(() => ({
    class_std: selectedClass,
    dataset: bankDataset,
    // The server builds the per-subject plan from `subjects`; `subject` is
    // only the single-subject fallback.
    subject: selectedSubjects.length <= 1 ? selectedSubject : undefined,
    subjects: selectedSubjects,
    topics: selectedTopics,
    scopes: topicSelections,
    totalQuestions: remainingSlots,
    inPaper: inPaperForPlan,
    difficultyDistribution: { easy: easyPct, medium: medPct, hard: hardPct }, autoFill: autoFillLevels,
    lang: selectedLang,
    hasImageOnly,
    pyqOnly,
    questionType,
    marksPerQuestion,
    negativeMarks,
    assessmentTarget,
    assessmentType,
    // Only competitive papers have an exam; school requests used to carry a
    // stale "JEE Main" here.
    competitiveExam: isCompetitive ? competitiveExam : undefined,
  }), [isCompetitive, assessmentTarget, assessmentType, autoFillLevels, bankDataset, competitiveExam, easyPct, hardPct, hasImageOnly, inPaperForPlan, marksPerQuestion, medPct, negativeMarks, pyqOnly, questionType, remainingSlots, selectedClass, selectedLang, selectedSubject, selectedSubjects, selectedTopics, topicSelections]);

  // Per-level availability for the Balance step. Debounced because a slider
  // sends a change for every step it is dragged.
  // Stored with the request it answers: counts from an older scope or split are
  // never shown (or fed to "Adjust split") after the inputs change.
  const availabilityKey = JSON.stringify(bankGenerateBody);
  const [availabilityState, setAvailabilityState] = useState<{ key: string; data: DifficultyAvailability } | null>(null);
  const tierAvailability = availabilityState?.key === availabilityKey ? availabilityState.data : null;
  const setTierAvailability = (data: DifficultyAvailability | null) => setAvailabilityState(data ? { key: availabilityKey, data } : null);
  const [availabilityLoading, setAvailabilityLoading] = useState(false);
  const availabilityReady = !isUploadMix && builderStep === 3 && remainingSlots > 0
    && !(assessmentType === 'chapter' && topicSelections.length === 0);
  useEffect(() => {
    if (!availabilityReady) return;
    const controller = new AbortController();
    const requestKey = JSON.stringify(bankGenerateBody);
    const timer = window.setTimeout(async () => {
      setAvailabilityLoading(true);
      try {
        const token = localStorage.getItem('arke_token');
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (token) headers.Authorization = `Bearer ${token}`;
        const response = await fetch('/api/paper/generate', {
          method: 'POST', headers, credentials: 'include', signal: controller.signal,
          body: JSON.stringify({ ...bankGenerateBody, mode: 'availability' }),
        });
        const data = await response.json();
        if (!controller.signal.aborted) setAvailabilityState(response.ok && data.success ? { key: requestKey, data: data.availability } : null);
      } catch {
        // Availability is advisory; Generate still reports any shortfall itself.
        if (!controller.signal.aborted) setAvailabilityState(null);
      } finally {
        if (!controller.signal.aborted) setAvailabilityLoading(false);
      }
    }, 400);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [availabilityReady, bankGenerateBody]);

  const applyFittedSplit = () => {
    if (!tierAvailability) return;
    const available = DIFFICULTY_LEVELS.map((level) => tierAvailability.levels[level].available) as [number, number, number];
    const fitted = fitSplitToAvailability(tierAvailability.requested, [easyPct, medPct, hardPct], available);
    if (!fitted) {
      showToast(t('paper.difficulty.notEnoughTotal', {
        available: available.reduce((sum, value) => sum + value, 0),
        requested: tierAvailability.requested,
      }));
      return;
    }
    setEasyPct(fitted[0]);
    setMedPct(fitted[1]);
    setHardPct(fitted[2]);
    setGenerationError(null);
    showToast(t('paper.difficulty.adjusted', { easy: fitted[0], medium: fitted[1], hard: fitted[2] }));
  };

  // Generate Paper API Call
  const handleGeneratePaper = async () => {
    setGenerationError(null);
    if (assessmentType === 'chapter' && topicSelections.length === 0) {
      setBuilderStep(2);
      showToast('Generation is blocked: choose at least one chapter in Step 2 first.');
      return;
    }
    const remaining = totalQuestions - paperQuestions.length;
    if (remaining <= 0) {
      setStudioTab('editor');
      setBuilderMode('edit');
      showToast(`✓ Paper ready with ${paperQuestions.length} selected questions!`);
      return;
    }
    setGenerating(true);
    try {
      const token = localStorage.getItem('arke_token');
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (token) headers['Authorization'] = `Bearer ${token}`;

      const res = await fetch('/api/paper/generate', {
        method: 'POST',
        headers,
        credentials: 'include',
        body: JSON.stringify(bankGenerateBody),
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        // A shortfall response carries per-level counts; surface them in the
        // Balance panel so the teacher can fix the split in one click.
        if (data.availability) setTierAvailability(data.availability);
        // Errors and the per-level "Adjust split" panel live in Step 3, so an
        // auto-select started from Step 2 must land there to be actionable.
        setBuilderStep(3);
        setGenerationError({
          message: data.error || 'Failed to generate question paper from database.',
          available: Number.isFinite(Number(data.available)) ? Number(data.available) : undefined,
          requested: Number.isFinite(Number(data.requested)) ? Number(data.requested) : undefined,
        });
        return;
      }

      if (Array.isArray(data.questions) && data.questions.length > 0) {
        const existingIds = new Set(paperQuestions.map(question => String(question._id || question.id)));
        const additions = data.questions.filter((question: QuestionItem) => !existingIds.has(String(question._id || question.id)));
        if (!additions.length) throw new Error('Those generated questions are already in this paper. Change the filters or add a different topic.');
        setPaperQuestions(previous => [...previous, ...additions]);
        setStudioTab('editor');
        setBuilderMode('edit');
        // The server never returns a short paper any more; a warning means a
        // section's format split shifted (e.g. 21 MCQ + 4 numerical).
        if (data.warning) {
          showToast(String(data.warning));
        } else {
          showToast(`🎉 Added ${additions.length} generated questions. Your paper now has ${paperQuestions.length + additions.length}/${totalQuestions} questions.`);
        }
      } else {
        throw new Error('No questions found matching criteria.');
      }
    } catch (err: any) {
      setBuilderStep(3);
      setGenerationError({ message: err?.message || 'Could not generate the paper. Please try again.' });
    } finally {
      setGenerating(false);
    }
  };

  // Move Question Up / Down
  const handleMoveQuestion = (index: number, direction: 'up' | 'down') => {
    setPaperQuestions(moveQuestionBlock(paperQuestions, index, direction));
  };

  // Delete Question from Paper
  const handleDeleteQuestion = (index: number) => {
    // One part of a case takes the whole case with it.
    const [first, last] = questionBlock(paperQuestions, index);
    const updated = paperQuestions.filter((_, i) => i < first || i > last);
    setPaperQuestions(updated);
    showToast(`Question removed from paper. (${updated.length} remaining)`);
  };

  // Puts new questions where one question, or a whole case, stood.
  const replaceBlock = (index: number, replacements: QuestionItem[]) => {
    const target = String(paperQuestions[index]._id || paperQuestions[index].id);
    // Found again by ID: the paper may have changed while the new one loaded.
    setPaperQuestions((previous) => {
      const position = previous.findIndex((question) => String(question._id || question.id) === target);
      if (position < 0) return previous;
      const [first, last] = questionBlock(previous, position);
      return dedupeQuestions([...previous.slice(0, first), ...replacements, ...previous.slice(last + 1)]);
    });
  };

  // 1-Click Swap Question with similar topic & difficulty
  const handleSwapQuestion = async (index: number) => {
    const currentQ = paperQuestions[index];
    if (!currentQ) return;

    setSwappingId(currentQ._id || currentQ.id || index);
    try {
      if (isUploadedQuestion(currentQ)) {
        // Same type, marks and level, so the paper keeps its pattern.
        const [first, last] = questionBlock(paperQuestions, index);
        const [unit] = groupMixUnits(paperQuestions.slice(first, last + 1) as unknown as MixRow[]);
        const { questions } = await postUploads({
          mode: 'pick', class_std: currentQ.class_std, lang: currentQ.lang, scopes: [{ subject: currentQ.subject, topic: currentQ.topic }],
          excludeIds: paperQuestions.map((question) => String(question._id)), cells: [{ type: unit.type, marks: unit.marks, level: unit.level, count: 1, parts: unit.ids.length }],
        });
        replaceBlock(index, questions);
        showToast(`🔄 Question Q.${index + 1} swapped with fresh question!`);
        return;
      }

      const token = localStorage.getItem('arke_token');
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (token) headers['Authorization'] = `Bearer ${token}`;

      const excludeIds = paperQuestions.map((q) => q._id || q.id).filter(Boolean);

      const res = await fetch('/api/paper/swap', {
        method: 'POST',
        headers,
        credentials: 'include',
        body: JSON.stringify({
          class_std: currentQ.class_std || selectedClass,
          subject: currentQ.subject || selectedSubject,
          topic: currentQ.topic,
          difficulty: currentQ.difficulty,
          lang: currentQ.lang,
          dataset: currentQ.dataset,
          excludeIds,
        }),
      });

      const data = await res.json();
      if (!res.ok || !data.success || !data.question) {
        throw new Error(data.error || 'No replacement question available.');
      }

      const updated = [...paperQuestions];
      updated[index] = {
        ...data.question,
        marks: currentQ.marks || marksPerQuestion,
        negative_marks: resolveQuestionNegativeMarks(data.question, negativeMarks),
      };
      setPaperQuestions(updated);
      showToast(`🔄 Question Q.${index + 1} swapped with fresh question!`);
    } catch (err: any) {
      showToast(`Swap failed: ${err.message}`);
    } finally {
      setSwappingId(null);
    }
  };

  // Toggle Language of individual question (EN <-> HI) with real MongoDB data fetching
  const handleToggleQuestionLang = async (index: number) => {
    const selected = paperQuestions[index];
    if (!selected) return;
    if (!selected.case_id) return toggleOneLanguage(index);
    // The passage and its questions change language together, or not at all.
    const [first, last] = questionBlock(paperQuestions, index);
    const targetLang = selected.lang === 'hi' ? 'en' : 'hi';
    try {
      const token = localStorage.getItem('arke_token');
      const response = await fetch('/api/paper/switch-lang', {
        method: 'POST', credentials: 'include',
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ questions: paperQuestions.slice(first, last + 1), targetLang }),
      });
      const data = await response.json();
      if (!response.ok || !data.success) throw new Error(data.error || t('api.paper.failed'));
      if (Number(data.unmatchedCount) > 0) {
        showToast(t('paper.switchLang.unmatched', { count: Number(data.unmatchedCount), language: t(targetLang === 'hi' ? 'paper.language.hi' : 'paper.language.en') }));
        return;
      }
      replaceBlock(index, data.questions);
    } catch (error) {
      showToast(error instanceof Error ? error.message : t('api.paper.failed'));
    }
  };

  const toggleOneLanguage = async (index: number) => {
    const currentQ = paperQuestions[index];
    const currentLang = currentQ.lang ? String(currentQ.lang).toLowerCase() : 'en';
    const targetLang = currentLang === 'hi' ? 'en' : 'hi';

    try {
      showToast(`Fetching ${targetLang === 'hi' ? 'Hindi' : 'English'} version for Q.${index + 1}...`);
      const token = typeof window !== 'undefined' ? localStorage.getItem('arke_token') : null;
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (token) headers['Authorization'] = `Bearer ${token}`;

      const res = await fetch('/api/questions/switch-lang', {
        method: 'POST',
        headers,
        credentials: 'include',
        body: JSON.stringify({
          questionId: currentQ.id,
          dataset: currentQ.dataset,
          targetLang,
          subject: currentQ.subject || selectedSubject,
          topic: currentQ.topic,
          difficulty: currentQ.difficulty,
          marks: currentQ.marks,
          negative_marks: currentQ.negative_marks,
        }),
      });

      const data = await res.json();
      if (data.success && data.question) {
        setPaperQuestions((prev) => {
          const next = [...prev];
          next[index] = { ...next[index], ...data.question, lang: targetLang };
          return next;
        });
        showToast(`✓ Question Q.${index + 1} successfully switched to ${targetLang === 'hi' ? 'Hindi' : 'English'}!`);
      } else {
        showToast(`Could not find ${targetLang === 'hi' ? 'Hindi' : 'English'} version: ${data.error || 'Not found'}`);
      }
    } catch (err: any) {
      showToast(`Error switching language: ${err.message}`);
    }
  };

  // Switch all questions in the paper to English or Hindi
  const handleSwitchPaperLanguage = async (targetLang: 'en' | 'hi') => {
    if (paperQuestions.length === 0) return;
    setSwitchingLang(true);
    showToast(`Switching entire paper to ${targetLang === 'hi' ? 'Hindi (हिंदी)' : 'English'}...`);

    try {
      const token = typeof window !== 'undefined' ? localStorage.getItem('arke_token') : null;
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (token) headers['Authorization'] = `Bearer ${token}`;

      const res = await fetch('/api/paper/switch-lang', {
        method: 'POST',
        headers,
        credentials: 'include',
        body: JSON.stringify({
          questions: paperQuestions,
          targetLang,
        }),
      });

      const data = await res.json();
      if (data.success && Array.isArray(data.questions)) {
        const uniqueQuestions = dedupeQuestions(data.questions);
        setPaperQuestions(uniqueQuestions);
        // The server keeps questions with no translation in their original
        // language instead of silently swapping or relabelling them.
        if (Number(data.unmatchedCount) > 0) {
          showToast(t('paper.switchLang.unmatched', { count: Number(data.unmatchedCount), language: t(targetLang === 'hi' ? 'paper.language.hi' : 'paper.language.en') }));
        } else {
          showToast(`✓ Paper successfully converted to ${targetLang === 'hi' ? 'Hindi' : 'English'} (${uniqueQuestions.length} Qs)!`);
        }
      } else {
        showToast(`Error switching paper language: ${data.error || 'Failed'}`);
      }
    } catch (err: any) {
      showToast(`Error: ${err.message}`);
    } finally {
      setSwitchingLang(false);
    }
  };

  // Toggle Solution Dropdown per question
  const toggleSolution = (id: string | number) => {
    setOpenSolutions((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  // Save Paper
  const handleSavePaper = async (): Promise<boolean> => {
    if (paperQuestions.length === 0) {
      showToast('Cannot save an empty paper.');
      return false;
    }

    setSaving(true);
    const paperId = activePaperId || `paper_${Date.now()}`;
    const createdAt = activePaperCreatedAt || new Date().toISOString();
    const paperPayload = {
      id: paperId,
      title: examTitle,
      instituteName,
      class_std: paperClassLabel,
      subject: paperSubjectLabel,
      // Which bank the questions came from, shown on the saved-paper card.
      dataset: bankDataset,
      timeAllowed,
      totalMarks: paperQuestions.reduce((s, q) => s + (Number(q.marks) || 4), 0),
      totalQuestions: paperQuestions.length,
      createdAt,
      updatedAt: new Date().toISOString(),
      questions: paperQuestions,
      instructions: paperInstructions,
      optionFormat,
      columnsMode,
      optionsLayout,
      brandName: tenant.portalName,
      brandLogoSrc: instituteLogoUrl || tenant.logoSrc,
      brandLogoWidth: tenant.logoWidth,
      brandLogoHeight: tenant.logoHeight,
      // The document identity belongs to the active portal. A teacher's
      // optional institute name remains in the paper heading, but must not
      // turn a Prepzo paper into an ARKE-branded/third-party watermark.
      watermarkText: watermarkText || tenant.portalName,
      showWatermark,
      footerText: tenant.paperFooterText,
    };

    // Save to MongoDB. Paper data never falls back to browser storage.
    try {
      const token = localStorage.getItem('arke_token');
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (token) headers['Authorization'] = `Bearer ${token}`;

      const res = await fetch('/api/paper/save', {
        method: 'POST',
        headers,
        credentials: 'include',
        body: JSON.stringify(paperPayload),
      });

      if (res.ok) {
        setActivePaperId(paperId);
        setActivePaperCreatedAt(createdAt);
        showToast('Paper saved to the shared database.');
        void loadQuota();
        return true;
      } else {
        const data = await res.json().catch(() => null);
        showToast(data?.error || 'Paper could not be saved to the database.');
      }
    } catch (err) {
      showToast('Paper could not be saved to the database. Check the connection and try again.');
    } finally {
      setSaving(false);
    }
    return false;
  };

  const savePaperBrand = async () => {
    if (!instituteName.trim()) return showToast('Enter an institute name before saving the paper identity.');
    setPaperBrandSaving(true);
    try {
      const token = localStorage.getItem('arke_token');
      const response = await fetch('/api/profile/paper-brand', {
        method: 'PUT',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ instituteName, logoUrl: instituteLogoUrl, watermarkText, showWatermark }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not save paper identity.');
      showToast('Paper identity saved to your teacher profile.');
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Could not save paper identity.');
    } finally {
      setPaperBrandSaving(false);
    }
  };

  // Direct Print Trigger
  const handlePrint = async (mode: 'paper' | 'solutions') => {
    // With a monthly limit a printed paper counts, and saving is what counts it.
    // Asked again here: the limit may be new since this page was opened.
    if (!activePaperId) {
      const current = await loadQuota();
      if (!current) return showToast(t('api.access.failed'));
      if (current.limits.papers !== null && !(await handleSavePaper())) return;
    }
    setStudioTab(mode === 'paper' ? 'preview' : 'solutions');
    // For the activity list only, so a failure must not stop the print.
    void callApi('/api/access/activity', { method: 'POST', body: JSON.stringify({ action: mode === 'paper' ? 'paper_printed' : 'solutions_printed', title: examTitle, class_std: paperClassLabel, subject: paperSubjectLabel, count: paperQuestions.length }) }).catch(() => undefined);
    setTimeout(() => {
      window.print();
    }, 400);
  };

  // Clear Paper and Reset. "New paper" means a clean blueprint too: a stale
  // chapter scope or format from the previous paper silently changed the next
  // one. Institute branding and the chosen dataset/language are kept because
  // they belong to the teacher, not to a single paper.
  const handleResetPaper = () => {
    // A native confirm cannot time out or be lost to a re-render, unlike the
    // old "click again within 5 s" toggle.
    if (!window.confirm(t('paper.reset.confirm'))) return;
    setPaperQuestions([]);
    setActivePaperId(null);
    setOwnInstructions(null);
    setActivePaperCreatedAt(null);
    setQuestionUsage({});
    setReplacementIndex(null);
    setGenerationError(null);
    setTierAvailability(null);
    // Blueprint
    hasSubjectSelectionBeenEditedRef.current = false;
    appliedRuleDefaultsRef.current = '';
    setSelectedPreset('');
    setAssessmentTarget('school');
    setSelectedBoard('CBSE');
    setAssessmentType('chapter');
    setCompetitiveExam('JEE Main');
    // Class 10 Science has Core EN/HI content; the first class in the list
    // (Class 6) has none, so a fresh paper would start on an empty bank.
    setSelectedClass('Class 10');
    setSelectedSubjects(['Science']);
    setSelectedSubject('Science');
    setPickerSubject('Science');
    setTotalQuestions(25);
    setTimeAllowed('60 Mins');
    setExamTitle('Comprehensive Assessment Test 2026');
    setMarksPerQuestion(1);
    setNegativeMarks(0);
    setQuestionType('all');
    setPyqOnly(false);
    setHasImageOnly(false);
    // Scope and balance
    setTopicSelections([]);
    setPreviewTopic('');
    setPreviewSelectedScope(false);
    setTopicPreviewQuestions([]);
    setCheckedPreviewIds([]);
    setEasyPct(30);
    setMedPct(50);
    setHardPct(20);
    setAutoFillLevels(true);
    setStudioTab('editor');
    setBuilderMode('configure');
    setBuilderStep(1);
    showToast(t('paper.reset.done'));
  };

  // Helpers for badge rendering
  const getDifficultyBadge = (diff: any) => {
    const val = String(diff);
    if (pyqOnly) {
      if (val === '0') return <span className="badge badge-diff-basic">Easy (Tier 0)</span>;
      if (val === '1') return <span className="badge badge-diff-easy">Medium (Tier 1)</span>;
      if (val === '2') return <span className="badge badge-diff-med">Hard (Tier 2)</span>;
    }
    if (val === '0') return <span className="badge badge-diff-basic">Easy (Tier 0)</span>;
    if (val === '1') return <span className="badge badge-diff-easy">Easy (Tier 1)</span>;
    if (val === '2') return <span className="badge badge-diff-med">Moderate (Tier 2)</span>;
    if (val === '3') return <span className="badge badge-diff-hard">Tough (Tier 3)</span>;
    if (val === '4') return <span className="badge badge-diff-expert">Expert (Tier 4)</span>;
    return <span className="badge badge-diff-med">Standard</span>;
  };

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

  const totalMarks = paperQuestions.reduce((s, q) => s + (Number(q.marks) || 4), 0);
  const reusedQuestionCount = paperQuestions.filter((question) => {
    const id = String(question._id || question.id || '');
    return Boolean((questionUsage[id] || questionUsage[String(question.id)] || []).length);
  }).length;
  const paperSubjectLabel = (selectedSubjects.length ? selectedSubjects : [selectedSubject]).filter(Boolean).join(' + ');
  // Multi-subject papers name every subject, never just the first one.
  const printableSubjectLabel = isCompetitive ? `${competitiveExam} · ${paperSubjectLabel}` : paperSubjectLabel;
  const paperClassLabel = isCompetitive ? competitiveExam : selectedClass;

  const currentMetadata: PaperMetadata = {
    title: examTitle,
    instituteName,
    class_std: selectedClass,
    subject: printableSubjectLabel,
    subjectLabel: isCompetitive ? 'Target Exam:' : undefined,
    timeAllowed,
    totalMarks,
    instructions: paperInstructions,
    watermarkText: watermarkText || tenant.portalName,
    showWatermark,
    brandName: tenant.portalName,
    brandLogoSrc: instituteLogoUrl || tenant.logoSrc,
    brandLogoWidth: tenant.logoWidth,
    brandLogoHeight: tenant.logoHeight,
    footerText: tenant.paperFooterText,
  };

  const studioSourceTabs = (
    <nav className="paper-studio-source-tabs hide-print" aria-label="Paper creation source">
      <button type="button" className={studioSource === 'bank' ? 'active' : ''} onClick={() => setStudioSource('bank')}>
        <BookOpen size={16} /> Question Bank Studio
      </button>
      <button type="button" className={studioSource === 'ai' ? 'active' : ''} onClick={() => setStudioSource('ai')}>
        <Sparkles size={16} /> AI Paper Studio <span>Claude</span>
      </button>
    </nav>
  );

  // The server enforces the same rule; hiding the tab keeps the UI honest.
  const [arkeOriginalCount, setArkeOriginalCount] = useState(0);
  const showsArkeOriginal = !tenant.hiddenDatasets.includes('arke_original');
  useEffect(() => {
    if (!showsArkeOriginal) return;
    const controller = new AbortController();
    const token = localStorage.getItem('arke_token');
    fetch('/api/uploads/questions?summary=1', { headers: token ? { Authorization: `Bearer ${token}` } : {}, credentials: 'include', signal: controller.signal })
      .then((response) => response.json())
      .then((data) => { if (data.success) setArkeOriginalCount(Number(data.published) || 0); })
      .catch(() => undefined); // Only a label: the tab still works without it.
    return () => controller.abort();
  }, [showsArkeOriginal]);
  const visibleBankDatasets = BANK_DATASETS
    .filter((source) => !tenant.hiddenDatasets.includes(source.id))
    .map((source) => (source.id === 'arke_original' ? { ...source, count: arkeOriginalCount } : source));
  const allVisibleCount = visibleBankDatasets.reduce((sum, source) => sum + source.count, 0);
  // ARKE Original has Class 6–8, which some other datasets lack. Put the
  // teacher's own class back when they leave that tab.
  const classBeforeArkeRef = useRef('');
  const chooseBankDataset = (next: BankDataset) => {
    if (next === bankDataset) return;
    if (next === 'arke_original') classBeforeArkeRef.current = isCompetitive ? '' : selectedClass;
    else if (bankDataset === 'arke_original' && !isCompetitive && classBeforeArkeRef.current) setSelectedClass(classBeforeArkeRef.current);
    // The uploaded types exist only on that tab.
    if (next === 'arke_original' || bankDataset === 'arke_original') setQuestionType('all');
    setBankDataset(next);
  };
  // Access changed while the page was open.
  const lostDataset = tenant.hiddenDatasets.includes(bankDataset);
  useEffect(() => {
    if (lostDataset) chooseBankDataset(firstVisibleDataset(tenant));
  }, [lostDataset]);
  const activeDatasetCount = bankDataset === 'all' ? allVisibleCount : (visibleBankDatasets.find((source) => source.id === bankDataset)?.count || 0);
  useEffect(() => {
    onDatasetCountChange?.(activeDatasetCount);
  }, [activeDatasetCount, onDatasetCountChange]);
  const bankDatasetTabs = <nav className="paper-studio-source-tabs hide-print" aria-label="Question dataset">
    {visibleBankDatasets.map((source) => <button key={source.id} type="button" className={bankDataset === source.id ? 'active' : ''} onClick={() => chooseBankDataset(source.id)}>
      <b>{source.label}</b><span>{t('paper.dataset.count', { count: (source.id === 'all' ? allVisibleCount : source.count).toLocaleString('en-IN') })}</span>
    </button>)}
  </nav>;

  if (studioSource === 'ai') {
    return (
      <div className="paper-generator-wrapper ai-paper-generator-wrapper">
        {studioSourceTabs}
        <QuotaNote quota={quota} canExams={canExams} />
        <AiPaperStudioView classesList={classesList} subjectsList={subjectsList} showToast={showToast} tenant={tenant} onSaved={() => void loadQuota()} />
      </div>
    );
  }

  return (
    <div className={`paper-generator-wrapper ${studioFocusMode && builderMode === 'edit' ? 'studio-focus-mode' : ''}`}>
      {studioSourceTabs}
      <QuotaNote quota={quota} canExams={canExams} />
      {bankDatasetTabs}
      {/* Top Paper Studio Navigation & Quick Actions Bar */}
      {builderMode === 'edit' && <div className="paper-studio-nav">
        <div className="studio-nav-left">
          <div className="studio-title-badge">
            <span className="studio-title-text">⚡ Question Paper Studio</span>
          </div>

          {builderMode === 'edit' && paperQuestions.length > 0 && (
            <div className="studio-tabs-row hide-print">
              <button
                type="button"
                className={`studio-tab-btn ${studioTab === 'editor' ? 'active' : ''}`}
                onClick={() => setStudioTab('editor')}
              >
                <span>1. Edit & Organize ({paperQuestions.length})</span>
              </button>
              <button
                type="button"
                className={`studio-tab-btn ${studioTab === 'preview' ? 'active' : ''}`}
                onClick={() => setStudioTab('preview')}
              >
                <Eye size={13} />
                <span>2. Student Paper (Printable)</span>
              </button>
              <button
                type="button"
                className={`studio-tab-btn ${studioTab === 'solutions' ? 'active' : ''}`}
                onClick={() => setStudioTab('solutions')}
              >
                <BookOpen size={13} />
                <span>3. Teacher Solutions Booklet</span>
              </button>
            </div>
          )}
        </div>

        {/* Global Action Buttons */}
        <div className="studio-nav-actions hide-print">
          {builderMode === 'edit' && paperQuestions.length > 0 ? (
            <>
              <button
                type="button"
                onClick={() => void handleSavePaper()}
                disabled={saving}
                className="btn-studio-action btn-save"
                title="Save paper to library"
              >
                <Save size={13} />
                <span>{saving ? 'Saving...' : 'Save Paper'}</span>
              </button>

              <button
                type="button"
                onClick={() => void handlePrint('paper')}
                className="btn-studio-action btn-print-paper"
                title="Print student question paper"
              >
                <Printer size={13} />
                <span>Print Student Paper</span>
              </button>

              <button
                type="button"
                onClick={() => void handlePrint('solutions')}
                className="btn-studio-action btn-print-sol"
                title="Print teacher solutions booklet"
              >
                <FileText size={13} />
                <span>Print Solutions</span>
              </button>

              {canExams && <button type="button" onClick={() => setExamCreatorOpen(true)} className="btn-studio-action btn-create-exam" title="Create a secure student exam from this paper">
                <ShieldCheck size={13} />
                <span>Create Exam</span>
              </button>}

              <button
                type="button"
                onClick={handleResetPaper}
                className="btn-studio-action btn-reset-paper"
                title="Start a new paper"
              >
                <RotateCcw size={12} />
                <span>New Paper</span>
              </button>
              {studioFocusMode && (
                <button
                  type="button"
                  onClick={() => setStudioFocusMode(false)}
                  className="btn-studio-action btn-exit-studio"
                  title="Return to the workspace navigation"
                >
                  <Minimize2 size={13} />
                  <span>Exit full studio</span>
                </button>
              )}
            </>
          ) : null}
        </div>
      </div>}

      {/* STATE 1: Blueprint Generator Form */}
      {builderMode === 'configure' ? (
        <div className="generator-wizard-container" data-step={builderStep}>
          <div className="builder-steps" aria-label="Paper builder steps">
            <button type="button" className={builderStep === 1 ? 'active' : ''} onClick={() => setBuilderStep(1)}><em>01</em> Blueprint</button><i></i>
            <button type="button" className={builderStep === 2 ? 'active' : ''} onClick={goToQuestionPicker} disabled={!isBlueprintComplete} aria-describedby={!isBlueprintComplete ? 'blueprint-gate-help' : undefined}><em>02</em> Pick questions</button><i></i>
            <button type="button" className={builderStep === 3 ? 'active' : ''} onClick={openBalanceStep} disabled={!isBlueprintComplete} aria-describedby={!isBlueprintComplete ? 'blueprint-gate-help' : undefined}><em>03</em> Balance & build</button>
            <b>{paperQuestions.length} / {totalQuestions} selected</b>{paperQuestions.length > 0 && <button type="button" className="open-paper-button" onClick={() => { setBuilderMode('edit'); setStudioTab('editor'); }}>Open paper →</button>}
          </div>
          {!isBlueprintComplete && <p id="blueprint-gate-help" className="blueprint-gate-help" role="status"><b>Finish Blueprint to unlock the next steps.</b> Still needed: {blueprintMissingRequirements.join(', ')}.</p>}
          {/* Preset selector */}
          <div className="presets-bar">
            <label className="presets-bar-label" htmlFor="paper-preset">1-click preset</label>
            <select id="paper-preset" className="wizard-select preset-select" value={selectedPreset} onChange={(event) => { const preset = event.target.value as BlueprintPreset | ''; if (preset) applyPreset(preset); else setSelectedPreset(''); }}>
              <option value="" disabled>Choose a paper pattern…</option>
              {(['balanced', 'jee_main', 'neet', 'cbse', 'foundation', 'advanced'] as const).map((preset) => <option key={preset} value={preset}>{t(`paper.preset.${preset}`)}</option>)}
            </select>
            {selectedPreset && <span className="preset-applied-status" role="status"><CheckCircle2 size={15} /> Applied — you can still customise the blueprint below.</span>}
          </div>

          {/* Configuration Two-Column Grid */}
          <div className="wizard-form-grid">
            {/* Left Card: Target Class & Chapters */}
            <div className="wizard-card builder-selection-card">
              <h3 className="card-heading">{builderStep === 1 ? '1. Assessment blueprint' : '2. Chapters & question picker'}</h3>

              <div className="form-fields-grid blueprint-step step-one">
                <div className="blueprint-section-heading full-col"><span>Paper setup</span><small>Choose the assessment route, curriculum and test scope.</small></div>
                <div className="form-field full-col">
                  <label className="field-label">Assessment target</label>
                  <div className="blueprint-route-switch" aria-label="Assessment target">
                    <button type="button" className={assessmentTarget === 'school' ? 'active' : ''} onClick={selectSchoolTarget}>
                      <GraduationCap size={16} /> School & boards
                    </button>
                    <button type="button" className={assessmentTarget === 'competitive' ? 'active' : ''} onClick={() => selectCompetitiveExam(competitiveExam)}>
                      <Target size={16} /> Competitive exam
                    </button>
                  </div>
                </div>

                {assessmentTarget === 'school' ? <>
                  <div className="form-field full-col">
                    <label className="field-label" htmlFor="school-board">Board</label>
                    <select id="school-board" className="wizard-select" value={selectedBoard} onChange={(event) => setSelectedBoard(event.target.value)}>
                      <option value="CBSE">CBSE</option>
                      <option value="ICSE / ISC">ICSE / ISC</option>
                      <option value="State board">State board</option>
                    </select>
                    {/* No question carries a board tag yet, so be explicit that
                        non-CBSE boards share the NCERT pool. */}
                    {selectedBoard !== 'CBSE' && <p className="board-content-note" role="note">{t('paper.board.ncertNote', { board: activeBoardName })}</p>}
                    {selectedBoard === 'State board' && <div className="state-board-picker" aria-label="Choose state board">
                      <label htmlFor="state-board">State board</label>
                      <select id="state-board" className="wizard-select" value={selectedStateBoard} onChange={(event) => setSelectedStateBoard(event.target.value)}>{stateBoards.map((board) => <option key={board} value={board}>{board}</option>)}</select>
                      <div className="state-board-add">
                        <label htmlFor="new-state-board">Add state board</label>
                        <input id="new-state-board" value={newStateBoard} onChange={(event) => setNewStateBoard(event.target.value)} placeholder="e.g. Rajasthan Board" maxLength={60} />
                        <button type="button" onClick={() => void addStateBoard()} disabled={stateBoardSaving || !newStateBoard.trim()}>{stateBoardSaving ? 'Adding…' : 'Add board'}</button>
                      </div>
                    </div>}
                  </div>
                  <div className="form-field full-col">
                    <label className="field-label" htmlFor="target-class">Target class</label>
                    <select id="target-class" className="wizard-select" value={selectedClass} disabled={taxonomyLoading && availableClasses.length === 0} onChange={(event) => { setSelectedClass(event.target.value); setSelectedSubjects([]); setAvailableSubjects([]); setAvailableTopics([]); setPickerSubject(''); setPreviewTopic(''); setTopicPreviewQuestions([]); }}>
                      {taxonomyLoading && availableClasses.length === 0 ? <option>Loading available classes…</option> : availableClasses.filter((cls) => !['NEET', 'JM', 'JA', 'JEE Main', 'JEE Advanced', 'Competitive Exam'].includes(cls)).map((cls) => <option key={cls} value={cls}>{cls}</option>)}
                    </select>
                  </div>
                </> : <div className="form-field full-col">
                  <label className="field-label" htmlFor="target-exam">Target exam</label>
                  <select id="target-exam" className="wizard-select" value={competitiveExam} onChange={(event) => selectCompetitiveExam(event.target.value as CompetitiveExam)}>
                    <option value="JEE Main">JEE Main — Physics · Chemistry · Mathematics</option>
                    <option value="JEE Advanced">JEE Advanced — Physics · Chemistry · Mathematics</option>
                    <option value="NEET">NEET — Physics · Chemistry · Biology</option>
                  </select>
                </div>}

                <div className="form-field full-col">
                  <label className="field-label" htmlFor="test-type">Test type</label>
                  <select id="test-type" className="wizard-select" value={assessmentType} onChange={(event) => selectAssessmentType(event.target.value as AssessmentType)}>
                    {assessmentTarget === 'school' && <option value="viva">Viva — objective oral assessment</option>}
                    <option value="chapter">Chapter test — one chapter or selected topics</option>
                    <option value="part">Part test — multiple chapters or subjects</option>
                    <option value="full">Full syllabus — whole course assessment</option>
                  </select>
                </div>

                <div className="blueprint-rule-note full-col" role="status">
                  <ShieldCheck size={17} />
                  <span><b>{isCompetitive ? `${competitiveExam} rules` : `${activeBoardName} pattern`}</b>{assessmentRule.summary}</span>
                </div>

                <div className="blueprint-section-heading full-col"><span>Test settings</span><small>Duration is saved once here and follows this paper through every step.</small></div>
                <div className="form-field full-col duration-setting-card">
                  <div className="field-row-label"><label className="field-label">Class time / duration</label><span>{assessmentRule.locked ? 'Set by the selected exam pattern' : 'Choose a standard slot or enter a custom duration'}</span></div>
                  {assessmentRule.locked ? (
                    <>
                      <input type="text" value={timeAllowed} className="wizard-input" disabled aria-describedby="rule-duration-help" />
                      <small id="rule-duration-help" className="rule-lock-help">Locked by the selected assessment pattern</small>
                    </>
                  ) : (
                    <div className="time-slot-control">
                      <div className="time-slot-grid" role="group" aria-label="Choose class duration">
                        {[
                          ['60 Mins', '1 hour'],
                          ['120 Mins', '2 hours'],
                          ['180 Mins', '3 hours'],
                        ].map(([value, label]) => (
                          <button key={value} type="button" onClick={() => setTimeAllowed(value)} className={timeAllowed === value ? 'active' : ''}>{label}</button>
                        ))}
                      </div>
                      <label className="custom-duration-field">Custom duration
                        <input type="text" value={timeAllowed} onChange={(e) => setTimeAllowed(e.target.value)} placeholder="e.g. 45 Mins" className="wizard-input" />
                      </label>
                    </div>
                  )}
                </div>

                <div className="blueprint-section-heading full-col"><span>Paper composition</span><small>Set subjects, format, title and delivery settings.</small></div>
                <div className="form-field full-col">
                  <div className="field-row-label">
                    <label className="field-label" htmlFor="paper-subjects">Subjects (select one or more)</label>
                    {isMultiSubjectExam && <div className="subject-selection-actions">
                      <span>Tick every subject you want in this paper</span>
                      {!hasLockedFullSyllabusSubjects && <><button type="button" onClick={selectAllSubjects} disabled={!eligibleSubjects.length || selectedSubjects.length === eligibleSubjects.length}>Select all</button>
                      <button type="button" onClick={clearAllSubjects} disabled={!selectedSubjects.length}>Clear selection</button></>}
                    </div>}
                  </div>
                  {taxonomyLoading && eligibleSubjects.length === 0 ? <span className="subject-loading-skeleton" aria-label="Loading subjects with questions"><i /><i /><i /></span> : isMultiSubjectExam ? <fieldset className="subject-checkbox-grid" aria-label="Subjects to include">
                    {eligibleSubjects.map((subject) => {
                      const selected = selectedSubjects.includes(subject);
                      return <label key={subject} className={`subject-checkbox ${selected ? 'is-selected' : ''}`}>
                        <input type="checkbox" checked={selected} disabled={hasLockedFullSyllabusSubjects} onChange={(event) => toggleSubjectCheckbox(subject, event.target.checked)} />
                        <span>{subject}</span>
                      </label>;
                    })}
                  </fieldset> : <select id="paper-subjects" className="wizard-select subject-select" value={selectedSubjects[0] || ''} onChange={handleSubjectsDropdown}>
                    {eligibleSubjects.map((subject) => <option key={subject} value={subject}>{subject}</option>)}
                  </select>}
                  {taxonomyLoading && eligibleSubjects.length > 0 && <span className="subjects-refreshing" role="status">Refreshing subjects…</span>}
                  {isMultiSubjectExam && selectedSubjects.length > 0 && (
                    <div className="subject-plan-summary" role="status">
                      <span className="subject-plan-label">{assessmentType === 'full' ? 'Full-syllabus plan' : 'Part-test plan'}</span>
                      <div className="subject-plan-chips">
                        {selectedSubjects.map((subject) => (
                          <span key={subject} className="subject-plan-chip">
                            {subject}
                            {isCompetitive && <b>{competitiveExam === 'NEET' ? (subject === 'Biology' ? '90 Qs' : '45 Qs') : competitiveExam === 'JEE Advanced' ? '18 Qs' : '25 Qs'}</b>}
                          </span>
                        ))}
                      </div>
                      <strong>{isCompetitive ? `${assessmentRule.count} questions · ${assessmentRule.duration}` : assessmentType === 'full' ? `${totalQuestions} questions · ${timeAllowed}` : `${selectedSubjects.length} subjects · set slots below`}</strong>
                    </div>
                  )}
                  {isJeeAdvancedPlan && isMultiSubjectExam && <p className="multi-subject-hint">PCM is selected by default for JEE Advanced. Untick any subject to tailor this paper.</p>}
                  {hasLockedFullSyllabusSubjects && <p className="multi-subject-hint">{competitiveExam} full syllabus uses its official subject scope, so these choices are locked.</p>}
                  {isMultiSubjectExam && !selectedSubjects.length && <p className="subject-selection-empty" role="status">No subject selected. Tick one or more subjects to continue.</p>}
                  {!isMultiSubjectExam && <p className="multi-subject-hint">Choose Part test or Full syllabus to select multiple subjects.</p>}
                  {!taxonomyLoading && taxonomyError && <p className="taxonomy-inline-state" role="status">{taxonomyError}</p>}
                  {!taxonomyLoading && !taxonomyError && eligibleSubjects.length === 0 && <p className="taxonomy-inline-state taxonomy-data-not-found" role="status"><b>Data not found.</b> No subjects with questions are available for this class and language. Change the Blueprint filters and try again.</p>}
                </div>

                <div className="form-field full-col">
                  <div className="field-row-label"><label className="field-label">Question pattern / format</label><span>Only formats valid for this assessment are shown</span></div>
                  <div className="pill-grid question-type-grid">
                    {patternOptions.map((item) => (
                      <button key={item.id} type="button" onClick={() => setQuestionType(item.id)} disabled={assessmentRule.locked && (assessmentRule.formats?.length || 0) === 1} className={`pill-option ${questionType === item.id ? 'active' : ''}`} title={item.title}>{item.label}</button>
                    ))}
                  </div>
                </div>

                <div className="form-field full-col">
                  <label className="field-label">Exam Title</label>
                  <input
                    type="text"
                    value={examTitle}
                    onChange={(e) => setExamTitle(e.target.value)}
                    placeholder="e.g. JEE Main Full Assessment 2026"
                    className="wizard-input"
                  />
                </div>

                <div className="form-field full-col">
                  <label className="field-label">Institute / Academy Name</label>
                  <div className="paper-identity-grid">
                    <input
                      type="text"
                      value={instituteName}
                      onChange={(e) => setInstituteName(e.target.value)}
                      placeholder={`e.g. ${tenant.paperInstituteName}`}
                      className="wizard-input"
                    />
                    <input
                      type="url"
                      value={instituteLogoUrl}
                      onChange={(e) => setInstituteLogoUrl(e.target.value)}
                      placeholder="Institute logo URL (optional)"
                      className="wizard-input"
                    />
                  </div>
                  <div className="paper-identity-actions">
                    <label className="watermark-control"><input type="checkbox" checked={showWatermark} onChange={(event) => setShowWatermark(event.target.checked)} /> <span>Show watermark on this paper</span></label>
                    {showWatermark && <input type="text" value={watermarkText} onChange={(event) => setWatermarkText(event.target.value)} placeholder={tenant.portalName} className="wizard-input watermark-text-input" aria-label="Watermark text" />}
                    <button type="button" className="paper-brand-save" onClick={() => void savePaperBrand()} disabled={paperBrandSaving}>{paperBrandSaving ? 'Saving identity…' : 'Save as my paper identity'}</button>
                  </div>
                  <small className="rule-lock-help">Your institute name, logo URL and watermark preference are saved to this teacher profile for the next paper.</small>
                </div>

                <div className="form-field full-col">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                    <label className="field-label" style={{ marginBottom: 0 }}>Target Paper Slots (कुल प्रश्न संख्या)</label>
                    <span style={{ fontSize: '0.74rem', color: '#64748B', fontWeight: 600 }}>{assessmentRule.locked ? 'Set by assessment rules' : 'Sets slots for chapter fill & paper size'}</span>
                  </div>
                  <div className={`number-stepper-row ${assessmentRule.locked ? 'is-rule-locked' : ''}`}>
                    {[10, 15, 20, 25, 30, 35, 40, 45, 50, 75].map((cnt) => (
                      <button
                        key={cnt}
                        type="button"
                        onClick={() => !assessmentRule.locked && setTotalQuestions(cnt)}
                        disabled={assessmentRule.locked}
                        className={`stepper-pill ${totalQuestions === cnt ? 'active' : ''}`}
                      >
                        {cnt} Qs
                      </button>
                    ))}
                    <div className="custom-count-wrap">
                      <span className="custom-count-label">Custom:</span>
                      <QuestionCountInput
                        value={totalQuestions}
                        onCount={setTotalQuestions}
                        disabled={assessmentRule.locked}
                        className="custom-stepper-input"
                        title="Set target question slots"
                      />
                    </div>
                  </div>
                </div>
              </div>

              {/* Chapters Selector with Search */}
              <div className="topics-selection-box blueprint-step step-two">
                <div className="topics-header-row">
                  <label className="field-label">
                    Selected chapter scope ({topicSelections.length})
                  </label>
                  {topicSelections.length > 8 ? (
                    <div className="selected-scope-summary" role="status" aria-label={`${topicSelections.length} chapters selected`}>
                      <span>Full scope selected</span>
                      {selectedScopeGroups.map((group) => <button key={group.subject} type="button" onClick={() => { setPickerSubject(group.subject); setPreviewTopic(''); setPreviewSelectedScope(true); }}>{group.subject} <b>{group.count} chapters</b></button>)}
                      <small>Manage individual chapters from the subject list on the left.</small>
                    </div>
                  ) : topicSelections.length > 0 ? (
                    <div className="selected-scope-list selected-scope-inline" aria-label="Selected chapters">
                      {topicSelections.map((scope) => (
                        <div className="selected-scope-chip" key={`${scope.subject}::${scope.topic}`}>
                          <button type="button" onClick={() => handleInspectScope(scope)} title={`Inspect ${scope.subject} · ${scope.topic}`}>
                            <span>{scope.subject}</span>
                            <strong>{scope.topic}</strong>
                          </button>
                          <button
                            type="button"
                            className="selected-scope-remove"
                            onClick={() => handleUnselectTopic(scope)}
                            aria-label={`Unselect ${scope.topic} from ${scope.subject}`}
                            title={`Unselect ${scope.topic}`}
                          >
                            ×
                          </button>
                        </div>
                      ))}
                    </div>
                  ) : null}
                  <div className="topics-quick-actions">
                    {assessmentType === 'full' && <><button type="button" onClick={() => void handleSelectFullSyllabus()} className="btn-text-action" disabled={selectingFullSyllabus || noChapterDataForSubject}>{selectingFullSyllabus ? 'Selecting full syllabus…' : 'Select full syllabus'}</button><span className="dot-sep">•</span></>}
                    <button type="button" onClick={handleSelectAllTopics} className="btn-text-action" disabled={noChapterDataForSubject}>Select all {pickerSubject || 'chapters'}</button>
                    <span className="dot-sep">•</span>
                    <button type="button" onClick={handleClearAllTopics} className="btn-text-action">Clear All</button>
                    {topicSelections.length > 0 && <>
                      <span className="dot-sep">•</span>
                      <button
                        type="button"
                        onClick={() => { setPreviewSelectedScope(true); setPreviewTopic(''); }}
                        className="btn-text-action scope-preview-trigger"
                      >
                        View selected questions ({topicSelections.length})
                      </button>
                    </>}
                  </div>
                </div>

                {replacementIndex === null && hasRequiredChapterScope && (
                  <div className="auto-select-banner" role="region" aria-label={t('paper.autoSelect.title')}>
                    <div className="auto-select-copy">
                      <b>{t('paper.autoSelect.title')}</b>
                      <span>
                        {isUploadMix && remainingSlots > 0 ? t('paper.mix.banner', { count: remainingSlots }) : remainingSlots > 0
                          ? t(topicSelections.length > 0 ? 'paper.autoSelect.summary' : 'paper.autoSelect.summaryFull', { count: remainingSlots, chapters: topicSelections.length, easy: easyPct, medium: medPct, hard: hardPct })
                          : t('paper.autoSelect.full', { count: paperQuestions.length })}
                      </span>
                      <small>{t('paper.autoSelect.manualHint')}</small>
                    </div>
                    <div className="auto-select-actions">
                      {/* Goes through Balance & build so the split and per-level
                          availability are seen before questions are picked. */}
                      <button type="button" className="auto-select-primary" onClick={() => (remainingSlots > 0 ? setBuilderStep(3) : void handleGeneratePaper())} disabled={generating}>
                        <Sparkles size={16} />
                        {generating ? t('paper.autoSelect.working') : isUploadMix && remainingSlots > 0 ? t('paper.mix.bannerCta', { count: remainingSlots }) : remainingSlots > 0 ? t('paper.autoSelect.cta', { count: remainingSlots }) : t('paper.autoSelect.openPaper')}
                      </button>
                      {remainingSlots > 0 && !isUploadMix && <button type="button" className="btn-text-action" onClick={() => setBuilderStep(3)}>{t('paper.autoSelect.changeSplit')}</button>}
                    </div>
                  </div>
                )}

                <div className="chapter-question-split">
                  <aside className="chapter-list-panel" aria-label="Chapter list">
                    <div className="picker-subject-tabs" aria-label="Subjects with available questions">
                      {(isMultiSubjectExam ? selectedSubjects : [selectedSubject]).map((subject) => <button key={subject} type="button" className={pickerSubject === subject && !isCombinedPreview ? 'active' : ''} onClick={() => { setPickerSubject(subject); setPreviewTopic(''); setPreviewSelectedScope(false); setTopicPreviewQuestions([]); }}>{subject}</button>)}
                    </div>
                    <p className="chapter-list-hint">Choose a subject, then a chapter. Its real questions and available sub-topics open on the right.</p>
                {/* Search Chapters */}
                <div className="chapter-search-wrap">
                  <Search size={14} className="chapter-search-icon" />
                  <input
                    type="text"
                    placeholder="Filter chapters (e.g. Optics, Mechanics, Thermodynamics)..."
                    value={chapterSearch}
                    onChange={(e) => setChapterSearch(e.target.value)}
                    className="chapter-search-input"
                  />
                  {chapterSearch && (
                    <button type="button" onClick={() => setChapterSearch('')} className="chapter-search-clear">×</button>
                  )}
                </div>

                <div className="topics-chips-scroll">
                  {availableTopics.length === 0 ? (
                    taxonomyLoading ? <div className="no-topics-notice">Loading chapters from syllabus database...</div> : <div className="no-topics-notice no-topics-data-not-found"><b>Data not found</b><span>No chapters with usable questions exist for {pickerSubject || 'this subject'}.</span><button type="button" onClick={() => setBuilderStep(1)}>Edit Blueprint</button></div>
                  ) : filteredTopics.length === 0 ? (
                    <div className="no-topics-notice">No chapters matching &ldquo;{chapterSearch}&rdquo;</div>
                  ) : (
                    visibleTopics.map((top) => {
                      const isChecked = topicSelections.some((selection) => selection.subject === pickerSubject && selection.topic === top);
                      return (
                        <button
                          key={top}
                          type="button"
                          onClick={() => handleToggleTopic(top)}
                          className={`topic-chip ${isChecked ? 'active' : ''}`}
                        >
                          <span className="chip-indicator">{isChecked ? '✓' : '+'}</span>
                          <span className="chip-text">{top}</span>
                        </button>
                      );
                    })
                  )}
                  {!chapterSearch && filteredTopics.length > 18 && <button type="button" className="topic-chip topic-more-toggle" onClick={() => setShowAllTopics((value) => !value)}>{showAllTopics ? 'Show fewer chapters' : `Show ${filteredTopics.length - 18} more chapters`}</button>}
                </div>
                  </aside>
                  <section className="question-picker-pane" aria-label="Questions in selected chapter">
                <div className="topic-preview-panel">
                  <div className="topic-preview-header">
                    <div className="question-filter-title">
                      <span>{replacementIndex !== null ? 'REPLACE QUESTION' : 'QUESTION PICKER'}</span>
                      <h4>{replacementIndex !== null ? `Choose a replacement for Question ${replacementIndex + 1}${previewTopic ? ` · ${previewTopic}` : ''}` : isCombinedPreview ? `Questions from ${topicSelections.length} selected chapters` : previewTopic ? `${pickerSubject} · ${previewTopic}` : 'Choose a chapter to inspect questions'}</h4>
                    </div>
                    {hasPreviewScope && <div className="picker-format-lock" role="status" aria-label="Question format selected in Blueprint">
                      <span>FORMAT</span>
                      <b>{questionTypeOption(questionType).label}</b>
                      <small>Set in Blueprint</small>
                      <button type="button" onClick={() => setBuilderStep(1)}>Change</button>
                    </div>}
                    <div className="topic-preview-actions">
                      {replacementIndex === null && checkedPreviewIds.length > 0 && <button type="button" className="add-topic-preview" onClick={() => void handleAddCheckedPreviewQuestions()}>Add checked ({checkedPreviewIds.length})</button>}
                      {/* The whole-scope auto fill is the banner's primary action; this
                          stays only as a per-chapter shortcut. */}
                      {replacementIndex === null && hasPreviewScope && !isCombinedPreview && !isUploadMix && <button type="button" className="fill-topic-preview" onClick={() => void handleFillFromPreviewTopic()} disabled={generating || paperQuestions.length >= totalQuestions}>{generating ? 'Adding…' : `Add chapter · ${Math.max(0, totalQuestions - paperQuestions.length)} slots`}</button>}
                      {replacementIndex === null && hasPreviewScope && <button type="button" className="remove-topic-preview" onClick={handleRemovePreviewTopicQuestions}>Remove {isCombinedPreview ? 'selected scope' : 'chapter'}{previewTopicQuestionCount ? ` (${previewTopicQuestionCount})` : ''}</button>}
                      {replacementIndex !== null && <label className="replace-band-filter">
                        <span>{t('paper.replace.difficulty')}</span>
                        <select value={replaceBand} onChange={(event) => setReplaceBand(event.target.value as typeof replaceBand)}>
                          <option value="all">{t('paper.replace.any')}</option>
                          <option value="easy">{t('paper.difficulty.label.easy')}</option>
                          <option value="medium">{t('paper.difficulty.label.medium')}</option>
                          <option value="hard">{t('paper.difficulty.label.hard')}</option>
                        </select>
                      </label>}
                      {replacementIndex !== null && <button type="button" className="fill-topic-preview" onClick={() => { setReplacementIndex(null); setBuilderMode('edit'); setStudioTab('editor'); }}>Cancel replace</button>}
                      {hasPreviewScope && replacementIndex === null && <button type="button" onClick={() => { setPreviewTopic(''); setPreviewSelectedScope(false); }}>Close</button>}
                    </div>
                  </div>
                  {!hasPreviewScope ? noChapterDataForSubject ? <div className="topic-picker-empty"><Filter size={22}/><b>Data not found</b><span>No chapters with usable questions are available for {pickerSubject}. Edit Blueprint to choose another class, language or subject.</span><button type="button" className="empty-state-action" onClick={() => setBuilderStep(1)}>Edit Blueprint</button></div> : <div className="topic-picker-empty"><BookOpen size={22}/><b>{replacementIndex !== null ? 'Choose a chapter for the replacement' : 'Select a chapter to start'}</b><span>Choose a subject, then a chapter. Use “View selected questions” to inspect all selected chapters together.</span></div> : previewLoading ? <div className="topic-picker-empty"><RefreshCw size={20} className="spin-icon"/><b>Loading scope questions</b><span>Fetching the matching {selectedLang === 'hi' ? 'Hindi' : 'English'} records.</span></div> : topicPreviewQuestions.length === 0 ? <div className="topic-picker-empty"><Filter size={22}/><b>Data not found</b><span>{isCombinedPreview ? 'No questions match the selected chapters, language or question format.' : 'No questions match this chapter, language or question format.'} Change a filter or select another chapter.</span></div> : <><div className="topic-preview-list">{/* Replace mode hides questions already on the paper: they can never be a replacement. */}{(replacementIndex !== null ? topicPreviewQuestions.filter((candidate) => !paperQuestions.some((item) => String(item._id || item.id) === String(candidate._id || candidate.id))) : topicPreviewQuestions).map((question, index) => {
                    const questionKey = String(question._id || question.id);
                    const isAdded = paperQuestions.some(item => String(item._id || item.id) === questionKey);
                    const isChecked = checkedPreviewIds.includes(questionKey);
                    return <article className="topic-preview-card" key={questionKey}>
                      <header>
                        <div><b>Question {index + 1}</b><span>#{question.id}</span></div>
                        <span className="topic-tier">{question.difficulty !== undefined && question.difficulty !== null ? difficultyBand(question.difficulty, pyqOnly) : 'Difficulty pending'}</span>
                        <label className="picker-check"><input type="checkbox" checked={isChecked} disabled={isAdded || replacementIndex !== null} onChange={() => setCheckedPreviewIds(previous => previous.includes(questionKey) ? previous.filter(id => id !== questionKey) : [...previous, questionKey])}/><span>Select</span></label>
                      </header>
                      {question.passage && <div className="case-passage-note"><b>{t('paper.card.passage')}</b><MathRenderer content={question.passage} /></div>}
                      <MathRenderer content={question.question} className="topic-question-stem" />
                      {question.question_image && <img src={question.question_image} alt="Question diagram" className="topic-question-image" onClick={() => onImageZoom(question.question_image!, `Question ${question.id} diagram`)} />}
                      <div className="topic-preview-meta">{isUploadedQuestion(question) && <span>{t(`upload.type.${question.question_type as UploadType}`)} · {t('upload.review.marks', { count: Number(question.marks) })}</span>}{question.question_image && <span>Diagram included</span>}<span>{question.subject || selectedSubject}</span>{question.topic && <span>{question.topic}</span>}{question.sub_topic && <span>{question.sub_topic}</span>}</div>
                      <div className="topic-preview-review" aria-label="Answer preview">
                        {question.options?.length ? <div className="topic-preview-options">
                          <span className="topic-review-label">Options</span>
                          {question.options.map((option) => {
                            const isCorrect = isCorrectOption(question, option.key);
                            return <div key={option.key} className={isCorrect ? 'is-correct' : ''}>
                              <span>{formatOptionKey(option.key)}</span>
                              <div>{option.text && <MathRenderer content={option.text} inline />}{option.image && <img src={option.image} alt={`Option ${formatOptionKey(option.key)}`} onClick={() => onImageZoom(option.image!, `Option ${formatOptionKey(option.key)}`)} />}</div>
                              {isCorrect && <em>Answer</em>}
                            </div>;
                          })}
                        </div> : question.correct_answer ? <div className="topic-answer-key"><span>Correct answer</span><MathRenderer content={answerWithUnit(question)} inline /></div> : null}
                        {question.solution && <details className="topic-solution-preview"><summary>Solution</summary><MathRenderer content={question.solution} />{question.solution_image && <img src={question.solution_image} alt="Solution diagram" onClick={() => onImageZoom(question.solution_image!, `Solution ${question.id} diagram`)} />}</details>}
                      </div>
                      <button type="button" onClick={() => void handleAddPreviewQuestion(question)} disabled={isAdded}>{isAdded ? <><Check size={14}/> Already in paper</> : replacementIndex !== null ? <><RefreshCw size={14}/> Use as replacement</> : <><Plus size={14}/> Add this question</>}</button>
                    </article>;
                  })}</div>{previewHasMore && <div className="topic-preview-more"><button type="button" onClick={() => void loadTopicPreview(true)} disabled={previewLoadingMore}>{previewLoadingMore ? 'Loading next questions…' : 'Load 12 more questions'}</button><span>Only a small matching batch is loaded at a time.</span></div>}</>}
                </div>
                  </section>
                </div>
              </div>
            </div>

            {/* Right Card: Question Blueprint & Difficulty */}
            <div className="wizard-card builder-blueprint-card blueprint-step step-three">
              <h3 className="card-heading">3. Paper balance & build</h3>

              <div className="form-fields-grid balance-top-grid">
                <div className="form-field balance-language-field">
                  <label className="field-label">Paper Language / माध्यम</label>
                  <div className="pill-grid">
                    <button
                      type="button"
                      onClick={() => setSelectedLang('en')}
                      className={`pill-option ${selectedLang === 'en' ? 'active' : ''}`}
                    >
                      English (EN)
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelectedLang('hi')}
                      className={`pill-option ${selectedLang === 'hi' ? 'active' : ''}`}
                    >
                      हिंदी (Hindi)
                    </button>
                  </div>
                </div>

                {isUploadMix ? <div className="form-field"><p className="upload-mix-note">{t('paper.mix.ownMarks')}</p></div> : <div className={`form-field scoring-settings-card ${supportsNegativeMarking ? 'has-negative-marking' : ''}`}>
                  <div className="scoring-settings-heading">
                    <div><span>Scoring</span><b>{supportsNegativeMarking ? `+${marksPerQuestion} correct · −${negativeMarks} incorrect` : `+${marksPerQuestion} for each correct answer`}</b></div>
                    {!supportsNegativeMarking && <small>No negative marking for this paper pattern</small>}
                  </div>
                  <div className="scoring-settings-grid">
                    <label>
                      <span>Marks per correct answer</span>
                      <input
                        type="number"
                        min={1}
                        value={marksPerQuestion}
                        onChange={(e) => setMarksPerQuestion(parseInt(e.target.value, 10) || 4)}
                        className="wizard-input"
                      />
                    </label>
                    {supportsNegativeMarking && <label>
                      <span>Negative marks per incorrect answer</span>
                      <input
                        type="number"
                        min={0}
                        value={negativeMarks}
                        onChange={(e) => setNegativeMarks(parseInt(e.target.value, 10) || 0)}
                        className="wizard-input"
                      />
                    </label>}
                  </div>
                </div>}

                <div className="form-field blueprint-readonly-summary" role="status">
                  <span>Question pattern</span>
                  <b>{questionTypeOption(questionType).label}</b>
                  <button type="button" onClick={() => setBuilderStep(1)}>Edit blueprint</button>
                </div>

                {!isUploadMix && <div className="form-field balance-filter-field">
                  <label className="field-label">Question Filters</label>
                  <div className="checkboxes-row">
                    <label className="checkbox-item">
                      <input
                        type="checkbox"
                        checked={pyqOnly}
                        onChange={(e) => setPyqOnly(e.target.checked)}
                      />
                      <span>Previous Year Questions (PYQ) Only</span>
                    </label>
                    <label className="checkbox-item">
                      <input
                        type="checkbox"
                        checked={hasImageOnly}
                        onChange={(e) => setHasImageOnly(e.target.checked)}
                      />
                      <span>Diagrams Only</span>
                    </label>
                  </div>
                </div>}
              </div>

              {isUploadMix && builderStep === 3 && <UploadMixTable
                scope={{ class_std: selectedClass, lang: selectedLang, subjects: selectedSubjects, scopes: topicSelections, excludeIds: paperQuestions.map((question) => String(question._id)) }}
                type={questionType}
                target={totalQuestions}
                inPaper={paperQuestions.length}
                split={{ easy: easyPct, medium: medPct, hard: hardPct }}
                onSplit={updateDifficulty}
                onPicked={(questions) => {
                  const count = addUploaded(questions);
                  // Part of a paper: stay here until it has all its questions.
                  if (paperQuestions.length + count < totalQuestions) {
                    showToast(t('paper.mix.addedPart', { count, left: totalQuestions - paperQuestions.length - count }));
                    return;
                  }
                  setStudioTab('editor');
                  setBuilderMode('edit');
                  showToast(t('paper.mix.added', { count, total: paperQuestions.length + count }));
                }}
              />}

              {/* Difficulty Ratio Breakdown */}
              {!isUploadMix && <div className="difficulty-ratio-box">
                <div className="ratio-header-row">
                  <span className="ratio-title">Difficulty Distribution</span>
                  <span className="ratio-subtitle" role="status">
                    Easy: {easyPct}% • {pyqOnly ? 'Medium' : 'Moderate'}: {medPct}% • {pyqOnly ? 'Hard' : 'Tough'}: {hardPct}%
                  </span>
                </div>

                <div className="difficulty-inputs">
                  <p>{t('paper.difficulty.sliderHelp')} {pyqOnly ? t('paper.difficulty.bandsPyq') : t('paper.difficulty.bands', { tough: includesExpertTier ? 'Tier 3–4' : 'Tier 3' })}</p>
                  {([
                    ['easy', pyqOnly ? 'Easy (Tier 0)' : 'Easy (Tier 0–1)', easyPct],
                    ['medium', pyqOnly ? 'Medium (Tier 1)' : 'Moderate (Tier 2)', medPct],
                    ['hard', pyqOnly ? 'Hard (Tier 2)' : (includesExpertTier ? 'Tough (Tier 3–4)' : 'Tough (Tier 3)'), hardPct],
                  ] as const).map(([level, label, value]) => (
                    <div className={`difficulty-input difficulty-input-${level}`} key={level}>
                      <span>{label}</span>
                      <input
                        type="range"
                        min={0}
                        max={100}
                        value={value}
                        onChange={(event) => updateDifficulty(level, event.target.value)}
                        aria-label={t('paper.difficulty.sliderLabel', { label })}
                        aria-valuetext={`${value}%`}
                      />
                      <input
                        type="number"
                        min={0}
                        max={100}
                        inputMode="numeric"
                        value={value}
                        onFocus={(event) => event.target.select()}
                        onChange={(event) => updateDifficulty(level, event.target.value)}
                        aria-label={t('paper.difficulty.sliderNumber', { label })}
                      />
                      <b>%</b>
                    </div>
                  ))}
                  <label className="difficulty-autofill">
                    <input type="checkbox" checked={autoFillLevels} onChange={(event) => setAutoFillLevels(event.target.checked)} />
                    <span><b>{t('paper.difficulty.autoFill')}</b>{t(autoFillLevels ? 'paper.difficulty.autoFillOn' : 'paper.difficulty.autoFillOff')}</span>
                  </label>
                </div>

                {availabilityReady && (availabilityLoading || tierAvailability) && (
                  <div className="difficulty-availability" role="status" aria-live="polite">
                    <span className="difficulty-availability-title">{t(autoFillLevels ? 'paper.difficulty.autoTitle' : 'paper.difficulty.availabilityTitle')}</span>
                    {availabilityLoading && !tierAvailability ? <span>{t('paper.difficulty.checking')}</span> : tierAvailability && <>
                      <ul>
                        {DIFFICULTY_LEVELS.map((level) => {
                          const { needed, available, planned } = tierAvailability.levels[level];
                          const label = t(pyqOnly ? `paper.difficulty.labelPyq.${level}` : `paper.difficulty.label.${level}`);
                          if (autoFillLevels) {
                            const moved = planned !== undefined && planned !== needed;
                            return <li key={level} className={needed ? 'is-ok' : 'is-unused'}>{t(moved ? 'paper.difficulty.autoLevelMoved' : 'paper.difficulty.autoLevel', { label, needed, planned: planned ?? needed })}</li>;
                          }
                          const short = available < needed;
                          return <li key={level} className={short ? 'is-short' : needed ? 'is-ok' : 'is-unused'}>
                            {needed === 0
                              ? t('paper.difficulty.levelUnused', { label })
                              : short
                                ? t('paper.difficulty.levelShort', { label, needed, available })
                                : t('paper.difficulty.levelOk', { label, needed })}
                          </li>;
                        })}
                      </ul>
                      {autoFillLevels && (tierAvailability.missing
                        ? <span className="difficulty-availability-short">{t('paper.difficulty.notEnoughTotal', { available: tierAvailability.requested - tierAvailability.missing, requested: tierAvailability.requested })}</span>
                        : DIFFICULTY_LEVELS.some((level) => tierAvailability.levels[level].planned !== tierAvailability.levels[level].needed) && <span>{t('paper.difficulty.autoMoved')}</span>)}
                      {!autoFillLevels && hasShortfall(tierAvailability) && <button type="button" className="difficulty-adjust-button" onClick={applyFittedSplit}>{t('paper.difficulty.adjust')}</button>}
                    </>}
                  </div>
                )}

                <div className="ratio-visual-bar">
                  <div className="bar-seg seg-easy" style={{ width: `${easyPct}%` }}>Easy {easyPct}%</div>
                  <div className="bar-seg seg-med" style={{ width: `${medPct}%` }}>Moderate {medPct}%</div>
                  <div className="bar-seg seg-hard" style={{ width: `${hardPct}%` }}>Tough {hardPct}%</div>
                </div>

              </div>}

              {/* Generate Button */}
              {generationError && <div className="generation-error" role="alert">
                <div><b>Generation could not be completed</b><span>{generationError.message}</span>{generationError.available !== undefined && generationError.requested !== undefined && <small>{generationError.available} matching questions are currently available; {generationError.requested} were requested.</small>}</div>
                <button type="button" onClick={() => setGenerationError(null)}>Dismiss</button>
              </div>}
              {!isUploadMix && <div className="wizard-action-footer">
                <button
                  type="button"
                  onClick={handleGeneratePaper}
                  disabled={generating || !hasRequiredChapterScope}
                  className="btn-huge-generate"
                >
                  <Sparkles size={16} />
                  <span>
                    {generating
                      ? 'Generating from 5.27 Lakh Databank...'
                      : !hasRequiredChapterScope
                      ? 'Choose a chapter in Step 2 first'
                      : paperQuestions.length >= totalQuestions
                      ? `Open paper with ${paperQuestions.length} selected questions`
                      : paperQuestions.length > 0
                      ? t('paper.generateMore', { count: remainingSlots, total: totalQuestions })
                      : `⚡ Generate ${totalQuestions} Questions Paper`}
                  </span>
                </button>
              </div>}
            </div>
          </div>
          <div className="wizard-step-footer">
            <div><span>STEP {builderStep} OF 3</span><b>{builderStep === 1 ? 'Set the assessment basics' : builderStep === 2 ? 'Select chapters and inspect real questions' : 'Set the paper balance before generating'}</b></div>
            <div>
              {builderStep > 1 && (
                <button type="button" className="wizard-back-button" onClick={() => setBuilderStep((builderStep - 1) as 1 | 2)}>
                  Back
                </button>
              )}
              {builderStep < 3 ? (
                <button
                  type="button"
                  className="wizard-next-button"
                  onClick={() => {
                    if (builderStep === 2) {
                      openBalanceStep();
                      return;
                    }
                    goToQuestionPicker();
                  }}
                  disabled={builderStep === 1 && !isBlueprintComplete}
                >
                  {builderStep === 1 ? 'Choose chapters' : 'Set paper balance'} <ChevronRight size={16} />
                </button>
              ) : isUploadMix ? (
                paperQuestions.length > 0 && <button type="button" className="wizard-next-button" onClick={() => { setStudioTab('editor'); setBuilderMode('edit'); }}>
                  {t('paper.mix.openPaper', { count: paperQuestions.length })} <ChevronRight size={16} />
                </button>
              ) : (
                <button
                  type="button"
                  className="wizard-next-button wizard-generate-button"
                  onClick={() => void handleGeneratePaper()}
                  disabled={generating || !hasRequiredChapterScope}
                >
                  <Sparkles size={16} />
                  {generating
                    ? 'Building paper…'
                    : !hasRequiredChapterScope
                    ? 'Choose a chapter in Step 2 first'
                    : paperQuestions.length >= totalQuestions
                    ? `Build Paper with ${paperQuestions.length} Selected Questions →`
                    : paperQuestions.length > 0
                    ? `Generate ${totalQuestions - paperQuestions.length} More (${totalQuestions} Total) →`
                    : `Generate ${totalQuestions} Question Paper →`}
                </button>
              )}
            </div>
          </div>
        </div>
      ) : (
        /* STATE 2: Interactive Paper Studio (Organize / Student Paper / Solutions) */
        <div className="paper-studio-container">
          {/* Paper Customization Toolbar (Options Style, Layout, Grid) */}
          <div className="paper-customization-toolbar hide-print">
            <div className="toolbar-setting-group">
              <span className="setting-label">Language:</span>
              <div className="setting-pill-buttons">
                <button
                  type="button"
                  disabled={switchingLang}
                  onClick={() => handleSwitchPaperLanguage('en')}
                  className={`btn-format-pill ${paperQuestions.some(q => (q.lang || 'en').toLowerCase() === 'en') ? 'active' : ''}`}
                >
                  English (EN)
                </button>
                <button
                  type="button"
                  disabled={switchingLang}
                  onClick={() => handleSwitchPaperLanguage('hi')}
                  className={`btn-format-pill ${paperQuestions.every(q => (q.lang || '').toLowerCase() === 'hi') ? 'active' : ''}`}
                >
                  {switchingLang ? 'Switching...' : 'हिंदी (HI)'}
                </button>
              </div>
            </div>

            <div className="toolbar-setting-group">
              <span className="setting-label">Option Labels:</span>
              <div className="setting-pill-buttons">
                <button
                  type="button"
                  onClick={() => setOptionFormat('abcd')}
                  className={`btn-format-pill ${optionFormat === 'abcd' ? 'active' : ''}`}
                >
                  (A), (B), (C), (D)
                </button>
                <button
                  type="button"
                  onClick={() => setOptionFormat('1234')}
                  className={`btn-format-pill ${optionFormat === '1234' ? 'active' : ''}`}
                >
                  (1), (2), (3), (4)
                </button>
              </div>
            </div>

            <div className="toolbar-setting-group">
              <span className="setting-label">Print Layout:</span>
              <div className="setting-pill-buttons">
                <button
                  type="button"
                  onClick={() => setColumnsMode('1-col')}
                  className={`btn-format-pill ${columnsMode === '1-col' ? 'active' : ''}`}
                >
                  Single Column
                </button>
                <button
                  type="button"
                  onClick={() => setColumnsMode('2-col')}
                  className={`btn-format-pill ${columnsMode === '2-col' ? 'active' : ''}`}
                >
                  Dual Column (2 Pages)
                </button>
              </div>
            </div>

            <div className="toolbar-setting-group">
              <span className="setting-label">Options Grid:</span>
              <div className="setting-pill-buttons">
                <button
                  type="button"
                  onClick={() => setOptionsLayout('2-col')}
                  className={`btn-format-pill ${optionsLayout === '2-col' ? 'active' : ''}`}
                >
                  2x2 Grid
                </button>
                <button
                  type="button"
                  onClick={() => setOptionsLayout('4-col')}
                  className={`btn-format-pill ${optionsLayout === '4-col' ? 'active' : ''}`}
                >
                  4 Columns (Row)
                </button>
                <button
                  type="button"
                  onClick={() => setOptionsLayout('1-col')}
                  className={`btn-format-pill ${optionsLayout === '1-col' ? 'active' : ''}`}
                >
                  Vertical
                </button>
              </div>
            </div>
          </div>

          {/* Studio Summary Bar */}
          <div className="studio-summary-bar hide-print">
            <div className="summary-left">
              <span className="summary-title">{examTitle}</span>
              <span className="summary-meta">
                {paperClassLabel} • {paperSubjectLabel} • {timeAllowed}
              </span>
            </div>

            <div className="summary-stats-pills">
              <div className="stat-pill">
                <span className="stat-label">Questions:</span>
                <span className="stat-value">{paperQuestions.length}</span>
              </div>
              <div className="stat-pill">
                <span className="stat-label">Max Marks:</span>
                <span className="stat-value">{totalMarks}{!hasUploaded && <> (+{marksPerQuestion}{negativeMarks > 0 ? `/-${negativeMarks}` : ''})</>}</span>
              </div>
              <div className={`stat-pill reuse-summary-pill ${reusedQuestionCount ? 'has-reuse' : ''}`} title={reusedQuestionCount ? 'Open question cards to replace or remove reused questions.' : 'No questions in this paper were found in saved papers or exams.'}>
                <span className="stat-label">Reuse check:</span>
                <span className="stat-value">{reusedQuestionCount ? `${reusedQuestionCount} used before` : 'All new'}</span>
              </div>
            </div>
          </div>

          {/* TAB 1: Editor & Reordering Workspace */}
          {studioTab === 'editor' && (
            <div className="studio-editor-view hide-print">
              <div className="editor-questions-list">
                {paperQuestions.map((q, idx) => {
                  const qNum = idx + 1;
                  const isSwapping = swappingId === (q._id || q.id || idx);
                  const isSolutionOpen = Boolean(openSolutions[q._id || q.id || idx]);
                  const priorUses = questionUsage[String(q._id || q.id)] || questionUsage[String(q.id)] || [];

                  return (
                    <div key={q._id || q.id || idx} className="question-card">
                      {/* Card Header matching exact Question Bank style */}
                      <div className="card-top-row">
                        <div className="card-left-badges">
                          <span className="q-index-pill">Q.{qNum}</span>
                          <span className="badge badge-subject">{q.subject || selectedSubject}</span>
                          <span className="badge badge-class">{q.class_std || selectedClass}</span>
                          {isUploadedQuestion(q) ? <span className="badge badge-qtype-subj">{t(`upload.type.${q.question_type as UploadType}`)}</span> : (() => {
                            const hasValidOptions = Array.isArray(q.options) && q.options.some((opt) => (opt.text && opt.text.trim().length > 0) || (opt.image && opt.image.trim().length > 0));
                            const qLower = (q.question || '').toLowerCase();
                            let typeLabel = 'MCQ';
                            let typeClass = 'badge-qtype-mcq';

                            if (qLower.includes('true or false') || qLower.includes('सत्य या असत्य') || qLower.includes('सत्य/असत्य')) {
                              typeLabel = 'True / False';
                              typeClass = 'badge-qtype-tf';
                            } else if (!hasValidOptions && q.correct_answer && String(q.correct_answer).trim().length > 0) {
                              typeLabel = 'Numerical';
                              typeClass = 'badge-qtype-num';
                            } else if (!hasValidOptions) {
                              typeLabel = 'Subjective';
                              typeClass = 'badge-qtype-subj';
                            }

                            return <span className={`badge ${typeClass}`}>{typeLabel}</span>;
                          })()}
                          {getDifficultyBadge(q.difficulty)}
                          {q.year && Number(q.year) > 0 ? (
                            <span className="badge badge-pyq">
                              <Calendar size={11} />
                              <span>PYQ {q.year}</span>
                            </span>
                          ) : null}
                          {priorUses.length > 0 && (
                            <span className="badge badge-reused" title={priorUses.map((usage) => usage.title).join(', ')}>
                              <Copy size={10} />
                              Used in {priorUses.length} saved {priorUses.length === 1 ? 'paper' : 'papers'}
                            </span>
                          )}
                          {/* Language Switcher Badge */}
                          <button
                            type="button"
                            onClick={() => handleToggleQuestionLang(idx)}
                            className="badge badge-lang"
                            title="Click to toggle English / Hindi"
                            style={{ cursor: 'pointer' }}
                          >
                            <Languages size={10} style={{ marginRight: '2px' }} />
                            <span>{q.lang ? String(q.lang).toUpperCase() : 'EN'}</span>
                          </button>
                        </div>

                        {/* Right Action Buttons Toolbar */}
                        <div className="card-right-actions">
                          <span className="badge badge-id">#{q.id}</span>

                          {/* Reorder Up/Down */}
                          <button
                            type="button"
                            onClick={() => handleMoveQuestion(idx, 'up')}
                            disabled={idx === 0}
                            className="btn-card-action"
                            title="Move Question Up"
                            style={{ padding: '4px 6px' }}
                          >
                            <ArrowUp size={12} />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleMoveQuestion(idx, 'down')}
                            disabled={idx === paperQuestions.length - 1}
                            className="btn-card-action"
                            title="Move Question Down"
                            style={{ padding: '4px 6px' }}
                          >
                            <ArrowDown size={12} />
                          </button>

                          {/* Replace / Swap Question */}
                          <button
                            type="button"
                            onClick={() => handleSwapQuestion(idx)}
                            disabled={isSwapping}
                            className="btn-card-action btn-swap-tag"
                            title="Replace with similar question from bank"
                          >
                            <RefreshCw size={12} className={isSwapping ? 'animate-spin' : ''} />
                            <span>{isSwapping ? 'Swapping...' : 'Replace Question'}</span>
                          </button>

                          {/* Choose a chapter-matched replacement */}
                          <button
                            type="button"
                            onClick={() => openChapterReplacementPicker(idx)}
                            className="btn-card-action btn-edit-tag"
                            title="Choose a replacement from this question's chapter"
                          >
                            <Pencil size={12} />
                            <span>Choose from chapter</span>
                          </button>

                          {/* Remove Question */}
                          <button
                            type="button"
                            onClick={() => handleDeleteQuestion(idx)}
                            className="btn-card-action btn-del-tag"
                            title="Remove from paper"
                          >
                            <Trash2 size={12} />
                          </button>
                        </div>
                      </div>

                      {priorUses.length > 0 && (
                        <div className="question-reuse-note" role="status">
                          <Copy size={13} aria-hidden="true" />
                          <span>
                            <b>Reuse check:</b> this question is already in {priorUses.map((usage) => usage.title).join(', ')}.
                            Use <b>Replace Question</b> or the remove icon above if you do not want it repeated.
                          </span>
                        </div>
                      )}

                      {/* Breadcrumb Hierarchy */}
                      {(q.topic || q.sub_topic) && (
                        <div className="taxonomy-breadcrumb">
                          <BookOpen size={12} className="crumb-icon" />
                          <span className="crumb-topic">{q.topic || 'General Topic'}</span>
                          {q.sub_topic && (
                            <>
                              <span className="crumb-sep">›</span>
                              <span className="crumb-subtopic">{q.sub_topic}</span>
                            </>
                          )}
                          <span className="crumb-sep">•</span>
                          <span className="crumb-marks">Marks: +{q.marks || marksPerQuestion} / -{q.negative_marks ?? resolveQuestionNegativeMarks(q, negativeMarks)}</span>
                        </div>
                      )}

                      {/* Question Stem Text */}
                      <div className="card-question-text">
                        {q.passage && questionBlock(paperQuestions, idx)[0] === idx && <div className="case-passage-note"><b>{t('paper.card.passage')}</b><MathRenderer content={q.passage} /></div>}
                        <MathRenderer content={q.question} />

                        {q.question_image && (
                          <div className="q-diagram-container">
                            <img
                              src={q.question_image}
                              alt={`Question ${qNum} diagram`}
                              className="diagram-image-preview"
                              onClick={() => onImageZoom(q.question_image || '', `Question ${qNum} Diagram`)}
                            />
                          </div>
                        )}
                      </div>

                      {/* Options Grid (or Numerical/Subjective Indicator) */}
                      {(() => {
                        const hasValidOptions = Array.isArray(q.options) && q.options.some((opt) => (opt.text && opt.text.trim().length > 0) || (opt.image && opt.image.trim().length > 0));
                        if (hasValidOptions) {
                          return (
                        <div className={`options-grid ${optionsLayout === '4-col' ? 'grid-4-col' : optionsLayout === '1-col' ? 'grid-1-col' : ''}`}>
                          {q.options?.map((opt) => {
                            const isCorrect = isCorrectOption(q, opt.key);
                            const displayLetter = formatOptionKey(opt.key);

                            return (
                              <div
                                key={opt.key}
                                className={`option-card ${isCorrect ? 'option-correct' : ''}`}
                              >
                                <span className={`option-letter ${isCorrect ? 'letter-correct' : ''}`}>
                                  {displayLetter}
                                </span>
                                <div className="option-body">
                                  {opt.text && <MathRenderer content={opt.text} inline />}
                                  {opt.image && (
                                    <div className="option-image-wrap">
                                      <img
                                        src={opt.image}
                                        alt={`Option ${displayLetter}`}
                                        className="option-preview-img"
                                        onClick={() => onImageZoom(opt.image || '', `Option (${displayLetter})`)}
                                      />
                                    </div>
                                  )}
                                </div>
                                {isCorrect && (
                                  <span className="option-correct-badge" title="Verified Correct Option">
                                    <CheckCircle2 size={13} />
                                  </span>
                                )}
                              </div>
                            );
                          })}
                        </div>
                          );
                        } else {
                          return (
                            <div className="non-mcq-response-box">
                              {q.correct_answer ? (
                                <div className="numerical-ans-callout">
                                  <span className="num-callout-tag">{isUploadedQuestion(q) ? t('paper.print.answer') : '🔢 Numerical / Correct Key:'}</span>
                                  <span className="num-callout-val"><MathRenderer content={answerWithUnit(q)} inline /></span>
                                </div>
                              ) : (
                                <div className="subjective-ans-callout">
                                  <span>✍️ Subjective / Theory Question (Descriptive response)</span>
                                </div>
                              )}
                            </div>
                          );
                        }
                      })()}

                      {/* Verified Editorial Solution Dropdown */}
                      <div className="card-footer-row">
                        <button
                          type="button"
                          onClick={() => toggleSolution(q._id || q.id || idx)}
                          className="btn-toggle-solution"
                        >
                          <Layers size={13} />
                          <span>View Verified Editorial Solution & Proof</span>
                          {isSolutionOpen ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                        </button>
                      </div>

                      {/* Expanded Solution Drawer */}
                      {isSolutionOpen && (
                        <div className="solution-drawer">
                          <div className="solution-drawer-header">
                            {!isUploadedQuestion(q) && <span className="sol-badge">
                              Correct Option: ({formatOptionKey(q.correct_option || q.correct_answer || '')})
                            </span>}
                            <span className="sol-heading-text">Editorial Solution & Step-by-Step Proof</span>
                          </div>

                          <div className="solution-body">
                            {q.solution ? (
                              <MathRenderer content={q.solution} />
                            ) : (
                              <p className="no-sol-text">No detailed editorial solution text recorded.</p>
                            )}

                            {q.solution_image && (
                              <div className="sol-diagram-wrap">
                                <img
                                  src={q.solution_image}
                                  alt={`Solution diagram for Q${qNum}`}
                                  className="solution-diagram-img"
                                  onClick={() => onImageZoom(q.solution_image || '', `Solution ${qNum} Diagram`)}
                                />
                              </div>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* TAB 2: Student Printable Question Paper */}
          {studioTab === 'preview' && (
            <div className="studio-printable-container">
              <div className="print-toolbar hide-print">
                <div className="print-hint">
                  <span>📄 Official Student Question Paper Format. Answers and solutions are completely hidden for test execution.</span>
                  <small>Opens your browser&apos;s Save as PDF dialog. Turn off browser headers and footers for a clean paper.</small>
                </div>
                <button
                  type="button"
                  onClick={() => void handlePrint('paper')}
                  className="btn-toolbar-print"
                >
                  <Printer size={14} />
                  <span>Download student PDF</span>
                </button>
              </div>

              <PaperPrintableDocument
                metadata={currentMetadata}
                questions={paperQuestions}
                mode="paper"
                onImageZoom={onImageZoom}
                optionFormat={optionFormat}
                columnsMode={columnsMode}
                optionsLayout={optionsLayout}
              />
            </div>
          )}

          {/* TAB 3: Teacher Solutions & Key Booklet */}
          {studioTab === 'solutions' && (
            <div className="studio-printable-container">
              <div className="print-toolbar hide-print">
                <div className="print-hint">
                  <span>🔑 Teacher Evaluation &amp; Step-by-Step Solutions Booklet with Quick Answer Matrix.</span>
                  <small>Opens your browser&apos;s Save as PDF dialog. Turn off browser headers and footers for a clean booklet.</small>
                </div>
                <button
                  type="button"
                  onClick={() => void handlePrint('solutions')}
                  className="btn-toolbar-print"
                >
                  <Printer size={14} />
                  <span>Download solutions PDF</span>
                </button>
              </div>

              <PaperPrintableDocument
                metadata={currentMetadata}
                questions={paperQuestions}
                mode="solutions"
                onImageZoom={onImageZoom}
                optionFormat={optionFormat}
                columnsMode={columnsMode}
                optionsLayout={optionsLayout}
              />
            </div>
          )}
        </div>
      )}

      {examCreatorOpen && (
        <ExamCreatorModal paper={{ id: 'paper-generator-draft', title: examTitle, instituteName, class_std: paperClassLabel, subject: paperSubjectLabel, timeAllowed, totalMarks, totalQuestions: paperQuestions.length, createdAt: '', updatedAt: '', questions: paperQuestions, instructions: paperInstructions }} onClose={() => { setExamCreatorOpen(false); void loadQuota(); }} showToast={showToast} />
      )}
    </div>
  );
}
