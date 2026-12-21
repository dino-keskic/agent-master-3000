import React, { useId } from 'react';
import { Check, Loader2, Play, Square } from 'lucide-react';
import {
  KOKORO_VOICES,
  SPEECH_SPEED_OPTIONS,
  formatSpeechSpeed
} from '../../../shared/voice/tts';

/**
 * Reusable voice preset selector with per-voice audio preview, speech speed
 * buttons centered at `1x`, and auto-announce toggle. Shared between the
 * floating VoiceDock popover and the Settings → Voice tab.
 */

export interface VoiceSettingsControlsProps {
  voiceId: string;
  speed: number;
  autoAnnounce: boolean;
  previewingVoiceId: string | null;
  loadingPreviewVoiceId: string | null;
  previewError: string | null;
  onSelectVoice: (voiceId: string) => void;
  onPreviewVoice: (voiceId: string) => void;
  onSelectSpeed: (speed: number) => void;
  onToggleAutoAnnounce: (enabled: boolean) => void;
  compact?: boolean;
}

export const VoiceSettingsControls: React.FC<VoiceSettingsControlsProps> = ({
  voiceId,
  speed,
  autoAnnounce,
  previewingVoiceId,
  loadingPreviewVoiceId,
  previewError,
  onSelectVoice,
  onPreviewVoice,
  onSelectSpeed,
  onToggleAutoAnnounce,
  compact = false
}) => {
  const autoAnnounceId = useId();
  const voiceGroupLabelId = useId();
  const speedGroupLabelId = useId();

  return (
    <div className="flex flex-col gap-2.5 text-[11.5px]">
      <div className="flex flex-col gap-1.5">
        <span id={voiceGroupLabelId} className="text-ink-2 font-medium">
          Voice
        </span>
        <div
          role="radiogroup"
          aria-labelledby={voiceGroupLabelId}
          className={`grid gap-1 ${compact ? 'grid-cols-1' : 'grid-cols-1 sm:grid-cols-2'}`}
        >
          {KOKORO_VOICES.map((preset) => {
            const selected = voiceId === preset.id;
            const isLoading = loadingPreviewVoiceId === preset.id;
            const isPlaying = previewingVoiceId === preset.id;
            const isActivePreview = isLoading || isPlaying;

            return (
              <div
                key={preset.id}
                className={`flex items-center gap-1 rounded-md border p-0.5 transition-colors ${
                  selected
                    ? 'bg-acc-bg/60 border-acc-bd'
                    : 'bg-s3/70 border-line hover:border-line-hi'
                }`}
              >
                <button
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => onSelectVoice(preset.id)}
                  className="flex-1 min-w-0 min-h-[26px] flex items-center justify-between gap-2 px-2 py-1 rounded text-left cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
                >
                  <span className="flex items-center gap-1.5 min-w-0">
                    <span
                      className={`font-medium truncate ${selected ? 'text-acc-fg' : 'text-ink'}`}
                    >
                      {preset.label}
                    </span>
                    <span className="text-[10px] font-mono text-ink-3 shrink-0">
                      {preset.accent}
                    </span>
                  </span>
                  {selected && (
                    <Check className="w-3.5 h-3.5 text-acc-fg shrink-0" aria-hidden="true" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => onPreviewVoice(preset.id)}
                  aria-pressed={isActivePreview}
                  aria-label={
                    isActivePreview
                      ? `Stop ${preset.label} voice preview`
                      : `Preview ${preset.label} voice`
                  }
                  title={isActivePreview ? `Stop ${preset.label}` : `Listen to ${preset.label}`}
                  className={`min-w-[26px] min-h-[26px] rounded inline-flex items-center justify-center shrink-0 cursor-pointer transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent active:scale-95 ${
                    isActivePreview
                      ? 'bg-acc-bg text-acc-fg border border-acc-bd'
                      : 'text-ink-3 hover:text-ink hover:bg-surface'
                  }`}
                >
                  {isLoading ? (
                    <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
                  ) : isPlaying ? (
                    <Square className="w-2.5 h-2.5 fill-current" aria-hidden="true" />
                  ) : (
                    <Play className="w-3 h-3" aria-hidden="true" />
                  )}
                </button>
              </div>
            );
          })}
        </div>
        <div aria-live="polite" className="min-h-[0px]">
          {previewError && (
            <p className="m-0 text-[11px] text-err-fg">{previewError}</p>
          )}
        </div>
      </div>

      <div className="flex items-center justify-between gap-2">
        <span id={speedGroupLabelId} className="text-ink-2 font-medium">
          Speed
        </span>
        <div
          role="group"
          aria-labelledby={speedGroupLabelId}
          className="flex items-center gap-1"
        >
          {SPEECH_SPEED_OPTIONS.map((spd) => {
            const active = Math.abs(speed - spd) < 0.03;
            return (
              <button
                key={spd}
                type="button"
                aria-pressed={active}
                onClick={() => onSelectSpeed(spd)}
                className={`min-h-[26px] px-2 py-0.5 rounded font-mono text-[10.5px] border cursor-pointer transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent active:scale-95 ${
                  active
                    ? 'bg-acc-bg text-acc-fg border-acc-bd'
                    : 'bg-s3 text-ink-3 border-line hover:text-ink'
                }`}
              >
                {formatSpeechSpeed(spd)}
              </button>
            );
          })}
        </div>
      </div>

      <label
        htmlFor={autoAnnounceId}
        className="flex items-center justify-between gap-2 cursor-pointer"
      >
        <span className="text-ink-2 font-medium">Announce board events</span>
        <input
          id={autoAnnounceId}
          type="checkbox"
          checked={autoAnnounce}
          onChange={(e) => onToggleAutoAnnounce(e.target.checked)}
          className="cursor-pointer accent-[rgb(var(--c-accent))]"
        />
      </label>
    </div>
  );
};
