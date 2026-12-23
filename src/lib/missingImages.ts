/** What to tell a teacher whose imported file refers to images it doesn't hold; null = nothing. */
export function missingImagesMessage(count: number): string | null {
  if (count === 0) return null;
  return `問題文などの画像 ${count}件は、ファイルに含まれておらず、このサーバーにもありません。問題文を開いて、画像を挿入し直してください。`;
}
