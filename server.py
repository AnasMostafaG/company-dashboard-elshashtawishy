"""
Argonix Electronics Dashboard backend.
Flask serves the role-based pages and JSON APIs; SQLite queries aggregate the
sales database for the dashboard's charts, tables, targets, and what-if model.
Run: python server.py, then open http://127.0.0.1:5000.
The generated database must be at generated_data/electronics.db.

Design rule: one filter builder (build_where) feeds the reports so their
charts, tables, and KPIs use consistent filters.
"""
import math
import os
import sqlite3
from functools import wraps
from flask import Flask, jsonify, redirect, render_template, request, session, url_for

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
GENERATED_DATA_DIR = os.path.join(BASE_DIR, "generated_data")
DB_PATH = os.path.join(GENERATED_DATA_DIR, "electronics.db")

app = Flask(__name__)
app.secret_key = "dsai203-dev-secret"  # fine for a course project

TAB_NAMES = {1: "Executive Overview", 2: "Sales & Branches", 3: "Products & Categories",
             4: "Seasons & Time", 5: "Customers & Top N", 6: "What-if Scenario"}
SEASONS = ["Regular", "Summer", "Back-to-School", "New Product Launch", "Ramadan & Eid", "Holiday / Black Friday"]
BRANCH_ROLE = "Branch Manager"
ROLE_HOME_TAB = {
    "CEO": 1,
    "Branch Manager": 2,
    "Product Manager": 3,
    "Marketing / Sales Manager": 4,
    "Finance Manager": 6,
}
COUNTRY_MAP_IDS = {
    "Egypt": "EG",
    "Germany": "DE",
    "Jordan": "JO",
    "Kuwait": "KW",
    "Qatar": "QA",
    "Saudi Arabia": "SA",
    "UAE": "AE",
    "United Kingdom": "GB",
}


# Database access and request guards keep connections short-lived and reject
# requests without a role, database, or permission for the requested tab.
def query(sql, args=()):
    """Run a SELECT on SQLite and return a list of dicts."""
    con = sqlite3.connect(DB_PATH)
    con.row_factory = sqlite3.Row
    try:
        return [dict(r) for r in con.execute(sql, args).fetchall()]
    finally:
        con.close()


def db_error():
    return jsonify(error="Database not found. Run creat database.py to generate generated_data/electronics.db."), 500


def need_login(f):
    @wraps(f)
    def wrap(*a, **k):
        if "role_id" not in session:
            return jsonify(error="Please choose a role first."), 401
        if not os.path.exists(DB_PATH):
            return db_error()
        return f(*a, **k)
    return wrap


def need_tab(tab_id):
    def decorate(f):
        @wraps(f)
        def wrap(*args, **kwargs):
            if str(tab_id) not in session.get("allowed_tabs", "").split(","):
                return jsonify(error="This report is not available for your role."), 403
            return f(*args, **kwargs)
        return wrap
    return decorate


# ------------------------------------------------------------------ pages
@app.route("/")
def login_page():
    return render_template("login.html")


@app.route("/dashboard")
def dashboard():
    if "role_id" not in session:
        return redirect(url_for("login_page"))
    tab_ids = [int(t) for t in session["allowed_tabs"].split(",") if t]
    tabs = [(tab_id, TAB_NAMES[tab_id]) for tab_id in tab_ids]
    requested_tab = request.args.get("tab", type=int)
    home_tab = ROLE_HOME_TAB.get(session.get("role_name"), tab_ids[0])
    active_tab = requested_tab if requested_tab in tab_ids else (
        home_tab if home_tab in tab_ids else tab_ids[0])
    return render_template("dashboard.html", s=session, tabs=tabs, active_tab=active_tab)


@app.route("/logout")
def logout():
    session.clear()
    return redirect(url_for("login_page"))


# ------------------------------------------------------------------ login API
@app.route("/api/roles")
def api_roles():
    if not os.path.exists(DB_PATH):
        return db_error()
    return jsonify(query("SELECT role_id, role_name, data_scope, allowed_tabs FROM Roles ORDER BY role_id"))


@app.route("/api/branches")
def api_branches():
    if not os.path.exists(DB_PATH):
        return db_error()
    return jsonify(query("SELECT branch_id, name, country, region FROM Branches ORDER BY region, name"))


@app.route("/api/login", methods=["POST"])
def api_login():
    """Role selector (not real authentication): stores role + branch in the session."""
    if not os.path.exists(DB_PATH):
        return db_error()
    data = request.get_json(silent=True) or {}
    roles = query("SELECT * FROM Roles WHERE role_id = ?", (data.get("role_id"),))
    if not roles:
        return jsonify(error="Please choose a valid role."), 400
    role = roles[0]
    branch = None
    if role["role_name"] == BRANCH_ROLE:
        found = query("SELECT * FROM Branches WHERE branch_id = ?", (data.get("branch_id"),))
        if not found:
            return jsonify(error="Branch Managers must choose their branch."), 400
        branch = found[0]
    session.clear()
    session.update(role_id=role["role_id"], role_name=role["role_name"], data_scope=role["data_scope"],
                   allowed_tabs=role["allowed_tabs"],
                   branch_id=branch["branch_id"] if branch else None,
                   branch_name=branch["name"] if branch else None)
    return jsonify(ok=True, redirect=url_for("dashboard"))


# ------------------------------------------------------------------ dashboard API
BASE = ("FROM Sales s JOIN Branches b ON b.branch_id = s.branch_id "
        "JOIN Products p ON p.product_id = s.product_id")


