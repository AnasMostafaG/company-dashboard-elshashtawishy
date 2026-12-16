// Shared dashboard bootstrap: keeps filter state in the URL, exposes common
// API/table helpers, and loads the module for the active role-approved tab.
const APP = window.APP || {};
const TAB_MODULES = { 1: "tab1_overview.js", 2: "tab2_branches.js", 3: "tab3_products.js", 4: "tab4_seasons.js", 5: "tab5_customers.js", 6: "tab6_whatif.js" };
const params = new URLSearchParams(window.location.search);
const filters = {
  year: Number(params.get("year")) || null,
  season: params.get("season") || "All",
  country: params.get("country") || "",
  category: params.get("category") || "",
  topN: [5, 10, 20, 50].includes(Number(params.get("limit"))) ? Number(params.get("limit")) : 10,
  discountPct: Number(params.get("discount_pct")) || 0,
  marketingSpendPct: Number(params.get("marketing_spend_pct")) || 0,
  volumeChangePct: Number(params.get("volume_change_pct")) || 0
};
const filterListeners = new Set();
let metadata = null;
let defaultYear = null;
let activeModule = null;

// Shared formatting and escaping helpers are used by dynamically rendered
// report content to keep values readable and user-provided strings safe.
function escapeHTML(value) {
  return String(value == null ? "" : value).replace(/[&<>"']/g, character =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[character]));
}

function formatNumber(value, digits) {
  return Number(value || 0).toLocaleString(undefined, {
    maximumFractionDigits: digits == null ? 0 : digits,
    minimumFractionDigits: digits == null ? 0 : digits
  });
}

// Serialize shared filters for API requests and tab navigation so reports and
// browser URLs stay aligned when users change filters or switch tabs.
function currentQuery(overrides) {
  const query = new URLSearchParams();
  const values = Object.assign({}, filters, overrides || {});
  if (values.year != null) query.set("year", values.year);
  if (values.season && values.season !== "All") query.set("season", values.season);
  if (values.country) query.set("country", values.country);
  if (values.category) query.set("category", values.category);
  if (values.topN !== 10) query.set("limit", values.topN);
  if (values.discountPct) query.set("discount_pct", values.discountPct);
  if (values.marketingSpendPct) query.set("marketing_spend_pct", values.marketingSpendPct);
  if (values.volumeChangePct) query.set("volume_change_pct", values.volumeChangePct);
  return query;
}

// Include current filters in every request and turn server/JSON failures into
// explicit errors for the dashboard's shared error display.
async function fetchJSON(path, overrides) {
  const url = new URL(path, window.location.origin);
  const query = currentQuery(overrides);
  query.forEach((value, key) => url.searchParams.set(key, value));
  const response = await fetch(url);
  let body;
  try {
    body = await response.json();
  } catch (error) {
    throw new Error(`The server returned an invalid response (${response.status}).`);
  }
  if (!response.ok) throw new Error(body.error || `Request failed (${response.status}).`);
  return body;
}

function updateResetVisibility() {
  const reset = document.getElementById("reset");
  if (!reset) return;
  reset.hidden = filters.year === defaultYear &&
    filters.season === "All" &&
    !filters.country &&
    !filters.category &&
    filters.topN === 10 &&
    filters.discountPct === 0 &&
    filters.marketingSpendPct === 0 &&
    filters.volumeChangePct === 0;
}

// Keep the address bar current without reloading and notify modules when a
// shared year/season or report-specific filter changes.
function syncURL() {
  const url = new URL(window.location.href);
  ["year", "season", "country", "category", "limit", "discount_pct", "marketing_spend_pct", "volume_change_pct"]
    .forEach(key => url.searchParams.delete(key));
  currentQuery().forEach((value, key) => url.searchParams.set(key, value));
  window.history.replaceState(null, "", url.toString());
  updateResetVisibility();
}

function notifyFiltersChanged() {
  syncURL();
  filterListeners.forEach(listener => listener(Object.assign({}, filters)));
}

// Load valid years/seasons from the server, normalize URL filters, and populate
// the shared filter controls before a tab module starts.
async function initializeFilters() {
  metadata = await fetchJSON("/api/meta", {});
  if (!metadata.years || metadata.years.length === 0) {
    throw new Error("No sales years are available in the database.");
  }
  defaultYear = metadata.years[0];
  if (!metadata.years.includes(filters.year)) filters.year = defaultYear;
  if (filters.season !== "All" && !metadata.seasons.includes(filters.season)) filters.season = "All";

  const yearSelect = document.getElementById("year");
  const seasonSelect = document.getElementById("season");
  yearSelect.innerHTML = metadata.years.map(year => `<option value="${year}">${year}</option>`).join("");
  seasonSelect.innerHTML = `<option value="All">All seasons</option>` +
    metadata.seasons.map(season => `<option value="${escapeHTML(season)}">${escapeHTML(season)}</option>`).join("");
  yearSelect.value = String(filters.year);
  seasonSelect.value = filters.season;
  updateResetVisibility();
}

// Bind shared filters/reset controls and preserve filter values across tabs.
function bindFilters() {
  const yearSelect = document.getElementById("year");
  const seasonSelect = document.getElementById("season");
  const reset = document.getElementById("reset");
  const clearSelection = document.getElementById("clearSelection");

  yearSelect.onchange = () => {
    filters.year = Number(yearSelect.value);
    notifyFiltersChanged();
  };
  seasonSelect.onchange = () => {
    filters.season = seasonSelect.value;
    notifyFiltersChanged();
  };
  reset.onclick = () => {
    filters.year = defaultYear;
    filters.season = "All";
    filters.country = "";
    filters.category = "";
    filters.topN = 10;
    filters.discountPct = 0;
    filters.marketingSpendPct = 0;
    filters.volumeChangePct = 0;
    yearSelect.value = String(defaultYear);
    seasonSelect.value = "All";
    clearTableSelection();
    notifyFiltersChanged();
  };
  if (clearSelection) clearSelection.onclick = clearTableSelection;

  document.querySelectorAll(".tab").forEach(tab => tab.addEventListener("click", event => {
    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    const url = new URL(tab.href);
    currentQuery().forEach((value, key) => url.searchParams.set(key, value));
    window.location.href = url.toString();
  }));
}

// The tab menu opens for pointer/keyboard focus and closes on outside actions.
function setupTabMenu() {
  const toggle = document.getElementById("tabToggle");
  const menu = document.getElementById("tabMenu");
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
}

function loadExternalScript(source) {
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = source;
    script.onload = resolve;
    script.onerror = () => reject(new Error(`Could not load chart dependency: ${source}`));
    document.head.appendChild(script);
  });
}

