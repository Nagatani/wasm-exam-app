import { useId, useState, type KeyboardEvent } from 'react';

/**
 * Tags as removable chips, with one input to add the next: suggestions work
 * for every tag, not only the first as in a comma-separated field. Enter, a
 * comma or leaving the field adds what was typed.
 */
export function TagInput({
  id,
  value,
  onChange,
  suggestions,
  placeholder,
  compact = false,
}: {
  id: string;
  value: readonly string[];
  onChange: (tags: string[]) => void;
  suggestions: readonly string[];
  placeholder?: string;
  compact?: boolean;
}) {
  const listId = useId();
  const [text, setText] = useState('');

  function add(raw: string) {
    const added = raw.split(/[,、]/).map((t) => t.trim()).filter(Boolean);
    if (added.length > 0) onChange([...new Set([...value, ...added])]);
    setText('');
  }

  function handleKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    // An Enter that confirms an IME conversion isn't one that adds the tag.
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'Enter' && text.trim() !== '') {
      e.preventDefault();
      add(text);
    } else if (e.key === 'Backspace' && text === '' && value.length > 0) {
      onChange(value.slice(0, -1));
    }
  }

  return (
    <div>
      <input
        id={id}
        type="text"
        list={listId}
        className={`input w-full ${compact ? 'input--sm py-1.5' : ''}`}
        value={text}
        placeholder={placeholder}
        onChange={(e) => {
          const next = e.target.value;
          const { nativeEvent } = e;
          // Choosing a suggestion adds it at once (typing the same text doesn't).
          const chosen = !(nativeEvent instanceof InputEvent) || nativeEvent.inputType === 'insertReplacementText';
          if (/[,、]/.test(next) || (chosen && suggestions.includes(next))) add(next);
          else setText(next);
        }}
        onKeyDown={handleKeyDown}
        onBlur={() => add(text)}
      />
      <datalist id={listId}>
        {suggestions
          .filter((tag) => !value.includes(tag))
          .map((tag) => (
            <option key={tag} value={tag} />
          ))}
      </datalist>
      {value.length > 0 && (
        <ul className="mt-1 flex flex-wrap gap-1">
          {value.map((tag) => (
            <li key={tag} className="badge badge--neutral flex items-center gap-1">
              {tag}
              <button
                type="button"
                aria-label={`タグ「${tag}」を外す`}
                className="icon-btn"
                onClick={() => onChange(value.filter((t) => t !== tag))}
              >
                ✕
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
