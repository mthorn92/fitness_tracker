"use client";

import { useEffect } from "react";

function databaseMessage(message: string): boolean {
  return /DATABASE_URL missing|database unreachable|database_unavailable/i.test(message);
}

export default function Error({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  const dbDown = databaseMessage(error.message ?? "");

  return (
    <main className="mx-auto flex min-h-[50vh] max-w-md flex-col items-center justify-center gap-4 px-4 text-center">
      <h1 className="text-lg font-semibold text-foreground">
        {dbDown ? "Can't reach the database right now" : "Something went wrong"}
      </h1>
      <p className="text-sm text-[var(--muted)]">
        {dbDown
          ? "The app could not connect to its data store. Reload when the connection is back."
          : "Try reloading the page. If this keeps happening, check back shortly."}
      </p>
      <button
        type="button"
        onClick={() => reset()}
        className="rounded-full border border-[var(--line)] bg-[var(--surface)] px-4 py-2 text-sm font-medium text-foreground hover:bg-[var(--surface-2)]"
      >
        Reload
      </button>
    </main>
  );
}