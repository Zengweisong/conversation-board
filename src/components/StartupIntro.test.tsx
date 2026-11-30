// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { StartupIntro } from "./StartupIntro";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

it("dismisses the intro for the current launch and replays it on the next launch", async () => {
  await act(async () => root.render(<StartupIntro />));
  const intro = container.querySelector(".ci-startup")!;
  expect(intro.textContent).toBe("对话看板");
  await act(async () => intro.querySelector(".ci-startup-mark")!
    .dispatchEvent(new Event("animationend", { bubbles: true })));
  await act(async () => intro.dispatchEvent(Object.assign(new Event("animationend", { bubbles: true }), {
    animationName: "ci-startup-glow"
  })));
  expect(intro.isConnected).toBe(true);
  await act(async () => intro.dispatchEvent(Object.assign(new Event("animationend", { bubbles: true }), {
    animationName: "ci-startup-reveal"
  })));
  expect(intro.isConnected).toBe(false);
  await act(async () => root.render(<StartupIntro />));
  expect(container.querySelector(".ci-startup")).toBeNull();

  await act(async () => root.unmount());
  root = createRoot(container);
  await act(async () => root.render(<StartupIntro />));
  expect(container.querySelector(".ci-startup")).not.toBeNull();
});

it("ignores the old record that marked the animation as played", async () => {
  const oldKey = "conversation-board:startup-intro-seen";
  window.localStorage.setItem(oldKey, "2");
  try {
    await act(async () => root.render(<StartupIntro />));
    expect(container.querySelector(".ci-startup")).not.toBeNull();
  } finally {
    window.localStorage.removeItem(oldKey);
  }
});

it("skips the animation when reduced motion is preferred", async () => {
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === "(prefers-reduced-motion: reduce)" }));
  await act(async () => root.render(<StartupIntro />));
  expect(container.querySelector(".ci-startup")).toBeNull();
});
