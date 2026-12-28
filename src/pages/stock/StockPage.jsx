import { useMemo, useState } from "react";
import Card from "../../components/common/Card";
import ExportMenu from "../../components/common/ExportMenu";
import DataTable from "../../components/common/DataTable";
import PageHeader from "../../components/common/PageHeader";
import Tabs from "../../components/common/Tabs";
import { Banner, ErrorState, SkeletonRows } from "../../components/common/States";
import { SOURCE_TYPE_LABEL } from "../../config/appConfig";
import { useAuth } from "../../context/AuthContext";
import { useSheets } from "../../hooks/useSheets";
import useStickyTab from "../../hooks/useStickyTab";
import {
  bwgUncategorised, categoryStock, groupStock, mmrfDispatchTotals, mmrfStock,
  uncategorised,
} from "../../utils/stock";
import { kg, toInputDate } from "../../utils/format";
import StockTable from "./StockTable";

/**
 * Which inward tab feeds each categorised source.
 *
 * BWG is missing on purpose: its collection is the BWG daily entry, and a BWG
 * with no characterisation record yet has no row on the characterisation tab
 * at all, so it is counted on its own by bwgUncategorised instead.
 */
const SOURCE_INWARD = {
  RRR: { key: "inwardRrr", amount: "Total_Waste_Collected_Kg", id: "Entry_Id" },
  SPECIAL: { key: "inwardSpecial", amount: "Total_Waste_Collected_Kg", id: "Entry_Code" },
  // An MMRF entry is a whole area's centres on one date, categorised as that
  // batch, so the batch is what decides whether a row has been broken up —
  // and an older row with no Batch_Id is keyed by its area and date, the way
  // the categorisation tab keys it.
  MMRF: {
    key: "inwardMmrf",
    amount: "Waste_Collected_Kg",
    id: "Batch_Id",
    keyOf: (row) => row.Batch_Id || `${row.Area}-${row.Collection_Date}`,
  },
};

const startOfMonth = () => {
  const d = new Date();
  return toInputDate(new Date(d.getFullYear(), d.getMonth(), 1));
};

