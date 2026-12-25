"use client";
import { Printer } from "lucide-react";
import Link from "next/link";
import { button } from "../../../ui.tsx";

export function PrintTrigger({ backHref }: { backHref: string }) {
  return (
    <div className="flex gap-2">
      <Link href={backHref} className={button("secondary", "sm")}>
        Back
      </Link>
      <button type="button" onClick={() => window.print()} className={button("primary", "sm")}>
        <Printer className="h-3.5 w-3.5" aria-hidden />
        Print / Save PDF
      </button>
    </div>
  );
}
