// What-if report: sends slider assumptions to the backend and renders current
// versus simulated KPIs, comparison charts, a profit bridge, and margin gauge.
const COLORS = {
  light: {
    card: 0xFFFFFF, text: 0x2A0A4F, text2: 0x57436F, grid: 0xE6DEF5,
    current: 0x9A8DB3, primary: 0x4B0082, positive: 0x0F766E, negative: 0xE11D48
  },
  dark: {
    card: 0x1C1C22, text: 0xF7F3FF, text2: 0xA9A5B8, grid: 0x2E2E38,
    current: 0x6E6A80, primary: 0xB79CFF, positive: 0x2DD4BF, negative: 0xFF3B5C
  }
};

const SLIDERS = [
  { id: "scenario-discount", output: "scenario-discount-value", key: "discountPct", min: 0, max: 50, label: "Discount change" },
  { id: "scenario-marketing", output: "scenario-marketing-value", key: "marketingSpendPct", min: 0, max: 30, label: "Marketing spend" },
  { id: "scenario-volume", output: "scenario-volume-value", key: "volumeChangePct", min: -50, max: 100, label: "Volume change" }
];
const PRESETS = [
  { label: "🏷️ Black Friday Push", values: { discountPct: 25, marketingSpendPct: 15, volumeChangePct: 40 } },
  { label: "🛡️ Margin Recovery", values: { discountPct: 0, marketingSpendPct: 5, volumeChangePct: -5 } },
  { label: "⚠️ Stress Test", values: { discountPct: 40, marketingSpendPct: 20, volumeChangePct: 0 } },
  { label: "↺ Reset Baseline", values: { discountPct: 0, marketingSpendPct: 0, volumeChangePct: 0 } }
];

let coreRef;
let scenarioData;
let loadSequence = 0;
let inputTimer;
const roots = {};

// Theme and currency/percentage helpers are shared by all scenario views.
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

function percent(value) {
  const amount = Number(value || 0);
  return `${amount < 0 ? "⚠️ " : ""}${amount.toFixed(1)}%`;
}

// Create the assumption sliders and send their values through shared filters
// after a short debounce to avoid a request for every drag event.
function renderShell() {
  const app = document.createElement("div");
  app.id = "whatif-app";
  app.innerHTML = `
    <header class="report-header"><div>
      <h1>What-if Scenario</h1>
      <p>Simulate how discount, marketing investment, and sales volume change revenue and profit.</p>
    </div>
    <div class="scenario-presets" aria-label="Quick scenario presets">
      ${PRESETS.map((preset, index) => `<button class="scenario-preset" type="button" data-preset="${index}">${preset.label}</button>`).join("")}
    </div></header>
    <section class="scenario-sliders" aria-label="Scenario assumptions">
      <label class="scenario-slider" for="scenario-discount">
        <span class="scenario-slider-heading"><span>Discount increase</span><output id="scenario-discount-value">0%</output></span>
        <input id="scenario-discount" type="range" min="0" max="50" step="1" value="0">
      </label>
      <label class="scenario-slider" for="scenario-marketing">
        <span class="scenario-slider-heading"><span>Marketing spend</span><output id="scenario-marketing-value">0%</output></span>
        <input id="scenario-marketing" type="range" min="0" max="30" step="1" value="0">
      </label>
      <label class="scenario-slider" for="scenario-volume">
        <span class="scenario-slider-heading"><span>Volume change</span><output id="scenario-volume-value">0%</output></span>
        <input id="scenario-volume" type="range" min="-50" max="100" step="1" value="0">
      </label>
    </section>
    <p class="report-note">Scenario model: volume scales revenue and base costs, discounts reduce revenue, and marketing spend adds expense.</p>
    <section class="report-kpis" id="whatif-kpis" aria-label="Scenario summary"></section>
    <div class="scenario-verdict" id="scenario-verdict" role="status" aria-live="polite"></div>
    <section class="report-charts whatif-charts" aria-label="Scenario charts">
      <article class="report-chart whatif-chart-card">
        <h2>Current vs. simulated revenue</h2>
        <div class="report-chart-area" id="whatif-revenue-chart" role="img" aria-label="Current versus simulated revenue"></div>
      </article>
      <article class="report-chart whatif-chart-card">
        <h2>Current vs. simulated profit</h2>
        <div class="report-chart-area" id="whatif-profit-chart" role="img" aria-label="Current versus simulated profit, including losses"></div>
      </article>
      <article class="report-chart whatif-chart-card">
        <h2>Profit bridge</h2>
        <div class="report-chart-area" id="whatif-bridge-chart" role="img" aria-label="Waterfall bridge from current to simulated profit"></div>
        <div class="whatif-chart-legend">
          <span class="whatif-legend-item"><i class="overview-swatch" id="whatif-total-swatch"></i>Total: teal profit / red loss</span>
          <span class="whatif-legend-item"><i class="overview-swatch" id="whatif-positive-swatch"></i>Increase</span>
          <span class="whatif-legend-item"><i class="overview-swatch" id="whatif-negative-swatch"></i>Decrease</span>
        </div>
      </article>
      <article class="report-chart whatif-chart-card">
        <h2>Profit margin gauge</h2>
        <div class="report-chart-area gauge-area" id="whatif-margin-gauge" role="img" aria-label="Current and simulated profit margin gauge"></div>
        <div class="whatif-chart-legend" id="whatif-margin-summary"></div>
      </article>
    </section>`;
  document.getElementById("tab-content").prepend(app);
  app.querySelectorAll(".scenario-preset").forEach(button => {
    button.addEventListener("click", () => {
      const preset = PRESETS[Number(button.dataset.preset)];
      if (!preset) throw new Error("The selected scenario preset is unavailable.");
      clearTimeout(inputTimer);
      coreRef.setFilters(preset.values);
    });
  });
  SLIDERS.forEach(slider => {
    const input = document.getElementById(slider.id);
    input.addEventListener("input", () => {
      document.getElementById(slider.output).textContent = `${input.value}%`;
      clearTimeout(inputTimer);
      inputTimer = setTimeout(() => {
        const values = {};
        SLIDERS.forEach(item => {
          values[item.key] = Number(document.getElementById(item.id).value);
        });
        coreRef.setFilters(values);
      }, 120);
    });
  });
  syncSliderValues(coreRef.filters);
}

