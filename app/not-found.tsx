import Link from "next/link";

export const metadata = {
  title: "Page not found - MPRNT",
};

export default function NotFound() {
  return (
    <main className="flex min-h-[100dvh] flex-col items-center justify-center gap-6 bg-surface px-6 py-12 text-center">
      <p className="text-sm font-semibold uppercase tracking-widest text-primary">404</p>
      <h1 className="text-2xl font-bold text-text">This page doesn&apos;t exist</h1>
      <p className="max-w-xs text-sm text-text-muted">
        The link may be out of date. You can start a new print from the home page.
      </p>
      <Link
        href="/"
        className="rounded-xl bg-primary px-6 py-3 text-base font-semibold text-surface hover:bg-primary-dark"
      >
        Back to home
      </Link>
    </main>
  );
}
