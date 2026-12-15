import { useState } from "react";
import { KeyRound, Pencil, Plus, Power, ShieldCheck } from "lucide-react";
import Badge from "../../components/common/Badge";
import Button from "../../components/common/Button";
import Card from "../../components/common/Card";
import ConfirmDialog from "../../components/common/ConfirmDialog";
import DataTable from "../../components/common/DataTable";
import { SelectInput, TextInput } from "../../components/common/Field";
import Modal from "../../components/common/Modal";
import PageHeader from "../../components/common/PageHeader";
import { Banner } from "../../components/common/States";
import { ROLES, SETTING, SOURCE_TYPE_LABEL, roleReaches } from "../../config/appConfig";
import { USERS } from "../../config/driveSchema";
import { useAuth } from "../../context/AuthContext";
import { useSettings } from "../../context/SettingsContext";
import { useToast } from "../../context/ToastContext";
import { useForm } from "../../hooks/useForm";
import { useSheetData } from "../../hooks/useSheetData";
import {
  createUser, generatePassword, resetUserPassword, setUserStatus, updateUser,
} from "../../services/adminService";
import * as r from "../../utils/fieldRules";
import { dateTime } from "../../utils/format";

/** Each role a shade of its own, so the three are told apart at a glance. */
const ROLE_TONE = {
  [ROLES.SUPER_ADMIN]: "info",
  [ROLES.ADMIN]: "ok",
  [ROLES.SUPERVISOR]: "muted",
};

const EMPTY = {
  Full_Name: "", Username: "", Role: "", Phone: "", Email: "",
  Assigned_Source_Types: [], Assigned_Areas: [],
};

/** A multi-select rendered as tick boxes, which is easier than a native one. */
function CheckGroup({ label, options, value, onChange, hint, required }) {
  const toggle = (option) =>
    onChange(value.includes(option) ? value.filter((v) => v !== option) : [...value, option]);

  return (
    <div className="field">
      <label className="field__label">
        {label}
        {required && <span className="req">*</span>}
      </label>
      <div className="checkgroup">
        {options.map((option) => (
          <label key={option.value ?? option} className="checkline">
            <input
              type="checkbox"
              checked={value.includes(option.value ?? option)}
              onChange={() => toggle(option.value ?? option)}
            />
            {option.label ?? option}
          </label>
        ))}
      </div>
      {hint && <span className="field__hint">{hint}</span>}
    </div>
  );
}

/**
 * Change a user's details and what they may work on.
 *
 * Username is not editable: it identifies the account in the audit log.
 *
 * The password can be set here as well as by a reset, for the common case of
 * a user who has forgotten theirs and is standing at the desk. Left blank it
 * is not touched at all.
 */
