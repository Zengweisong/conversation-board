// @vitest-environment jsdom
import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { ChatGptQuotaAccounts } from "./ChatGptQuotaAccounts";
import { localQuotaAccount, type QuotaAccount } from "./ChatGptQuota";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
  Channel: class {
    constructor(public onmessage: (url: string) => void) {}
  },
}));

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.mocked(invoke).mockReset();
  container = document.createElement("div");
  root = createRoot(container);
  document.body.append(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); });

function Settings({ saveLocal = async (_included: boolean) => {} }: {
  saveLocal?: (included: boolean) => Promise<void>;
}) {
  const [accounts, setAccounts] = useState<QuotaAccount[]>([]);
  const [includeLocal, setIncludeLocal] = useState(false);
  return <ChatGptQuotaAccounts accounts={includeLocal ? [localQuotaAccount, ...accounts] : accounts} loadError=""
    onSetLocalAccount={async (included) => {
      await saveLocal(included);
      setIncludeLocal(included);
    }}
    onConnected={(added) => setAccounts((current) => [...current, added])}
    onRemoved={(id) => setAccounts((current) => current.filter((entry) => entry.id !== id))} />;
}

const button = (text: string) => [...container.querySelectorAll("button")].find((item) => item.textContent === text)!;

it("adds and removes an authorized account", async () => {
  const account = { id: "extra", email: "other@example.com" };
  const url = "https://auth.openai.com/oauth/authorize";
  let finishLogin!: (account: QuotaAccount) => void;
  vi.mocked(invoke).mockImplementation(async (command, args) => {
    if (command === "connect_chatgpt_quota_account") {
      const { authorization } = args as { authorization: { onmessage: (value: string) => void } };
      authorization.onmessage(url);
      return new Promise((resolve) => { finishLogin = resolve; });
    }
  });

  await act(async () => root.render(<Settings />));
  await act(async () => button("添加账号").click());
  await act(async () => button("打开登录页").click());
  expect(invoke).toHaveBeenCalledWith("open_chatgpt_quota_login", { url });
  await act(async () => finishLogin(account));
  expect(container.querySelector("ul")?.textContent).toContain(account.email);
  await act(async () => button("移除").click());
  expect(invoke).toHaveBeenCalledWith("remove_chatgpt_quota_account", { id: account.id });
  expect(container.querySelector("ul")).toBeNull();
});

it("adds the local account on request and removes it without logging out of Codex", async () => {
  const saveLocal = vi.fn().mockResolvedValueOnce(undefined)
    .mockRejectedValueOnce(new Error("无法保存设置")).mockResolvedValueOnce(undefined);
  await act(async () => root.render(<Settings saveLocal={saveLocal} />));
  expect(container.querySelector("ul")).toBeNull();

  await act(async () => button("添加本机 Codex 账号").click());
  expect(saveLocal).toHaveBeenLastCalledWith(true);
  expect(container.querySelector("ul")?.textContent).toContain(localQuotaAccount.email);
  await act(async () => button("移除").click());
  expect(saveLocal).toHaveBeenLastCalledWith(false);
  expect(container.querySelector("ul")?.textContent).toContain(localQuotaAccount.email);
  expect(container.querySelector('[role="alert"]')?.textContent).toBe("无法移除账号");

  await act(async () => button("移除").click());
  expect(container.querySelector("ul")).toBeNull();
  expect(button("添加本机 Codex 账号")).toBeDefined();
  expect(invoke).not.toHaveBeenCalled();
});