# Convert URL/session values into the common filter object used by report SQL.
def read_params():
    """Filters from the URL. Empty value = no filter (same idea as 'empty selection = all')."""
    years = [r["year"] for r in query("SELECT DISTINCT year FROM Sales ORDER BY year DESC")]
    try:
        year = int(request.args.get("year", years[0]))
    except (ValueError, IndexError):
        year = years[0]
    season = request.args.get("season", "All")
    return {"year": year,
            "season": season if season in SEASONS else "All",
            "country": request.args.get("country", ""),
            "category": request.args.get("category", ""),
            "branch": session.get("branch_id")}  # Branch Manager is locked to their branch


def build_where(p, skip=()):
    """The single filter builder. `skip` lets a chart ignore its own filter so it stays fully visible."""
    c, a = [], []
    if "year" not in skip:
        c.append("s.year = ?")
        a.append(p["year"])
    if p["branch"]:
        c.append("s.branch_id = ?"); a.append(p["branch"])
    if p["season"] != "All" and "season" not in skip:
        c.append("s.season = ?"); a.append(p["season"])
    if p["country"] and "country" not in skip:
        c.append("b.country = ?"); a.append(p["country"])
    if p["category"] and "category" not in skip:
        c.append("p.category = ?"); a.append(p["category"])
    return (" AND ".join(c) if c else "1=1"), a


def query_from(select, where):
    joins = []
    if "b." in select or "b." in where:
        joins.append("JOIN Branches b ON b.branch_id = s.branch_id")
    if "p." in select or "p." in where:
        joins.append("JOIN Products p ON p.product_id = s.product_id")
    return "FROM Sales s " + " ".join(joins)


def q(select, p, skip=(), tail=""):
    w, a = build_where(p, skip)
    return query(f"SELECT {select} {query_from(select, w)} WHERE {w} {tail}", a)


# Target calculations apply the same selected period and branch restrictions
# before creating overview and branch-level actual-versus-target values.


@app.route("/api/meta")
@need_login
def api_meta():
    years = [r["year"] for r in query("SELECT DISTINCT year FROM Sales ORDER BY year DESC")]
    return jsonify(years=years, seasons=SEASONS, isBranch=bool(session.get("branch_id")),
                   branch=session.get("branch_name"))


def target_multiplier(year, month, branch_id):
    quarter = (month - 1) // 3 + 1
    quarterly_stretch = {1: 0.04, 2: 0.02, 3: -0.01, 4: 0.03}[quarter]
    year_variation = ((year + quarter * 3) % 7 - 3) * 0.004
    branch_variation = ((branch_id * 5 + month * 3 + year) % 5 - 2) * 0.002
    return 1 + quarterly_stretch + year_variation + branch_variation


# Allocate monthly targets to filtered sales and apply stable quarter/year/branch
# adjustments so target comparisons remain consistent across report views.
def target_performance(p):
    target_where = ["substr(t.period, 1, 4) = ?"]
    target_args = [str(p["year"])]
    if p["branch"]:
        target_where.append("t.branch_id = ?")
        target_args.append(p["branch"])
    if p["country"]:
        target_where.append("b.country = ?")
        target_args.append(p["country"])
    target_rows = query(
        "SELECT t.branch_id, b.name, b.country, "
        "CAST(substr(t.period, 6, 2) AS INTEGER) AS month, "
        "SUM(t.target_revenue) AS base_target "
        "FROM Targets t JOIN Branches b ON b.branch_id = t.branch_id "
        "WHERE " + " AND ".join(target_where) +
        " GROUP BY t.branch_id, b.name, b.country, month",
        target_args)

    allocate_by_mix = p["season"] != "All" or bool(p["category"])
    base_sales = q(
        "s.branch_id AS branch_id, s.month AS month, SUM(s.revenue) AS revenue",
        p, skip=("season", "country", "category"),
        tail="GROUP BY s.branch_id, s.month") if allocate_by_mix else []
    filtered_sales = q(
        "s.branch_id AS branch_id, s.month AS month, SUM(s.revenue) AS revenue",
        p, tail="GROUP BY s.branch_id, s.month")
    base_by_month = {(row["branch_id"], row["month"]): row["revenue"] or 0 for row in base_sales}
    filtered_by_month = {(row["branch_id"], row["month"]): row["revenue"] or 0 for row in filtered_sales}

    quarterly = {
        quarter: {"quarter": f"Q{quarter}", "actual": 0.0, "target": 0.0}
        for quarter in range(1, 5)
    }
    branches = {}
    for row in target_rows:
        key = (row["branch_id"], row["month"])
        base_revenue = base_by_month.get(key, 0)
        actual = filtered_by_month.get(key, 0)
        share = min(max(actual / base_revenue, 0), 1) if allocate_by_mix and base_revenue else (
            0 if allocate_by_mix else 1)
        target = (row["base_target"] or 0) * target_multiplier(
            p["year"], row["month"], row["branch_id"]) * share
        quarter = (row["month"] - 1) // 3 + 1
        quarterly[quarter]["actual"] += actual
        quarterly[quarter]["target"] += target
        branch = branches.setdefault(row["branch_id"], {
            "branch_id": row["branch_id"], "name": row["name"], "country": row["country"],
            "actual": 0.0, "target": 0.0
        })
        branch["actual"] += actual
        branch["target"] += target

    for item in quarterly.values():
        item["achievement"] = round(item["actual"] / item["target"] * 100, 1) if item["target"] else 0
        item["status"] = "No target" if not item["target"] else (
            "Met target" if item["actual"] >= item["target"] else "Behind target")
        item["actual"] = round(item["actual"], 2)
        item["target"] = round(item["target"], 2)
    for branch in branches.values():
        branch["achievement"] = round(branch["actual"] / branch["target"] * 100, 1) if branch["target"] else 0
        branch["actual"] = round(branch["actual"], 2)
        branch["target"] = round(branch["target"], 2)

    actual = sum(item["actual"] for item in quarterly.values())
    target = sum(item["target"] for item in quarterly.values())
    return {
        "actual": round(actual, 2),
        "target": round(target, 2),
        "achievement": round(actual / target * 100, 1) if target else 0,
        "quarterly": list(quarterly.values()),
        "branches": list(branches.values())
    }


