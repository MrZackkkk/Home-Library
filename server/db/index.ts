export { initDatabase, type InitDatabaseOptions } from './schema.js';
export {
  RevisionConflictError,
  getLayoutRevision,
  assertLayoutRevision,
  bumpLayoutRevision,
  getMetadataRevision,
  bumpMetadataRevision,
  getRevision,
  assertBaseRevision,
  bumpRevision,
} from './revision.js';
export { DEFAULT_SHELVES, getAllShelves, replaceShelves } from './shelvesRepo.js';
export {
  getAllBooks,
  getDeletedBooks,
  getBookById,
  getAllPlacements,
  createBook,
  updateBookCatalog,
  softDeleteBook,
  restoreBook,
  purgeBook,
  setBookPlacement,
  replaceShelfPlacements,
  updateBookReading,
  updateBookLoan,
  type ShelfPlacementsUpdate,
} from './booksRepo.js';
export {
  getAllActiveNotes,
  getNotesForBook,
  createNote,
  updateNote,
  deleteNote,
} from './notesRepo.js';
export { getFullLibrary, exportFullBackup, importFullBackup } from './backupRepo.js';
