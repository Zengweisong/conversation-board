import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

export interface SyncStatus {
  enabled: boolean;
  pending: number;
  failed: number;
  lastError: string | null;
  startupRestartNeeded?: boolean;
}

export function useChatSyncStatus() {
  const [status, setStatus] = useState<SyncStatus | null>(null);
  const [statusError, setStatusError] = useState("");
  const revision = useRef(0);
  const refreshStatus = useCallback(async () => {
    const current = ++revision.current;
    try {
      const next = await invoke<SyncStatus>("get_chat_sync_status");
      if (current !== revision.current) return;
      setStatus(next);
      setStatusError("");
    } catch (error) {
      if (current === revision.current) setStatusError(String(error));
    }
  }, []);
  return { status, statusError, refreshStatus };
}

// Sync and reminder workers run independently of the visibility of the board.
export function useBoardRefresh(readNotes: () => Promise<void>) {
  const sync = useChatSyncStatus();
  const { refreshStatus } = sync;
  const refresh = useCallback(async () => {
    await Promise.all([readNotes(), refreshStatus()]);
  }, [readNotes, refreshStatus]);

  useEffect(() => {
    let disposed = false;
    let scheduled: number | undefined;
    let running = false;
    let pending = false;
    const read = async () => {
      scheduled = undefined;
      if (disposed || document.hidden) return;
      if (running) { pending = true; return; }
      running = true;
      try { await refresh(); }
      finally {
        running = false;
        if (pending) { pending = false; schedule(); }
      }
    };
    const schedule = () => {
      if (disposed || document.hidden || scheduled !== undefined) return;
      scheduled = window.setTimeout(() => void read(), 150);
    };
    const listeners = [
      listen("chat-board-changed", schedule),
      listen("chat-sync-status-changed", () => {
        if (!disposed && !document.hidden) void refreshStatus();
      })
    ];
    // Subscribe before the initial read so a commit during startup isn't missed.
    void Promise.allSettled(listeners).then(() => {
      window.clearTimeout(scheduled);
      void read();
    });
    const fallback = window.setInterval(schedule, 60_000);
    window.addEventListener("focus", schedule);
    document.addEventListener("visibilitychange", schedule);
    return () => {
      disposed = true;
      window.clearTimeout(scheduled);
      window.clearInterval(fallback);
      window.removeEventListener("focus", schedule);
      document.removeEventListener("visibilitychange", schedule);
      for (const listener of listeners) void listener.then((remove) => remove(), () => undefined);
    };
  }, [refresh, refreshStatus]);
  return { ...sync, refresh };
}

// Queued deliveries may outlive their initiating process and have no live completion event.
export function useRunningDispatches(active: boolean, refresh: () => Promise<void>) {
  useEffect(() => {
    if (!active) return;
    let disposed = false;
    let busy = false;
    const check = async () => {
      if (busy || disposed || document.hidden) return;
      busy = true;
      try {
        const changed = await invoke<boolean>("refresh_chat_board_dispatches").catch(() => false);
        if (changed && !disposed && !document.hidden) await refresh();
      } finally { busy = false; }
    };
    void check();
    const timer = window.setInterval(check, 4_000);
    return () => { disposed = true; window.clearInterval(timer); };
  }, [active, refresh]);
}
