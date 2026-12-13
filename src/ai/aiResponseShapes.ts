// Shape checks for the JSON the in-browser LLM returns to AI作問サポート
// (aiAssist.ts). A reply failing one is retried with feedback by
// requestStructuredJson (structuredJson.ts). No imports, so unit-testable.

export interface AiTaskDraft {
  statementMarkdown: string;
  starterCode: string;
  solutionCode: string;
  testCaseInputs: string[];
}

export function isAiTaskDraft(v: unknown): v is AiTaskDraft {
  if (typeof v !== 'object' || v === null) return false;
  const o = v as Record<string, unknown>;
  return (
    typeof o.statementMarkdown === 'string' &&
    typeof o.starterCode === 'string' &&
    typeof o.solutionCode === 'string' &&
    Array.isArray(o.testCaseInputs) &&
    o.testCaseInputs.every((x) => typeof x === 'string')
  );
}

export function isEdgeCaseInputsResponse(v: unknown): v is { inputs: string[] } {
  if (typeof v !== 'object' || v === null) return false;
  const o = v as Record<string, unknown>;
  return Array.isArray(o.inputs) && o.inputs.every((x) => typeof x === 'string');
}

export function isStarterCodeResponse(v: unknown): v is { starterCode: string } {
  if (typeof v !== 'object' || v === null) return false;
  const o = v as Record<string, unknown>;
  return typeof o.starterCode === 'string' && o.starterCode.trim().length > 0;
}

export function isSolutionCodeResponse(v: unknown): v is { solutionCode: string } {
  if (typeof v !== 'object' || v === null) return false;
  const o = v as Record<string, unknown>;
  return typeof o.solutionCode === 'string' && o.solutionCode.trim().length > 0;
}
