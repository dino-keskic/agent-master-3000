/**
 * What the desktop app's right-click menu offers for a given click target.
 *
 * Electron does not ship a default browser context menu, so without this
 * right-clicking selected text or an input in the Mac app does nothing. Keeping
 * the decision here lets tests verify editable fields, text selections and
 * links without launching Electron; `desktop/main.ts` turns the items into a
 * native `Menu`.
 */

export interface ContextMenuState {
  isEditable: boolean;
  selectionText: string;
  linkURL?: string;
  editFlags: {
    canUndo?: boolean;
    canRedo?: boolean;
    canCut?: boolean;
    canCopy?: boolean;
    canPaste?: boolean;
    canDelete?: boolean;
    canSelectAll?: boolean;
  };
}

export type ContextMenuRole = 'cut' | 'copy' | 'paste' | 'pasteAndMatchStyle' | 'selectAll';

export type ContextMenuItem =
  | { kind: 'role'; role: ContextMenuRole; enabled: boolean }
  | { kind: 'copyLink'; url: string }
  | { kind: 'separator' };

export function contextMenuItems(state: ContextMenuState): ContextMenuItem[] {
  const items: ContextMenuItem[] = [];
  const flags = state.editFlags;

  if (state.isEditable) {
    items.push(
      { kind: 'role', role: 'cut', enabled: Boolean(flags.canCut) },
      { kind: 'role', role: 'copy', enabled: Boolean(flags.canCopy) },
      { kind: 'role', role: 'paste', enabled: Boolean(flags.canPaste) },
      { kind: 'role', role: 'pasteAndMatchStyle', enabled: Boolean(flags.canPaste) },
      { kind: 'separator' },
      { kind: 'role', role: 'selectAll', enabled: Boolean(flags.canSelectAll) }
    );
  } else if (state.selectionText.length > 0 || flags.canCopy) {
    items.push({ kind: 'role', role: 'copy', enabled: true });
    if (flags.canSelectAll) {
      items.push({ kind: 'role', role: 'selectAll', enabled: true });
    }
  }

  const link = state.linkURL?.trim();
  if (link) {
    if (items.length > 0) items.push({ kind: 'separator' });
    items.push({ kind: 'copyLink', url: link });
  }

  return items;
}
