import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";

import { createSupportPolicy, listSupportPolicies, updateSupportPolicy } from "../../api/endpoints/admin";
import { isIgnorable } from "../../api/errors";
import type { AccountStatus, SupportPolicy } from "../../api/types";
import { codePointLength } from "../../lib/codepoints";
import { Modal } from "../../ui/Modal";
import { Banner, Field, Icon } from "../../ui/primitives";
import { AdminHeader, CONTROL, FilterBar, ListCard, PAGE_SIZE, PRIMARY_BTN, ROW_BTN, SECONDARY_BTN, SelectField, StatusBadge, TD, TH, TextAreaField, describeWrite, useAdminList } from "./parts";

const FIELDS = ["name", "coverageScope", "exclusions", "warrantyDurationDays", "status"] as const;

// frame admin_support_policies: GET/POST/PATCH /admin/support-policies. Không có thao tác xóa trong API.
export function AdminSupportPoliciesPage() {
  const [status, setStatus] = useState<AccountStatus | "">("");
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<SupportPolicy | "new" | null>(null);
  const [notice, setNotice] = useState("");
  const query = useAdminList("support-policies", { page, pageSize: PAGE_SIZE, ...(status ? { status } : {}) }, (signal) => listSupportPolicies({ page, pageSize: PAGE_SIZE, ...(status ? { status } : {}) }, signal));

  return (
    <div className="max-w-6xl w-full mx-auto flex flex-col gap-gutter-xl">
      <AdminHeader
        title="Support policies"
        action={
          <button type="button" onClick={() => setEditing("new")} className={PRIMARY_BTN}>
            <Icon name="add" className="text-[18px]" />
            <span>Create policy</span>
          </button>
        }
      />
      {notice ? <Banner tone="success" role="status">{notice}</Banner> : null}
      <FilterBar label="Filter support policies">
        <select aria-label="Filter by status" value={status} onChange={(event) => { setStatus(event.target.value as AccountStatus | ""); setPage(1); }} className={CONTROL}>
          <option value="">Status: All</option>
          <option value="ACTIVE">Active</option>
          <option value="INACTIVE">Inactive</option>
        </select>
      </FilterBar>
      <ListCard
        query={query}
        page={page}
        onPage={setPage}
        what="the support policies"
        tableLabel="Support policies table"
        minWidth="min-w-[860px]"
        empty={status ? "No support policies match the selected status." : "No support policies yet."}
        head={
          <tr>
            {["Name", "Coverage scope", "Exclusions", "Warranty (days)", "Status", "Actions"].map((name) => (
              <th key={name} scope="col" className={TH}>
                {name}
              </th>
            ))}
          </tr>
        }
        row={(policy) => (
          <tr key={policy.id} className="hover:bg-light-surface-subtle dark:hover:bg-dark-surface-hover">
            <td className={`${TD} font-semibold break-words`}>{policy.name}</td>
            <td className={`${TD} whitespace-pre-wrap break-words max-w-[280px]`}>{policy.coverageScope}</td>
            <td className={`${TD} whitespace-pre-wrap break-words max-w-[240px]`}>{policy.exclusions ?? "—"}</td>
            <td className={`${TD} tabular-nums`}>{policy.warrantyDurationDays ?? "—"}</td>
            <td className={TD}>
              <StatusBadge value={policy.status} />
            </td>
            <td className={TD}>
              <button type="button" onClick={() => setEditing(policy)} aria-label={`Edit ${policy.name}`} className={ROW_BTN}>
                Edit
              </button>
            </td>
          </tr>
        )}
      />
      {editing ? (
        <PolicyForm
          policy={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onDone={(text) => {
            setEditing(null);
            setNotice(text);
          }}
        />
      ) : null}
    </div>
  );
}

function PolicyForm({ policy, onClose, onDone }: { policy: SupportPolicy | null; onClose: () => void; onDone: (text: string) => void }) {
  const queryClient = useQueryClient();
  const [name, setName] = useState(policy?.name ?? "");
  const [scope, setScope] = useState(policy?.coverageScope ?? "");
  const [exclusions, setExclusions] = useState(policy?.exclusions ?? "");
  const [days, setDays] = useState(policy?.warrantyDurationDays != null ? String(policy.warrantyDurationDays) : "");
  const [status, setStatus] = useState<AccountStatus>(policy?.status ?? "ACTIVE");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [general, setGeneral] = useState("");

  const save = useMutation({
    mutationFn: () => {
      const warranty = days.trim() ? Number(days.trim()) : null;
      const excl = exclusions.trim() ? exclusions.trim() : null;
      if (!policy) return createSupportPolicy({ name: name.trim(), coverageScope: scope.trim(), ...(excl !== null ? { exclusions: excl } : {}), ...(warranty !== null ? { warrantyDurationDays: warranty } : {}) });
      return updateSupportPolicy(policy.id, {
        ...(name.trim() !== policy.name ? { name: name.trim() } : {}),
        ...(scope.trim() !== policy.coverageScope ? { coverageScope: scope.trim() } : {}),
        ...(excl !== policy.exclusions ? { exclusions: excl } : {}),
        ...(warranty !== policy.warrantyDurationDays ? { warrantyDurationDays: warranty } : {}),
        ...(status !== policy.status ? { status } : {}),
      });
    },
    onSuccess: (result) => {
      void queryClient.invalidateQueries({ queryKey: ["admin", "support-policies"] });
      onDone(policy ? `Updated policy ${result.data.name}.` : `Created policy ${result.data.name}.`);
    },
    onError: (failure) => {
      if (isIgnorable(failure)) return;
      const info = describeWrite(failure, "The policy");
      setErrors(info.fields ? Object.fromEntries(FIELDS.flatMap((field) => { const message = info.fields!.fieldMessage(field); return message ? [[field, message]] : []; })) : {});
      setGeneral(info.text);
    },
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    if (save.isPending) return;
    const next: Record<string, string> = {};
    if (!name.trim()) next.name = "Enter a name.";
    else if (codePointLength(name.trim()) > 120) next.name = "Name must be 120 characters or fewer.";
    if (!scope.trim()) next.coverageScope = "Enter the coverage scope.";
    else if (codePointLength(scope.trim()) > 4000) next.coverageScope = "Coverage scope must be 4,000 characters or fewer.";
    if (codePointLength(exclusions.trim()) > 4000) next.exclusions = "Exclusions must be 4,000 characters or fewer.";
    if (days.trim() && !(/^\d+$/.test(days.trim()) && Number(days.trim()) >= 1 && Number(days.trim()) <= 36500)) next.warrantyDurationDays = "Enter a whole number of days from 1 to 36,500, or leave it empty.";
    setErrors(next);
    setGeneral("");
    if (Object.keys(next).length > 0) return;
    save.mutate();
  }

  return (
    <Modal
      title={policy ? "Edit policy" : "Create policy"}
      onClose={onClose}
      busy={save.isPending}
      footer={
        <>
          <button type="button" onClick={onClose} disabled={save.isPending} className={SECONDARY_BTN}>
            Cancel
          </button>
          <button type="submit" form="policy-form" disabled={save.isPending} className={PRIMARY_BTN}>
            {save.isPending ? "Saving…" : policy ? "Save changes" : "Create policy"}
          </button>
        </>
      }
    >
      <form id="policy-form" onSubmit={submit} noValidate className="flex flex-col gap-gutter-md">
        <Field id="policy-name" label="Name *" value={name} onChange={(event) => setName(event.target.value)} error={errors.name} autoComplete="off" />
        <TextAreaField label="Coverage scope *" value={scope} onChange={(event) => setScope(event.target.value)} error={errors.coverageScope} />
        <TextAreaField label="Exclusions (optional)" value={exclusions} onChange={(event) => setExclusions(event.target.value)} error={errors.exclusions} />
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-md">
          <Field id="policy-days" label="Warranty duration days (optional)" type="number" min={1} step={1} inputMode="numeric" value={days} onChange={(event) => setDays(event.target.value)} error={errors.warrantyDurationDays} />
          {policy ? (
            <SelectField label="Status" value={status} onChange={(event) => setStatus(event.target.value as AccountStatus)} error={errors.status}>
              <option value="ACTIVE">Active</option>
              <option value="INACTIVE">Inactive</option>
            </SelectField>
          ) : null}
        </div>
        {general ? <Banner tone="danger" role="alert">{general}</Banner> : null}
      </form>
    </Modal>
  );
}
