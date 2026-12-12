// Saving and opening files. In a browser a save is a download; in the desktop app it opens the
// system's save dialog.

const inDesktopApp = () => typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

function download(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

async function saveWithDialog(blob: Blob, filename: string) {
  const [{ save }, { writeFile }] = await Promise.all([import('@tauri-apps/plugin-dialog'), import('@tauri-apps/plugin-fs')]);
  const ext = filename.includes('.') ? filename.slice(filename.lastIndexOf('.') + 1) : '';
  const path = await save({ defaultPath: filename, filters: ext ? [{ name: `${ext.toUpperCase()} file`, extensions: [ext] }] : undefined });
  if (path) await writeFile(path, new Uint8Array(await blob.arrayBuffer()));
}

export function saveBlob(blob: Blob, filename: string) {
  if (inDesktopApp()) { saveWithDialog(blob, filename).catch(() => download(blob, filename)); return; }
  download(blob, filename);
}

export const saveText = (text: string, filename: string, type = 'application/json') => saveBlob(new Blob([text], { type }), filename);

export function openTextFile(accept: string): Promise<string | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.onchange = async () => { const f = input.files?.[0]; resolve(f ? await f.text() : null); };
    input.oncancel = () => resolve(null);
    input.click();
  });
}

export const safeName = (name: string) => name.trim().replace(/[^\w\- ]+/g, '').replace(/\s+/g, '-').toLowerCase() || 'untitled';

/** Rasterise an SVG string to PNG at the given pixel scale. */
export async function svgToPng(svg: string, width: number, height: number, scale = 2): Promise<Blob> {
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    await new Promise<void>((res, rej) => { img.onload = () => res(); img.onerror = () => rej(new Error('Could not render the figure')); img.src = url; });
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob>((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('Could not encode the image'))), 'image/png'));
  } finally {
    URL.revokeObjectURL(url);
  }
}