@app.route("/api/overview")
@need_login
def api_overview():
    # Return KPIs and chart datasets together so the overview stays in sync.
    p = read_params()
    money = ("SUM(s.revenue) AS revenue, SUM(s.profit) AS profit, "
             "SUM(s.cost) AS expenses")

    # KPIs: selected period vs the same period last year (fair for a partial current year)
    cur = q(money, p)[0]
    last = query("SELECT MAX(date) AS d FROM Sales WHERE year = ?", (p["year"],))[0]["d"]
    md = last[5:] if last else "12-31"
    previous_period = dict(p, year=p["year"] - 1)
    w, a = build_where(previous_period)
    source = query_from(money, w)
    prev = query(f"SELECT {money} {source} WHERE {w} AND substr(s.date, 6) <= ?", a + [md])[0]

    target = target_performance(p)

    monthly = q("s.month AS m, " + money, p, tail="GROUP BY s.month ORDER BY s.month")
    yearly = q(
        "s.year AS year, " + money, p, skip=("year",),
        tail="GROUP BY s.year ORDER BY s.year")
    seasonal = q(
        "s.season AS season, " + money, p,
        tail="GROUP BY s.season ORDER BY s.season")
    if p["branch"]:   # one branch -> rank its products
        by2 = q("p.name AS name, " + money, p, tail="GROUP BY p.product_id ORDER BY revenue DESC LIMIT 8")
    else:             # company -> rank countries
        by2 = q("b.country AS name, " + money, p, skip=("country",), tail="GROUP BY b.country ORDER BY revenue DESC")
    by4 = q(
        "p.category AS name, " + money +
        ", SUM(s.profit) * 100.0 / NULLIF(SUM(s.revenue), 0) AS profit_margin",
        p, skip=("category",), tail="GROUP BY p.category ORDER BY revenue DESC")
    countries = q(
        "b.country AS country, SUM(s.revenue) AS revenue, SUM(s.profit) AS profit",
        p, skip=("country",), tail="GROUP BY b.country ORDER BY revenue DESC")
    for country in countries:
        country["id"] = COUNTRY_MAP_IDS.get(country["country"])
    heatmap_monthly = q(
        "p.category AS category, s.month AS month, SUM(s.revenue) AS revenue, "
        "SUM(s.profit) AS profit, SUM(s.profit) * 100.0 / "
        "NULLIF(SUM(s.revenue), 0) AS profit_margin",
        p, tail="GROUP BY p.category, s.month ORDER BY p.category, s.month")
    heatmap_seasonal = q(
        "p.category AS category, s.season AS season, SUM(s.revenue) AS revenue, "
        "SUM(s.profit) AS profit, SUM(s.profit) * 100.0 / "
        "NULLIF(SUM(s.revenue), 0) AS profit_margin",
        p, tail="GROUP BY p.category, s.season ORDER BY p.category, s.season")

    return jsonify(
        kpi={"revenue": cur["revenue"] or 0, "profit": cur["profit"] or 0,
             "prev_revenue": prev["revenue"] or 0, "prev_profit": prev["profit"] or 0},
        target=target,
        monthly=monthly, yearly=yearly, seasonal=seasonal,
        countries=countries, heatmap_monthly=heatmap_monthly,
        heatmap_seasonal=heatmap_seasonal,
        by2=by2, by4=by4, filters=p)


# Generic report payload helpers give every tab a consistent KPI/table shape.
def report_table(title, rows, columns):
    return {
        "title": title,
        "columns": [{"key": key, "label": label, "format": format} for key, label, format in columns],
        "rows": rows
    }


def report_kpi(label, value, format="money"):
    return {"label": label, "value": value or 0, "format": format}


