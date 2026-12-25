import { requireUser } from "../../lib/session.ts";
import { AppHeader } from "../app-header.tsx";
import { Page, PageHeader } from "../ui.tsx";
import { PropertiesView } from "./properties-view.tsx";

export default async function PropertiesPage() {
  const { user } = await requireUser("/properties");
  return (
    <>
      <AppHeader user={user} />
      <Page>
        <PageHeader
          title="Properties & Tags"
          description="Audit tags and statuses across accessible boards and docs, or rename and merge duplicate tags globally."
        />
        <PropertiesView />
      </Page>
    </>
  );
}
