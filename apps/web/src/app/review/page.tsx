import { requireUser } from "../../lib/session.ts";
import { AppHeader } from "../app-header.tsx";
import { Page, PageHeader } from "../ui.tsx";
import { ReviewDeck } from "./review-deck.tsx";

export default async function ReviewPage() {
  const { user } = await requireUser("/review");
  return (
    <>
      <AppHeader user={user} />
      <Page>
        <PageHeader
          title="Spaced Repetition Review"
          description="SM-2 flashcards extracted automatically from docs tagged #review."
        />
        <ReviewDeck />
      </Page>
    </>
  );
}
