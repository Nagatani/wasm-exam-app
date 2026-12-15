// 学習のねらい in AI作問サポート's prompts. Pure (no web-llm import) so the
// wording can be unit-tested; aiAssist.ts adds these blocks to its prompts.

export interface LearningObjectiveContext {
  unit: string;
  description: string;
}

function present(o: LearningObjectiveContext | null | undefined): o is LearningObjectiveContext {
  return !!o && o.description.trim() !== '';
}

// The user-message block naming the ねらい ('' without one).
export function objectivePromptBlock(o: LearningObjectiveContext | null | undefined): string {
  if (!present(o)) return '';
  const unit = o.unit.trim();
  return `【学習のねらい】
${unit ? `単元: ${unit}\n` : ''}ねらい: ${o.description.trim().slice(0, 500)}`;
}

// A system-prompt rule for generating a task that serves the ねらい ('' without one).
// Small models drift into unrelated difficulty (complicated input formats,
// advanced algorithms), which tests something else than the ねらい.
export function objectiveDraftRule(o: LearningObjectiveContext | null | undefined): string {
  if (!present(o)) return '';
  return `
この問題は、ユーザーが示す【学習のねらい】を確かめるためのものです。
- ねらいの内容が解答の中心になる問題にすること。
- ねらいと関係の薄い難しさ（複雑な入力形式、ねらいより高度なアルゴリズムや文法）は避けること。
- 問題文に「ねらい」という語やねらいの文章そのものは書かないこと。`;
}

// The review checklist item for the ねらい ('' without one).
export function objectiveReviewPoint(o: LearningObjectiveContext | null | undefined, number: number): string {
  if (!present(o)) return '';
  return `\n${number}. 問題が【学習のねらい】を確かめる内容になっているか（ねらいと関係の薄い難しさで、ねらいを身につけた生徒でも解けなくなっていないか）`;
}

// The draft request when the teacher wrote nothing beyond the ねらい.
export const DRAFT_FROM_OBJECTIVE_ONLY = '学習のねらいに沿った問題を1問作成してください。';

// The 新規下書き生成 user message: the teacher's request, then the ねらい.
export function draftUserMessage(prompt: string, o: LearningObjectiveContext | null | undefined): string {
  const request = prompt.trim() || (present(o) ? DRAFT_FROM_OBJECTIVE_ONLY : '');
  const block = objectivePromptBlock(o);
  return block ? `${request}\n\n${block}` : request;
}
