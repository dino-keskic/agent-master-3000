import test from 'node:test';
import assert from 'node:assert';
import {
  MAX_INLINE_DATA_MEDIA_LENGTH,
  mediaKindForPath,
  mediaMimeForPath,
  mediaPartToMarkdown,
  parseVideoPathToken,
  resolveMediaTarget,
  resolveVideoLink,
  splitVideoLinks
} from '../../../shared/transcript/media.js';

test('classifies supported image and video extensions case-insensitively', () => {
  assert.strictEqual(mediaKindForPath('shot.PNG'), 'image');
  assert.strictEqual(mediaKindForPath('/tmp/photo.jpeg?v=2#top'), 'image');
  assert.strictEqual(mediaKindForPath('anim.webp'), 'image');
  assert.strictEqual(mediaKindForPath('pic.avif'), 'image');
  assert.strictEqual(mediaKindForPath('pic.bmp'), 'image');
  assert.strictEqual(mediaKindForPath('demo.MP4'), 'video');
  assert.strictEqual(mediaKindForPath('flow.webm?token=abc'), 'video');
  assert.strictEqual(mediaKindForPath('capture.mov'), 'video');
  assert.strictEqual(mediaKindForPath('clip.m4v'), 'video');
  assert.strictEqual(mediaKindForPath('clip.ogv'), 'video');
  assert.strictEqual(mediaKindForPath('notes.txt'), null);
  assert.strictEqual(mediaKindForPath('icon.svg'), null);
  assert.strictEqual(mediaKindForPath('/etc/passwd'), null);

  assert.strictEqual(mediaMimeForPath('shot.jpg'), 'image/jpeg');
  assert.strictEqual(mediaMimeForPath('demo.mov'), 'video/quicktime');
  assert.strictEqual(mediaMimeForPath('readme.md'), null);
});

test('resolves remote http(s) URLs, attachments, and safe data URLs', () => {
  assert.deepStrictEqual(resolveMediaTarget('https://img.shields.io/badge/build-passing-green'), {
    kind: 'image',
    url: 'https://img.shields.io/badge/build-passing-green'
  });
  assert.deepStrictEqual(resolveMediaTarget('https://cdn.example.com/demo.mp4?sig=1'), {
    kind: 'video',
    url: 'https://cdn.example.com/demo.mp4?sig=1'
  });
  assert.deepStrictEqual(resolveMediaTarget('/api/attachments/abc.png'), {
    kind: 'image',
    url: '/api/attachments/abc.png'
  });
  assert.deepStrictEqual(resolveMediaTarget('/api/attachments/abc.webm'), {
    kind: 'video',
    url: '/api/attachments/abc.webm'
  });

  const dataUrl = 'data:image/png;base64,iVBORw0KGgo=';
  assert.deepStrictEqual(resolveMediaTarget(dataUrl), {
    kind: 'image',
    url: dataUrl
  });
});

test('resolves local absolute, relative, and file:// media paths through /api/media', () => {
  assert.deepStrictEqual(
    resolveMediaTarget('./shots/ui.png', { cwd: '/repo/app', taskId: 'T-1' }),
    {
      kind: 'image',
      url: '/api/media?path=%2Frepo%2Fapp%2Fshots%2Fui.png&taskId=T-1',
      localPath: '/repo/app/shots/ui.png'
    }
  );
  assert.deepStrictEqual(
    resolveMediaTarget('../demo.mp4', { cwd: '/repo/app/sub' }),
    {
      kind: 'video',
      url: '/api/media?path=%2Frepo%2Fapp%2Fdemo.mp4',
      localPath: '/repo/app/demo.mp4'
    }
  );
  assert.deepStrictEqual(
    resolveMediaTarget('/tmp/screens/out.webp', { taskId: 'T-2' }),
    {
      kind: 'image',
      url: '/api/media?path=%2Ftmp%2Fscreens%2Fout.webp&taskId=T-2',
      localPath: '/tmp/screens/out.webp'
    }
  );
  assert.deepStrictEqual(
    resolveMediaTarget('file:///tmp/my%20clip.mov', { taskId: 'T-3' }),
    {
      kind: 'video',
      url: '/api/media?path=%2Ftmp%2Fmy%20clip.mov&taskId=T-3',
      localPath: '/tmp/my clip.mov'
    }
  );
  // Relative paths require a working directory.
  assert.strictEqual(resolveMediaTarget('./shots/ui.png'), null);
});

