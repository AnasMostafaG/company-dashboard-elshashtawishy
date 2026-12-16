/* Executive Overview module: loads filtered /api/overview data and renders
   KPIs, a country map, trend, heatmap, target, and category charts. */
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const COLORS = {
  light: {
    card: 0xFFFFFF, text: 0x2A0A4F, text2: 0x57436F, grid: 0xE6DEF5,
    purple: 0x4B0082, purpleBright: 0x7D3CFF, purplePale: 0xEDE4FA,
    rose: 0xD93A62, profit: 0x0F766E, alert: 0xE11D48,
    peach: 0xFFB08A, muted: 0x9A8DB3, bad: 0xE11D48, good: 0xFFB08A, perfect: 0x4B0082
  },
  dark: {
    card: 0x1C1C22, text: 0xF7F3FF, text2: 0xA9A5B8, grid: 0x2E2E38,
    purple: 0xB79CFF, purpleBright: 0x7D3CFF, purplePale: 0x33244F,
    rose: 0xFF6B8F, profit: 0x2DD4BF, alert: 0xFF3B5C,
    peach: 0xFFB08A, muted: 0x6E6A80, bad: 0xFF3B5C, good: 0xFFB08A, perfect: 0xC4B0FF
  }
};
const FIELDSET_LABELS = {
  mapMetric: "Map metric",
  trendType: "Trend chart type",
  trendGranularity: "Trend time granularity",
  heatMetric: "Heatmap metric",
  heatPeriod: "Heatmap time granularity",
  categoryMetric: "Category metric",
  categoryType: "Category chart type"
};
const OPTIONS = { mapMetric: "revenue", heatPeriod: "monthly", heatMetric: "revenue", trendType: "line", trendGranularity: "monthly", categoryMetric: "revenue", categoryType: "donut" };
const roots = {};
let coreRef;
let data;
let loadSequence = 0;

/* ---------- theme colors, formatting, and chart helpers ---------- */
function palette() {
  return COLORS[document.documentElement.dataset.theme === "dark" ? "dark" : "light"];
}

function updateLegendColors() {
  const t = palette();
  const hex = value => `#${value.toString(16).padStart(6, "0")}`;
  document.querySelectorAll(".overview-gradient").forEach(element => {
    element.style.background = `linear-gradient(90deg, ${hex(t.purplePale)}, ${hex(t.purple)})`;
  });
  document.getElementById("overview-bad-swatch").style.backgroundColor = hex(t.bad);
  document.getElementById("overview-good-swatch").style.backgroundColor = hex(t.good);
  document.getElementById("overview-perfect-swatch").style.backgroundColor = hex(t.perfect);
  document.querySelectorAll(".overview-loss-swatch").forEach(element => {
    element.style.backgroundColor = hex(t.alert);
  });
}

function color(value) {
  return am5.color(value);
}

function compact(value) {
  const amount = Number(value) || 0;
  const absolute = Math.abs(amount);
  const formatted = absolute >= 1e9 ? `${(amount / 1e9).toFixed(1)}B`
    : absolute >= 1e6 ? `${(amount / 1e6).toFixed(1)}M`
      : absolute >= 1e3 ? `${(amount / 1e3).toFixed(0)}K`
        : Math.round(amount).toLocaleString();
  return `${amount < 0 ? "⚠️ " : ""}${formatted}`;
}

function money(value) {
  const amount = Number(value) || 0;
  return `${amount < 0 ? "⚠️ " : ""}EGP ${coreRef.formatNumber(amount, 0)}`;
}

function percent(value) {
  const amount = Number(value || 0);
  return `${amount < 0 ? "⚠️ " : ""}${amount.toFixed(1)}%`;
}

function blend(from, to, amount) {
  // Interpolate RGB channels so map/heatmap intensity follows the metric value.
  const ratio = Math.max(0, Math.min(1, amount));
  const channel = (shift) => {
    const start = (from >> shift) & 255;
    const end = (to >> shift) & 255;
    return Math.round(start + (end - start) * ratio);
  };
  return color((channel(16) << 16) | (channel(8) << 8) | channel(0));
}

function createRoot(id) {
  if (roots[id]) roots[id].dispose();
  const root = am5.Root.new(id);
  roots[id] = root;
  const t = palette();
  root.interfaceColors.set("text", color(t.text2));
  root.interfaceColors.set("grid", color(t.grid));
  root.numberFormatter.set("numberFormat", "#,###.#a");
  return root;
}

