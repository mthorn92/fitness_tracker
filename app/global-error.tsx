"use client";

function databaseMessage(message: string): boolean {
  return /DATABASE_URL missing|database unreachable|database_unavailable/i.test(message);
}

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const dbDown = databaseMessage(error.message ?? "");

  return (
    <html lang="en-AU">
      <body className="min-h-full bg-[#121314] text-[#f6f4f0] antialiased">
        <main className="mx-auto flex min-h-screen max-w-md flex-col items-center justify-center gap-4 px-4 text-center">
          <h1 className="text-lg font-semibold">
            {dbDown ? "Can't reach the database right now" : "Something went wrong"}
          </h1>
          <p className="text-sm text-[#a8a6a1]">
            {dbDown
              ? "The app could not connect to its data store. Reload when the connection is back."
              : "Try reloading the page."}
          </p>
          <button
            type="button"
            onClick={() => reset()}
            className="rounded-full border border-[#3a3937] bg-[#1c1b19] px-4 py-2 text-sm font-medium hover:bg-[#2a2927]"
          >
            Reload
          </button>
        </main>
      </body>
    </html>
  );
}