import { partInfo, type ExportPart } from '../../lib/exportParts';

/** One part of an exam file to put in or leave out (エクスポート / インポート). */
export function PartCheck({
  part,
  checked,
  onChange,
  absent = false,
  help = partInfo(part).help,
}: {
  part: ExportPart;
  checked: boolean;
  onChange: (checked: boolean) => void;
  /** Nothing of it in the file: shown, but there is nothing to choose. */
  absent?: boolean;
  help?: string;
}) {
  return (
    <label className={`flex items-start gap-2 text-sm${absent ? ' text-muted' : ''}`}>
      <input
        type="checkbox"
        className="mt-1"
        checked={checked && !absent}
        disabled={absent}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span>
        {partInfo(part).label}
        <span className="block text-xs text-muted">{absent ? 'ファイルに入っていません' : help}</span>
      </span>
    </label>
  );
}
