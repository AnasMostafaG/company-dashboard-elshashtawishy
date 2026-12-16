/* Role picker: loads roles/branches from Flask, requires a branch for branch
   managers, then posts the selection so Flask can create the session. */
const BRANCH_ROLE = "Branch Manager";

// Short, plain description for each role (what they focus on)
const COPY = {
  "CEO": "Company-wide results, branches, products and targets.",
  "Branch Manager": "Sales, target and products for one branch.",
  "Product Manager": "Which products and categories make money.",
  "Marketing / Sales Manager": "Campaigns, discounts and seasonal effects.",
  "Finance Manager": "Profit, margins and what-if scenarios."
};

// One small line icon per role
const svg = (d) => `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const ICONS = {
  "CEO": svg('<path d="M3 20h18M6 20V10l6-6 6 6v10M10 20v-5h4v5"/>'),
  "Branch Manager": svg('<path d="M3 9l1.5-5h15L21 9M3 9v11h18V9M3 9c0 1.7 1.3 3 3 3s3-1.3 3-3c0 1.7 1.3 3 3 3s3-1.3 3-3c0 1.7 1.3 3 3 3s3-1.3 3-3"/>'),
  "Product Manager": svg('<path d="M21 8l-9-5-9 5 9 5 9-5zM3 8v8l9 5 9-5V8M12 13v8"/>'),
  "Marketing / Sales Manager": svg('<path d="M3 11v3l12 5V6L3 11zM15 9a4 4 0 0 1 0 8M6 14l1.5 6"/>'),
  "Finance Manager": svg('<path d="M3 17l5-5 4 4 8-9M15 7h5v5"/>')
};

// Current role and optional branch selection drive the picker and its enabled
// state; branchId is required only when the Branch Manager role is selected.
const rolesEl = document.getElementById("roles");
const goBtn = document.getElementById("go");
const msg = document.getElementById("msg");
let roles = [], branches = [];
let roleId = null, branchId = null;

function showMsg(text) { msg.textContent = text; msg.hidden = !text; }

// Read the available role/branch lists from Flask and surface API errors.
async function getJSON(url) {
  const r = await fetch(url);
  const data = await r.json();
  if (!r.ok) throw new Error(data.error || "Something went wrong.");
  return data;
}

function branchOptionsHTML() {
  // group branches by region (MENA / Europe)
  const byRegion = {};
  branches.forEach(b => (byRegion[b.region] = byRegion[b.region] || []).push(b));
  return Object.entries(byRegion).map(([region, list]) =>
    `<optgroup label="${region}">` +
    list.map(b => `<option value="${b.branch_id}">${b.name} · ${b.country}</option>`).join("") +
    `</optgroup>`).join("");
}

// Rebuild the role cards from the current selection, then bind their controls.
function render() {
  rolesEl.innerHTML = roles.map(r => {
    const isBranch = r.role_name === BRANCH_ROLE;
    const on = r.role_id === roleId;
    return `
    <div class="role${on ? " on" : ""}">
      <button type="button" class="role-btn" role="radio" aria-checked="${on}" data-id="${r.role_id}">
        <span class="role-icon">${ICONS[r.role_name] || ""}</span>
        <span class="role-text">
          <span class="role-name">${r.role_name}</span>
          <span class="role-desc">${COPY[r.role_name] || ""}</span>
        </span>
        <span class="role-scope">${r.data_scope}</span>
        <span class="role-check" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7"/></svg>
        </span>
      </button>
      ${isBranch && on ? `
      <div class="branch">
        <label for="branch">Your branch</label>
        <select id="branch">
          <option value="">Choose a branch…</option>
          ${branchOptionsHTML()}
        </select>
      </div>` : ""}
    </div>`;
  }).join("");

  const sel = document.getElementById("branch");
  if (sel) {
    sel.value = branchId || "";
    sel.addEventListener("change", () => { branchId = sel.value ? Number(sel.value) : null; update(); });
    sel.focus();
  }
  rolesEl.querySelectorAll(".role-btn").forEach(btn =>
    btn.addEventListener("click", () => {
      const id = Number(btn.dataset.id);
      if (id !== roleId) { roleId = id; branchId = null; showMsg(""); render(); update(); }
    }));
  update();
}

function update() {
  const role = roles.find(r => r.role_id === roleId);
  const ready = role && (role.role_name !== BRANCH_ROLE || branchId);
  goBtn.disabled = !ready;
  goBtn.textContent = role && role.role_name === BRANCH_ROLE && !branchId
    ? "Choose a branch to continue" : "Open dashboard";
}

// Submit the selected role/branch to create the Flask session, then follow the
// redirect URL returned by the server.
goBtn.addEventListener("click", async () => {
  goBtn.disabled = true;
  try {
    const r = await fetch("/api/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ role_id: roleId, branch_id: branchId })
    });
    const data = await r.json();
    if (!r.ok) throw new Error(data.error);
    window.location.href = data.redirect;
  } catch (e) { showMsg(e.message); update(); }
});

// Load both picker datasets concurrently before rendering the initial state.
(async function init() {
  try {
    [roles, branches] = await Promise.all([getJSON("/api/roles"), getJSON("/api/branches")]);
    render();
  } catch (e) {
    rolesEl.innerHTML = "";
    showMsg(e.message);
  }
})();
