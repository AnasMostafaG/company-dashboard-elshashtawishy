// Seasons report: loads selected-period tables plus all-year seasonal data,
// then compares seasons with clustered/stacked columns and revenue/profit modes.
const COLORS = {
  light: {
    card: 0xFFFFFF, text: 0x2A0A4F, text2: 0x57436F, grid: 0xE6DEF5,
    seasons: [0x4B0082, 0x0F766E, 0xD97706, 0xA63A55, 0x7D3CFF, 0x64748B],
    alert: 0xE11D48
  },
  dark: {
    card: 0x1C1C22, text: 0xF7F3FF, text2: 0xA9A5B8, grid: 0x2E2E38,
    seasons: [0xB79CFF, 0x2DD4BF, 0xFBBF24, 0xC56C82, 0xC4B0FF, 0x94A3B8],
    alert: 0xFF3B5C
  }
};
const MONTHS = ["", "January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

function seasonCode(season) {
  const name = String(season).toLowerCase();
  if (name.includes("regular")) return "REG";
  if (name.includes("summer")) return "SUM";
  if (/back[- ]to[- ]school/.test(name)) return "BTS";
  if (name.includes("new product")) return "NPL";
  if (name.includes("ramadan") || name.includes("eid")) return "RAM";
  if (name.includes("black friday")) return "BF";
  return name.slice(0, 3).toUpperCase();
}

let coreRef;
let reportData;
let seasonalData;
let chartRoot;
let loadSequence = 0;
let metric = "revenue";
let chartMode = "clustered";

// Theme and display formatters are used for both yearly chart data and tables.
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
  if (format === "month") return MONTHS[Number(value)] || "—";
  return coreRef.escapeHTML(value);
}

// Construct the report layout and redraw the seasonal chart when either
// visualization control changes.
function renderShell() {
  const app = document.createElement("div");
  app.id = "seasons-app";
  app.innerHTML = `
    <header class="report-header"><div>
      <h1 id="seasons-title">Seasons &amp; Time</h1>
      <p id="seasons-description">Explore monthly and seasonal changes in revenue and profit.</p>
    </div></header>
    <section class="report-kpis" id="seasons-kpis" aria-label="Season report key numbers"></section>
    <section class="report-charts" aria-label="Multi-year seasonal performance">
      <article class="report-chart season-chart-card">
        <header>
          <h2>Seasonal performance by year</h2>
          <div class="season-chart-controls">
            <fieldset class="seg">
              <legend class="sr">Measure</legend>
              <label><input type="radio" name="season-metric" value="revenue" checked><span>Revenue</span></label>
              <label><input type="radio" name="season-metric" value="profit"><span>Profit</span></label>
            </fieldset>
            <fieldset class="seg">
              <legend class="sr">Column layout</legend>
              <label><input type="radio" name="season-mode" value="clustered" checked><span>Clustered</span></label>
              <label><input type="radio" name="season-mode" value="stacked"><span>Stacked</span></label>
            </fieldset>
          </div>
        </header>
        <div class="report-chart-area" id="season-year-chart" role="img" aria-label="Multi-year seasonal revenue or profit column chart"></div>
        <div class="season-chart-legend" id="season-chart-legend" aria-label="Season legend"></div>
        <p class="report-note">This chart compares all available years. The Year filter controls the detailed tables and KPIs below.</p>
      </article>
    </section>
    <section class="report-table">
      <h2 id="season-table-title">Season performance</h2>
      <div class="table-scroll">
        <table id="season-table" aria-label="Season performance"><thead></thead><tbody></tbody></table>
      </div>
    </section>
    <section class="report-table">
      <h2 id="month-table-title">Monthly performance</h2>
      <div class="table-scroll">
        <table id="month-table" aria-label="Monthly performance"><thead></thead><tbody></tbody></table>
      </div>
    </section>`;
  document.getElementById("tab-content").prepend(app);
  app.querySelectorAll('input[name="season-metric"]').forEach(input => {
    input.addEventListener("change", () => {
      metric = input.value;
      if (seasonalData) drawSeasonalChart(seasonalData.per_year_season);
    });
  });
  app.querySelectorAll('input[name="season-mode"]').forEach(input => {
    input.addEventListener("change", () => {
      chartMode = input.value;
      if (seasonalData) drawSeasonalChart(seasonalData.per_year_season);
    });
  });
}

