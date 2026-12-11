import { useEffect, useId, useState } from 'react';
import {
  DEFAULT_EDITOR_SETTINGS,
  EDITOR_FONT_SIZE_MAX,
  EDITOR_FONT_SIZE_MIN,
  loadEditorSettings,
  onEditorSettingsChanged,
  saveEditorSettings,
  type EditorSettings,
} from '../lib/editorSettings';
import { HelpPopover } from './HelpPopover';

// The コードエディタ card on /settings (lib/editorSettings). Font size can also
// be changed from every editor's footer; both stay in sync via the change
// event.
export function EditorSettingsSection() {
  const [settings, setSettings] = useState(loadEditorSettings);
  const fontSizeId = useId();

  useEffect(() => onEditorSettingsChanged(() => setSettings(loadEditorSettings())), []);

  const update = (patch: Partial<EditorSettings>) => saveEditorSettings({ ...settings, ...patch });

  const sizes: number[] = [];
  for (let s = EDITOR_FONT_SIZE_MIN; s <= EDITOR_FONT_SIZE_MAX; s += 1) sizes.push(s);

  const checkbox = (key: 'wordWrap' | 'suggestions' | 'autoClosing', label: string, help: string) => (
    <div className="flex items-center gap-1">
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={settings[key]}
          onChange={(e) => update({ [key]: e.target.checked })}
        />
        {label}
      </label>
      <HelpPopover text={help} label={`「${label}」の説明`} />
    </div>
  );

  return (
    <div className="space-y-3">
      <p className="text-xs text-mp-muted">このブラウザのすべてのコードエディタに適用されます。</p>
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={fontSizeId} className="text-sm">
          文字サイズ
        </label>
        <select
          id={fontSizeId}
          value={settings.fontSize}
          onChange={(e) => update({ fontSize: Number(e.target.value) })}
          className="rounded border border-mp-border bg-mp-bg px-2 py-1 text-sm"
        >
          {sizes.map((s) => (
            <option key={s} value={s}>
              {s}px{s === DEFAULT_EDITOR_SETTINGS.fontSize ? '（標準）' : ''}
            </option>
          ))}
        </select>
      </div>
      {checkbox('wordWrap', '長い行を折り返して表示する', '横スクロールせずに行全体を見られます。')}
      {checkbox(
        'suggestions',
        '入力候補を表示する',
        'オフにすると、キーワードや変数名の候補が出なくなり、すべて自分で打つ練習になります。',
      )}
      {checkbox(
        'autoClosing',
        '括弧・引用符を自動で閉じる',
        'オフにすると、( や " を打っても閉じ側が自動で入らなくなります。',
      )}
      <button
        type="button"
        onClick={() => saveEditorSettings({ ...DEFAULT_EDITOR_SETTINGS })}
        className="rounded border border-mp-border bg-mp-bg px-3 py-1.5 text-sm hover:bg-mp-surface-hover"
      >
        標準の設定に戻す
      </button>
    </div>
  );
}