@app.route("/api/report/<int:tab_id>")
@need_login
def api_report(tab_id):
    # Assemble the shared report response for tabs 2-6 from the active filters.
    if tab_id not in range(2, 7):
        return jsonify(error="Unknown report tab."), 404
    if str(tab_id) not in session.get("allowed_tabs", "").split(","):
        return jsonify(error="This report is not available for your role."), 403

    p = read_params()
    totals = q(
        "COUNT(DISTINCT s.sale_id) AS transactions, "
        "COALESCE(SUM(s.quantity), 0) AS units, "
        "COALESCE(SUM(s.revenue), 0) AS revenue, "
        "COALESCE(SUM(s.profit), 0) AS profit", p)[0]
    revenue = totals["revenue"] or 0
    profit = totals["profit"] or 0
    tables = []
    assumption = None
    branch_comparison = None

    if tab_id == 2:
        target = target_performance(p)
        branch_targets = {row["branch_id"]: row for row in target["branches"]}
        rows = q(
            "b.branch_id AS branch_id, b.name AS name, b.country AS country, b.region AS region, "
            "COUNT(DISTINCT s.sale_id) AS transactions, COALESCE(SUM(s.quantity), 0) AS units, "
            "COALESCE(SUM(s.revenue), 0) AS revenue, COALESCE(SUM(s.profit), 0) AS profit, "
            "COALESCE(SUM(s.cost), 0) AS expenses, "
            "COALESCE(SUM(s.profit) * 100.0 / NULLIF(SUM(s.revenue), 0), 0) AS profit_margin",
            p, tail="GROUP BY b.branch_id, b.name, b.country, b.region ORDER BY revenue DESC")
        for row in rows:
            branch_target = branch_targets.get(row["branch_id"], {})
            row["target"] = branch_target.get("target", 0)
            row["achievement"] = branch_target.get("achievement", 0)
            row["status"] = (
                "Behind target" if row["achievement"] < 80
                else "Below target" if row["achievement"] < 100
                else "Met target"
            )
        if p["branch"]:
            company_branches = q(
                "b.branch_id AS branch_id, b.name AS name, "
                "COALESCE(SUM(s.revenue), 0) AS revenue, "
                "COALESCE(SUM(s.profit) * 100.0 / NULLIF(SUM(s.revenue), 0), 0) AS profit_margin",
                dict(p, branch=None),
                tail="GROUP BY b.branch_id, b.name")
            branch = next((row for row in rows if row["branch_id"] == p["branch"]), None)
            if branch and company_branches:
                branch_comparison = {
                    "branch_name": branch["name"],
                    "branch_revenue": branch["revenue"],
                    "branch_profit_margin": branch["profit_margin"],
                    "average_revenue": sum(row["revenue"] for row in company_branches) / len(company_branches),
                    "average_profit_margin": sum(row["profit_margin"] for row in company_branches) / len(company_branches)
                }
        kpis = [
            report_kpi("Revenue", revenue), report_kpi("Profit", profit),
            report_kpi("Transactions", totals["transactions"], "count"),
            report_kpi("Units sold", totals["units"], "count"),
            report_kpi("Revenue target", target["target"]),
            report_kpi("Target achievement", target["achievement"], "percent")
        ]
        tables = [report_table("Branch performance", rows, [
            ("name", "Branch", "text"), ("country", "Country", "text"),
            ("region", "Region", "text"), ("transactions", "Transactions", "count"),
            ("units", "Units", "count"), ("revenue", "Revenue", "money"),
            ("expenses", "Expenses", "money"),
            ("profit", "Profit", "money"), ("target", "Target", "money"),
            ("profit_margin", "Profit margin", "percent"),
            ("achievement", "Achievement", "percent"), ("status", "Status", "text")
        ])]
        title, description = "Sales & Branches", "Compare sales, units, and profit across branches for the selected period."

    elif tab_id == 3:
        categories = q(
            "p.category AS category, COUNT(DISTINCT p.product_id) AS products, "
            "COALESCE(SUM(s.quantity), 0) AS units, COALESCE(SUM(s.revenue), 0) AS revenue, "
            "COALESCE(SUM(s.profit), 0) AS profit, COALESCE(SUM(s.cost), 0) AS expenses, "
            "COALESCE(SUM(s.profit) * 100.0 / NULLIF(SUM(s.revenue), 0), 0) AS margin",
            p, tail="GROUP BY p.category ORDER BY revenue DESC")
        products = q(
            "p.product_id AS product_id, p.name AS name, p.category AS category, "
            "COALESCE(SUM(s.quantity), 0) AS units, COALESCE(SUM(s.revenue), 0) AS revenue, "
            "COALESCE(SUM(s.profit), 0) AS profit, COALESCE(SUM(s.cost), 0) AS expenses, "
            "COALESCE(SUM(s.profit) * 100.0 / NULLIF(SUM(s.revenue), 0), 0) AS margin",
            p, tail="GROUP BY p.product_id, p.name, p.category ORDER BY revenue DESC LIMIT 12")
        kpis = [
            report_kpi("Revenue", revenue), report_kpi("Profit", profit),
            report_kpi("Units sold", totals["units"], "count"),
            report_kpi("Top category", categories[0]["category"], "text") if categories else report_kpi("Top category", "No data", "text")
        ]
        tables = [
            report_table("Category performance", categories, [
                ("category", "Category", "text"), ("products", "Products", "count"),
                ("units", "Units sold", "count"), ("revenue", "Revenue", "money"),
                ("expenses", "Expenses", "money"), ("profit", "Profit", "money"),
                ("margin", "Margin", "percent")
            ]),
            report_table("Top products", products, [
                ("name", "Product", "text"), ("category", "Category", "text"),
                ("units", "Units sold", "count"), ("revenue", "Revenue", "money"),
                ("expenses", "Expenses", "money"), ("profit", "Profit", "money"),
                ("margin", "Margin", "percent")
            ])
        ]
        title, description = "Products & Categories", "Compare category performance and the products contributing the most revenue."

    elif tab_id == 4:
        seasons = q(
            "s.season AS season, COALESCE(SUM(s.revenue), 0) AS revenue, "
            "COALESCE(SUM(s.profit), 0) AS profit, COALESCE(SUM(s.cost), 0) AS expenses, "
            "COUNT(DISTINCT s.sale_id) AS transactions, "
            "COALESCE(SUM(s.quantity), 0) AS units",
            p, tail="GROUP BY s.season ORDER BY revenue DESC")
        monthly = q(
            "s.month AS month, COALESCE(SUM(s.revenue), 0) AS revenue, "
            "COALESCE(SUM(s.profit), 0) AS profit",
            p, tail="GROUP BY s.month ORDER BY s.month")
        best_month = max(monthly, key=lambda row: row["revenue"], default={})
        kpis = [
            report_kpi("Revenue", revenue), report_kpi("Profit", profit),
            report_kpi("Top season", seasons[0]["season"], "text") if seasons else report_kpi("Top season", "No data", "text"),
            report_kpi("Peak month", best_month.get("month", 0), "month")
        ]
        tables = [
            report_table("Season performance", seasons, [
                ("season", "Season", "text"), ("revenue", "Revenue", "money"),
                ("expenses", "Expenses", "money"), ("profit", "Profit", "money"),
                ("transactions", "Transactions", "count"),
                ("units", "Units sold", "count")
            ]),
            report_table("Monthly performance", monthly, [
                ("month", "Month", "month"), ("revenue", "Revenue", "money"),
                ("profit", "Profit", "money")
            ])
        ]
        title, description = "Seasons & Time", "Explore monthly and seasonal changes in revenue and profit."

    elif tab_id == 5:
        limit = request.args.get("limit", 10, type=int)
        if limit not in (5, 10, 20, 50):
            limit = 10
        where, args = build_where(p)
        customer_from = query_from("", where) + " JOIN Customers c ON c.customer_id = s.customer_id"
        segments = query(
            "SELECT c.segment AS segment, COALESCE(SUM(s.revenue), 0) AS revenue, "
            "COUNT(DISTINCT c.customer_id) AS customers, COUNT(DISTINCT s.sale_id) AS orders "
            + customer_from + f" WHERE {where} GROUP BY c.segment ORDER BY revenue DESC",
            args)
        customers = query(
            "SELECT c.name AS name, c.segment AS segment, c.country AS country, "
            "COALESCE(SUM(s.revenue), 0) AS revenue, COUNT(DISTINCT s.sale_id) AS orders "
            + customer_from +
            f" WHERE {where} GROUP BY c.customer_id, c.name, c.segment, c.country "
            "ORDER BY revenue DESC LIMIT ?",
            args + [limit])
        customer_count = query(
            "SELECT COUNT(DISTINCT c.customer_id) AS customers " + customer_from +
            f" WHERE {where}", args)[0]["customers"]
        kpis = [
            report_kpi("Revenue", revenue), report_kpi("Profit", profit),
            report_kpi("Customers", customer_count, "count"),
            report_kpi("Revenue per customer", revenue / customer_count if customer_count else 0)
        ]
        tables = [
            report_table("Customer segments", segments, [
                ("segment", "Segment", "text"), ("revenue", "Revenue", "money"),
                ("customers", "Customers", "count"), ("orders", "Orders", "count")
            ]),
            report_table("Top customers", customers, [
                ("name", "Customer", "text"), ("segment", "Segment", "text"),
                ("country", "Country", "text"), ("revenue", "Revenue", "money"),
                ("orders", "Orders", "count")
            ])
        ]
        title, description = "Customers & Top N", f"Review customer segments and the top {limit} customers by revenue."

    else:
        extra_discount = request.args.get("extra_discount", 5, type=float)
        extra_discount = min(max(extra_discount if extra_discount is not None else 5, 0), 50)
        where, args = build_where(p)
        impact = (
            "CASE WHEN s.discount_pct < 100 THEN "
            "(s.revenue / ((100.0 - s.discount_pct) / 100.0)) * "
            "MIN(?, MAX(0.0, 100.0 - s.discount_pct)) / 100.0 ELSE 0 END"
        )
        scenario_from = query_from("", where)
        baseline = query(
            "SELECT COALESCE(SUM(s.revenue), 0) AS revenue, "
            "COALESCE(SUM(s.profit), 0) AS profit, "
            f"COALESCE(SUM({impact}), 0) AS discount_impact " + scenario_from +
            f" WHERE {where}",
            [extra_discount] + args)[0]
        current_revenue = baseline["revenue"]
        current_profit = baseline["profit"]
        impact_value = baseline["discount_impact"]
        scenario_revenue = current_revenue - impact_value
        scenario_profit = current_profit - impact_value
        category_where, category_args = build_where(p)
        category_impact = impact
        category_from = query_from("p.category", category_where)
        categories = query(
            "SELECT p.category AS category, COALESCE(SUM(s.revenue), 0) AS current_revenue, "
            "COALESCE(SUM(s.profit), 0) AS current_profit, "
            f"COALESCE(SUM({category_impact}), 0) AS discount_impact " + category_from +
            f" WHERE {category_where} GROUP BY p.category ORDER BY current_revenue DESC",
            [extra_discount] + category_args)
        for row in categories:
            row["scenario_revenue"] = row["current_revenue"] - row["discount_impact"]
            row["scenario_profit"] = row["current_profit"] - row["discount_impact"]
        kpis = [
            report_kpi("Current revenue", current_revenue),
            report_kpi("Scenario revenue", scenario_revenue),
            report_kpi("Current profit", current_profit),
            report_kpi("Scenario profit", scenario_profit)
        ]
        tables = [report_table("Scenario by category", categories, [
            ("category", "Category", "text"), ("current_revenue", "Current revenue", "money"),
            ("scenario_revenue", "Scenario revenue", "money"),
            ("current_profit", "Current profit", "money"),
            ("scenario_profit", "Scenario profit", "money")
        ])]
        title, description = "What-if Scenario", "Estimate the effect of applying an additional discount to current sales."
        assumption = "Estimate assumes sales volume and costs stay unchanged; the extra discount reduces revenue and profit."

    return jsonify(
        title=title, description=description, kpis=kpis, tables=tables,
        assumption=assumption, branch_comparison=branch_comparison)


