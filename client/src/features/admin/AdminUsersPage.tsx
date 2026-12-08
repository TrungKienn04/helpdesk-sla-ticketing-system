import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";

import { createUser, listUsers, updateUser } from "../../api/endpoints/admin";
import { isIgnorable } from "../../api/errors";
import type { AccountStatus, AdminUser, Role } from "../../api/types";
import { codePointLength } from "../../lib/codepoints";
import { Modal } from "../../ui/Modal";
import { Banner, Field, Icon } from "../../ui/primitives";
import { AdminHeader, CONTROL, FilterBar, ListCard, PAGE_SIZE, PRIMARY_BTN, ROW_BTN, SECONDARY_BTN, SelectField, StatusBadge, TD, TH, describeWrite, useAdminList } from "./parts";

const ROLES: Role[] = ["CUSTOMER", "AGENT", "ADMIN"];
const ROLE_LABEL: Record<Role, string> = { CUSTOMER: "Customer", AGENT: "Agent", ADMIN: "Admin" };
type Dialog = { kind: "create" } | { kind: "edit"; user: AdminUser } | { kind: "deactivate"; user: AdminUser } | null;

function useInvalidateUsers() {
  const queryClient = useQueryClient();
  return () => {
    void queryClient.invalidateQueries({ queryKey: ["admin", "users"] });
    void queryClient.invalidateQueries({ queryKey: ["admin-users"] });
  };
}

// frame admin_users: GET/POST/PATCH /admin/users. Mật khẩu 12–128 ký tự Unicode, không cắt khoảng trắng, không có mật khẩu mặc định.
export function AdminUsersPage() {
  const [role, setRole] = useState<Role | "">("");
  const [status, setStatus] = useState<AccountStatus | "">("");
  const [page, setPage] = useState(1);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [notice, setNotice] = useState("");
  const params = { page, pageSize: PAGE_SIZE, ...(role ? { role } : {}), ...(status ? { status } : {}) };
  const query = useAdminList("users", params, (signal) => listUsers({ page, pageSize: PAGE_SIZE, ...(role ? { role } : {}), ...(status ? { status } : {}) }, signal));
  const filtered = !!role || !!status;
  const done = (text: string) => {
    setDialog(null);
    setNotice(text);
  };

  return (
    <div className="max-w-6xl w-full mx-auto flex flex-col gap-gutter-xl">
      <AdminHeader
        title="Users"
        action={
          <button type="button" onClick={() => setDialog({ kind: "create" })} className={PRIMARY_BTN}>
            <Icon name="person_add" className="text-[18px]" />
            <span>Create user</span>
          </button>
        }
      />
      {notice ? <Banner tone="success" role="status">{notice}</Banner> : null}
      <FilterBar label="Filter users">
        <select aria-label="Filter by role" value={role} onChange={(event) => { setRole(event.target.value as Role | ""); setPage(1); }} className={CONTROL}>
          <option value="">Role: All</option>
          {ROLES.map((value) => (
            <option key={value} value={value}>
              {ROLE_LABEL[value]}
            </option>
          ))}
        </select>
        <select aria-label="Filter by status" value={status} onChange={(event) => { setStatus(event.target.value as AccountStatus | ""); setPage(1); }} className={CONTROL}>
          <option value="">Status: All</option>
          <option value="ACTIVE">Active</option>
          <option value="INACTIVE">Inactive</option>
        </select>
        <button type="button" onClick={() => { setRole(""); setStatus(""); setPage(1); }} className={SECONDARY_BTN}>
          Clear filters
        </button>
      </FilterBar>
      <ListCard
        query={query}
        page={page}
        onPage={setPage}
        what="the users"
        tableLabel="Users table"
        minWidth="min-w-[720px]"
        empty={filtered ? "No users match the selected filters." : "No users yet."}
        head={
          <tr>
            {["Full name", "Email", "Role", "Status", "Actions"].map((name) => (
              <th key={name} scope="col" className={TH}>
                {name}
              </th>
            ))}
          </tr>
        }
        row={(user) => (
          <tr key={user.id} className="hover:bg-light-surface-subtle dark:hover:bg-dark-surface-hover">
            <td className={`${TD} font-semibold break-words`}>{user.fullName}</td>
            <td className={`${TD} break-all`}>{user.email}</td>
            <td className={TD}>{ROLE_LABEL[user.role]}</td>
            <td className={TD}>
              <StatusBadge value={user.status} />
            </td>
            <td className={TD}>
              <div className="flex flex-wrap gap-gutter-sm">
                <button type="button" onClick={() => setDialog({ kind: "edit", user })} aria-label={`Edit ${user.fullName}`} className={ROW_BTN}>
                  Edit
                </button>
                {user.status === "ACTIVE" ? (
                  <button type="button" onClick={() => setDialog({ kind: "deactivate", user })} aria-label={`Deactivate ${user.fullName}`} className={ROW_BTN}>
                    Deactivate
                  </button>
                ) : null}
              </div>
            </td>
          </tr>
        )}
      />
      {dialog?.kind === "create" || dialog?.kind === "edit" ? <UserForm user={dialog.kind === "edit" ? dialog.user : null} onClose={() => setDialog(null)} onDone={done} /> : null}
      {dialog?.kind === "deactivate" ? <DeactivateUser user={dialog.user} onClose={() => setDialog(null)} onDone={done} /> : null}
    </div>
  );
}

