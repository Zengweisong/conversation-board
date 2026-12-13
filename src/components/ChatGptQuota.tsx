import { useCallback, useEffect, useId, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { invoke } from "@tauri-apps/api/core";
import { RefreshCw, TriangleAlert } from "lucide-react";
import { useAnchoredPopover } from "../hooks/useAnchoredPopover";
import { quotaWindowLabel } from "../services/chatInsightsService";

export interface QuotaAccount { id: string; email: string }

export const localQuotaAccount: QuotaAccount = { id: "local", email: "本机 Codex 账号" };
export const noQuotaAccounts: QuotaAccount[] = [];

interface QuotaWindow {
  usedPercent: number;
  windowDurationMins: number | null;
  resetsAt: number | null;
}

const refreshInterval = 60_000;

interface QuotaResult {
  windows?: QuotaWindow[];
  error?: string;
}

export function ChatGptQuota({ accounts }: { accounts: QuotaAccount[] }) {
  const [results, setResults] = useState<Record<string, QuotaResult>>({});
  const [reading, setReading] = useState(false);
  const inFlight = useRef(new Set<string>());

  const refresh = useCallback(() => {
    if (document.visibilityState === "hidden") return;
    for (const { id } of accounts) {
      if (inFlight.current.has(id)) continue;
      inFlight.current.add(id);
      setReading(true);
      const accountId = id === localQuotaAccount.id ? null : id;
      void invoke<QuotaWindow[]>("get_chatgpt_rate_limits", { accountId }).then((windows) => {
        setResults((current) => ({ ...current, [id]: { windows } }));
      }, (reason) => {
        const error = typeof reason === "string" ? reason : "暂时无法读取额度";
        setResults((current) => ({ ...current, [id]: { ...current[id], error } }));
      }).finally(() => {
        inFlight.current.delete(id);
        setReading(inFlight.current.size > 0);
      });
    }
  }, [accounts]);

  useEffect(() => {
    if (!accounts.length) return;
    refresh();
    const timer = window.setInterval(refresh, refreshInterval);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [accounts.length, refresh]);

  return <section className="ci-account-quota" aria-label="ChatGPT 额度">
    <header>
      <h2>ChatGPT 额度</h2>
      <button className="ci-refresh" type="button" aria-label="刷新 ChatGPT 额度" title="刷新 ChatGPT 额度"
        disabled={reading || !accounts.length} onClick={refresh}><RefreshCw size={14} aria-hidden="true" /></button>
    </header>
    <div className="ci-account-quota-list">
      {!accounts.length && <p>请在设置中添加账号</p>}
      {accounts.map(({ id, email }) => <QuotaAccountStatus key={id} label={email} result={results[id]} />)}
    </div>
  </section>;
}

function QuotaAccountStatus({ label, result }: { label: string; result?: QuotaResult }) {
  const { windows, error } = result ?? {};
  const status = error || (windows ? "暂无额度" : "正在读取…");
  const stale = "刷新失败，显示上次数据";
  return <section className="ci-account-quota-status" aria-label={label}>
    <div className="ci-account-quota-name">
      <h3 title={label}>{label}</h3>
      {error && !!windows?.length && <span className="ci-warning" role="status" title={stale}>
        <TriangleAlert size={12} aria-hidden="true" /><span className="sr-only">{stale}</span>
      </span>}
    </div>
    <div className="ci-account-quota-rings">
      {windows?.length ? windows.map((window, index) =>
        <QuotaRing key={index} quota={window} stale={error ? stale : undefined} />
      ) : <p role="status" className={error ? "ci-warning" : undefined} title={status}>{status}</p>}
    </div>
  </section>;
}

function resetCountdown(resetsAt: number, now: number) {
  const remaining = resetsAt * 1000 - now;
  if (remaining <= 0) return "已到重置时间";
  if (remaining < 60_000) return "不到 1 分钟后重置";
  const totalMinutes = Math.ceil(remaining / 60_000);
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor(totalMinutes / 60) % 24;
  const minutes = totalMinutes % 60;
  const duration = [days && `${days} 天`, hours && `${hours} 小时`, minutes && `${minutes} 分钟`].filter(Boolean).join(" ");
  return `${duration}后重置`;
}

function QuotaRing({ quota: { usedPercent, windowDurationMins, resetsAt }, stale }: {
  quota: QuotaWindow; stale?: string;
}) {
  const remaining = Math.max(0, Math.min(100, 100 - usedPercent));
  const label = windowDurationMins && windowDurationMins > 0 ? quotaWindowLabel(windowDurationMins) : "当前周期";
  const tipId = useId();
  const [open, setOpen] = useState(false);
  const [now, setNow] = useState(Date.now);
  const dismiss = useCallback(() => setOpen(false), []);
  const showTip = open && (resetsAt != null || Boolean(stale));
  const { field, popup, portalRoot } = useAnchoredPopover(showTip, dismiss);
  const show = () => {
    setNow(Date.now());
    setOpen(true);
  };

  useEffect(() => {
    if (!showTip || resetsAt == null) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [showTip, resetsAt]);

  return <div ref={field} className="ci-account-quota-window">
    <div className="ci-account-quota-meter" role="meter" tabIndex={0}
      aria-label={`${label}剩余额度`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={remaining}
      aria-describedby={showTip ? tipId : undefined}
      onMouseEnter={show} onMouseLeave={dismiss} onFocus={show} onBlur={dismiss}
      onKeyDown={(event) => {
        if (event.key === "Escape" && showTip) {
          event.stopPropagation();
          dismiss();
        }
      }}>
      <span className="ci-account-quota-dial" style={{ "--remaining": `${remaining}%` } as CSSProperties} aria-hidden="true">
        {remaining}<small>%</small>
      </span>
      <span className="ci-account-quota-period" aria-hidden="true">{label}</span>
    </div>
    {showTip && createPortal(
      <div ref={popup} id={tipId} role="tooltip" className="ci-account-quota-tip">
        {resetsAt != null && <div>{resetCountdown(resetsAt, now)}</div>}
        {stale && <div>{stale}</div>}
      </div>,
      portalRoot,
    )}
  </div>;
}
