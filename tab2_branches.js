// Branch report: fetches filtered KPIs/table rows, draws revenue columns with a
// profit-margin line, and cross-filters the table when a branch is selected.
const COLORS = {
  light: { card: 0xFFFFFF, text: 0x2A0A4F, text2: 0x57436F, grid: 0xE6DEF5, revenue: 0x4B0082, margin: 0x0F766E, alert: 0xE11D48, benchmark: 0x7D3CFF },
  dark: { card: 0x1C1C22, text: 0xF7F3FF, text2: 0xA9A5B8, grid: 0x2E2E38, revenue: 0xB79CFF, margin: 0x2DD4BF, alert: 0xFF3B5C, benchmark: 0xB79CFF }
};

let coreRef;
let reportData;
let chartRoot;
let loadSequence = 0;

// Theme colors and formatters are shared by the combo chart, KPIs, and table.
function palette() {
  return COLORS[document.documentElement.dataset.theme === "dark" ? "dark" : "light"];
}

function money(value) {
  const amount = Number(value) || 0;
  const absolute = Math.abs(amount);
  const compact = absolute >= 1e9 ? `${(amount / 1e9).toFixed(1)}B`
    : absolute >= 1e6 ? `${(amount / 1e6).toFixed(1)}M`
      : absolute >= 1e3 ? `${(amount / 1e3).toFixed(0)}K`
        : coreRef.formatNumber(amount, 0);
  return `${amount < 0 ? "⚠️ " : ""}EGP ${compact}`;
}

function formatValue(value, format) {
  if (value == null) return "—";
  if (format === "money") return money(value);
  if (format === "percent") return `${Number(value) < 0 ? "⚠️ " : ""}${Number(value).toFixed(1)}%`;
  if (format === "count") return Number(value).toLocaleString();
  return coreRef.escapeHTML(value);
}

// Build the branch report's chart/table containers before the API response is
// rendered into them.
function renderShell() {
  const host = document.getElementById("tab-content");
  const app = document.createElement("div");
  app.id = "branches-app";
  app.innerHTML = `
    <header class="report-header"><div>
      <h1 id="branches-title">Sales &amp; Branches</h1>
      <p id="branches-description">Compare sales, units, and profit across branches for the selected period.</p>
    </div></header>
    <section class="report-kpis" id="branches-kpis" aria-label="Branch report key numbers"></section>
    <section class="report-charts branch-charts" aria-label="Branch revenue and margin chart">
      <article class="report-chart branch-combo-chart">
        <h2 id="branch-combo-heading">Revenue and profit margin by branch</h2>
        <div class="report-chart-area" id="branch-combo-chart" role="img" aria-label="Revenue columns and profit margin line by branch"></div>
      </article>
    </section>
    <section class="report-table" id="branch-table-panel">
      <h2 id="branch-table-title">Branch performance</h2>
      <div class="table-scroll" id="branch-table-scroll">
        <table id="branch-table" aria-label="Branch performance">
          <thead></thead>
          <tbody></tbody>
        </table>
      </div>
    </section>`;
  host.prepend(app);
  const selection = document.getElementById("table-selection");
  if (selection) document.getElementById("branch-table-scroll").before(selection);
}

function renderKpis(kpis) {
  document.getElementById("branches-kpis").innerHTML = kpis.map(item =>
    `<article class="report-kpi"><span>${coreRef.escapeHTML(item.label)}</span><strong>${formatValue(item.value, item.format)}</strong></article>`
  ).join("");
}

function renderTable(table) {
  const topColumns = new Set(["revenue", "profit", "profit_margin", "achievement"]);
  const topThresholds = new Map(table.columns.filter(column => topColumns.has(column.key)).map(column => {
    const values = table.rows.map(row => Number(row[column.key])).filter(Number.isFinite).sort((a, b) => a - b);
    return [column.key, values.length ? values[Math.max(0, Math.ceil(values.length * 0.75) - 1)] : Infinity];
  }));
  const head = table.columns.map(column =>
    `<th scope="col">${coreRef.escapeHTML(column.label)}</th>`
  ).join("");
  const body = table.rows.length ? table.rows.map(row =>
    `<tr data-branch-id="${coreRef.escapeHTML(row.branch_id)}">${table.columns.map(column =>
      `<td>${coreRef.decorateTableCell(
        row[column.key], formatValue(row[column.key], column.format), column.key,
        topThresholds.has(column.key) && Number(row[column.key]) >= topThresholds.get(column.key)
      )}</td>`
    ).join("")}</tr>`
  ).join("") : `<tr><td class="report-empty" colspan="${table.columns.length}">No branches match these filters.</td></tr>`;
  document.getElementById("branch-table-title").textContent = table.title;
  document.querySelector("#branch-table thead").innerHTML = `<tr>${head}</tr>`;
  document.querySelector("#branch-table tbody").innerHTML = body;
}