function renderKpis(kpis) {
  document.getElementById("seasons-kpis").innerHTML = kpis.map(item =>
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

// Repack each year into one row with a series per season, allowing the same
// dataset to render in clustered or stacked form.
function drawSeasonalChart(rows) {
  if (chartRoot) {
    chartRoot.dispose();
    chartRoot = null;
  }
  const target = document.getElementById("season-year-chart");
  target.innerHTML = "";
  if (!rows.length) {
    target.innerHTML = `<p class="report-empty">No seasonal data is available for this selection.</p>`;
    return;
  }

  const t = palette();
  const root = am5.Root.new("season-year-chart");
  chartRoot = root;
  root.interfaceColors.set("text", am5.color(t.text2));
  root.interfaceColors.set("grid", am5.color(t.grid));
  root.numberFormatter.set("numberFormat", "#,###.#a");

  const years = [...new Set(rows.map(row => Number(row.year)))].sort((a, b) => a - b);
  const availableSeasons = new Set(rows.map(row => row.season));
  const seasons = (coreRef.metadata.seasons || []).filter(season => availableSeasons.has(season));
  const values = new Map(rows.map(row => [`${row.year}|${row.season}`, Number(row[metric]) || 0]));
  const chartRows = years.map(year => {
    const item = { year: String(year) };
    seasons.forEach((season, index) => {
      const field = `season${index}`;
      item[field] = values.get(`${year}|${season}`) || 0;
      item[`${field}Warning`] = metric === "profit" && item[field] < 0 ? "⚠️ Loss" : "";
    });
    return item;
  });
  const chart = root.container.children.push(am5xy.XYChart.new(root, {
    panX: false, panY: false, layout: root.verticalLayout
  }));
  const x = chart.xAxes.push(am5xy.CategoryAxis.new(root, {
    categoryField: "year",
    renderer: am5xy.AxisRendererX.new(root, { minGridDistance: 28 })
  }));
  const y = chart.yAxes.push(am5xy.ValueAxis.new(root, {
    min: metric === "revenue" ? 0 : undefined,
    renderer: am5xy.AxisRendererY.new(root, {})
  }));
  x.data.setAll(chartRows);
  [x, y].forEach(axis => {
    const renderer = axis.get("renderer");
    renderer.labels.template.setAll({ fill: am5.color(t.text2), fontSize: 11, fontWeight: "600" });
    renderer.grid.template.setAll({ stroke: am5.color(t.grid), strokeOpacity: 0.8 });
  });

  const zero = y.makeDataItem({ value: 0 });
  y.createAxisRange(zero);
  zero.get("grid").setAll({ visible: true, stroke: am5.color(t.text2), strokeOpacity: 0.85, strokeWidth: 1.3, strokeDasharray: [5, 4] });
  zero.get("label").set("forceHidden", true);

  seasons.forEach((season, index) => {
    const color = t.seasons[index % t.seasons.length];
    const series = chart.series.push(am5xy.ColumnSeries.new(root, {
      name: `${seasonCode(season)} · ${season}`,
      xAxis: x,
      yAxis: y,
      valueYField: `season${index}`,
      categoryXField: "year",
      stacked: chartMode === "stacked",
      fill: am5.color(color),
      stroke: am5.color(color),
      tooltip: am5.Tooltip.new(root, {
        labelText: `${seasonCode(season)} · ${season}\nYear: {categoryX}\n${metric === "revenue" ? "Revenue" : "Profit"}: EGP {valueY.formatNumber('#,###')} {season${index}Warning}`
      })
    }));
    series.columns.template.adapters.add("fill", (fill, targetColumn) => {
      const value = Number(targetColumn.dataItem && targetColumn.dataItem.dataContext[`season${index}`]);
      return metric === "profit" && value < 0 ? am5.color(t.alert) : fill;
    });
    series.columns.template.adapters.add("stroke", (stroke, targetColumn) => {
      const value = Number(targetColumn.dataItem && targetColumn.dataItem.dataContext[`season${index}`]);
      return metric === "profit" && value < 0 ? am5.color(t.alert) : stroke;
    });
    series.columns.template.setAll({
      width: am5.percent(78),
      cornerRadiusTL: 3,
      cornerRadiusTR: 3
    });
    series.data.setAll(chartRows);
  });

  const legend = document.getElementById("season-chart-legend");
  legend.innerHTML = seasons.map((season, index) => {
    const color = t.seasons[index % t.seasons.length].toString(16).padStart(6, "0");
    return `<button class="season-chart-legend-item" type="button" data-season-index="${index}" aria-label="Isolate ${coreRef.escapeHTML(season)}">
      <i class="season-chart-swatch" style="background-color:#${color}" aria-hidden="true"></i>${seasonCode(season)}</button>`;
  }).join("");
  const isolate = selectedIndex => {
    chart.series.each((series, index) => {
      const opacity = selectedIndex == null || selectedIndex === index ? 1 : 0.15;
      series.set("opacity", opacity);
      series.columns.template.setAll({ fillOpacity: opacity, strokeOpacity: opacity });
    });
    legend.querySelectorAll(".season-chart-legend-item").forEach((item, index) => {
      item.classList.toggle("is-active", selectedIndex === index);
    });
  };
  legend.querySelectorAll(".season-chart-legend-item").forEach(item => {
    const index = Number(item.dataset.seasonIndex);
    item.addEventListener("mouseenter", () => isolate(index));
    item.addEventListener("mouseleave", () => isolate(null));
    item.addEventListener("focus", () => isolate(index));
    item.addEventListener("blur", () => isolate(null));
  });
}

function renderReport(report, extended) {
  coreRef.clearTableSelection();
  reportData = report;
  seasonalData = extended;
  document.getElementById("seasons-title").textContent = report.title;
  document.getElementById("seasons-description").textContent = report.description;
  renderKpis(report.kpis);
  const seasonTable = report.tables.find(table => table.title === "Season performance");
  const monthTable = report.tables.find(table => table.title === "Monthly performance");
  if (!seasonTable || !monthTable) {
    throw new Error("The seasons report did not include both seasonal and monthly tables.");
  }
  renderTable(seasonTable, "season-table", "season-table-title");
  renderTable(monthTable, "month-table", "month-table-title");
  drawSeasonalChart(extended.per_year_season || []);
}

// Fetch selected-year detail and all-year comparison data together.
async function reload() {
  const sequence = ++loadSequence;
  const results = await Promise.all([
    coreRef.api("/api/report/4"),
    coreRef.api("/api/tab4/seasons")
  ]);
  if (sequence !== loadSequence) return;
  renderReport(results[0], results[1]);
  const error = document.getElementById("app-error");
  if (error) error.hidden = true;
}

export async function init(core) {
  // Bind the global filters, then load both report APIs for the initial view.
  coreRef = core;
  renderShell();
  core.bindFilters();
  core.onFiltersChange(() => reload().catch(error => core.showError(error.message)));
  await reload();
}

export function onThemeChange() {
  if (seasonalData) drawSeasonalChart(seasonalData.per_year_season || []);
}
