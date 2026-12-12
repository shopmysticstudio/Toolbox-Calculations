// Printable calculation report: the page is built on demand and shown only when printing
// (the print dialog's "Save as PDF" gives the PDF).

export interface ReportTable { title: string; rows: [string, string][] }
export interface Report { title: string; subtitle: string; notes: string; figureSvg?: string; tables: ReportTable[]; footnote?: string }

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));

export function reportHtml(r: Report): string {
  const tables = r.tables.map((t) => `<section><h2>${esc(t.title)}</h2><table>${t.rows.map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>`).join('')}</table></section>`).join('');
  const notes = r.notes.trim() ? `<section><h2>Notes</h2><div class="notes">${esc(r.notes.trim())}</div></section>` : '';
  const figure = r.figureSvg ? `<div class="figure">${r.figureSvg.replace(/^<\?xml[^>]*>\s*/, '')}</div>` : '';
  return `<header><h1>${esc(r.title)}</h1><p>${esc(r.subtitle)}</p></header>${figure}${notes}<div class="tables">${tables}</div>${r.footnote ? `<p class="foot">${esc(r.footnote)}</p>` : ''}`;
}

export function printReport(r: Report) {
  document.querySelector('.print-root')?.remove();
  const root = document.createElement('div');
  root.className = 'print-root';
  root.innerHTML = reportHtml(r);
  document.body.appendChild(root);
  const done = () => { root.remove(); window.removeEventListener('afterprint', done); };
  window.addEventListener('afterprint', done);
  window.print();
}
