import React, { useState } from 'react';
import { Maximize2, MessageSquarePlus } from 'lucide-react';
import { DiffFile } from '../../../shared/git/diff';
import {
  clickToImagePin,
  diffImageSides,
  diffImageUrl,
  formatImagePin
} from '../../../shared/git/imageDiff';
import { imagePinDraft } from '../../../shared/review/diffDrafts';
import { ChangelogComment, ImageCommentPin } from '../../../shared/types';
import { DiffScope } from '../../api';
import { MediaLightbox } from '../stream/MediaLightbox';
import { DraftControls } from './controls';

/**
 * Before/after image preview inside a changelog file block.
 *
 * Clicking anywhere on an image anchors a pinned comment at those normalized
 * coordinates; saved pins appear on top of the image and jump to their thread
 * below when clicked.
 */

export interface ImageDiffViewProps {
  taskId: string;
  file: DiffFile;
  cwd: string;
  scope: DiffScope;
  revision: number;
  comments: ChangelogComment[];
  pinNumbers: Map<string, number>;
  drafts: DraftControls;
  focusedId?: string | null;
  onJumpToComment?: (commentId: string) => void;
}

interface ImagePaneProps {
  label: string;
  tone: 'add' | 'del';
  version: 'before' | 'after';
  src: string;
  filePath: string;
  cwd: string;
  comments: ChangelogComment[];
  pinNumbers: Map<string, number>;
  draftPin?: ImageCommentPin;
  focusedId?: string | null;
  onStartWholeFile: () => void;
  onPinClick: (pin: ImageCommentPin) => void;
  onJumpToComment?: (commentId: string) => void;
  onExpand: (title: string) => void;
}

const CHECKERBOARD_STYLE: React.CSSProperties = {
  backgroundImage:
    'linear-gradient(45deg, rgba(128,128,128,0.12) 25%, transparent 25%), ' +
    'linear-gradient(-45deg, rgba(128,128,128,0.12) 25%, transparent 25%), ' +
    'linear-gradient(45deg, transparent 75%, rgba(128,128,128,0.12) 75%), ' +
    'linear-gradient(-45deg, transparent 75%, rgba(128,128,128,0.12) 75%)',
  backgroundSize: '16px 16px',
  backgroundPosition: '0 0, 0 8px, 8px -8px, -8px 0'
};

