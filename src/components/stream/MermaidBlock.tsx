import React, { useEffect, useId, useRef, useState } from 'react';
import { Modal, useComputedColorScheme } from '@mantine/core';
import { Check, Code2, Copy, Eye, Maximize2, RotateCcw, ZoomIn, ZoomOut } from 'lucide-react';
import {
  MermaidColorScheme,
  mermaidRenderKey,
  mermaidThemeConfig,
  normalizeMermaidError
} from '../../../shared/transcript/mermaid';
import { copyText } from '../../app/clipboard';

/**
 * Renders a ```mermaid fenced block as an interactive SVG diagram.
 *
 * Mermaid is dynamically imported on first use so transcripts without diagrams
 * never pay for its bundle. Renders are serialized (Mermaid holds global theme
 * state) and cached by `(scheme, source)` so streaming ticks on neighbouring
 * messages never re-layout finished diagrams.
 */

type MermaidApi = (typeof import('mermaid'))['default'];

let mermaidPromise: Promise<MermaidApi> | undefined;
let renderQueue: Promise<unknown> = Promise.resolve();
let lastScheme: MermaidColorScheme | undefined;

const MAX_SVG_CACHE = 80;
const svgCache = new Map<string, string>();

function loadMermaid(): Promise<MermaidApi> {
  mermaidPromise ??= import('mermaid').then((mod) => mod.default);
  return mermaidPromise;
}

function cacheSvg(key: string, svg: string): void {
  if (svgCache.size >= MAX_SVG_CACHE) {
    const oldest = svgCache.keys().next().value;
    if (oldest !== undefined) svgCache.delete(oldest);
  }
  svgCache.set(key, svg);
}

function renderMermaidSvg(id: string, code: string, scheme: MermaidColorScheme): Promise<string> {
  const key = mermaidRenderKey(code, scheme);
  const cached = svgCache.get(key);
  if (cached) return Promise.resolve(cached);

  const task = renderQueue.then(async () => {
    const hit = svgCache.get(key);
    if (hit) return hit;

    const mermaid = await loadMermaid();
    if (lastScheme !== scheme) {
      mermaid.initialize(mermaidThemeConfig(scheme));
      lastScheme = scheme;
    }
    const result = await mermaid.render(id, code.trim());
    cacheSvg(key, result.svg);
    return result.svg;
  });

  // Keep the queue alive even if one diagram has a syntax error.
  renderQueue = task.catch(() => undefined);
  return task;
}

/**
 * Parses Mermaid's sanitized SVG string via DOMParser and mounts it into `host`
 * without `dangerouslySetInnerHTML`, stripping any script nodes defensively.
 */
function mountSvg(host: HTMLDivElement | null, svg: string): void {
  if (!host) return;
  const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
  const root = doc.documentElement;
  if (root.nodeName.toLowerCase() !== 'svg') {
    host.replaceChildren();
    return;
  }
  for (const script of Array.from(root.querySelectorAll('script'))) {
    script.remove();
  }
  host.replaceChildren(document.importNode(root, true));
}

function SvgCanvas({ svg, className }: { svg: string; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    mountSvg(ref.current, svg);
  }, [svg]);
  return <div ref={ref} className={className} />;
}

