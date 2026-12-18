import Link from "next/link";

export default function NotFound() {
  return (
    <div className="grid h-dvh place-items-center px-6 text-center">
      <div>
        <p className="text-[12px] font-medium tracking-wide text-muted-foreground uppercase">404</p>
        <h1 className="mt-2 text-[20px] font-semibold tracking-[-0.02em]">Page not found · الصفحة غير موجودة</h1>
        <Link href="/dashboard" className="mt-5 inline-flex h-8 items-center rounded-md border border-border bg-card px-3 text-[13px] font-medium shadow-xs hover:bg-accent">
          Dashboard
        </Link>
      </div>
    </div>
  );
}