# Dedicated tab APIs return chart-ready datasets that do not fit the generic
# report response; each applies the role's branch restriction and URL filters.
def get_db():
    con = sqlite3.connect(DB_PATH)
    con.row_factory = sqlite3.Row
    return con

def _build_where(args, skip=()):
    """Builds SQL WHERE clause from global filters + Branch Manager lock."""
    clauses, params = ["1=1"], []
    locked_branch = session.get("branch_id")
    branch_id = locked_branch or args.get("branch_id")
    if branch_id:
        clauses.append("s.branch_id = ?")
        params.append(int(branch_id))
    if args.get("year") and "year" not in skip:
        clauses.append("s.year = ?")
        params.append(int(args.get("year")))
    if args.get("season") and "season" not in skip:
        clauses.append("s.season = ?")
        params.append(args.get("season"))
    if args.get("country") and "country" not in skip:
        clauses.append("b.country = ?")
        params.append(args.get("country"))
    if args.get("category") and "category" not in skip:
        clauses.append("p.category = ?")
        params.append(args.get("category"))
    return " AND ".join(clauses), params


@app.route("/api/tab2/branches")
@need_login
@need_tab(2)
def api_tab2_branches():
    where, params = _build_where(request.args)
    con = get_db()
    # Aggregate branch totals first; the extra monthly and heatmap datasets
    # support time-series and branch comparison views in the client.
    by_branch = con.execute(f"""
        SELECT b.branch_id, b.name, b.country,
               ROUND(SUM(s.revenue), 2) AS revenue,
               ROUND(SUM(s.profit), 2) AS profit,
               ROUND(SUM(s.cost), 2) AS expenses,
               ROUND(SUM(s.profit) * 100.0 / NULLIF(SUM(s.revenue), 0), 2) AS profit_margin
        FROM Sales s
        JOIN Branches b ON b.branch_id = s.branch_id
        JOIN Products p ON p.product_id = s.product_id
        WHERE {where}
        GROUP BY b.branch_id ORDER BY revenue DESC
    """, params).fetchall()

    # 2. Monthly Sales (selected branch or all)
    monthly = con.execute(f"""
        SELECT substr(s.date, 1, 7) AS period,
               ROUND(SUM(s.revenue), 2) AS revenue,
               ROUND(SUM(s.profit), 2) AS profit,
               ROUND(SUM(s.cost), 2) AS expenses
        FROM Sales s
        JOIN Branches b ON b.branch_id = s.branch_id
        JOIN Products p ON p.product_id = s.product_id
        WHERE {where}
        GROUP BY period ORDER BY period
    """, params).fetchall()

    heatmap = con.execute(f"""
        SELECT b.name AS branch, s.month, ROUND(SUM(s.revenue), 2) AS revenue,
               ROUND(SUM(s.profit), 2) AS profit,
               ROUND(SUM(s.profit) * 100.0 / NULLIF(SUM(s.revenue), 0), 2) AS profit_margin
        FROM Sales s
        JOIN Branches b ON b.branch_id = s.branch_id
        JOIN Products p ON p.product_id = s.product_id
        WHERE {where}
        GROUP BY b.name, s.month
    """, params).fetchall()

    t_where, t_params = [], []
    target_year = request.args.get("year", type=int)
    if target_year is not None:
        t_where.append("substr(t.period, 1, 4) = ?")
        t_params.append(str(target_year))
    locked_branch = session.get("branch_id")
    b_id = locked_branch or request.args.get("branch_id", type=int)
    if b_id:
        t_where.append("t.branch_id = ?")
        t_params.append(b_id)
    if request.args.get("country"):
        t_where.append("b.country = ?")
        t_params.append(request.args["country"])
    if not t_where:
        t_where.append("1=1")
    actual_year_filter = " AND s.year = ?" if target_year is not None else ""
    actual_args = [target_year] if target_year is not None else []

    targets = con.execute(f"""
        SELECT b.branch_id, b.name, b.country,
               ROUND(SUM(t.target_revenue), 2) AS target,
               ROUND(COALESCE((
                   SELECT SUM(s.revenue) FROM Sales s
                   WHERE s.branch_id = b.branch_id {actual_year_filter}
               ), 0), 2) AS actual
        FROM Targets t
        JOIN Branches b ON b.branch_id = t.branch_id
        WHERE {" AND ".join(t_where)}
        GROUP BY b.branch_id ORDER BY actual DESC
    """, actual_args + t_params).fetchall()
    con.close()

    return jsonify({
        "by_branch": [dict(r) for r in by_branch],
        "monthly": [dict(r) for r in monthly],
        "heatmap": [dict(r) for r in heatmap],
        "targets": [dict(r) for r in targets],
    })


