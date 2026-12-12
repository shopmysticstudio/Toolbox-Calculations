import { lazy, Suspense, useEffect } from 'react';
import { EmptyShell, Shell } from './design/Shell';
import { PanelHead } from './design/ui';
import { drawingCss } from './drawing/theme';
import { loadSheetFonts } from './export/sheet';
import { pruneModels } from './state/models';
import { activeItem, allProjects, makeItem, makeProject, useWorkspace, type Project } from './state/workspace';
import { BeamTool } from './tools/beam/BeamTool';
import { RodTool } from './tools/rod/RodTool';
import { GearboxTool } from './tools/gearbox/GearboxTool';
import { useGearboxUi } from './tools/gearbox/model';
import { usePipesUi } from './tools/pipes/model';
import { useFlowUi } from './tools/flow/model';
import { useSectionUi } from './tools/section/model';
import { KINDS, kindDef } from './tools/registry';

const DRAWING_STYLE = drawingCss('cad');
// newer tools arrive on demand, so they add nothing to startup
const PipesTool = lazy(() => import('./tools/pipes/PipesTool'));
const FlowTool = lazy(() => import('./tools/flow/FlowTool'));
const SectionTool = lazy(() => import('./tools/section/SectionTool'));

/** The frame alone, shown for the moment it takes a tool's code to arrive. */
const Opening = ({ view }: { view: string }) => <Shell fileMenu={[]} ribbon={<div className="grp" />} left={null} viewLabel={view} viewport={<div className="canvas" />} right={<PanelHead title="Properties" />} status={<span>Opening…</span>} />;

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
    if (item.kind === 'pipes') usePipesUi.setState({ selection: null, camera: null, tool: 'select', pending: null });
    if (item.kind === 'flow') useFlowUi.setState({ selection: null, camera: null, tool: 'select', sketch: [] });
    if (item.kind === 'section') useSectionUi.setState({ model: { status: 'none', open: 0 } });
    return store.subscribe((s, prev) => { if (s.doc !== prev.doc) useWorkspace.getState().syncActiveDoc(s.doc); });
    // rev changes when the project replaces the document from outside (rewind, switch, import)
  }, [activeId, rev, kind]);
}

export function App() {
  const ready = useWorkspace((s) => s.ready);
  const kind = useWorkspace((s) => activeItem(s)?.kind);
  useEffect(() => { void useWorkspace.getState().init(seedProject).then(() => performance.mark('tbx:project-open')); }, []);
  useEffect(() => {
    if (!ready) return;
    performance.mark('tbx:first-tool');
    // things no one needs in the first second are fetched once the app is on screen
    const later = setTimeout(() => void loadSheetFonts(), 400);
    // CAD models that no calculation in any project points at any more are let go
    const tidy = setTimeout(() => void allProjects().then(pruneModels).catch(() => undefined), 8000);
    return () => { clearTimeout(later); clearTimeout(tidy); };
  }, [ready]);
  useToolBinding();
  // same bars as the static page in index.html, so nothing jumps while the project opens
  if (!ready) return <><div className="boot-bar">Toolbox Calculations</div><div className="boot-strip" /></>;
  return (
    <>
      <style>{DRAWING_STYLE}</style>
      {kind === 'beam' ? <BeamTool /> : kind === 'gearbox' ? <GearboxTool /> : kind === 'rod' ? <RodTool />
        : kind === 'pipes' ? <Suspense fallback={<Opening view="Network" />}><PipesTool /></Suspense>
        : kind === 'flow' ? <Suspense fallback={<Opening view="Tunnel" />}><FlowTool /></Suspense>
        : kind === 'section' ? <Suspense fallback={<Opening view="Section" />}><SectionTool /></Suspense> : <EmptyShell />}
    </>
  );
}