function EditUserForm({ row, sourceOptions, areaOptions, onSaved, onCancel }) {
  const { user } = useAuth();
  const toast = useToast();

  const split = (value) =>
    String(value || "").split(/[|,]/).map((s) => s.trim()).filter(Boolean);

  const form = useForm({
    initialValues: {
      Full_Name: row?.Full_Name || "",
      Role: row?.Role || "",
      Phone: row?.Phone || "",
      Email: row?.Email || "",
      Assigned_Source_Types: split(row?.Assigned_Source_Types),
      Assigned_Areas: split(row?.Assigned_Areas),
      Password: "",
    },
    rules: {
      Full_Name: r.displayName("Full Name"),
      // Optional: an empty box leaves the current password in place.
      Password: (value) => {
        const text = String(value ?? "").trim();
        if (!text) return "";
        if (text.length < 8) return "A password must be at least 8 characters";
        if (/\s/.test(text)) return "A password cannot contain spaces";
        return "";
      },
      Role: r.choice("Role", Object.values(ROLES)),
      Phone: r.phone("Phone Number", { required: false }),
      Email: r.email("Email Address", { required: false }),
      Assigned_Source_Types: (value, all) =>
        all.Role === ROLES.SUPERVISOR && !value.length
          ? "Assign at least one source type, or this Supervisor sees nothing"
          : "",
      Assigned_Areas: () => "",
    },
    onSubmit: async (values) => {
      const { password } = await updateUser({ userId: row.User_Id, values, user });
      toast.success(
        `${values.Full_Name} updated`,
        password
          ? "Their new password is shown so you can pass it on."
          : "Their access takes effect at their next sign-in."
      );
      // The password is handed back so it can be shown once, as a reset does.
      onSaved?.(password ? { username: row.Username, password } : null);
    },
  });

  const { field, values, setValue, isValid, submitting, submitError } = form;
  const isSupervisor = values.Role === ROLES.SUPERVISOR;

  return (
    <form onSubmit={form.handleSubmit} noValidate>
      {submitError && (
        <div style={{ marginBottom: 16 }}><Banner tone="danger">{submitError}</Banner></div>
      )}

      <div className="formgrid">
        <TextInput label="User ID" value={row?.User_Id || ""} disabled />
        <TextInput label="Username" value={row?.Username || ""} disabled hint="A username never changes" />
        <TextInput label="Full Name" required {...field("Full_Name")} />
        <SelectInput label="Role" required options={Object.values(ROLES)} {...field("Role")} />
        <TextInput label="Phone" hint="Optional" {...field("Phone")} />
        <TextInput label="Email" type="email" hint="Optional" {...field("Email")} />
      </div>

      <div className="formsection">
        <div className="formsection__title">Password</div>
        <div className="formgrid">
          <TextInput
            label="New password"
            type="text"
            placeholder="Leave blank to keep the current one"
            hint="At least 8 characters. The user has to change it at their next sign-in."
            {...field("Password")}
          />
          <div className="field">
            <label className="field__label">&nbsp;</label>
            <Button
              type="button"
              variant="secondary"
              onClick={() => setValue("Password", generatePassword())}
            >
              <KeyRound size={14} aria-hidden="true" />
              Generate a password
            </Button>
          </div>
        </div>
      </div>

      {isSupervisor && (
        <div className="formsection">
          <div className="formsection__title">What This Supervisor May Work On</div>
          <div className="formgrid">
            <CheckGroup
              label="Assigned Source Types" required
              options={sourceOptions}
              value={values.Assigned_Source_Types}
              onChange={(next) => setValue("Assigned_Source_Types", next)}
              hint="Inward entry, stock, dispatch, dashboard and reports are limited to these"
            />
            <CheckGroup
              label="Assigned Areas"
              options={areaOptions}
              value={values.Assigned_Areas}
              onChange={(next) => setValue("Assigned_Areas", next)}
              hint="Leave all unticked for every area"
            />
          </div>
        </div>
      )}

      <div className="formactions">
        <Button type="button" variant="secondary" onClick={onCancel} disabled={submitting}>
          Cancel
        </Button>
        <Button type="submit" disabled={!isValid || submitting}>
          {submitting ? "Saving…" : "Save changes"}
        </Button>
      </div>
    </form>
  );
}