/** Section 13 — stock by source type, stream, material group and category. */
export default function StockPage() {
  const { canUseSource, isAdmin, user } = useAuth();

  const { data, loading, error, reload } = useSheets([
    "entryCategories", "dispatch", "dispatchLines",
    "inwardMmrf", "inwardRrr", "inwardSpecial", "inwardBwg", "bwgCharacterisation",
    "mmrfs",
  ]);

  const sources = ["BWG", "RRR", "MMRF", "SPECIAL"].filter((s) => canUseSource(s));
  const [activeSource, setActiveSource] = useStickyTab("stock", sources, sources[0] || "BWG");
  const [from, setFrom] = useState(startOfMonth());
  const [to, setTo] = useState(toInputDate(new Date()));

  const isMmrf = activeSource === "MMRF";

  /*
   * Only BWG is characterised down to the individual category. The other
   * three record their break-up per material group, so their stock stops
   * there too — see GroupCategorySheet.
   */
  const showCategories = activeSource === "BWG";

  const categoryRows = useMemo(() => {
    return categoryStock({
      sourceType: activeSource,
      entryCategories: data.entryCategories,
      dispatch: data.dispatch,
      dispatchLines: data.dispatchLines,
      from, to,
    });
  }, [activeSource, data, from, to]);

  const streams = useMemo(() => groupStock(categoryRows), [categoryRows]);

  const uncategorisedRow = useMemo(() => {
    if (activeSource === "BWG") {
      return bwgUncategorised({
        inwardBwg: data.inwardBwg,
        bwgCharacterisation: data.bwgCharacterisation,
        entryCategories: data.entryCategories,
        from, to,
      });
    }
    const source = SOURCE_INWARD[activeSource];
    if (!source) return null;
    return uncategorised({
      sourceType: activeSource,
      inwardRows: data[source.key] || [],
      amountColumn: source.amount,
      idColumn: source.id,
      keyOf: source.keyOf,
      entryCategories: data.entryCategories,
      from, to,
    });
  }, [activeSource, data, from, to]);

  /**
   * MMRF dispatch belongs to no material group, so the tree carries it as a
   * line of its own rather than letting the groups above read as though the
   * waste were still held.
   */
  const dispatchRow = useMemo(() => {
    if (!isMmrf) return null;
    return mmrfDispatchTotals({ dispatch: data.dispatch, from, to });
  }, [isMmrf, data.dispatch, from, to]);

  const mmrfRows = useMemo(() => {
    if (!isMmrf) return [];
    const names = Object.fromEntries(data.mmrfs.map((m) => [m.MMRF_Code, m.MMRF_Name]));
    return mmrfStock({ inwardMmrf: data.inwardMmrf, dispatch: data.dispatch, from, to })
      .map((r) => ({ ...r, name: names[r.code] || r.code }));
  }, [isMmrf, data, from, to]);

  /** Flatten the tree into export rows: stream, then material group, then category. */
  const exportRows = useMemo(() => {
    const out = [];
    for (const stream of streams) {
      out.push({ Level: "Stream", Name: stream.name, Opening: stream.opening, Collected: stream.collected, Dispatched: stream.dispatched, Closing: stream.closing });
      for (const group of stream.groups) {
        out.push({ Level: "Material group", Name: group.name, Opening: group.opening, Collected: group.collected, Dispatched: group.dispatched, Closing: group.closing });
        // The export carries exactly what the table shows, no more.
        if (!showCategories) continue;
        for (const item of group.items) {
          out.push({ Level: "Category", Name: item.name, Opening: item.opening, Collected: item.collected, Dispatched: item.dispatched, Closing: item.closing });
        }
      }
    }
    if (dispatchRow && (dispatchRow.dispatched || dispatchRow.before)) {
      out.push({
        Level: "Dispatched from centres", Name: "",
        Opening: -dispatchRow.before, Collected: 0,
        Dispatched: dispatchRow.dispatched,
        Closing: -(dispatchRow.before + dispatchRow.dispatched),
      });
    }
    if (uncategorisedRow?.closing) {
      out.push({ Level: "Uncategorised", Name: "", Opening: uncategorisedRow.opening, Collected: uncategorisedRow.collected, Dispatched: 0, Closing: uncategorisedRow.closing });
    }
    // The per-centre figures are a table of their own on screen, so the export
    // carries them too — they are what a dispatch actually draws on.
    for (const row of mmrfRows) {
      out.push({
        Level: "Centre", Name: `${row.code} — ${row.name}`, Opening: row.opening,
        Collected: row.collected, Dispatched: row.dispatched, Closing: row.closing,
      });
    }
    return out;
  }, [mmrfRows, streams, uncategorisedRow, dispatchRow, showCategories]);

  const exportColumns = [
    { key: "Level", header: "Level" },
    { key: "Name", header: "Name" },
    { key: "Opening", header: "Opening (kg)" },
    { key: "Collected", header: "Collected (kg)" },
    { key: "Dispatched", header: "Dispatched (kg)" },
    { key: "Closing", header: "Closing (kg)" },
  ];

  return (
    <>
      <PageHeader
        title="Stock"
        description="Opening, collected, dispatched and closing stock. Read-only — stock changes only through inward and dispatch entries, and is never mixed across source types."
        actions={
          <ExportMenu
            size="md"
            fileName={`Stock_${activeSource}`}
            title={`Stock report — ${SOURCE_TYPE_LABEL[activeSource]}`}
            meta={[`Period: ${from} to ${to}`, `Source type: ${SOURCE_TYPE_LABEL[activeSource]}`]}
            columns={exportColumns}
            rows={exportRows}
          />
        }
      />

      {!isAdmin && (
        <div style={{ marginBottom: 16 }}>
          <Banner tone="info">
            Showing only your assigned sources: {user?.sources?.join(", ") || "none"}.
          </Banner>
        </div>
      )}

      <Tabs
        tabs={sources.map((s) => ({ key: s, label: SOURCE_TYPE_LABEL[s] }))}
        active={activeSource}
        onChange={setActiveSource}
      />

      <div className="filterbar">
        <div className="field">
          <label className="field__label">From</label>
          <input type="date" className="input" value={from} onChange={(e) => setFrom(e.target.value)} />
        </div>
        <div className="field">
          <label className="field__label">To</label>
          <input type="date" className="input" value={to} onChange={(e) => setTo(e.target.value)} />
        </div>
        <div className="u-grow" />
        <button className="btn btn--secondary" onClick={reload} disabled={loading}>
          Refresh
        </button>
      </div>

      <Card
        title={`${SOURCE_TYPE_LABEL[activeSource]} stock`}
        subtitle={
          showCategories
            ? "Expand a stream to see its material groups and categories"
            : "Expand a category to see its sub-categories"
        }
        flush
      >
        {loading ? (
          <SkeletonRows rows={6} />
        ) : error ? (
          <ErrorState error={error} onRetry={reload} />
        ) : (
          <StockTable
            streams={streams}
            uncategorisedRow={uncategorisedRow}
            showCategories={showCategories}
            dispatchRow={dispatchRow}
          />
        )}
      </Card>

      {/*
        * What a dispatch actually draws on. MMRF stock is held per centre and
        * sent per centre, so the tree above — which is the categorisation of
        * what came in — cannot say how much is left at Khan Market. This can.
        */}
      {isMmrf && !loading && !error && (
        <div style={{ marginTop: 16 }}>
          <Card
            title="Per centre"
            subtitle="The totals a dispatch draws on — MMRF waste leaves a centre as a total, not by category"
            flush
          >
            <DataTable
              rows={mmrfRows}
              exportName={`Stock_MMRF_centres_${from}_to_${to}`}
              emptyText="No MMRF stock in this period"
              columns={[
                { key: "code", header: "Code", render: (r) => <span className="table__code">{r.code}</span> },
                { key: "name", header: "Centre" },
                { key: "opening", header: "Opening", align: "right", render: (r) => kg(r.opening) },
                { key: "collected", header: "Collected", align: "right", render: (r) => kg(r.collected) },
                { key: "dispatched", header: "Dispatched", align: "right", render: (r) => kg(r.dispatched) },
                { key: "closing", header: "Closing", align: "right", render: (r) => <b>{kg(r.closing)}</b> },
              ]}
            />
          </Card>
        </div>
      )}
    </>
  );
}
