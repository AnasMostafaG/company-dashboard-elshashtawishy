// Product report: combines category/product tables with a units-versus-margin
// bubble chart; bubble size encodes revenue and clicks filter the product table.
const COLORS = {
  light: { card: 0xFFFFFF, text: 0x2A0A4F, text2: 0x57436F, grid: 0xE6DEF5, profit: 0x0F766E, alert: 0xE11D48 },
  dark: { card: 0x1C1C22, text: 0xF7F3FF, text2: 0xA9A5B8, grid: 0x2E2E38, profit: 0x2DD4BF, alert: 0xFF3B5C }
};

let coreRef;
let reportData;
let chartRoot;
let loadSequence = 0;

// Theme and formatting helpers keep chart labels and table values consistent.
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

// Create the product chart, KPI, and two table regions used by this report.
function renderShell() {
  const host = document.getElementById("tab-content");
  const app = document.createElement("div");
  app.id = "products-app";
  app.innerHTML = `
    <header class="report-header"><div>
      <h1 id="products-title">Products &amp; Categories</h1>
      <p id="products-description">Compare category performance and the products contributing most to revenue.</p>
    </div></header>
    <section class="report-kpis" id="products-kpis" aria-label="Product report key numbers"></section>
    <section class="report-charts product-charts" aria-label="Product performance chart">
      <article class="report-chart product-bubble-card">
        <h2>Units sold vs. profit margin by product</h2>
        <div class="report-chart-area" id="product-bubble-chart" role="img" aria-label="Product bubbles sized by revenue, plotted by units sold and profit margin"></div>
        <div class="product-chart-legend">
          <span class="overview-legend-item"><i class="overview-swatch product-profit-marker" id="product-profit-swatch"></i>Profit</span>
          <span class="overview-legend-item"><i class="overview-swatch product-loss-marker" id="product-loss-swatch"></i>▼ Loss</span>
          <span>X = units sold · Y = profit margin</span>
          <span>Bubble size = revenue</span>
          <span>Dashed line = 0% margin</span>
        </div>
      </article>
    </section>
    <section class="report-table" id="product-table-panel">
      <h2 id="product-table-title">Top products</h2>
      <div class="table-scroll" id="product-table-scroll">
        <table id="product-table" aria-label="Top products">
          <thead></thead>
          <tbody></tbody>
        </table>
      </div>
    </section>
    <section class="report-table" id="category-table-panel">
      <h2 id="category-table-title">Category performance</h2>
      <div class="table-scroll">
        <table id="category-table" aria-label="Category performance">
          <thead></thead>
          <tbody></tbody>
        </table>
      </div>
    </section>`;
  host.prepend(app);
  const selection = document.getElementById("table-selection");
  if (selection) document.getElementById("product-table-scroll").before(selection);
}

function renderKpis(kpis) {
  document.getElementById("products-kpis").innerHTML = kpis.map(item =>
    `<article class="report-kpi"><span>${coreRef.escapeHTML(item.label)}</span><strong>${formatValue(item.value, item.format)}</strong></article>`
  ).join("");
}

function renderTable(table, tableId, productTable) {
  const topColumns = new Set(["revenue", "profit", "margin"]);
  const topThresholds = new Map(table.columns.filter(column => topColumns.has(column.key)).map(column => {
    const values = table.rows.map(row => Number(row[column.key])).filter(Number.isFinite).sort((a, b) => a - b);
    return [column.key, values.length ? values[Math.max(0, Math.ceil(values.length * 0.75) - 1)] : Infinity];
  }));
  const headings = table.columns.map(column =>
    `<th scope="col">${coreRef.escapeHTML(column.label)}</th>`
  ).join("");
  const rows = table.rows.length ? table.rows.map(row => {
    const dataAttribute = productTable
      ? ` data-product-id="${coreRef.escapeHTML(row.product_id)}"` : "";
    return `<tr${dataAttribute}>${table.columns.map(column =>
      `<td>${coreRef.decorateTableCell(
        row[column.key], formatValue(row[column.key], column.format), column.key,
        topThresholds.has(column.key) && Number(row[column.key]) >= topThresholds.get(column.key)
      )}</td>`
    ).join("")}</tr>`;
  }).join("") : `<tr><td class="report-empty" colspan="${table.columns.length}">No data matches these filters.</td></tr>`;
  const tableElement = document.getElementById(tableId);
  tableElement.querySelector("thead").innerHTML = `<tr>${headings}</tr>`;
  tableElement.querySelector("tbody").innerHTML = rows;
  document.getElementById(productTable ? "product-table-title" : "category-table-title").textContent = table.title;
}

// Selecting a bubble delegates row matching/reset behavior to the shared core.
function selectProduct(row) {
  if (!row || row.product_id == null) return;
  coreRef.filterTableRows("#product-table", "productId", row.product_id);
}

