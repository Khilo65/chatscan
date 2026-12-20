import type { StoredDocument } from '../types';

// Keep the existing on-disk name field. IDs and page ownership never change.
const label = /^Document ([1-9]\d{0,8})(?: · (.+))?$/;

export function documentNumber(doc: StoredDocument): number {
  return Number(label.exec(doc.name)?.[1] ?? 0);
}

export function documentTitle(doc: StoredDocument): string {
  const match = label.exec(doc.name);
  return match ? match[2] ?? '' : doc.name;
}

function displayName(number: number, title: string): string {
  return 'Document ' + number + (title.trim() ? ' · ' + title.trim() : '');
}

// Older custom titles replaced the whole label. Reserve existing numbers first,
// and use project creation position for unnumbered titles where available.
export function numberedDocuments(documents: StoredDocument[]): StoredDocument[] {
  const used = new Map<string, Set<number>>();
  const positions = new Map<string, number>();
  const reserved = documents.map((doc) => {
    const numbers = used.get(doc.projectId) ?? new Set<number>();
    used.set(doc.projectId, numbers);
    const n = documentNumber(doc);
    if (!n || numbers.has(n)) return false;
    numbers.add(n);
    return true;
  });
  return documents.map((doc, i) => {
    const position = (positions.get(doc.projectId) ?? 0) + 1;
    positions.set(doc.projectId, position);
    if (reserved[i]) return doc;
    const numbers = used.get(doc.projectId)!;
    let n = position;
    while (numbers.has(n)) n++;
    numbers.add(n);
    return { ...doc, name: displayName(n, doc.name) };
  });
}

export function nextNumber(documents: StoredDocument[]): number {
  const used = new Set(documents.map(documentNumber));
  let next = documents.length + 1;
  while (used.has(next)) next++;
  return next;
}

export function numberError(documents: StoredDocument[], doc: StoredDocument, value: string): string {
  if (!/^[1-9]\d{0,8}$/.test(value)) return 'Enter a number from 1 to 999,999,999.';
  const taken = documents.some((other) => other.id !== doc.id && other.projectId === doc.projectId
    && (other.status === 'finished' || other.pageIds.length > 0) && documentNumber(other) === Number(value));
  return taken ? 'Document ' + value + ' already exists in this project.' : '';
}

export function editDocument(documents: StoredDocument[], id: string, value: string, title: string): StoredDocument[] {
  const doc = documents.find((item) => item.id === id);
  if (!doc || numberError(documents, doc, value) || title.length > 60 || /[\r\n]/.test(title)) return documents;
  const edited = documents.map((item) => item.id === id ? { ...item, name: displayName(Number(value), title) } : item);
  // An unused camera slot must never prevent the user from taking its number.
  return edited.map((item) => {
    if (item.id === id || item.projectId !== doc.projectId || item.status !== 'draft'
      || item.pageIds.length || documentNumber(item) !== Number(value)) return item;
    const next = nextNumber(edited.filter((d) => d.projectId === doc.projectId && d.id !== item.id));
    return { ...item, name: displayName(next, documentTitle(item)) };
  });
}
