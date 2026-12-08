import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";

import { createProject, listProjects, listSupportPolicies, listUsers, updateProject } from "../../api/endpoints/admin";
import { isIgnorable } from "../../api/errors";
import type { AdminProject, AdminUser, SupportPolicy } from "../../api/types";
import { codePointLength } from "../../lib/codepoints";
import { formatDate } from "../../lib/format";
import { Modal } from "../../ui/Modal";
import { Banner, Field, Icon } from "../../ui/primitives";
import { AdminHeader, CONTROL, FilterBar, ListCard, PAGE_SIZE, PRIMARY_BTN, ROW_BTN, SECONDARY_BTN, SelectField, TD, TH, describeWrite, parseDmy, useAdminList } from "./parts";

// frame admin_projects: GET/POST/PATCH /admin/projects. Tên Customer và chính sách lấy từ GET /admin/users?role=CUSTOMER và /admin/support-policies (tối đa 100 mỗi loại).
// Cột Eligibility của mẫu chưa có field tương ứng trong response BE nên chưa hiển thị.
export function AdminProjectsPage() {
  const [customerId, setCustomerId] = useState("");
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<AdminProject | "new" | null>(null);
  const [notice, setNotice] = useState("");
  const query = useAdminList("projects", { page, pageSize: PAGE_SIZE, ...(customerId ? { customerId } : {}) }, (signal) => listProjects({ page, pageSize: PAGE_SIZE, ...(customerId ? { customerId } : {}) }, signal));
  const customers = useAdminList("users", { page: 1, pageSize: 100, role: "CUSTOMER" }, (signal) => listUsers({ page: 1, pageSize: 100, role: "CUSTOMER" }, signal));
  const policies = useAdminList("support-policies", { page: 1, pageSize: 100 }, (signal) => listSupportPolicies({ page: 1, pageSize: 100 }, signal));
  const customerList = customers.data?.data ?? [];
  const policyList = policies.data?.data ?? [];
  const customerName = (id: string) => customerList.find((user) => user.id === id)?.fullName ?? `Customer #${id}`;
  const policyName = (id: string) => {
    const policy = policyList.find((item) => item.id === id);
    return policy ? `${policy.name}${policy.status === "INACTIVE" ? " (Inactive)" : ""}` : `Policy #${id}`;
  };

  return (
    <div className="max-w-6xl w-full mx-auto flex flex-col gap-gutter-xl">
      <AdminHeader
        title="Projects"
        action={
          <button type="button" onClick={() => setEditing("new")} className={PRIMARY_BTN}>
            <Icon name="create_new_folder" className="text-[18px]" />
            <span>Create project</span>
          </button>
        }
      />
      {notice ? <Banner tone="success" role="status">{notice}</Banner> : null}
      <FilterBar label="Filter projects">
        <div className="flex flex-col gap-gutter-xs min-w-[240px]">
          <label htmlFor="project-customer-filter" className="font-label text-label-md font-semibold">
            Customer
          </label>
          <select id="project-customer-filter" value={customerId} onChange={(event) => { setCustomerId(event.target.value); setPage(1); }} className={CONTROL}>
            <option value="">All customers</option>
            {customerList.map((user) => (
              <option key={user.id} value={user.id}>
                {user.fullName} ({user.email})
              </option>
            ))}
          </select>
        </div>
        <button type="button" onClick={() => { setCustomerId(""); setPage(1); }} className={SECONDARY_BTN}>
          Clear filters
        </button>
      </FilterBar>
      <ListCard
        query={query}
        page={page}
        onPage={setPage}
        what="the projects"
        tableLabel="Projects table"
        minWidth="min-w-[860px]"
        empty={customerId ? "No projects match the selected customer." : "No projects yet."}
        head={
          <tr>
            {["Code", "Name", "Customer", "Support policy", "Handover date", "Actions"].map((name) => (
              <th key={name} scope="col" className={TH}>
                {name}
              </th>
            ))}
          </tr>
        }
        row={(project) => (
          <tr key={project.id} className="hover:bg-light-surface-subtle dark:hover:bg-dark-surface-hover">
            <td className={`${TD} font-semibold break-all`}>{project.code}</td>
            <td className={`${TD} break-words`}>{project.name}</td>
            <td className={`${TD} break-words`}>{customerName(project.customerId)}</td>
            <td className={`${TD} break-words`}>{policyName(project.supportPolicyId)}</td>
            <td className={`${TD} tabular-nums`}>{formatDate(project.handedOverAt)}</td>
            <td className={TD}>
              <button type="button" onClick={() => setEditing(project)} aria-label={`Edit ${project.code}`} className={ROW_BTN}>
                Edit
              </button>
            </td>
          </tr>
        )}
      />
      {editing ? (
        <ProjectForm
          project={editing === "new" ? null : editing}
          customers={customerList.filter((user) => user.status === "ACTIVE")}
          policies={policyList}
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

function ProjectForm({ project, customers, policies, onClose, onDone }: { project: AdminProject | null; customers: AdminUser[]; policies: SupportPolicy[]; onClose: () => void; onDone: (text: string) => void }) {
  const queryClient = useQueryClient();
  const activePolicies = policies.filter((policy) => policy.status === "ACTIVE" || policy.id === project?.supportPolicyId);
  const [code, setCode] = useState(project?.code ?? "");
  const [name, setName] = useState(project?.name ?? "");
  const [customer, setCustomer] = useState(project?.customerId ?? customers[0]?.id ?? "");
  const [policy, setPolicy] = useState(project?.supportPolicyId ?? activePolicies[0]?.id ?? "");
  const [handover, setHandover] = useState(project?.handedOverAt ? formatDate(project.handedOverAt) : "");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [general, setGeneral] = useState("");

  const save = useMutation({
    mutationFn: () => {
      const iso = handover.trim() ? parseDmy(handover) : null;
      if (!project) return createProject({ code: code.trim(), name: name.trim(), customerId: customer, supportPolicyId: policy, handedOverAt: iso });
      return updateProject(project.id, {
        ...(name.trim() !== project.name ? { name: name.trim() } : {}),
        ...(policy !== project.supportPolicyId ? { supportPolicyId: policy } : {}),
        ...(handover.trim() && formatDate(project.handedOverAt) !== handover.trim() ? { handedOverAt: iso } : {}),
      });
    },
    onSuccess: (result) => {
      void queryClient.invalidateQueries({ queryKey: ["admin", "projects"] });
      onDone(project ? `Updated project ${result.data.code}.` : `Created project ${result.data.code}.`);
    },
    onError: (failure) => {
      if (isIgnorable(failure)) return;
      const info = describeWrite(failure, "The project", "A project with this code already exists.");
      const map: Record<string, string> = { code: "code", name: "name", customerId: "customer", supportPolicyId: "policy", handedOverAt: "handover" };
      setErrors(info.fields ? Object.fromEntries(Object.entries(map).flatMap(([field, key]) => { const message = info.fields!.fieldMessage(field); return message ? [[key, message]] : []; })) : {});
      setGeneral(info.text);
    },
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    if (save.isPending) return;
    const next: Record<string, string> = {};
    if (!project) {
      if (!code.trim()) next.code = "Enter the project code.";
      else if (codePointLength(code.trim()) > 64) next.code = "Code must be 64 characters or fewer.";
      if (!customer) next.customer = "Choose a customer.";
    }
    if (!name.trim()) next.name = "Enter the project name.";
    else if (codePointLength(name.trim()) > 200) next.name = "Name must be 200 characters or fewer.";
    if (!policy) next.policy = "Choose a support policy.";
    if (handover.trim() ? parseDmy(handover) === null : !project) next.handover = handover.trim() ? "Enter a valid date as DD/MM/YYYY." : "Enter the handover date as DD/MM/YYYY.";
    setErrors(next);
    setGeneral("");
    if (Object.keys(next).length > 0) return;
    save.mutate();
  }

  return (
    <Modal
      title={project ? "Edit project" : "Create project"}
      onClose={onClose}
      busy={save.isPending}
      footer={
        <>
          <button type="button" onClick={onClose} disabled={save.isPending} className={SECONDARY_BTN}>
            Cancel
          </button>
          <button type="submit" form="project-form" disabled={save.isPending} className={PRIMARY_BTN}>
            {save.isPending ? "Saving…" : project ? "Save changes" : "Create project"}
          </button>
        </>
      }
    >
      <form id="project-form" onSubmit={submit} noValidate className="flex flex-col gap-gutter-md">
        {!project ? <Field id="project-code" label="Code *" value={code} onChange={(event) => setCode(event.target.value)} error={errors.code} placeholder="PRJ-ERP-2026" autoComplete="off" /> : null}
        <Field id="project-name" label="Name *" value={name} onChange={(event) => setName(event.target.value)} error={errors.name} autoComplete="off" />
        {!project ? (
          <SelectField label="Customer *" value={customer} onChange={(event) => setCustomer(event.target.value)} error={errors.customer}>
            {customers.map((user) => (
              <option key={user.id} value={user.id}>
                {user.fullName}
              </option>
            ))}
          </SelectField>
        ) : null}
        <SelectField label="Support policy *" value={policy} onChange={(event) => setPolicy(event.target.value)} error={errors.policy} hint="Only active policies can be chosen.">
          {activePolicies.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
              {item.status === "INACTIVE" ? " (Inactive)" : ""}
            </option>
          ))}
        </SelectField>
        <Field id="project-handover" label={project?.handedOverAt ? "Handover date *" : project ? "Handover date" : "Handover date *"} value={handover} onChange={(event) => setHandover(event.target.value)} error={errors.handover} placeholder="DD/MM/YYYY" autoComplete="off" />
        {general ? <Banner tone="danger" role="alert">{general}</Banner> : null}
      </form>
    </Modal>
  );
}
