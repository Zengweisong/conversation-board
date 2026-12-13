import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Power } from "lucide-react";

export function AutostartSetting() {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    void invoke<boolean>("get_autostart_enabled").then(
      (value) => { if (active) setEnabled(value); },
      (reason) => { if (active) setError(String(reason)); },
    );
    return () => { active = false; };
  }, []);

  async function toggle() {
    if (enabled === null || busy) return;
    const next = !enabled;
    setBusy(true);
    setError("");
    try {
      const actual = await invoke<boolean>("set_autostart_enabled", { enabled: next });
      setEnabled(actual);
      if (actual !== next) setError("Windows 启动项状态未更新，请重试");
    } catch (reason) {
      setError(String(reason));
    } finally {
      setBusy(false);
    }
  }

  return <>
    <div className="ci-theme-mode">
      <Power size={15} aria-hidden="true" />
      <span id="ci-autostart-label">开机自启动</span>
      <button type="button" role="switch" className="chat-sync-switch" aria-labelledby="ci-autostart-label"
        aria-checked={enabled === true} disabled={enabled === null || busy} onClick={() => void toggle()}><span /></button>
    </div>
    {error && <p className="chat-sync-error" role="alert">{error}</p>}
  </>;
}
