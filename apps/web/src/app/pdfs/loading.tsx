export default function SimplePageLoading() {
  return (
    <div
      role="status"
      className="mx-auto max-w-6xl space-y-4 px-6 py-8"
      aria-busy="true"
      aria-label="Loading"
    >
      <div className="h-7 w-48 animate-pulse rounded bg-stone-200" />
      <div className="h-4 w-80 animate-pulse rounded bg-stone-100" />
      <div className="h-32 animate-pulse rounded-xl border border-stone-200 bg-surface" />
    </div>
  );
}
