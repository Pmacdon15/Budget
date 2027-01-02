"use client";

import {
  Bar,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  XAxis,
  YAxis,
} from "recharts";
import {
  type ChartConfig,
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
} from "@/components/ui/chart";
import { categoryColor, categoryLabel } from "@/lib/categories";
import type { ComparedCategory } from "@/lib/category-comparison";
import { formatMoney, formatMoneyCompact } from "@/lib/money";
import { monthLabel } from "@/lib/month";
import type { CategoryTotal } from "@/lib/types";
import { cn } from "@/lib/utils";

const config = {
  total: { label: "Spent" },
  fixed: { label: "Fixed" },
  variable: { label: "Spending" },
  average: { label: "Average" },
} satisfies ChartConfig;

/**
 * One bar per category. `stacked` splits each bar into its fixed-bill part
 * (faded) and its spending part (solid), with both shown in the tooltip.
 * With `onSelect`, clicking anywhere on a bar's row picks its category;
 * `selected` fades every other bar.
 * `compared` draws a line across each bar at its past months' average.
 */
export function CategoryBars({
  categories,
  stacked = false,
  selected = null,
  onSelect,
  compared = false,
}: {
  categories: (CategoryTotal & Partial<ComparedCategory>)[];
  stacked?: boolean;
  selected?: string | null;
  onSelect?: (category: string) => void;
  compared?: boolean;
}) {
  const data = categories.map((c) => ({
    category: categoryLabel(c.category),
    total: c.totalCents / 100,
    fixed: c.fixedCents / 100,
    variable: c.variableCents / 100,
    average: (c.averageCents ?? 0) / 100,
    past: c.past ?? [],
    fill: categoryColor(c.category),
    opacity: selected && selected !== c.category ? 0.3 : 1,
  }));

  // Each row's own rectangles take the click. The chart-level handler reports
  // the row hovered before, which is the wrong one on a tap. The see-through
  // background spans the row, so a tiny bar is still easy to hit.
  const clickable = onSelect
    ? {
        background: { fill: "transparent" },
        onClick: (_: unknown, index: number) => {
          const clicked = categories[index];
          if (clicked) onSelect(clicked.category);
        },
      }
    : undefined;

  return (
    <ChartContainer
      config={config}
      className={cn(
        "aspect-auto w-full",
        onSelect && "[&_.recharts-bar]:cursor-pointer",
      )}
      style={{ height: Math.max(160, data.length * 36) }}
    >
      <ComposedChart
        data={data}
        layout="vertical"
        margin={{ left: 0, right: 12 }}
      >
        <CartesianGrid horizontal={false} />
        <YAxis
          dataKey="category"
          type="category"
          tickLine={false}
          axisLine={false}
          width={104}
        />
        <XAxis
          type="number"
          tickLine={false}
          axisLine={false}
          tickFormatter={(v: number) => formatMoneyCompact(v * 100)}
        />
        <ChartTooltip
          cursor={false}
          content={
            <ChartTooltipContent
              hideIndicator
              formatter={(value, name, item) =>
                name === "average" ? (
                  <PastRows past={item.payload.past} average={Number(value)} />
                ) : (
                  <TooltipRow
                    label={
                      stacked
                        ? config[name as keyof typeof config]?.label
                        : compared
                          ? "This month"
                          : undefined
                    }
                    cents={Math.round(Number(value) * 100)}
                  />
                )
              }
            />
          }
        />
        {stacked ? (
          <>
            <Bar
              {...clickable}
              dataKey="fixed"
              stackId="total"
              radius={0}
              maxBarSize={22}
              fillOpacity={0.45}
            >
              {data.map((d) => (
                <Cell key={d.category} fill={d.fill} opacity={d.opacity} />
              ))}
            </Bar>
            <Bar
              onClick={clickable?.onClick}
              dataKey="variable"
              stackId="total"
              radius={[0, 4, 4, 0]}
              maxBarSize={22}
            >
              {data.map((d) => (
                <Cell key={d.category} fill={d.fill} opacity={d.opacity} />
              ))}
            </Bar>
          </>
        ) : (
          <Bar {...clickable} dataKey="total" radius={4} maxBarSize={22}>
            {data.map((d) => (
              <Cell key={d.category} fill={d.fill} opacity={d.opacity} />
            ))}
          </Bar>
        )}
        {compared ? (
          <Line
            dataKey="average"
            stroke="none"
            dot={<AverageMark />}
            activeDot={false}
            isAnimationActive={false}
          />
        ) : null}
      </ComposedChart>
    </ChartContainer>
  );
}

function TooltipRow({ label, cents }: { label?: string; cents: number }) {
  return (
    <div className="flex w-full items-center justify-between gap-3">
      {label ? <span className="text-muted-foreground">{label}</span> : null}
      <span className="font-medium font-mono tabular-nums">
        {formatMoney(cents)}
      </span>
    </div>
  );
}

/** Each past month's amount, newest first, and their average when several. */
function PastRows({
  past,
  average,
}: {
  past: ComparedCategory["past"];
  average: number;
}) {
  return (
    <div className="grid w-full gap-1.5 border-t pt-1.5">
      {past.toReversed().map((p) => (
        <TooltipRow
          key={p.month}
          label={monthLabel(p.month, "short")}
          cents={p.cents}
        />
      ))}
      {past.length > 1 ? (
        <TooltipRow label="Average" cents={Math.round(average * 100)} />
      ) : null}
    </div>
  );
}

/** A line across the bar, ringed in the card's colour so it shows on any fill. */
function AverageMark({ cx, cy }: { cx?: number; cy?: number }) {
  if (cx == null || cy == null) return null;
  return (
    <rect
      data-slot="average-mark"
      x={cx - 2}
      y={cy - 15}
      width={4}
      height={30}
      rx={2}
      className="fill-foreground stroke-card"
      strokeWidth={2}
      paintOrder="stroke"
      pointerEvents="none"
    />
  );
}
