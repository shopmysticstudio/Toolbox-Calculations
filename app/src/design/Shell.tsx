import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Icon } from './icons';
import { useSettings, type ModuleId } from '../state/settings';

export interface MenuItem { label: string; hint?: string; run: () => void; separatorBefore?: boolean }

const MODULES: { id: ModuleId | 'flow' | 'sections'; label: string; icon: string; soon?: boolean }[] = [
  { id: 'beam', label: 'Beams', icon: 'beam' },
  { id: 'rod', label: 'Rods', icon: 'rod' },
  { id: 'gearbox', label: 'Gearbox', icon: 'gear' },
  { id: 'flow', label: 'Flow', icon: 'flow', soon: true },
  { id: 'sections', label: 'Sections', icon: 'section', soon: true },
];

function Menu({ label, items }: { label: string; items: MenuItem[] }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('pointerdown', close);
    window.addEventListener('keydown', key);
    return () => { window.removeEventListener('pointerdown', close); window.removeEventListener('keydown', key); };
  }, [open]);
  return (
    <span ref={ref} style={{ position: 'relative' }}>
      <button className="menu" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>{label}</button>
      {open && (
        <div className="pop" role="menu" style={{ right: 0 }}>
          {items.map((it) => (
            <span key={it.label} style={{ display: 'contents' }}>
              {it.separatorBefore && <hr />}
              <button role="menuitem" onClick={() => { setOpen(false); it.run(); }}>{it.label}{it.hint && <kbd>{it.hint}</kbd>}</button>
            </span>
          ))}
        </div>
      )}
    </span>
  );
}

interface ShellProps {
  docName: string;
  fileMenu: MenuItem[];
  ribbon: ReactNode;
  left: ReactNode;
  viewport: ReactNode;
  right: ReactNode;
  status: ReactNode;
}

export function Shell({ docName, fileMenu, ribbon, left, viewport, right, status }: ShellProps) {
  const { module, setModule, system, setSystem } = useSettings();
  return (
    <div className="shell">
      <header className="titlebar">
        <span className="brand">Toolbox Calculations</span>
        {MODULES.map((m) => (
          <button key={m.id} className={`mod${m.soon ? ' soon' : ''}`} aria-current={m.id === module} disabled={m.soon} title={m.soon ? 'Planned' : undefined}
            onClick={() => !m.soon && setModule(m.id as ModuleId)}><Icon name={m.icon} />{m.label}</button>
        ))}
        <span className="doc">{docName}</span>
        <Menu label="File" items={fileMenu} />
        <div className="unit-toggle" role="group" aria-label="Units">
          <button aria-pressed={system === 'metric'} onClick={() => setSystem('metric')}>mm, N</button>
          <button aria-pressed={system === 'imperial'} onClick={() => setSystem('imperial')}>in, lbf</button>
        </div>
      </header>
      <div className="ribbon" role="toolbar">{ribbon}</div>
      <aside className="side left">{left}</aside>
      <section className="viewport">{viewport}</section>
      <aside className="side right">{right}</aside>
      <footer className="status">{status}</footer>
    </div>
  );
}

export function ToolButton({ icon, label, active, onClick, disabled, title }: { icon: string; label: string; active?: boolean; onClick: () => void; disabled?: boolean; title?: string }) {
  return <button className="tool" aria-pressed={active} disabled={disabled} title={title} onClick={onClick}><Icon name={icon} />{label}</button>;
}
