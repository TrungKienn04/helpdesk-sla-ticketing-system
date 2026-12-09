import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";

import { listSlaPolicies, putDefaultSla } from "../../api/endpoints/admin";
import { isIgnorable } from "../../api/errors";
import type { AccountStatus, Priority, SlaPolicy } from "../../api/types";
import { PRIORITY_LABEL } from "../../lib/labels";
import { PriorityBadge } from "../../ui/badges";
import { Modal } from "../../ui/Modal";
import { Banner, Field } from "../../ui/primitives";
import { AdminHeader, ListCard, PAGE_SIZE, PRIMARY_BTN, ROW_BTN, SECONDARY_BTN, SelectField, StatusBadge, TD, TH, describeWrite, useAdminList } from "./parts";

const PRIORITY_ORDER: Priority[] = ["URGENT", "HIGH", "MEDIUM", "LOW"];
// Giới hạn kỹ thuật BE (admin.routes.ts MAX_SLA_BASE_MINUTES), không phải trần nghiệp vụ.
const MAX_MINUTES = 3_579_139_412;
type Modal = { priority: Priority | null; current: SlaPolicy | null } | null;

const minutesError = (text: string, label: string): string | undefined => {
  if (!/^\d+$/.test(text.trim())) return `Enter ${label} as a whole number of minutes.`;
  const value = Number(text.trim());
  return value < 1 || value > MAX_MINUTES ? `${label[0]!.toUpperCase()}${label.slice(1)} must be from 1 to ${MAX_MINUTES.toLocaleString("en-US")} minutes.` : undefined;
};

// frame admin_default_slas: GET /admin/sla-policies (status ACTIVE mặc định, INACTIVE là lịch sử) và PUT /admin/sla-policies/:priority/default.
export function AdminSlaDefaultsPage() {
  const [view, setView] = useState<AccountStatus>("ACTIVE");
  const [page, setPage] = useState(1);
  const [modal, setModal] = useState<Modal>(null);
  const [notice, setNotice] = useState("");
  const query = useAdminList("sla-policies", { page, pageSize: PAGE_SIZE, status: view }, (signal) => listSlaPolicies({ page, pageSize: PAGE_SIZE, status: view }, signal));
  // Priority chưa có cấu hình ACTIVE: lấy từ toàn bộ danh sách ACTIVE (tối đa mỗi Priority một dòng).
  const active = useAdminList("sla-policies", { page: 1, pageSize: 100, status: "ACTIVE" }, (signal) => listSlaPolicies({ page: 1, pageSize: 100, status: "ACTIVE" }, signal));
  const missing = active.data ? PRIORITY_ORDER.filter((priority) => !active.data!.data.some((policy) => policy.priority === priority)) : [];
  const names = (list: Priority[]) => list.map((priority) => PRIORITY_LABEL[priority]).join(", ");
  const explain =
    view === "INACTIVE"
      ? "History of replaced default SLA pairs. Accepted tickets keep the targets they were accepted with."
      : missing.length > 0
        ? `${names(missing)} ${missing.length === 1 ? "has" : "have"} no default SLA yet. Customers cannot choose a priority without one, and Admin cannot accept a ticket for it. Use Set default SLA to add it.`
        : active.data
          ? "Each priority has a default SLA. Update a priority to create a new version."
          : "";

  return (
    <div className="max-w-6xl w-full mx-auto flex flex-col gap-gutter-xl">
      <AdminHeader
        title="Default SLAs"
        action={
          <div className="flex flex-wrap items-center gap-gutter-md">
            {view === "ACTIVE" && missing.length > 0 ? (
              <button type="button" onClick={() => setModal({ priority: missing[0]!, current: null })} className={PRIMARY_BTN}>
                Set default SLA
              </button>
            ) : null}
            <div role="group" aria-label="View mode" className="inline-flex rounded-sm border border-light-outline dark:border-dark-outline overflow-hidden">
              {(["ACTIVE", "INACTIVE"] as const).map((value) => (
                <button key={value} type="button" aria-pressed={view === value} onClick={() => { setView(value); setPage(1); }} className={`min-h-[40px] px-gutter-lg font-label text-label-md ${view === value ? "bg-light-selected dark:bg-dark-selected text-light-on-selected dark:text-dark-on-selected" : "hover:bg-light-surface-subtle dark:hover:bg-dark-surface-hover"}`}>
                  {value === "ACTIVE" ? "Active" : "Inactive"}
                </button>
              ))}
            </div>
          </div>
        }
      />
      {explain ? <p className="font-body text-body-md text-light-on-surface-muted dark:text-dark-on-surface-muted">{explain}</p> : null}
      {notice ? <Banner tone="success" role="status">{notice}</Banner> : null}
      <ListCard
        query={query}
        page={page}
        onPage={setPage}
        what="the default SLAs"
        tableLabel="Default SLAs table"
        minWidth="min-w-[640px]"
        empty={view === "ACTIVE" ? "No default SLA is set yet." : "No replaced SLA pairs yet."}
        head={
          <tr>
            {["Priority", "First response (minutes)", "Resolution (minutes)", "Status", ...(view === "ACTIVE" ? ["Actions"] : [])].map((name) => (
              <th key={name} scope="col" className={TH}>
                {name}
              </th>
            ))}
          </tr>
        }
        row={(policy) => (
          <tr key={policy.id} className="hover:bg-light-surface-subtle dark:hover:bg-dark-surface-hover">
            <td className={TD}>
              <PriorityBadge value={policy.priority} />
            </td>
            <td className={`${TD} tabular-nums`}>{policy.firstResponseTargetMinutes.toLocaleString("en-US")}</td>
            <td className={`${TD} tabular-nums`}>{policy.resolutionTargetMinutes.toLocaleString("en-US")}</td>
            <td className={TD}>
              <StatusBadge value={policy.status} />
            </td>
            {view === "ACTIVE" ? (
              <td className={TD}>
                <button type="button" onClick={() => setModal({ priority: policy.priority, current: policy })} aria-label={`Update ${PRIORITY_LABEL[policy.priority]} SLA`} className={ROW_BTN}>
                  Update
                </button>
              </td>
            ) : null}
          </tr>
        )}
      />
      {modal ? (
        <SlaForm
          modal={modal}
          missing={missing}
          onClose={() => setModal(null)}
          onDone={(text) => {
            setModal(null);
            setNotice(text);
          }}
        />
      ) : null}
    </div>
  );
}