function selectBranch(row) {
  if (!row || row.branch_id == null) return;
  coreRef.filterTableRows("#branch-table", "branchId", row.branch_id);
}

// Use a revenue axis and a separate margin axis so percentages stay visible;
// clicking either series selects the corresponding branch in the table.
function drawCombo(rows, benchmark) {
  if (chartRoot) {
    chartRoot.dispose();
    chartRoot = null;
  }
  const target = document.getElementById("branch-combo-chart");
  target.innerHTML = "";
  if (!rows.length) {
    target.innerHTML = `<p class="report-empty">No branch data matches these filters.</p>`;
    return;
  }

  const t = palette();
  const root = am5.Root.new("branch-combo-chart");
  chartRoot = root;
  root.interfaceColors.set("text", am5.color(t.text2));
  root.interfaceColors.set("grid", am5.color(t.grid));
  root.numberFormatter.set("numberFormat", "#,###.#a");

  const chart = root.container.children.push(am5xy.XYChart.new(root, {
    panX: false, panY: false, layout: root.verticalLayout
  }));
  const chartRows = rows.map(row => Object.assign({}, row, {
    margin_warning: Number(row.profit_margin) < 0 ? "⚠️ Loss" : ""
  }));
  const x = chart.xAxes.push(am5xy.CategoryAxis.new(root, {
    categoryField: "name",
    renderer: am5xy.AxisRendererX.new(root, { minGridDistance: 28 })
  }));
  const revenueAxisSettings = { min: 0, renderer: am5xy.AxisRendererY.new(root, {}) };
  if (benchmark && Number.isFinite(Number(benchmark.average_revenue))) {
    revenueAxisSettings.max = Math.max(
      Number(benchmark.average_revenue), ...chartRows.map(row => Number(row.revenue) || 0)
    ) * 1.08 || 1;
    revenueAxisSettings.strictMinMax = true;
  }
  const revenueAxis = chart.yAxes.push(am5xy.ValueAxis.new(root, revenueAxisSettings));
  const margins = rows.map(row => Number(row.profit_margin) || 0);
  const marginMin = Math.min(0, ...margins);
  const marginMax = Math.max(0, ...margins);
  const marginPadding = Math.max(2, (marginMax - marginMin) * 0.12);
  const marginAxis = chart.yAxes.push(am5xy.ValueAxis.new(root, {
    min: marginMin - marginPadding,
    max: marginMax + marginPadding,
    strictMinMax: true,
    numberFormat: "#.0'%'",
    renderer: am5xy.AxisRendererY.new(root, { opposite: true })
  }));

  x.data.setAll(chartRows);
  [x, revenueAxis, marginAxis].forEach(axis => {
    const renderer = axis.get("renderer");
    renderer.labels.template.setAll({ fill: am5.color(t.text2), fontSize: 11, fontWeight: "600" });
    renderer.grid.template.setAll({ stroke: am5.color(t.grid), strokeOpacity: 0.8 });
  });
  revenueAxis.get("renderer").grid.template.setAll({ stroke: am5.color(t.grid), strokeOpacity: 0.7 });
  marginAxis.get("renderer").grid.template.set("visible", false);
  x.get("renderer").labels.template.setAll({
    rotation: -25, centerX: am5.p100, centerY: am5.p50,
    oversizedBehavior: "truncate", maxWidth: 105
  });

  const zero = marginAxis.makeDataItem({ value: 0 });
  marginAxis.createAxisRange(zero);
  zero.get("grid").setAll({ visible: true, stroke: am5.color(t.text2), strokeOpacity: 0.9, strokeWidth: 1.5, strokeDasharray: [5, 4] });
  zero.get("label").set("forceHidden", true);

  if (benchmark && Number.isFinite(Number(benchmark.average_revenue))) {
    const average = revenueAxis.makeDataItem({ value: Number(benchmark.average_revenue) });
    revenueAxis.createAxisRange(average);
    average.get("grid").setAll({
      visible: true, stroke: am5.color(t.benchmark), strokeOpacity: 0.95,
      strokeWidth: 2, strokeDasharray: [6, 4]
    });
    average.get("label").set("forceHidden", true);
  }

  const revenueSeries = chart.series.push(am5xy.ColumnSeries.new(root, {
    name: "Revenue", xAxis: x, yAxis: revenueAxis,
    valueYField: "revenue", categoryXField: "name",
    fill: am5.color(t.revenue), stroke: am5.color(t.revenue)
  }));
  revenueSeries.columns.template.setAll({
    cornerRadiusTL: 4, cornerRadiusTR: 4,
    tooltipText: "{categoryX}\nRevenue: EGP {valueY.formatNumber('#,###')}",
    cursorOverStyle: "pointer"
  });
  revenueSeries.columns.template.events.on("click", event => {
    const item = event.target.dataItem;
    if (item) selectBranch(item.dataContext);
  });
  revenueSeries.data.setAll(chartRows);

  const marginSeries = chart.series.push(am5xy.LineSeries.new(root, {
    name: "Profit margin", xAxis: x, yAxis: marginAxis,
    valueYField: "profit_margin", categoryXField: "name",
    stroke: am5.color(t.margin), fill: am5.color(t.margin),
    tooltip: am5.Tooltip.new(root, {
      labelText: "{categoryX}\nProfit margin: {valueY.formatNumber('#.0')}% {margin_warning}"
    })
  }));
  marginSeries.strokes.template.setAll({ strokeWidth: 3 });
  marginSeries.bullets.push((bulletRoot, series, dataItem) => {
    const markerColor = Number(dataItem.dataContext.profit_margin) < 0 ? t.alert : t.margin;
    const marker = am5.Circle.new(bulletRoot, {
      radius: 5, fill: am5.color(markerColor), stroke: am5.color(t.card),
      strokeWidth: 2, cursorOverStyle: "pointer"
    });
    marker.events.on("click", () => selectBranch(dataItem.dataContext));
    return am5.Bullet.new(bulletRoot, { sprite: marker });
  });
  marginSeries.data.setAll(chartRows);

  const legend = chart.children.push(am5.Legend.new(root, { centerX: am5.p50, x: am5.p50 }));
  legend.labels.template.setAll({ fill: am5.color(t.text), fontSize: 12 });
  legend.data.setAll(chart.series.values);
}

