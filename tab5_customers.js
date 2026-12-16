// Customer report: renders segment revenue and customer spend/order charts,
// plus segment and selectable top-N tables from the filtered API responses.
const COLORS = {
  light: {
    card: 0xFFFFFF, text: 0x2A0A4F, text2: 0x57436F, grid: 0xE6DEF5,
    segments: [0x4B0082, 0x7D3CFF, 0xD93A62, 0xE19B67, 0x9575CD, 0x5E35B1]
  },
  dark: {
    card: 0x1C1C22, text: 0xF7F3FF, text2: 0xA9A5B8, grid: 0x2E2E38,
    segments: [0xB79CFF, 0x7D3CFF, 0xFF6B8F, 0xFFC17A, 0xE8BCFF, 0x9B7DE3]
  }
};

let coreRef;
let reportData;
let customerData;
let segmentRoot;
let scatterRoot;
let loadSequence = 0;

// Theme and formatters are shared by customer charts, KPIs, and tables.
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
  if (format === "count") return Number(value).toLocaleString();
  return coreRef.escapeHTML(value);
}

// Build the customer report, including the selectable top-customer limit.
function renderShell() {
  const app = document.createElement("div");
  app.id = "customers-app";
  app.innerHTML = `
    <header class="report-header">
      <div>
        <h1 id="customers-title">Customers &amp; Top N</h1>
        <p id="customers-description">Review customer segments and top customers by revenue.</p>
      </div>
      <label class="report-control" for="customer-limit">
        Show
        <select id="customer-limit" aria-label="Number of top customers">
          <option value="5">5 customers</option>
          <option value="10">10 customers</option>
          <option value="20">20 customers</option>
          <option value="50">50 customers</option>
        </select>
      </label>
    </header>
    <section class="report-kpis" id="customers-kpis" aria-label="Customer report key numbers"></section>
    <section class="report-charts customer-charts" aria-label="Customer analysis charts">
      <article class="report-chart customer-chart-card">
        <h2>Revenue share by customer segment</h2>
        <div class="report-chart-area" id="customer-segment-chart" role="img" aria-label="Donut chart showing revenue share by customer segment"></div>
      </article>
      <article class="report-chart customer-chart-card">
        <h2>Customer spend vs. orders (top 150)</h2>
        <div class="report-chart-area" id="customer-scatter-chart" role="img" aria-label="Customer scatter plot showing order count versus total spend, colored by segment"></div>
        <div class="customer-chart-legend" id="customer-scatter-legend" aria-label="Customer segment legend"></div>
      </article>
    </section>
    <section class="report-table">
      <h2 id="customer-segment-table-title">Customer segments</h2>
      <div class="table-scroll">
        <table id="customer-segment-table" aria-label="Customer segments"><thead></thead><tbody></tbody></table>
      </div>
    </section>
    <section class="report-table">
      <h2 id="top-customer-table-title">Top customers</h2>
      <div class="table-scroll">
        <table id="top-customer-table" aria-label="Top customers"><thead></thead><tbody></tbody></table>
      </div>
    </section>`;
  document.getElementById("tab-content").prepend(app);
  const limit = document.getElementById("customer-limit");
  limit.value = String(coreRef.filters.topN);
  limit.addEventListener("change", () => coreRef.setFilters({ topN: Number(limit.value) }));
}

function renderKpis(kpis) {
  document.getElementById("customers-kpis").innerHTML = kpis.map(item =>
    `<article class="report-kpi"><span>${coreRef.escapeHTML(item.label)}</span><strong>${formatValue(item.value, item.format)}</strong></article>`
  ).join("");
}

function renderTable(table, tableId, titleId) {
  const headings = table.columns.map(column =>
    `<th scope="col">${coreRef.escapeHTML(column.label)}</th>`
  ).join("");
  const rows = table.rows.length ? table.rows.map(row =>
    `<tr>${table.columns.map(column =>
      `<td>${formatValue(row[column.key], column.format)}</td>`
    ).join("")}</tr>`
  ).join("") : `<tr><td class="report-empty" colspan="${table.columns.length}">No data matches these filters.</td></tr>`;
  document.getElementById(titleId).textContent = table.title;
  const tableElement = document.getElementById(tableId);
  tableElement.querySelector("thead").innerHTML = `<tr>${headings}</tr>`;
  tableElement.querySelector("tbody").innerHTML = rows;
}

// Draw the segment revenue mix as a donut chart.
function drawSegmentChart(rows) {
  if (segmentRoot) {
    segmentRoot.dispose();
    segmentRoot = null;
  }
  const target = document.getElementById("customer-segment-chart");
  target.innerHTML = "";
  if (!rows.length) {
    target.innerHTML = `<p class="report-empty">No customer segment data matches these filters.</p>`;
    return;
  }

  const t = palette();
  const root = am5.Root.new("customer-segment-chart");
  segmentRoot = root;
  root.interfaceColors.set("text", am5.color(t.text2));
  const chart = root.container.children.push(am5percent.PieChart.new(root, {
    innerRadius: am5.percent(56),
    layout: root.verticalLayout
  }));
  const series = chart.series.push(am5percent.PieSeries.new(root, {
    valueField: "revenue",
    categoryField: "segment"
  }));
  series.slices.template.setAll({
    stroke: am5.color(t.card),
    strokeWidth: 2,
    tooltipText: "{category}: EGP {value.formatNumber('#,###')} ({valuePercentTotal.formatNumber('#.0')}%)",
    templateField: "sliceSettings"
  });
  series.labels.template.setAll({
    populateText: true,
    text: "{category}: {valuePercentTotal.formatNumber('#.0')}%",
    fill: am5.color(t.text),
    fontSize: 10,
    oversizedBehavior: "truncate",
    maxWidth: 130
  });
  series.ticks.template.setAll({ stroke: am5.color(t.text2) });
  series.data.setAll(rows.map((row, index) => Object.assign({}, row, {
    revenue: Number(row.revenue) || 0,
    sliceSettings: { fill: am5.color(t.segments[index % t.segments.length]) }
  })));
}

