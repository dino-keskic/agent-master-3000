import React, { useState } from 'react';
import { Collapse, UnstyledButton, Group } from '@mantine/core';
import { Brain, ChevronRight, Loader2 } from 'lucide-react';
import { Markdown } from './Markdown';
import { Surface } from '../ui';

interface ReasoningBlockProps {
  text: string;
  /** True while thought chunks are still arriving for this block. */
  isStreaming: boolean;
  /** True while this thought belongs to an active in-flight turn. */
  active?: boolean;
  durationMs?: number;
}

/**
 * One line of the thought for the collapsed header. Markers are stripped rather
 * than rendered: the preview is a single unstyled line, and `**like this**` in
 * it reads as noise.
 */
function preview(text: string, max = 90): string {
  return text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[*_`~#>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

/**
 * Collapsible reasoning panel. Opens itself while the model is thinking or the
 * thought is active in the current turn, and collapses once settled, unless the
 * user has taken manual control of it.
 */
export const ReasoningBlock: React.FC<ReasoningBlockProps> = ({ text, isStreaming, active = false, durationMs }) => {
  const shouldAutoOpen = isStreaming || active;
  const [manualOpen, setManualOpen] = useState<boolean | null>(null);
  const open = manualOpen ?? shouldAutoOpen;

  const seconds = durationMs && durationMs >= 1000 ? Math.round(durationMs / 1000) : null;
  const label = isStreaming
    ? 'Thinking…'
    : active
      ? (seconds ? `Thinking · ${seconds}s` : 'Current thought')
      : (seconds ? `Thought for ${seconds}s` : 'Thought process');
  const border = isStreaming ? 'run' : active ? 'accent' : 'default';

  // Reasoning stays neutral once settled. It is the most common block in a
  // long transcript, and a permanent colour would tint the whole log.
  return (
    <Surface level="s1" border={border} radius="md" className="overflow-hidden">
      <UnstyledButton
        onClick={() => setManualOpen(!open)}
        className="w-full px-2.5 py-[7px] tool-name hover:bg-surface-2 transition-colors"
      >
        <Group gap={8} wrap="nowrap">
          <ChevronRight className={`w-3 h-3 text-ink-4 shrink-0 transition-transform ${open ? 'rotate-90' : ''}`} />
          {isStreaming
            ? <Loader2 className="w-3.5 h-3.5 text-ink-3 shrink-0 animate-spin" />
            : <Brain className="w-3.5 h-3.5 text-ink-3 shrink-0" />}
          {!isStreaming && active && (
            <span className="w-1.5 h-1.5 rounded-full bg-run animate-pulse shrink-0" />
          )}
          <span className="text-[12.5px] font-medium text-ink-2 shrink-0 whitespace-nowrap">{label}</span>
          {!open && (
            <span className="text-[12.5px] text-ink-4 truncate min-w-0">
              {preview(text)}
            </span>
          )}
        </Group>
      </UnstyledButton>

      <Collapse in={open}>
        <div className="px-2.5 pb-2.5 pt-1.5 border-t border-hairline">
          <Markdown className="md-quiet">{text}</Markdown>
        </div>
      </Collapse>
    </Surface>
  );
};
