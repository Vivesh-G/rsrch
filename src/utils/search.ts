import type { DocumentItem } from '../types';
import { cleanDocName } from './document';

/**
 * Single shared document-matches-query predicate. Sidebar and
 * WorkspaceOverview must use the same one — previously the sidebar scanned
 * note bodies while the overview only checked name/title, so the same query
 * showed different results in each.
 */
export function docMatchesQuery(
  doc: DocumentItem,
  query: string,
  loweredNote?: string,
): boolean {
  const q = query.toLowerCase();
  if (cleanDocName(doc.name).toLowerCase().includes(q)) return true;
  if ((doc.note_title || '').toLowerCase().includes(q)) return true;
  if ((doc.tag || '').toLowerCase().includes(q)) return true;
  if (loweredNote && loweredNote.includes(q)) return true;
  return false;
}

export function buildLoweredNotes(
  notesCache?: Record<string, string>,
): Record<string, string> {
  if (!notesCache) return {};
  const map: Record<string, string> = {};
  for (const k of Object.keys(notesCache)) {
    const v = notesCache[k];
    map[k] = typeof v === 'string' ? v.toLowerCase() : '';
  }
  return map;
}