function axisStyle(axis) {
  const t = palette();
  const renderer = axis.get("renderer");
  renderer.labels.template.setAll({ fill: color(t.text2), fontSize: 11, fontWeight: "600" });
  renderer.grid.template.setAll({ stroke: color(t.grid), strokeOpacity: 0.8 });
}

function segmented(name, values, selected, labels) {
  return `<fieldset class="seg"><legend class="sr">${FIELDSET_LABELS[name]}</legend>${values.map((value, index) =>
    `<label><input type="radio" name="${name}" value="${value}"${selected === value ? " checked" : ""}><span>${labels[index]}</span></label>`
  ).join("")}</fieldset>`;
}

/* ---------- overview markup, KPIs, and chart controls ---------- */
function renderShell() {
  const host = document.getElementById("tab-content");
  const app = document.createElement("div");
  app.id = "overview-app";
  app.innerHTML = `
    <section class="kpis overview-kpis" id="overview-kpis" aria-label="Overview metrics"></section>
    <section class="grid overview-grid" aria-label="Executive overview charts">
      <article class="card" id="overview-map-card">
        <header><h3>Revenue by operating country</h3><div class="overview-toolbar">${segmented("mapMetric", ["revenue", "profit"], OPTIONS.mapMetric, ["Revenue", "Profit"])}</div></header>
        <div class="chart" id="overview-map" role="img" aria-label="Choropleth map of revenue by operating country"></div>
        <div class="overview-legend"><span>Low</span><span class="overview-gradient" aria-hidden="true"></span><span>High</span><span class="overview-legend-item"><i class="overview-swatch" style="background:var(--border)"></i>No sales</span></div>
        <p class="overview-note">Select a country on the map to filter the overview.</p>
      </article>
      <article class="card" id="overview-trend-card">
        <header><h3 id="overview-trend-title">Revenue and profit by month</h3><div class="overview-toolbar">
          ${segmented("trendType", ["line", "area", "column"], OPTIONS.trendType, ["Line", "Area", "Column"])}
          ${segmented("trendGranularity", ["monthly", "yearly", "seasonal"], OPTIONS.trendGranularity, ["Monthly", "Yearly", "Seasonal"])}
        </div></header>
        <div class="chart" id="overview-trend" role="img" aria-label="Monthly revenue and profit trend"></div>
      </article>
      <article class="card" id="overview-heat-card">
        <header><h3 id="overview-heat-title">Category performance by month</h3><div class="overview-toolbar">
          ${segmented("heatMetric", ["revenue", "profit_margin"], OPTIONS.heatMetric, ["Revenue", "Profit margin"])}
          ${segmented("heatPeriod", ["monthly", "seasonal"], OPTIONS.heatPeriod, ["Monthly", "Seasonal"])}
        </div></header>
        <div class="chart" id="overview-heat" role="img" aria-label="Category and time heatmap"></div>
        <div class="overview-legend"><span>Low</span><span class="overview-gradient" aria-hidden="true"></span><span>High</span><span class="overview-legend-item"><i class="overview-swatch overview-loss-swatch"></i>Loss</span></div>
      </article>
      <article class="card" id="overview-target-card">
        <header><h3>Actual vs target</h3></header>
        <div class="chart short" id="overview-target" role="img" aria-label="Actual revenue versus target"></div>
        <div class="overview-legend" aria-label="Target achievement thresholds">
          <span class="overview-legend-item"><i class="overview-swatch" id="overview-bad-swatch"></i>Bad (&lt;80%)</span>
          <span class="overview-legend-item"><i class="overview-swatch" id="overview-good-swatch"></i>Good (80–100%)</span>
          <span class="overview-legend-item"><i class="overview-swatch" id="overview-perfect-swatch"></i>Perfect (&gt;100%)</span>
        </div>
        <p class="overview-target-copy" id="overview-target-copy"></p>
      </article>
      <article class="card wide" id="overview-category-card">
        <header><h3 id="overview-category-title">Revenue by category</h3><div class="overview-toolbar">
          ${segmented("categoryMetric", ["revenue", "profit", "expenses"], OPTIONS.categoryMetric, ["Revenue", "Profit", "Expenses"])}
          ${segmented("categoryType", ["donut", "bar"], OPTIONS.categoryType, ["Donut", "Bar"])}
        </div></header>
        <div class="chart" id="overview-category" role="img" aria-label="Category metric chart"></div>
        <div class="overview-breakdown" id="overview-breakdown"></div>
      </article>
    </section>`;
  host.prepend(app);
}