export const MermaidBlock: React.FC<{ code: string }> = ({ code }) => {
  const scheme = useComputedColorScheme('dark') === 'light' ? 'light' : 'dark';
  const rawId = useId();
  const renderId = `mmd-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const cacheKey = mermaidRenderKey(code, scheme);

  const [rendered, setRendered] = useState<{ key: string; svg?: string; error?: string }>(() => {
    const cached = svgCache.get(cacheKey);
    return cached ? { key: cacheKey, svg: cached } : { key: cacheKey };
  });
  const [showSource, setShowSource] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [copied, setCopied] = useState(false);

  const trimmed = code.trim();
  const activeSvg = rendered.key === cacheKey ? rendered.svg : svgCache.get(cacheKey);
  const activeError = rendered.key === cacheKey ? rendered.error : undefined;

  useEffect(() => {
    if (!trimmed) return;
    if (svgCache.has(cacheKey)) return;

    let cancelled = false;
    void renderMermaidSvg(renderId, trimmed, scheme).then(
      (svg) => {
        if (!cancelled) setRendered({ key: cacheKey, svg });
      },
      (err: unknown) => {
        if (!cancelled) setRendered({ key: cacheKey, error: normalizeMermaidError(err) });
      }
    );
    return () => {
      cancelled = true;
    };
  }, [cacheKey, renderId, scheme, trimmed]);

  const copy = () => {
    void copyText(code).then((ok) => {
      if (!ok) return;
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    });
  };

  const openExpanded = () => {
    setZoom(1);
    setExpanded(true);
  };

  const showingDiagram = Boolean(activeSvg) && !showSource;

  return (
    <div className="md-code md-mermaid">
      <div className="md-code-head">
        <span className="font-mono">mermaid</span>
        <span className="flex items-center gap-2.5">
          {activeSvg && (
            <button
              type="button"
              onClick={() => setShowSource((prev) => !prev)}
              title={showSource ? 'Show diagram' : 'Show source'}
              aria-label={showSource ? 'Show diagram' : 'Show Mermaid source'}
              className="flex items-center gap-1 text-ink-4 hover:text-ink-2 transition-colors"
            >
              {showSource ? <Eye className="w-3 h-3" /> : <Code2 className="w-3 h-3" />}
              <span>{showSource ? 'Diagram' : 'Source'}</span>
            </button>
          )}
          {activeSvg && (
            <button
              type="button"
              onClick={openExpanded}
              title="Expand diagram"
              aria-label="Expand diagram"
              className="flex items-center gap-1 text-ink-4 hover:text-ink-2 transition-colors"
            >
              <Maximize2 className="w-3 h-3" />
            </button>
          )}
          <button
            type="button"
            onClick={copy}
            title="Copy source"
            aria-label={copied ? 'Copied' : 'Copy Mermaid source'}
            className="flex items-center gap-1 text-ink-4 hover:text-ink-2 transition-colors"
          >
            {copied ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
          </button>
        </span>
      </div>

      {showingDiagram && activeSvg ? (
        <div className="md-mermaid-stage">
          <SvgCanvas svg={activeSvg} className="md-mermaid-svg" />
        </div>
      ) : (
        <>
          {activeError && !showSource && (
            <div className="md-mermaid-error font-mono">{activeError}</div>
          )}
          <pre>
            <code>{code}</code>
          </pre>
        </>
      )}

      <Modal
        opened={expanded}
        onClose={() => setExpanded(false)}
        size="90%"
        centered
        title="Mermaid diagram"
        styles={{
          content: { background: 'rgb(var(--c-surface))', border: '1px solid rgb(var(--c-line))' },
          header: { background: 'rgb(var(--c-surface))', borderBottom: '1px solid rgb(var(--c-line))' }
        }}
      >
        <div className="flex items-center justify-end gap-1.5 pt-2 pb-3">
          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(0.4, Number((z - 0.2).toFixed(2))))}
            title="Zoom out"
            aria-label="Zoom out"
            className="h-7 px-2 rounded-md border border-line text-ink-3 hover:text-ink hover:bg-s3h inline-flex items-center"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <span className="font-mono text-xs text-ink-3 w-12 text-center tabular-nums">
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(3, Number((z + 0.2).toFixed(2))))}
            title="Zoom in"
            aria-label="Zoom in"
            className="h-7 px-2 rounded-md border border-line text-ink-3 hover:text-ink hover:bg-s3h inline-flex items-center"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setZoom(1)}
            title="Reset zoom"
            aria-label="Reset zoom"
            className="h-7 px-2 rounded-md border border-line text-ink-3 hover:text-ink hover:bg-s3h inline-flex items-center"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
        </div>
        <div className="md-mermaid-modal-stage">
          {activeSvg && (
            <div style={{ transform: `scale(${zoom})`, transformOrigin: 'top center' }}>
              <SvgCanvas svg={activeSvg} className="md-mermaid-svg" />
            </div>
          )}
        </div>
      </Modal>
    </div>
  );
};
