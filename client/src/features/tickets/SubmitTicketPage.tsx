import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useRef, useState } from "react";
import { Link, useNavigate } from "react-router";

import { createTicket } from "../../api/endpoints/tickets";
import { ApiError, NetworkError, isIgnorable } from "../../api/errors";
import type { CreateTicketBody, Priority } from "../../api/types";
import { codePointLength } from "../../lib/codepoints";
import { Banner, Field, Icon, LabelText, PrimaryButton } from "../../ui/primitives";
import { ProjectField } from "./ProjectField";
import { type AppliedSla, PrioritySlaField } from "./SlaPicker";

type FieldName = "projectCode" | "subject" | "description" | "priority";
type Errors = Partial<Record<FieldName, string>>;

const LIMITS = { subject: 200, description: 4000 } as const;
const FIELD_ORDER: FieldName[] = ["projectCode", "subject", "description", "priority"];

// Mẫu: một card duy nhất chứa ba nhóm, ngăn cách bằng đường kẻ.
const CARD = "bg-light-surface dark:bg-dark-surface border border-light-outline dark:border-dark-outline rounded-md p-gutter-lg sm:p-gutter-xl flex flex-col gap-gutter-xl";
const SECTION = "flex flex-col gap-gutter-lg";
const DIVIDED = "pb-gutter-xl border-b border-light-outline dark:border-dark-outline";
const TEXTAREA =
  "w-full p-gutter-md rounded-sm border text-body-md outline-none bg-light-surface dark:bg-dark-surface-input border-light-outline-input dark:border-dark-outline-input text-light-on-surface dark:text-dark-on-surface placeholder:text-light-on-surface-muted dark:placeholder:text-dark-on-surface-muted focus:border-light-focus-ring focus:ring-2 focus:ring-light-focus-ring";

// Kiểm ở client chỉ để báo sớm; backend vẫn kiểm lại. Độ dài tính theo code point sau khi cắt khoảng trắng hai đầu.
function validate(values: { projectCode: string; subject: string; description: string }, applied: AppliedSla | null): { errors: Errors; body: CreateTicketBody | null } {
  const errors: Errors = {};
  // Mã dự án đến từ danh sách bộ chọn, không do người dùng gõ nên không có giới hạn độ dài ở client.
  if (!values.projectCode) errors.projectCode = "Select a project.";
  const checks = [
    ["subject", "Enter a subject.", `Subject must be ${LIMITS.subject} characters or fewer.`],
    ["description", "Enter a description.", `Description must be ${LIMITS.description} characters or fewer.`],
  ] as const;
  for (const [field, empty, tooLong] of checks) {
    const length = codePointLength(values[field].trim());
    if (length < 1) errors[field] = empty;
    else if (length > LIMITS[field]) errors[field] = tooLong;
  }
  if (!applied) errors.priority = "Select a priority and apply it.";
  if (Object.keys(errors).length > 0 || !applied) return { errors, body: null };
  return {
    errors,
    body: {
      projectCode: values.projectCode,
      subject: values.subject.trim(),
      description: values.description.trim(),
      priority: applied.priority,
      firstResponseTargetMinutes: applied.firstResponseTargetMinutes,
      resolutionTargetMinutes: applied.resolutionTargetMinutes,
    },
  };
}

