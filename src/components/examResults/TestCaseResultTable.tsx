import { withFiles } from '../../../shared/taskFiles.js';
import type { SubmissionDetailResult, SubmissionDetailTestCase } from '../../types/exam';
import { statusGlyph, statusTextColor } from '../../lib/status';
import { NO_VALUE } from '../../lib/noValue';

// A submission's outcome on each test case, hidden ones included (teacher
// view): the exam results and the practice stats' history.
export function TestCaseResultTable({
  title,
  testCases,
  results,
}: {
  title: string;
  testCases: SubmissionDetailTestCase[];
  results: SubmissionDetailResult[];
}) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-max text-xs">
        <caption className="sr-only">{title}のテストケース別判定結果</caption>
        <thead className="text-muted">
          <tr>
            <th scope="col" className="px-2 py-1 text-left">#</th>
            <th scope="col" className="px-2 py-1 text-left">入力</th>
            <th scope="col" className="px-2 py-1 text-left">期待</th>
            <th scope="col" className="px-2 py-1 text-left">実際</th>
            <th scope="col" className="px-2 py-1 text-left">判定</th>
            <th scope="col" className="px-2 py-1 text-left" title="実行時間。judge での計測（Java は JVM の起動時間を含む）。判定には使いません">
              時間
            </th>
          </tr>
        </thead>
        <tbody className="font-mono">
          {testCases.map((tc, i) => {
            const r = results.find((x) => x.testCaseId === tc.id);
            return (
              <tr key={tc.id} className="border-t border-faint align-top">
                <th scope="row" className="px-2 py-1 text-left font-normal">
                  {i + 1}
                  {tc.isSample ? '' : '*'}
                </th>
                <td className="max-w-[12rem] px-2 py-1">
                  <pre className="whitespace-pre-wrap break-words">{withFiles(tc.input, tc.files) || '(なし)'}</pre>
                </td>
                <td className="max-w-[12rem] px-2 py-1">
                  <pre className="whitespace-pre-wrap break-words">
                    {withFiles(tc.expectedOutput, tc.expectedFiles) || '(空)'}
                  </pre>
                </td>
                <td className="max-w-[12rem] px-2 py-1">
                  <pre className="whitespace-pre-wrap break-words">
                    {r ? withFiles(r.actualOutput, r.files) || '(空)' : NO_VALUE}
                  </pre>
                </td>
                <td className="px-2 py-1">
                  {r ? (
                    <span className={`font-bold ${statusTextColor(r.status)}`}>
                      {statusGlyph(r.status)} {r.status}
                      {r.killed && (
                        <span
                          className="block font-sans font-normal text-caution"
                          title="採点サーバーのメモリ不足などで、プログラムが外から止められました（やり直しても同じ）。再採点すると変わることがあります"
                        >
                          環境による強制終了の可能性
                        </span>
                      )}
                    </span>
                  ) : (
                    NO_VALUE
                  )}
                </td>
                <td className="whitespace-nowrap px-2 py-1 text-muted">
                  {r?.timeMs !== undefined ? `${r.timeMs}ms` : NO_VALUE}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="mt-1 text-xs text-muted">* は非公開テストケース</p>
    </div>
  );
}
