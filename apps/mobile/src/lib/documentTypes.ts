/**
 * Document types (design note §24): the broad kinds a user can give a
 * document. The list is the app's — the plugin passes a manifest's
 * `documentType` through without knowing it — so a new kind is added here
 * alone.
 */
import { DOCUMENT_TYPES, type DocumentType } from '../types';

/** What the app shows for a type: the label on rows, a quiet caption in the picker. */
export const DOCUMENT_TYPE_INFO: Record<DocumentType, { label: string; caption: string }> = {
  exam: { label: 'Exam', caption: 'Tests, quizzes, midterms, finals' },
  essay: { label: 'Essay', caption: 'Papers, essays, drafts, theses' },
  assignment: { label: 'Assignment', caption: 'Homework, problem sets, lab reports' },
  notes: { label: 'Notes', caption: 'Lectures, reading notes, notebooks' },
  form: { label: 'Form', caption: 'Applications, surveys, slips' },
  paperwork: { label: 'Paperwork', caption: 'Letters, receipts, contracts' },
};

export function isDocumentType(value: unknown): value is DocumentType {
  return typeof value === 'string' && (DOCUMENT_TYPES as readonly string[]).includes(value);
}

/** The label a type is shown under; "None" when the document was given none. */
export function documentTypeLabel(type: DocumentType | undefined): string {
  return type === undefined ? 'None' : DOCUMENT_TYPE_INFO[type].label;
}