function renderKpis() {
  const kpi = data.kpi;
  const target = data.target;
  const revenueChange = kpi.prev_revenue ? (kpi.revenue - kpi.prev_revenue) / kpi.prev_revenue * 100 : null;
  const profitChange = kpi.prev_profit ? (kpi.profit - kpi.prev_profit) / kpi.prev_profit * 100 : null;
  const margin = kpi.revenue ? kpi.profit / kpi.revenue * 100 : 0;
  const previousMargin = kpi.prev_revenue ? kpi.prev_profit / kpi.prev_revenue * 100 : null;
  const marginChange = previousMargin === null ? null : margin - previousMargin;
  const behind = target.quarterly.filter(row => row.status === "Behind target").map(row => row.quarter);
  const deltaText = value => value === null
    ? `<span class="delta">No prior-year comparison</span>`
    : `<span class="delta ${value >= 0 ? "up" : "down"}">${value >= 0 ? "▲" : "▼"} ${Math.abs(value).toFixed(1)}% vs ${coreRef.filters.year - 1}</span>`;
  const marginText = marginChange === null
    ? `<span class="delta">No prior-year comparison</span>`
    : `<span class="delta ${marginChange >= 0 ? "up" : "down"}">${marginChange >= 0 ? "▲" : "▼"} ${Math.abs(marginChange).toFixed(1)} pts vs ${coreRef.filters.year - 1}</span>`;
  const gap = target.achievement - 100;
  document.getElementById("overview-kpis").innerHTML = [
    ["Total revenue", `EGP ${compact(kpi.revenue)}`, deltaText(revenueChange)],
    ["Total profit", `EGP ${compact(kpi.profit)}`, deltaText(profitChange)],
    ["Profit margin", percent(margin), marginText],
    ["Target achievement", percent(target.achievement),
      `<span class="delta ${gap >= 0 ? "up" : "down"}">${gap >= 0 ? "▲" : "▼"} ${Math.abs(gap).toFixed(1)}% ${gap >= 0 ? "above" : "below"} target</span>`]
  ].map(([label, value, note]) =>
    `<article class="kpi"><span class="kpi-name">${label}</span><strong>${value}</strong>${note}</article>`
  ).join("");
  const targetNote = behind.length ? `Behind target in ${behind.join(", ")}` : "Met every quarterly target";
  const targetCard = document.querySelector("#overview-kpis article:last-child");
  targetCard.insertAdjacentHTML("beforeend", `<span class="delta">${targetNote}</span>`);
}

function bindControls() {
  document.querySelectorAll("#overview-app input[type=radio]").forEach(input => {
    input.addEventListener("change", () => {
      if (!input.checked) return;
      OPTIONS[input.name] = input.value;
      if (!data) return;
      if (input.name === "mapMetric") drawMap();
      else if (input.name === "trendType" || input.name === "trendGranularity") drawTrend();
      else if (input.name === "heatMetric" || input.name === "heatPeriod") drawHeatmap();
      else if (input.name === "categoryMetric" || input.name === "categoryType") drawCategory();
    });
  });
}

