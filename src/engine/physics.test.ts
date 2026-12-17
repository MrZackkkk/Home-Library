import assert from 'node:assert/strict';
import { DEFAULT_SHELVES } from './defaults';
import {
  computeShelfStats,
  computeSnappedPlacement,
  evaluateBookstoreFit,
  findRotationPlacement,
  getShelfUsableAreaCm2,
  settleShelfPlacements,
  validateRectInShelf,
} from './physics';
import type { Book, Placement } from '../types';

const [wallShelf, nicheA, nicheB] = DEFAULT_SHELVES;

// 1. Usable area calculations
assert.equal(getShelfUsableAreaCm2(wallShelf), 1125);
assert.equal(getShelfUsableAreaCm2(nicheA), 775.52);
assert.equal(getShelfUsableAreaCm2(nicheB), 775.52);

// 2. Horizontal book crossing 17.0 cm boundary in Niche A (open L-cavity)
const crossCheck = validateRectInShelf(nicheA, { x: 10.0, y: 0, w: 20.0, h: 3.0 }, []);
assert.equal(crossCheck.valid, true, 'Horizontal book should cross 17.0cm boundary freely');

// 3. Book entering Niche A top-right blocked cutout (x > 17.0 and y+h > 17.8)
const cutoutHitA = validateRectInShelf(nicheA, { x: 15.0, y: 0, w: 4.0, h: 20.0 }, []);
assert.equal(cutoutHitA.valid, false, 'Book entering Niche A top-right cutout must be blocked');

// 4. Book standing flush inside Niche A tall left zone (x=13.0, w=4.0 => right edge 17.0)
const flushTallA = validateRectInShelf(nicheA, { x: 13.0, y: 0, w: 4.0, h: 27.0 }, []);
assert.equal(flushTallA.valid, true, 'Book flush at x=17.0 in tall zone must be valid');

// 5. Mirrored Niche B: top-left cutout [0, 17.4] x [17.8, 27.4]
const cutoutHitB = validateRectInShelf(nicheB, { x: 16.0, y: 0, w: 4.0, h: 20.0 }, []);
assert.equal(cutoutHitB.valid, false, 'Book entering Niche B top-left cutout must be blocked');

const flushTallB = validateRectInShelf(nicheB, { x: 17.4, y: 0, w: 4.0, h: 27.0 }, []);
assert.equal(flushTallB.valid, true, 'Book flush at x=17.4 in Niche B tall right zone must be valid');

const crossCheckB = validateRectInShelf(nicheB, { x: 5.0, y: 0, w: 20.0, h: 3.0 }, []);
assert.equal(crossCheckB.valid, true, 'Horizontal book should cross 17.4cm boundary in Niche B');

// 6. Horizontal stacking & gravity snapping
const baseBook = { x: 5.0, y: 0, w: 20.0, h: 3.0 };
const stackedSnap = computeSnappedPlacement(wallShelf, 18.0, 2.5, 5.2, 6.0, [baseBook]);
assert.equal(stackedSnap.valid, true);
assert.equal(stackedSnap.x, 5.0, 'Should snap left-aligned onto base book');
assert.equal(stackedSnap.y, 3.0, 'Should drop onto top of base book under gravity');

// 7. Horizontal stack acting as bookend next to vertical book
const bookendSnap = computeSnappedPlacement(wallShelf, 3.0, 22.0, 25.3, 0, [baseBook]);
assert.equal(bookendSnap.valid, true);
assert.equal(bookendSnap.x, 25.0, 'Should snap flush against right edge of horizontal book');
assert.equal(bookendSnap.y, 0, 'Should rest on floor');

// 8. Gravity settle pass when bottom book is removed
const books: Book[] = [
  { id: 'b1', title: 'Top', color: '#111111', height: 20, width: 3, depth: 15 },
];
const bookMap = new Map(books.map((b) => [b.id, b]));
const floating: Placement[] = [
  { bookId: 'b1', shelfId: wallShelf.id, x: 5.0, y: 3.0, orientation: 'horizontal' },
];
const settled = settleShelfPlacements(wallShelf, floating, bookMap);
assert.equal(settled.evictedBookIds.length, 0);
assert.equal(settled.placements[0].y, 0, 'Unsupported book should drop to floor');

// 9. Rotation in place
const tallBook: Book = { id: 't1', title: 'Tall', color: '#222222', height: 22.0, width: 3.0, depth: 23.5 };
const rot = findRotationPlacement(
  wallShelf,
  tallBook,
  { bookId: 't1', shelfId: wallShelf.id, x: 42.0, y: 0, orientation: 'vertical' },
  []
);
assert.ok(rot, 'Should rotate near right wall by shifting left');
assert.equal(rot.orientation, 'horizontal');
assert.equal(rot.x, 23.0, 'Rotated 22cm-wide book should fit flush at right wall (45 - 22 = 23)');

// 10. Shelf stats + depth overhang check
const statsBookMap = new Map<string, Book>([
  ['t1', tallBook],
]);
const stats = computeShelfStats(
  nicheA,
  [{ bookId: 't1', shelfId: nicheA.id, x: 10.0, y: 0, orientation: 'horizontal' }],
  statsBookMap
);
assert.equal(stats.bookCount, 1);
assert.equal(stats.overhangCount, 1);
assert.equal(stats.overhangBooks[0].overhangCm, 1.5);
assert.equal(stats.freeFloorWidthCm, 12.4);
assert.equal(stats.tallZoneClearanceCm, 24.4);
assert.equal(stats.lowZoneClearanceCm, 14.8);

// 11. Bookstore fit check (standing + flat + depth overhang + clearance)
const fitResults = evaluateBookstoreFit(
  DEFAULT_SHELVES,
  [{ bookId: 't1', shelfId: nicheA.id, x: 0, y: 0, orientation: 'vertical' }],
  statsBookMap,
  { height: 26.0, width: 3.0, depth: 21.0 }
);
const wallFit = fitResults.find((r) => r.shelf.id === wallShelf.id)!;
const nicheAFit = fitResults.find((r) => r.shelf.id === nicheA.id)!;
assert.equal(wallFit.standing.fits, false, '26cm tall book cannot stand on 25cm wall shelf');
assert.equal(wallFit.flat.fits, true, '26cm book can lie flat on 45cm wide wall shelf');
assert.equal(wallFit.depthOk, false, '21cm deep book overhangs 20cm deep wall shelf');
assert.equal(wallFit.overhangCm, 1.0);
assert.equal(nicheAFit.standing.fits, true, '26cm book can stand in Niche A tall zone (27.4cm)');
assert.equal(nicheAFit.standing.zone, 'tall');
assert.equal(nicheAFit.standing.verticalClearanceCm, 1.4);
assert.equal(nicheAFit.depthOk, true, '21cm deep book fits 22cm deep Niche A');
assert.equal(nicheAFit.depthMarginCm, 1.0);

console.log('All 11 bookshelf physics, analytics & fit-check assertions passed!');