@app.route("/api/tab3/products")
@need_login
@need_tab(3)
def api_tab3_products():
    where, params = _build_where(request.args)
    con = get_db()
    # 1. Scatter/Bubble: Sales Volume vs Profit Margin (size = revenue)
    bubble = con.execute(f"""
        SELECT p.product_id, p.name, p.category,
               SUM(s.quantity) AS units,
               ROUND(SUM(s.revenue), 2) AS revenue,
               ROUND(SUM(s.cost), 2) AS expenses,
               ROUND(SUM(s.profit), 2) AS profit,
               ROUND(SUM(s.profit) * 100.0 / NULLIF(SUM(s.revenue), 0), 2) AS margin
        FROM Sales s
        JOIN Products p ON p.product_id = s.product_id
        JOIN Branches b ON b.branch_id = s.branch_id
        WHERE {where}
        GROUP BY p.product_id
    """, params).fetchall()

    # 2. Stacked bar: Revenue by Category per Season
    cat_season = con.execute(f"""
        SELECT s.season, p.category, ROUND(SUM(s.revenue), 2) AS revenue,
               ROUND(SUM(s.profit), 2) AS profit, ROUND(SUM(s.cost), 2) AS expenses
        FROM Sales s
        JOIN Products p ON p.product_id = s.product_id
        JOIN Branches b ON b.branch_id = s.branch_id
        WHERE {where}
        GROUP BY s.season, p.category
    """, params).fetchall()

    # 3. Bar: Profit by Category
    cat_profit = con.execute(f"""
        SELECT p.category, ROUND(SUM(s.profit), 2) AS profit,
               ROUND(SUM(s.revenue), 2) AS revenue, ROUND(SUM(s.cost), 2) AS expenses,
               ROUND(SUM(s.profit) * 100.0 / NULLIF(SUM(s.revenue), 0), 2) AS margin
        FROM Sales s
        JOIN Products p ON p.product_id = s.product_id
        JOIN Branches b ON b.branch_id = s.branch_id
        WHERE {where}
        GROUP BY p.category ORDER BY profit DESC
    """, params).fetchall()

    # 4. Product Contribution (Top 12 products)
    contrib = con.execute(f"""
        SELECT p.product_id, p.name, p.category, SUM(s.quantity) AS units,
               ROUND(SUM(s.revenue), 2) AS revenue, ROUND(SUM(s.cost), 2) AS expenses,
               ROUND(SUM(s.profit), 2) AS profit,
               ROUND(SUM(s.profit) * 100.0 / NULLIF(SUM(s.revenue), 0), 2) AS margin
        FROM Sales s
        JOIN Products p ON p.product_id = s.product_id
        JOIN Branches b ON b.branch_id = s.branch_id
        WHERE {where}
        GROUP BY p.product_id ORDER BY revenue DESC LIMIT 12
    """, params).fetchall()
    con.close()

    return jsonify({
        "bubble": [dict(r) for r in bubble],
        "cat_season": [dict(r) for r in cat_season],
        "cat_profit": [dict(r) for r in cat_profit],
        "contrib": [dict(r) for r in contrib],
    })