test('rejects unsafe schemes, SVG data URLs, and non-media local files', () => {
  assert.strictEqual(resolveMediaTarget('javascript:alert(1)'), null);
  assert.strictEqual(resolveMediaTarget('vbscript:msgbox(1)'), null);
  assert.strictEqual(resolveMediaTarget('data:text/html;base64,PHNjcmlwdD4='), null);
  assert.strictEqual(resolveMediaTarget('data:image/svg+xml;base64,PHN2Zz4='), null);
  assert.strictEqual(resolveMediaTarget('/etc/passwd'), null);
  assert.strictEqual(resolveMediaTarget('file:///etc/passwd'), null);
  assert.strictEqual(resolveMediaTarget('./secret.env', { cwd: '/repo' }), null);
  assert.strictEqual(resolveMediaTarget('ftp://example.com/pic.png'), null);
});

test('converts renderable OpenCode file/image parts to markdown and skips unsafe/oversized ones', () => {
  assert.strictEqual(
    mediaPartToMarkdown({ url: 'file:///tmp/shot.png', mime: 'image/png', filename: 'shot.png' }),
    '![shot.png](file:///tmp/shot.png)'
  );
  assert.strictEqual(
    mediaPartToMarkdown({ url: 'data:image/png;base64,QUJD', mime: 'image/png', filename: 'paste.png' }),
    '![paste.png](data:image/png;base64,QUJD)'
  );
  assert.strictEqual(
    mediaPartToMarkdown({ url: 'https://example.com/demo.mp4', mime: 'video/mp4' }),
    '![demo.mp4](https://example.com/demo.mp4)'
  );
  assert.strictEqual(
    mediaPartToMarkdown({ url: 'file:///tmp/notes.txt', mime: 'text/plain', filename: 'notes.txt' }),
    undefined
  );
  assert.strictEqual(
    mediaPartToMarkdown({ url: 'data:image/svg+xml;base64,PHN2Zz4=', mime: 'image/svg+xml' }),
    undefined
  );
  assert.strictEqual(
    mediaPartToMarkdown({
      url: `data:image/png;base64,${'A'.repeat(MAX_INLINE_DATA_MEDIA_LENGTH)}`,
      mime: 'image/png'
    }),
    undefined
  );
});

test('resolves markdown video links while leaving web pages and images alone', () => {
  assert.deepStrictEqual(resolveVideoLink('https://cdn.example.com/demo.mp4?sig=1'), {
    kind: 'video',
    url: 'https://cdn.example.com/demo.mp4?sig=1'
  });
  assert.deepStrictEqual(resolveVideoLink('file:///tmp/clip.webm', { taskId: 'T-1' }), {
    kind: 'video',
    url: '/api/media?path=%2Ftmp%2Fclip.webm&taskId=T-1',
    localPath: '/tmp/clip.webm'
  });
  assert.deepStrictEqual(resolveVideoLink('recordings/demo.mov', { cwd: '/repo', taskId: 'T-1' }), {
    kind: 'video',
    url: '/api/media?path=%2Frepo%2Frecordings%2Fdemo.mov&taskId=T-1',
    localPath: '/repo/recordings/demo.mov'
  });
  assert.deepStrictEqual(resolveVideoLink('/api/attachments/abc.mp4'), {
    kind: 'video',
    url: '/api/attachments/abc.mp4'
  });

  // Non-video targets must not be hijacked as embedded videos.
  assert.strictEqual(resolveVideoLink('https://example.com/docs'), null);
  assert.strictEqual(resolveVideoLink('https://example.com/shot.png'), null);
  assert.strictEqual(resolveVideoLink('./shots/ui.png', { cwd: '/repo' }), null);
  assert.strictEqual(resolveVideoLink('file:///etc/passwd'), null);
  assert.strictEqual(resolveVideoLink('javascript:alert(1)'), null);
});