/* ---------- country map and configurable revenue/profit trend ---------- */
function drawMap() {
  const t = palette();
  const root = createRoot("overview-map");
  const chart = root.container.children.push(am5map.MapChart.new(root, {
    projection: am5map.geoMercator(),
    panX: "translateX",
    panY: "translateY",
    wheelY: "zoom"
  }));
  const series = chart.series.push(am5map.MapPolygonSeries.new(root, { geoJSON: am5geodata_worldLow }));
  const rows = data.countries.filter(row => row.id);
  const rowById = new Map(rows.map(row => [row.id, row]));
  const valueKey = OPTIONS.mapMetric;
  const max = Math.max(1, ...rows.map(row => Math.abs(Number(row[valueKey]) || 0)));
  series.mapPolygons.template.setAll({
    tooltipText: "{name}\nRevenue: EGP {revenue.formatNumber('#,###')}\nProfit: EGP {profit.formatNumber('#,###')} {profitWarning}",
    stroke: color(t.card),
    strokeWidth: 0.6,
    interactive: true,
    cursorOverStyle: "pointer"
  });
  series.mapPolygons.template.adapters.add("fill", (fill, target) => {
    const context = target.dataItem && target.dataItem.dataContext;
    const row = context && rowById.get(context.id);
    if (!row) return color(t.grid);
    if (valueKey === "profit" && Number(row.profit) < 0) return color(t.alert);
    const ratio = Math.max(0, Number(row[valueKey]) || 0) / max;
    return blend(t.purplePale, t.purple, Math.max(0.08, ratio));
  });
  series.mapPolygons.template.adapters.add("fillOpacity", (opacity, target) => {
    const context = target.dataItem && target.dataItem.dataContext;
    const row = context && rowById.get(context.id);
    if (!row) return 0.8;
    return 0.42 + 0.58 * Math.min(1, Math.abs(Number(row[valueKey]) || 0) / max);
  });
  series.mapPolygons.template.events.on("click", event => {
    const context = event.target.dataItem && event.target.dataItem.dataContext;
    const row = context && rowById.get(context.id);
    if (row) coreRef.setFilters({ country: coreRef.filters.country === row.country ? "" : row.country });
  });
  series.events.on("datavalidated", () => {
    const zoomTargets = rows.map(row => series.getDataItemById(row.id)).filter(Boolean);
    if (zoomTargets.length) series.zoomToDataItems(zoomTargets);
  });
  series.data.setAll(rows.map(row => ({
    id: row.id, country: row.country, name: row.country,
    revenue: Number(row.revenue) || 0, profit: Number(row.profit) || 0,
    profitWarning: Number(row.profit) < 0 ? "⚠️" : ""
  })));
  chart.set("homeGeoPoint", { longitude: 20, latitude: 25 });
}

function trendRows() {
  // Convert the same revenue/profit series into the period selected by the
  // Monthly/Yearly/Seasonal control before building the chart axes.
  if (OPTIONS.trendGranularity === "yearly") {
    return data.yearly.map(row => Object.assign({}, row, { period: String(row.year) }));
  }
  if (OPTIONS.trendGranularity === "seasonal") {
    const order = new Map(coreRef.metadata.seasons.map((season, index) => [season, index]));
    return data.seasonal
      .map(row => Object.assign({}, row, { period: row.season }))
      .sort((left, right) => order.get(left.season) - order.get(right.season));
  }
  return data.monthly.map(row => Object.assign({}, row, { period: MONTHS[row.m - 1] }));
}

