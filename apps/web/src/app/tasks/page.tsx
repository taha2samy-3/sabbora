import { requireUser } from "../../lib/session.ts";
import { AppHeader } from "../app-header.tsx";
import { Page, PageHeader } from "../ui.tsx";
import { TasksView } from "./tasks-view.tsx";

export default async function TasksPage() {
  const { user } = await requireUser("/tasks");
  return (
    <>
      <AppHeader user={user} />
      <Page>
        <PageHeader
          title="Tasks"
          description="All Markdown checkboxes across accessible docs and daily notes. Checking a box writes straight back to the source doc."
        />
        <TasksView />
      </Page>
    </>
  );
}
