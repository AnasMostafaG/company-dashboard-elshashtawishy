"""
DSAI 203 - Electronics Dashboard | Flask server
Run:  python server.py   then open http://127.0.0.1:5000
Needs electronics.db in the same folder (made by creat_database.py).

Design rule (same idea as select_rows() in the Dash course capstone):
ONE filter builder (build_where) feeds every chart and KPI, so all numbers stay consistent.
"""
import os
import sqlite3
from functools import wraps
from flask import Flask, jsonify, redirect, render_template, request, session, url_for

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DB_PATH = os.path.join(BASE_DIR, "electronics.db")

app = Flask(__name__)
app.secret_key = "dsai203-dev-secret"  # fine for a course project

TAB_NAMES = {1: "Executive Overview", 2: "Sales & Branches", 3: "Products & Categories",
             4: "Seasons & Time", 5: "Customers & Top N", 6: "What-if Scenario"}
SEASONS = ["Regular", "Summer", "Back-to-School", "New Product Launch", "Ramadan & Eid", "Holiday / Black Friday"]
BRANCH_ROLE = "Branch Manager"


def query(sql, args=()):
    """Run a SELECT on SQLite and return a list of dicts."""
    con = sqlite3.connect(DB_PATH)
    con.row_factory = sqlite3.Row
    try:
        return [dict(r) for r in con.execute(sql, args).fetchall()]
    finally:
        con.close()


def db_error():
    return jsonify(error="Database not found. Run creat_database.py first so electronics.db exists."), 500


def need_login(f):
    @wraps(f)
    def wrap(*a, **k):
        if "role_id" not in session:
            return jsonify(error="Please choose a role first."), 401
        if not os.path.exists(DB_PATH):
            return db_error()
        return f(*a, **k)
    return wrap


# ------------------------------------------------------------------ pages
@app.route("/")
def login_page():
    return render_template("login.html")


@app.route("/dashboard")
def dashboard():
    if "role_id" not in session:
        return redirect(url_for("login_page"))
    tabs = [TAB_NAMES[int(t)] for t in session["allowed_tabs"].split(",") if t]
    return render_template("dashboard.html", s=session, tabs=tabs)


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
    c, a = ["s.year = ?"], [p["year"]]
    if p["branch"]:
        c.append("s.branch_id = ?"); a.append(p["branch"])
    if p["season"] != "All" and "season" not in skip:
        c.append("s.season = ?"); a.append(p["season"])
    if p["country"] and "country" not in skip:
        c.append("b.country = ?"); a.append(p["country"])
    if p["category"] and "category" not in skip:
        c.append("p.category = ?"); a.append(p["category"])
    return " AND ".join(c), a


def q(select, p, skip=(), tail=""):
    w, a = build_where(p, skip)
    return query(f"SELECT {select} {BASE} WHERE {w} {tail}", a)


@app.route("/api/meta")
@need_login
def api_meta():
    years = [r["year"] for r in query("SELECT DISTINCT year FROM Sales ORDER BY year DESC")]
    return jsonify(years=years, seasons=SEASONS, isBranch=bool(session.get("branch_id")),
                   branch=session.get("branch_name"))


@app.route("/api/overview")
@need_login
def api_overview():
    p = read_params()
    money = "SUM(s.revenue) AS revenue, SUM(s.profit) AS profit"

    # KPIs: selected period vs the same period last year (fair for a partial current year)
    cur = q(money, p)[0]
    last = query("SELECT MAX(date) AS d FROM Sales WHERE year = ?", (p["year"],))[0]["d"]
    md = last[5:] if last else "12-31"
    w, a = build_where(dict(p, year=p["year"] - 1))
    prev = query(f"SELECT {money} {BASE} WHERE {w} AND substr(s.date, 6) <= ?", a + [md])[0]

    # Target: targets exist per branch + month, so season/category filters don't apply here
    tw, ta = ["substr(t.period, 1, 4) = ?"], [str(p["year"])]
    if p["branch"]:
        tw.append("t.branch_id = ?"); ta.append(p["branch"])
    if p["country"]:
        tw.append("b.country = ?"); ta.append(p["country"])
    target = query("SELECT SUM(t.target_revenue) AS v FROM Targets t JOIN Branches b "
                   "ON b.branch_id = t.branch_id WHERE " + " AND ".join(tw), ta)[0]["v"] or 0
    actual = q("SUM(s.revenue) AS v", p, skip=("season", "category"))[0]["v"] or 0

    monthly = q("s.month AS m, " + money, p, tail="GROUP BY s.month ORDER BY s.month")
    if p["branch"]:   # one branch -> rank its products
        by2 = q("p.name AS name, " + money, p, tail="GROUP BY p.product_id ORDER BY revenue DESC LIMIT 8")
    else:             # company -> rank countries
        by2 = q("b.country AS name, " + money, p, skip=("country",), tail="GROUP BY b.country ORDER BY revenue DESC")
    by4 = q("p.category AS name, " + money, p, skip=("category",), tail="GROUP BY p.category ORDER BY revenue DESC")

    return jsonify(
        kpi={"revenue": cur["revenue"] or 0, "profit": cur["profit"] or 0,
             "prev_revenue": prev["revenue"] or 0, "prev_profit": prev["profit"] or 0},
        target={"actual": actual, "target": target},
        monthly=monthly, by2=by2, by4=by4, filters=p)


if __name__ == "__main__":
    app.run(debug=True)