function UserForm({ user, onClose, onDone }: { user: AdminUser | null; onClose: () => void; onDone: (text: string) => void }) {
  const invalidate = useInvalidateUsers();
  const [fullName, setFullName] = useState(user?.fullName ?? "");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<Role>(user?.role ?? "CUSTOMER");
  const [status, setStatus] = useState<AccountStatus>(user?.status ?? "ACTIVE");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [general, setGeneral] = useState("");

  const save = useMutation({
    mutationFn: () => {
      const name = fullName.trim();
      if (!user) return createUser({ fullName: name, email: email.trim(), password, role });
      return updateUser(user.id, { ...(name !== user.fullName ? { fullName: name } : {}), ...(role !== user.role ? { role } : {}), ...(status !== user.status ? { status } : {}) });
    },
    onSuccess: (result) => {
      invalidate();
      onDone(user ? `Updated user ${result.data.fullName}.` : `Created user ${result.data.fullName}.`);
    },
    onError: (failure) => {
      if (isIgnorable(failure)) return;
      const info = describeWrite(failure, "The user", "A user with this email already exists.");
      setErrors(info.fields ? Object.fromEntries(["fullName", "email", "password", "role", "status"].flatMap((field) => { const message = info.fields!.fieldMessage(field); return message ? [[field, message]] : []; })) : {});
      setGeneral(info.text);
    },
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    if (save.isPending) return;
    const next: Record<string, string> = {};
    const name = fullName.trim();
    if (!name) next.fullName = "Enter the full name.";
    else if (codePointLength(name) > 150) next.fullName = "Full name must be 150 characters or fewer.";
    if (!user) {
      if (!email.trim()) next.email = "Enter an email address.";
      const length = codePointLength(password);
      if (length < 12 || length > 128) next.password = "Password must be 12 to 128 characters.";
    }
    setErrors(next);
    setGeneral("");
    if (Object.keys(next).length > 0) return;
    if (user && name === user.fullName && role === user.role && status === user.status) return onClose();
    save.mutate();
  }

  return (
    <Modal
      title={user ? "Edit user" : "Create user"}
      onClose={onClose}
      busy={save.isPending}
      footer={
        <>
          <button type="button" onClick={onClose} disabled={save.isPending} className={SECONDARY_BTN}>
            Cancel
          </button>
          <button type="submit" form="user-form" disabled={save.isPending} className={PRIMARY_BTN}>
            {save.isPending ? "Saving…" : user ? "Save changes" : "Create user"}
          </button>
        </>
      }
    >
      <form id="user-form" onSubmit={submit} noValidate className="flex flex-col gap-gutter-md">
        <Field id="user-name" label="Full name *" value={fullName} onChange={(event) => setFullName(event.target.value)} error={errors.fullName} autoComplete="off" />
        {!user ? <Field id="user-email" label="Email *" type="email" value={email} onChange={(event) => setEmail(event.target.value)} error={errors.email} autoComplete="off" /> : null}
        {!user ? <Field id="user-password" label="Password *" type="password" value={password} onChange={(event) => setPassword(event.target.value)} error={errors.password} hint="12 to 128 characters." autoComplete="new-password" placeholder="Enter initial password" /> : null}
        <SelectField label="Role" value={role} onChange={(event) => setRole(event.target.value as Role)} error={errors.role}>
          {ROLES.map((value) => (
            <option key={value} value={value}>
              {ROLE_LABEL[value]}
            </option>
          ))}
        </SelectField>
        {user ? (
          <SelectField label="Status" value={status} onChange={(event) => setStatus(event.target.value as AccountStatus)} error={errors.status}>
            <option value="ACTIVE">Active</option>
            <option value="INACTIVE">Inactive</option>
          </SelectField>
        ) : null}
        {general ? <Banner tone="danger" role="alert">{general}</Banner> : null}
      </form>
    </Modal>
  );
}

function DeactivateUser({ user, onClose, onDone }: { user: AdminUser; onClose: () => void; onDone: (text: string) => void }) {
  const invalidate = useInvalidateUsers();
  const [general, setGeneral] = useState("");
  const deactivate = useMutation({
    mutationFn: () => updateUser(user.id, { status: "INACTIVE" }),
    onSuccess: () => {
      invalidate();
      onDone(`Deactivated user ${user.fullName}.`);
    },
    onError: (failure) => {
      if (!isIgnorable(failure)) setGeneral(describeWrite(failure, "The change").text);
    },
  });
  return (
    <Modal
      title="Deactivate user"
      onClose={onClose}
      busy={deactivate.isPending}
      footer={
        <>
          <button type="button" onClick={onClose} disabled={deactivate.isPending} className={SECONDARY_BTN}>
            Cancel
          </button>
          <button type="button" onClick={() => !deactivate.isPending && deactivate.mutate()} disabled={deactivate.isPending} className={PRIMARY_BTN}>
            {deactivate.isPending ? "Deactivating…" : "Deactivate"}
          </button>
        </>
      }
    >
      <p className="font-body text-body-md">
        {user.fullName} will no longer be able to sign in. Their history stays.
      </p>
      {general ? <Banner tone="danger" role="alert">{general}</Banner> : null}
    </Modal>
  );
}