// Plot customer order counts against spend, grouping points by segment for
// color and a matching legend.
function drawCustomerScatter(rows) {
  if (scatterRoot) {
    scatterRoot.dispose();
    scatterRoot = null;
  }
  const target = document.getElementById("customer-scatter-chart");
  const legend = document.getElementById("customer-scatter-legend");
  target.innerHTML = "";
  legend.innerHTML = "";
  if (!rows.length) {
    target.innerHTML = `<p class="report-empty">No customer data matches these filters.</p>`;
    return;
  }

  const t = palette();
  const root = am5.Root.new("customer-scatter-chart");
  scatterRoot = root;
  root.interfaceColors.set("text", am5.color(t.text2));
  root.interfaceColors.set("grid", am5.color(t.grid));
  root.numberFormatter.set("numberFormat", "#,###.#a");

  const segments = [...new Set(rows.map(row => row.segment))].sort();
  const chart = root.container.children.push(am5xy.XYChart.new(root, {
    panX: false, panY: false, layout: root.verticalLayout
  }));
  const x = chart.xAxes.push(am5xy.ValueAxis.new(root, {
    min: 0,
    renderer: am5xy.AxisRendererX.new(root, { minGridDistance: 28 })
  }));
  const y = chart.yAxes.push(am5xy.ValueAxis.new(root, {
    min: 0,
    numberFormat: "#,###.#a",
    renderer: am5xy.AxisRendererY.new(root, {})
  }));
  [x, y].forEach(axis => {
    const renderer = axis.get("renderer");
    renderer.labels.template.setAll({ fill: am5.color(t.text2), fontSize: 11, fontWeight: "600" });
    renderer.grid.template.setAll({ stroke: am5.color(t.grid), strokeOpacity: 0.8 });
  });
  segments.forEach((segment, index) => {
    const color = t.segments[index % t.segments.length];
    const points = rows.filter(row => row.segment === segment).map(row => Object.assign({}, row, {
      customer: row.name,
      orders: Number(row.orders) || 0,
      spend: Number(row.spend) || 0
    }));
    const series = chart.series.push(am5xy.LineSeries.new(root, {
      name: segment,
      xAxis: x,
      yAxis: y,
      valueXField: "orders",
      valueYField: "spend"
    }));
    series.strokes.template.setAll({ visible: false, strokeOpacity: 0 });
    series.fills.template.set("visible", false);
    series.bullets.push((bulletRoot, chartSeries, dataItem) => {
      const row = dataItem.dataContext;
      const marker = am5.Circle.new(bulletRoot, {
        radius: 4.5,
        fill: am5.color(color),
        fillOpacity: 0.58,
        stroke: am5.color(t.card),
        strokeWidth: 1,
        tooltipText: "{customer}\nSegment: {segment}\nOrders: {orders.formatNumber('#,###')}\nSpend: EGP {spend.formatNumber('#,###')}"
      });
      return am5.Bullet.new(bulletRoot, { sprite: marker });
    });
    series.data.setAll(points);
  });

  legend.innerHTML = segments.map((segment, index) => {
    const color = t.segments[index % t.segments.length].toString(16).padStart(6, "0");
    return `<span class="customer-chart-legend-item"><i class="customer-chart-swatch" style="background-color:#${color}" aria-hidden="true"></i>${coreRef.escapeHTML(segment)}</span>`;
  }).join("");
}

// Validate and display the two API responses used by the report.
function renderReport(report, extended) {
  reportData = report;
  customerData = extended;
  document.getElementById("customers-title").textContent = report.title;
  document.getElementById("customers-description").textContent = report.description;
  renderKpis(report.kpis);
  const segmentTable = report.tables.find(table => table.title === "Customer segments");
  const customerTable = report.tables.find(table => table.title === "Top customers");
  if (!segmentTable || !customerTable) {
    throw new Error("The customer report did not include both segment and top-customer tables.");
  }
  renderTable(segmentTable, "customer-segment-table", "customer-segment-table-title");
  renderTable(customerTable, "top-customer-table", "top-customer-table-title");
  drawSegmentChart(segmentTable.rows);
  drawCustomerScatter(extended.scatter || []);
}

async function reload() {
  const sequence = ++loadSequence;
  const results = await Promise.all([
    coreRef.api("/api/report/5"),
    coreRef.api("/api/tab5/customers")
  ]);
  if (sequence !== loadSequence) return;
  renderReport(results[0], results[1]);
  const error = document.getElementById("app-error");
  if (error) error.hidden = true;
}

export async function init(core) {
  // Keep the top-N control synchronized with shared filters and reload on change.
  coreRef = core;
  renderShell();
  core.bindFilters();
  core.onFiltersChange(values => {
    const limit = document.getElementById("customer-limit");
    if (limit) limit.value = String(values.topN);
    reload().catch(error => core.showError(error.message));
  });
  await reload();
}

export function onThemeChange() {
  if (!reportData || !customerData) return;
  drawSegmentChart(reportData.tables.find(table => table.title === "Customer segments").rows);
  drawCustomerScatter(customerData.scatter || []);
}