test('parses local video path tokens conservatively for inline code and prose', () => {
  assert.deepStrictEqual(parseVideoPathToken('/tmp/demo.mp4', { taskId: 'T-2' }), {
    kind: 'video',
    url: '/api/media?path=%2Ftmp%2Fdemo.mp4&taskId=T-2',
    localPath: '/tmp/demo.mp4'
  });
  assert.deepStrictEqual(parseVideoPathToken('/tmp/my clip.mov'), {
    kind: 'video',
    url: '/api/media?path=%2Ftmp%2Fmy%20clip.mov',
    localPath: '/tmp/my clip.mov'
  });
  assert.deepStrictEqual(parseVideoPathToken('./demo.mp4', { cwd: '/repo' }), {
    kind: 'video',
    url: '/api/media?path=%2Frepo%2Fdemo.mp4',
    localPath: '/repo/demo.mp4'
  });
  assert.deepStrictEqual(parseVideoPathToken('.playwright/test.webm', { cwd: '/repo' }), {
    kind: 'video',
    url: '/api/media?path=%2Frepo%2F.playwright%2Ftest.webm',
    localPath: '/repo/.playwright/test.webm'
  });
  assert.deepStrictEqual(parseVideoPathToken('file:///tmp/rec.m4v'), {
    kind: 'video',
    url: '/api/media?path=%2Ftmp%2Frec.m4v',
    localPath: '/tmp/rec.m4v'
  });

  // Reject bare filenames, shell commands, globs, traversal, domains, and non-videos.
  assert.strictEqual(parseVideoPathToken('demo.mp4', { cwd: '/repo' }), null);
  assert.strictEqual(parseVideoPathToken('ffmpeg -i a.mp4 b.mp4', { cwd: '/repo' }), null);
  assert.strictEqual(parseVideoPathToken('/usr/bin/ffplay /tmp/demo.mp4', { cwd: '/repo' }), null);
  assert.strictEqual(parseVideoPathToken('recordings/*.mp4', { cwd: '/repo' }), null);
  assert.strictEqual(parseVideoPathToken('../outside/demo.mp4', { cwd: '/repo' }), null);
  assert.strictEqual(parseVideoPathToken('example.com/clips/demo.mp4', { cwd: '/repo' }), null);
  assert.strictEqual(parseVideoPathToken('~/Desktop/demo.mp4', { cwd: '/repo' }), null);
  assert.strictEqual(parseVideoPathToken('https://example.com/demo.mp4', { cwd: '/repo' }), null);
  assert.strictEqual(parseVideoPathToken('/tmp/notes.txt', { cwd: '/repo' }), null);
});

test('splits prose into text and bare video link segments while preserving punctuation', () => {
  const segments = splitVideoLinks('Recorded flow (see /tmp/demo.mp4) and clips/run.webm.', {
    cwd: '/repo',
    taskId: 'T-9'
  });
  assert.deepStrictEqual(segments, [
    { kind: 'text', text: 'Recorded flow (see ' },
    {
      kind: 'video',
      text: '/tmp/demo.mp4',
      target: '/tmp/demo.mp4',
      resolved: {
        kind: 'video',
        url: '/api/media?path=%2Ftmp%2Fdemo.mp4&taskId=T-9',
        localPath: '/tmp/demo.mp4'
      }
    },
    { kind: 'text', text: ') and ' },
    {
      kind: 'video',
      text: 'clips/run.webm',
      target: 'clips/run.webm',
      resolved: {
        kind: 'video',
        url: '/api/media?path=%2Frepo%2Fclips%2Frun.webm&taskId=T-9',
        localPath: '/repo/clips/run.webm'
      }
    },
    { kind: 'text', text: '.' }
  ]);

  assert.deepStrictEqual(splitVideoLinks('No videos here, just demo.mp4 prose.', { cwd: '/repo' }), [
    { kind: 'text', text: 'No videos here, just demo.mp4 prose.' }
  ]);
});
