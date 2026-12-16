/* Fallback renderer for the original overview and generic reports. It fetches
   filtered Flask API data, builds KPI/table markup, and draws amCharts charts. */
/* ---------- shared page context, theme, and filter state ---------- */
const $ = (s) => document.querySelector(s);
const MONTHS = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];

// Colors from Dashboard_Color_System.pdf (series: 0 main, 1 rose/target, 2 peach, 3 violet/neutral)
const THEMES = {
  light: { card: 0xFFFFFF, grid: 0xE6DEF5, text: 0x2A0A4F, text2: 0x57436F, s: [0x4B0082, 0xD93A62, 0xFFB08A, 0x7D3CFF], line: 0x4B0082, gray: 0x9A8DB3 },
  dark:  { card: 0x1C1C22, grid: 0x2E2E38, text: 0xF7F3FF, text2: 0xA9A5B8, s: [0x7D3CFF, 0xFF6B8F, 0xFFB08A, 0xF7F3FF], line: 0xB79CFF, gray: 0x6E6A80 }
};
const theme = () => THEMES[document.documentElement.dataset.theme === "dark" ? "dark" : "light"];
const C = (x) => am5.color(x);

const state = { year: null, season: "All", country: "", category: "", topN: 10, extraDiscount: 5 }; // shared report filters
const opt = { t1: "line", m2: "revenue", t2: "bar", t3: "bullet", t4: "donut" }; // chart type options
const shown = { c1: true, c2: true, c3: true, c4: true };
const roots = {};
let data = null;
let reportData = null;

const fmt = (n) => { const a = Math.abs(n); return a >= 1e6 ? (n / 1e6).toFixed(1) + "M" : a >= 1e3 ? (n / 1e3).toFixed(0) + "K" : Math.round(n) + ""; };
const pct = (n) => (n >= 0 ? "" : "-") + Math.abs(n).toFixed(1) + "%";

