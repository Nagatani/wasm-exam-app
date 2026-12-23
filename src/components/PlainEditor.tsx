import type { ClipboardEvent, KeyboardEvent } from 'react';

const MODIFIER_KEYS = new Set(['Shift', 'Control', 'Alt', 'Meta', 'CapsLock']);

interface PlainEditorProps {
  value: string;
  onChange: (value: string) => void;
  readOnly: boolean;
  ariaLabel: string;
  fontSize: number;
  height: string | undefined;
  onKeystroke?: () => void;
  onPasteText?: (length: number) => void;
  onCopyText?: (kind: 'copy' | 'cut', text: string) => void;
  onCmdEnter?: () => void;
  onCmdS?: () => void;
  onReload: () => void;
}

/**
 * What CodeEditor shows when Monaco can't be loaded: a plain text field, so an
 * exam can go on. It reports keystrokes, pastes and copies the way the editor
 * does (docs/design-principles.md). Tab moves the focus, as in any form.
 */
export function PlainEditor({
  value,
  onChange,
  readOnly,
  ariaLabel,
  fontSize,
  height,
  onKeystroke,
  onPasteText,
  onCopyText,
  onCmdEnter,
  onCmdS,
  onReload,
}: PlainEditorProps) {
  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (MODIFIER_KEYS.has(e.key)) return;
    onKeystroke?.();
    if (!e.ctrlKey && !e.metaKey) return;
    const action = e.key === 'Enter' ? onCmdEnter : e.key.toLowerCase() === 's' ? onCmdS : undefined;
    if (!action) return;
    e.preventDefault();
    action();
  };
  const handleCopy = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const { selectionStart, selectionEnd } = e.currentTarget;
    if (selectionStart === selectionEnd) return;
    onCopyText?.(e.type === 'cut' ? 'cut' : 'copy', value.slice(selectionStart, selectionEnd));
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col" style={{ height }}>
      <div
        role="alert"
        className="flex flex-wrap items-center justify-between gap-2 border-b border-default bg-surface px-2 py-1 text-xs text-caution"
      >
        <span>エディタを読み込めなかったため、簡易入力欄を表示しています。このまま入力・実行・提出できます。</span>
        <button type="button" className="btn btn--xs" onClick={onReload}>
          エディタを読み込み直す
        </button>
      </div>
      <textarea
        className="plain-editor"
        style={{ fontSize }}
        value={value}
        readOnly={readOnly}
        aria-label={ariaLabel}
        spellCheck={false}
        autoCapitalize="off"
        autoComplete="off"
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={handleKeyDown}
        onPaste={(e) => onPasteText?.(e.clipboardData.getData('text').length)}
        onCopy={handleCopy}
        onCut={handleCopy}
      />
    </div>
  );
}