function drawTrend() {
  const t = palette();
  const root = createRoot("overview-trend");
  const rows = trendRows();
  const title = OPTIONS.trendGranularity === "yearly" ? "Revenue and profit by year"
    : OPTIONS.trendGranularity === "seasonal" ? "Revenue and profit by season"
      : "Revenue and profit by month";
  document.getElementById("overview-trend-title").textContent = title;
  document.getElementById("overview-trend").setAttribute("aria-label", title);
  const chart = root.container.children.push(am5xy.XYChart.new(root, { layout: root.verticalLayout, panX: false, panY: false }));
  const x = chart.xAxes.push(am5xy.CategoryAxis.new(root, {
    categoryField: "period",
    renderer: am5xy.AxisRendererX.new(root, { minGridDistance: 28 })
  }));
  const y = chart.yAxes.push(am5xy.ValueAxis.new(root, { renderer: am5xy.AxisRendererY.new(root, {}) }));
  const chartRows = rows.map(row => Object.assign({}, row, {
    profitWarning: Number(row.profit) < 0 ? " ⚠️" : ""
  }));
  x.data.setAll(chartRows);
  axisStyle(x);
  axisStyle(y);
  if (OPTIONS.trendGranularity === "seasonal") {
    x.get("renderer").labels.template.setAll({
      rotation: -20, oversizedBehavior: "truncate", maxWidth: 110,
      centerX: am5.p100, centerY: am5.p50
    });
  }
  if (OPTIONS.trendGranularity === "yearly" && chartRows.some(row => row.period === "2020")) {
    const covid = x.makeDataItem({ category: "2020" });
    x.createAxisRange(covid);
    covid.get("grid").setAll({
      visible: true, stroke: color(t.alert), strokeWidth: 2, strokeDasharray: [5, 4]
    });
    covid.get("label").set("forceHidden", true);
    const covidIndex = chartRows.findIndex(row => row.period === "2020");
    chart.plotContainer.children.push(am5.Label.new(root, {
      text: "COVID-19 Impact (2020)",
      x: am5.percent(covidIndex / chartRows.length * 100),
      y: 4, centerX: am5.p50, fill: color(t.alert), fontSize: 10, fontWeight: "600",
      background: am5.RoundedRectangle.new(root, {
        fill: color(t.card), fillOpacity: 0.85, stroke: color(t.alert), strokeOpacity: 0.25
      })
    }));
  }
  const metrics = [
    ["revenue", "Revenue", t.purple],
    ["profit", "Profit", t.profit]
  ];
  metrics.forEach(([field, name, seriesColor]) => {
    const warning = field === "profit" ? " {profitWarning}" : "";
    let series;
    if (OPTIONS.trendType === "column") {
      series = chart.series.push(am5xy.ColumnSeries.new(root, {
        name, xAxis: x, yAxis: y, valueYField: field, categoryXField: "period",
        fill: color(seriesColor), stroke: color(seriesColor)
      }));
      series.columns.template.setAll({
        tooltipText: `{name}, {categoryX}: EGP {valueY.formatNumber('#,###')}${warning}`,
        cornerRadiusTL: 3, cornerRadiusTR: 3
      });
      if (field === "profit") {
        ["fill", "stroke"].forEach(property => {
          series.columns.template.adapters.add(property, (value, target) =>
            target.dataItem && Number(target.dataItem.dataContext.profit) < 0
              ? color(t.alert) : value);
        });
      }
    } else {
      series = chart.series.push(am5xy.LineSeries.new(root, {
        name, xAxis: x, yAxis: y, valueYField: field, categoryXField: "period",
        stroke: color(seriesColor), fill: color(seriesColor),
        tooltip: am5.Tooltip.new(root, {
          labelText: `{name}, {categoryX}: EGP {valueY.formatNumber('#,###')}${warning}`
        })
      }));
      series.strokes.template.set("strokeWidth", 3);
      if (OPTIONS.trendType === "area") series.fills.template.setAll({ visible: true, fillOpacity: 0.16 });
      series.bullets.push((bulletRoot, chartSeries, dataItem) => {
        const pointColor = field === "profit" && Number(dataItem.dataContext.profit) < 0
          ? t.alert : seriesColor;
        return am5.Bullet.new(root, {
          sprite: am5.Circle.new(bulletRoot, {
            radius: 3, fill: color(pointColor), stroke: color(t.card), strokeWidth: 1
          })
        });
      });
    }
    series.data.setAll(chartRows);
  });
  const legend = chart.children.push(am5.Legend.new(root, { centerX: am5.p50, x: am5.p50 }));
  legend.labels.template.setAll({ fill: color(t.text), fontSize: 11 });
  legend.data.setAll(chart.series.values);
}

function heatRows() {
  const source = OPTIONS.heatPeriod === "seasonal" ? data.heatmap_seasonal : data.heatmap_monthly;
  return source.map(row => Object.assign({}, row, {
    period: OPTIONS.heatPeriod === "seasonal" ? row.season : MONTHS[row.month - 1],
    value: Number(row[OPTIONS.heatMetric]) || 0,
    warning: OPTIONS.heatMetric === "profit_margin" && Number(row.profit_margin) < 0 ? " ⚠️" : ""
  }));
}

