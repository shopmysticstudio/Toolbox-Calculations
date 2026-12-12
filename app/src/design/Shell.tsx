import { Fragment, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { create } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
import { Icon } from './icons';
import { PanelHead } from './ui';
import { useSettings } from '../state/settings';
import { activeItem, makeItem, useWorkspace, type Folder, type Item, type ItemKind, type Project } from '../state/workspace';
import { exportZip, openProjectOrItemFile, saveItemFile, saveProjectFile } from '../export/project';
import { itemFigure, kindDef, KINDS } from '../tools/registry';

// ---- small pieces --------------------------------------------------------------

export interface MenuItem { label: string; hint?: string; run: () => void; separatorBefore?: boolean; disabled?: boolean }

/**
 * Button with a drop-down. The list is placed in the page layer with fixed coordinates so that
 * scrolling panels and sticky headers never clip or cover it.
 */
export function Menu({ trigger, items, align = 'right', className = 'menu', label }: { trigger: ReactNode; items: MenuItem[]; align?: 'left' | 'right'; className?: string; label?: string }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const close = () => setAt(null);
  useEffect(() => {
    if (!at) return;
    const away = (e: PointerEvent) => { if (!pop.current?.contains(e.target as Node) && !btn.current?.contains(e.target as Node)) close(); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { close(); btn.current?.focus(); } };
    window.addEventListener('pointerdown', away);
    window.addEventListener('keydown', key);
    window.addEventListener('resize', close);
    return () => { window.removeEventListener('pointerdown', away); window.removeEventListener('keydown', key); window.removeEventListener('resize', close); };
  }, [at]);
  // keep the list inside the window once its size is known
  useLayoutEffect(() => {
    const el = pop.current, b = btn.current;
    if (!at || !el || !b) return;
    const r = b.getBoundingClientRect(), w = el.offsetWidth, h = el.offsetHeight;
    let x = align === 'right' ? r.right - w : r.left;
    let y = r.bottom + 3;
    x = Math.max(6, Math.min(x, window.innerWidth - w - 6));
    if (y + h > window.innerHeight - 6) y = Math.max(6, r.top - h - 3);
    if (x !== at.x || y !== at.y) setAt({ x, y });
  }, [at, align]);
  const toggle = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (at) return close();
    const r = btn.current!.getBoundingClientRect();
    setAt({ x: r.left, y: r.bottom + 3 });
  };
  return (
    <>
      <button ref={btn} className={className} aria-haspopup="menu" aria-expanded={!!at} aria-label={label} onClick={toggle} onDoubleClick={(e) => e.stopPropagation()}>{trigger}</button>
      {at && createPortal(
        <div ref={pop} className="pop" role="menu" style={{ left: at.x, top: at.y }} onClick={(e) => e.stopPropagation()}>
          {items.map((it) => (
            <Fragment key={it.label}>
              {it.separatorBefore && <hr />}
              <button role="menuitem" disabled={it.disabled} onClick={() => { close(); it.run(); }}>{it.label}{it.hint && <kbd>{it.hint}</kbd>}</button>
            </Fragment>
          ))}
        </div>, document.body)}
    </>
  );
}

interface Ask { title: string; body: string; action: string; run: () => void }
const useAsk = create<{ ask: Ask | null; open: (a: Ask) => void; close: () => void }>((set) => ({ ask: null, open: (ask) => set({ ask }), close: () => set({ ask: null }) }));
/** Ask before doing something that cannot be undone. */
export const confirmAction = (a: Ask) => useAsk.getState().open(a);