function syncSliderValues(filters) {
  SLIDERS.forEach(slider => {
    const input = document.getElementById(slider.id);
    const value = Number(filters[slider.key]) || 0;
    input.value = String(value);
    document.getElementById(slider.output).textContent = `${input.value}%`;
  });
}

function renderKpis(data) {
  const values = [
    { label: "Current revenue", value: data.revenue },
    { label: "Simulated revenue", value: data.simulation.revenue },
    { label: "Current profit", value: data.profit },
    { label: "Simulated profit", value: data.simulation.profit }
  ];
  document.getElementById("whatif-kpis").innerHTML = values.map(item =>
    `<article class="report-kpi"><span>${item.label}</span><strong>${money(item.value)}</strong></article>`
  ).join("");
}

function createRoot(id) {
  if (roots[id]) roots[id].dispose();
  const target = document.getElementById(id);
  target.innerHTML = "";
  const root = am5.Root.new(id);
  roots[id] = root;
  const t = palette();
  root.interfaceColors.set("text", am5.color(t.text2));
  root.interfaceColors.set("grid", am5.color(t.grid));
  root.numberFormatter.set("numberFormat", "#,###.#a");
  return root;
}

function axisStyle(axis, textColor, gridColor) {
  const renderer = axis.get("renderer");
  renderer.labels.template.setAll({ fill: am5.color(textColor), fontSize: 11, fontWeight: "600" });
  renderer.grid.template.setAll({ stroke: am5.color(gridColor), strokeOpacity: 0.8 });
}

function addZeroLine(axis, color) {
  const zero = axis.makeDataItem({ value: 0 });
  axis.createAxisRange(zero);
  zero.get("grid").setAll({ visible: true, stroke: am5.color(color), strokeOpacity: 0.85, strokeWidth: 1.3, strokeDasharray: [5, 4] });
  zero.get("label").set("forceHidden", true);
}

// Compare baseline and simulated values, including negative profit ranges.
function drawComparison(id, rows, negativeAware) {
  const t = palette();
  const root = createRoot(id);
  const chart = root.container.children.push(am5xy.XYChart.new(root, {
    panX: false, panY: false, layout: root.verticalLayout
  }));
  const x = chart.xAxes.push(am5xy.CategoryAxis.new(root, {
    categoryField: "label",
    renderer: am5xy.AxisRendererX.new(root, { minGridDistance: 28 })
  }));
  const values = rows.map(row => Number(row.value) || 0);
  const minimum = Math.min(0, ...values);
  const maximum = Math.max(0, ...values);
  const padding = Math.max(1, (maximum - minimum) * 0.12);
  const y = chart.yAxes.push(am5xy.ValueAxis.new(root, {
    min: negativeAware ? minimum - padding : 0,
    max: maximum + padding || 1,
    strictMinMax: true,
    renderer: am5xy.AxisRendererY.new(root, {})
  }));
  x.data.setAll(rows);
  axisStyle(x, t.text2, t.grid);
  axisStyle(y, t.text2, t.grid);
  if (negativeAware) addZeroLine(y, t.text2);

  const series = chart.series.push(am5xy.ColumnSeries.new(root, {
    xAxis: x,
    yAxis: y,
    valueYField: "value",
    categoryXField: "label"
  }));
  series.columns.template.setAll({
    templateField: "columnSettings",
    cornerRadiusTL: 5,
    cornerRadiusTR: 5,
    tooltipText: "{categoryX}{warning}: EGP {valueY.formatNumber('#,###')}"
  });
  series.data.setAll(rows.map((row, index) => {
    const value = Number(row.value) || 0;
    const shade = negativeAware && value < 0
      ? t.negative : index === 0 ? t.current : negativeAware ? t.positive : t.primary;
    return Object.assign({}, row, {
      value,
      warning: negativeAware && value < 0 ? " · ⚠️ Loss" : "",
      columnSettings: { fill: am5.color(shade), stroke: am5.color(shade) }
    });
  }));
}

