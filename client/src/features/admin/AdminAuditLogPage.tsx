import { useEffect, useState } from "react";

import { listAuditLogs } from "../../api/endpoints/admin";
import { formatDateTime } from "../../lib/format";
import { Field } from "../../ui/primitives";
import { AdminHeader, CONTROL, FilterBar, ListCard, PAGE_SIZE, SECONDARY_BTN, TD, TH, useAdminList } from "./parts";

// Giá trị targetType BE đang ghi (admin.repository.ts, SHA 1936715). Mẫu dùng tên khác (Ticket, DefaultSLA), BE chưa ghi audit cho Ticket.
const TARGET_TYPES: { value: string; label: string }[] = [
  { value: "USER", label: "User" },
  { value: "PROJECT", label: "Project" },
  { value: "SUPPORT_POLICY", label: "Support policy" },
  { value: "SLA_POLICY", label: "SLA policy" },
];

// frame admin_audit_log: chỉ đọc. GET /admin/audit-logs, lọc targetType, targetId, actorUserId (ID dạng số).
export function AdminAuditLogPage() {
  const [targetType, setTargetType] = useState("");
  const [targetId, setTargetId] = useState("");
  const [actorId, setActorId] = useState("");
  const [applied, setApplied] = useState({ targetId: "", actorId: "" });
  const [page, setPage] = useState(1);
  const actorInvalid = actorId.trim() !== "" && !/^[1-9]\d{0,19}$/.test(actorId.trim());

  // Gõ xong mới gửi; ID người thực hiện sai định dạng thì không gửi.
  useEffect(() => {
    if (actorInvalid) return;
    const timer = setTimeout(() => {
      setApplied((previous) => {
        const next = { targetId: targetId.trim(), actorId: actorId.trim() };
        if (next.targetId === previous.targetId && next.actorId === previous.actorId) return previous;
        setPage(1);
        return next;
      });
    }, 300);
    return () => clearTimeout(timer);
  }, [targetId, actorId, actorInvalid]);

  const filters = { ...(targetType ? { targetType } : {}), ...(applied.targetId ? { targetId: applied.targetId } : {}), ...(applied.actorId ? { actorUserId: applied.actorId } : {}) };
  const query = useAdminList("audit-logs", { page, pageSize: PAGE_SIZE, ...filters }, (signal) => listAuditLogs({ page, pageSize: PAGE_SIZE, ...filters }, signal));
  const filtered = Object.keys(filters).length > 0;

  return (
    <div className="max-w-6xl w-full mx-auto flex flex-col gap-gutter-xl">
      <AdminHeader title="Audit log" />
      <FilterBar label="Filter audit log">
        <div className="flex flex-col gap-gutter-xs">
          <label htmlFor="audit-target-type" className="font-label text-label-md font-semibold">
            Target type
          </label>
          <select id="audit-target-type" value={targetType} onChange={(event) => { setTargetType(event.target.value); setPage(1); }} className={CONTROL}>
            <option value="">Target type: All</option>
            {TARGET_TYPES.map((item) => (
              <option key={item.value} value={item.value}>
                {item.label}
              </option>
            ))}
          </select>
        </div>
        <Field id="audit-target-id" label="Target ID" type="search" value={targetId} onChange={(event) => setTargetId(event.target.value)} maxLength={64} placeholder="e.g. 5" autoComplete="off" className="min-w-[160px]" />
        <Field id="audit-actor-id" label="Actor user ID" type="search" inputMode="numeric" value={actorId} onChange={(event) => setActorId(event.target.value)} error={actorInvalid ? "Enter a numeric user ID." : undefined} placeholder="User ID" autoComplete="off" className="min-w-[160px]" />
        <button type="button" onClick={() => { setTargetType(""); setTargetId(""); setActorId(""); setApplied({ targetId: "", actorId: "" }); setPage(1); }} className={SECONDARY_BTN}>
          Clear filters
        </button>
      </FilterBar>
      <ListCard
        query={query}
        page={page}
        onPage={setPage}
        what="the audit log"
        tableLabel="Audit log table"
        minWidth="min-w-[720px]"
        empty={filtered ? "No audit entries match the selected filters." : "No audit entries yet."}
        head={
          <tr>
            {["Time", "Actor", "Action", "Target type", "Target ID"].map((name) => (
              <th key={name} scope="col" className={TH}>
                {name}
              </th>
            ))}
          </tr>
        }
        row={(entry) => (
          <tr key={entry.id} className="hover:bg-light-surface-subtle dark:hover:bg-dark-surface-hover">
            <td className={`${TD} tabular-nums whitespace-nowrap`}>{formatDateTime(entry.createdAt)} UTC</td>
            <td className={`${TD} tabular-nums`}>{entry.actorUserId ? `User #${entry.actorUserId}` : "System"}</td>
            <td className={`${TD} break-all`}>{entry.action}</td>
            <td className={`${TD} break-all`}>{entry.targetType}</td>
            <td className={`${TD} tabular-nums break-all`}>{entry.targetId}</td>
          </tr>
        )}
      />
    </div>
  );
}
