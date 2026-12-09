import { useMutation } from "@tanstack/react-query";
import { type FormEvent, useRef, useState } from "react";
import { Navigate, useSearchParams } from "react-router";

import { roleHome } from "../../app/navigation";
import { login } from "../../api/endpoints/auth";
import { ApiError, NetworkError, isIgnorable } from "../../api/errors";
import { session, useSession } from "../../session/session";
import { ThemeSwitch } from "../../ui/AppShell";
import { Banner, Field, Logo, PrimaryButton } from "../../ui/primitives";
import { DEMO_ACCOUNTS } from "./demoAccounts";

const NOTICES: Record<string, string> = {
  name_changed: "Your display name was updated. Sign in again to continue.",
  password_changed: "Your password was changed. Sign in again with your new password.",
};

// Lỗi đăng nhập hiện chung cho email sai, mật khẩu sai và tài khoản không hoạt động (INVALID_CREDENTIALS).
function loginErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === "RATE_LIMITED") {
      const wait = error.retryAfterSeconds ? ` Try again in about ${Math.ceil(error.retryAfterSeconds / 60)} min.` : "";
      return `Too many sign-in attempts. Please wait a moment and try again.${wait}`;
    }
    if (error.code === "INVALID_CREDENTIALS") return "Invalid email or password.";
    return "Something went wrong on our side. Try again.";
  }
  if (error instanceof NetworkError) return "Can't reach the server. Check your connection and try again.";
  return "Something went wrong. Try again.";
}

export function LoginPage() {
  const current = useSession();
  const [params] = useSearchParams();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [errors, setErrors] = useState<{ email?: string; password?: string }>({});
  const [formError, setFormError] = useState<string | null>(null);
  const inFlight = useRef(false);
  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);

  const mutation = useMutation({
    mutationFn: ({ email: e, password: p }: { email: string; password: string }) => login(e, p),
    onSuccess: ({ data }) => session.signIn(data.accessToken, data.user),
    onError: (error) => {
      if (isIgnorable(error)) return;
      // 422 VALIDATION_ERROR: lỗi đúng trường theo error.details, giữ giá trị đã nhập, focus trường lỗi đầu tiên.
      if (error instanceof ApiError && error.status === 422 && error.code === "VALIDATION_ERROR") {
        const emailMessage = error.fieldMessage("email");
        const passwordMessage = error.fieldMessage("password");
        if (emailMessage || passwordMessage) {
          setErrors({ ...(emailMessage ? { email: emailMessage } : {}), ...(passwordMessage ? { password: passwordMessage } : {}) });
          (emailMessage ? emailRef : passwordRef).current?.focus();
          return;
        }
        setFormError("Check the information you entered and try again.");
        return;
      }
      setFormError(loginErrorMessage(error));
    },
    onSettled: () => {
      inFlight.current = false;
    },
  });

  if (current.status === "authenticated" && current.user) return <Navigate to={roleHome(current.user.role)} replace />;

  const notice = NOTICES[params.get("notice") ?? ""];
  const expired = !notice && params.get("expired") === "1";

  // Chỉ điền email: không chạm vào mật khẩu đã nhập, xóa lỗi cũ của ô email và chuyển focus sang ô mật khẩu.
  function fillDemoEmail(demoEmail: string) {
    setEmail(demoEmail);
    setErrors((prev) => ({ ...prev, email: undefined }));
    setFormError(null);
    passwordRef.current?.focus();
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (inFlight.current) return;
    const trimmedEmail = email.trim();
    const nextErrors: { email?: string; password?: string } = {};
    if (!trimmedEmail) nextErrors.email = "Enter your email.";
    if (!password) nextErrors.password = "Enter your password.";
    setErrors(nextErrors);
    setFormError(null);
    if (nextErrors.email) return void emailRef.current?.focus();
    if (nextErrors.password) return void passwordRef.current?.focus();
    inFlight.current = true;
    mutation.mutate({ email: trimmedEmail, password });
  }

  return (
    <div className="min-h-screen relative bg-light-surface-secondary dark:bg-dark-surface-page text-light-on-surface dark:text-dark-on-surface">
      <div className="absolute right-page-margin-mobile top-page-margin-mobile sm:right-page-margin sm:top-page-margin">
        <ThemeSwitch bordered />
      </div>
      <main className="min-h-screen flex flex-col items-center justify-center p-page-margin-mobile sm:p-page-margin">
        <div className="w-full max-w-[400px] bg-light-surface dark:bg-dark-surface border border-light-outline dark:border-dark-outline rounded-lg shadow-sm p-gutter-xl sm:p-section">
          <div className="flex flex-col items-center text-center mb-gutter-xl">
            <div className="flex items-center gap-gutter-sm mb-gutter-md">
              <div className="w-[40px] h-[40px] rounded-md bg-light-selected dark:bg-dark-selected flex items-center justify-center">
                <Logo />
              </div>
              <span className="font-title text-panel-title">Helpdesk</span>
            </div>
            <h1 className="font-title text-page-title">Sign in</h1>
          </div>

          <form className="flex flex-col gap-gutter-lg" onSubmit={onSubmit} noValidate>
            {notice ? <Banner tone="success">{notice}</Banner> : null}
            {expired ? <Banner tone="warning">Your session expired. Sign in again to continue.</Banner> : null}
            {formError ? <Banner tone="danger">{formError}</Banner> : null}

            <Field
              id="email"
              label="Email"
              type="email"
              autoComplete="username"
              placeholder="name@company.com"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              error={errors.email}
              inputRef={emailRef}
            />
            <Field
              id="password"
              label="Password"
              type="password"
              autoComplete="current-password"
              placeholder="Enter your password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              error={errors.password}
              inputRef={passwordRef}
            />
            <PrimaryButton type="submit" disabled={mutation.isPending} className="mt-gutter-xs">
              {mutation.isPending ? "Signing in..." : "Sign in"}
            </PrimaryButton>
          </form>

          <section aria-labelledby="demo-accounts-title" className="mt-gutter-xl pt-gutter-xl border-t border-light-outline dark:border-dark-outline">
            <h2 id="demo-accounts-title" className="font-label text-label-md font-semibold text-light-on-surface dark:text-dark-on-surface mb-gutter-sm">
              Tài khoản dùng thử
            </h2>
            <ul className="flex flex-col gap-gutter-sm">
              {DEMO_ACCOUNTS.map((account) => (
                <li key={account.role}>
                  <button
                    type="button"
                    onClick={() => fillDemoEmail(account.email)}
                    className="w-full min-h-[44px] sm:min-h-[40px] px-gutter-md py-gutter-xs flex flex-col items-start justify-center text-left rounded-sm border border-light-outline dark:border-dark-outline bg-light-surface dark:bg-dark-surface hover:bg-light-surface-secondary dark:hover:bg-dark-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-focus-ring dark:focus-visible:ring-dark-focus-ring"
                  >
                    <span className="font-label text-label-md font-semibold text-light-on-surface dark:text-dark-on-surface">{account.label}</span>
                    <span className="font-caption text-caption text-light-on-surface-muted dark:text-dark-on-surface-muted break-all">{account.email}</span>
                  </button>
                </li>
              ))}
            </ul>
            <p className="mt-gutter-sm font-caption text-caption text-light-on-surface-muted dark:text-dark-on-surface-muted">
              Mật khẩu dùng thử được cung cấp kèm hồ sơ ứng tuyển.
            </p>
          </section>
        </div>
      </main>
    </div>
  );
}
