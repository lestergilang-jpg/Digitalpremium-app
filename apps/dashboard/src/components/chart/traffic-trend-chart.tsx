import type { TrafficTrendPoint } from '@/dashboard/services/traffic.service'
import { useMemo } from 'react'
import { Bar, CartesianGrid, ComposedChart, Line, XAxis, YAxis } from 'recharts'
import { formatRupiah } from '@/dashboard/lib/currency.util'
import { ChartContainer, ChartTooltip, ChartTooltipContent } from '../ui/chart'

export function TrafficTrendChart({ data }: { data: TrafficTrendPoint[] }) {
  const maxOrderVal = useMemo(() => {
    if (!data || data.length === 0)
      return 0
    return Math.max(...data.map(d => Number(d.orders || 0)))
  }, [data])

  const yAxisOrdersMax = maxOrderVal > 0 ? Math.max(5, Math.round(maxOrderVal * 1.5)) : 5

  return (
    <ChartContainer
      config={{
        visitors: {
          label: 'Pengunjung Unik',
          color: 'var(--chart-1)',
        },
        sessions: {
          label: 'Sesi Kunjungan',
          color: 'var(--chart-2)',
        },
        orders: {
          label: 'Order Lunas',
          color: 'var(--chart-3)',
        },
      }}
    >
      <ComposedChart accessibilityLayer data={data}>
        <CartesianGrid vertical={false} />
        <XAxis dataKey="bucket" />
        <YAxis yAxisId="axis_traffic" orientation="left" allowDecimals={false} />
        <YAxis
          yAxisId="axis_orders"
          orientation="right"
          allowDecimals={false}
          domain={[0, yAxisOrdersMax]}
        />
        <ChartTooltip
          cursor={false}
          content={(
            <ChartTooltipContent
              formatter={(value: unknown, _name: unknown, item: any) => {
                if (item?.dataKey === 'visitors') {
                  return `${Number(value).toLocaleString('id-ID')} pengunjung`
                }
                if (item?.dataKey === 'sessions') {
                  return `${Number(value).toLocaleString('id-ID')} sesi`
                }
                if (item?.dataKey === 'orders') {
                  const rev = Number(item?.payload?.revenue || 0)
                  return `${String(value)} order (${formatRupiah(rev)})`
                }
                return String(value)
              }}
            />
          )}
        />
        <Bar
          dataKey="visitors"
          yAxisId="axis_traffic"
          fill="var(--color-visitors)"
          radius={[4, 4, 0, 0]}
          barSize={32}
        />
        <Line
          type="monotone"
          dataKey="sessions"
          yAxisId="axis_traffic"
          stroke="var(--color-sessions)"
          strokeWidth={2}
          dot={{ r: 3 }}
        />
        <Line
          type="monotone"
          dataKey="orders"
          yAxisId="axis_orders"
          stroke="var(--color-orders)"
          strokeWidth={2.5}
          dot={{ r: 4, fill: 'var(--color-white)' }}
          activeDot={{ r: 6 }}
        />
      </ComposedChart>
    </ChartContainer>
  )
}