// Connect chart selections to matching table rows and expose one clear action
// that restores every row.
function filterTableRows(tableSelector, key, value) {
  const table = document.querySelector(tableSelector);
  if (!table) throw new Error(`Could not find table: ${tableSelector}`);
  const rows = [...table.querySelectorAll("tbody tr")];
  rows.forEach(row => {
    const matches = String(row.dataset[key] || "") === String(value);
    row.hidden = !matches;
    row.dataset.crossfilterHidden = matches ? "false" : "true";
    row.classList.toggle("crossfilter-match", matches);
  });
  const selection = document.getElementById("table-selection");
  const status = document.getElementById("selection-status");
  if (selection) selection.hidden = false;
  if (status) status.textContent = `Showing ${rows.filter(row => !row.hidden).length} matching row(s).`;
  const firstMatch = rows.find(row => !row.hidden);
  if (firstMatch) {
    table.scrollIntoView({ behavior: "smooth", block: "nearest" });
    firstMatch.classList.remove("crossfilter-flash");
    requestAnimationFrame(() => firstMatch.classList.add("crossfilter-flash"));
    firstMatch.addEventListener("animationend", () => firstMatch.classList.remove("crossfilter-flash"), { once: true });
  }
}

function decorateTableCell(value, formatted, key, isTop) {
  const field = String(key || "").toLowerCase();
  const amount = Number(value);
  const numeric = value !== null && value !== undefined && value !== "" && Number.isFinite(amount);
  const behindText = typeof value === "string" && /behind/i.test(value);
  const loss = numeric && amount < 0;
  const behind = (numeric && /achievement|target/.test(field) && amount < 80) || behindText;
  const highMargin = numeric && /margin/.test(field) && amount >= 30;
  const classes = ["table-cell-value"];
  if (loss) classes.push("cell-loss");
  else if (behind) classes.push("cell-behind");
  else if (highMargin) classes.push("cell-high-margin");
  else if (isTop) classes.push("cell-top-value");
  const content = loss
    ? formatted.replace(/^⚠️\s*/, "")
    : behindText ? `⚠️ ${formatted}` : formatted;
  const badge = loss
    ? `<span class="table-value-badge loss">▼ Loss</span>`
    : behind && numeric
      ? `<span class="table-value-badge behind">⚠️ Behind</span>` : "";
  return `<span class="${classes.join(" ")}">${content}${badge}</span>`;
}

