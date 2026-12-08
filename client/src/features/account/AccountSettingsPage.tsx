import { useMutation } from "@tanstack/react-query";
import { type FormEvent, useRef, useState } from "react";

import { changePassword, updateFullName } from "../../api/endpoints/auth";
import { ApiError, NetworkError, isIgnorable } from "../../api/errors";
import { validateCurrentPassword, validateFullName, validateNewPassword } from "../../lib/codepoints";
import { session, useSession } from "../../session/session";
import { Banner, Field, PrimaryButton } from "../../ui/primitives";

type Errors = Record<string, string | undefined>;

// Lỗi API: có field thì hiện dưới đúng ô (VALIDATION_ERROR details), còn lại hiện ở banner trên form.
function apiFailure(error: unknown, fields: readonly string[]): { fieldErrors: Errors; banner: string | null } {
  if (error instanceof ApiError) {
    const fieldErrors: Errors = {};
    for (const field of fields) {
      const message = error.fieldMessage(field);
      if (message) fieldErrors[field] = message;
    }
    if (Object.keys(fieldErrors).length > 0) return { fieldErrors, banner: null };
    if (error.code === "RATE_LIMITED") return { fieldErrors, banner: "Too many attempts. Wait a moment, then try again." };
    return { fieldErrors, banner: "Something went wrong on our side. Your changes were not saved. Try again." };
  }
  if (error instanceof NetworkError) return { fieldErrors: {}, banner: "Can't reach the server. Your changes were not saved. Try again." };
  return { fieldErrors: {}, banner: "Something went wrong. Your changes were not saved. Try again." };
}

function ProfileForm() {
  const { user } = useSession();
  const [name, setName] = useState(user?.fullName ?? "");
  const [error, setError] = useState<string | undefined>();
  const [banner, setBanner] = useState<string | null>(null);
  const inFlight = useRef(false);
  const nameRef = useRef<HTMLInputElement>(null);

  const mutation = useMutation({
    mutationFn: (fullName: string) => updateFullName(fullName),
    // Đổi tên thành công: token cũ mất hiệu lực nên xóa phiên và về Sign in.
    onSuccess: () => session.clear("name_changed"),
    onError: (failure) => {
      if (isIgnorable(failure)) return;
      const { fieldErrors, banner: message } = apiFailure(failure, ["fullName"]);
      setError(fieldErrors.fullName);
      setBanner(message);
      if (fieldErrors.fullName) nameRef.current?.focus();
    },
    onSettled: () => {
      inFlight.current = false;
    },
  });

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (inFlight.current) return;
    setBanner(null);
    const result = validateFullName(name);
    if (!result.ok) {
      setError(result.message);
      nameRef.current?.focus();
      return;
    }
    setError(undefined);
    inFlight.current = true;
    mutation.mutate(result.value);
  }

  return (
    <form className="flex flex-col gap-gutter-lg" onSubmit={onSubmit} noValidate aria-labelledby="h-profile">
      {banner ? <Banner tone="danger">{banner}</Banner> : null}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-lg">
        <Field id="acc-email" label="Email" type="email" readOnly value={user?.email ?? ""} hint="Read-only. Contact an Admin to change it." />
        <div className="flex flex-col gap-gutter-xs">
          <span className="font-label text-label-md font-semibold">Role</span>
          <span className="h-[44px] sm:h-[40px] inline-flex items-center font-body text-body-md">{user ? user.role.charAt(0) + user.role.slice(1).toLowerCase() : ""}</span>
        </div>
      </div>
      <Field
        id="acc-name"
        label="Display name"
        type="text"
        autoComplete="name"
        placeholder="Your full name"
        value={name}
        onChange={(event) => {
          setName(event.target.value);
          setError(undefined);
        }}
        hint="1–150 characters. Shown to other people on tickets."
        error={error}
        inputRef={nameRef}
      />
      <div className="flex flex-wrap items-center gap-gutter-md">
        <PrimaryButton type="submit" disabled={mutation.isPending}>
          {mutation.isPending ? "Saving…" : "Save display name"}
        </PrimaryButton>
        <span className="font-caption text-caption text-light-on-surface-muted dark:text-dark-on-surface-muted">You will be signed out after saving and need to sign in again.</span>
      </div>
    </form>
  );
}

