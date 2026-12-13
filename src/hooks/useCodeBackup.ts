import { useEffect, useRef, useState } from 'react';
import { clearBackup, readBackup, writeBackup, type LocalBackup } from '../lib/localBackup';
import { backupAction, checkStoredBackup, writeToFlush } from '../lib/codeBackupPolicy';

const WRITE_DEBOUNCE_MS = 500;

/**
 * Keeps a browser-local backup (lib/localBackup) of editor code that isn't
 * saved server-side yet, and offers it back after a crash/reload.
 *
 * - `key` null = not ready yet (page still loading); once it's set, a stored
 *   backup that differs from the code the page loaded with becomes `pending`
 *   (the page shows RestoreBackupBanner). An identical one is just dropped.
 * - While nothing is pending: `dirty` → the code is written (debounced);
 *   clean → the backup is removed. Pages still clear it explicitly after a
 *   successful server save, since that doesn't change `code`.
 * - While a backup is pending it is left untouched in storage until the
 *   student edits: then the edits are backed up over it (the banner still
 *   offers the old copy from memory) — losing what was typed in a crash is
 *   worse than a reload no longer offering the older copy.
 * - A write still waiting for its debounce is flushed when the key changes
 *   or the page unmounts (Back/Forward to another task skips the page's own
 *   save-before-leave), so the last half second of typing isn't lost.
 */
export function useCodeBackup(key: string | null, code: string, dirty: boolean) {
  // Which key the stored backup was last checked for, plus what was found —
  // one state so the write effect never runs for a key before its check has
  // landed (it would otherwise clear the backup it's about to offer).
  const [checked, setChecked] = useState<{ key: string; pending: LocalBackup | null } | null>(null);
  const codeRef = useRef(code);
  codeRef.current = code;
  // The debounced write not done yet, if any.
  const pendingWriteRef = useRef<{ key: string; code: string } | null>(null);

  useEffect(() => {
    if (!key) {
      setChecked(null);
      return;
    }
    const { pending: found, clearStored } = checkStoredBackup(readBackup(key), codeRef.current);
    if (clearStored) clearBackup(key);
    setChecked({ key, pending: found });
    return () => {
      const write = writeToFlush(pendingWriteRef.current, key);
      if (write) {
        writeBackup(write.key, write.code);
        pendingWriteRef.current = null;
      }
    };
  }, [key]);

  const ready = key !== null && checked?.key === key;
  const pending = ready ? checked.pending : null;

  useEffect(() => {
    if (!key) return;
    const action = backupAction({ ready, dirty, pending });
    if (action === 'none') return;
    if (action !== 'write') {
      pendingWriteRef.current = null;
      // 'keep': a pending backup stays until the banner is answered.
      if (action === 'clear') clearBackup(key);
      return;
    }
    pendingWriteRef.current = { key, code };
    const id = setTimeout(() => {
      writeBackup(key, code);
      pendingWriteRef.current = null;
    }, WRITE_DEBOUNCE_MS);
    return () => clearTimeout(id);
  }, [ready, key, code, dirty, pending]);

  return {
    pending,
    // Returns the backed-up code for the caller to put in the editor.
    restore(): string | null {
      const restored = pending?.code ?? null;
      if (key) setChecked({ key, pending: null });
      return restored;
    },
    discard() {
      if (key) {
        clearBackup(key);
        setChecked({ key, pending: null });
      }
    },
  };
}
