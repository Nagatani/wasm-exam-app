import { useState } from 'react';
import { ApiError } from '../../api/client';
import { getSubmittedCodes } from '../../api/exams';
import { similarPairs, type SimilarPair, type SubmittedCode } from '../../lib/similarCode';
import { ErrorText } from '../ErrorText';
import { HelpPopover } from '../HelpPopover';
import { SubmissionDiffDialog } from '../SubmissionDiffDialog';

const PAIRS_SHOWN = 50;

/**
 * 似ている提出を探す: compares the students' newest codes of one task in this
 * browser (lib/similarCode.ts) and lists the pairs to look at. Nothing is
 * stored. Render with key={taskId}.
 */
export function SimilarSubmissions({ examId, taskId, hideNames = false }: { examId: string; taskId: string; hideNames?: boolean }) {
  const [state, setState] = useState<'idle' | 'searching' | 'done'>('idle');
  const [found, setFound] = useState<{ pairs: SimilarPair[]; compared: number; tooShort: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [shown, setShown] = useState<SimilarPair | null>(null);

  async function search() {
    setState('searching');
    setError(null);
    try {
      const { submissions, starterCode, language } = await getSubmittedCodes(examId, taskId);
      const { pairs, tooShort } = similarPairs(submissions, starterCode, language);
      setFound({ pairs, tooShort, compared: submissions.length - tooShort });
      setState('done');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '提出の比較に失敗しました。');
      setState('idle');
    }
  }

  const name = (s: SubmittedCode, side: string) => (hideNames ? `生徒${side}` : `${s.studentNumber} ${s.displayName}`);

  return (
    <div className="my-2">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="btn btn--sm" disabled={state === 'searching'} onClick={() => void search()}>
          {state === 'searching' ? '比較しています...' : state === 'done' ? '似ている提出を探し直す' : '似ている提出を探す'}
        </button>
        <HelpPopover
          label="似ている提出について"
          text="この問題の各生徒の最新の提出を、2人ずつ比べます。空白・コメント・変数名・数値の違いは無視し、初期コードと同じ部分や、10人以上いるときに半数を超える生徒が書いた部分は除きます。解き方が限られる問題では、相談していなくても似ます。結果は確認のきっかけで、不正の証拠にはなりません。比較はこのブラウザの中で行い、結果は保存されません。"
        />
      </div>
      <ErrorText className="mt-1 text-sm">{error}</ErrorText>
      {found && (
        <div className="well mt-2 p-3 text-sm" role="status">
          <p>
            {found.pairs.length === 0 ? '特に似ている提出はありませんでした。' : `似ている提出が ${found.pairs.length} 組あります。`}
            <span className="text-muted">
              （{found.compared}人を比較
              {found.tooShort > 0 && `。ほか${found.tooShort}人は、比べられるほどの長さがないため対象外`}）
            </span>
          </p>
          {found.pairs.length > 0 && (
            <>
              <p className="mt-1 text-xs text-muted">似ているだけでは、写したとは限りません。コードを読み、本人の説明も聞いて判断してください。</p>
              <ul className="mt-2 max-h-64 space-y-1 overflow-y-auto">
                {found.pairs.slice(0, PAIRS_SHOWN).map((p) => (
                  <li key={`${p.a.studentId}:${p.b.studentId}`} className="flex flex-wrap items-center gap-2">
                    <span className="w-24 shrink-0 tabular-nums">
                      {p.identical ? <strong>同じ内容</strong> : `一致 ${Math.floor(p.similarity * 100)}%`}
                    </span>
                    <span>
                      {name(p.a, 'A')} ／ {name(p.b, 'B')}
                    </span>
                    <button type="button" className="btn btn--sm" onClick={() => setShown(p)}>
                      見比べる
                    </button>
                  </li>
                ))}
              </ul>
              {found.pairs.length > PAIRS_SHOWN && <p className="mt-1 text-xs text-muted">似ている順に{PAIRS_SHOWN}組まで表示しています。</p>}
            </>
          )}
        </div>
      )}
      {shown && (
        <SubmissionDiffDialog
          open
          title="2人の提出の差分"
          oldLabel={name(shown.a, 'A')}
          newLabel={name(shown.b, 'B')}
          oldCode={shown.a.code}
          newCode={shown.b.code}
          onClose={() => setShown(null)}
        />
      )}
    </div>
  );
}
