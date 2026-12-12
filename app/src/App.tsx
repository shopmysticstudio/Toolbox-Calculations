import { useEffect } from 'react';
import { EmptyShell } from './design/Shell';
import { drawingCss } from './drawing/theme';
import { activeItem, makeItem, makeProject, useWorkspace, type Project } from './state/workspace';
import { BeamTool } from './tools/beam/BeamTool';
import { RodTool } from './tools/rod/RodTool';
import { GearboxTool } from './tools/gearbox/GearboxTool';
import { useGearboxUi } from './tools/gearbox/model';
import { KINDS, kindDef } from './tools/registry';

const DRAWING_STYLE = drawingCss('cad');

/** What a first-time user sees: one project holding the worked examples. */
function seedProject(): Project {
  const items = Object.entries(KINDS).map(([kind, def]) => {
    const doc = def.example() as { name: string };
    return makeItem(kind as keyof typeof KINDS, doc.name, doc);
  });
  return makeProject('Example project', items);
}

/** Keeps the open calculation's tool store and the project in step with each other. */
function useToolBinding() {
  const activeId = useWorkspace((s) => s.activeId);
  const rev = useWorkspace((s) => s.rev);
  const kind = useWorkspace((s) => activeItem(s)?.kind);
  useEffect(() => {
    const item = activeItem(useWorkspace.getState());
    if (!item || !KINDS[item.kind]) return;
    const store = kindDef(item.kind).store;
    store.getState().load(item.doc);
    if (item.kind === 'gearbox') useGearboxUi.setState({ selection: null, camera: null, tool: 'select' });
    return store.subscribe((s, prev) => { if (s.doc !== prev.doc) useWorkspace.getState().syncActiveDoc(s.doc); });
    // rev changes when the project replaces the document from outside (rewind, switch, import)
  }, [activeId, rev, kind]);
}

export function App() {
  const ready = useWorkspace((s) => s.ready);
  const kind = useWorkspace((s) => activeItem(s)?.kind);
  useEffect(() => { void useWorkspace.getState().init(seedProject); }, []);
  useToolBinding();
  if (!ready) return <div className="boot">Opening project…</div>;
  return (
    <>
      <style>{DRAWING_STYLE}</style>
      {kind === 'beam' ? <BeamTool /> : kind === 'gearbox' ? <GearboxTool /> : kind === 'rod' ? <RodTool /> : <EmptyShell />}
    </>
  );
}
