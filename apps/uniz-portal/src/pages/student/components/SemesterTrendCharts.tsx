import {
  Area,
  AreaChart,
  Bar,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { TrendingDown, TrendingUp } from "lucide-react";
import { cn } from "@/lib/utils";
import { SectionHead, overviewCardClass } from "@/components/ui/overview";

export type TrendPoint = {
  semesterId: string;
  label: string;
  sgpa: number | null;
  cgpa: number | null;
  attendancePct: number | null;
  inProgress: boolean;
};

const MIN_ATTENDANCE = 75;
const axisTick = { fontSize: 12, fill: "var(--text-3)" } as const;

type TipEntry = { payload: TrendPoint };

function ChartTip({
  active,
  payload,
  mode,
}: {
  active?: boolean;
  payload?: TipEntry[];
  mode: "grades" | "attendance";
}) {
  const point = active ? payload?.[0]?.payload : undefined;
  if (!point) return null;
  return (
    <div className="rounded-md border border-border bg-surface px-3 py-2 text-small shadow-md">
      <p className="font-semibold text-head">{point.label}</p>
      {mode === "grades" ? (
        point.sgpa === null ? (
          <p className="mt-1 text-text-2">In progress</p>
        ) : (
          <dl className="mt-1 space-y-0.5 tabular-nums text-text-2">
            <div className="flex justify-between gap-6">
              <dt>SGPA</dt>
              <dd className="font-semibold text-head">
                {point.sgpa.toFixed(2)}
              </dd>
            </div>
            <div className="flex justify-between gap-6">
              <dt>CGPA so far</dt>
              <dd className="font-semibold text-head">
                {point.cgpa?.toFixed(2) ?? "—"}
              </dd>
            </div>
          </dl>
        )
      ) : (
        <p className="mt-1 tabular-nums text-text-2">
          <span className="font-semibold text-head">
            {point.attendancePct?.toFixed(1)}%
          </span>{" "}
          attended
        </p>
      )}
    </div>
  );
}

function Delta({
  value,
  unit,
  since,
}: {
  value: number;
  unit: string;
  since: string;
}) {
  if (Math.abs(value) < 0.005) {
    return (
      <span className="text-small text-text-3">No change since {since}</span>
    );
  }
  const up = value > 0;
  const Icon = up ? TrendingUp : TrendingDown;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 text-small font-medium tabular-nums",
        up ? "text-success" : "text-warning",
      )}
    >
      <Icon size={16} strokeWidth={1.75} aria-hidden />
      {up ? "+" : "−"}
      {Math.abs(value).toFixed(unit === "%" ? 1 : 2)}
      {unit}
      <span className="font-normal text-text-3">since {since}</span>
    </span>
  );
}

function Swatch({ className, label }: { className: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-small text-text-2">
      <span
        className={cn("inline-block h-2.5 w-2.5 rounded-sm", className)}
        aria-hidden
      />
      {label}
    </span>
  );
}

function ChartCard({
  title,
  sub,
  headline,
  delta,
  legend,
  summary,
  children,
}: {
  title: string;
  sub: string;
  headline: string;
  delta: React.ReactNode;
  legend: React.ReactNode;
  summary: string;
  children: React.ReactNode;
}) {
  return (
    <section className={overviewCardClass} aria-label={title}>
      <SectionHead title={title} sub={sub} />
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <p className="font-sans text-[32px] font-semibold leading-10 tracking-[-0.01em] text-head tabular-nums">
          {headline}
        </p>
        {delta}
      </div>
      <div
        className="mt-4 h-[220px] w-full min-[821px]:h-[240px]"
        role="img"
        aria-label={summary}
      >
        {children}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1">
        {legend}
      </div>
    </section>
  );
}

