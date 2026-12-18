import { useState } from "react";
import { Button } from "@mui/material";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  ResponsiveContainer,
  Cell,
  LabelList,
} from "recharts";
import { Download } from "lucide-react";
import {
  qty,
  local,
  unit,
  interval,
  categories,
  statuses,
  zone,
  label,
} from "./format";
import { Field, Select, Heading, Load, useData, useDesk, useTask } from "./ui";
import type { S } from "./api";
function dates() {
  const end = new Date(),
    start = new Date();
  start.setDate(end.getDate() - 29);
  return {
    from: local(start).slice(0, 10),
    to: local(end).slice(0, 10),
    category: "",
    status: "",
  };
}
export default function Reports() {
  const { api, user } = useDesk();
  const [filters, apply] = useState(dates),
    [chosen, pick] = useState("");
  const query = { ...filters, ...interval(filters.from, filters.to) };
  const result = useData(JSON.stringify(query), () => api.report(query)),
    task = useTask();
  const rows = result.value?.rows,
    row = rows?.find((r) => r.unit === chosen) || rows?.[0];
  const range = filters.from + " through " + filters.to + " · " + zone;
  const reset = () => {
    apply(dates());
    task.clear();
  };
  return (
    <>
      <Heading title="Verified collections" sub={user?.organization?.name}>
        <Button
          variant="outlined"
          disabled={!rows || task.busy}
          startIcon={<Download size={18} />}
          onClick={task.run(() => api.csv(query))}
        >
          Download CSV
        </Button>
      </Heading>
      <form
        className="paper stack"
        key={JSON.stringify(filters)}
        onSubmit={(e) => {
          const form = e.currentTarget;
          void task.run(async () => {
            const values = Object.fromEntries(
              new FormData(form),
            ) as typeof filters;
            interval(values.from, values.to);
            apply(values);
            if (JSON.stringify(values) === JSON.stringify(filters))
              await result.reload();
          })(e);
        }}
      >
        <div className="line reportFilters">
          <Field
            name="from"
            title="From"
            type="date"
            required
            defaultValue={filters.from}
          />
          <Field
            name="to"
            title="Through"
            type="date"
            required
            defaultValue={filters.to}
          />
          <Select
            title="Category"
            name="category"
            empty="All categories"
            options={categories}
            defaultValue={filters.category}
          />
          <Select
            title="Booking status"
            name="status"
            empty="All statuses"
            options={statuses}
            defaultValue={filters.status}
          />
          <Button variant="contained" type="submit">
            Apply
          </Button>
        </div>
        {task.feedback}
      </form>
      <p className="applied">
        {range}
        {filters.category && " · " + label(filters.category)}
        {filters.status && " · " + label(filters.status)}
      </p>
      {!rows ? (
        <Load {...result} />
      ) : !row ? (
        <section className="paper empty">
          <h2>No collections or activity in this period</h2>
          <p>{range}</p>
          <Button onClick={reset}>Reset filters</Button>
        </section>
      ) : (
        <>
          <section className="paper stack">
            <div className="heading">
              <h2>Demand and verified quantity</h2>
              {rows.length > 1 && (
                <div>
                  {rows.map((r) => (
                    <Button
                      key={r.unit}
                      aria-pressed={row.unit === r.unit}
                      onClick={() => pick(r.unit)}
                      variant={row.unit === r.unit ? "contained" : "text"}
                    >
                      {r.unit === "KG" ? "Kilograms" : "Pieces"}
                    </Button>
                  ))}
                </div>
              )}
            </div>
            <strong className="large">
              {qty(row.verifiedQty, row.unit)} verified
            </strong>
            <div className="chart" aria-hidden>
              <ResponsiveContainer width="100%" height={126}>
                <BarChart
                  accessibilityLayer={false}
                  layout="vertical"
                  margin={{
                    right: Math.min(
                      140,
                      Math.max(
                        40,
                        String(Math.max(row.reservedQty, row.verifiedQty))
                          .length *
                          10 +
                          10,
                      ),
                    ),
                  }}
                  data={[
                    { stage: "Reserved", value: row.reservedQty },
                    { stage: "Verified", value: row.verifiedQty },
                  ]}
                >
                  <XAxis type="number" hide domain={[0, "auto"]} />
                  <YAxis
                    type="category"
                    dataKey="stage"
                    axisLine={false}
                    tickLine={false}
                    width={80}
                  />
                  <Bar dataKey="value" barSize={24} isAnimationActive={false}>
                    <Cell fill="#71847b" />
                    <Cell fill="#126044" />
                    <LabelList
                      position="right"
                      dataKey="value"
                      fill="#162E26"
                    />
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
            <p>
              Demand uses reservation dates, including later cancellations.
              Verified quantities use the date both parties agreed. Agreement
              confirms handover and cannot establish final consumption.
            </p>
          </section>
          <div className="pair tables">
            {rows.map((r) => (
              <Metrics key={r.unit} row={r} />
            ))}
          </div>
          <p>
            Listed amounts use publication time, expiry uses the pickup deadline
            and collections use handover time. Recipient reports include donor
            measurements only after receipt. Open disputes use collection dates.
            Completion, shortfall and average time use verification dates.
          </p>
        </>
      )}
    </>
  );
}
function Metrics({ row: r }: { row: S["ImpactRow"] }) {
  const metrics: [string, number | undefined, string?][] = [
    ["Listed", r.listedQty],
    ["Reserved", r.reservedQty],
    ["Collected", r.collectedQty],
    ["Verified", r.verifiedQty],
    ["Expired", r.expiredQty],
    ["Shortfall", r.shortfallQty],
    ["Disputed quantity", r.disputedQty],
    ["Open disputes", r.disputedPickups, ""],
    ["Completed pickups", r.completedPickups, ""],
    ["Publication to collection", r.avgMinutesToCollection, " min"],
  ];
  return (
    <table className="paper">
      <caption>{unit(r.unit) === "kg" ? "Kilograms" : "Pieces"}</caption>
      <thead>
        <tr>
          <th>Measure</th>
          <th>Result</th>
        </tr>
      </thead>
      <tbody>
        {metrics.map(([name, n, suffix]) => (
          <tr key={name}>
            <th scope="row">{name}</th>
            <td>
              {n === undefined
                ? "Not applicable"
                : suffix === undefined
                  ? qty(n, r.unit)
                  : n + suffix}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
