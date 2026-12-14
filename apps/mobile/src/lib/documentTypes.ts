import { DOCUMENT_TYPES, type DocumentType } from '../types';

/** Display names for labels on older scans. */
const DOCUMENT_TYPE_LABELS: Record<DocumentType, string> = {
  general: 'General document',
  archival: 'Archival material',
  notes: 'Notes',
  form: 'Form',
  paperwork: 'Paperwork',
  exam: 'Exam',
  essay: 'Essay',
  assignment: 'Assignment',
};

export function isDocumentType(value: unknown): value is DocumentType {
  return typeof value === 'string' && (DOCUMENT_TYPES as readonly string[]).includes(value);
}

export function documentTypeLabel(type: DocumentType): string {
  return DOCUMENT_TYPE_LABELS[type];
}
