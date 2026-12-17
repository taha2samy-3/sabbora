import { button } from "./ui.tsx";

export function LogoutButton() {
  return (
    <form action="/auth/logout" method="post">
      <button type="submit" className={button("secondary")}>
        Sign out
      </button>
    </form>
  );
}
