import { useState } from "react";

export function StartupIntro() {
  const [visible, setVisible] = useState(() =>
    !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);

  if (!visible) return null;

  return <div className="ci-startup" aria-hidden="true" onAnimationEnd={(event) => {
    if (event.target !== event.currentTarget || event.animationName !== "ci-startup-reveal") return;
    setVisible(false);
  }}>
    <div className="ci-startup-content">
      <div className="ci-startup-mark">
        <span />
        <span />
        <span />
      </div>
      <span className="ci-startup-name">对话看板</span>
    </div>
  </div>;
}