/* ---------- category/time heatmap ---------- */
function drawHeatmap() {
  const t = palette();
  const root = createRoot("overview-heat");
  const rows = heatRows();
  const periods = OPTIONS.heatPeriod === "seasonal"
    ? coreRef.metadata.seasons.slice()
    : MONTHS.slice();
  const categories = [...new Set(rows.map(row => row.category))];
  const isMargin = OPTIONS.heatMetric === "profit_margin";
  document.getElementById("overview-heat-title").textContent =
    `Category ${isMargin ? "profit margin" : "revenue"} by ${OPTIONS.heatPeriod === "seasonal" ? "season" : "month"}`;
  document.getElementById("overview-heat").setAttribute("aria-label", document.getElementById("overview-heat-title").textContent);
  const chart = root.container.children.push(am5xy.XYChart.new(root, {
    panX: false, panY: false, layout: root.verticalLayout
  }));
  const x = chart.xAxes.push(am5xy.CategoryAxis.new(root, {
    categoryField: "period",
    renderer: am5xy.AxisRendererX.new(root, { minGridDistance: OPTIONS.heatPeriod === "seasonal" ? 55 : 18 })
  }));
  const y = chart.yAxes.push(am5xy.CategoryAxis.new(root, {
    categoryField: "category",
    renderer: am5xy.AxisRendererY.new(root, { inversed: true, minGridDistance: 18 })
  }));
  x.data.setAll(periods.map(period => ({ period })));
  y.data.setAll(categories.map(category => ({ category })));
  axisStyle(x);
  axisStyle(y);
  x.get("renderer").labels.template.setAll({
    fontSize: OPTIONS.heatPeriod === "seasonal" ? 9 : 10,
    rotation: OPTIONS.heatPeriod === "seasonal" ? -25 : 0,
    centerX: OPTIONS.heatPeriod === "seasonal" ? am5.p100 : am5.p50,
    centerY: am5.p50,
    oversizedBehavior: "truncate",
    maxWidth: OPTIONS.heatPeriod === "seasonal" ? 115 : 35
  });
  y.get("renderer").labels.template.setAll({ fontSize: 10, maxWidth: 120, oversizedBehavior: "truncate" });
  const series = chart.series.push(am5xy.ColumnSeries.new(root, {
    xAxis: x, yAxis: y, valueField: "value",
    categoryXField: "period", categoryYField: "category",
    calculateAggregates: true, clustered: false
  }));
  series.columns.template.setAll({
    width: am5.percent(100), height: am5.percent(100),
    stroke: color(t.card), strokeWidth: 1,
    tooltipText: isMargin
      ? "{categoryY} · {categoryX}\nProfit margin: {value.formatNumber('#.0')}%{warning}"
      : "{categoryY} · {categoryX}\nRevenue: EGP {value.formatNumber('#,###')}"
  });
  if (isMargin) {
    series.bullets.push((bulletRoot, chartSeries, dataItem) => {
      const row = dataItem.dataContext;
      if (row.value >= 0) return undefined;
      return am5.Bullet.new(bulletRoot, {
        sprite: am5.Label.new(bulletRoot, {
          text: `${row.value.toFixed(1)}▼`, fill: color(0xFFFFFF),
          fontSize: 8, fontWeight: "700", centerX: am5.p50, centerY: am5.p50
        })
      });
    });
  }
  const positiveValues = rows.filter(row => row.value >= 0).map(row => row.value);
  const negativeValues = rows.filter(row => row.value < 0).map(row => Math.abs(row.value));
  const minPositive = positiveValues.length ? Math.min(...positiveValues) : 0;
  const maxPositive = positiveValues.length ? Math.max(...positiveValues) : 0;
  const maxNegative = negativeValues.length ? Math.max(...negativeValues) : 0;
  // Scale positive values from low to high; negative margins use the loss color.
  const intensity = value => value < 0
    ? (maxNegative ? Math.abs(value) / maxNegative : 0)
    : (maxPositive > minPositive ? (value - minPositive) / (maxPositive - minPositive) : (value ? 1 : 0));
  series.columns.template.adapters.add("fill", (fill, target) => {
    const row = target.dataItem && target.dataItem.dataContext;
    if (!row) return fill;
    const ratio = Math.max(0, Math.min(1, intensity(row.value)));
    if (isMargin && row.value < 0) return color(t.alert);
    return blend(t.purplePale, t.purple, Math.max(0.08, ratio));
  });
  series.columns.template.adapters.add("fillOpacity", (opacity, target) => {
    const row = target.dataItem && target.dataItem.dataContext;
    return row ? 0.45 + 0.55 * Math.max(0, Math.min(1, intensity(row.value))) : opacity;
  });
  series.data.setAll(rows);
  const legend = document.querySelector("#overview-heat-card .overview-legend");
  const loss = isMargin
    ? `<span class="overview-legend-item"><i class="overview-swatch overview-loss-swatch"></i>Loss</span>` : "";
  legend.innerHTML = `<span>Low</span><span class="overview-gradient" aria-hidden="true"></span><span>High</span>${loss}`;
  if (isMargin) {
    const swatch = legend.querySelector(".overview-loss-swatch");
    if (swatch) swatch.style.backgroundColor = `#${t.alert.toString(16).padStart(6, "0")}`;
  }
}