function clearTableSelection() {
  document.querySelectorAll('tbody tr[data-crossfilter-hidden]').forEach(row => {
    row.hidden = false;
    delete row.dataset.crossfilterHidden;
  });
  document.querySelectorAll("tbody tr.crossfilter-match").forEach(row => row.classList.remove("crossfilter-match"));
  const selection = document.getElementById("table-selection");
  const status = document.getElementById("selection-status");
  if (selection) selection.hidden = true;
  if (status) status.textContent = "";
}

// Expose shared state and helpers through the small API passed to each module.
const core = {
  app: APP,
  filters,
  get metadata() { return metadata; },
  api: fetchJSON,
  escapeHTML,
  formatNumber,
  decorateTableCell,
  bindFilters,
  onFiltersChange(listener) {
    filterListeners.add(listener);
    return () => filterListeners.delete(listener);
  },
  setFilters(values) {
    Object.assign(filters, values);
    if (values.year != null) document.getElementById("year").value = String(filters.year);
    if (values.season) document.getElementById("season").value = filters.season;
    notifyFiltersChanged();
  },
  filterTableRows,
  clearTableSelection,
  showError(message) {
    const output = document.getElementById("app-error");
    if (!output) return;
    output.textContent = message;
    output.hidden = false;
  }
};

// Hide the legacy layout, load map dependencies when needed, then initialize
// the role-approved module selected by Flask.
async function launch() {
  const tabId = Number(APP.activeTab) || 1;
  const filename = TAB_MODULES[tabId];
  if (!filename) {
    await import("/static/dashboard.js?v=7");
    return;
  }
  const moduleUrl = `/static/${filename}`;

  await initializeFilters();
  bindFilters();
  setupTabMenu();
  document.getElementById("grid").hidden = true;
  document.getElementById("kpis").hidden = true;
  document.getElementById("insights").hidden = true;
  document.getElementById("chips").hidden = true;
  document.getElementById("report").hidden = true;
  const legacyChartFilters = document.querySelector(".show");
  if (legacyChartFilters) legacyChartFilters.hidden = true;
  document.getElementById("tab-content").hidden = false;

  if (tabId === 1) {
    await loadExternalScript("https://cdn.amcharts.com/lib/5/map.js");
    await loadExternalScript("https://cdn.amcharts.com/lib/5/geodata/worldLow.js");
  }
  activeModule = await import(`${moduleUrl}?v=20`);
  if (typeof activeModule.init !== "function") {
    throw new Error(`${filename} must export an init(core) function.`);
  }
  await activeModule.init(core);
  new MutationObserver(() => {
    if (activeModule && typeof activeModule.onThemeChange === "function") {
      activeModule.onThemeChange(core);
    }
  }).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
}

launch().catch(error => {
  console.error(error);
  core.showError(error.message || "Dashboard failed to start.");
});
