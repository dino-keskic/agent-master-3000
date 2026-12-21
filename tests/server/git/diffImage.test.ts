import test from 'node:test';
import assert from 'node:assert';
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { taskDiff } from '../../../server/git/diff.js';
import { DiffImageError, readDiffImage } from '../../../server/git/diffImage.js';

const PNG_A = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64'
);
const PNG_B = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR42mP8z8AAAAMBAQAY3Y2wAAAAAElFTkSuQmCC',
  'base64'
);

function initRepo(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'board-diff-img-'));
  const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, stdio: 'ignore' });
  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 't@example.com');
  git('config', 'user.name', 't');
  fs.mkdirSync(path.join(dir, 'assets'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'assets', 'hero.png'), PNG_A);
  fs.writeFileSync(path.join(dir, 'assets', 'removed.png'), PNG_A);
  fs.writeFileSync(path.join(dir, 'assets', 'rename-me.png'), PNG_A);
  git('add', '.');
  git('commit', '-q', '-m', 'base');
  return dir;
}

test('readDiffImage reads working tree, HEAD, renamed, deleted, and branch images safely', async () => {
  const dir = initRepo();
  const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), 'board-outside-'));
  const outsideFile = path.join(outsideDir, 'secret.png');
  fs.writeFileSync(outsideFile, PNG_A);

  try {
    const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, stdio: 'ignore' });

    // Branch feature vs main: commit modifications first.
    git('checkout', '-q', '-b', 'feat');
    fs.writeFileSync(path.join(dir, 'assets', 'hero.png'), PNG_B);
    git('add', 'assets/hero.png');
    git('commit', '-q', '-m', 'update hero on branch');

    const branchBefore = await readDiffImage({
      cwd: dir,
      scope: 'branch',
      side: 'before',
      relativePath: 'assets/hero.png'
    });
    assert.deepStrictEqual(branchBefore?.bytes, PNG_A);
    assert.strictEqual(branchBefore?.mimeType, 'image/png');

    // Dirty uncommitted edits on top of feat: branch 'after' stays at HEAD, uncommitted 'after' reads disk.
    fs.writeFileSync(path.join(dir, 'assets', 'hero.png'), PNG_A);
    fs.writeFileSync(path.join(dir, 'assets', 'untracked.png'), PNG_B);
    fs.unlinkSync(path.join(dir, 'assets', 'removed.png'));
    git('mv', 'assets/rename-me.png', 'assets/renamed.png');

    const branchAfter = await readDiffImage({
      cwd: dir,
      scope: 'branch',
      side: 'after',
      relativePath: 'assets/hero.png'
    });
    assert.deepStrictEqual(branchAfter?.bytes, PNG_B);

    const uncommittedBefore = await readDiffImage({
      cwd: dir,
      scope: 'uncommitted',
      side: 'before',
      relativePath: 'assets/hero.png'
    });
    assert.deepStrictEqual(uncommittedBefore?.bytes, PNG_B);

    const uncommittedAfter = await readDiffImage({
      cwd: dir,
      scope: 'uncommitted',
      side: 'after',
      relativePath: 'assets/untracked.png'
    });
    assert.deepStrictEqual(uncommittedAfter?.bytes, PNG_B);

    const untrackedBefore = await readDiffImage({
      cwd: dir,
      scope: 'uncommitted',
      side: 'before',
      relativePath: 'assets/untracked.png'
    });
    assert.strictEqual(untrackedBefore, null);

    const deletedBefore = await readDiffImage({
      cwd: dir,
      scope: 'uncommitted',
      side: 'before',
      relativePath: 'assets/removed.png'
    });
    assert.deepStrictEqual(deletedBefore?.bytes, PNG_A);

    const renamedBefore = await readDiffImage({
      cwd: dir,
      scope: 'uncommitted',
      side: 'before',
      relativePath: 'assets/rename-me.png'
    });
    assert.deepStrictEqual(renamedBefore?.bytes, PNG_A);

    const renamedAfter = await readDiffImage({
      cwd: dir,
      scope: 'uncommitted',
      side: 'after',
      relativePath: 'assets/renamed.png'
    });
    assert.deepStrictEqual(renamedAfter?.bytes, PNG_A);

    // Subdirectory cwd still resolves repo-relative diff paths.
    const subdir = path.join(dir, 'assets');
    const fromSubdir = await readDiffImage({
      cwd: subdir,
      scope: 'uncommitted',
      side: 'after',
      relativePath: 'assets/untracked.png'
    });
    assert.deepStrictEqual(fromSubdir?.bytes, PNG_B);

    // Path traversal, non-image extensions, and escaping symlinks are rejected.
    await assert.rejects(
      readDiffImage({ cwd: dir, scope: 'uncommitted', side: 'after', relativePath: '../secret.png' }),
      (err: unknown) => err instanceof DiffImageError && err.status === 400
    );
    await assert.rejects(
      readDiffImage({ cwd: dir, scope: 'uncommitted', side: 'after', relativePath: 'notes.txt' }),
      (err: unknown) => err instanceof DiffImageError && err.status === 400
    );

    fs.symlinkSync(outsideFile, path.join(dir, 'assets', 'escape.png'));
    await assert.rejects(
      readDiffImage({ cwd: dir, scope: 'uncommitted', side: 'after', relativePath: 'assets/escape.png' }),
      (err: unknown) => err instanceof DiffImageError && err.status === 403
    );

    // Untracked raster images larger than MAX_DIFF_BYTES (4MB) stay binary & non-truncated in taskDiff.
    fs.writeFileSync(path.join(dir, 'assets', 'large.png'), Buffer.alloc(4_500_000, 1));
    const diff = await taskDiff(dir, 'uncommitted');
    const large = diff.files.find((f) => f.path === 'assets/large.png');
    assert.ok(large);
    assert.strictEqual(large.binary, true);
    assert.strictEqual(large.truncated, undefined);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(outsideDir, { recursive: true, force: true });
  }
});
