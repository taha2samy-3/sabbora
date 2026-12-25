export default function BoardLoading() {
  return (
    <div
      role="status"
      className="flex h-dvh flex-col bg-surface"
      aria-busy="true"
      aria-label="Loading board"
    >
      <div className="flex h-12 items-center justify-between border-b border-stone-200 px-4">
        <div className="h-5 w-48 animate-pulse rounded bg-stone-200" />
        <div className="flex gap-2">
          <div className="h-7 w-7 animate-pulse rounded bg-stone-100" />
          <div className="h-7 w-7 animate-pulse rounded bg-stone-100" />
          <div className="h-7 w-20 animate-pulse rounded-lg bg-stone-200" />
        </div>
      </div>
      <div className="flex flex-1 items-center justify-center bg-canvas/40 text-sm text-stone-500">
        Loading board…
      </div>
    </div>
  );
}