/* ---------- target thresholds and category performance ---------- */
function addTargetRange(axis, start, end, fill, opacity, label) {
  // Add a colored axis band for one of the target achievement thresholds.
  if (end <= start) return;
  const range = axis.makeDataItem({ value: start, endValue: end });
  axis.createAxisRange(range);
  range.get("axisFill").setAll({ visible: true, fill: color(fill), fillOpacity: opacity });
  if (label) range.get("label").setAll({ text: label, fill: color(palette().text2), fontSize: 10, inside: true });
  range.get("grid").set("visible", false);
}

function drawTarget() {
  const t = palette();
  const root = createRoot("overview-target");
  const actual = Number(data.target.actual) || 0;
  const target = Number(data.target.target) || 0;
  const achievement = target ? actual / target * 100 : 0;
  const axisMax = Math.max(120, Math.ceil(achievement / 20) * 20);
  const chart = root.container.children.push(am5xy.XYChart.new(root, { panX: false, panY: false }));
  const y = chart.yAxes.push(am5xy.CategoryAxis.new(root, {
    categoryField: "label", renderer: am5xy.AxisRendererY.new(root, { minGridDistance: 20 })
  }));
  const x = chart.xAxes.push(am5xy.ValueAxis.new(root, {
    min: 0, max: axisMax, strictMinMax: true, renderer: am5xy.AxisRendererX.new(root, {})
  }));
  y.data.setAll([{ label: "Achievement" }]);
  axisStyle(x);
  axisStyle(y);
  addTargetRange(x, 0, 80, t.bad, 0.14);
  addTargetRange(x, 80, 100, t.good, 0.17);
  addTargetRange(x, 100, axisMax, t.perfect, 0.14);
  [80, 100].forEach(value => {
    const marker = x.makeDataItem({ value });
    x.createAxisRange(marker);
    marker.get("grid").setAll({ visible: true, stroke: color(t.text2), strokeWidth: 2, strokeDasharray: [4, 3] });
    marker.get("label").setAll({ forceHidden: true });
  });
  const barColor = achievement < 80 ? t.bad : achievement <= 100 ? t.good : t.perfect;
  const series = chart.series.push(am5xy.ColumnSeries.new(root, {
    xAxis: x, yAxis: y, valueXField: "value", categoryYField: "label",
    fill: color(barColor), stroke: color(barColor)
  }));
  series.columns.template.setAll({
    height: am5.percent(46), cornerRadiusTR: 5, cornerRadiusBR: 5,
    tooltipText: "Achievement: {valueX.formatNumber('#.0')}%"
  });
  series.bullets.push(() => am5.Bullet.new(root, {
    locationX: 1,
    sprite: am5.Label.new(root, {
      text: `${achievement.toFixed(1)}%`, fill: color(t.text), fontWeight: "700",
      centerY: am5.p50, centerX: am5.p100, dx: -5
    })
  }));
  series.data.setAll([{ label: "Achievement", value: achievement }]);
  document.getElementById("overview-target-copy").textContent =
    `Actual ${money(actual)} vs target ${money(target)}${target ? "." : " (no target recorded)."}`;
}

function categoryRows() {
  return data.by4.map(row => ({
    name: row.name,
    value: Number(row[OPTIONS.categoryMetric]) || 0
  }));
}

function renderBreakdown(rows) {
  const total = rows.reduce((sum, row) => sum + row.value, 0);
  const heading = OPTIONS.categoryMetric === "expenses" ? "Expenses" :
    OPTIONS.categoryMetric === "profit" ? "Profit" : "Revenue";
  document.getElementById("overview-breakdown").innerHTML = `
    <table><thead><tr><th scope="col">Category</th><th scope="col">${heading}</th><th scope="col">Share</th></tr></thead>
    <tbody>${rows.map(row => {
      const share = total ? row.value / total * 100 : 0;
      return `<tr><td>${coreRef.escapeHTML(row.name)}</td><td>${money(row.value)}</td><td>${percent(share)}</td></tr>`;
    }).join("")}</tbody></table>`;
}