/** Section 17.1 — users. */
export default function UsersPage() {
  const { user } = useAuth();
  const { list } = useSettings();
  const toast = useToast();
  const { rows, loading, error, reload } = useSheetData(USERS.tab);

  const [open, setOpen] = useState(false);
  const [credentials, setCredentials] = useState(null);
  const [editing, setEditing] = useState(null);
  const [resetting, setResetting] = useState(null);   // the user awaiting a reset
  const [resettingBusy, setResettingBusy] = useState(false);

  const sourceOptions = list(SETTING.sourceTypes).map((key) => ({
    value: key, label: SOURCE_TYPE_LABEL[key] || key,
  }));

  const form = useForm({
    initialValues: EMPTY,
    rules: {
      Full_Name: r.displayName("Full Name"),
      Username: (value) => {
        const text = String(value ?? "").trim();
        if (!text) return "Username is required";
        if (/\s/.test(text)) return "Username cannot contain spaces";
        if (text.length < 3) return "Username must be at least 3 characters";
        if (!/^[a-zA-Z0-9._-]+$/.test(text)) {
          return "Username may use letters, digits and . _ - only";
        }
        return "";
      },
      Role: r.choice("Role", Object.values(ROLES)),
      Assigned_Source_Types: (value, all) =>
        all.Role === ROLES.SUPERVISOR && !value.length
          ? "Assign at least one source type to a Supervisor"
          : "",
      Assigned_Areas: () => "",
      Phone: r.phone("Phone Number", { required: false }),
      Email: r.email("Email Address", { required: false }),
    },
    onSubmit: async (values, { reset }) => {
      const { id, password } = await createUser({ values, user });
      reset();
      setOpen(false);
      setCredentials({ id, username: values.Username, password });
      reload();
    },
  });

  const { field, values, setValue, isValid, submitting, submitError } = form;
  const isSupervisor = values.Role === ROLES.SUPERVISOR;

  const toggleStatus = async (row) => {
    const next = String(row.Status).toLowerCase() === "active" ? "Inactive" : "Active";
    try {
      await setUserStatus({ userId: row.User_Id, status: next });
      toast.success(`${row.Full_Name} is now ${next.toLowerCase()}`);
      reload();
    } catch (err) {
      toast.error("Could not change the status", err.message);
    }
  };

  /**
   * Resetting is confirmed in the app's own dialog rather than the browser's.
   * A native confirm() cannot say what the reset will do, is styled by the
   * browser, and blocks the whole page while it is up.
   */
  const resetPassword = async () => {
    const row = resetting;
    if (!row) return;

    setResettingBusy(true);
    try {
      const password = await resetUserPassword({ userId: row.User_Id });
      setResetting(null);
      setCredentials({ id: row.User_Id, username: row.Username, password, reset: true });
      reload();
    } catch (err) {
      toast.error("Could not reset the password", err.message);
    } finally {
      setResettingBusy(false);
    }
  };

  return (
    <>
      <PageHeader
        title="Users"
        description="Super Admins see everything. A Supervisor works only on the source types — and optionally the areas — assigned to them."
        actions={
          <Button onClick={() => setOpen(true)}>
            <Plus size={15} aria-hidden="true" />
            Create user
          </Button>
        }
      />

      <Card title="User List" flush>
        <DataTable
          rows={rows} loading={loading} error={error} onRetry={reload}
          exportName="Users" emptyText="No users yet"
          columns={[
            { key: "User_Id", header: "ID", render: (u) => <span className="table__code">{u.User_Id}</span> },
            { key: "Full_Name", header: "Full Name" },
            { key: "Username", header: "Username" },
            {
              key: "Role", header: "Role",
              render: (u) => <Badge tone={ROLE_TONE[u.Role] || "muted"}>{u.Role}</Badge>,
            },
            {
              // Only a Supervisor is limited to particular sources; the two
              // admin roles work across all of them, so listing columns from
              // their row would misread a leftover assignment as a limit.
              key: "Assigned_Source_Types", header: "Assigned Sources",
              render: (u) =>
                roleReaches(u.Role, ROLES.ADMIN)
                  ? <span className="u-muted">All</span>
                  : (u.Assigned_Source_Types || "—").split("|").join(", "),
            },
            {
              key: "Assigned_Areas", header: "Areas",
              render: (u) => (u.Assigned_Areas ? u.Assigned_Areas.split("|").join(", ") : "All"),
            },
            { key: "Status", header: "Status", render: (u) => <Badge>{u.Status || "Active"}</Badge> },
            {
              key: "Last_Login", header: "Last Login",
              render: (u) => (u.Last_Login ? dateTime(u.Last_Login) : "Never"),
            },
            {
              key: "actions", header: "", sortable: false,
              render: (u) => (
                <div className="u-row" style={{ gap: 4 }}>
                  <button className="btn btn--ghost btn--sm" onClick={() => setEditing(u)}>
                    <Pencil size={13} aria-hidden="true" />
                    Edit
                  </button>
                  <button className="btn btn--ghost btn--sm" onClick={() => toggleStatus(u)}>
                    <Power size={13} aria-hidden="true" />
                    {String(u.Status).toLowerCase() === "active" ? "Deactivate" : "Activate"}
                  </button>
                  <button className="btn btn--ghost btn--sm" onClick={() => setResetting(u)}>
                    <KeyRound size={13} aria-hidden="true" />
                    Reset
                  </button>
                </div>
              ),
            },
          ]}
        />
      </Card>

      <Modal
        open={open}
        title="Create User"
        subtitle="A password is generated and shown once"
        size="md"
        onClose={() => { form.reset(); setOpen(false); }}
      >
        <form onSubmit={form.handleSubmit} noValidate>
          {submitError && (
            <div style={{ marginBottom: 16 }}><Banner tone="danger">{submitError}</Banner></div>
          )}

          <div className="formgrid">
            <TextInput label="Full Name" required {...field("Full_Name")} />
            <TextInput
              label="Username" required hint="No spaces, must be unique"
              {...field("Username")}
            />
            <SelectInput label="Role" required options={Object.values(ROLES)} {...field("Role")} />
            <TextInput label="Phone" hint="Optional" {...field("Phone")} />
            <TextInput label="Email" type="email" hint="Optional" {...field("Email")} />
          </div>

          {isSupervisor && (
            <div className="formsection">
              <div className="formsection__title">What This Supervisor May Work On</div>
              <div className="formgrid">
                <CheckGroup
                  label="Assigned Source Types" required
                  options={sourceOptions}
                  value={values.Assigned_Source_Types}
                  onChange={(next) => setValue("Assigned_Source_Types", next)}
                  hint="Inward entry, stock, dispatch, dashboard and reports are limited to these"
                />
                <CheckGroup
                  label="Assigned Areas"
                  options={list(SETTING.areas)}
                  value={values.Assigned_Areas}
                  onChange={(next) => setValue("Assigned_Areas", next)}
                  hint="Leave all unticked for every area"
                />
              </div>
            </div>
          )}

          <div className="formactions">
            <Button type="button" variant="secondary" onClick={() => { form.reset(); setOpen(false); }}>
              Cancel
            </Button>
            <Button type="submit" disabled={!isValid || submitting}>
              {submitting ? "Creating…" : "Create user"}
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(editing)}
        title={`Edit ${editing?.Full_Name || "user"}`}
        subtitle="A Supervisor sees nothing in Inward, Stock or Dispatch until source types are assigned"
        size="md"
        onClose={() => setEditing(null)}
      >
        {/* Keyed so switching rows rebuilds the form with that user's values. */}
        <EditUserForm
          key={editing?.User_Id}
          row={editing}
          sourceOptions={sourceOptions}
          areaOptions={list(SETTING.areas)}
          onSaved={(issued) => {
            setEditing(null);
            reload();
            // Shown once, in the same panel a reset uses.
            if (issued) setCredentials({ ...issued, reset: true });
          }}
          onCancel={() => setEditing(null)}
        />
      </Modal>

      <ConfirmDialog
        open={Boolean(resetting)}
        title="Reset this password?"
        subtitle={resetting ? `${resetting.Full_Name} — ${resetting.Username}` : ""}
        message={
          resetting
            ? `A new password is generated for ${resetting.Full_Name}. Their current ` +
              "password stops working immediately."
            : ""
        }
        note="The new password is shown once, straight after this, so you can pass it on. They must change it at their next sign-in."
        confirmLabel="Reset password"
        tone="danger"
        busy={resettingBusy}
        busyText="Resetting…"
        onConfirm={resetPassword}
        onCancel={() => setResetting(null)}
      />

      <Modal
        open={Boolean(credentials)}
        title={credentials?.reset ? "Password Reset" : "User Created"}
        subtitle="This password is shown once — copy it now"
        size="sm"
        onClose={() => setCredentials(null)}
      >
        <Banner tone="warn">
          <ShieldCheck size={0} />
          Write this down or send it to the user securely. It cannot be shown again,
          and they must change it at first login.
        </Banner>

        <div className="credentials">
          <div>
            <span className="u-small u-muted">Username</span>
            <code>{credentials?.username}</code>
          </div>
          <div>
            <span className="u-small u-muted">Password</span>
            <code>{credentials?.password}</code>
          </div>
        </div>

        <div className="formactions">
          <Button
            variant="secondary"
            onClick={() => {
              navigator.clipboard?.writeText(
                `Username: ${credentials.username}\nPassword: ${credentials.password}`
              );
              toast.success("Copied to the clipboard");
            }}
          >
            Copy
          </Button>
          <Button onClick={() => setCredentials(null)}>Done</Button>
        </div>
      </Modal>
    </>
  );
}