// Show each profit change as a floating bar between the previous and next
// balance, with totals and increases/decreases distinguished by color.
function drawProfitBridge(rows) {
  const t = palette();
  const root = createRoot("whatif-bridge-chart");
  const chart = root.container.children.push(am5xy.XYChart.new(root, {
    panX: false, panY: false, layout: root.verticalLayout
  }));
  const runningValues = [];
  let running = 0;
  const chartRows = rows.map(row => {
    const amount = Number(row.value) || 0;
    const start = row.kind === "total" ? 0 : running;
    const end = row.kind === "total" ? amount : running + amount;
    running = end;
    runningValues.push(start, end);
    const shade = amount < 0 ? t.negative : t.positive;
    return Object.assign({}, row, {
      amount,
      start,
      end,
      warning: amount < 0 ? " · ⚠️ Loss" : "",
      columnSettings: { fill: am5.color(shade), stroke: am5.color(shade) }
    });
  });
  const x = chart.xAxes.push(am5xy.CategoryAxis.new(root, {
    categoryField: "label",
    renderer: am5xy.AxisRendererX.new(root, { minGridDistance: 20 })
  }));
  const minimum = Math.min(0, ...runningValues);
  const maximum = Math.max(0, ...runningValues);
  const padding = Math.max(1, (maximum - minimum) * 0.1);
  const y = chart.yAxes.push(am5xy.ValueAxis.new(root, {
    min: minimum - padding,
    max: maximum + padding || 1,
    strictMinMax: true,
    renderer: am5xy.AxisRendererY.new(root, {})
  }));
  x.data.setAll(chartRows);
  axisStyle(x, t.text2, t.grid);
  x.get("renderer").labels.template.setAll({
    rotation: -22, centerX: am5.p100, centerY: am5.p50, maxWidth: 110,
    oversizedBehavior: "truncate"
  });
  axisStyle(y, t.text2, t.grid);
  addZeroLine(y, t.text2);

  const series = chart.series.push(am5xy.ColumnSeries.new(root, {
    xAxis: x,
    yAxis: y,
    valueYField: "end",
    openValueYField: "start",
    categoryXField: "label"
  }));
  series.columns.template.setAll({
    templateField: "columnSettings",
    cornerRadiusTL: 3,
    cornerRadiusTR: 3,
    tooltipText: "{categoryX}{warning}\nChange: EGP {amount.formatNumber('#,###')}\nBalance: EGP {end.formatNumber('#,###')}"
  });
  series.data.setAll(chartRows);
  const hex = value => `#${value.toString(16).padStart(6, "0")}`;
  document.getElementById("whatif-total-swatch").style.background = `linear-gradient(90deg, ${hex(t.positive)} 50%, ${hex(t.negative)} 50%)`;
  document.getElementById("whatif-positive-swatch").style.backgroundColor = hex(t.positive);
  document.getElementById("whatif-negative-swatch").style.backgroundColor = hex(t.negative);
}

function addGaugeBand(axis, start, end, color) {
  if (end <= start) return;
  const range = axis.makeDataItem({ value: start, endValue: end });
  axis.createAxisRange(range);
  range.get("axisFill").setAll({
    visible: true,
    fill: am5.color(color),
    fillOpacity: 0.2
  });
  range.get("grid").set("visible", false);
  range.get("label").set("forceHidden", true);
}

function addGaugeHand(root, axis, value, color, radius) {
  const item = axis.makeDataItem({ value });
  const hand = am5radar.ClockHand.new(root, {
    radius: am5.percent(radius),
    innerRadius: am5.percent(5),
    pinRadius: 6,
    bottomWidth: 8
  });
  const bullet = am5xy.AxisBullet.new(root, { sprite: hand });
  bullet.get("sprite").hand.setAll({ fill: am5.color(color), stroke: am5.color(color), fillOpacity: 0.9 });
  bullet.get("sprite").pin.setAll({ fill: am5.color(color), stroke: am5.color(color) });
  item.set("bullet", bullet);
  axis.createAxisRange(item);
  item.get("grid").set("forceHidden", true);
  item.get("label").set("forceHidden", true);
}

