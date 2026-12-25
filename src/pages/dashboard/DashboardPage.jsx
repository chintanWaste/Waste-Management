import { FileDown, Plug, RotateCw } from "lucide-react";
import { useState } from "react";
import PageHeader from "../../components/common/PageHeader";
import { Banner, ErrorState } from "../../components/common/States";
import AlertsPanel from "../../components/dashboard/AlertsPanel";
import CollectionTrendChart from "../../components/dashboard/CollectionTrendChart";
import DashboardFilters from "../../components/dashboard/DashboardFilters";
import SourceMixChart from "../../components/dashboard/SourceMixChart";
import SummaryCards from "../../components/dashboard/SummaryCards";
import TopBwgChart from "../../components/dashboard/TopBwgChart";
import WasteStreamChart from "../../components/dashboard/WasteStreamChart";
import { SETTING } from "../../config/appConfig";
import { isDriveConfigured } from "../../config/driveSchema";
import { useAuth } from "../../context/AuthContext";
import { useSettings } from "../../context/SettingsContext";
import { useToast } from "../../context/ToastContext";
import { useDashboardData } from "../../hooks/useDashboardData";
import { closeAlert } from "../../services/adminService";
import { exportPdf } from "../../utils/exporters";
import { periodLabel } from "../../utils/period";
import { summaryFigures, summaryMeta, summarySections } from "./summaryTables";

const INITIAL_FILTERS = {
  period: "this-month", area: "", source: "", stream: "", from: "", to: "",
};

/** Every figure here is derived from the Google Sheet — nothing is hard-coded. */
export default function DashboardPage() {
  const { user, isAdmin } = useAuth();
  const { text } = useSettings();
  const toast = useToast();
  const [filters, setFilters] = useState(INITIAL_FILTERS);
  const [downloading, setDownloading] = useState(false);

  const { summary, charts, alerts, range, loading, error, reload } =
    useDashboardData(filters);

  /**
   * The dashboard as a PDF, in the report layout of Annex D.
   *
   * It prints what is on screen at the time — the same figures, under the
   * same filters and period — as tables, since neither a tile nor a chart
   * travels into a PDF. Each chart's own figures follow the summary, so the
   * sheet behind the picture goes with it.
   */
  /** Only an alert held in the Alerts tab can be closed — see AlertsPanel. */
  const dismissAlert = async (alertId) => {
    try {
      await closeAlert({ alertId, user });
      toast.success("Alert closed");
      reload();
    } catch (err) {
      toast.error("Could not close the alert", err.message);
    }
  };

  const downloadSummary = async () => {
    setDownloading(true);
    try {
      await exportPdf({
        fileName: "Dashboard_Summary",
        title: "Dashboard Summary",
        subtitle: periodLabel(range),
        meta: summaryMeta({ range, filters }),
        orientation: "portrait",
        header: ["Figure", "Value", "Breakdown"],
        body: summaryFigures(summary),
        extraSections: summarySections({ summary, charts, alerts }),
        signatory: {
          name: text(SETTING.authorisedSignatoryName),
          designation: text(SETTING.authorisedSignatoryDesignation),
        },
      });
      toast.success("PDF downloaded", `Dashboard summary for ${periodLabel(range)}.`);
    } catch (err) {
      toast.error("Could not produce the PDF", err.message);
    } finally {
      setDownloading(false);
    }
  };

  if (!isDriveConfigured()) {
    return (
      <>
        <PageHeader title="Dashboard" />
        <Banner tone="warn" icon={Plug}>
          No Google Sheet is connected. Add <code>VITE_SHEET_ID</code> to{" "}
          <code>app/.env</code> and reload.
        </Banner>
      </>
    );
  }

  return (
    <>
      <PageHeader
        title={`Good day, ${user?.name?.split(" ")[0] || "there"}`}
        description={
          isAdmin
            ? `Collection, stock, dispatch and certificates · ${periodLabel(range)}`
            : `Your assigned sources: ${user?.sources?.join(", ") || "—"}`
        }
        actions={
          <>
            <button className="btn btn--secondary" onClick={reload} disabled={loading}>
              <RotateCw size={15} aria-hidden="true" />
              {loading ? "Refreshing…" : "Refresh"}
            </button>
            <button
              className="btn btn--secondary"
              onClick={downloadSummary}
              disabled={loading || downloading}
              title={loading ? "The figures are still loading" : "Download the dashboard as a PDF"}
            >
              <FileDown size={15} aria-hidden="true" />
              {downloading ? "Preparing…" : "Download summary PDF"}
            </button>
          </>
        }
      />

      {error && (
        <div style={{ marginBottom: 16 }}>
          <ErrorState error={error} onRetry={reload} />
        </div>
      )}

      <DashboardFilters
        value={filters}
        onChange={setFilters}
        allowedSources={isAdmin ? null : user?.sources}
      />

      <SummaryCards s={summary} loading={loading} />

      <div className="grid grid--2" style={{ marginTop: 16 }}>
        <CollectionTrendChart data={charts.trend} />
        <SourceMixChart data={charts.sourceMix} />
      </div>

      <div className="grid grid--2" style={{ marginTop: 16 }}>
        <WasteStreamChart data={charts.streams} />
        <AlertsPanel alerts={alerts} canClose={isAdmin} onClose={dismissAlert} />
      </div>

      <div style={{ marginTop: 16 }}>
        <TopBwgChart data={charts.topBwgs} />
      </div>
    </>
  );
}
