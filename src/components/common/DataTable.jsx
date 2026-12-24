import { ArrowDown, ArrowUp } from "lucide-react";
import { useMemo, useState } from "react";
import ExportMenu from "./ExportMenu";
import { SearchBox } from "./Field";
import { EmptyState, ErrorState, SkeletonRows } from "./States";

const PAGE_SIZE = 25; // section 4.6

/** What the rows-per-page picker offers. `0` means every row on one page. */
const PAGE_SIZES = [25, 50, 100, 0];

/**
 * Directory table with search, sorting, pagination and Excel (CSV) export.
 *
 * columns: [{ key, header, render?, align?, sortable? }]
 */
export default function DataTable({
  columns,
  rows,
  loading,
  error,
  onRetry,
  searchable = true,
  exportName,
  exportTitle,
  exportMeta,
  exportPdfColumns,
  exportExcelColumns,
  emptyText = "No records yet",
}) {
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState({ key: null, dir: 1 });
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(PAGE_SIZE);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((row) =>
      columns.some((c) => String(row[c.key] ?? "").toLowerCase().includes(q))
    );
  }, [rows, columns, query]);

  const sorted = useMemo(() => {
    if (!sort.key) return filtered;
    return [...filtered].sort((a, b) => {
      const av = a[sort.key] ?? "";
      const bv = b[sort.key] ?? "";
      const na = Number(av);
      const nb = Number(bv);
      const cmp =
        Number.isFinite(na) && Number.isFinite(nb) && av !== "" && bv !== ""
          ? na - nb
          : String(av).localeCompare(String(bv));
      return cmp * sort.dir;
    });
  }, [filtered, sort]);

  // A page size of 0 is "All": one page holding everything.
  const perPage = pageSize || Math.max(sorted.length, 1);
  const pageCount = Math.max(1, Math.ceil(sorted.length / perPage));
  const current = Math.min(page, pageCount - 1);
  const visible = sorted.slice(current * perPage, current * perPage + perPage);

  const firstShown = sorted.length ? current * perPage + 1 : 0;
  const lastShown = current * perPage + visible.length;

  const toggleSort = (key) =>
    setSort((s) => ({ key, dir: s.key === key ? -s.dir : 1 }));

  if (loading) return <SkeletonRows />;
  if (error) return <ErrorState error={error} onRetry={onRetry} />;

  return (
    <div>
      {(searchable || exportName) && (
        <div className="u-row-between u-wrap" style={{ padding: "12px 16px" }}>
          {searchable ? (
            <SearchBox value={query} onChange={(v) => { setQuery(v); setPage(0); }} />
          ) : <span />}
          <div className="u-row">
            <span className="u-small u-muted">{sorted.length} records</span>
            {exportName && (
              <ExportMenu
                fileName={exportName}
                title={exportTitle || exportName.replace(/_/g, " ")}
                meta={exportMeta}
                columns={columns}
                pdfColumns={exportPdfColumns}
                excelColumns={exportExcelColumns}
                rows={sorted}
              />
            )}
          </div>
        </div>
      )}

      {visible.length === 0 ? (
        <EmptyState text={emptyText} />
      ) : (
        <div className="tablewrap">
          <table className="table">
            <thead>
              <tr>
                {columns.map((c) => (
                  <th
                    key={c.key}
                    onClick={c.sortable === false ? undefined : () => toggleSort(c.key)}
                    style={{
                      cursor: c.sortable === false ? "default" : "pointer",
                      textAlign: c.align || "left",
                    }}
                  >
                    {c.header}
                    {sort.key === c.key && (sort.dir === 1
                      ? <ArrowUp size={12} className="table__sort" aria-hidden="true" />
                      : <ArrowDown size={12} className="table__sort" aria-hidden="true" />)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {visible.map((row, i) => (
                <tr key={row.id ?? i}>
                  {columns.map((c) => (
                    <td key={c.key} style={{ textAlign: c.align || "left" }}>
                      {c.render ? c.render(row) : (row[c.key] ?? "—")}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/*
        Always shown once there is a row, so the count on screen is never taken
        for the whole table: "Showing 1-5 of 5" says the five rows are all of
        them, where a bare table left that open to doubt.
      */}
      {sorted.length > 0 && (
        <div className="u-row-between u-wrap" style={{ padding: "12px 16px", borderTop: "1px solid var(--c-line)" }}>
          <span className="u-small u-muted">
            Showing {firstShown}&ndash;{lastShown} of {sorted.length}
            {pageCount > 1 && ` \u00b7 page ${current + 1} of ${pageCount}`}
          </span>

          <div className="u-row" style={{ gap: 10 }}>
            <label className="u-row u-small u-muted" style={{ gap: 6 }}>
              Rows
              <select
                className="input input--sm"
                value={pageSize}
                onChange={(e) => { setPageSize(Number(e.target.value)); setPage(0); }}
              >
                {PAGE_SIZES.map((n) => (
                  <option key={n} value={n}>{n || "All"}</option>
                ))}
              </select>
            </label>

            {pageCount > 1 && (
              <div className="u-row">
                <button className="btn btn--secondary btn--sm" disabled={current === 0} onClick={() => setPage(current - 1)}>
                  Previous
                </button>
                <button className="btn btn--secondary btn--sm" disabled={current >= pageCount - 1} onClick={() => setPage(current + 1)}>
                  Next
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
