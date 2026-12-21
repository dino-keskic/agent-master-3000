import React from 'react';
import { BoardTask } from '../../../shared/types';
import { VoiceEntry } from '../../voice/useVoiceConversation';

/** Scrollable recent transcript list rendered inside the VoiceDock popover. */

interface VoiceTranscriptListProps {
  entries: VoiceEntry[];
  targetTask?: BoardTask;
  tasks?: BoardTask[];
  onSelectTask: (task: BoardTask) => void;
}

export const VoiceTranscriptList: React.FC<VoiceTranscriptListProps> = ({
  entries,
  targetTask,
  tasks,
  onSelectTask
}) => (
  <div className="flex flex-col gap-1.5 overflow-y-auto max-h-[200px] pt-1.5 border-t border-line">
    {entries.length === 0 ? (
      <p className="m-0 text-[11.5px] text-ink-3 text-center py-3">
        Speak naturally — pause ~0.6s to send, or talk over me anytime to interrupt.
      </p>
    ) : (
      entries.map((entry) => {
        const linked = entry.taskId
          ? targetTask?.id === entry.taskId
            ? targetTask
            : tasks?.find((t) => t.id === entry.taskId)
          : undefined;
        return (
          <div
            key={entry.id}
            className={`text-[11.5px] rounded-md px-2 py-1.5 leading-snug ${
              entry.role === 'user'
                ? 'bg-acc-bg text-ink self-end max-w-[90%]'
                : entry.role === 'system'
                  ? 'bg-wait-bg text-wait-fg border border-wait-bd text-[11px]'
                  : 'bg-s3 text-ink-2 self-start max-w-[95%]'
            }`}
          >
            <div>{entry.text}</div>
            {linked && (
              <button
                type="button"
                onClick={() => onSelectTask(linked)}
                className="mt-0.5 text-[10px] font-medium text-acc-fg hover:underline cursor-pointer"
              >
                {linked.title || linked.id}
              </button>
            )}
          </div>
        );
      })
    )}
  </div>
);
