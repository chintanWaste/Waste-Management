import { useMemo } from "react";
import { SOURCE_TYPES } from "../../config/appConfig";
import PageHeader from "../../components/common/PageHeader";
import Tabs from "../../components/common/Tabs";
import { Banner } from "../../components/common/States";
import { useAuth } from "../../context/AuthContext";
import useStickyTab from "../../hooks/useStickyTab";
import BwgCharacterisationTab from "./BwgCharacterisationTab";
import BwgDailyTab from "./BwgDailyTab";
import GroupCategorisationTab from "./GroupCategorisationTab";
import MmrfInwardTab from "./MmrfInwardTab";
import RrrInwardTab from "./RrrInwardTab";
import SpecialCollectionTab from "./SpecialCollectionTab";
import { MMRF_SOURCE, RRR_SOURCE, SPECIAL_SOURCE } from "./inwardSources";

/**
 * Section 12 — inward entry.
 *
 * Every source type is two tabs: the entry, where the day's total is recorded,
 * and the categorisation, where that total is broken into waste categories
 * afterwards. BWG has worked that way from the start; MMRF, RRR on Wheels and
 * Special collection now read the same, so the order of work is the same
 * whichever source someone is on.
 *
 * BWG Categorisation records all three levels — stream, material group and the
 * individual category — because it is a sampling exercise. The other three
 * stop at the material group, which is as far as sorting goes at the gate.
 *
 * A Supervisor sees only the tabs of their assigned source types.
 *
 * The sources run in SOURCE_TYPES order, the same order they run in on Stock
 * and Dispatch, so a tab does not move when someone changes page. Sorting on
 * it rather than trusting the order written below keeps the three pages
 * together even if a tab is added here later.
 */
const ALL_TABS = [
  { key: "mmrf", label: "MMRF", source: "MMRF", Component: MmrfInwardTab },
  {
    key: "mmrfCategories", label: "MMRF Categorisation", source: "MMRF",
    Component: () => <GroupCategorisationTab source={MMRF_SOURCE} />,
  },
  { key: "rrr", label: "RRR on Wheels", source: "RRR", Component: RrrInwardTab },
  {
    key: "rrrCategories", label: "RRR Categorisation", source: "RRR",
    Component: () => <GroupCategorisationTab source={RRR_SOURCE} />,
  },
  { key: "bwg", label: "BWG daily", source: "BWG", Component: BwgDailyTab },
  { key: "characterisation", label: "BWG Categorisation", source: "BWG", Component: BwgCharacterisationTab },
  { key: "special", label: "Special collection", source: "SPECIAL", Component: SpecialCollectionTab },
  {
    key: "specialCategories", label: "Special Categorisation", source: "SPECIAL",
    Component: () => <GroupCategorisationTab source={SPECIAL_SOURCE} />,
  },
]
  // A stable sort, so each source keeps its entry tab before its
  // categorisation tab.
  .sort((a, b) => SOURCE_TYPES.indexOf(a.source) - SOURCE_TYPES.indexOf(b.source));

export default function InwardPage() {
  const { canUseSource } = useAuth();

  const tabs = useMemo(() => ALL_TABS.filter((t) => canUseSource(t.source)), [canUseSource]);
  const [activeKey, setActiveKey] = useStickyTab("inward", tabs.map((t) => t.key));

  const current = tabs.find((t) => t.key === activeKey) || tabs[0];

  return (
    <>
      <PageHeader
        title="Inward Entry"
        description="Record waste collected from each source. Collection dates can never be in the future."
      />

      {tabs.length === 0 ? (
        <Banner tone="warn">
          You have no source types assigned, so there is nothing to record here.
          Ask a Super Admin to assign your sources.
        </Banner>
      ) : (
        <>
          <Tabs
            tabs={tabs.map((t) => ({ key: t.key, label: t.label }))}
            active={current.key}
            onChange={setActiveKey}
          />
          <current.Component />
        </>
      )}
    </>
  );
}