function SlaForm({ modal, missing, onClose, onDone }: { modal: NonNullable<Modal>; missing: Priority[]; onClose: () => void; onDone: (text: string) => void }) {
  const queryClient = useQueryClient();
  const first = modal.current === null;
  const [priority, setPriority] = useState<Priority>(modal.priority ?? missing[0]!);
  const [fr, setFr] = useState(modal.current ? String(modal.current.firstResponseTargetMinutes) : "");
  const [res, setRes] = useState(modal.current ? String(modal.current.resolutionTargetMinutes) : "");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [general, setGeneral] = useState("");

  const save = useMutation({
    mutationFn: () => putDefaultSla(priority, { firstResponseTargetMinutes: Number(fr.trim()), resolutionTargetMinutes: Number(res.trim()) }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin", "sla-policies"] });
      onDone(first ? `Set default SLA pair for ${PRIORITY_LABEL[priority]}.` : `Updated default SLA pair for ${PRIORITY_LABEL[priority]}. New requests use it; accepted tickets keep their snapshot.`);
    },
    onError: (failure) => {
      if (isIgnorable(failure)) return;
      const info = describeWrite(failure, "The SLA pair");
      setErrors(info.fields ? Object.fromEntries(["firstResponseTargetMinutes", "resolutionTargetMinutes"].flatMap((field) => { const message = info.fields!.fieldMessage(field); return message ? [[field === "firstResponseTargetMinutes" ? "fr" : "res", message]] : []; })) : {});
      setGeneral(info.text);
    },
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    if (save.isPending) return;
    const next: Record<string, string> = {};
    const frError = minutesError(fr, "first response minutes");
    const resError = minutesError(res, "resolution minutes");
    if (frError) next.fr = frError;
    if (resError) next.res = resError;
    setErrors(next);
    setGeneral("");
    if (Object.keys(next).length > 0) return;
    save.mutate();
  }

  return (
    <Modal
      title={first ? "Set default SLA" : "Update SLA targets"}
      onClose={onClose}
      busy={save.isPending}
      footer={
        <>
          <button type="button" onClick={onClose} disabled={save.isPending} className={SECONDARY_BTN}>
            Cancel
          </button>
          <button type="submit" form="sla-form" disabled={save.isPending} className={PRIMARY_BTN}>
            {save.isPending ? "Saving…" : first ? "Set default" : "Update"}
          </button>
        </>
      }
    >
      <form id="sla-form" onSubmit={submit} noValidate className="flex flex-col gap-gutter-md">
        {first ? (
          <SelectField label="Priority" value={priority} onChange={(event) => setPriority(event.target.value as Priority)} hint="Only priorities without a default SLA are listed.">
            {missing.map((value) => (
              <option key={value} value={value}>
                {PRIORITY_LABEL[value]}
              </option>
            ))}
          </SelectField>
        ) : (
          <p className="font-body text-body-md">
            Priority: <span className="font-semibold">{PRIORITY_LABEL[priority]}</span>
          </p>
        )}
        <p className="font-caption text-caption text-light-on-surface-muted dark:text-dark-on-surface-muted">
          {first ? "No default exists for this priority yet. Customers cannot choose it and Admin cannot accept tickets for it until a default is set." : "Updating creates a new version: the current pair moves to Inactive history. Accepted tickets keep their own SLA."}
        </p>
        <Field id="sla-fr" label="First response (minutes) *" type="number" min={1} step={1} inputMode="numeric" value={fr} onChange={(event) => setFr(event.target.value)} error={errors.fr} />
        <Field id="sla-res" label="Resolution (minutes) *" type="number" min={1} step={1} inputMode="numeric" value={res} onChange={(event) => setRes(event.target.value)} error={errors.res} />
        {general ? <Banner tone="danger" role="alert">{general}</Banner> : null}
      </form>
    </Modal>
  );
}