@app.route("/api/tab4/seasons")
@need_login
@need_tab(4)
def api_tab4_seasons():
    where, params = _build_where(request.args)
    all_years_where, all_years_params = _build_where(request.args, skip=("year",))
    con = get_db()
    # Leave year out of these queries for comparisons across all available years.
    yoy = con.execute(f"""
        SELECT s.year, s.month, ROUND(SUM(s.revenue), 2) AS revenue,
               ROUND(SUM(s.profit), 2) AS profit
        FROM Sales s
        JOIN Products p ON p.product_id = s.product_id
        JOIN Branches b ON b.branch_id = s.branch_id
        WHERE {all_years_where}
        GROUP BY s.year, s.month ORDER BY s.month, s.year
    """, all_years_params).fetchall()

    per_season = con.execute(f"""
        SELECT s.season, ROUND(SUM(s.revenue), 2) AS revenue,
               ROUND(SUM(s.profit), 2) AS profit, ROUND(SUM(s.cost), 2) AS expenses
        FROM Sales s
        JOIN Products p ON p.product_id = s.product_id
        JOIN Branches b ON b.branch_id = s.branch_id
        WHERE {where}
        GROUP BY s.season ORDER BY revenue DESC
    """, params).fetchall()

    per_year_season = con.execute(f"""
        SELECT s.year, s.season, ROUND(SUM(s.revenue), 2) AS revenue,
               ROUND(SUM(s.profit), 2) AS profit, ROUND(SUM(s.cost), 2) AS expenses
        FROM Sales s
        JOIN Products p ON p.product_id = s.product_id
        JOIN Branches b ON b.branch_id = s.branch_id
        WHERE {all_years_where}
        GROUP BY s.year, s.season ORDER BY s.year, s.season
    """, all_years_params).fetchall()

    best_cat = con.execute(f"""
        SELECT season, category, MAX(rev) AS revenue FROM (
            SELECT s.season, p.category, ROUND(SUM(s.revenue), 2) AS rev
            FROM Sales s
            JOIN Products p ON p.product_id = s.product_id
            JOIN Branches b ON b.branch_id = s.branch_id
            WHERE {where}
            GROUP BY s.season, p.category
        ) GROUP BY season ORDER BY revenue DESC
    """, params).fetchall()

    disc_impact = con.execute(f"""
        SELECT s.discount_pct, SUM(s.quantity) AS units, ROUND(AVG(s.profit), 2) AS avg_profit
        FROM Sales s
        JOIN Products p ON p.product_id = s.product_id
        JOIN Branches b ON b.branch_id = s.branch_id
        WHERE {where}
        GROUP BY s.discount_pct ORDER BY s.discount_pct
    """, params).fetchall()
    con.close()

    return jsonify({
        "yoy": [dict(r) for r in yoy],
        "per_season": [dict(r) for r in per_season],
        "per_year_season": [dict(r) for r in per_year_season],
        "best_cat": [dict(r) for r in best_cat],
        "disc_impact": [dict(r) for r in disc_impact],
    })