function ConfirmDialog() {
  const { ask, close } = useAsk();
  useEffect(() => {
    if (!ask) return;
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [ask, close]);
  if (!ask) return null;
  return (
    <div className="scrim" onPointerDown={close}>
      <div className="dialog" role="alertdialog" aria-label={ask.title} onPointerDown={(e) => e.stopPropagation()}>
        <h2>{ask.title}</h2>
        <p>{ask.body}</p>
        <div className="dialog-actions">
          <button className="btn-plain" onClick={close}>Cancel</button>
          <button className="btn-danger" autoFocus onClick={() => { close(); ask.run(); }}>{ask.action}</button>
        </div>
      </div>
    </div>
  );
}

const useNotice = create<{ text: string; show: (t: string) => void }>((set) => ({
  text: '', show: (text) => { set({ text }); setTimeout(() => set((s) => (s.text === text ? { text: '' } : s)), 3500); },
}));
export const notify = (text: string) => useNotice.getState().show(text);

export function ToolButton({ icon, label, active, onClick, disabled, title }: { icon: string; label: string; active?: boolean; onClick: () => void; disabled?: boolean; title?: string }) {
  return <button className="tool" aria-pressed={active} disabled={disabled} title={title} onClick={onClick}><Icon name={icon} />{label}</button>;
}

// ---- project tree --------------------------------------------------------------

function RenameInput({ value, onDone }: { value: string; onDone: (v: string | null) => void }) {
  const [text, setText] = useState(value);
  return <input className="rename" autoFocus value={text} aria-label="Name" onFocus={(e) => e.currentTarget.select()} onChange={(e) => setText(e.target.value)}
    onClick={(e) => e.stopPropagation()} onBlur={() => onDone(text)} onKeyDown={(e) => { if (e.key === 'Enter') onDone(text); if (e.key === 'Escape') onDone(null); e.stopPropagation(); }} />;
}

function newItemOf(kind: ItemKind, folderId: string | null, example = false): Item {
  const def = kindDef(kind);
  const doc = (example ? def.example() : def.blank()) as { name: string };
  return makeItem(kind, doc.name, doc, folderId);
}

/** Everything the project tree shows. Document edits do not change it, so the tree is not redrawn while dragging. */
const treeShape = (p: Project) => `${p.name}|${p.folders.map((f) => `${f.id}:${f.name}:${f.parentId}`).join(',')}|${p.items.map((i) => `${i.id}:${i.name}:${i.kind}:${i.folderId}`).join(',')}`;

function ProjectTree() {
  useWorkspace((s) => treeShape(s.project));
  const activeId = useWorkspace((s) => s.activeId);
  const ws = { ...useWorkspace.getState(), activeId };
  const system = useSettings((s) => s.system);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const p = ws.project;
  const kinds = Object.keys(KINDS) as ItemKind[];

  const addMenu = (folderId: string | null): MenuItem[] => [
    ...kinds.map((k) => ({ label: `New ${kindDef(k).label.replace(/^[A-Z](?=[a-z])/, (c) => c.toLowerCase())}`, run: () => ws.addItem(newItemOf(k, folderId)) })),
    { label: 'New folder', separatorBefore: true, run: () => { const id = ws.addFolder(folderId); setRenaming(id); } },
  ];
  const moveTargets = (item: Item): MenuItem[] => [
    ...(item.folderId ? [{ label: 'Move to top level', run: () => ws.moveItem(item.id, null) }] : []),
    ...p.folders.filter((f) => f.id !== item.folderId).map((f) => ({ label: `Move to ${f.name}`, run: () => ws.moveItem(item.id, f.id) })),
  ];
  const renameItem = (item: Item, name: string | null) => {
    setRenaming(null);
    if (!name?.trim() || name === item.name) return;
    // the open calculation is renamed through its tool so the change can be undone there
    if (item.id === ws.activeId) kindDef(item.kind).store.getState().commit((d: object) => ({ ...d, name: name.trim() }));
    else ws.renameItem(item.id, name);
  };

  const itemRow = (item: Item, depth: number) => (
    <li key={item.id} className={`pick${item.id === ws.activeId ? ' on' : ''}`} style={{ paddingLeft: 10 + depth * 14 }} onClick={() => ws.setActive(item.id)} onDoubleClick={() => setRenaming(item.id)}>
      <Icon name={KINDS[item.kind]?.icon ?? 'report'} />
      {renaming === item.id ? <RenameInput value={item.name} onDone={(v) => renameItem(item, v)} /> : <span className="grow">{item.name}</span>}
      <Menu className="row-more" label={`Actions for ${item.name}`} trigger="⋯" items={[
        { label: 'Rename', run: () => setRenaming(item.id) },
        ...moveTargets(item),
        { label: 'Export as zip', separatorBefore: true, run: () => exportZip(useWorkspace.getState().project, { itemId: item.id }, itemFigure, system) },
        { label: 'Save calculation file', run: () => { const now = useWorkspace.getState().project.items.find((i) => i.id === item.id); if (now) void saveItemFile(now, useWorkspace.getState().project); } },
        { label: 'Delete', separatorBefore: true, run: () => confirmAction({ title: `Delete "${item.name}"?`, body: 'The calculation, its notes and its saved versions are removed from this project.', action: 'Delete', run: () => ws.deleteItem(item.id) }) },
      ]} />
    </li>
  );
  const folderRows = (parentId: string | null, depth: number): ReactNode[] => [
    ...p.folders.filter((f) => f.parentId === parentId).flatMap((f: Folder) => {
      const open = !closed.has(f.id);
      const count = p.items.filter((i) => i.folderId === f.id).length;
      return [
        <li key={f.id} className="pick head" style={{ paddingLeft: 10 + depth * 14 }} onDoubleClick={() => setRenaming(f.id)}
          onClick={() => setClosed((c) => { const n = new Set(c); if (n.has(f.id)) n.delete(f.id); else n.add(f.id); return n; })}>
          <Icon name={open ? 'folderOpen' : 'folder'} />
          {renaming === f.id ? <RenameInput value={f.name} onDone={(v) => { setRenaming(null); if (v) ws.renameFolder(f.id, v); }} /> : <span className="grow">{f.name}</span>}
          <Menu className="row-more" label={`Actions for ${f.name}`} trigger="⋯" items={[
            ...addMenu(f.id),
            { label: 'Rename', separatorBefore: true, run: () => setRenaming(f.id) },
            { label: 'Export folder as zip', run: () => exportZip(useWorkspace.getState().project, { folderId: f.id }, itemFigure, system) },
            { label: 'Delete folder', separatorBefore: true, run: () => (count || p.folders.some((q) => q.parentId === f.id)
              ? confirmAction({ title: `Delete folder "${f.name}"?`, body: 'Everything inside it is removed from this project, including saved versions.', action: 'Delete folder', run: () => ws.deleteFolder(f.id) })
              : ws.deleteFolder(f.id)) },
          ]} />
        </li>,
        ...(open ? folderRows(f.id, depth + 1) : []),
      ];
    }),
    ...p.items.filter((i) => i.folderId === parentId).map((i) => itemRow(i, depth)),
  ];

  return (
    <>
      <div className="phead"><span className="title">{p.name}</span><Menu className="head-add" label="Add to project" trigger="+ New" items={addMenu(null)} /></div>
      <ul className="tree project">
        {folderRows(null, 0)}
        {p.items.length === 0 && p.folders.length === 0 && <li className="empty">Empty project. Use “+ New” to add a calculation.</li>}
      </ul>
    </>
  );
}

// ---- notes and versions --------------------------------------------------------

function NotesView() {
  const item = useWorkspace(activeItem);
  const setNotes = useWorkspace((s) => s.setNotes);
  if (!item) return null;
  return (
    <div className="page">
      <div className="page-inner">
        <h2>Notes for {item.name}</h2>
        <p className="lead">Assumptions, load sources, decisions. Notes are kept with every saved version and go into reports and exports.</p>
        <textarea className="notes" aria-label="Notes" value={item.notes} placeholder="Write notes here…" onChange={(e) => setNotes(e.target.value)} />
      </div>
    </div>
  );
}

const when = (t: number) => new Date(t).toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });

