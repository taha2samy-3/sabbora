export default function GraphLoading() {
  return (
    <div
      role="status"
      className="flex h-dvh flex-col bg-surface"
      aria-busy="true"
      aria-label="Loading graph"
    >
      <div className="h-14 border-b border-stone-200 bg-surface" />
      <div className="flex flex-1 items-center justify-center text-sm text-stone-500">
        Loading knowledge graph…
      </div>
    </div>
  );
}
