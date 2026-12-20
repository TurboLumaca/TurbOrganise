"use client";

import { Bar, BarChart, CartesianGrid, Cell, Legend, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

const tooltipStyle = {
  background: "var(--nc-menu-bg)",
  border: "1px solid var(--db-card-border)",
  borderRadius: 8,
  fontSize: 12,
  color: "var(--app-text)",
} as const;

/** Torta e barre della vista Grafico. Modulo separato: recharts si carica solo qui. */
export default function ChartView({ data }: { data: { name: string; value: number; color: string }[] }) {
  return (
    <div className="mt-4 grid gap-6 md:grid-cols-2">
      <div className="h-64">
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie data={data} dataKey="value" nameKey="name" cx="50%" cy="50%" outerRadius={90} label>
              {data.map((d, i) => <Cell key={i} fill={d.color} />)}
            </Pie>
            <Tooltip contentStyle={tooltipStyle} />
            <Legend wrapperStyle={{ fontSize: 12 }} />
          </PieChart>
        </ResponsiveContainer>
      </div>
      <div className="h-64">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data}>
            <CartesianGrid strokeDasharray="3 3" stroke="rgba(180,184,198,0.4)" />
            <XAxis dataKey="name" fontSize={11} stroke="#62646c" />
            <YAxis allowDecimals={false} fontSize={11} stroke="#62646c" />
            <Tooltip contentStyle={tooltipStyle} />
            <Bar dataKey="value" name="Righe" radius={[4, 4, 0, 0]}>
              {data.map((d, i) => <Cell key={i} fill={d.color} />)}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}