function renderReport(report) {
  coreRef.clearTableSelection();
  reportData = report;
  document.getElementById("branches-title").textContent = report.title;
  const benchmark = report.branch_comparison;
  const description = document.getElementById("branches-description");
  const heading = document.getElementById("branch-combo-heading");
  if (benchmark) {
    const revenueGap = Number(benchmark.branch_revenue) - Number(benchmark.average_revenue);
    const revenueDirection = revenueGap >= 0 ? "above" : "below";
    const averageRevenue = Number(benchmark.average_revenue);
    const revenueGapText = averageRevenue
      ? `(${Math.abs(revenueGap / averageRevenue * 100).toFixed(1)}% ${revenueDirection})`
      : "(no average available)";
    description.textContent = `Revenue ${money(benchmark.branch_revenue)} vs company avg ${money(averageRevenue)} ${revenueGapText}; margin ${formatValue(benchmark.branch_profit_margin, "percent")} vs ${formatValue(benchmark.average_profit_margin, "percent")}. Dashed line = avg revenue.`;
    heading.textContent = "Branch performance vs. company average";
  } else {
    description.textContent = report.description;
    heading.textContent = "Revenue and profit margin by branch";
  }
  renderKpis(report.kpis);
  const table = report.tables[0];
  if (!table) throw new Error("The branch report did not include its performance table.");
  renderTable(table);
  drawCombo(table.rows, benchmark);
}

// Ignore an older response if filters triggered a newer request in the meantime.
async function reload() {
  const sequence = ++loadSequence;
  const result = await coreRef.api("/api/report/2");
  if (sequence !== loadSequence) return;
  renderReport(result);
  const error = document.getElementById("app-error");
  if (error) error.hidden = true;
}

export async function init(core) {
  // Register this module with shared filters and load its initial report.
  coreRef = core;
  renderShell();
  core.bindFilters();
  core.onFiltersChange(() => reload().catch(error => core.showError(error.message)));
  await reload();
}

export function onThemeChange() {
  if (reportData) drawCombo(reportData.tables[0].rows, reportData.branch_comparison);
}