const ImagePane: React.FC<ImagePaneProps> = ({
  label,
  tone,
  version,
  src,
  filePath,
  comments,
  pinNumbers,
  draftPin,
  focusedId,
  onStartWholeFile,
  onPinClick,
  onJumpToComment,
  onExpand
}) => {
  // Keyed on `src` so a scope switch or diff refresh derives clean state on render without an effect.
  const [loadedDims, setLoadedDims] = useState<{ src: string; width: number; height: number } | null>(null);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);

  const dims = loadedDims?.src === src ? loadedDims : null;
  const failed = failedSrc === src;
  const sideComments = comments.filter((c) => c.imagePin?.version === version);
  const activeDraftPin = draftPin?.version === version ? draftPin : undefined;

  const handleImageClick = (e: React.MouseEvent<HTMLImageElement>) => {
    const pin = clickToImagePin(e.currentTarget.getBoundingClientRect(), e.clientX, e.clientY, version);
    if (pin) onPinClick(pin);
  };

  return (
    <div className="rounded-md border border-line bg-surface overflow-hidden flex flex-col">
      <div className="flex items-center gap-2 px-2.5 py-1.5 border-b border-hairline bg-surface-2">
        <span
          className={`font-mono text-[11px] font-semibold uppercase tracking-wide ${
            tone === 'add' ? 'text-add' : 'text-del'
          }`}
        >
          {label}
        </span>
        {dims && (
          <span className="font-mono text-[11px] text-ink-4 tabular-nums">
            {dims.width} × {dims.height} px
          </span>
        )}
        <span className="flex-1" />
        <button
          type="button"
          title={`Comment on ${filePath}`}
          aria-label={`Comment on ${filePath} (${label})`}
          onClick={onStartWholeFile}
          className="p-1 text-ink-3 hover:text-ink rounded hover:bg-surface-3 cursor-pointer border-0 bg-transparent transition-colors"
        >
          <MessageSquarePlus className="w-3.5 h-3.5" />
        </button>
        {!failed && (
          <button
            type="button"
            title={`View ${filePath} (${label}) full size`}
            aria-label={`View ${filePath} (${label}) full size`}
            onClick={() => onExpand(`${filePath} (${label})`)}
            className="p-1 text-ink-3 hover:text-ink rounded hover:bg-surface-3 cursor-pointer border-0 bg-transparent transition-colors"
          >
            <Maximize2 className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      <div
        className="p-3 flex items-center justify-center min-h-[140px]"
        style={CHECKERBOARD_STYLE}
      >
        {failed ? (
          <span className="font-mono text-xs text-ink-3">Could not load image preview.</span>
        ) : (
          <div className="relative inline-block max-w-full">
            <img
              src={src}
              alt={`${filePath} (${label})`}
              decoding="async"
              loading="lazy"
              onClick={handleImageClick}
              onLoad={(e) => {
                setLoadedDims({
                  src,
                  width: e.currentTarget.naturalWidth,
                  height: e.currentTarget.naturalHeight
                });
              }}
              onError={() => setFailedSrc(src)}
              className="block max-h-[420px] max-w-full object-contain cursor-crosshair select-none rounded-sm"
            />

            {sideComments.map((comment) => {
              const pin = comment.imagePin!;
              const number = pinNumbers.get(comment.id);
              const resolved = !!comment.resolvedAt;
              const focused = focusedId === comment.id;
              return (
                <button
                  key={comment.id}
                  type="button"
                  title={`${formatImagePin(pin)}: ${comment.body}`}
                  aria-label={`Comment pin #${number ?? ''} at ${formatImagePin(pin)}`}
                  style={{ left: `${pin.x * 100}%`, top: `${pin.y * 100}%` }}
                  onClick={(e) => {
                    e.stopPropagation();
                    onJumpToComment?.(comment.id);
                  }}
                  className={`absolute -translate-x-1/2 -translate-y-1/2 w-6 h-6 rounded-full border-2 border-white shadow-md font-mono text-[11px] font-bold flex items-center justify-center cursor-pointer transition-transform ${
                    resolved
                      ? 'bg-surface-3 text-ink-2 opacity-80 hover:opacity-100'
                      : 'bg-accent text-white hover:scale-110'
                  } ${focused ? 'scale-125 ring-2 ring-accent' : ''}`}
                >
                  {number ?? '•'}
                </button>
              );
            })}

            {activeDraftPin && (
              <span
                aria-hidden="true"
                style={{ left: `${activeDraftPin.x * 100}%`, top: `${activeDraftPin.y * 100}%` }}
                className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 w-6 h-6 rounded-full border-2 border-white bg-accent text-white shadow-md font-mono text-xs font-bold flex items-center justify-center animate-pulse"
              >
                +
              </span>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

export const ImageDiffView: React.FC<ImageDiffViewProps> = ({
  taskId,
  file,
  cwd,
  scope,
  revision,
  comments,
  pinNumbers,
  drafts,
  focusedId,
  onJumpToComment
}) => {
  const [lightbox, setLightbox] = useState<{ src: string; title: string } | null>(null);
  const { beforePath, afterPath } = diffImageSides(file);
  if (!beforePath && !afterPath) return null;

  const beforeUrl = beforePath
    ? diffImageUrl({ taskId, cwd, scope, side: 'before', path: beforePath, revision })
    : undefined;
  const afterUrl = afterPath
    ? diffImageUrl({ taskId, cwd, scope, side: 'after', path: afterPath, revision })
    : undefined;

  const twoUp = !!beforeUrl && !!afterUrl;
  const activeDraftPin =
    drafts.target?.path === file.path && (drafts.target.cwd || '') === cwd
      ? drafts.target.imagePin
      : undefined;

  const startWholeFile = () => drafts.start({ path: file.path, cwd, side: 'file', snippet: '' });
  const startPin = (pin: ImageCommentPin) => drafts.start(imagePinDraft(file.path, pin, cwd));

  return (
    <div className="bg-code p-3 border-b border-hairline flex flex-col gap-2">
      <div className={twoUp ? 'grid grid-cols-1 md:grid-cols-2 gap-3' : 'max-w-[720px] w-full mx-auto'}>
        {beforeUrl && (
          <ImagePane
            label={file.status === 'deleted' ? 'Deleted' : 'Before'}
            tone="del"
            version="before"
            src={beforeUrl}
            filePath={beforePath ?? file.path}
            cwd={cwd}
            comments={comments}
            pinNumbers={pinNumbers}
            draftPin={activeDraftPin}
            focusedId={focusedId}
            onStartWholeFile={startWholeFile}
            onPinClick={startPin}
            onJumpToComment={onJumpToComment}
            onExpand={(title) => setLightbox({ src: beforeUrl, title })}
          />
        )}
        {afterUrl && (
          <ImagePane
            label={file.status === 'added' ? 'Added' : 'After'}
            tone="add"
            version="after"
            src={afterUrl}
            filePath={afterPath ?? file.path}
            cwd={cwd}
            comments={comments}
            pinNumbers={pinNumbers}
            draftPin={activeDraftPin}
            focusedId={focusedId}
            onStartWholeFile={startWholeFile}
            onPinClick={startPin}
            onJumpToComment={onJumpToComment}
            onExpand={(title) => setLightbox({ src: afterUrl, title })}
          />
        )}
      </div>

      <span className="font-mono text-[11px] text-ink-4">
        Click anywhere on an image to pin a comment, or use the comment button for a whole-file note.
      </span>

      <MediaLightbox
        opened={!!lightbox}
        onClose={() => setLightbox(null)}
        src={lightbox?.src || ''}
        name={lightbox?.title}
      />
    </div>
  );
};
