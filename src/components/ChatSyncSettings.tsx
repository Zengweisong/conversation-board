import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { RefreshCw } from "lucide-react";
import type { SyncStatus } from "../hooks/useBoardRefresh";

export function ChatSyncSettings({ status, statusError, refreshStatus }: {
  status: SyncStatus | null; statusError: string; refreshStatus: () => Promise<void>;
}) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [needsRestart, setNeedsRestart] = useState(false);
  const message = error || statusError || status?.lastError;
  async function run(action: () => Promise<unknown>) {
    if (busy) return;
    setBusy(true); setError("");
    try { await action(); await refreshStatus(); }
    catch (error) { setError(String(error)); }
    finally { setBusy(false); }
  }
  return <section className="setting-block chat-sync-settings" aria-labelledby="chat-sync-title">
    <div className="chat-sync-heading">
      <div className="chat-sync-label"><RefreshCw size={15} aria-hidden="true" /><span id="chat-sync-title">对话同步</span>
        <span className="chat-sync-state" role="status">{busy ? "处理中…" : !status ? "加载中…" : status.enabled ? "已开启" : "未开启"}</span>
      </div>
      <button className="chat-sync-switch" type="button" role="switch" aria-checked={status?.enabled ?? false}
        aria-labelledby="chat-sync-title" title="本机记录代码改动，也可通过 AI 提取明确要求记录的待办和提醒"
        disabled={busy || !status} onClick={() => void run(async () => {
          const restartNeeded = await invoke<boolean>("configure_chat_sync", { enabled: !status?.enabled });
          setNeedsRestart(restartNeeded);
        })}>
        <span />
      </button>
    </div>
    {status?.enabled && (needsRestart || status.startupRestartNeeded) && <p className="chat-sync-hint" role="status">请重启聊天客户端以完成连接</p>}
    {!!status?.failed && <div className="chat-sync-actions">
      <button type="button" disabled={busy} onClick={() => void run(() => invoke("retry_chat_sync"))}><RefreshCw size={14} aria-hidden="true" />重试失败对话<span className="chat-sync-count">{status.failed}</span></button>
    </div>}
    {!!status?.pending && <p className="chat-sync-hint" role="status">{status.pending} 轮待同步</p>}
    {message && <p className="chat-sync-error" role="alert">{message}</p>}
  </section>;
}
