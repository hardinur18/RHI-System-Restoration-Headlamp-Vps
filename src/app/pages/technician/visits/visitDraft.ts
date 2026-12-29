import type { VisitPhoto } from '../VisitPhotos';
import type { TechnicianOrder } from './visitModel';

export type ReportForm = {
  before: VisitPhoto[];
  after: VisitPhoto[];
  signature: Blob | null;
  note: string;
  editing: boolean;
  issueText: string;
  isReschedule: boolean;
};

export const emptyReport: ReportForm = {
  before: [],
  after: [],
  signature: null,
  note: '',
  editing: false,
  issueText: '',
  isReschedule: false,
};

export type PendingReport = {
  kind: 'finish' | 'edit';
  // A retry must not record the technician's location at a different stop.
  location: { lat: number; lng: number } | null;
  requestedAt: number;
};

export type VisitDraft = {
  key: string;
  revision: number;
  stage: string;
  form: ReportForm;
  pending?: PendingReport;
  queuedFor?: string;
  savedAt: number;
};

export function draftKey(scope: string, order: TechnicianOrder) {
  return JSON.stringify([scope, order.id]);
}

const lifetime = 24 * 60 * 60 * 1000;
const store = 'reports';
let database: Promise<IDBDatabase> | undefined;

function openDatabase() {
  if (database) return database;
  const opening = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('rhi-visit-drafts', 1);
    request.onupgradeneeded = () => {
      const drafts = request.result.createObjectStore(store, { keyPath: 'key' });
      drafts.createIndex('savedAt', 'savedAt');
      drafts.createIndex('queuedFor', 'queuedFor');
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        database = undefined;
      };
      db.onclose = () => {
        database = undefined;
      };
      resolve(db);
    };
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('Penyimpanan draf terkunci'));
  });
  database = opening;
  opening.catch(() => {
    if (database === opening) database = undefined;
  });
  return opening;
}

// Only signal "saved" when the transaction actually commits, including on quota failures.
async function run<T>(mode: IDBTransactionMode, operation: (table: IDBObjectStore) => IDBRequest<T>) {
  const db = await openDatabase();
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(store, mode);
    const request = operation(tx.objectStore(store));
    tx.oncomplete = () => resolve(request.result);
    tx.onabort = () => reject(tx.error);
  });
}

export async function queuedDrafts(scope: string) {
  await run('readwrite', (table) => {
    const cursor = table.index('savedAt').openKeyCursor(IDBKeyRange.upperBound(Date.now() - lifetime));
    cursor.onsuccess = () => {
      const row = cursor.result;
      if (row) {
        table.delete(row.primaryKey);
        row.continue();
      }
    };
    return cursor;
  });
  return run('readonly', (table) => table.index('queuedFor').getAllKeys(scope));
}

export async function readDraft(key: string): Promise<VisitDraft | undefined> {
  const draft: VisitDraft | undefined = await run('readonly', (table) => table.get(key));
  if (draft && Date.now() - draft.savedAt < lifetime) return draft;
}

export function writeDraft(draft: VisitDraft) {
  return run('readwrite', (table) => table.put(draft));
}

export function deleteDraft(key: string) {
  return run('readwrite', (table) => table.delete(key));
}
