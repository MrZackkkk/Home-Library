import type Database from 'better-sqlite3';
import type { BookNote } from '../types.js';
import {
  generateServerId,
  normalizeNoteType,
  normalizeOptionalText,
  nowIso,
} from './helpers.js';

interface NoteRow {
  id: string;
  book_id: string;
  type: string;
  content: string;
  page_number: string | null;
  created_at: string;
  updated_at: string;
}

function rowToNote(row: NoteRow): BookNote {
  return {
    id: row.id,
    book_id: row.book_id,
    type: normalizeNoteType(row.type),
    content: row.content,
    page_number: row.page_number,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export function getAllNotes(db: Database.Database): BookNote[] {
  const rows = db
    .prepare('SELECT * FROM notes ORDER BY created_at DESC, rowid DESC')
    .all() as NoteRow[];
  return rows.map(rowToNote);
}

export function getNotesForBook(db: Database.Database, bookId: string): BookNote[] {
  const rows = db
    .prepare('SELECT * FROM notes WHERE book_id = ? ORDER BY created_at DESC, rowid DESC')
    .all(bookId) as NoteRow[];
  return rows.map(rowToNote);
}

export function createNote(
  db: Database.Database,
  bookId: string,
  input: {
    type?: unknown;
    content?: unknown;
    page_number?: unknown;
  }
): BookNote | null {
  const content = typeof input.content === 'string' ? input.content.trim() : '';
  if (!content) {
    throw new Error('Note content cannot be empty');
  }

  let result: BookNote | null = null;
  const tx = db.transaction(() => {
    const book = db.prepare('SELECT 1 FROM books WHERE id = ?').get(bookId);
    if (!book) return;

    const id = generateServerId('note');
    const type = normalizeNoteType(input.type);
    const pageNumber = normalizeOptionalText(input.page_number, 32);
    const ts = nowIso();

    db.prepare(`
      INSERT INTO notes (id, book_id, type, content, page_number, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(id, bookId, type, content, pageNumber, ts, ts);

    const row = db.prepare('SELECT * FROM notes WHERE id = ?').get(id) as NoteRow;
    result = rowToNote(row);
  });

  tx();
  return result;
}

export function updateNote(
  db: Database.Database,
  noteId: string,
  input: {
    type?: unknown;
    content?: unknown;
    page_number?: unknown;
  }
): BookNote | null {
  let result: BookNote | null = null;
  const tx = db.transaction(() => {
    const existing = db
      .prepare('SELECT * FROM notes WHERE id = ?')
      .get(noteId) as NoteRow | undefined;
    if (!existing) return;

    const content =
      input.content !== undefined
        ? typeof input.content === 'string'
          ? input.content.trim()
          : ''
        : existing.content;
    if (!content) {
      throw new Error('Note content cannot be empty');
    }

    const type = input.type !== undefined ? normalizeNoteType(input.type) : existing.type;
    const pageNumber =
      input.page_number !== undefined
        ? normalizeOptionalText(input.page_number, 32)
        : existing.page_number;

    db.prepare(`
      UPDATE notes
      SET type = ?, content = ?, page_number = ?, updated_at = ?
      WHERE id = ?
    `).run(type, content, pageNumber, nowIso(), noteId);

    const row = db.prepare('SELECT * FROM notes WHERE id = ?').get(noteId) as NoteRow;
    result = rowToNote(row);
  });

  tx();
  return result;
}

export function deleteNote(
  db: Database.Database,
  noteId: string
): { ok: true; id: string } | null {
  const res = db.prepare('DELETE FROM notes WHERE id = ?').run(noteId);
  if (res.changes === 0) return null;
  return { ok: true, id: noteId };
}