export function SubmitTicketPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [projectCode, setProjectCode] = useState("");
  const [subject, setSubject] = useState("");
  const [description, setDescription] = useState("");
  const [applied, setApplied] = useState<AppliedSla | null>(null);
  const [errors, setErrors] = useState<Errors>({});
  const [banner, setBanner] = useState<{ tone: "danger" | "warning"; text: string } | null>(null);
  const [reload, setReload] = useState<{ key: number; priority: Priority } | null>(null);
  const appliedRef = useRef<AppliedSla | null>(null);
  appliedRef.current = applied;
  const inFlight = useRef(false);
  const refs = { projectCode: useRef<HTMLSelectElement>(null), subject: useRef<HTMLInputElement>(null), description: useRef<HTMLTextAreaElement>(null) };
  const priorityRef = useRef<HTMLDivElement>(null);

  function focusFirst(next: Errors) {
    const first = FIELD_ORDER.find((field) => next[field]);
    if (first === "priority") priorityRef.current?.querySelector("button")?.focus();
    else if (first) refs[first].current?.focus();
  }

  const mutation = useMutation({
    mutationFn: (body: CreateTicketBody) => createTicket(body),
    onSuccess: (result) => {
      void navigate(`/customer/requests/${encodeURIComponent(result.data.id)}`, { state: { justCreated: true } });
    },
    onError: (failure) => {
      if (isIgnorable(failure)) return;
      if (failure instanceof ApiError) {
        if (failure.code === "PROJECT_CODE_INVALID") {
          void queryClient.invalidateQueries({ queryKey: ["eligible-projects"] });
          const next = { projectCode: "This project is no longer available. Choose another project." };
          setErrors(next);
          return focusFirst(next);
        }
        if (failure.code === "PROJECT_NOT_ELIGIBLE") {
          void queryClient.invalidateQueries({ queryKey: ["eligible-projects"] });
          const next = { projectCode: "This project is not eligible for support right now. Choose another project or contact your Admin." };
          setErrors(next);
          return focusFirst(next);
        }
        if (failure.code === "SLA_OPTION_INVALID") {
          // Lựa chọn SLA hết hiệu lực: giữ các trường khác, bỏ cặp đã áp, tải lại lựa chọn ở 0% và yêu cầu Apply lại.
          const priority = appliedRef.current?.priority;
          setApplied(null);
          if (priority) setReload((previous) => ({ key: (previous?.key ?? 0) + 1, priority }));
          setErrors({});
          setBanner({
            tone: "warning",
            text: "The SLA choices for this priority changed before your request was saved. Nothing was submitted and your answers are kept. The choices were reloaded at Default: open Priority and press Apply again to unlock Submit.",
          });
          return;
        }
        if (failure.code === "VALIDATION_ERROR") {
          const next: Errors = {};
          for (const field of FIELD_ORDER) {
            const message = failure.fieldMessage(field);
            if (message) next[field] = message;
          }
          if (Object.keys(next).length > 0) {
            setErrors(next);
            return focusFirst(next);
          }
        }
        if (failure.code === "RATE_LIMITED") return setBanner({ tone: "danger", text: "Too many attempts. Wait a moment, then try again." });
        return setBanner({ tone: "danger", text: "Something went wrong on our side. Your request was not saved. Try again." });
      }
      if (failure instanceof NetworkError) return setBanner({ tone: "danger", text: "Can't reach the server. Your request was not saved. Try again." });
      setBanner({ tone: "danger", text: "Something went wrong. Your request was not saved. Try again." });
    },
    onSettled: () => {
      inFlight.current = false;
    },
  });

  function clear(field: FieldName) {
    setErrors((value) => ({ ...value, [field]: undefined }));
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (inFlight.current) return;
    setBanner(null);
    const { errors: next, body } = validate({ projectCode, subject, description }, applied);
    setErrors(next);
    if (!body) return focusFirst(next);
    inFlight.current = true;
    mutation.mutate(body);
  }

  return (
    <div className="max-w-[848px] w-full mx-auto flex flex-col gap-gutter-xl">
      <div>
        <Link to="/customer/requests" className="inline-flex items-center gap-gutter-xs font-label text-label-md text-light-link dark:text-dark-link hover:underline mb-gutter-sm">
          <Icon name="arrow_back" className="text-[18px]" />
          <span>Back to My requests</span>
        </Link>
        <h1 className="font-title text-page-title-mobile sm:text-page-title">Submit a request</h1>
      </div>

      <form onSubmit={onSubmit} noValidate className={CARD} aria-label="Submit a request">
        <p className="font-caption text-caption text-light-on-surface-muted dark:text-dark-on-surface-muted">
          <span aria-hidden="true" className="text-light-on-status-danger dark:text-dark-on-status-danger">*</span> Required field
        </p>
        {banner ? <Banner tone={banner.tone}>{banner.text}</Banner> : null}

        <section aria-labelledby="grp-project" className={`flex flex-col gap-gutter-md ${DIVIDED}`}>
          <h2 id="grp-project" className="font-title text-panel-title">
            Project
          </h2>
          <ProjectField
            value={projectCode}
            onChange={(code) => {
              setProjectCode(code);
              if (code) clear("projectCode");
            }}
            error={errors.projectCode}
            selectRef={refs.projectCode}
          />
        </section>

        <section aria-labelledby="grp-details" className={`${SECTION} ${DIVIDED}`}>
          <h2 id="grp-details" className="font-title text-panel-title">
            Request details
          </h2>
          <Field
            id="subject-input"
            label="Subject *"
            type="text"
            placeholder="Brief summary of the issue"
            value={subject}
            onChange={(event) => {
              setSubject(event.target.value);
              clear("subject");
            }}
            error={errors.subject}
            inputRef={refs.subject}
          />
          <div className="flex flex-col gap-gutter-xs">
            <label htmlFor="description-input" className="font-label text-label-md font-semibold">
              <LabelText text="Description *" />
            </label>
            <textarea
              id="description-input"
              ref={refs.description}
              rows={7}
              placeholder="Steps to reproduce, inputs, and error details..."
              value={description}
              aria-invalid={errors.description ? true : undefined}
              aria-describedby={errors.description ? "description-error" : undefined}
              onChange={(event) => {
                setDescription(event.target.value);
                clear("description");
              }}
              className={TEXTAREA}
            />
            {errors.description ? (
              <span id="description-error" role="alert" className="font-caption text-caption text-light-on-status-danger dark:text-dark-on-status-danger">
                {errors.description}
              </span>
            ) : null}
          </div>
        </section>

        <section aria-labelledby="grp-sla" className={SECTION}>
          <h2 id="grp-sla" className="font-title text-panel-title">
            Proposed priority and SLA
          </h2>
          <div ref={priorityRef}>
            <PrioritySlaField
              value={applied}
              onApply={(next) => {
                setApplied(next);
                setBanner(null);
                clear("priority");
              }}
              reload={reload}
              priorityError={errors.priority}
            />
          </div>
        </section>

        <div className="flex flex-wrap items-center justify-end gap-gutter-sm pt-gutter-lg border-t border-light-outline dark:border-dark-outline">
          <Link to="/customer/requests" className="min-h-[44px] sm:min-h-[40px] inline-flex items-center px-gutter-lg rounded-sm border border-light-outline dark:border-dark-outline font-label text-label-md">
            Cancel
          </Link>
          <PrimaryButton type="submit" disabled={mutation.isPending}>
            {mutation.isPending ? "Submitting…" : "Submit request"}
          </PrimaryButton>
        </div>
      </form>
    </div>
  );
}