@app.route("/api/tab5/customers")
@need_login
@need_tab(5)
def api_tab5_customers():
    where, params = _build_where(request.args)
    top_n = request.args.get("top_n", 10, type=int)
    if top_n not in (5, 10, 20, 50):
        top_n = 10
    con = get_db()

    # 1. Top N Customers by Revenue
    top_customers = con.execute(f"""
        SELECT c.name, c.segment, c.country,
               ROUND(SUM(s.revenue), 2) AS revenue,
               COUNT(s.sale_id) AS orders
        FROM Sales s
        JOIN Customers c ON c.customer_id = s.customer_id
        JOIN Products p ON p.product_id = s.product_id
        JOIN Branches b ON b.branch_id = s.branch_id
        WHERE {where}
        GROUP BY c.customer_id
        ORDER BY revenue DESC LIMIT ?
    """, params + [top_n]).fetchall()

    # 2. Revenue by Customer Segment (Donut)
    segments = con.execute(f"""
        SELECT c.segment, ROUND(SUM(s.revenue), 2) AS revenue, COUNT(DISTINCT c.customer_id) AS customers
        FROM Sales s
        JOIN Customers c ON c.customer_id = s.customer_id
        JOIN Products p ON p.product_id = s.product_id
        JOIN Branches b ON b.branch_id = s.branch_id
        WHERE {where}
        GROUP BY c.segment ORDER BY revenue DESC
    """, params).fetchall()

    # 3. Customers & Revenue by Country
    by_country = con.execute(f"""
        SELECT c.country, COUNT(DISTINCT c.customer_id) AS customers, ROUND(SUM(s.revenue), 2) AS revenue
        FROM Sales s
        JOIN Customers c ON c.customer_id = s.customer_id
        JOIN Products p ON p.product_id = s.product_id
        JOIN Branches b ON b.branch_id = s.branch_id
        WHERE {where}
        GROUP BY c.country ORDER BY customers DESC
    """, params).fetchall()

    # 4. Scatter: Orders Count vs Total Spend (top 150 customers)
    scatter = con.execute(f"""
        SELECT c.name, c.segment, COUNT(s.sale_id) AS orders, ROUND(SUM(s.revenue), 2) AS spend
        FROM Sales s
        JOIN Customers c ON c.customer_id = s.customer_id
        JOIN Products p ON p.product_id = s.product_id
        JOIN Branches b ON b.branch_id = s.branch_id
        WHERE {where}
        GROUP BY c.customer_id
        ORDER BY spend DESC LIMIT 150
    """, params).fetchall()
    con.close()

    return jsonify({
        "top_customers": [dict(r) for r in top_customers],
        "segments": [dict(r) for r in segments],
        "by_country": [dict(r) for r in by_country],
        "scatter": [dict(r) for r in scatter],
    })


@app.route("/api/tab6/baseline")
@need_login
@need_tab(6)
def api_tab6_baseline():
    # Validate and cap user assumptions before applying them to filtered totals.
    where, params = _build_where(request.args)
    try:
        discount_pct = float(request.args.get("discount_pct", request.args.get("extra_discount", 0)))
        marketing_spend_pct = float(request.args.get("marketing_spend_pct", 0))
        volume_change_pct = float(request.args.get("volume_change_pct", 0))
    except (TypeError, ValueError):
        return jsonify(error="Scenario inputs must be valid numbers."), 400
    if not all(math.isfinite(value) for value in (discount_pct, marketing_spend_pct, volume_change_pct)):
        return jsonify(error="Scenario inputs must be finite numbers."), 400
    discount_pct = min(max(discount_pct, 0), 50)
    marketing_spend_pct = min(max(marketing_spend_pct, 0), 30)
    volume_change_pct = min(max(volume_change_pct, -50), 100)

    con = get_db()
    row = con.execute(f"""
        SELECT ROUND(COALESCE(SUM(s.revenue), 0), 2) AS revenue,
               ROUND(COALESCE(SUM(s.profit), 0), 2) AS profit,
               ROUND(COALESCE(SUM(s.cost), 0), 2) AS cost,
               COALESCE(SUM(s.quantity), 0) AS units,
               ROUND(COALESCE(AVG(s.discount_pct), 0), 2) AS avg_discount
        FROM Sales s
        JOIN Products p ON p.product_id = s.product_id
        JOIN Branches b ON b.branch_id = s.branch_id
        WHERE {where}
    """, params).fetchone()
    con.close()
    baseline = dict(row)
    revenue = baseline["revenue"]
    profit = baseline["profit"]
    cost = baseline["cost"]
    # Apply assumptions to the filtered baseline, then split profit changes into
    # bridge steps for the frontend waterfall chart.
    volume_factor = 1 + volume_change_pct / 100
    discount_factor = 1 - discount_pct / 100
    simulated_revenue = revenue * volume_factor * discount_factor
    simulated_marketing = simulated_revenue * marketing_spend_pct / 100
    simulated_expenses = cost * volume_factor + simulated_marketing
    simulated_profit = simulated_revenue - simulated_expenses
    current_margin = profit * 100 / revenue if revenue else 0
    simulated_margin = simulated_profit * 100 / simulated_revenue if simulated_revenue else 0
    volume_impact = profit * (volume_factor - 1)
    discount_impact = revenue * volume_factor * discount_pct / 100
    profit_bridge = [
        {"label": "Current profit", "value": round(profit, 2), "kind": "total"},
        {"label": "Volume change", "value": round(volume_impact, 2), "kind": "change"},
        {"label": "Discount impact", "value": round(-discount_impact, 2), "kind": "change"},
        {"label": "Marketing spend", "value": round(-simulated_marketing, 2), "kind": "change"},
        {"label": "Simulated profit", "value": round(simulated_profit, 2), "kind": "total"},
    ]
    return jsonify(
        **baseline,
        discount_pct=discount_pct,
        marketing_spend_pct=marketing_spend_pct,
        volume_change_pct=volume_change_pct,
        simulation={
            "revenue": round(simulated_revenue, 2),
            "profit": round(simulated_profit, 2),
            "expenses": round(simulated_expenses, 2),
            "units": round(baseline["units"] * volume_factor, 2),
            "profit_margin": round(simulated_margin, 2),
            "marketing_expense": round(simulated_marketing, 2),
        },
        charts={
            "revenue": [
                {"label": "Current", "value": revenue},
                {"label": "Simulated", "value": round(simulated_revenue, 2)},
            ],
            "profit": [
                {"label": "Current", "value": profit},
                {"label": "Simulated", "value": round(simulated_profit, 2)},
            ],
            "profit_bridge": profit_bridge,
            "margin_gauge": {
                "current": round(current_margin, 2),
                "simulated": round(simulated_margin, 2),
            },
        })

if __name__ == "__main__":
    app.run(debug=True)
