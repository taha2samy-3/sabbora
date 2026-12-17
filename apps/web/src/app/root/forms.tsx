"use client";
import { useActionState } from "react";
import { Alert, buttonClass, inputClass } from "../ui.tsx";
import { confirmTotp, type FormState, rootLogin, setupRootPassword } from "./actions.ts";

function Field({
  label,
  ...props
}: { label: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className="flex flex-col gap-1 text-sm">
      <span className="text-stone-600">{label}</span>
      <input className={inputClass} {...props} />
    </label>
  );
}

export function RootLoginForm() {
  const [state, action, pending] = useActionState<FormState, FormData>(rootLogin, undefined);
  return (
    <form action={action} className="flex flex-col gap-4">
      {state?.error && <Alert>{state.error}</Alert>}
      <Field label="Email" name="email" type="email" autoComplete="username" required />
      <Field
        label="Password"
        name="password"
        type="password"
        autoComplete="current-password"
        required
      />
      <Field
        label="Authenticator code (leave empty before TOTP is set up)"
        name="code"
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="[0-9 ]*"
        maxLength={7}
      />
      <button type="submit" className={buttonClass} disabled={pending}>
        Sign in as root
      </button>
    </form>
  );
}

export function SetupForm({ token }: { token: string }) {
  const [state, action, pending] = useActionState<FormState, FormData>(
    setupRootPassword,
    undefined,
  );
  return (
    <form action={action} className="flex flex-col gap-4">
      {state?.error && <Alert>{state.error}</Alert>}
      <input type="hidden" name="token" value={token} />
      <Field
        label="New root password (12+ characters)"
        name="password"
        type="password"
        autoComplete="new-password"
        minLength={12}
        required
      />
      <Field
        label="Confirm password"
        name="confirm"
        type="password"
        autoComplete="new-password"
        minLength={12}
        required
      />
      <button type="submit" className={buttonClass} disabled={pending}>
        Set password
      </button>
    </form>
  );
}

export function TotpForm() {
  const [state, action, pending] = useActionState<FormState, FormData>(confirmTotp, undefined);
  return (
    <form action={action} className="flex flex-col gap-4">
      {state?.error && <Alert>{state.error}</Alert>}
      <Field
        label="6-digit code from your authenticator app"
        name="code"
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="[0-9 ]*"
        maxLength={7}
        required
      />
      <button type="submit" className={buttonClass} disabled={pending}>
        Confirm and continue
      </button>
    </form>
  );
}