function drawBubbleChart(rows) {
  if (chartRoot) {
    chartRoot.dispose();
    chartRoot = null;
  }
  const target = document.getElementById("product-bubble-chart");
  target.innerHTML = "";
  if (!rows.length) {
    target.innerHTML = `<p class="report-empty">No product data matches these filters.</p>`;
    return;
  }

  const t = palette();
  const root = am5.Root.new("product-bubble-chart");
  chartRoot = root;
  root.interfaceColors.set("text", am5.color(t.text2));
  root.interfaceColors.set("grid", am5.color(t.grid));
  root.numberFormatter.set("numberFormat", "#,###.#a");

  const chart = root.container.children.push(am5xy.XYChart.new(root, {
    panX: false, panY: false, layout: root.verticalLayout
  }));
  const x = chart.xAxes.push(am5xy.ValueAxis.new(root, {
    min: 0, renderer: am5xy.AxisRendererX.new(root, {})
  }));
  const chartRows = rows.map(row => Object.assign({}, row, {
    product_name: row.name,
    units: Number(row.units) || 0,
    margin: Number(row.margin) || 0,
    revenue: Number(row.revenue) || 0
  }));
  const margins = chartRows.map(row => row.margin);
  const minimum = Math.min(0, ...margins);
  const maximum = Math.max(0, ...margins);
  const padding = Math.max(2, (maximum - minimum) * 0.12);
  const y = chart.yAxes.push(am5xy.ValueAxis.new(root, {
    min: minimum - padding,
    max: maximum + padding,
    strictMinMax: true,
    numberFormat: "#.0'%'",
    renderer: am5xy.AxisRendererY.new(root, {})
  }));
  [x, y].forEach(axis => {
    const renderer = axis.get("renderer");
    renderer.labels.template.setAll({ fill: am5.color(t.text2), fontSize: 11, fontWeight: "600" });
    renderer.grid.template.setAll({ stroke: am5.color(t.grid), strokeOpacity: 0.8 });
  });

  const zero = y.makeDataItem({ value: 0 });
  y.createAxisRange(zero);
  zero.get("grid").setAll({ visible: true, stroke: am5.color(t.text2), strokeOpacity: 0.9, strokeWidth: 1.5, strokeDasharray: [5, 4] });
  zero.get("label").set("forceHidden", true);

  const maxRevenue = Math.max(1, ...chartRows.map(row => Math.max(0, row.revenue)));
  const series = chart.series.push(am5xy.LineSeries.new(root, {
    xAxis: x,
    yAxis: y,
    valueXField: "units",
    valueYField: "margin"
  }));
  series.strokes.template.setAll({ visible: false, strokeOpacity: 0 });
  series.fills.template.set("visible", false);
  series.bullets.push((bulletRoot, chartSeries, dataItem) => {
    const row = dataItem.dataContext;
    const revenue = Math.max(0, Number(row.revenue) || 0);
    const radius = 5 + 13 * Math.sqrt(revenue / maxRevenue);
    const isLoss = Number(row.margin) < 0;
    const shade = isLoss ? t.alert : t.profit;
    const markerSettings = {
      fill: am5.color(shade),
      fillOpacity: 0.7,
      stroke: am5.color(t.card),
      strokeWidth: 2,
      tooltipText: "{product_name}{loss_warning}\nUnits sold: {units.formatNumber('#,###')}\nProfit margin: {margin.formatNumber('#.0')}%\nRevenue: EGP {revenue.formatNumber('#,###')}",
      cursorOverStyle: "pointer"
    };
    const marker = isLoss
      ? am5.Triangle.new(bulletRoot, Object.assign(markerSettings, {
        width: radius * 2, height: radius * 2, rotation: 180
      }))
      : am5.Circle.new(bulletRoot, Object.assign(markerSettings, { radius }));
    marker.events.on("click", () => selectProduct(row));
    return am5.Bullet.new(bulletRoot, { sprite: marker });
  });
  chartRows.forEach(row => {
    row.loss_warning = Number(row.margin) < 0 ? "\n⚠️ Loss" : "";
  });
  series.data.setAll(chartRows);
  document.getElementById("product-profit-swatch").style.backgroundColor = `#${t.profit.toString(16).padStart(6, "0")}`;
  document.getElementById("product-loss-swatch").style.backgroundColor = `#${t.alert.toString(16).padStart(6, "0")}`;
}

// Validate the API payload before drawing the bubble chart and its tables.
function renderReport(report) {
  coreRef.clearTableSelection();
  reportData = report;
  document.getElementById("products-title").textContent = report.title;
  document.getElementById("products-description").textContent = report.description;
  renderKpis(report.kpis);
  const categoryTable = report.tables.find(table => table.title === "Category performance");
  const productTable = report.tables.find(table => table.title === "Top products");
  if (!categoryTable || !productTable) {
    throw new Error("The product report did not include both product and category tables.");
  }
  renderTable(productTable, "product-table", true);
  renderTable(categoryTable, "category-table", false);
  drawBubbleChart(productTable.rows);
}

async function reload() {
  const sequence = ++loadSequence;
  const result = await coreRef.api("/api/report/3");
  if (sequence !== loadSequence) return;
  renderReport(result);
  const error = document.getElementById("app-error");
  if (error) error.hidden = true;
}

export async function init(core) {
  // Initialize shared filtering and perform the first filtered report request.
  coreRef = core;
  renderShell();
  core.bindFilters();
  core.onFiltersChange(() => reload().catch(error => core.showError(error.message)));
  await reload();
}

export function onThemeChange() {
  if (reportData) drawBubbleChart(reportData.tables.find(table => table.title === "Top products").rows);
}
