export default function DocLoading() {
  return (
    <div
      role="status"
      className="flex h-dvh flex-col bg-surface"
      aria-busy="true"
      aria-label="Loading document"
    >
      <div className="flex h-12 items-center justify-between border-b border-stone-200 px-4">
        <div className="h-5 w-52 animate-pulse rounded bg-stone-200" />
        <div className="h-7 w-40 animate-pulse rounded-lg bg-stone-100" />
      </div>
      <div className="flex h-10 items-center gap-4 border-b border-stone-200 bg-stone-50 px-4">
        <div className="h-5 w-28 animate-pulse rounded bg-stone-200" />
        <div className="h-5 w-36 animate-pulse rounded bg-stone-200" />
        <div className="h-5 w-44 animate-pulse rounded bg-stone-200" />
      </div>
      <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-2">
        <div className="space-y-3 border-e border-stone-200 p-6">
          <div className="h-6 w-2/3 animate-pulse rounded bg-stone-200" />
          <div className="h-4 w-full animate-pulse rounded bg-stone-100" />
          <div className="h-4 w-5/6 animate-pulse rounded bg-stone-100" />
        </div>
        <div className="hidden space-y-4 p-8 lg:block">
          <div className="h-8 w-1/2 animate-pulse rounded bg-stone-200" />
          <div className="h-4 w-full animate-pulse rounded bg-stone-100" />
          <div className="h-4 w-4/5 animate-pulse rounded bg-stone-100" />
        </div>
      </div>
    </div>
  );
}
