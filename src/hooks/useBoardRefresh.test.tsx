// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { useBoardRefresh } from "./useBoardRefresh";

const events = vi.hoisted(() => new Map<string, () => void>());
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({
  listen: async (event: string, listener: () => void) => {
    events.set(event, listener);
    return () => events.delete(event);
  }
}));
(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
afterEach(async () => {
  await act(async () => root.unmount());
  vi.restoreAllMocks();
  vi.resetAllMocks();
  vi.useRealTimers();
});

async function mount(read: () => Promise<void>) {
  vi.useFakeTimers();
  vi.mocked(invoke).mockResolvedValue({ enabled: true, pending: 0, failed: 0 });
  function Board() {
    useBoardRefresh(read);
    return null;
  }
  root = createRoot(document.createElement("div"));
  await act(async () => root.render(<Board />));
}
const advance = (ms: number) => act(async () => vi.advanceTimersByTimeAsync(ms));

it("shares status, coalesces board events and skips background reads until restored", async () => {
  const read = vi.fn().mockResolvedValue(undefined);
  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(false);
  await mount(read);
  await advance(12_000);
  expect(read).toHaveBeenCalledOnce();
  expect(invoke).toHaveBeenCalledOnce();
  await act(async () => events.get("chat-sync-status-changed")!());
  expect(invoke).toHaveBeenCalledTimes(2);
  expect(read).toHaveBeenCalledOnce();
  events.get("chat-board-changed")!();
  events.get("chat-board-changed")!();
  await advance(200);
  expect(read).toHaveBeenCalledTimes(2);
  hidden.mockReturnValue(true);
  events.get("chat-board-changed")!();
  events.get("chat-sync-status-changed")!();
  await advance(60_000);
  expect(read).toHaveBeenCalledTimes(2);
  expect(invoke).toHaveBeenCalledTimes(3);
  hidden.mockReturnValue(false);
  document.dispatchEvent(new Event("visibilitychange"));
  window.dispatchEvent(new Event("focus"));
  await advance(200);
  expect(read).toHaveBeenCalledTimes(3);
  await advance(60_000);
  expect(read).toHaveBeenCalledTimes(4);
  await act(async () => root.unmount());
  expect(events.size).toBe(0);
  await advance(60_000);
  expect(read).toHaveBeenCalledTimes(4);
});

it("runs one trailing read when a change arrives during a slow refresh", async () => {
  let finish!: () => void;
  const read = vi.fn().mockImplementationOnce(() => new Promise<void>((resolve) => { finish = resolve; }))
    .mockResolvedValue(undefined);
  await mount(read);
  events.get("chat-board-changed")!();
  await advance(200);
  expect(read).toHaveBeenCalledOnce();
  await act(async () => finish());
  await advance(200);
  expect(read).toHaveBeenCalledTimes(2);
});
