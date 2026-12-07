import { Link, useLocation } from "react-router";

import { roleHome } from "../../app/navigation";
import { useSession } from "../../session/session";

// Trang chưa có màn hình ở nhóm triển khai hiện tại. Nói rõ là chưa triển khai, không giả dữ liệu.
export function NotImplementedPage({ title }: { title: string }) {
  return (
    <section className="max-w-2xl flex flex-col gap-gutter-md" aria-labelledby="ni-title">
      <h1 id="ni-title" className="font-title text-page-title-mobile sm:text-page-title">
        {title}
      </h1>
      <div className="rounded-lg border border-light-outline dark:border-dark-outline bg-light-surface dark:bg-dark-surface p-gutter-xl">
        <p className="font-body text-body-md text-light-on-surface-muted dark:text-dark-on-surface-muted">This screen is not implemented yet. It will be added in a later release of the front end.</p>
      </div>
    </section>
  );
}

// Tài nguyên không tồn tại hoặc ngoài phạm vi: cùng một thông điệp, không lộ dữ liệu.
export function NotFoundPage() {
  const { user } = useSession();
  const location = useLocation();
  return (
    <div className="min-h-screen flex flex-col items-center justify-center gap-gutter-lg p-page-margin text-center bg-light-surface-subtle dark:bg-dark-surface-page text-light-on-surface dark:text-dark-on-surface">
      <h1 className="font-title text-page-title">Page not found</h1>
      <p className="font-body text-body-md text-light-on-surface-muted dark:text-dark-on-surface-muted" data-path={location.pathname}>
        The page doesn&apos;t exist or you don&apos;t have access to it.
      </p>
      <Link to={user ? roleHome(user.role) : "/login"} className="font-label text-label-md text-light-link dark:text-dark-link underline">
        {user ? "Back to workspace" : "Go to sign in"}
      </Link>
    </div>
  );
}
