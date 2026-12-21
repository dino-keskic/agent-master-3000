import test from 'node:test';
import assert from 'node:assert';
import {
  clickToImagePin,
  diffImageMime,
  diffImageSides,
  diffImageUrl,
  formatImagePin,
  isDiffImageFile,
  isRasterDiffImage,
  isSvgImage,
  normalizeImagePin
} from '../../../shared/git/imageDiff.js';

test('diffImageMime and predicates classify image and non-image paths', () => {
  assert.strictEqual(diffImageMime('assets/logo.png'), 'image/png');
  assert.strictEqual(diffImageMime('assets/PHOTO.JPG'), 'image/jpeg');
  assert.strictEqual(diffImageMime('icons/icon.svg'), 'image/svg+xml');
  assert.strictEqual(diffImageMime('hero.avif'), 'image/avif');
  assert.strictEqual(diffImageMime('favicon.ico'), 'image/x-icon');
  assert.strictEqual(diffImageMime('src/App.tsx'), null);
  assert.strictEqual(diffImageMime('README.md'), null);
  assert.strictEqual(diffImageMime('.png'), null);

  assert.strictEqual(isSvgImage('icons/icon.SVG'), true);
  assert.strictEqual(isSvgImage('assets/logo.png'), false);
  assert.strictEqual(isRasterDiffImage('assets/logo.png'), true);
  assert.strictEqual(isRasterDiffImage('icons/icon.svg'), false);
  assert.strictEqual(isRasterDiffImage('src/index.ts'), false);

  assert.strictEqual(isDiffImageFile({ path: 'a.webp' }), true);
  assert.strictEqual(isDiffImageFile({ path: 'a.txt', oldPath: 'a.png' }), true);
  assert.strictEqual(isDiffImageFile({ path: 'a.ts', oldPath: 'b.ts' }), false);
});

test('diffImageSides picks before and after paths by file status', () => {
  assert.deepStrictEqual(diffImageSides({ status: 'added', path: 'new.png' }), {
    afterPath: 'new.png'
  });
  assert.deepStrictEqual(diffImageSides({ status: 'deleted', path: 'old.png' }), {
    beforePath: 'old.png'
  });
  assert.deepStrictEqual(diffImageSides({ status: 'modified', path: 'hero.jpg' }), {
    beforePath: 'hero.jpg',
    afterPath: 'hero.jpg'
  });
  assert.deepStrictEqual(
    diffImageSides({ status: 'renamed', path: 'assets/next.png', oldPath: 'assets/prev.png' }),
    {
      beforePath: 'assets/prev.png',
      afterPath: 'assets/next.png'
    }
  );
  assert.deepStrictEqual(diffImageSides({ status: 'modified', path: 'src/app.ts' }), {
    beforePath: undefined,
    afterPath: undefined
  });
});

test('diffImageUrl encodes query parameters and optional revision', () => {
  const withoutRev = diffImageUrl({
    taskId: 'TASK 1',
    cwd: '/repo/my app',
    scope: 'uncommitted',
    side: 'after',
    path: 'assets/hero image.png'
  });
  assert.strictEqual(
    withoutRev,
    '/api/tasks/TASK%201/diff/image?cwd=%2Frepo%2Fmy+app&scope=uncommitted&side=after&path=assets%2Fhero+image.png'
  );

  const withRev = diffImageUrl({
    taskId: 'TASK-1',
    cwd: '/repo',
    scope: 'branch',
    side: 'before',
    path: 'a.svg',
    revision: 4
  });
  assert.strictEqual(
    withRev,
    '/api/tasks/TASK-1/diff/image?cwd=%2Frepo&scope=branch&side=before&path=a.svg&v=4'
  );
});

test('normalizeImagePin validates, rounds, and rejects invalid inputs', () => {
  assert.deepStrictEqual(normalizeImagePin({ x: 0.123456, y: 0.987654, version: 'after' }), {
    x: 0.1235,
    y: 0.9877,
    version: 'after'
  });
  assert.deepStrictEqual(normalizeImagePin({ x: 0, y: 1, version: 'before' }), {
    x: 0,
    y: 1,
    version: 'before'
  });

  assert.strictEqual(normalizeImagePin(undefined), undefined);
  assert.strictEqual(normalizeImagePin(null), undefined);
  assert.strictEqual(normalizeImagePin('bad'), undefined);
  assert.strictEqual(normalizeImagePin({ x: -0.01, y: 0.5, version: 'after' }), undefined);
  assert.strictEqual(normalizeImagePin({ x: 0.5, y: 1.01, version: 'before' }), undefined);
  assert.strictEqual(normalizeImagePin({ x: Number.NaN, y: 0.5, version: 'after' }), undefined);
  assert.strictEqual(normalizeImagePin({ x: 0.5, y: 0.5, version: 'file' }), undefined);
});

test('clickToImagePin clamps pointer coordinates and rejects empty rects', () => {
  assert.strictEqual(clickToImagePin({ left: 10, top: 20, width: 0, height: 100 }, 20, 30, 'after'), null);
  assert.deepStrictEqual(
    clickToImagePin({ left: 100, top: 50, width: 200, height: 100 }, 150, 100, 'after'),
    { x: 0.25, y: 0.5, version: 'after' }
  );
  assert.deepStrictEqual(
    clickToImagePin({ left: 100, top: 50, width: 200, height: 100 }, 50, 999, 'before'),
    { x: 0, y: 1, version: 'before' }
  );
});

test('formatImagePin renders readable coordinates', () => {
  assert.strictEqual(formatImagePin({ x: 0.254, y: 0.756, version: 'after' }), 'after, 25%, 76%');
});
