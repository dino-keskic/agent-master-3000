import React, { useId } from 'react';
import { AlertTriangle, Check, Terminal } from 'lucide-react';
import {
  GLOBAL_VOICE_SHORTCUT_PRESETS,
  formatAcceleratorLabel
} from '../../../shared/desktop/background';
import { DesktopBridgeController } from '../../app/useDesktopBridge';
import { Banner, ToggleRow } from '../ui';

/**
 * Settings section for background menu bar mode, launch-at-login, Dock icon
 * visibility, and the OS-wide global voice shortcut (with CLI instructions
 * when running in a standard web browser).
 */

interface DesktopBackgroundSettingsProps {
  desktop: DesktopBridgeController | null;
}

export const DesktopBackgroundSettings: React.FC<DesktopBackgroundSettingsProps> = ({
  desktop
}) => {
  const shortcutLabelId = useId();

  if (!desktop) {
    return (
      <Banner tone="neutral" icon={<Terminal className="w-3.5 h-3.5" />}>
        System-wide global voice shortcuts and menu bar background mode are available in the
        macOS desktop app. From the terminal, run{' '}
        <code className="font-mono text-ink-2">agent-master-3000 --background</code> (check with{' '}
        <code className="font-mono text-ink-2">--status</code>, stop with{' '}
        <code className="font-mono text-ink-2">--stop</code>).
      </Banner>
    );
  }

  const { settings, globalShortcutRegistered, platform } = desktop.state;
  const isMac = platform === 'darwin';
  const activeLabel = formatAcceleratorLabel(settings.globalVoiceShortcut, platform);

  return (
    <div className="flex flex-col gap-2.5">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        <ToggleRow
          label="Run in background"
          description="Keep the board and voice mode alive in the menu bar when closing the window."
          checked={settings.runInBackground}
          onChange={(checked) => void desktop.updateSettings({ runInBackground: checked })}
        />
        <ToggleRow
          label="Start at login"
          description="Launch Agent Master 3000 automatically when you sign in."
          checked={settings.launchAtLogin}
          onChange={(checked) => void desktop.updateSettings({ launchAtLogin: checked })}
        />
        {isMac && (
          <ToggleRow
            label="Hide Dock icon when closed"
            description="Run strictly as a menu bar agent while the board window is hidden."
            checked={settings.hideDockIcon}
            disabled={!settings.runInBackground}
            onChange={(checked) => void desktop.updateSettings({ hideDockIcon: checked })}
          />
        )}
        <ToggleRow
          label="Global voice shortcut"
          description="Start and stop Voice Mode from any app, even when the window is hidden."
          checked={settings.globalVoiceShortcutEnabled}
          onChange={(checked) =>
            void desktop.updateSettings({ globalVoiceShortcutEnabled: checked })
          }
        />
      </div>

      {settings.globalVoiceShortcutEnabled && (
        <div className="flex flex-col gap-2 pt-1">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span id={shortcutLabelId} className="text-[12px] font-medium text-ink-2">
              Shortcut chord
            </span>
            <div
              role="radiogroup"
              aria-labelledby={shortcutLabelId}
              className="flex flex-wrap gap-1"
            >
              {GLOBAL_VOICE_SHORTCUT_PRESETS.map((preset) => {
                const selected = settings.globalVoiceShortcut === preset;
                return (
                  <button
                    key={preset}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    onClick={() =>
                      void desktop.updateSettings({ globalVoiceShortcut: preset })
                    }
                    className={`min-h-[26px] px-2.5 py-0.5 rounded font-mono text-[11px] border cursor-pointer transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent active:scale-95 ${
                      selected
                        ? 'bg-acc-bg text-acc-fg border-acc-bd'
                        : 'bg-s3 text-ink-3 border-line hover:text-ink'
                    }`}
                  >
                    {formatAcceleratorLabel(preset, platform)}
                  </button>
                );
              })}
            </div>
          </div>

          {globalShortcutRegistered ? (
            <p className="m-0 flex items-center gap-1.5 text-[11.5px] text-ok">
              <Check className="w-3.5 h-3.5" aria-hidden="true" />
              <span>
                Global shortcut <span className="font-mono">{activeLabel}</span> is registered
                system-wide.
              </span>
            </p>
          ) : (
            <Banner tone="wait" icon={<AlertTriangle className="w-3.5 h-3.5" />}>
              Could not register <span className="font-mono">{activeLabel}</span> globally — another
              app may already own it. Pick a different shortcut above.
            </Banner>
          )}
        </div>
      )}
    </div>
  );
};
