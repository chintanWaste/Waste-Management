import { useCallback, useEffect, useMemo, useState } from "react";
import { TABS, isDriveConfigured } from "../config/driveSchema";
import { useSettings } from "../context/SettingsContext";
import { readTab } from "../services/sheetsApi";
import { deriveAlerts } from "../utils/alerts";
import { NOT_REQUIRED, requirementsFromSettings } from "../utils/certificates";
import * as m from "../utils/metrics";
import { resolvePeriod } from "../utils/period";

/** Every tab the dashboard needs, by its key in TABS. */
const NEEDED = [
  "bwgs", "vendors", "mmrfs", "vehicles", "drivers",
  "inwardMmrf", "inwardRrr", "inwardBwg", "inwardSpecial",
  "entryCategories", "bwgCharacterisation", "dispatch", "dispatchLines",
  "vendorCertificates", "alerts",
];

const EMPTY = Object.fromEntries(NEEDED.map((k) => [k, []]));

/**
 * Loads the tabs the dashboard reads and derives every figure on screen.
 * Nothing is hard-coded: an empty Sheet produces nulls, which render as "—".
 */
export function useDashboardData(filters) {
  const { number, rows: settings } = useSettings();
  const [sheets, setSheets] = useState(EMPTY);
  const [loading, setLoading] = useState(isDriveConfigured());
  const [error, setError] = useState("");

  const load = useCallback(async (force = false) => {
    if (!isDriveConfigured()) {
      setLoading(false);
      setError("No Google Sheet is connected. Set VITE_SHEET_ID in app/.env.");
      return;
    }

    setLoading(true);
    setError("");
    try {
      const results = await Promise.all(
        NEEDED.map((key) => readTab(TABS[key].tab, { force }).catch(() => []))
      );
      setSheets(Object.fromEntries(NEEDED.map((key, i) => [key, results[i]])));
    } catch (err) {
      setError(err.message);
      setSheets(EMPTY);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(false); }, [load]);

  /** The days allowed before something counts as overdue (section 17.4). */
  const thresholds = useMemo(
    () => ({
      documentExpiryWarnDays: number("documentExpiryWarnDays", 30),
      categorisationPendingDays: number("categorisationPendingDays", 3),
      characterisationPendingDays: number("characterisationPendingDays", 2),
      certificatePendingDays: number("certificatePendingDays", 30),
    }),
    [number]
  );

  /*
   * Vendor and material group pairs that have been answered "not required",
   * so nothing is chased for them. The answers live in the Settings tab,
   * which is already loaded for every screen.
   */
  const excusedGroups = useMemo(
    () =>
      requirementsFromSettings(settings)
        .filter((r) => r.Requirement === NOT_REQUIRED)
        .map((r) => `${r.Vendor_Code}|${r.Material_Group}`),
    [settings]
  );

  const metrics = useMemo(() => {
    const range = resolvePeriod(filters);

    // Every filter on the bar belongs in here. `source` and `stream` were
    // once left out, which silently made those two dropdowns do nothing.
    const scope = {
      range,
      area: filters.area,
      sourceType: filters.source,
      stream: filters.stream,
    };

    // Stock is a balance, not a flow: it is everything up to the end of the
    // period, not everything inside it. Without this, picking a month before
    // any collection left the stock card showing the whole running total.
    const asAt = { from: new Date(0), to: range.to };

    const bySource = m.collectedBySource(sheets, scope);
    const collected = m.totalCollected(bySource);
    const dispatched = m.dispatchTotals(sheets, scope);
    const stock = m.currentStock(sheets, { ...scope, range: asAt });

    /*
     * The registers are counted as they stood at the end of the period, so
     * they answer the period like everything else on the screen: a BWG or
     * vendor onboarded this month is not in last month's count. The
     * onboarding date alone decides that; a register that keeps no onboarding
     * date — MMRFs, vehicles, drivers — is counted throughout, rather than
     * being judged on the day its row happened to be typed in. See
     * existingBy.
     */
    const asOf = (rows) => m.existingBy(rows, range);
    const bwgs = asOf(m.inArea(sheets.bwgs, filters.area));
    const mmrfs = asOf(m.inArea(sheets.mmrfs, filters.area));
    const vendors = asOf(sheets.vendors);
    const vehicles = asOf(sheets.vehicles);
    const drivers = asOf(sheets.drivers);

    return {
      range,
      summary: {
        bwgs: { total: m.countActive(bwgs), byArea: m.countBy(bwgs, "Area") },
        vendors: { total: m.countActive(vendors), byType: m.countBy(vendors, "Vendor_Type") },
        mmrfs: { total: m.countActive(mmrfs), byArea: m.countBy(mmrfs, "Area") },
        fleet: { vehicles: m.countActive(vehicles), drivers: m.countActive(drivers) },
        collected,
        collectedBySource: bySource,
        bwgByArea: m.bwgByArea(sheets.inwardBwg, scope),
        dispatched: dispatched.total,
        dispatchByPurpose: dispatched.byPurpose,
        stock: stock.total,
        stockBySource: stock.bySource,
        diversion: m.diversionRate(dispatched.diverted, collected),
        certificatesPending: m.certificatesPending(
          sheets.dispatchLines, sheets.dispatch, sheets.vendorCertificates, scope
        ),
      },
      charts: {
        trend: m.collectionTrend(sheets, scope),
        sourceMix: m.sourceMix(bySource),
        streams: m.streamsByMonth(sheets, scope),
        topBwgs: m.topBwgs(sheets, scope),
      },
      /*
       * Worked out from the records, not read from a tab of alerts somebody
       * would have had to write. Alerts answer "now", so they are not held
       * to the chosen period — see utils/alerts.js.
       */
      alerts: deriveAlerts({
        sheets, thresholds, area: filters.area, excusedGroups,
      }),
    };
  }, [sheets, filters, thresholds, excusedGroups]);

  return { ...metrics, loading, error, reload: () => load(true) };
}
