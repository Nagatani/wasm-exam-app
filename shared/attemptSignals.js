// 気になる点: the marks an exam's results carry beside a student's attempt,
// worked out by server/src/lib/attemptSignals.ts from the verdicts and the
// 操作の記録. CHECK (要確認) = the answer may not be the student's own work;
// SUPPORT (支援) = the student may need help. Hints for the teacher, never
// proof and never part of the grade.

/** The limits the marks are given at, also quoted in the explanations below. */
export const SIGNAL_LIMITS = {
  // EXTERNAL_PASTE: characters pasted from outside, and their share of what was written.
  pasteMinChars: 80,
  pasteShare: 0.5,
  // PASTE_AFTER_LEAVE: characters of one paste, seconds after coming back.
  returnPasteMinChars: 30,
  returnPasteSeconds: 60,
  // UNTYPED_CODE: characters written, and the share keys and pastes account for.
  untypedMinChars: 100,
  untypedShare: 0.3,
  // LONG_LEAVE: seconds away in all, and their share of the attempt.
  leaveMinSeconds: 180,
  leaveShare: 0.2,
  // SEVERAL_DEVICES has none. OTHER_NETWORK / SHARED_DEVICE: from this many
  // students on, the class as a whole says what is usual.
  classMinStudents: 5,
  networkShare: 0.8,
  sharedDeviceMaxShare: 0.5,
  // LOW_SCORE: share of the full marks.
  lowScoreRate: 0.4,
  // STUCK: runs that weren't AC, or the time on the task against the class's median.
  stuckFailedRuns: 10,
  stuckMinSeconds: 600,
  stuckMedianFactor: 2,
  // STUCK in a practice set: submissions without a correct one (つまずき ⚑).
  stuckSubmissions: 3,
  // BARELY_WRITTEN: characters written and keys pressed, on this share of the tasks.
  barelyChars: 10,
  barelyKeystrokes: 30,
  barelyTaskShare: 0.5,
};

const L = SIGNAL_LIMITS;
const percent = (share) => `${Math.round(share * 100)}%`;

export const SIGNAL_GROUP_LABEL = { CHECK: '要確認', SUPPORT: '支援' };

/**
 * Every mark, in the order shown. `practiceHelp`: a practice set has it too,
 * by this rule (keys and time aren't recorded there, and looking things up is
 * part of practising, so the others don't apply).
 */
export const SIGNALS = {
  EXTERNAL_PASTE: {
    group: 'CHECK',
    label: '外部からの貼り付けが中心',
    help: `外部から貼り付けた文字が${L.pasteMinChars}字以上あり、書いたコードの${percent(L.pasteShare)}以上にあたる問題がある`,
    practiceHelp: `外部から貼り付けた文字の合計が${L.pasteMinChars}字以上あり、提出したコード（正解した提出か最新の提出）の${percent(L.pasteShare)}以上にあたる問題がある`,
  },
  PASTE_AFTER_LEAVE: {
    group: 'CHECK',
    label: '画面に戻った直後の貼り付け',
    help: `画面を離れて戻ってから${L.returnPasteSeconds}秒以内に、外部から${L.returnPasteMinChars}字以上を貼り付けた`,
    practiceHelp: `画面を離れて戻ってから${L.returnPasteSeconds}秒以内に、外部から${L.returnPasteMinChars}字以上を貼り付けた`,
  },
  UNTYPED_CODE: {
    group: 'CHECK',
    label: '入力の記録に対してコードが長い',
    help: `${L.untypedMinChars}字以上書かれているのに、打鍵と貼り付けの記録がその${percent(L.untypedShare)}に満たない問題がある`,
  },
  LONG_LEAVE: {
    group: 'CHECK',
    label: '画面を離れていた時間が長い',
    help: `画面を離れていた時間が合計${L.leaveMinSeconds / 60}分以上で、所要時間の${percent(L.leaveShare)}以上`,
  },
  SEVERAL_DEVICES: {
    group: 'CHECK',
    label: '複数の端末で受験',
    help: '1回の受験を、2台以上の端末（またはブラウザ）で開いた',
  },
  SHARED_DEVICE: {
    group: 'CHECK',
    label: 'ほかの生徒と同じ端末',
    help: `同じ試験をほかの生徒も受けた端末（ブラウザ）を使った（${L.classMinStudents}人以上の試験で${percent(L.sharedDeviceMaxShare)}以上の生徒に当てはまるときは、教室の PC の共用とみて付けません）`,
  },
  OTHER_NETWORK: {
    group: 'CHECK',
    label: 'ほかの生徒と違う場所からの接続',
    help: `${L.classMinStudents}人以上が受けた試験で、${percent(L.networkShare)}以上の生徒が同じネットワークから受験しているのに、別のネットワークからも接続した`,
  },
  LOW_SCORE: {
    group: 'SUPPORT',
    label: '得点が低い',
    help: `得点率が${percent(L.lowScoreRate)}未満`,
  },
  STUCK: {
    group: 'SUPPORT',
    label: '取り組んだが解けていない',
    help: `正解しなかった「実行」が${L.stuckFailedRuns}回以上、または解答時間が${L.stuckMinSeconds / 60}分以上でクラスの中央値の${L.stuckMedianFactor}倍以上なのに、正解していない問題がある`,
    practiceHelp: `${L.stuckSubmissions}回以上提出したか、正解しなかった「実行」が${L.stuckFailedRuns}回以上なのに、まだ正解していない問題がある`,
  },
  COMPILE_ERROR: {
    group: 'SUPPORT',
    label: 'コンパイルエラーのまま提出',
    help: '提出したコードがコンパイル（構文）エラーの問題がある',
    practiceHelp: '最新の提出がコンパイル（構文）エラーで、まだ正解していない問題がある',
  },
  BARELY_WRITTEN: {
    group: 'SUPPORT',
    label: 'ほとんど書けていない',
    help: `未提出か、初期コードからほとんど変わっていない問題が、全体の${percent(L.barelyTaskShare)}以上`,
  },
};

/** @param {'CHECK' | 'SUPPORT'} group @param {boolean} practice */
export function signalHelp(group, practice = false) {
  return Object.values(SIGNALS)
    .filter((s) => s.group === group && (!practice || s.practiceHelp))
    .map((s) => `・${s.label}：${practice ? s.practiceHelp : s.help}`)
    .join('\n');
}

/** What a review of the mark is stored as: "KIND:taskId" per task, "KIND:" for the whole attempt. */
export function signalKeys(signal) {
  return signal.taskIds.length > 0 ? signal.taskIds.map((id) => `${signal.kind}:${id}`) : [`${signal.kind}:`];
}