/* ---------- helpers ---------- */
function mk(id) {
  if (roots[id]) roots[id].dispose();
  const r = am5.Root.new(id);
  roots[id] = r;
  const t = theme();
  r.interfaceColors.set("text", C(t.text2));
  r.interfaceColors.set("grid", C(t.grid));
  r.numberFormatter.set("numberFormat", "#,###.#a");
  return r;
}
function styleAxis(axis, t) {
  const rd = axis.get("renderer");
  rd.labels.template.setAll({ fill: C(t.text2), fontSize: 12, fontWeight: "600" });
  rd.grid.template.setAll({ stroke: C(t.grid), strokeOpacity: 1 });
}
async function getJSON(url) {
  const r = await fetch(url);
  const j = await r.json();
  if (!r.ok) throw new Error(j.error || "Request failed");
  return j;
}
function escapeHTML(value) {
  return String(value == null ? "" : value).replace(/[&<>"']/g, ch =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
}
function reportValue(value, format) {
  if (value == null) return "—";
  if (format === "money") return "EGP " + fmt(Number(value));
  if (format === "percent") return Number(value).toFixed(1) + "%";
  if (format === "month") return MONTHS[Number(value) - 1] || value;
  if (format === "year") return String(value);
  if (format === "count") return Number(value).toLocaleString();
  return escapeHTML(value);
}

/* ---------- generic report markup and chart builders ---------- */
function renderReport(report) {
  const chartCards = {
    2: [["r1", "Revenue by branch"], ["r2", "Profit by branch"]],
    3: [["r1", "Revenue by category"], ["r2", "Top products by revenue"]],
    4: [["r1", "Revenue by season"], ["r2", "Monthly revenue and profit"]],
    5: [["r1", "Revenue by customer segment"], ["r2", "Top customers by revenue"]],
    6: [["r1", "Revenue comparison"], ["r2", "Profit comparison"]]
  }[APP.activeTab] || [];
  const control = APP.activeTab === 5
    ? `<label class="report-control">Show top
        <select id="topN">
          ${[5, 10, 20, 50].map(n => `<option value="${n}"${state.topN === n ? " selected" : ""}>${n}</option>`).join("")}
        </select> customers
      </label>`
    : APP.activeTab === 6
      ? `<label class="report-control" for="scenarioDiscount">
          Additional discount <output id="scenarioDiscountValue">${state.extraDiscount}%</output>
          <input id="scenarioDiscount" type="range" min="0" max="50" step="1" value="${state.extraDiscount}">
        </label>`
      : "";
  const cards = report.kpis.map(k =>
    `<article class="report-kpi"><span>${escapeHTML(k.label)}</span><strong>${reportValue(k.value, k.format)}</strong></article>`
  ).join("");
  const tables = report.tables.map(table => {
    const headings = table.columns.map(c => `<th scope="col">${escapeHTML(c.label)}</th>`).join("");
    const rows = table.rows.map(row => `<tr>${table.columns.map(c =>
      `<td>${reportValue(row[c.key], c.format)}</td>`).join("")}</tr>`).join("");
    const tableClass = table.title === "Top customers" ? "report-table customers-table" : "report-table";
    const scrollClass = table.title === "Top customers" ? "table-scroll customers-scroll" : "table-scroll";
    return `<section class="${tableClass}"><h2>${escapeHTML(table.title)}</h2>
      ${table.rows.length
        ? `<div class="${scrollClass}"><table><thead><tr>${headings}</tr></thead><tbody>${rows}</tbody></table></div>`
        : `<p class="report-empty">No data matches these filters.</p>`}
    </section>`;
  }).join("");
  const assumption = report.assumption
    ? `<p class="report-note">${escapeHTML(report.assumption)}</p>` : "";
  const charts = chartCards.map(([id, title]) =>
    `<article class="report-chart"><h2>${escapeHTML(title)}</h2><div class="report-chart-area" id="${id}"></div></article>`
  ).join("");
  $("#report").innerHTML = `
    <header class="report-header"><div>
      <h1>${escapeHTML(report.title)}</h1>
      <p>${escapeHTML(report.description)}</p>
    </div>${control}</header>
    <div class="report-kpis">${cards}</div>
    ${charts ? `<section class="report-charts" aria-label="Report charts">${charts}</section>` : ""}
    ${assumption}${tables}`;
  drawReportCharts(report);

  const topN = $("#topN");
  if (topN) topN.onchange = () => { state.topN = Number(topN.value); syncReportOptions(); load(); };
  const discount = $("#scenarioDiscount");
  if (discount) {
    discount.oninput = () => { $("#scenarioDiscountValue").value = discount.value + "%"; };
    discount.onchange = () => { state.extraDiscount = Number(discount.value); syncReportOptions(); load(); };
  }
}
function reportBars(id, rows, labelKey, valueKey, color) {
  const t = theme(), root = mk(id);
  const chart = root.container.children.push(am5xy.XYChart.new(root, { panX: false, panY: false, layout: root.verticalLayout }));
  const cat = chart.yAxes.push(am5xy.CategoryAxis.new(root, {
    categoryField: labelKey,
    renderer: am5xy.AxisRendererY.new(root, { inversed: true, minGridDistance: 18 })
  }));
  const val = chart.xAxes.push(am5xy.ValueAxis.new(root, {
    min: 0,
    renderer: am5xy.AxisRendererX.new(root, {})
  }));
  cat.data.setAll(rows);
  styleAxis(cat, t); styleAxis(val, t);
  cat.get("renderer").labels.template.setAll({ oversizedBehavior: "truncate", maxWidth: 150 });
  val.get("renderer").labels.template.setAll({ fontSize: 11 });
  const series = chart.series.push(am5xy.ColumnSeries.new(root, {
    xAxis: val, yAxis: cat, valueXField: valueKey, categoryYField: labelKey,
    fill: C(color), stroke: C(color)
  }));
  series.columns.template.setAll({
    height: am5.percent(58), cornerRadiusTR: 4, cornerRadiusBR: 4,
    tooltipText: `{${labelKey}}: EGP {valueX.formatNumber('#,###')}`
  });
  series.data.setAll(rows);
}
function reportPie(id, rows, labelKey, valueKey) {
  const t = theme(), root = mk(id);
  const chart = root.container.children.push(am5percent.PieChart.new(root, {
    innerRadius: am5.percent(52), layout: root.verticalLayout
  }));
  const series = chart.series.push(am5percent.PieSeries.new(root, {
    valueField: valueKey, categoryField: labelKey
  }));
  const colors = [t.s[0], t.s[1], t.s[2], t.s[3]];
  series.slices.template.setAll({
    templateField: "sliceSettings", stroke: C(t.card), strokeWidth: 3,
    tooltipText: `{${labelKey}}: EGP {value.formatNumber('#,###')} ({valuePercentTotal.formatNumber('#.0')}%)`
  });
  series.labels.template.setAll({
    populateText: true,
    text: `{${labelKey}}: {valuePercentTotal.formatNumber('#.0')}%`,
    fill: C(t.text), fontSize: 12
  });
  series.ticks.template.setAll({ stroke: C(t.text2) });
  series.data.setAll(rows.map((row, i) => Object.assign({}, row, {
    sliceSettings: { fill: C(colors[i % colors.length]) }
  })));
}
function reportMonthly(id, rows) {
  const t = theme(), root = mk(id);
  const chart = root.container.children.push(am5xy.XYChart.new(root, { layout: root.verticalLayout }));
  const dataRows = rows.map(row => Object.assign({}, row, { monthName: MONTHS[row.month - 1] }));
  const cat = chart.xAxes.push(am5xy.CategoryAxis.new(root, {
    categoryField: "monthName",
    renderer: am5xy.AxisRendererX.new(root, { minGridDistance: 24 })
  }));
  const val = chart.yAxes.push(am5xy.ValueAxis.new(root, {
    min: 0, renderer: am5xy.AxisRendererY.new(root, {})
  }));
  cat.data.setAll(dataRows);
  styleAxis(cat, t); styleAxis(val, t);
  [["revenue", "Revenue", t.s[0]], ["profit", "Profit", t.s[1]]].forEach(([field, name, color]) => {
    const series = chart.series.push(am5xy.LineSeries.new(root, {
      name, xAxis: cat, yAxis: val, categoryXField: "monthName", valueYField: field,
      stroke: C(color), fill: C(color),
      tooltip: am5.Tooltip.new(root, { labelText: "{name}, {categoryX}: EGP {valueY.formatNumber('#,###')}" })
    }));
    series.strokes.template.set("strokeWidth", 3);
    series.bullets.push(() => am5.Bullet.new(root, {
      sprite: am5.Circle.new(root, { radius: 4, fill: C(color), stroke: C(t.card), strokeWidth: 2 })
    }));
    series.data.setAll(dataRows);
  });
  const legend = chart.children.push(am5.Legend.new(root, { centerX: am5.p50, x: am5.p50 }));
  legend.labels.template.setAll({ fill: C(t.text), fontSize: 12 });
  legend.data.setAll(chart.series.values);
}

/* Select the chart pair that matches the active generic report. */
function drawReportCharts(report) {
  ["r1", "r2"].forEach(id => {
    if (roots[id]) { roots[id].dispose(); delete roots[id]; }
  });
  const t = theme();
  if (APP.activeTab === 2) {
    const branches = report.tables[0].rows;
    reportBars("r1", branches, "name", "revenue", t.s[0]);
    reportBars("r2", branches, "name", "profit", t.s[1]);
  } else if (APP.activeTab === 3) {
    reportBars("r1", report.tables[0].rows, "category", "revenue", t.s[0]);
    reportBars("r2", report.tables[1].rows.slice(0, 10), "name", "revenue", t.s[0]);
  } else if (APP.activeTab === 4) {
    reportBars("r1", report.tables[0].rows, "season", "revenue", t.s[0]);
    reportMonthly("r2", report.tables[1].rows);
  } else if (APP.activeTab === 5) {
    reportPie("r1", report.tables[0].rows, "segment", "revenue");
    reportBars("r2", report.tables[1].rows.slice(0, 10), "name", "revenue", t.s[0]);
  } else if (APP.activeTab === 6) {
    reportBars("r1", [
      { label: "Current", value: report.kpis[0].value },
      { label: "Scenario", value: report.kpis[1].value }
    ], "label", "value", t.s[0]);
    reportBars("r2", [
      { label: "Current", value: report.kpis[2].value },
      { label: "Scenario", value: report.kpis[3].value }
    ], "label", "value", t.s[1]);
  }
}

/* ---------- overview chart builders ---------- */
/* ---------- 1. Trend: revenue & profit by month (line / area / column) ---------- */
function chart1() {
  const t = theme(), root = mk("c1");
  const rows = data.monthly.map(d => ({ m: MONTHS[d.m - 1], revenue: d.revenue, profit: d.profit }));
  const chart = root.container.children.push(am5xy.XYChart.new(root, { layout: root.verticalLayout }));
  const x = chart.xAxes.push(am5xy.CategoryAxis.new(root, { categoryField: "m", renderer: am5xy.AxisRendererX.new(root, { minGridDistance: 30 }) }));
  const y = chart.yAxes.push(am5xy.ValueAxis.new(root, { renderer: am5xy.AxisRendererY.new(root, {}) }));
  x.data.setAll(rows); styleAxis(x, t); styleAxis(y, t);
  [["revenue", "Revenue", t.line, "circle"], ["profit", "Profit", t.s[1], "square"]].forEach(([f, name, col, shape]) => {
    let s;
    if (opt.t1 === "column") {
      s = chart.series.push(am5xy.ColumnSeries.new(root, { name, xAxis: x, yAxis: y, valueYField: f, categoryXField: "m", fill: C(col), stroke: C(col) }));
      s.columns.template.setAll({ cornerRadiusTL: 4, cornerRadiusTR: 4, tooltipText: "{name}, {categoryX}: EGP {valueY.formatNumber('#,###')}" });
    } else {
      s = chart.series.push(am5xy.LineSeries.new(root, { name, xAxis: x, yAxis: y, valueYField: f, categoryXField: "m", stroke: C(col), fill: C(col),
        tooltip: am5.Tooltip.new(root, { labelText: "{name}, {categoryX}: EGP {valueY.formatNumber('#,###')}" }) }));
      s.strokes.template.set("strokeWidth", 3);
      if (opt.t1 === "area") s.fills.template.setAll({ visible: true, fillOpacity: 0.18 });
      s.bullets.push(() => am5.Bullet.new(root, { sprite: shape === "circle"
        ? am5.Circle.new(root, { radius: 5, fill: C(col), stroke: C(t.card), strokeWidth: 2 })
        : am5.Rectangle.new(root, { width: 10, height: 10, centerX: am5.p50, centerY: am5.p50, fill: C(col), stroke: C(t.card), strokeWidth: 2 }) }));
    }
    s.data.setAll(rows);
  });
  const lg = chart.children.push(am5.Legend.new(root, { centerX: am5.p50, x: am5.p50 }));
  lg.labels.template.setAll({ fill: C(t.text), fontSize: 13 });
  lg.data.setAll(chart.series.values);
}

/* ---------- 2. Countries (company) or products (branch): bar / column ---------- */
function chart2() {
  const t = theme(), root = mk("c2"), f = opt.m2, horiz = opt.t2 === "bar", pick = !APP.isBranch;
  const rows = data.by2.map(d => ({ name: d.name, value: d[f] })).sort((a, b) => b.value - a.value);
  const chart = root.container.children.push(am5xy.XYChart.new(root, { layout: root.verticalLayout }));
  const catR = horiz ? am5xy.AxisRendererY.new(root, { inversed: true, minGridDistance: 18 }) : am5xy.AxisRendererX.new(root, { minGridDistance: 20 });
  const cat = am5xy.CategoryAxis.new(root, { categoryField: "name", renderer: catR });
  const val = am5xy.ValueAxis.new(root, { min: 0, renderer: horiz ? am5xy.AxisRendererX.new(root, {}) : am5xy.AxisRendererY.new(root, {}) });
  (horiz ? chart.yAxes : chart.xAxes).push(cat); (horiz ? chart.xAxes : chart.yAxes).push(val);
  cat.data.setAll(rows); styleAxis(cat, t); styleAxis(val, t);
  catR.labels.template.setAll(horiz ? { oversizedBehavior: "truncate", maxWidth: 130 } : { rotation: -30, centerY: am5.p50, centerX: am5.p100, oversizedBehavior: "truncate", maxWidth: 90 });
  const s = chart.series.push(am5xy.ColumnSeries.new(root, Object.assign({ xAxis: horiz ? val : cat, yAxis: horiz ? cat : val, fill: C(t.s[0]), stroke: C(t.s[0]) },
    horiz ? { valueXField: "value", categoryYField: "name" } : { valueYField: "value", categoryXField: "name" })));
  const isSel = (tg) => tg.dataItem && tg.dataItem.dataContext.name === state.country;
  s.columns.template.setAll({ cornerRadiusTR: horiz ? 4 : 4, cornerRadiusTL: 4, strokeWidth: 2, cursorOverStyle: pick ? "pointer" : "default",
    tooltipText: "{name}: EGP " + (horiz ? "{valueX.formatNumber('#,###')}" : "{valueY.formatNumber('#,###')}") });
  s.columns.template.adapters.add("fill", (v, tg) => isSel(tg) ? C(t.s[2]) : v);
  s.columns.template.adapters.add("stroke", (v, tg) => isSel(tg) ? C(t.line) : v);
  if (pick) s.columns.template.events.on("click", (ev) => setFilter("country", state.country === ev.target.dataItem.dataContext.name ? "" : ev.target.dataItem.dataContext.name));
  s.bullets.push(() => am5.Bullet.new(root, Object.assign({ sprite: am5.Label.new(root, Object.assign({ populateText: true, fill: C(t.text), fontSize: 12, fontWeight: "600",
    text: horiz ? "{valueX.formatNumber('#.#a')}" : "{valueY.formatNumber('#.#a')}" }, horiz ? { centerY: am5.p50, dx: 6 } : { centerX: am5.p50, dy: -10 })) },
    horiz ? { locationX: 1 } : { locationY: 1 })));
  s.data.setAll(rows);
}

/* ---------- 3. Actual vs target: bullet (bar + target line) or gauge ---------- */
function chart3() {
  const t = theme(), root = mk("c3"), a = data.target.actual, tg = data.target.target;
  const p = tg ? a / tg * 100 : 0;
  if (opt.t3 === "gauge") return gauge(root, t, p);
  const chart = root.container.children.push(am5xy.XYChart.new(root, {}));
  const y = chart.yAxes.push(am5xy.CategoryAxis.new(root, { categoryField: "c", renderer: am5xy.AxisRendererY.new(root, {}) }));
  const x = chart.xAxes.push(am5xy.ValueAxis.new(root, { min: 0, max: Math.max(a, tg) * 1.2 || 1, renderer: am5xy.AxisRendererX.new(root, {}) }));
  y.data.setAll([{ c: "Revenue" }]); styleAxis(x, t); styleAxis(y, t);
  const s = chart.series.push(am5xy.ColumnSeries.new(root, { xAxis: x, yAxis: y, valueXField: "v", categoryYField: "c", fill: C(t.s[0]), stroke: C(t.s[0]) }));
  s.columns.template.setAll({ height: am5.percent(40), cornerRadiusTR: 4, cornerRadiusBR: 4, tooltipText: "Actual: EGP {valueX.formatNumber('#,###')}" });
  s.bullets.push(() => am5.Bullet.new(root, { locationX: 1, sprite: am5.Label.new(root, { text: "Actual " + fmt(a), fill: C(t.text), fontWeight: "700", centerY: am5.p50, dx: -4, centerX: am5.p100, populateText: false }) }));
  s.data.setAll([{ c: "Revenue", v: a }]);
  const di = x.makeDataItem({ value: tg });
  x.createAxisRange(di);
  di.get("grid").setAll({ visible: true, stroke: C(t.s[1]), strokeWidth: 3, strokeOpacity: 1, strokeDasharray: [8, 5] });
  di.get("label").setAll({ visible: true, text: "Target " + fmt(tg), fill: C(t.s[1]), fontWeight: "700", fontSize: 12 });
}
function gauge(root, t, p) {
  const ch = root.container.children.push(am5radar.RadarChart.new(root, { panX: false, panY: false, startAngle: 160, endAngle: 380 }));
  const rd = am5radar.AxisRendererCircular.new(root, { innerRadius: -26, strokeOpacity: 0.1, minGridDistance: 40 });
  rd.labels.template.setAll({ fill: C(t.text2), fontSize: 11 });
  rd.grid.template.set("visible", false);
  const xa = ch.xAxes.push(am5xy.ValueAxis.new(root, { maxDeviation: 0, min: 0, max: 120, strictMinMax: true, renderer: rd }));
  [[0, 100, t.s[2]], [100, 120, t.s[0]]].forEach(([from, to, col]) => {   // below target = peach band, met = main color
    const r = xa.makeDataItem({ value: from, endValue: to });
    xa.createAxisRange(r);
    r.get("axisFill").setAll({ visible: true, fill: C(col), fillOpacity: 1 });
    r.get("label").set("forceHidden", true);
  });
  const hand = am5radar.ClockHand.new(root, { pinRadius: am5.percent(18), radius: am5.percent(92), bottomWidth: 30 });
  hand.pin.setAll({ fill: C(t.text) }); hand.hand.setAll({ fill: C(t.text) });
  const di = xa.makeDataItem({});
  di.set("bullet", am5xy.AxisBullet.new(root, { sprite: hand }));
  xa.createAxisRange(di);
  di.set("value", Math.min(p, 120));
  ch.radarContainer.children.push(am5.Label.new(root, { text: p.toFixed(1) + "%", fontSize: 26, fontWeight: "700", fill: C(t.text), centerX: am5.p50, centerY: am5.p50, dy: 46 }));
}

/* ---------- 4. Category share: donut (top 3 + Other = 4 colors max) or bar ---------- */
function chart4() {
  const t = theme(), root = mk("c4"), rows = data.by4.map(d => ({ c: d.name, v: d.revenue })), total = rows.reduce((s, d) => s + d.v, 0);
  const sel = state.category;
  if (opt.t4 === "donut") {
    const top = rows.slice(0, 3), rest = rows.slice(3).reduce((s, d) => s + d.v, 0);
    const cols = [t.s[0], t.s[1], t.s[2], t.gray];
    const items = top.map((d, i) => Object.assign({}, d, { sliceSettings: { fill: C(cols[i]) } }));
    if (rest > 0) items.push({ c: "Other", v: rest, sliceSettings: { fill: C(cols[3]) } });
    const ch = root.container.children.push(am5percent.PieChart.new(root, { innerRadius: am5.percent(55), layout: root.verticalLayout }));
    const s = ch.series.push(am5percent.PieSeries.new(root, { valueField: "v", categoryField: "c" }));
    s.slices.template.setAll({ templateField: "sliceSettings", stroke: C(t.card), strokeWidth: 3, cursorOverStyle: "pointer", tooltipText: "{category}: EGP {value.formatNumber('#,###')} ({valuePercentTotal.formatNumber('#.0')}%)" });
    s.slices.template.adapters.add("fillOpacity", (v, tg) => sel && tg.dataItem && tg.dataItem.dataContext.c !== sel ? 0.35 : 1);
    s.slices.template.events.on("click", (ev) => { const c = ev.target.dataItem.dataContext.c; if (c !== "Other") setFilter("category", state.category === c ? "" : c); });
    s.labels.template.setAll({ populateText: true, text: "{category}: {valuePercentTotal.formatNumber('#.0')}%", fill: C(t.text), fontSize: 12 });
    s.ticks.template.setAll({ stroke: C(t.text2) });
    s.data.setAll(items);
    return;
  }
  const chart = root.container.children.push(am5xy.XYChart.new(root, { layout: root.verticalLayout }));
  const cat = chart.yAxes.push(am5xy.CategoryAxis.new(root, { categoryField: "c", renderer: am5xy.AxisRendererY.new(root, { inversed: true, minGridDistance: 16 }) }));
  const val = chart.xAxes.push(am5xy.ValueAxis.new(root, { min: 0, renderer: am5xy.AxisRendererX.new(root, {}) }));
  cat.data.setAll(rows); styleAxis(cat, t); styleAxis(val, t);
  const s = chart.series.push(am5xy.ColumnSeries.new(root, { xAxis: val, yAxis: cat, valueXField: "v", categoryYField: "c", fill: C(t.s[0]), stroke: C(t.s[0]) }));
  const isSel = (tg) => tg.dataItem && tg.dataItem.dataContext.c === sel;
  s.columns.template.setAll({ cornerRadiusTR: 4, cornerRadiusBR: 4, strokeWidth: 2, cursorOverStyle: "pointer", tooltipText: "{categoryY}: EGP {valueX.formatNumber('#,###')}" });
  s.columns.template.adapters.add("fill", (v, tg) => isSel(tg) ? C(t.s[2]) : v);
  s.columns.template.adapters.add("stroke", (v, tg) => isSel(tg) ? C(t.line) : v);
  s.columns.template.events.on("click", (ev) => { const c = ev.target.dataItem.dataContext.c; setFilter("category", state.category === c ? "" : c); });
  s.bullets.push(() => am5.Bullet.new(root, { locationX: 1, sprite: am5.Label.new(root, { populateText: true, text: "{valueX.formatNumber('#.#a')}", fill: C(t.text), fontSize: 12, fontWeight: "600", centerY: am5.p50, dx: 6 }) }));
  s.data.setAll(rows);
}

const DRAW = { c1: chart1, c2: chart2, c3: chart3, c4: chart4 };

/* ---------- KPIs, insights, chips ---------- */
function delta(cur, prev, label) {
  if (!prev) return `<span class="delta">no data for last year</span>`;
  const d = (cur - prev) / prev * 100;
  return `<span class="delta ${d >= 0 ? "up" : "down"}">${d >= 0 ? "&#9650;" : "&#9660;"} ${pct(d)} ${label}</span>`;
}
function renderKPIs() {
  const k = data.kpi, tg = data.target, py = state.year - 1;
  const margin = k.revenue ? k.profit / k.revenue * 100 : 0, pm = k.prev_revenue ? k.prev_profit / k.prev_revenue * 100 : null;
  const ach = tg.achievement || 0, gap = ach - 100;
  const behind = tg.quarterly.filter(q => q.status === "Behind target");
  const quarterNote = behind.length
    ? `Behind target in ${behind.map(q => q.quarter).join(", ")}`
    : "Met every quarterly target";
  const card = (name, val, sub) => `<div class="kpi"><span class="kpi-name">${name}</span><strong>${val}</strong>${sub}</div>`;
  $("#kpis").innerHTML =
    card("Total revenue", "EGP " + fmt(k.revenue), delta(k.revenue, k.prev_revenue, "vs " + py)) +
    card("Total profit", "EGP " + fmt(k.profit), delta(k.profit, k.prev_profit, "vs " + py)) +
    card("Profit margin", margin.toFixed(1) + "%", pm === null ? "" :
      `<span class="delta ${margin >= pm ? "up" : "down"}">${margin >= pm ? "&#9650;" : "&#9660;"} ${Math.abs(margin - pm).toFixed(1)} pts vs ${py}</span>`) +
    card("Target achievement", ach.toFixed(1) + "%",
      `<span class="delta ${gap >= 0 ? "up" : "down"}">${gap >= 0 ? "&#9650;" : "&#9660;"} ${Math.abs(gap).toFixed(1)}% ${gap >= 0 ? "above" : "below"} target</span>
       <span class="delta">${escapeHTML(quarterNote)}</span>`);
  const cap = $("#cap3");
  cap.innerHTML = `Actual EGP ${fmt(tg.actual)} vs target EGP ${fmt(tg.target)}. ${escapeHTML(quarterNote)}.`;
}
function renderInsights() {
  const m = data.monthly, c = data.by4, p2 = data.by2, tot = c.reduce((s, d) => s + d.revenue, 0), chips = [];
  if (c.length) chips.push(`<button class="chip" data-f="category" data-v="${c[0].name}">Top category: ${c[0].name}, ${(c[0].revenue / tot * 100).toFixed(0)}% of revenue</button>`);
  if (m.length) { const b = m.reduce((a, d) => d.revenue > a.revenue ? d : a); chips.push(`<span class="chip static">Peak month: ${MONTHS[b.m - 1]}, EGP ${fmt(b.revenue)}</span>`); }
  if (p2.length) chips.push(APP.isBranch ? `<span class="chip static">Best product: ${p2[0].name}</span>` : `<button class="chip" data-f="country" data-v="${p2[0].name}">Top country: ${p2[0].name}, EGP ${fmt(p2[0].revenue)}</button>`);
  const g = data.target.achievement - 100;
  chips.push(`<button class="chip" data-go="card3">${g >= 0 ? "&#9650;" : "&#9660;"} ${Math.abs(g).toFixed(1)}% ${g >= 0 ? "above" : "below"} target</button>`);
  const behind = data.target.quarterly.filter(q => q.status === "Behind target");
  chips.push(`<span class="chip static">${behind.length
    ? `Behind target in ${behind.map(q => q.quarter).join(", ")}`
    : "Met every quarterly target"}</span>`);
  $("#insights").innerHTML = data.kpi.revenue ? chips.join("") : `<span class="chip static">&#9650; No sales match these filters. Try Reset filters.</span>`;
  $("#insights").querySelectorAll("[data-f]").forEach(b => b.onclick = () => setFilter(b.dataset.f, state[b.dataset.f] === b.dataset.v ? "" : b.dataset.v));
  $("#insights").querySelectorAll("[data-go]").forEach(b => b.onclick = () => document.getElementById(b.dataset.go).scrollIntoView({ behavior: "smooth", block: "center" }));
}
function renderChips() {
  const on = [["season", "Season"], ["country", "Country"], ["category", "Category"]].filter(([k]) => (k === "season" ? state.season !== "All" : state[k]));
  $("#chips").innerHTML = on.map(([k, l]) => `<button class="chip x" data-clear="${k}" aria-label="Remove ${l} filter">${l}: ${k === "season" ? state.season : state[k]} &#10005;</button>`).join("");
  $("#chips").querySelectorAll("[data-clear]").forEach(b => b.onclick = () => setFilter(b.dataset.clear, b.dataset.clear === "season" ? "All" : ""));
}

/* ---------- filter state, data loading, and page initialization ---------- */
let defaultYear = null;
function updateResetVisibility() {
  const changed = state.year !== defaultYear || state.season !== "All" ||
    Boolean(state.country) || Boolean(state.category) || state.topN !== 10 || state.extraDiscount !== 5;
  $("#reset").hidden = !changed;
}
function setFilter(k, v) { state[k] = v; if (k === "season") $("#season").value = v; load(); }
function drawAll() { Object.keys(DRAW).forEach(id => { if (shown[id]) DRAW[id](); }); }
function syncReportOptions() {
  const url = new URL(window.location.href);
  if (state.topN === 10) url.searchParams.delete("limit");
  else url.searchParams.set("limit", state.topN);
  if (state.extraDiscount === 5) url.searchParams.delete("extra_discount");
  else url.searchParams.set("extra_discount", state.extraDiscount);
  window.history.replaceState(null, "", url.toString());
}
async function load() {
  updateResetVisibility();
  try {
    const qs = new URLSearchParams({ year: state.year, season: state.season, country: state.country, category: state.category });
    if (APP.activeTab === 1) {
      data = await getJSON("/api/overview?" + qs);
      renderChips(); renderKPIs(); renderInsights(); drawAll();
      return;
    }
    if (APP.activeTab === 5) qs.set("limit", state.topN);
    if (APP.activeTab === 6) qs.set("extra_discount", state.extraDiscount);
    reportData = await getJSON(`/api/report/${APP.activeTab}?${qs}`);
    renderReport(reportData);
  } catch (e) {
    reportData = null;
    const message = `<p class="report-error" role="alert">${escapeHTML(e.message)}</p>`;
    if (APP.activeTab === 1) $("#insights").innerHTML = message;
    else $("#report").innerHTML = message;
  }
}
function layoutGrid() {
  const vis = [...document.querySelectorAll(".card")].filter(c => !c.hidden);
  document.querySelectorAll(".card").forEach(c => c.classList.remove("wide"));
  $("#grid").dataset.count = vis.length;
  if (vis.length === 3) vis[2].classList.add("wide");
}

function setupTabMenu() {
  const toggle = $("#tabToggle");
  const menu = $("#tabMenu");
  if (!toggle || !menu) return;

  let closeTimer;
  const open = () => {
    clearTimeout(closeTimer);
    menu.hidden = false;
    toggle.setAttribute("aria-expanded", "true");
  };
  const close = () => {
    clearTimeout(closeTimer);
    menu.hidden = true;
    toggle.setAttribute("aria-expanded", "false");
  };
  const scheduleClose = () => {
    clearTimeout(closeTimer);
    closeTimer = setTimeout(() => {
      if (!toggle.matches(":hover") && !menu.matches(":hover") &&
          !toggle.contains(document.activeElement) && !menu.contains(document.activeElement)) close();
    }, 180);
  };

  toggle.addEventListener("mouseenter", open);
  toggle.addEventListener("mouseleave", scheduleClose);
  toggle.addEventListener("focus", open);
  toggle.addEventListener("click", event => {
    if (menu.hidden) open();
    else if (event.detail === 0) close();
  });
  menu.addEventListener("mouseenter", open);
  menu.addEventListener("mouseleave", scheduleClose);
  document.addEventListener("pointerdown", event => {
    if (!toggle.contains(event.target) && !menu.contains(event.target)) close();
  });
  document.addEventListener("focusin", event => {
    if (!toggle.contains(event.target) && !menu.contains(event.target)) close();
  });
  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && !menu.hidden) {
      toggle.focus();
      close();
    }
  });
  menu.querySelectorAll(".tab").forEach(tab => tab.addEventListener("click", event => {
    if (event.button === 0 && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) close();
  }));
}

