export default function ReviewLoading() {
  return (
    <div
      role="status"
      className="mx-auto max-w-6xl space-y-4 px-6 py-8"
      aria-busy="true"
      aria-label="Loading review"
    >
      <div className="h-7 w-56 animate-pulse rounded bg-stone-200" />
      <div className="mx-auto h-64 max-w-xl animate-pulse rounded-2xl border border-stone-200 bg-surface" />
    </div>
  );
}