// Place independent clock hands on one shared scale for current and simulated
// margin values, including margins below zero.
function drawMarginGauge(data) {
  const t = palette();
  const root = createRoot("whatif-margin-gauge");
  const chart = root.container.children.push(am5radar.RadarChart.new(root, {
    startAngle: -180,
    endAngle: 0,
    radius: am5.percent(94),
    innerRadius: -22,
    panX: false,
    panY: false
  }));
  const current = Number(data.charts.margin_gauge.current) || 0;
  const simulated = Number(data.simulation.profit_margin) || 0;
  const low = Math.min(0, current, simulated);
  const high = Math.max(0, current, simulated);
  const minimum = Math.min(-10, Math.floor(low / 10) * 10 - 10);
  const maximum = Math.max(10, Math.ceil(high / 10) * 10 + 10);
  const renderer = am5radar.AxisRendererCircular.new(root, { minGridDistance: 30 });
  renderer.labels.template.setAll({ fill: am5.color(t.text2), fontSize: 10 });
  renderer.grid.template.setAll({ stroke: am5.color(t.grid), strokeOpacity: 0.75 });
  renderer.ticks.template.setAll({ visible: true, stroke: am5.color(t.text2), strokeOpacity: 0.5 });
  const axis = chart.xAxes.push(am5xy.ValueAxis.new(root, {
    min: minimum,
    max: maximum,
    strictMinMax: true,
    numberFormat: "#.0'%'",
    renderer
  }));
  addGaugeBand(axis, minimum, 0, t.negative);
  addGaugeBand(axis, 0, maximum, t.positive);
  addGaugeHand(root, axis, current, current < 0 ? t.negative : t.current, 93);
  addGaugeHand(root, axis, simulated, simulated < 0 ? t.negative : t.positive, 82);
  document.getElementById("whatif-margin-summary").innerHTML = `
    <span class="whatif-legend-item"><i class="overview-swatch" style="background:#${(current < 0 ? t.negative : t.current).toString(16).padStart(6, "0")}"></i>Current: ${percent(current)}</span>
    <span class="whatif-legend-item"><i class="overview-swatch" style="background:#${(simulated < 0 ? t.negative : t.positive).toString(16).padStart(6, "0")}"></i>Simulated: ${percent(simulated)}</span>`;
}

function renderVerdict(data) {
  const current = Number(data.profit) || 0;
  const simulated = Number(data.simulation.profit) || 0;
  const change = simulated - current;
  const amount = money(Math.abs(change));
  const verdict = document.getElementById("scenario-verdict");
  let message;
  let state;
  if (simulated < 0 && current >= 0) {
    message = `⚠️ Warning: profit drops by ${amount} and pushes the company into a loss.`;
    state = "is-loss";
  } else if (simulated < 0 && change > 0) {
    message = `⚠️ Warning: profit improves by ${amount}, but the company remains in a loss.`;
    state = "is-loss";
  } else if (simulated < 0) {
    message = `⚠️ Warning: profit falls by ${amount} and the company remains in a loss.`;
    state = "is-loss";
  } else if (current < 0) {
    message = `✅ Recovery: profit improves by ${amount} and returns the company to profit.`;
    state = "";
  } else if (change > 0) {
    message = `✅ Positive impact: profit increases by ${amount} and remains positive.`;
    state = "";
  } else if (change < 0) {
    message = `⚠️ Caution: profit decreases by ${amount}, but remains positive.`;
    state = "is-caution";
  } else {
    message = "Scenario leaves profit unchanged.";
    state = "";
  }
  verdict.textContent = message;
  verdict.classList.remove("is-loss", "is-caution");
  if (state) verdict.classList.add(state);
}

function renderScenario(data) {
  scenarioData = data;
  renderKpis(data);
  renderVerdict(data);
  drawComparison("whatif-revenue-chart", data.charts.revenue, false);
  drawComparison("whatif-profit-chart", data.charts.profit, true);
  drawProfitBridge(data.charts.profit_bridge);
  drawMarginGauge(data);
  const error = document.getElementById("app-error");
  if (error) error.hidden = true;
}

// Request a fresh scenario using the current global filters and slider values.
async function reload() {
  const sequence = ++loadSequence;
  const data = await coreRef.api("/api/tab6/baseline");
  if (sequence !== loadSequence) return;
  renderScenario(data);
}

export async function init(core) {
  // Synchronize controls with URL filters and redraw when assumptions change.
  coreRef = core;
  renderShell();
  core.bindFilters();
  core.onFiltersChange(values => {
    syncSliderValues(values);
    reload().catch(error => core.showError(error.message));
  });
  await reload();
}

export function onThemeChange() {
  if (scenarioData) renderScenario(scenarioData);
}
