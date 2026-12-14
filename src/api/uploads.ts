import { apiRequest, readJson } from './client';

// Teacher-only image upload for problem-statement Markdown (TaskEditorPage's
// "画像を挿入"). Not apiFetch: the body is the raw image bytes, with
// Content-Type set to the file's MIME type.
export async function uploadTaskImage(file: File): Promise<{ url: string }> {
  const res = await apiRequest('/api/uploads', {
    method: 'POST',
    headers: file.type ? { 'Content-Type': file.type } : undefined,
    body: file,
  });
  return readJson<{ url: string }>(res, '画像のアップロードに失敗しました。');
}
