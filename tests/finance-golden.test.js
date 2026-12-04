// Эталонные числа новых финансов (этап 0). Тест проверяет только внутреннюю
// согласованность фикстуры: суммы делений сходятся до копейки, приход круга
// равен единицам × ставкам, доли считаются от сохранённых значений.
// Сами расчёты живут на сервере (схема fin); их тесты появятся с этапа 3
// и будут сверяться с этим же файлом.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

const golden = JSON.parse(readFileSync(new URL("./fixtures/finance-golden.json", import.meta.url), "utf8"));
const cents = (value) => Math.round(value * 100);
const sum = (values) => values.reduce((total, value) => total + value, 0);

describe("finance golden fixture", () => {
  const trip = golden.demo_v17.trip_58;
  const circles = trip.circles;

  it("prices every circle as units × rates", () => {
    for (const circle of circles) {
      expect(circle.income.km).toBe(circle.billed_km * circle.rates.km);
      expect(circle.income.per_diem).toBe(circle.days * circle.people * circle.rates.day);
      expect(circle.income.lodging).toBe(circle.nights * circle.people * circle.rates.night);
      expect(circle.income.total).toBe(circle.income.km + circle.income.per_diem + circle.income.lodging);
    }
  });

  it("keeps circle 202 at 7 200 with three days and two nights", () => {
    const circle = circles.find((row) => row.task === 202);
    expect(circle).toMatchObject({ days: 3, nights: 2, departure: "2026-11-15T15:16", return: "2026-11-17T07:44" });
    expect(circle.income.total).toBe(7200);
  });

  it("derives shares from billed km and stored calendar durations", () => {
    const km = sum(circles.map((row) => row.billed_km));
    const hours = sum(circles.map((row) => row.duration_hours));
    for (const circle of circles) {
      expect(circle.share_km_pct).toBeCloseTo((100 * circle.billed_km) / km, 2);
      expect(circle.share_duration_pct).toBeCloseTo((100 * circle.duration_hours) / hours, 2);
    }
  });

  it("splits every amount to the cent", () => {
    const check = (split, total) => expect(sum(Object.values(split).map(cents))).toBe(cents(total));
    for (const [key, total] of Object.entries({ km: trip.plan_cost.km, per_diem: trip.plan_cost.per_diem, lodging: trip.plan_cost.lodging })) {
      check(trip.plan_cost_split[key], total);
    }
    for (const [key, total] of Object.entries(trip.fact_verified.cost)) check(trip.fact_verified.cost_split[key], total);
    check(trip.fact_verified.km_split, trip.fact_verified.km);
    for (const [key, total] of Object.entries(trip.income_correction.delta)) check(trip.income_correction.split[key], total);
    const example = golden.architecture_example.fact;
    check(example.km_cost_split, example.km_cost);
    check(example.km_split, example.km);
    check(example.per_diem_and_lodging_split, example.per_diem_and_lodging_cost);
  });

  it("matches the architecture walkthrough", () => {
    const example = golden.architecture_example;
    expect(example.fact.km_split).toEqual({ A: 975, B: 225 });
    expect(example.fact.km_cost_split).toEqual({ A: 7800, B: 1800 });
    expect(example.fact.per_diem_and_lodging_split).toEqual({ A: 1200, B: 1800 });
    expect(example.income_km_A).toBe(example.circles.A.billed_km * example.km_rate);
  });

  it("distributes presence by norms within each person", () => {
    for (const row of golden.demo_v17.distribute_by_norms) {
      for (const [person, works] of Object.entries(row.result)) {
        expect(Math.round(sum(Object.values(works)) * 1000)).toBe(Math.round(row.available[person] * 1000));
      }
    }
  });

  it("sums the task 202 estimate", () => {
    const estimate = golden.demo_v17.task_202_estimate;
    for (const work of estimate.works) {
      expect(work.plan_man_hours).toBe(work.norm_hours * work.team.length);
      expect(work.plan_revenue).toBe(work.plan_man_hours * work.rate);
      expect(work.plan_cost).toBe(work.plan_man_hours * golden.demo_v17.pricing.costs.hour);
    }
    expect(estimate.materials_total.sale).toBe(sum(estimate.materials.map((row) => row.qty * row.sale_price)));
    expect(estimate.materials_total.cost).toBe(sum(estimate.materials.map((row) => row.qty * row.unit_cost)));
  });

  it("derives presence hours from the GPS record decisions", () => {
    const record = golden.demo_v17.gps_240;
    const minutes = {};
    for (const stop of record.stops) {
      const task = record.verified_scenario.decisions[stop.id];
      if (task) minutes[task] = (minutes[task] || 0) + stop.gps_min + stop.built_min;
    }
    for (const [task, value] of Object.entries(minutes)) {
      expect(Math.round((value / 60) * 100) / 100).toBe(record.verified_scenario.presence_hours[task]);
    }
  });

  it("keeps layout cases contiguous and monotonic", () => {
    const cases = golden.layout_cases.filter((row) => row.expected?.days != null);
    for (const row of cases) {
      expect(row.expected.nights).toBe(row.expected.days - 1);
      const hours = (Date.parse(row.expected.return + ":00Z") - Date.parse(row.expected.departure + ":00Z")) / 3600000;
      expect(hours).toBe(row.expected.duration_hours);
    }
    for (const row of golden.layout_cases.filter((item) => item.compare)) {
      const [shorter, longer] = row.compare.map((name) => cases.find((item) => item.case === name).expected);
      expect(longer.nights).toBeGreaterThanOrEqual(shorter.nights);
    }
  });
});
