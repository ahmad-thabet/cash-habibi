import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

interface ChartShellProps {
  title: string;
  /** Generated text summary, shown under the chart. */
  summary: string;
  tableHeaders: string[];
  /** Same data as the chart; full labels, formatted values. */
  tableRows: ReactNode[][];
  /** The chart canvas (svg plus tooltip), sized by the chart component. */
  children: ReactNode;
}

/**
 * The shared accessible wrapper for every kit chart (#342): a titled figure with a "view as
 * table" toggle rendering the same data as a real table, plus the generated text summary.
 */
export function ChartShell(props: ChartShellProps) {
  const { t } = useTranslation();
  const [table, setTable] = useState(false);
  return (
    <figure className="my-3">
      <div className="mb-1 flex flex-wrap items-baseline justify-between gap-2">
        <figcaption className="font-semibold text-fg">{props.title}</figcaption>
        <button
          type="button"
          aria-pressed={table}
          className="rounded border border-edge px-2 py-1 text-sm text-sub hover:bg-panel"
          onClick={() => setTable((v) => !v)}
        >
          {table ? t('chartViewChart') : t('chartViewTable')}
        </button>
      </div>
      {table ? (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <caption className="sr-only">{props.title}</caption>
            <thead>
              <tr>
                {props.tableHeaders.map((h, i) => (
                  <th
                    key={i}
                    scope="col"
                    className="border-b border-edge px-2 py-1 text-start font-medium text-dim"
                  >
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {props.tableRows.map((r, i) => (
                <tr key={i}>
                  {r.map((c, j) =>
                    j === 0 ? (
                      <th
                        key={j}
                        scope="row"
                        className="border-b border-edge/50 px-2 py-1 text-start font-normal text-sub"
                      >
                        {c}
                      </th>
                    ) : (
                      <td
                        key={j}
                        className="border-b border-edge/50 px-2 py-1 text-end text-sub tabular-nums"
                      >
                        {c}
                      </td>
                    ),
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <>
          {props.children}
          <p className="mt-1 text-sm text-dim">{props.summary}</p>
        </>
      )}
    </figure>
  );
}