export default function SemesterTrendCharts({
  trend,
  compact = false,
}: {
  trend: TrendPoint[];
  compact?: boolean;
}) {
  const graded = trend.filter((p) => p.sgpa !== null);
  const attended = trend.filter((p) => p.attendancePct !== null);

  const lastGrade = graded[graded.length - 1];
  const prevGrade = graded[graded.length - 2];
  const lastAtt = attended[attended.length - 1];
  const prevAtt = attended[attended.length - 2];

  const attValues = attended.map((p) => p.attendancePct as number);
  const attFloor = Math.max(
    0,
    Math.min(
      60,
      Math.floor((Math.min(...attValues, MIN_ATTENDANCE) - 5) / 10) * 10,
    ),
  );

  const gradeSummary = graded
    .map((p) => `${p.label} SGPA ${p.sgpa?.toFixed(2)}`)
    .join(", ");
  const attSummary = attended
    .map((p) => `${p.label} ${p.attendancePct?.toFixed(1)} percent`)
    .join(", ");

  return (
    <div
      className={cn(
        "grid grid-cols-1 gap-6",
        !compact && "min-[821px]:grid-cols-2",
      )}
    >
      <ChartCard
        title="Grades by semester"
        sub="SGPA per semester with your running CGPA"
        headline={lastGrade ? (lastGrade.sgpa as number).toFixed(2) : "—"}
        delta={
          lastGrade && prevGrade ? (
            <Delta
              value={(lastGrade.sgpa as number) - (prevGrade.sgpa as number)}
              unit=""
              since={prevGrade.label}
            />
          ) : (
            <span className="text-small text-text-3">
              {lastGrade ? lastGrade.label : "After results"}
            </span>
          )
        }
        legend={
          <>
            <Swatch className="bg-[var(--navy-600)]" label="SGPA" />
            <Swatch className="bg-[var(--warning)]" label="CGPA so far" />
          </>
        }
        summary={`Grades by semester: ${gradeSummary || "no results yet"}`}
      >
        {graded.length === 0 ? (
          <EmptyChart text="Your SGPA chart appears once results are published." />
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart
              data={graded}
              margin={{ top: 8, right: 8, bottom: 0, left: -20 }}
            >
              <CartesianGrid
                vertical={false}
                stroke="var(--border)"
                strokeDasharray="3 3"
              />
              <XAxis
                dataKey="label"
                tick={axisTick}
                tickLine={false}
                axisLine={{ stroke: "var(--border)" }}
                interval="preserveStartEnd"
              />
              <YAxis
                domain={[0, 10]}
                ticks={[0, 2.5, 5, 7.5, 10]}
                tick={axisTick}
                tickLine={false}
                axisLine={false}
              />
              <Tooltip
                cursor={{ fill: "var(--selected)" }}
                content={<ChartTip mode="grades" />}
              />
              <Bar
                dataKey="sgpa"
                radius={[4, 4, 0, 0]}
                maxBarSize={36}
                isAnimationActive={false}
              >
                {graded.map((point, index) => (
                  <Cell
                    key={point.semesterId}
                    fill={
                      index === graded.length - 1
                        ? "var(--navy-900)"
                        : "var(--navy-600)"
                    }
                    fillOpacity={index === graded.length - 1 ? 1 : 0.55}
                  />
                ))}
              </Bar>
              <Line
                type="monotone"
                dataKey="cgpa"
                stroke="var(--warning)"
                strokeWidth={2}
                dot={{
                  r: 3,
                  fill: "var(--surface)",
                  stroke: "var(--warning)",
                  strokeWidth: 2,
                }}
                activeDot={{ r: 5 }}
                isAnimationActive={false}
              />
            </ComposedChart>
          </ResponsiveContainer>
        )}
      </ChartCard>

      <ChartCard
        title="Attendance by semester"
        sub={`Share of classes attended · ${MIN_ATTENDANCE}% minimum`}
        headline={
          lastAtt ? `${(lastAtt.attendancePct as number).toFixed(1)}%` : "—"
        }
        delta={
          lastAtt && prevAtt ? (
            <Delta
              value={
                (lastAtt.attendancePct as number) -
                (prevAtt.attendancePct as number)
              }
              unit="%"
              since={prevAtt.label}
            />
          ) : (
            <span className="text-small text-text-3">
              {lastAtt ? lastAtt.label : "None uploaded yet"}
            </span>
          )
        }
        legend={
          <>
            <Swatch className="bg-[var(--navy-600)]" label="Attendance" />
            <Swatch
              className="bg-[var(--error)]"
              label={`Below ${MIN_ATTENDANCE}%`}
            />
          </>
        }
        summary={`Attendance by semester: ${attSummary || "none uploaded yet"}`}
      >
        {attended.length === 0 ? (
          <EmptyChart text="Attendance appears here once classes are recorded." />
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart
              data={attended}
              margin={{ top: 8, right: 12, bottom: 0, left: -20 }}
            >
              <defs>
                <linearGradient
                  id="attendance-fill"
                  x1="0"
                  y1="0"
                  x2="0"
                  y2="1"
                >
                  <stop
                    offset="0%"
                    stopColor="var(--navy-600)"
                    stopOpacity={0.28}
                  />
                  <stop
                    offset="100%"
                    stopColor="var(--navy-600)"
                    stopOpacity={0.02}
                  />
                </linearGradient>
              </defs>
              <CartesianGrid
                vertical={false}
                stroke="var(--border)"
                strokeDasharray="3 3"
              />
              <XAxis
                dataKey="label"
                tick={axisTick}
                tickLine={false}
                axisLine={{ stroke: "var(--border)" }}
                interval="preserveStartEnd"
                padding={{ left: 12, right: 12 }}
              />
              <YAxis
                domain={[attFloor, 100]}
                tick={axisTick}
                tickLine={false}
                axisLine={false}
                tickFormatter={(v: number) => `${v}%`}
              />
              <Tooltip
                cursor={{ stroke: "var(--border-strong)" }}
                content={<ChartTip mode="attendance" />}
              />
              <ReferenceLine
                y={MIN_ATTENDANCE}
                stroke="var(--error)"
                strokeDasharray="4 4"
                strokeOpacity={0.7}
              />
              <Area
                type="monotone"
                dataKey="attendancePct"
                stroke="var(--navy-600)"
                strokeWidth={2}
                fill="url(#attendance-fill)"
                dot={(props: {
                  cx?: number;
                  cy?: number;
                  payload?: TrendPoint;
                  index?: number;
                }) => {
                  const low =
                    (props.payload?.attendancePct ?? 100) < MIN_ATTENDANCE;
                  return (
                    <circle
                      key={props.index}
                      cx={props.cx}
                      cy={props.cy}
                      r={4}
                      fill="var(--surface)"
                      stroke={low ? "var(--error)" : "var(--navy-600)"}
                      strokeWidth={2}
                    />
                  );
                }}
                activeDot={{ r: 6 }}
                isAnimationActive={false}
              />
            </AreaChart>
          </ResponsiveContainer>
        )}
      </ChartCard>
    </div>
  );
}

function EmptyChart({ text }: { text: string }) {
  return (
    <div className="flex h-full items-center justify-center rounded-md border border-dashed border-border bg-surface-2 px-6 text-center text-body text-text-2">
      {text}
    </div>
  );
}
