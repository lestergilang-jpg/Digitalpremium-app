export type StatisticFilterType =
  | 'realtime'
  | 'today'
  | 'yesterday'
  | 'last_7_days'
  | 'last_30_days'
  | 'custom_day'
  | 'custom_week'
  | 'custom_month'
  | 'custom_year';

export type ChartGranularity = 'hour' | 'day' | 'month';

export interface StatisticParams {
  filter?: StatisticFilterType;
  date?: string;
  start_date?: string;
  end_date?: string;
  year?: string;
  month?: string;
  product_variant_id?: string;
  platform?: string;
}

export interface ResolvedStatisticDateRange {
  start: Date;
  end: Date;
  prevStart: Date | null;
  prevEnd: Date | null;
  granularity: ChartGranularity;
}

const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;

export function toWIBDate(date: Date): Date {
  return new Date(date.getTime() + WIB_OFFSET_MS);
}

export function fromWIBToUTC(date: Date): Date {
  return new Date(date.getTime() - WIB_OFFSET_MS);
}

/** Resolves a WIB-aligned date window and comparison period for dashboard analytics. */
export function resolveStatisticDateRange(
  params: StatisticParams,
): ResolvedStatisticDateRange {
  const now = new Date();
  const nowWIB = toWIBDate(now);

  const todayStartWIB = new Date(
    Date.UTC(nowWIB.getUTCFullYear(), nowWIB.getUTCMonth(), nowWIB.getUTCDate()),
  );

  const filter: StatisticFilterType = params.filter ?? 'today';

  let startWIB: Date;
  let endWIB: Date;
  let prevStartWIB: Date | null = null;
  let prevEndWIB: Date | null = null;
  let granularity: ChartGranularity = 'hour';

  switch (filter) {
    case 'realtime':
    case 'today': {
      startWIB = new Date(todayStartWIB);
      endWIB = nowWIB;

      prevStartWIB = new Date(todayStartWIB);
      prevStartWIB.setUTCDate(prevStartWIB.getUTCDate() - 1);
      prevEndWIB = new Date(nowWIB);
      prevEndWIB.setUTCDate(prevEndWIB.getUTCDate() - 1);
      granularity = 'hour';
      break;
    }
    case 'yesterday': {
      startWIB = new Date(todayStartWIB);
      startWIB.setUTCDate(startWIB.getUTCDate() - 1);
      endWIB = new Date(todayStartWIB);
      endWIB.setUTCMilliseconds(-1);

      prevStartWIB = new Date(startWIB);
      prevStartWIB.setUTCDate(prevStartWIB.getUTCDate() - 1);
      prevEndWIB = new Date(startWIB);
      prevEndWIB.setUTCMilliseconds(-1);
      granularity = 'hour';
      break;
    }
    case 'last_7_days': {
      startWIB = new Date(todayStartWIB);
      startWIB.setUTCDate(startWIB.getUTCDate() - 7);
      endWIB = nowWIB;

      prevStartWIB = new Date(startWIB);
      prevStartWIB.setUTCDate(prevStartWIB.getUTCDate() - 7);
      prevEndWIB = new Date(startWIB);
      prevEndWIB.setUTCMilliseconds(-1);
      granularity = 'day';
      break;
    }
    case 'last_30_days': {
      startWIB = new Date(todayStartWIB);
      startWIB.setUTCDate(startWIB.getUTCDate() - 30);
      endWIB = nowWIB;

      prevStartWIB = new Date(startWIB);
      prevStartWIB.setUTCDate(prevStartWIB.getUTCDate() - 30);
      prevEndWIB = new Date(startWIB);
      prevEndWIB.setUTCMilliseconds(-1);
      granularity = 'day';
      break;
    }
    case 'custom_day': {
      if (params.date) {
        const [y, m, d] = params.date.split('-');
        startWIB = new Date(
          Date.UTC(Number.parseInt(y, 10), Number.parseInt(m, 10) - 1, Number.parseInt(d, 10)),
        );
      } else {
        startWIB = new Date(todayStartWIB);
      }
      endWIB = new Date(startWIB);
      endWIB.setUTCDate(endWIB.getUTCDate() + 1);
      endWIB.setUTCMilliseconds(-1);

      prevStartWIB = new Date(startWIB);
      prevStartWIB.setUTCDate(prevStartWIB.getUTCDate() - 1);
      prevEndWIB = new Date(startWIB);
      prevEndWIB.setUTCMilliseconds(-1);
      granularity = 'hour';
      break;
    }
    case 'custom_week': {
      startWIB = params.start_date
        ? new Date(`${params.start_date}T00:00:00.000Z`)
        : new Date(todayStartWIB);
      endWIB = params.end_date
        ? new Date(`${params.end_date}T23:59:59.999Z`)
        : new Date(nowWIB);

      const diffDays = Math.round(
        (endWIB.getTime() - startWIB.getTime()) / (1000 * 60 * 60 * 24),
      );
      prevStartWIB = new Date(startWIB);
      prevStartWIB.setUTCDate(prevStartWIB.getUTCDate() - diffDays);
      prevEndWIB = new Date(startWIB);
      prevEndWIB.setUTCMilliseconds(-1);
      granularity = 'day';
      break;
    }
    case 'custom_month': {
      const yr = params.year
        ? Number.parseInt(params.year, 10)
        : nowWIB.getUTCFullYear();
      const mo = params.month
        ? Number.parseInt(params.month, 10) - 1
        : nowWIB.getUTCMonth();
      startWIB = new Date(Date.UTC(yr, mo, 1));
      endWIB = new Date(Date.UTC(yr, mo + 1, 0, 23, 59, 59, 999));

      prevStartWIB = new Date(Date.UTC(yr, mo - 1, 1));
      if (yr === nowWIB.getUTCFullYear() && mo === nowWIB.getUTCMonth()) {
        const prevMonthMaxDays = new Date(Date.UTC(yr, mo, 0)).getUTCDate();
        const targetDay = Math.min(nowWIB.getUTCDate(), prevMonthMaxDays);
        prevEndWIB = new Date(
          Date.UTC(
            yr,
            mo - 1,
            targetDay,
            nowWIB.getUTCHours(),
            nowWIB.getUTCMinutes(),
            nowWIB.getUTCSeconds(),
            nowWIB.getUTCMilliseconds(),
          ),
        );
      } else {
        prevEndWIB = new Date(Date.UTC(yr, mo, 0, 23, 59, 59, 999));
      }
      granularity = 'day';
      break;
    }
    case 'custom_year': {
      const yr = params.year
        ? Number.parseInt(params.year, 10)
        : nowWIB.getUTCFullYear();
      startWIB = new Date(Date.UTC(yr, 0, 1));
      endWIB = new Date(Date.UTC(yr, 11, 31, 23, 59, 59, 999));

      prevStartWIB = new Date(Date.UTC(yr - 1, 0, 1));
      if (yr === nowWIB.getUTCFullYear()) {
        const isLeapYear = (y: number) => new Date(y, 1, 29).getMonth() === 1;
        const targetMo = nowWIB.getUTCMonth();
        let targetDay = nowWIB.getUTCDate();
        if (targetMo === 1 && targetDay === 29 && !isLeapYear(yr - 1)) {
          targetDay = 28;
        }
        prevEndWIB = new Date(
          Date.UTC(
            yr - 1,
            targetMo,
            targetDay,
            nowWIB.getUTCHours(),
            nowWIB.getUTCMinutes(),
            nowWIB.getUTCSeconds(),
            nowWIB.getUTCMilliseconds(),
          ),
        );
      } else {
        prevEndWIB = new Date(Date.UTC(yr - 1, 11, 31, 23, 59, 59, 999));
      }
      granularity = 'month';
      break;
    }
    default:
      startWIB = new Date(todayStartWIB);
      endWIB = nowWIB;
      granularity = 'hour';
  }

  return {
    start: fromWIBToUTC(startWIB),
    end: fromWIBToUTC(endWIB),
    prevStart: prevStartWIB ? fromWIBToUTC(prevStartWIB) : null,
    prevEnd: prevEndWIB ? fromWIBToUTC(prevEndWIB) : null,
    granularity,
  };
}
