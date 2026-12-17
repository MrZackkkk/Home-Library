export { initDatabase, type InitDatabaseOptions } from './schema.js';
export { DEFAULT_SHELVES, getAllShelves, replaceShelves } from './shelvesRepo.js';
export {
  getAllBooks,
  getBookById,
  getAllPlacements,
  createBook,
  updateBookCatalog,
  deleteBook,
  setBookPlacement,
  replaceShelfPlacements,
  updateBookReading,
  updateBookLoan,
} from './booksRepo.js';
export {
  getAllNotes,
  getNotesForBook,
  createNote,
  updateNote,
  deleteNote,
} from './notesRepo.js';
export { getFullLibrary, exportFullBackup, importFullBackup } from './backupRepo.js';