function VersionsView() {
  const item = useWorkspace(activeItem);
  const { saveVersion, rewind, deleteVersion } = useWorkspace.getState();
  const [label, setLabel] = useState('');
  if (!item) return null;
  const save = () => { saveVersion(label); setLabel(''); notify('Version saved'); };
  const unsaved = !item.versions[0] || item.versions[0].doc !== item.doc || item.versions[0].notes !== item.notes;
  return (
    <div className="page">
      <div className="page-inner">
        <h2>Versions of {item.name}</h2>
        <p className="lead">Save a version when the design reaches a state worth keeping. Rewinding brings a version back and first saves where you are now, so nothing is lost.</p>
        <form className="version-new" onSubmit={(e) => { e.preventDefault(); save(); }}>
          <span className="field"><input aria-label="Version label" style={{ fontFamily: 'var(--ui)' }} placeholder="What changed? (optional)" value={label} onChange={(e) => setLabel(e.target.value)} /></span>
          <button className="btn-go" type="submit">Save version</button>
        </form>
        <ol className="versions">
          <li className="current"><span className="dot" /><div><b>Current state</b><span>{unsaved ? 'Has changes since the last saved version' : 'Same as the latest saved version'}</span></div></li>
          {item.versions.map((v, i) => (
            <li key={v.id}><span className="dot" />
              <div><b>{v.label || (v.auto ? 'Automatic save' : `Version ${item.versions.length - i}`)}</b><span>{when(v.time)}{v.auto ? ', saved automatically' : ''}</span></div>
              <button className="btn-plain" onClick={() => { rewind(v.id); notify(`Rewound to ${v.label || when(v.time)}`); }}>Rewind to this</button>
              <button className="btn-plain quiet" aria-label="Delete version" title="Delete this version" onClick={() => deleteVersion(v.id)}><Icon name="trash" /></button>
            </li>
          ))}
        </ol>
        {item.versions.length === 0 && <p className="lead">No saved versions yet. Ctrl+S saves one at any time.</p>}
      </div>
    </div>
  );
}