function PasswordForm() {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [errors, setErrors] = useState<Errors>({});
  const [banner, setBanner] = useState<string | null>(null);
  const inFlight = useRef(false);
  const refs = {
    currentPassword: useRef<HTMLInputElement>(null),
    newPassword: useRef<HTMLInputElement>(null),
    confirm: useRef<HTMLInputElement>(null),
  };

  const mutation = useMutation({
    mutationFn: (values: { currentPassword: string; newPassword: string }) => changePassword(values.currentPassword, values.newPassword),
    // Đổi mật khẩu thành công: mọi token cũ mất hiệu lực nên xóa phiên và về Sign in.
    onSuccess: () => session.clear("password_changed"),
    onError: (failure) => {
      if (isIgnorable(failure)) return;
      const { fieldErrors, banner: message } = apiFailure(failure, ["currentPassword", "newPassword"]);
      setErrors(fieldErrors);
      setBanner(message);
      const first = (["currentPassword", "newPassword"] as const).find((field) => fieldErrors[field]);
      if (first) refs[first].current?.focus();
    },
    onSettled: () => {
      inFlight.current = false;
    },
  });

  function clearError(field: string) {
    setErrors((value) => ({ ...value, [field]: undefined }));
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (inFlight.current) return;
    setBanner(null);
    // Mật khẩu giữ nguyên chuỗi, không cắt khoảng trắng.
    const nextErrors: Errors = {};
    const currentResult = validateCurrentPassword(current);
    const newResult = validateNewPassword(next);
    if (!currentResult.ok) nextErrors.currentPassword = currentResult.message;
    if (!newResult.ok) nextErrors.newPassword = newResult.message;
    if (!confirm) nextErrors.confirm = "Confirm the new password.";
    else if (next && confirm !== next) nextErrors.confirm = "The two new passwords do not match.";
    setErrors(nextErrors);
    const first = (["currentPassword", "newPassword", "confirm"] as const).find((field) => nextErrors[field]);
    if (first) return void refs[first].current?.focus();
    inFlight.current = true;
    // Ô xác nhận chỉ kiểm ở UI, không gửi lên API.
    mutation.mutate({ currentPassword: current, newPassword: next });
  }

  return (
    <form className="flex flex-col gap-gutter-lg" onSubmit={onSubmit} noValidate aria-labelledby="h-password">
      {banner ? <Banner tone="danger">{banner}</Banner> : null}
      <Field
        id="acc-cur"
        label="Current password"
        type="password"
        autoComplete="current-password"
        value={current}
        onChange={(event) => {
          setCurrent(event.target.value);
          clearError("currentPassword");
        }}
        error={errors.currentPassword}
        inputRef={refs.currentPassword}
      />
      <Field
        id="acc-new"
        label="New password"
        type="password"
        autoComplete="new-password"
        value={next}
        onChange={(event) => {
          setNext(event.target.value);
          clearError("newPassword");
        }}
        hint="12 to 128 characters. Spaces are kept as typed."
        error={errors.newPassword}
        inputRef={refs.newPassword}
      />
      <Field
        id="acc-confirm"
        label="Confirm new password"
        type="password"
        autoComplete="new-password"
        value={confirm}
        onChange={(event) => {
          setConfirm(event.target.value);
          clearError("confirm");
        }}
        error={errors.confirm}
        inputRef={refs.confirm}
      />
      <div className="flex flex-wrap items-center gap-gutter-md">
        <PrimaryButton type="submit" disabled={mutation.isPending}>
          {mutation.isPending ? "Saving…" : "Change password"}
        </PrimaryButton>
        <span className="font-caption text-caption text-light-on-surface-muted dark:text-dark-on-surface-muted">You will be signed out after changing it and need to sign in again.</span>
      </div>
    </form>
  );
}

const SECTION =
  "bg-light-surface dark:bg-dark-surface border border-light-outline dark:border-dark-outline rounded-[14px] shadow-sm p-gutter-lg sm:p-gutter-xl flex flex-col gap-gutter-lg";

export function AccountSettingsPage() {
  return (
    <div className="max-w-[720px] mx-auto flex flex-col gap-gutter-lg">
      <h1 className="font-title text-page-title-mobile sm:text-page-title">Account settings</h1>
      <section aria-labelledby="h-profile" className={SECTION}>
        <div className="flex flex-col gap-[2px]">
          <h2 id="h-profile" className="text-[16px] leading-[22px] font-semibold">
            Profile
          </h2>
          <p className="text-[11.5px] text-light-on-surface-muted dark:text-dark-on-surface-muted">Your sign-in email is fixed. You can change the name other people see on tickets.</p>
        </div>
        <ProfileForm />
      </section>
      <section aria-labelledby="h-password" className={SECTION}>
        <div className="flex flex-col gap-[2px]">
          <h2 id="h-password" className="text-[16px] leading-[22px] font-semibold">
            Change password
          </h2>
          <p className="text-[11.5px] text-light-on-surface-muted dark:text-dark-on-surface-muted">Enter your current password, then choose a new one.</p>
        </div>
        <PasswordForm />
      </section>
    </div>
  );
}
