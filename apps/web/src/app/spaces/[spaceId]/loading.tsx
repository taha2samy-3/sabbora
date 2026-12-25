export default function SpaceLoading() {
  return (
    <div
      role="status"
      className="mx-auto max-w-6xl space-y-6 px-6 py-8"
      aria-busy="true"
      aria-label="Loading workspace"
    >
      <div className="flex items-center justify-between gap-4">
        <div className="space-y-2">
          <div className="h-7 w-40 animate-pulse rounded-md bg-stone-200" />
          <div className="h-4 w-72 animate-pulse rounded-md bg-stone-100" />
        </div>
        <div className="flex gap-2">
          <div className="h-9 w-52 animate-pulse rounded-lg bg-stone-100" />
          <div className="h-9 w-36 animate-pulse rounded-lg bg-stone-200" />
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        {["f1", "f2", "f3"].map((k) => (
          <div
            key={k}
            className="h-14 animate-pulse rounded-xl border border-stone-200 bg-surface"
          />
        ))}
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {["c1", "c2", "c3", "c4", "c5", "c6", "c7", "c8"].map((k) => (
          <div key={k} className="overflow-hidden rounded-xl border border-stone-200 bg-surface">
            <div className="aspect-[16/10] animate-pulse bg-stone-100" />
            <div className="space-y-2 p-3">
              <div className="h-4 w-3/4 animate-pulse rounded bg-stone-200" />
              <div className="h-3 w-1/2 animate-pulse rounded bg-stone-100" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