function drawCategory() {
  const t = palette();
  const rows = categoryRows().sort((a, b) => b.value - a.value);
  const metricLabel = OPTIONS.categoryMetric.charAt(0).toUpperCase() + OPTIONS.categoryMetric.slice(1);
  document.getElementById("overview-category-title").textContent = `${metricLabel} by category`;
  document.getElementById("overview-category").setAttribute("aria-label", `${metricLabel} by category`);
  const breakdown = document.getElementById("overview-breakdown");
  renderBreakdown(rows);
  // Donuts cannot represent negative category values, so explain the limitation
  // and require the bar view rather than silently dropping loss-making data.
  if (OPTIONS.categoryType === "donut" && rows.some(row => row.value < 0)) {
    if (roots["overview-category"]) {
      roots["overview-category"].dispose();
      delete roots["overview-category"];
    }
    document.getElementById("overview-category").innerHTML =
      `<p class="report-note">A donut chart cannot represent negative values. Choose Bar to view category losses accurately.</p>`;
    return;
  }
  const root = createRoot("overview-category");
  if (OPTIONS.categoryType === "donut") {
    const chart = root.container.children.push(am5percent.PieChart.new(root, {
      innerRadius: am5.percent(56), layout: root.verticalLayout
    }));
    const series = chart.series.push(am5percent.PieSeries.new(root, {
      valueField: "value", categoryField: "name"
    }));
    const shades = [t.purple, t.rose, t.peach, t.purpleBright, 0x9575CD, 0x5E35B1, 0xAB47BC, t.muted];
    series.slices.template.setAll({
      stroke: color(t.card), strokeWidth: 2, tooltipText: "{category}: EGP {value.formatNumber('#,###')} ({valuePercentTotal.formatNumber('#.0')}%)",
      templateField: "sliceSettings"
    });
    series.labels.template.setAll({
      populateText: true,
      text: "{category}: {valuePercentTotal.formatNumber('#.0')}%",
      fill: color(t.text), fontSize: 10, oversizedBehavior: "truncate", maxWidth: 130
    });
    series.ticks.template.setAll({ stroke: color(t.text2) });
    series.data.setAll(rows.map((row, index) => Object.assign({}, row, {
      sliceSettings: { fill: color(shades[index % shades.length]) }
    })));
    return;
  }

  const chart = root.container.children.push(am5xy.XYChart.new(root, { layout: root.verticalLayout }));
  const y = chart.yAxes.push(am5xy.CategoryAxis.new(root, {
    categoryField: "name",
    renderer: am5xy.AxisRendererY.new(root, { inversed: true, minGridDistance: 18 })
  }));
  const min = Math.min(0, ...rows.map(row => row.value));
  const max = Math.max(1, ...rows.map(row => row.value));
  const x = chart.xAxes.push(am5xy.ValueAxis.new(root, {
    min, max, renderer: am5xy.AxisRendererX.new(root, {})
  }));
  y.data.setAll(rows);
  axisStyle(x);
  axisStyle(y);
  y.get("renderer").labels.template.setAll({ maxWidth: 115, oversizedBehavior: "truncate" });
  const series = chart.series.push(am5xy.ColumnSeries.new(root, {
    xAxis: x, yAxis: y, valueXField: "value", categoryYField: "name",
    fill: color(OPTIONS.categoryMetric === "profit" ? t.profit : t.purple),
    stroke: color(OPTIONS.categoryMetric === "profit" ? t.profit : t.purple)
  }));
  series.columns.template.setAll({
    templateField: "barSettings",
    height: am5.percent(66), cornerRadiusTR: 4, cornerRadiusBR: 4,
    tooltipText: "{categoryY}: EGP {valueX.formatNumber('#,###')} {warning}"
  });
  series.data.setAll(rows.map(row => {
    const shade = row.value < 0 ? t.alert
      : OPTIONS.categoryMetric === "profit" ? t.profit : t.purple;
    return Object.assign({}, row, {
      warning: row.value < 0 ? "⚠️" : "",
      barSettings: { fill: color(shade), stroke: color(shade) }
    });
  }));
  breakdown.hidden = false;
}

function renderAll() {
  updateLegendColors();
  renderKpis();
  drawMap();
  drawTrend();
  drawHeatmap();
  drawTarget();
  drawCategory();
}

/* ---------- filtered data refresh and module entry points ---------- */
async function reload() {
  const sequence = ++loadSequence;
  const result = await coreRef.api("/api/overview");
  if (sequence !== loadSequence) return;
  data = result;
  const error = document.getElementById("app-error");
  if (error) error.hidden = true;
  renderAll();
}

export async function init(core) {
  coreRef = core;
  renderShell();
  bindControls();
  core.bindFilters();
  core.onFiltersChange(() => reload().catch(error => core.showError(error.message)));
  await reload();
}

export function onThemeChange() {
  if (data) renderAll();
}
