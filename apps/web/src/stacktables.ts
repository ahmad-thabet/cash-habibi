/** Copy each header cell's text onto the matching cells of every `stack-sm` table (the phone card layout reads data-label). */
export function labelStackTables(root: ParentNode): void {
  root.querySelectorAll<HTMLTableElement>('table.stack-sm').forEach((table) => {
    const heads = Array.from(table.querySelectorAll('thead th')).map((th) => th.textContent ?? '');
    table.querySelectorAll('tr').forEach((tr) => {
      Array.from(tr.children).forEach((cell, i) => {
        if (cell.tagName !== 'TD') return;
        const label = heads[i] ?? '';
        if (cell.getAttribute('data-label') !== label) cell.setAttribute('data-label', label);
      });
    });
  });
}