setupTabMenu();

(async function init() {
  const meta = await getJSON("/api/meta");
  $("#year").innerHTML = meta.years.map(y => `<option>${y}</option>`).join("");
  $("#season").innerHTML = `<option value="All">All seasons</option>` + meta.seasons.map(s => `<option>${s}</option>`).join("");
  const params = new URLSearchParams(window.location.search);
  const requestedYear = Number(params.get("year"));
  state.year = meta.years.includes(requestedYear) ? requestedYear : meta.years[0];
  defaultYear = meta.years[0];
  const requestedSeason = params.get("season");
  state.season = requestedSeason === "All" || meta.seasons.includes(requestedSeason) ? requestedSeason || "All" : "All";
  state.country = params.get("country") || "";
  state.category = params.get("category") || "";
  const requestedTopN = Number(params.get("limit"));
  if ([5, 10, 20, 50].includes(requestedTopN)) state.topN = requestedTopN;
  const discountParam = params.get("extra_discount");
  if (discountParam !== null) {
    const requestedDiscount = Number(discountParam);
    if (Number.isFinite(requestedDiscount) && requestedDiscount >= 0 && requestedDiscount <= 50) state.extraDiscount = requestedDiscount;
  }
  $("#year").value = String(state.year);
  $("#season").value = state.season;
  if (APP.isBranch) $("#t2title").textContent = "Top products by revenue (EGP)";
  $("#year").onchange = (e) => { state.year = Number(e.target.value); load(); };
  $("#season").onchange = (e) => { state.season = e.target.value; load(); };
  $("#reset").onclick = () => {
    Object.assign(state, { year: defaultYear, season: "All", country: "", category: "", topN: 10, extraDiscount: 5 });
    $("#year").value = String(defaultYear);
    $("#season").value = "All";
    syncReportOptions();
    load();
  };
  document.querySelectorAll(".tab").forEach(tab => tab.addEventListener("click", event => {
    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    const url = new URL(tab.href);
    url.searchParams.set("year", state.year);
    url.searchParams.set("season", state.season);
    if (state.country) url.searchParams.set("country", state.country);
    if (state.category) url.searchParams.set("category", state.category);
    if (state.topN !== 10) url.searchParams.set("limit", state.topN);
    if (state.extraDiscount !== 5) url.searchParams.set("extra_discount", state.extraDiscount);
    window.location.href = url.toString();
  }));
  document.querySelectorAll("input[type=radio][data-chart]").forEach(r => r.onchange = () => { opt[r.name] = r.value; if (data) DRAW[r.dataset.chart](); });
  document.querySelectorAll("input[data-show]").forEach(cb => cb.onchange = () => {
    const id = cb.dataset.show; shown[id] = cb.checked;
    document.getElementById("card" + id.slice(1)).hidden = !cb.checked;
    if (!cb.checked && roots[id]) { roots[id].dispose(); delete roots[id]; }
    layoutGrid(); if (cb.checked && data) DRAW[id]();
    Object.values(roots).forEach(r => r.resize());
  });
  new MutationObserver(() => {
    if (APP.activeTab === 1 && data) drawAll();
    else if (reportData) renderReport(reportData);
  }).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  layoutGrid();
  load();
})();
