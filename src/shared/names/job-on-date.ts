export type Job = { startDate: string | null };

/**
 * The jobs a record of `recordDate` can belong to that started last: one, or
 * more when they started on the same day or none has a start date. Dates are
 * YYYY-MM-DD. A null `recordDate` leaves out no job.
 */
export function latestJobs<T extends Job>(
  jobs: readonly T[],
  recordDate: string | null,
): T[] {
  const started = jobs.filter(
    ({ startDate }) =>
      startDate === null || recordDate === null || startDate <= recordDate,
  );
  const last = started.reduce<string | null>(
    (latest, { startDate }) =>
      startDate !== null && (latest === null || startDate > latest)
        ? startDate
        : latest,
    null,
  );
  return started.filter(({ startDate }) => startDate === last);
}
