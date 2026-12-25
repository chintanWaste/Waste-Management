import { useMemo, useState } from "react";
import { ExternalLink, Layers, Plus, Trash2 } from "lucide-react";
import Badge from "../../components/common/Badge";
import Button from "../../components/common/Button";
import Card from "../../components/common/Card";
import Modal from "../../components/common/Modal";
import DataTable from "../../components/common/DataTable";
import { SelectInput } from "../../components/common/Field";
import { Banner, EmptyState } from "../../components/common/States";
import { useAuth } from "../../context/AuthContext";
import { useToast } from "../../context/ToastContext";
import { useCategories } from "../../hooks/useCategories";
import { active } from "../../hooks/useSheets";
import { viewUrl } from "../../services/drive";
import {
  deleteVendorCertificate, setCertificateRequirement,
} from "../../services/certificateService";
import {
  certificateRows, certificatesWithRemaining, NOT_REQUIRED, REQUIRED,
  requirementsFromSettings, vendorDispatched,
} from "../../utils/certificates";
import { date, kg } from "../../utils/format";
import AddCertificateModal from "./AddCertificateModal";

/** Section 15.1 — vendor certificate tracking. */
export default function VendorCertificatesTab({ data, reload, loading, error }) {
  const { user } = useAuth();
  const toast = useToast();
  const { certificateGroups } = useCategories();

  const [vendorCode, setVendorCode] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [adding, setAdding] = useState(null);
  // The material group whose answer is being written, so that one dropdown is
  // held while the sheet catches up.
  const [answering, setAnswering] = useState("");
  /*
   * The answers given on this screen, by material group.
   *
   * A write is read back from a CSV endpoint that can go on serving the copy
   * it already has for a minute, so re-reading the Sheet straight after
   * saving can still answer with the old value — the dropdown then springs
   * back to what it was, and the answer looks like it cannot be changed.
   * What was chosen here wins until the Sheet agrees.
   */
  const [chosen, setChosen] = useState({});
  // The material group whose question is on screen, waiting for an answer.
  const [asking, setAsking] = useState(null);

  const vendorName = useMemo(
    () => Object.fromEntries(data.vendors.map((v) => [v.Vendor_Code, v.Vendor_Name])),
    [data.vendors]
  );

  const totals = useMemo(() => {
    if (!vendorCode) return null;
    return vendorDispatched({
      vendorCode, dispatch: data.dispatch, dispatchLines: data.dispatchLines, from, to,
    });
  }, [vendorCode, data.dispatch, data.dispatchLines, from, to]);

  const rows = useMemo(() => {
    if (!vendorCode) return [];
    return certificateRows({
      vendorCode,
      dispatch: data.dispatch,
      dispatchLines: data.dispatchLines,
      certificates: data.vendorCertificates,
      certificateGroups,
      requirements: [
        ...requirementsFromSettings(data.settings),
        // Last wins, so this screen's own answers sit on top of the Sheet's.
        ...Object.entries(chosen).map(([group, requirement]) => ({
          Vendor_Code: vendorCode, Material_Group: group, Requirement: requirement,
          Status: "Active",
        })),
      ],
      from, to,
    });
  }, [vendorCode, data, certificateGroups, chosen, from, to]);

  /**
   * Answer whether this vendor has to certify a material group.
   *
   * Asked once, on the row itself. Required carries straight on to the
   * certificate — the answer only matters because a certificate follows it.
   * Not required stops the group being chased: nothing is pending, and the
   * answer is listed with the certificates in its place.
   */
  const answer = async (row, requirement) => {
    setAnswering(row.group);
    try {
      await setCertificateRequirement({
        vendorCode, materialGroup: row.group, requirement, user,
      });
      setChosen((prev) => ({ ...prev, [row.group]: requirement }));
      setAsking(null);

      if (requirement === REQUIRED) {
        setAdding(row); // on to the certificate itself, PDF and all
      } else {
        toast.success(
          `${row.group} marked not required`,
          `${row.group} dispatched to ${vendorCode} is no longer pending certification.`
        );
      }
      reload();
    } catch (err) {
      toast.error("Could not save the answer", err.message);
    } finally {
      setAnswering("");
    }
  };

  /**
   * What has been received from the vendor, and what has been excused.
   *
   * A group answered "not required" produces no certificate ever, so the list
   * would otherwise stay empty with nothing to say why. The answer is listed
   * as a line of its own — in the table and in anything exported from it — so
   * the record of the decision sits with the certificates it stands in for.
   */
  const received = useMemo(() => {
    const all = certificatesWithRemaining(data.vendorCertificates, data.diversionCertificates);
    const certificates = vendorCode ? all.filter((c) => c.Vendor_Code === vendorCode) : all;

    const decisions = rows
      .filter((r) => !r.required)
      .map((r) => ({
        Certificate_Id: `NR-${vendorCode}-${r.group}`,
        Certificate_Number: "Not required",
        Certificate_Date: r.decidedOn || "",
        Vendor_Code: vendorCode,
        Material_Group: r.group,
        Certificate_File_Id: "",
        total: "", used: "", remaining: "",
        decision: true,
        decidedBy: r.decidedBy || "",
      }));

    return [...decisions, ...certificates];
  }, [data.vendorCertificates, data.diversionCertificates, rows, vendorCode]);

  const remove = async (certificate) => {
    if (!window.confirm(`Delete certificate ${certificate.Certificate_Number}?`)) return;
    try {
      await deleteVendorCertificate({ certificateId: certificate.Certificate_Id, user });
      toast.success(`Certificate ${certificate.Certificate_Number} deleted`);
      reload();
    } catch (err) {
      toast.error("Could not delete the certificate", err.message);
    }
  };

  return (
    <>
      <div className="filterbar">
        <SelectInput
          label="Vendor" value={vendorCode}
          onChange={(e) => { setVendorCode(e.target.value); setChosen({}); }}
          options={active(data.vendors).map((v) => ({
            value: v.Vendor_Code, label: `${v.Vendor_Code} — ${v.Vendor_Name}`,
          }))}
          placeholder="Choose a vendor…"
        />
        <div className="field">
          <label className="field__label">From</label>
          <input type="date" className="input" value={from} onChange={(e) => setFrom(e.target.value)} />
        </div>
        <div className="field">
          <label className="field__label">To</label>
          <input type="date" className="input" value={to} onChange={(e) => setTo(e.target.value)} />
        </div>
        <div className="u-grow" />
        <button className="btn btn--secondary" onClick={() => { setFrom(""); setTo(""); }}>
          All time
        </button>
      </div>

      {!vendorCode ? (
        <Card>
          <EmptyState
            title="Choose a Vendor"
            text="Pick a vendor to see what has been dispatched to them and what they have certified."
          />
        </Card>
      ) : (
        <>
          <div className="stats" style={{ marginBottom: 16 }}>
            <div className="stat stat--info">
              <div className="stat__label">Dispatched for certification</div>
              <div className="stat__value">{kg(totals.trackedTotal, 0)}</div>
              <div className="stat__split">
                <span>RRR on Wheels, BWG and Special collection only</span>
              </div>
            </div>
            <div className="stat">
              <div className="stat__label">MMRF dispatches</div>
              <div className="stat__value">{kg(totals.mmrfTotal, 0)}</div>
              <div className="stat__split"><span>Not tracked for certificates</span></div>
            </div>
            {Object.entries(totals.byStream).map(([stream, value]) => (
              <div className="stat" key={stream}>
                <div className="stat__label">{stream}</div>
                <div className="stat__value">{kg(value, 0)}</div>
              </div>
            ))}
          </div>

          <Card
            title="Certification by Material Group"
            subtitle="Only material groups that contain certificate-required categories, counting only those categories. Each one is asked for once: required, and the certificate follows; not required, and it is recorded as excused."
            flush
          >
            {rows.length === 0 ? (
              <EmptyState
                title="Nothing to Certify"
                text="No certificate-required waste has been dispatched to this vendor in this period."
              />
            ) : (
              <div className="tablewrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Material group</th>
                      <th>Certificate</th>
                      <th className="u-right">Dispatched (kg)</th>
                      <th className="u-right">Certified (kg)</th>
                      <th className="u-right">Pending (kg)</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row) => (
                      <tr key={row.group}>
                        <td><b>{row.group}</b></td>
                        <td>
                          {row.answered ? (
                            <Badge tone={row.required ? "info" : undefined}>
                              {row.requirement}
                            </Badge>
                          ) : (
                            <span className="u-small u-muted">Not answered</span>
                          )}
                        </td>
                        <td className="u-right u-mono">{kg(row.dispatched)}</td>
                        <td className="u-right u-mono">{row.required ? kg(row.certified) : "—"}</td>
                        <td className={`u-right u-mono ${row.pending > 0 ? "u-pending" : "u-done"}`}>
                          {row.required ? <b>{kg(row.pending)}</b> : "—"}
                        </td>
                        <td>
                          {!row.answered ? (
                            <Button
                              size="sm" variant="secondary"
                              disabled={Boolean(answering)}
                              onClick={() => setAsking(row)}
                            >
                              <Layers size={13} aria-hidden="true" />
                              {answering === row.group ? "Saving…" : "Certificate?"}
                            </Button>
                          ) : !row.required ? (
                            <span
                              className="u-small u-muted"
                              title={
                                row.decidedOn
                                  ? `Marked not required on ${date(row.decidedOn)}`
                                  : "No certificate is expected for this group"
                              }
                            >
                              No certificate needed
                            </span>
                          ) : row.pending > 0 ? (
                            <Button size="sm" variant="secondary" onClick={() => setAdding(row)}>
                              <Plus size={13} aria-hidden="true" />
                              Add certificate
                            </Button>
                          ) : (
                            <span className="u-small u-done">Fully certified</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </>
      )}

      <div style={{ marginTop: 16 }}>
        <Card
          title="Certificates Received"
          subtitle={vendorCode ? `From ${vendorCode}` : "From all vendors"}
          flush
        >
          <DataTable
            rows={received} loading={loading} error={error} onRetry={reload}
            exportName="Vendor_Certificates"
            emptyText="No certificates recorded, and no group excused from one"
            columns={[
              {
                key: "Certificate_Number", header: "Certificate No.",
                render: (r) =>
                  r.decision ? (
                    <Badge>Not required</Badge>
                  ) : (
                    <span className="table__code">{r.Certificate_Number}</span>
                  ),
              },
              {
                key: "Certificate_Date", header: "Date",
                render: (r) =>
                  r.Certificate_Date
                    ? date(r.Certificate_Date)
                    : <span className="u-muted">—</span>,
              },
              {
                key: "Vendor_Code", header: "Vendor",
                render: (r) => `${r.Vendor_Code} — ${vendorName[r.Vendor_Code] || "Unknown"}`,
              },
              { key: "Material_Group", header: "Material Group" },
              {
                key: "total", header: "Quantity", align: "right",
                render: (r) => (r.decision ? "—" : kg(r.total)),
              },
              {
                key: "used", header: "Used", align: "right",
                render: (r) => (r.decision ? "—" : kg(r.used)),
              },
              {
                key: "remaining", header: "Remaining", align: "right",
                render: (r) =>
                  r.decision ? "—" : (
                    <b className={r.remaining > 0 ? "" : "u-muted"}>{kg(r.remaining)}</b>
                  ),
              },
              {
                key: "Certificate_File_Id", header: "PDF", sortable: false,
                render: (r) =>
                  r.Certificate_File_Id ? (
                    <a href={viewUrl(r.Certificate_File_Id)} target="_blank" rel="noreferrer" className="u-row" style={{ gap: 4 }}>
                      View <ExternalLink size={12} aria-hidden="true" />
                    </a>
                  ) : "—",
              },
              {
                key: "actions", header: "", sortable: false,
                render: (r) =>
                  r.decision ? (
                    <span
                      className="u-small u-muted"
                      title={
                        r.decidedBy
                          ? `Answered by ${r.decidedBy}`
                          : "Set the group back to Required to add a certificate"
                      }
                    >
                      Excused
                    </span>
                  ) : r.used > 0 ? (
                    <span className="u-small u-muted" title="Used by a diversion certificate">Locked</span>
                  ) : (
                    <button className="btn btn--ghost btn--sm" onClick={() => remove(r)}>
                      <Trash2 size={13} aria-hidden="true" />
                    </button>
                  ),
              },
            ]}
          />
        </Card>
      </div>

      <Modal
        open={Boolean(asking)}
        title="Is a certificate required?"
        subtitle={
          asking ? `${asking.group} · ${vendorCode} — ${vendorName[vendorCode] || ""}` : ""
        }
        onClose={() => setAsking(null)}
      >
        <p className="u-small">
          {asking
            ? `${kg(asking.dispatched)} of ${asking.group} has been dispatched to this vendor. ` +
              "Does the vendor have to send a processing certificate for it?"
            : ""}
        </p>
        <Banner tone="info">
          Required opens the certificate straight away, to be filled in with its number,
          quantity and PDF. Not required records that none is expected and lists it with the
          certificates. The answer is given once.
        </Banner>
        <div className="formactions">
          <Button
            variant="secondary"
            disabled={Boolean(answering)}
            onClick={() => answer(asking, NOT_REQUIRED)}
          >
            Not required
          </Button>
          <Button disabled={Boolean(answering)} onClick={() => answer(asking, REQUIRED)}>
            <Plus size={14} aria-hidden="true" />
            {answering ? "Saving…" : "Required — add the certificate"}
          </Button>
        </div>
      </Modal>

      <AddCertificateModal
        open={Boolean(adding)}
        row={adding}
        vendorCode={vendorCode}
        vendorName={vendorName[vendorCode]}
        certificateGroups={certificateGroups}
        onClose={() => setAdding(null)}
        onSaved={() => { setAdding(null); reload(); }}
      />
    </>
  );
}
