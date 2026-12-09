import { useQuery } from "@tanstack/react-query";
import { type Ref, useEffect } from "react";

import { listEligibleProjects } from "../../api/endpoints/tickets";
import { ApiError } from "../../api/errors";
import { useSession } from "../../session/session";
import { LabelText } from "../../ui/primitives";

const SELECT =
  "h-[44px] sm:h-[40px] px-gutter-md rounded-sm border text-body-md outline-none w-full bg-light-surface dark:bg-dark-surface-input border-light-outline-input dark:border-dark-outline-input hover:border-light-outline-hover text-light-on-surface dark:text-dark-on-surface disabled:cursor-not-allowed disabled:opacity-70";
const MUTED = "font-caption text-caption text-light-on-surface-muted dark:text-dark-on-surface-muted";
const DANGER = "font-caption text-caption text-light-on-status-danger dark:text-dark-on-status-danger";

// Bộ chọn dự án của Customer: danh sách lấy từ GET /projects/eligible-for-ticket (chỉ dự án của chính họ, đang đủ điều kiện).
// Không có ô gõ mã dự phòng: khi tải lỗi hoặc rỗng, người dùng được hướng dẫn thử lại hoặc liên hệ Admin.
// Backend vẫn quyết định cuối khi POST /tickets (sở hữu, điều kiện).
export function ProjectField({ value, onChange, error, selectRef }: { value: string; onChange: (code: string) => void; error: string | undefined; selectRef: Ref<HTMLSelectElement> }) {
  const userId = useSession().user?.id;
  const query = useQuery({
    queryKey: ["eligible-projects", userId ?? null],
    queryFn: ({ signal }) => listEligibleProjects(signal),
    retry: false,
  });
  const projects = query.data?.data ?? [];
  const failed = query.isError;
  const loading = query.isPending;
  const empty = query.isSuccess && projects.length === 0;
  const ready = query.isSuccess && projects.length > 0;

  // Dự án đang chọn không còn trong danh sách mới tải: bỏ chọn để người dùng chọn lại, không gửi mã cũ.
  useEffect(() => {
    if (query.isSuccess && value && !projects.some((project) => project.code === value)) onChange("");
  }, [query.isSuccess, query.data, value, onChange, projects]);

  const describedBy = ["project-hint", error ? "project-error" : ""].filter(Boolean).join(" ");
  const placeholder = loading ? "Loading projects…" : failed ? "Projects couldn't be loaded" : empty ? "No projects available" : "Select a project";

  return (
    <div className="flex flex-col gap-gutter-xs">
      <label htmlFor="project-select" className="font-label text-label-md font-semibold text-light-on-surface dark:text-dark-on-surface">
        <LabelText text="Project *" />
      </label>
      <select
        id="project-select"
        ref={selectRef}
        value={ready ? value : ""}
        disabled={!ready}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
        aria-busy={loading || undefined}
        onChange={(event) => onChange(event.target.value)}
        className={SELECT}
      >
        <option value="">{placeholder}</option>
        {projects.map((project) => (
          <option key={project.id} value={project.code}>
            {project.name} ({project.code})
          </option>
        ))}
      </select>
      <span id="project-hint" className={MUTED}>
        Only your projects that are currently eligible for support are listed.
      </span>
      {loading ? (
        <span role="status" className={MUTED}>
          Loading your projects…
        </span>
      ) : null}
      {failed ? (
        <div role="alert" className="flex flex-wrap items-center gap-gutter-sm">
          <span className={DANGER}>{query.error instanceof ApiError ? "Something went wrong on our side, so your projects couldn't be loaded." : "Can't reach the server, so your projects couldn't be loaded."}</span>
          <button
            type="button"
            onClick={() => void query.refetch()}
            disabled={query.isFetching}
            className="min-h-[36px] px-gutter-md rounded-sm border border-light-outline dark:border-dark-outline font-label text-label-md hover:bg-light-surface-subtle dark:hover:bg-dark-surface-hover"
          >
            {query.isFetching ? "Retrying…" : "Try again"}
          </button>
        </div>
      ) : null}
      {empty ? (
        <span role="status" className={MUTED}>
          You have no projects eligible for support requests yet. Contact your Admin to check that your project has been handed over and has an active support policy.
        </span>
      ) : null}
      {error ? (
        <span id="project-error" role="alert" className={DANGER}>
          {error}
        </span>
      ) : null}
    </div>
  );
}
