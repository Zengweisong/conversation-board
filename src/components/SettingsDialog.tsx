import { useState, type ReactNode, type RefObject } from "react";
import { Archive, ArrowUpRight, Gauge, Monitor, Palette, RefreshCw, X } from "lucide-react";

const sections = [
  { id: "appearance", label: "外观", Icon: Palette },
  { id: "quota", label: "额度", Icon: Gauge },
  { id: "sync", label: "同步与 AI", Icon: RefreshCw },
  { id: "general", label: "应用行为", Icon: Monitor },
] as const;
type Section = (typeof sections)[number]["id"];

interface Props {
  dialogRef: RefObject<HTMLDialogElement>;
  onClose: () => void;
  onOpenArchive: () => void;
  panels: Record<Section, ReactNode>;
}

export function SettingsDialog({ dialogRef, onClose, onOpenArchive, panels }: Props) {
  const [current, setCurrent] = useState<Section>("appearance");

  return <dialog id="ci-settings-dialog" ref={dialogRef} aria-labelledby="ci-settings-title" onClose={onClose}>
    <header className="ci-settings-heading">
      <h1 id="ci-settings-title">设置</h1>
      <form method="dialog">
        <button type="submit" className="ci-settings-close" aria-label="关闭设置" title="关闭设置">
          <X size={17} aria-hidden="true" />
        </button>
      </form>
    </header>
    <div className="ci-settings-body">
      <nav className="ci-settings-nav" aria-label="设置分类">
        {sections.map(({ id, label, Icon }) => <button type="button" key={id}
          aria-current={id === current ? "page" : undefined} aria-controls={`ci-settings-${id}`}
          onClick={() => setCurrent(id)}>
          <Icon size={16} aria-hidden="true" />{label}
        </button>)}
      </nav>
      <div className="ci-settings-archive-area">
        <button type="button" className="ci-settings-archive" onClick={onOpenArchive}>
          <Archive size={16} aria-hidden="true" />
          <span>已归档的事项</span>
          <ArrowUpRight size={14} aria-hidden="true" />
        </button>
      </div>
      {sections.map(({ id, label }) => <section className="ci-settings-panel" key={id} id={`ci-settings-${id}`}
        hidden={id !== current} aria-labelledby={`ci-settings-${id}-title`}>
        <h2 id={`ci-settings-${id}-title`}>{label}</h2>
        {panels[id]}
      </section>)}
    </div>
  </dialog>;
}
