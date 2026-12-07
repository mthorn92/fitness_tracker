import { connection } from "next/server";
import { Suspense } from "react";
import { Dashboard } from "@/components/Dashboard";
import { parseDashboardTab } from "@/components/dashboard-tab";
import { parseChartRange } from "@/lib/chart-range";
import { getDashboardPageData } from "@/lib/data";
import { isDatabaseUnavailable, probeDatabase } from "@/lib/db";
import { getExerciseBoard } from "@/lib/exercise-board";
import { todayIsoDate } from "@/lib/format";
import { listRideScores } from "@/lib/ride-scores";
import { listRunScores } from "@/lib/run-scores";
import { RIDES_TILE_FROM } from "@/lib/ride-tile";
import { RUNS_TILE_FROM } from "@/lib/run-tile";
import { loadExerciseActivities } from "@/lib/workouts";

export default function HomePage({ searchParams }: PageProps<"/">) {
  return (
    <Suspense fallback={<div className="min-h-dvh bg-background" />}>
      <DietDashboard searchParams={searchParams} />
    </Suspense>
  );
}

function DatabaseNotConnectedCard() {
  return (
    <div className="flex min-h-dvh items-center justify-center bg-zinc-950 p-6 text-zinc-100">
      <div className="max-w-md rounded-xl border border-zinc-700 bg-zinc-900 p-6 text-center shadow-lg">
        <p className="text-lg font-medium">Database not connected on this deployment</p>
        <p className="mt-2 text-sm text-zinc-400">Republish needed</p>
      </div>
    </div>
  );
}

async function DietDashboard({
  searchParams,
}: {
  searchParams: PageProps<"/">["searchParams"];
}) {
  // Each request reads the database. Caching this page kept the food deficit stale after a log.
  await connection();
  const params = await searchParams;
  const date = typeof params.date === "string" ? params.date : undefined;
  const range = parseChartRange(params.range);
  const calendarToday = todayIsoDate("Australia/Melbourne");
  const trainingDate = date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : calendarToday;

  const dbStatus = await probeDatabase();
  if (dbStatus === "missing_url" || dbStatus === "unreachable") {
    return <DatabaseNotConnectedCard />;
  }

  let diet;
  let board;
  let activity;
  let runs;
  let rides;
  try {
    [diet, board, activity, runs, rides] = await Promise.all([
      getDashboardPageData(date, range),
      getExerciseBoard(trainingDate),
      loadExerciseActivities(trainingDate),
      listRunScores({ from: RUNS_TILE_FROM }),
      listRideScores({ from: RIDES_TILE_FROM }),
    ]);
  } catch (error) {
    if (isDatabaseUnavailable(error)) {
      return <DatabaseNotConnectedCard />;
    }
    throw error;
  }

  return (
    <Dashboard
      initialTab={parseDashboardTab(params.tab)}
      initialRange={range}
      updated={diet.data.generated_label}
      data={diet.data}
      foods={diet.log.foods}
      board={board}
      workouts={activity.workouts}
      workoutMovingTimes={activity.movingTimeByStravaId}
      runs={runs}
      rides={rides}
      today={calendarToday}
    />
  );
}
