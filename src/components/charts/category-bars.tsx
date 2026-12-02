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

const config = {
  total: { label: "Spent" },
  fixed: { label: "Fixed" },
  variable: { label: "Spending" },
} satisfies ChartConfig;

/**
 * One bar per category. `stacked` splits each bar into its fixed-bill part
 * (faded) and its spending part (solid), with both shown in the tooltip.
 */
export function CategoryBars({
  categories,
  stacked = false,
}: {
  categories: CategoryTotal[];
  stacked?: boolean;
}) {
  const data = categories.map((c) => ({
    category: categoryLabel(c.category),
    total: c.totalCents / 100,
    fixed: c.fixedCents / 100,
    variable: c.variableCents / 100,
    fill: categoryColor(c.category),
  }));

  return (
    <ChartContainer
      config={config}
      className="aspect-auto w-full"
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
              dataKey="fixed"
              stackId="total"
              radius={0}
              maxBarSize={22}
              fillOpacity={0.45}
            >
              {data.map((d) => (
                <Cell key={d.category} fill={d.fill} />
              ))}
            </Bar>
            <Bar
              dataKey="variable"
              stackId="total"
              radius={[0, 4, 4, 0]}
              maxBarSize={22}
            >
              {data.map((d) => (
                <Cell key={d.category} fill={d.fill} />
              ))}
            </Bar>
          </>
        ) : (
          <Bar dataKey="total" radius={4} maxBarSize={22}>
            {data.map((d) => (
              <Cell key={d.category} fill={d.fill} />
            ))}
          </Bar>
        )}
      </BarChart>
    </ChartContainer>
  );
}
