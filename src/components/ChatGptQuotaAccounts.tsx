import { useState } from "react";
import { Channel, invoke } from "@tauri-apps/api/core";
import { ExternalLink, Plus } from "lucide-react";
import { localQuotaAccount, type QuotaAccount } from "./ChatGptQuota";

interface Props {
  accounts: QuotaAccount[];
  loadError: string;
  onSetLocalAccount: (included: boolean) => Promise<void>;
  onConnected: (account: QuotaAccount) => void;
  onRemoved: (id: string) => void;
}

export function ChatGptQuotaAccounts({ accounts, loadError, onSetLocalAccount, onConnected, onRemoved }: Props) {
  const [busy, setBusy] = useState(false);
  const [addingLocal, setAddingLocal] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);
  const [loginUrl, setLoginUrl] = useState("");
  const [copyFailed, setCopyFailed] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [error, setError] = useState("");
  const hasLocalAccount = accounts.some(({ id }) => id === localQuotaAccount.id);
  const changingAccounts = busy || addingLocal || Boolean(removing);

  async function connect() {
    setBusy(true);
    setError("");
    setFeedback("");
    setCopyFailed(false);
    const authorization = new Channel<string>(setLoginUrl);
    try {
      const account = await invoke<QuotaAccount | null>("connect_chatgpt_quota_account", { authorization });
      if (account) {
        onConnected(account);
        setFeedback(`已连接 ${account.email}`);
      } else {
        setFeedback("已取消登录");
      }
    } catch (reason) {
      setError(typeof reason === "string" ? reason : "无法连接 ChatGPT 账号");
    } finally {
      setLoginUrl("");
      setBusy(false);
    }
  }

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(loginUrl);
      setCopyFailed(false);
      setFeedback("已复制登录链接");
    } catch {
      setCopyFailed(true);
    }
  }

  async function cancel() {
    setError("");
    try {
      await invoke("cancel_chatgpt_quota_login");
    } catch {
      setError("无法取消登录，请重试");
    }
  }

  async function addLocal() {
    setAddingLocal(true);
    setError("");
    setFeedback("");
    try {
      await onSetLocalAccount(true);
      setFeedback(`已添加 ${localQuotaAccount.email}`);
    } catch {
      setError("无法添加本机 Codex 账号，请重试");
    } finally {
      setAddingLocal(false);
    }
  }

  async function remove(account: QuotaAccount) {
    setRemoving(account.id);
    setError("");
    setFeedback("");
    try {
      if (account.id === localQuotaAccount.id) {
        await onSetLocalAccount(false);
      } else {
        await invoke("remove_chatgpt_quota_account", { id: account.id });
        onRemoved(account.id);
      }
      setFeedback(`已移除 ${account.email}`);
    } catch (reason) {
      setError(typeof reason === "string" ? reason : "无法移除账号");
    } finally {
      setRemoving(null);
    }
  }

  return <section className="ci-quota-settings" aria-label="ChatGPT 额度账号">
    <div className="ci-quota-settings-heading">
      <h3>ChatGPT 账号</h3>
      {!busy && <button type="button" disabled={changingAccounts} onClick={connect}>
        <Plus size={15} aria-hidden="true" />添加账号
      </button>}
    </div>
    {accounts.length > 0 && <ul>
      {accounts.map((account) => <li key={account.id}>
        <span>{account.email}</span>
        <button type="button" disabled={changingAccounts} aria-label={`移除 ${account.email}`}
          onClick={() => void remove(account)}>{removing === account.id ? "正在移除…" : "移除"}</button>
      </li>)}
    </ul>}
    {!hasLocalAccount && <button className="ci-quota-add-local" type="button" disabled={changingAccounts} onClick={addLocal}>
      <Plus size={15} aria-hidden="true" />添加本机 Codex 账号
    </button>}
    {busy && <div className="ci-quota-auth">
      <p role="status">{loginUrl ? "请在浏览器登录要添加的账号。若浏览器已登录其他账号，可把链接复制到无痕窗口。" : "正在生成登录链接…"}</p>
      <div className="ci-quota-auth-actions">
        {loginUrl && <>
          <button type="button" onClick={() => void invoke("open_chatgpt_quota_login", { url: loginUrl })
            .catch(() => setError("无法打开登录页，请复制登录链接后打开"))}>
            <ExternalLink size={14} aria-hidden="true" />打开登录页
          </button>
          <button type="button" onClick={copyLink}>复制链接</button>
        </>}
        <button type="button" disabled={!loginUrl} onClick={cancel}>取消登录</button>
      </div>
      {loginUrl && copyFailed && <label>手动复制登录链接
        <input readOnly value={loginUrl} onFocus={(event) => event.currentTarget.select()} />
      </label>}
    </div>}
    {(error || loadError) && <p className="chat-sync-error" role="alert">{error || loadError}</p>}
    {feedback && <p role="status">{feedback}</p>}
  </section>;
}
