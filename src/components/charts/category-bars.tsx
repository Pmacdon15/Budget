"use client";

import { Bar, BarChart, CartesianGrid, Cell, XAxis, YAxis } from "recharts";
import {
  type ChartConfig,
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
} from "@/components/ui/chart";
import { categoryColor, categoryLabel } from "@/lib/categories";
import { formatMoney, formatMoneyCompact } from "@/lib/money";
import type { CategoryTotal } from "@/lib/types";
import { cn } from "@/lib/utils";

const config = {
  total: { label: "Spent" },
  fixed: { label: "Fixed" },
  variable: { label: "Spending" },
} satisfies ChartConfig;

/**
 * One bar per category. `stacked` splits each bar into its fixed-bill part
 * (faded) and its spending part (solid), with both shown in the tooltip.
 * With `onSelect`, clicking anywhere on a bar's row picks its category;
 * `selected` fades every other bar.
 */
export function CategoryBars({
  categories,
  stacked = false,
  selected = null,
  onSelect,
}: {
  categories: CategoryTotal[];
  stacked?: boolean;
  selected?: string | null;
  onSelect?: (category: string) => void;
}) {
  const data = categories.map((c) => ({
    category: categoryLabel(c.category),
    total: c.totalCents / 100,
    fixed: c.fixedCents / 100,
    variable: c.variableCents / 100,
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
      <BarChart data={data} layout="vertical" margin={{ left: 0, right: 12 }}>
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
              formatter={(value, name) => (
                <div className="flex w-full items-center justify-between gap-3">
                  {stacked ? (
                    <span className="text-muted-foreground">
                      {config[name as keyof typeof config]?.label ?? name}
                    </span>
                  ) : null}
                  <span className="font-medium font-mono tabular-nums">
                    {formatMoney(Math.round(Number(value) * 100))}
                  </span>
                </div>
              )}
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
      </BarChart>
    </ChartContainer>
  );
}
