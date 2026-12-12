import { useSettings } from './state/settings';
import { BeamTool } from './tools/beam/BeamTool';
import { drawingCss } from './drawing/theme';

const DRAWING_STYLE = drawingCss('cad');

export function App() {
  const module = useSettings((s) => s.module);
  return (
    <>
      <style>{DRAWING_STYLE}</style>
      {module === 'beam' && <BeamTool />}
      {module !== 'beam' && <BeamTool />}
    </>
  );
}
