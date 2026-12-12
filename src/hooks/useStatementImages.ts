import { useRef, useState, type ClipboardEvent, type DragEvent, type Dispatch, type SetStateAction } from 'react';
import { uploadTaskImage } from '../api/uploads';
import { ApiError } from '../api/client';
import type { TaskDetail } from '../types/exam';

// TaskEditorPage's statement images: upload via the 画像を挿入 button, paste
// or drag-and-drop into the statement textarea, inserting `![画像](url)` at
// the cursor (or at the end in the preview-only view).

const ALLOWED_IMAGE_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
]);

export function useStatementImages(
  task: TaskDetail | null,
  setTask: Dispatch<SetStateAction<TaskDetail | null>>,
  statementView: 'edit' | 'split' | 'preview',
) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);

  // Uploads one or more image files and inserts their Markdown image syntax
  // into statementMarkdown at the textarea's current cursor/selection position
  // (or at the end if the preview-only view is active). Uses a functional
  // setTask update so any edits typed while uploading are never lost.
  async function handleInsertImages(files: File[]) {
    if (!task || files.length === 0 || uploading) return;
    setError(null);
    setUploading(true);
    const textarea = textareaRef.current;
    const captureCursor = textarea !== null && statementView !== 'preview';
    const initialStart = captureCursor ? textarea.selectionStart : null;
    const initialEnd = captureCursor ? textarea.selectionEnd : null;
    try {
      const snippets: string[] = [];
      for (const file of files) {
        const { url } = await uploadTaskImage(file);
        snippets.push(`![画像](${url})`);
      }
      const snippet = snippets.join('\n');
      if (captureCursor && initialStart !== null && initialEnd !== null) {
        let nextCursorPos = initialStart + snippet.length;
        setTask((prev) => {
          if (!prev) return prev;
          const start = Math.min(initialStart, prev.statementMarkdown.length);
          const end = Math.min(Math.max(initialEnd, start), prev.statementMarkdown.length);
          nextCursorPos = start + snippet.length;
          return {
            ...prev,
            statementMarkdown:
              prev.statementMarkdown.slice(0, start) + snippet + prev.statementMarkdown.slice(end),
          };
        });
        // Wait for React to re-render the textarea with the updated value
        // before moving the cursor — setSelectionRange on the old value is a no-op.
        requestAnimationFrame(() => {
          const el = textareaRef.current;
          if (!el) return;
          el.focus();
          el.setSelectionRange(nextCursorPos, nextCursorPos);
        });
      } else {
        setTask((prev) => {
          if (!prev) return prev;
          const sep = prev.statementMarkdown && !prev.statementMarkdown.endsWith('\n') ? '\n' : '';
          return { ...prev, statementMarkdown: `${prev.statementMarkdown}${sep}${snippet}\n` };
        });
      }
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : '画像のアップロードに失敗しました。',
      );
    } finally {
      setUploading(false);
    }
  }

  function handleInsertImage(file: File) {
    void handleInsertImages([file]);
  }

  function handleStatementPaste(e: ClipboardEvent<HTMLTextAreaElement>) {
    const items = e.clipboardData?.items;
    if (!items || items.length === 0) return;
    const imageFiles: File[] = [];
    let hasUnsupportedImage = false;
    for (const item of Array.from(items)) {
      if (item.kind !== 'file') continue;
      if (ALLOWED_IMAGE_MIME_TYPES.has(item.type)) {
        const file = item.getAsFile();
        if (file) imageFiles.push(file);
      } else if (item.type.startsWith('image/')) {
        hasUnsupportedImage = true;
      }
    }
    if (imageFiles.length > 0) {
      e.preventDefault();
      void handleInsertImages(imageFiles);
    } else if (hasUnsupportedImage) {
      e.preventDefault();
      setError('PNG / JPEG / GIF / WebP 画像のみアップロードできます。');
    }
  }

  function handleStatementDragOver(e: DragEvent<HTMLTextAreaElement>) {
    if (!Array.from(e.dataTransfer.types).includes('Files')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    if (!dragOver) setDragOver(true);
  }

  function handleStatementDragLeave() {
    setDragOver(false);
  }

  function handleStatementDrop(e: DragEvent<HTMLTextAreaElement>) {
    setDragOver(false);
    const droppedFiles = e.dataTransfer?.files;
    if (!droppedFiles || droppedFiles.length === 0) return;
    e.preventDefault();
    const imageFiles = Array.from(droppedFiles).filter((f) =>
      ALLOWED_IMAGE_MIME_TYPES.has(f.type),
    );
    if (imageFiles.length === 0) {
      setError('PNG / JPEG / GIF / WebP 画像のみアップロードできます。');
      return;
    }
    void handleInsertImages(imageFiles);
  }

  return {
    textareaRef,
    uploading,
    error,
    dragOver,
    insertImage: handleInsertImage,
    onPaste: handleStatementPaste,
    onDragOver: handleStatementDragOver,
    onDragLeave: handleStatementDragLeave,
    onDrop: handleStatementDrop,
  };
}
