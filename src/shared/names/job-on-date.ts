export type Job = {
  id: string;
  title: string | null;
  /** YYYY-MM-DD, or null when the job has no start that is a full date. */
  startDate: string | null;
  /** YYYY-MM-DD, or null when the job has no end that is a full date. */
  endDate: string | null;
};

/**
 * A record's date as the matcher compares it (design decision 19): its last
 * day with a start, and its first day with an end. A full date is both.
 */
export type RecordDay = {
  kind: "filed" | "event";
  first: string;
  last: string;
};

/**
 * True when the value is a full calendar day that exists, with or without a
 * time: `2023-12-04` and `2023-12-04T08:00:00Z`, not `2023`, `2023-12`,
 * `2023-02-30` or `2023-13-01`.
 */
export function isRealDay(value: string): boolean {
  return (
    /^\d{4}-\d{2}-\d{2}/.test(value) && readRecordDate(value).date !== null
  );
}

/**
 * A record's date as YYYY-MM-DD. `date` is the last day of a year or a month,
 * because an officer is left out only when the job certainly started after the
 * record, and `first` is its first day, compared with an end. Both are null
 * for a value that is not a real date; `skipped` is true when that value is not
 * blank. A value with a time gives the calendar day as written: its time and
 * any time zone offset are ignored, not converted.
 */
export function readRecordDate(value: string | null): {
  date: string | null;
  first: string | null;
  skipped: boolean;
} {
  const text = value?.trim() ?? "";
  if (text === "") return { date: null, first: null, skipped: false };
  const parts =
    /^(\d{4})(?:-(\d{2})(?:-(\d{2})(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?)?)?$/.exec(
      text,
    );
  if (parts === null) return { date: null, first: null, skipped: true };
  const [, year, month, day] = parts;
  const lastDay = new Date(
    Date.UTC(Number(year), Number(month ?? "12"), 0),
  ).getUTCDate();
  const real =
    (month === undefined || (Number(month) >= 1 && Number(month) <= 12)) &&
    (day === undefined || (Number(day) >= 1 && Number(day) <= lastDay));
  if (!real) return { date: null, first: null, skipped: true };
  return {
    date: `${year}-${month ?? "12"}-${day ?? String(lastDay).padStart(2, "0")}`,
    first: `${year}-${month ?? "01"}-${day ?? "01"}`,
    skipped: false,
  };
}

/** Whether a job had started by the record's last day. */
export function startedBy(job: Job, on: RecordDay | null): boolean {
  return job.startDate === null || on === null || job.startDate <= on.last;
}

// The day `years` before `date`; 29 February becomes 28 February.
function yearsBefore(date: string, years: number): string {
  const [year, month, day] = date.split("-").map(Number) as [
    number,
    number,
    number,
  ];
  const last = new Date(Date.UTC(year - years, month, 0)).getUTCDate();
  return [
    String(year - years).padStart(4, "0"),
    String(month).padStart(2, "0"),
    String(Math.min(day, last)).padStart(2, "0"),
  ].join("-");
}

/**
 * Whether a job is in range on the record's date (design decision 2): it had
 * started by then and, for a `filed` date, it ended no longer before the first
 * day than the filing period of the agency's state. `filingYears` is asked only
 * for a `filed` date and a job with an end; it throws when there is none.
 */
export function inRange(
  job: Job,
  on: RecordDay | null,
  filingYears: () => number,
): boolean {
  if (!startedBy(job, on)) return false;
  if (on === null || on.kind === "event" || job.endDate === null) return true;
  return job.endDate >= yearsBefore(on.first, filingYears());
}

/**
 * The earliest start among a person's jobs that had started by the record's
 * date, in range or not (design decision 23.2). Undefined when none of them has
 * a start date.
 */
export function serviceStart(
  jobs: readonly Job[],
  on: RecordDay | null,
): string | undefined {
  return jobs
    .flatMap((job) =>
      job.startDate !== null && startedBy(job, on) ? [job.startDate] : [],
    )
    .sort()[0];
}

const NOT_OFFICER_JOBS = new Set(["Jailer", "Telecommunications Operator"]);
const rank = ({ title }: Job) =>
  title === "Peace Officer" ? 0 : NOT_OFFICER_JOBS.has(title ?? "") ? 2 : 1;

/**
 * The one job of a person that a record belongs to (design decision 16): of the
 * jobs in range, the one that started last. A job with a start date comes
 * before one without. Of several that started on the same day it is the Peace
 * Officer job, then one that is not Jailer or Telecommunications Operator, then
 * the first by ID.
 */
export function jobOnDate<T extends Job>(
  jobs: readonly T[],
  on: RecordDay | null,
  filingYears: () => number,
): T | undefined {
  return jobs
    .filter((job) => inRange(job, on, filingYears))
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
