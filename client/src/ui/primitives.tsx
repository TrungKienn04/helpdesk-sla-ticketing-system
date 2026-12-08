import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode, Ref } from "react";

// Thành phần trình bày dùng chung theo mẫu UI: biểu tượng, logo, banner, ô nhập, nút.
export function Icon({ name, className = "" }: { name: string; className?: string }) {
  return (
    <span className={`material-symbols-outlined ${className}`} aria-hidden="true">
      {name}
    </span>
  );
}

export function Logo({ size = 22, className = "" }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={`text-brand dark:text-dark-link shrink-0 ${className}`} aria-hidden="true">
      <path
        d="M4 7C4 5.89543 4.89543 5 6 5H18C19.1046 5 20 5.89543 20 7V9.5C18.8954 9.5 18 10.3954 18 11.5C18 12.6046 18.8954 13.5 20 13.5V17C20 18.1046 19.1046 19 18 19H6C4.89543 19 4 18.1046 4 17V13.5C5.10457 13.5 6 12.6046 6 11.5C6 10.3954 5.10457 9.5 4 9.5V7Z"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinejoin="round"
      />
      <path d="M9.5 12L11.2 13.7L14.8 10.1" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

const BANNER_TONES = {
  success: {
    icon: "check_circle",
    cls: "bg-light-status-success dark:bg-dark-status-success text-light-on-status-success dark:text-dark-on-status-success",
  },
  warning: {
    icon: "schedule",
    cls: "bg-light-status-warning dark:bg-dark-status-warning text-light-on-status-warning dark:text-dark-on-status-warning",
  },
  danger: {
    icon: "error",
    cls: "bg-light-status-danger dark:bg-dark-status-danger text-light-on-status-danger dark:text-dark-on-status-danger",
  },
} as const;

export function Banner({ tone, children, role }: { tone: keyof typeof BANNER_TONES; children: ReactNode; role?: "alert" | "status" }) {
  const { icon, cls } = BANNER_TONES[tone];
  return (
    <div role={role ?? (tone === "danger" ? "alert" : "status")} className={`rounded-sm px-gutter-md py-gutter-sm flex items-start gap-gutter-sm ${cls}`}>
      <Icon name={icon} className="text-[18px] shrink-0" />
      <span className="font-body text-body-md">{children}</span>
    </div>
  );
}

const INPUT_BASE =
  "h-[44px] sm:h-[40px] px-gutter-md rounded-sm border text-body-md outline-none w-full placeholder:text-light-on-surface-muted dark:placeholder:text-dark-on-surface-muted";
const INPUT_EDITABLE =
  "bg-light-surface dark:bg-dark-surface-input border-light-outline-input dark:border-dark-outline-input hover:border-light-outline-hover text-light-on-surface dark:text-dark-on-surface";
const INPUT_READONLY =
  "bg-light-surface-secondary dark:bg-dark-surface-hover border-light-outline dark:border-dark-outline text-light-on-surface-muted dark:text-dark-on-surface-muted cursor-default";

interface FieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "id"> {
  id: string;
  label: string;
  error?: string | undefined;
  hint?: string;
  inputRef?: Ref<HTMLInputElement>;
}

// Nhãn gắn với ô nhập; lỗi hiện dưới đúng ô và được đọc qua aria-describedby.
// Nhãn bắt buộc kết thúc bằng " *": dấu sao màu cảnh báo như mẫu, vẫn là một phần chữ của nhãn.
export function LabelText({ text }: { text: string }) {
  if (!text.endsWith(" *")) return <>{text}</>;
  return (
    <>
      {text.slice(0, -2)}{" "}
      <span aria-hidden="true" className="text-light-on-status-danger dark:text-dark-on-status-danger">
        *
      </span>
    </>
  );
}

export function Field({ id, label, error, hint, inputRef, readOnly, className = "", ...rest }: FieldProps) {
  const describedBy = [hint ? `${id}-hint` : "", error ? `${id}-error` : ""].filter(Boolean).join(" ") || undefined;
  return (
    <div className="flex flex-col gap-gutter-xs">
      <label htmlFor={id} className="font-label text-label-md font-semibold text-light-on-surface dark:text-dark-on-surface">
        <LabelText text={label} />
      </label>
      <input
        id={id}
        ref={inputRef}
        readOnly={readOnly}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
        className={`${INPUT_BASE} ${readOnly ? INPUT_READONLY : INPUT_EDITABLE} ${className}`}
        {...rest}
      />
      {hint ? (
        <span id={`${id}-hint`} className="font-caption text-caption text-light-on-surface-muted dark:text-dark-on-surface-muted">
          {hint}
        </span>
      ) : null}
      {error ? (
        <span id={`${id}-error`} role="alert" className="font-caption text-caption text-light-on-status-danger dark:text-dark-on-status-danger">
          {error}
        </span>
      ) : null}
    </div>
  );
}

export function PrimaryButton({ className = "", ...rest }: ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      className={`inline-flex items-center justify-center gap-gutter-sm min-h-[44px] sm:min-h-[40px] px-gutter-lg rounded-sm bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary hover:bg-light-primary-hover dark:hover:bg-dark-primary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-focus-ring dark:focus-visible:ring-dark-focus-ring font-button text-button-primary ${className}`}
      {...rest}
    />
  );
}

export function FullPageStatus({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-screen flex flex-col items-center justify-center gap-gutter-lg p-page-margin text-center bg-light-surface-subtle dark:bg-dark-surface-page text-light-on-surface dark:text-dark-on-surface" role="status">
      {children}
    </div>
  );
}
