import { useState } from "react";
import Button from "../../components/common/Button";
import FileUpload from "../../components/common/FileUpload";
import { TextInput } from "../../components/common/Field";
import Modal from "../../components/common/Modal";
import { Banner } from "../../components/common/States";
import { SETTING } from "../../config/appConfig";
import { useAuth } from "../../context/AuthContext";
import { useSettings } from "../../context/SettingsContext";
import { useToast } from "../../context/ToastContext";
import { viewUrl } from "../../services/drive";
import { updateVendorCertificate } from "../../services/certificateService";
import { kg, today } from "../../utils/format";

/**
 * Section 15.1 — correct a certificate already recorded.
 *
 * The PDF is optional here, unlike recording one: the certificate already has
 * a file, and most corrections are to the number, the date or the quantity.
 * Choosing a file replaces it; leaving it empty keeps the one on the record.
 *
 * The parent gives this a key of the certificate's id, so each certificate
 * opens its own copy of the form rather than one form being refilled.
 *
 * `maxQuantity` is what this certificate may be raised to — the group's
 * pending kg plus its own, which it already accounts for. It is only known
 * when a vendor is chosen on the screen behind; without it the figure is left
 * to the service, which checks it against the Sheet either way.
 */
export default function EditCertificateModal({
  open, certificate, vendorName, maxQuantity, certificateGroups, onClose, onSaved,
}) {
  const { user } = useAuth();
  const { number } = useSettings();
  const toast = useToast();

  const [values, setValues] = useState({
    Certificate_Number: certificate?.Certificate_Number || "",
    Certificate_Date: String(certificate?.Certificate_Date || "").slice(0, 10),
    Quantity_Certified_Kg: String(
      certificate?.total ?? certificate?.Quantity_Certified_Kg ?? ""
    ),
  });
  const [file, setFile] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const set = (key) => (e) => setValues((v) => ({ ...v, [key]: e.target.value }));

  const used = Number(certificate?.used || 0);
  const quantity = Number(values.Quantity_Certified_Kg);
  const belowUsed = quantity > 0 && quantity < used - 0.005;
  const overPending =
    maxQuantity != null && quantity > 0 && quantity > maxQuantity + 0.005;
  const futureDate = values.Certificate_Date > today();

  const ready =
    values.Certificate_Number.trim() &&
    values.Certificate_Date && !futureDate &&
    quantity > 0 && !belowUsed && !overPending;

  const close = () => { setError(""); onClose(); };

  const submit = async (event) => {
    event.preventDefault();
    setSaving(true);
    setError("");
    try {
      await updateVendorCertificate({
        certificateId: certificate.Certificate_Id,
        values, file, certificateGroups, user,
      });
      toast.success(
        `Certificate ${values.Certificate_Number} updated`,
        `${kg(quantity)} of ${certificate.Material_Group} certified by ${certificate.Vendor_Code}.`
      );
      onSaved();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  if (!certificate) return null;

  return (
    <Modal
      open={open}
      title={`Edit Certificate ${certificate.Certificate_Number || ""}`}
      subtitle={`${certificate.Material_Group} · ${certificate.Vendor_Code} — ${vendorName || ""}`}
      size="md"
      onClose={close}
      busy={saving}
    >
      <form onSubmit={submit} noValidate>
        {error && (
          <div style={{ marginBottom: 16 }}><Banner tone="danger">{error}</Banner></div>
        )}

        <div className="certsummary">
          <div>
            <span className="u-small u-muted">Certified</span>
            <b>{kg(certificate.total)}</b>
          </div>
          <div>
            <span className="u-small u-muted">Used by diversion</span>
            <b>{kg(used)}</b>
          </div>
          <div>
            <span className="u-small u-muted">Remaining</span>
            <b>{kg(certificate.remaining)}</b>
          </div>
        </div>

        <div className="formgrid" style={{ marginTop: 16 }}>
          <TextInput
            label="Certificate Number" required
            hint="Must be unique for this vendor"
            value={values.Certificate_Number} onChange={set("Certificate_Number")}
          />
          <TextInput
            label="Certificate Date" required type="date" max={today()}
            error={futureDate ? "The date cannot be in the future" : ""}
            value={values.Certificate_Date} onChange={set("Certificate_Date")}
          />
          <TextInput
            label="Quantity Certified (kg)" required inputMode="decimal"
            error={
              belowUsed
                ? `Cannot go below the ${kg(used)} already issued as diversion certificates`
                : overPending
                  ? `Cannot exceed ${kg(maxQuantity)} for this material group`
                  : ""
            }
            hint={maxQuantity != null ? `Up to ${kg(maxQuantity)}` : ""}
            value={values.Quantity_Certified_Kg} onChange={set("Quantity_Certified_Kg")}
          />
        </div>

        <div className="formsection">
          <FileUpload
            label="Replace the Certificate PDF"
            maxMb={number(SETTING.maxUploadMb, 5)}
            helpText="Leave this empty to keep the PDF already on the certificate."
            existingUrl={certificate.Certificate_File_Id ? viewUrl(certificate.Certificate_File_Id) : ""}
            existingLabel="Certificate already on record"
            value={file} onChange={setFile}
          />
        </div>

        <div className="formactions">
          <Button type="button" variant="secondary" onClick={close} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" disabled={!ready || saving}>
            {saving ? "Saving…" : "Save changes"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