// ---- shell ---------------------------------------------------------------------

interface ShellProps {
  /** Extra entries for the File menu from the open tool (exports, report) */
  fileMenu: MenuItem[];
  ribbon: ReactNode;
  /** Model tree of the open calculation */
  left: ReactNode;
  viewLabel: string;
  hint?: ReactNode;
  viewport: ReactNode;
  right: ReactNode;
  status: ReactNode;
}

type Tab = 'view' | 'notes' | 'versions';

export function Shell({ fileMenu, ribbon, left, viewLabel, hint, viewport, right, status }: ShellProps) {
  const { system, setSystem } = useSettings();
  // Subscribe only to what the frame shows. Editing a drawing changes the open document many times
  // a second; none of that should redraw the title bar, menus or project tree.
  const ws = useWorkspace.getState();
  const activeId = useWorkspace((s) => s.activeId);
  const head = useWorkspace(useShallow((s) => {
    const i = activeItem(s);
    return { projectId: s.project.id, projectName: s.project.name, itemName: i?.name ?? null, hasNotes: !!i?.notes.trim(), versions: i?.versions.length ?? 0 };
  }));
  const others = useWorkspace(useShallow((s) => s.projects.filter((q) => q.id !== s.project.id).slice(0, 8).map((q) => `${q.id}\n${q.name}`)));
  const notice = useNotice((s) => s.text);
  const [tab, setTab] = useState<Tab>('view');
  const hasItem = head.itemName !== null;
  const live = () => useWorkspace.getState();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); if (activeItem(live())) { live().saveVersion(''); notify('Version saved'); } }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // bring the drawing back when another calculation is opened
  useEffect(() => { window.scrollTo({ top: 0 }); setTab('view'); }, [activeId]);

  const openFile = async () => {
    try {
      const f = await openProjectOrItemFile();
      if (f?.project) { ws.importProject(f.project); notify(`Opened project ${f.project.name}`); }
      else if (f?.item) { ws.addItem(makeItem(f.item.kind, f.item.name, f.item.doc, activeItem(live())?.folderId ?? null)); if (f.item.notes) ws.setNotes(f.item.notes); notify(`Added ${f.item.name} to this project`); }
    } catch (e) { notify((e as Error).message); }
  };
  const first = (Object.keys(KINDS) as ItemKind[])[0];
  const projectMenu: MenuItem[] = [
    { label: 'New project', run: () => ws.newProject('New project', newItemOf(first, null)) },
    { label: 'Open project or calculation file…', run: openFile },
    { label: 'Save project file', hint: '.tbxproj', run: () => void saveProjectFile(live().project) },
    { label: 'Export project as zip', run: () => exportZip(live().project, {}, itemFigure, system) },
    ...others.map((o, i): MenuItem => { const [id, name] = o.split('\n'); return { label: `Switch to ${name}`, separatorBefore: i === 0, run: () => void ws.switchProject(id) }; }),
    { label: 'Delete this project…', separatorBefore: true, disabled: others.length < 1, run: () => confirmAction({
      title: `Delete project "${head.projectName}"?`, body: 'All its calculations, notes and versions are removed from this device. Save a project file first if you may need it again.', action: 'Delete project',
      run: async () => { const other = others[0]?.split('\n')[0]; await ws.deleteProject(head.projectId); if (other) await ws.switchProject(other); } }) },
  ];
  const itemMenu: MenuItem[] = [
    { label: 'Save version', hint: 'Ctrl+S', disabled: !hasItem, run: () => { ws.saveVersion(''); notify('Version saved'); } },
    { label: 'Save calculation file', hint: '.tbx', disabled: !hasItem, run: () => { const i = activeItem(live()); if (i) void saveItemFile(i, live().project); } },
    ...fileMenu,
  ];

  return (
    <div className="shell">
      <header className="titlebar">
        <span className="brand">Toolbox Calculations</span>
        <Menu trigger="Project" items={projectMenu} align="left" />
        <Menu trigger="File" items={itemMenu} align="left" />
        <span className="doc"><ProjectName name={head.projectName} /> {hasItem && <><i>/</i> {head.itemName}</>}</span>
        {notice && <span className="notice" role="status">{notice}</span>}
        <div className="unit-toggle" role="group" aria-label="Units">
          <button aria-pressed={system === 'metric'} onClick={() => setSystem('metric')}>mm, N</button>
          <button aria-pressed={system === 'imperial'} onClick={() => setSystem('imperial')}>in, lbf</button>
        </div>
      </header>
      <div className="ribbon" role="toolbar">{ribbon}</div>
      <aside className="side left"><ProjectTree />{left}</aside>
      <section className="viewport">
        <div className="vtabs">
          <button aria-pressed={tab === 'view'} onClick={() => setTab('view')}>{viewLabel}</button>
          <button aria-pressed={tab === 'notes'} onClick={() => setTab('notes')}>Notes{head.hasNotes ? ' •' : ''}</button>
          <button aria-pressed={tab === 'versions'} onClick={() => setTab('versions')}>Versions{head.versions ? ` (${head.versions})` : ''}</button>
          {tab === 'view' && <span className="hint">{hint}</span>}
        </div>
        {tab === 'view' || !hasItem ? viewport : tab === 'notes' ? <NotesView /> : <VersionsView />}
      </section>
      <aside className="side right">{right}</aside>
      <footer className="status">{status}</footer>
      <ConfirmDialog />
    </div>
  );
}

function ProjectName({ name }: { name: string }) {
  const rename = useWorkspace((s) => s.renameProject);
  const [editing, setEditing] = useState(false);
  if (editing) return <RenameInput value={name} onDone={(v) => { setEditing(false); if (v) rename(v); }} />;
  return <button className="plain-name" title="Rename project" onClick={() => setEditing(true)}>{name}</button>;
}

/** Shown when the project has no calculation open. */
export function EmptyShell() {
  return <Shell fileMenu={[]} ribbon={<div className="grp" />} left={null} viewLabel="Model" viewport={<div className="page"><div className="page-inner"><h2>Nothing open</h2><p className="lead">Add a calculation with “+ New” in the project panel.</p></div></div>} right={<PanelHead title="Properties" />} status={<span>Ready</span>} />;
}
