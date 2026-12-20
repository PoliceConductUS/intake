export type Job = {
  id: string;
  title: string | null;
  startDate: string | null;
};

/**
 * A record's date as YYYY-MM-DD. A year or a month is its last day, because an
 * officer is left out only when the job certainly started after the record.
 * `date` is null for a value that is not a real date; `skipped` is true when
 * that value is not blank.
 */
export function readRecordDate(value: string | null): {
  date: string | null;
  skipped: boolean;
} {
  const text = value?.trim() ?? "";
  if (text === "") return { date: null, skipped: false };
  const parts =
    /^(\d{4})(?:-(\d{2})(?:-(\d{2})(?:[T ]\d{2}:\d{2}.*)?)?)?$/.exec(text);
  if (parts === null) return { date: null, skipped: true };
  const [, year, month = "12", day] = parts;
  const lastDay = new Date(Date.UTC(Number(year), Number(month), 0));
  const real =
    Number(month) >= 1 &&
    Number(month) <= 12 &&
    (day === undefined ||
      (Number(day) >= 1 && Number(day) <= lastDay.getUTCDate()));
  if (!real) return { date: null, skipped: true };
  return {
    date: `${year}-${month}-${day ?? String(lastDay.getUTCDate()).padStart(2, "0")}`,
    skipped: false,
  };
}

/** Whether a job can belong to a record of `date`, which is YYYY-MM-DD or null. */
export function startedBy(job: Job, date: string | null): boolean {
  return job.startDate === null || date === null || job.startDate <= date;
}

const NOT_OFFICER_JOBS = new Set(["Jailer", "Telecommunications Operator"]);
const rank = ({ title }: Job) =>
  title === "Peace Officer" ? 0 : NOT_OFFICER_JOBS.has(title ?? "") ? 2 : 1;

/**
 * The one job of a person that a record of `date` belongs to: the one that
 * started last by then. A job with a start date comes before one without. Of
 * several that started on the same day it is the Peace Officer job, then one
 * that is not Jailer or Telecommunications Operator, then the first by ID.
 */
export function jobOnDate<T extends Job>(
  jobs: readonly T[],
  date: string | null,
): T | undefined {
  return jobs
    .filter((job) => startedBy(job, date))
    .sort((left, right) => {
      if (left.startDate !== right.startDate) {
        if (left.startDate === null) return 1;
        if (right.startDate === null) return -1;
        return left.startDate < right.startDate ? 1 : -1;
      }
      return (
        rank(left) - rank(right) ||
        (left.id < right.id ? -1 : left.id > right.id ? 1 : 0)
      );
    })[0];
}
