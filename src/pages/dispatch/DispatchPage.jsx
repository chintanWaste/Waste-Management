import { useMemo } from "react";
import PageHeader from "../../components/common/PageHeader";
import Tabs from "../../components/common/Tabs";
import { Banner } from "../../components/common/States";
import { SOURCE_TYPE_LABEL } from "../../config/appConfig";
import { useAuth } from "../../context/AuthContext";
import { useSheets } from "../../hooks/useSheets";
import useStickyTab from "../../hooks/useStickyTab";
import CategoryDispatchTab from "./CategoryDispatchTab";

/**
 * Section 14 — dispatch.
 * Four tabs, each drawing only on its own source type's stock.
 *
 * All four work the same way now. MMRF used to have a tab of its own, asking
 * how much was leaving each centre, because a centre's total was all its
 * stock amounted to. It is categorised like the rest since — per area and
 * date — so it is dispatched by material group like the rest, and a dispatch
 * is no longer tied to one centre.
 */
const SOURCES = ["MMRF", "SPECIAL", "RRR", "BWG"];

export default function DispatchPage() {
  const { canUseSource, isAdmin, user } = useAuth();

  const { data, loading, error, reload } = useSheets([
    "vendors", "mmrfs", "inwardMmrf",
    "entryCategories", "dispatch", "dispatchLines",
  ]);

  const sources = useMemo(() => SOURCES.filter((s) => canUseSource(s)), [canUseSource]);

  const [current, setActiveSource] = useStickyTab("dispatch", sources, sources[0] || "MMRF");

  return (
    <>
      <PageHeader
        title="Dispatch"
        description="Send waste to a vendor. Available stock is everything categorised up to and including the dispatch date, minus dispatches already made — stock can never go negative."
      />

      {!isAdmin && (
        <div style={{ marginBottom: 16 }}>
          <Banner tone="info">
            Showing only your assigned sources: {user?.sources?.join(", ") || "none"}.
          </Banner>
        </div>
      )}

      {sources.length === 0 ? (
        <Banner tone="warn">
          You have no source types assigned, so there is nothing to dispatch here.
          Ask a Super Admin to assign your sources.
        </Banner>
      ) : (
        <>
          <Tabs
            tabs={sources.map((s) => ({ key: s, label: SOURCE_TYPE_LABEL[s] }))}
            active={current}
            onChange={setActiveSource}
          />

          <CategoryDispatchTab
            key={current}
            sourceType={current}
            label={SOURCE_TYPE_LABEL[current]}
            data={data}
            reload={reload}
            loading={loading}
            error={error}
          />
        </>
      )}
    </>
  );
}
