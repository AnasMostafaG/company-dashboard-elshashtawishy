"""
DSAI 203 - Electronics Company dashboard dataset generator
Generates a reproducible SQLite DB, Excel workbook, and CSVs in generated_data/.
Run from the project folder: py "creat database.py"
Relationship rule:  revenue = qty * unit_price * (1 - discount_pct/100)
                    cost    = qty * unit_cost
                    profit  = revenue - cost
"""
import os, sqlite3
import numpy as np
import pandas as pd

SEED = 203
PROJECT_DIR = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(PROJECT_DIR, "generated_data")
os.makedirs(OUT, exist_ok=True)
rng = np.random.default_rng(SEED)

# ---------------------------------------------------------------- Branches
branches = pd.DataFrame([
    (1, "Cairo Flagship",   "Egypt",          "MENA"),
    (2, "Riyadh Central",   "Saudi Arabia",   "MENA"),
    (3, "Dubai Mall",       "UAE",            "MENA"),
    (4, "Kuwait City",      "Kuwait",         "MENA"),
    (5, "Doha West Bay",    "Qatar",          "MENA"),
    (6, "Amman Downtown",   "Jordan",         "MENA"),
    (7, "London Oxford St", "United Kingdom", "Europe"),
    (8, "Berlin Mitte",     "Germany",        "Europe"),
], columns=["branch_id", "name", "country", "region"])
branch_weight = np.array([1.5, 1.3, 1.2, 0.7, 0.6, 0.5, 0.9, 0.8])
# Targets are based on varied achievement goals; inverted ratios create
# branch-level results from roughly 68% through 122% before monthly variation.
branch_target_achievement = np.array([.68, .78, .89, .96, 1.04, 1.11, 1.17, 1.22])
branch_target_ratio = 0.983 / branch_target_achievement

# ---------------------------------------------------------------- Products (prices in EGP)
cat_cost_ratio = {"Smartphones": .89, "Laptops": .78, "Tablets": .76, "TVs": .89,
                  "Audio": .60, "Wearables": .66, "Accessories": .60, "Home Appliances": .70}
prod_raw = [
    ("Voltix Phone Lite", "Smartphones", 12000), ("Voltix Phone S", "Smartphones", 28000),
    ("Voltix Phone Pro", "Smartphones", 45000), ("Voltix Phone Ultra", "Smartphones", 60000),
    ("Voltix Book 14", "Laptops", 32000), ("Voltix Book 15 Pro", "Laptops", 48000),
    ("Voltix Ultrabook Air 13", "Laptops", 55000), ("Voltix Gaming G7", "Laptops", 70000),
    ("Voltix Kids Tab", "Tablets", 7000), ("Voltix Tab 10", "Tablets", 14000), ("Voltix Tab Pro 12", "Tablets", 30000),
    ("Voltix TV 43in LED", "TVs", 16000), ("Voltix TV 55in 4K", "TVs", 28000),
    ("Voltix TV 65in OLED", "TVs", 65000), ("Voltix TV 75in QLED", "TVs", 80000),
    ("Wireless Earbuds", "Audio", 3500), ("Bluetooth Speaker", "Audio", 4000),
    ("Over-Ear Headphones", "Audio", 6500), ("Soundbar 2.1", "Audio", 9000),
    ("Fitness Band", "Wearables", 2500), ("Smartwatch S2", "Wearables", 8000), ("Smartwatch Pro", "Wearables", 15000),
    ("USB-C Cable", "Accessories", 250), ("Phone Case", "Accessories", 350), ("Wireless Mouse", "Accessories", 600),
    ("Fast Charger 65W", "Accessories", 900), ("Laptop Bag", "Accessories", 1100), ("Power Bank 20000mAh", "Accessories", 1200),
    ("Air Fryer", "Home Appliances", 4500), ("Coffee Machine", "Home Appliances", 6000),
    ("Microwave Oven", "Home Appliances", 7000), ("Air Purifier", "Home Appliances", 8500),
    ("Robot Vacuum", "Home Appliances", 14000),
]
products = pd.DataFrame(prod_raw, columns=["name", "category", "unit_price"])
products.insert(0, "product_id", range(1, len(products) + 1))
products["unit_cost"] = (products.unit_price * products.category.map(cat_cost_ratio)
                         * rng.uniform(0.99, 1.01, len(products))).round(2)
products["_pop"] = 1 / np.sqrt(products.unit_price) * rng.uniform(0.7, 1.3, len(products))

# ---------------------------------------------------------------- Employees
first = ["Ahmed", "Mohamed", "Omar", "Youssef", "Khaled", "Sara", "Nour", "Mona", "Laila", "Hassan",
         "Ali", "Mariam", "Tarek", "Hana", "Karim", "Dina", "Ziad", "Salma", "Fady", "Rana"]
last = ["Hassan", "Ibrahim", "Mostafa", "Salem", "Nabil", "Farouk", "Adel", "Saad", "Mahmoud", "Rashid",
        "Khalil", "Gamal", "Samir", "Fouad", "Zaki"]
emp = []
for b in branches.branch_id:
    for _ in range(8):
        emp.append((len(emp) + 1, b, f"{rng.choice(first)} {rng.choice(last)}"))
employees = pd.DataFrame(emp, columns=["employee_id", "branch_id", "name"])

# ---------------------------------------------------------------- Customers
N_CUST = 5000
home = rng.choice(branches.branch_id, N_CUST, p=branch_weight / branch_weight.sum())
customers = pd.DataFrame({
    "customer_id": np.arange(1, N_CUST + 1),
    "name": [f"{rng.choice(first)} {rng.choice(last)}" for _ in range(N_CUST)],
    "segment": rng.choice(["Individual", "Business", "Student"], N_CUST, p=[.65, .20, .15]),
    "home_branch": home,
})
customers["country"] = customers.home_branch.map(branches.set_index("branch_id").country)
customers["_w"] = rng.pareto(1.5, N_CUST) + 1

# ---------------------------------------------------------------- Sales rows (2019 to today)
today = pd.Timestamp.today().normalize()
months = pd.period_range("2019-01", today.strftime("%Y-%m"), freq="M")
month_factor = {
    1: .85, 2: .62, 3: .95, 4: .95, 5: .90, 6: .95,
    7: .95, 8: 1.05, 9: .65, 10: 1.0, 11: 1.6, 12: 1.4
}
parts = []
for i, p in enumerate(months):
    growth = 1 + 0.012 * i
    covid_shock = .49 if p.year == 2020 and p.month in (4, 5, 6, 7, 8, 9) else 1.0
    recovery = {2021: 1.08, 2022: 1.12}.get(p.year, 1.0)
    for b in range(8):
        n = int(520 * branch_weight[b] * month_factor[p.month] * growth
                * covid_shock * recovery * rng.normal(1, 0.04))
        day = rng.integers(0, p.days_in_month, n)
        parts.append(pd.DataFrame({
            "date": pd.Timestamp(p.year, p.month, 1) + pd.to_timedelta(day, unit="D"),
            "branch_id": b + 1}))
df = pd.concat(parts, ignore_index=True)
df = df[df.date <= today].sort_values("date", kind="stable").reset_index(drop=True)

# ---------------------------------------------------------------- Seasons (date-based)
ramadan = [
    ("2019-05-06", "2019-06-07"),
    ("2020-04-24", "2020-05-26"),
    ("2021-04-13", "2021-05-15"),
    ("2022-04-02", "2022-05-04"),
    ("2023-03-23", "2023-04-24"),
    ("2024-03-11", "2024-04-12"),
    ("2025-03-01", "2025-04-02"),
    ("2026-02-18", "2026-03-22"),
]
md = df.date.dt.month * 100 + df.date.dt.day
season = pd.Series("Regular", index=df.index)
season[(md >= 601) & (md <= 814)] = "Summer"
season[(md >= 815) & (md <= 915)] = "Back-to-School"
season[(md >= 916) & (md <= 1031)] = "New Product Launch"
for a, b in ramadan:
    season[(df.date >= a) & (df.date <= b)] = "Ramadan & Eid"
season[md >= 1115] = "Holiday / Black Friday"
df["season"] = season

# ---------------------------------------------------------------- Category mix per season
cats = ["Smartphones", "Laptops", "Tablets", "TVs", "Audio", "Wearables", "Accessories", "Home Appliances"]
base = np.array([.16, .08, .05, .07, .13, .09, .30, .12])
mult = {
    "Regular": {},
    "Holiday / Black Friday": {"Smartphones": 1.6, "Laptops": 1.4, "Tablets": 1.4, "TVs": 2.0, "Audio": 1.7,
                               "Wearables": 1.5, "Accessories": 1.3, "Home Appliances": 1.5},
    "Ramadan & Eid": {"TVs": 2.0, "Home Appliances": 2.0, "Smartphones": 1.1, "Audio": 1.1},
    "Back-to-School": {"Laptops": 2.2, "Tablets": 2.0, "Accessories": 1.3},
    "Summer": {"Audio": 1.6, "Wearables": 1.6, "Accessories": 1.5},
    "New Product Launch": {"Smartphones": 2.0},
}
df["category"] = ""
for s, idx in df.groupby("season").groups.items():
    w = base * np.array([mult[s].get(c, 1.0) for c in cats])
    df.loc[idx, "category"] = rng.choice(cats, len(idx), p=w / w.sum())

df["product_id"] = 0
for c, idx in df.groupby("category").groups.items():
    pr = products[products.category == c]
    df.loc[idx, "product_id"] = rng.choice(pr.product_id.values, len(idx), p=(pr._pop / pr._pop.sum()).values)

# ---------------------------------------------------------------- Customers / employees per row
df["customer_id"] = 0
all_w = (customers._w / customers._w.sum()).values
for b in branches.branch_id:
    idx = df.index[df.branch_id == b]
    pool = customers[customers.home_branch == b]
    local = rng.choice(pool.customer_id.values, len(idx), p=(pool._w / pool._w.sum()).values)
    anyc = rng.choice(customers.customer_id.values, len(idx), p=all_w)
    df.loc[idx, "customer_id"] = np.where(rng.random(len(idx)) < 0.92, local, anyc)
    e = employees[employees.branch_id == b].employee_id.values
    df.loc[idx, "employee_id"] = rng.choice(e, len(idx))
df["employee_id"] = df.employee_id.astype(int)

# ---------------------------------------------------------------- Discount + quantity
disc_opts = {
    "Regular": ([0, 0, 0, 5, 10], None),
    "Summer": ([0, 0, 5, 10, 15], None),
    "New Product Launch": ([0, 0, 0, 5], None),
    "Back-to-School": ([0, 5, 10, 15], None),
    "Ramadan & Eid": ([5, 10, 15, 20], None),
    "Holiday / Black Friday": ([15, 20, 25, 30], [.20, .35, .30, .15]),
}
df["discount_pct"] = 0
for s, idx in df.groupby("season").groups.items():
    opts, p = disc_opts[s]
    df.loc[idx, "discount_pct"] = rng.choice(opts, len(idx), p=p)
    if s == "Holiday / Black Friday":
        loss_leaders = idx[df.loc[idx, "category"].isin(["Smartphones", "TVs"]).to_numpy()]
        df.loc[loss_leaders, "discount_pct"] = rng.choice(
            [16, 18, 20, 22], len(loss_leaders), p=[.20, .30, .30, .20])

geo = {"Accessories": (.45, 6), "Audio": (.65, 3), "Wearables": (.75, 3), "Smartphones": (.85, 3),
       "Laptops": (.88, 2), "Tablets": (.85, 3), "TVs": (.92, 2), "Home Appliances": (.85, 2)}
qty = np.ones(len(df), dtype=int)
for c, (p, mx) in geo.items():
    m = (df.category == c).values
    qty[m] = np.minimum(rng.geometric(p, m.sum()), mx)
seg = df.customer_id.map(customers.set_index("customer_id").segment)
biz = (seg == "Business").values
qty[biz] = qty[biz] * rng.integers(1, 4, biz.sum())
bump = (df.discount_pct.values >= 15) & (rng.random(len(df)) < 0.35)
qty = qty + bump
# Ramadan and Black Friday lift order quantities; occasional campaign orders
# become strong, intentional outliers rather than uniformly smooth sales.
season_volume = df.season.map({
    "Regular": 1.0, "Summer": 1.05, "Back-to-School": 1.1,
    "New Product Launch": 1.05, "Ramadan & Eid": 1.35,
    "Holiday / Black Friday": 1.55
}).to_numpy()
qty = np.maximum(1, np.rint(qty * season_volume)).astype(int)

# During lockdowns, fewer transactions overall but higher unit demand for
# laptops, tablets, and home appliances.
covid_period = df.date.dt.year.eq(2020) & df.date.dt.month.between(4, 9)
covid_surge = covid_period & df.category.isin(["Laptops", "Tablets", "Home Appliances"])
qty[covid_surge.to_numpy()] = np.ceil(qty[covid_surge.to_numpy()] * 1.5).astype(int)
outlier_mask = (df.season.eq("Holiday / Black Friday") & (rng.random(len(df)) < 0.015)).to_numpy()
qty[outlier_mask] *= rng.integers(3, 7, int(outlier_mask.sum()))
df["quantity"] = qty

# ---------------------------------------------------------------- Money columns
pr = products.set_index("product_id")
df["unit_price"] = df.product_id.map(pr.unit_price)
df["revenue"] = (df.quantity * df.unit_price * (1 - df.discount_pct / 100)).round(2)
df["cost"] = (df.quantity * df.product_id.map(pr.unit_cost)).round(2)
df["profit"] = (df.revenue - df.cost).round(2)
df["year"] = df.date.dt.year
df["month"] = df.date.dt.month
df["sale_id"] = np.arange(1, len(df) + 1)
sales = df[["sale_id", "date", "year", "month", "season", "branch_id", "product_id", "customer_id",
            "employee_id", "quantity", "discount_pct", "revenue", "cost", "profit"]].copy()
sales["date"] = sales.date.dt.strftime("%Y-%m-%d")

# ---------------------------------------------------------------- Targets (branch x month)
act = df.assign(period=df.date.dt.strftime("%Y-%m")).groupby(["branch_id", "period"]).revenue.sum().reset_index()
act["target_revenue"] = (act.revenue * branch_target_ratio[act.branch_id - 1]
                         * rng.normal(1, 0.01, len(act)) / 1000).round() * 1000
targets = act[["branch_id", "period", "target_revenue"]]

# ---------------------------------------------------------------- Roles / Users
roles = pd.DataFrame([
    (1, "CEO", "Company-wide", "1,2,3,4,5,6"),
    (2, "Branch Manager", "Single branch", "1,2,3,4,5"),
    (3, "Product Manager", "All branches", "1,3,4,5"),
    (4, "Marketing / Sales Manager", "All branches", "1,3,4,5,6"),
    (5, "Finance Manager", "Company-wide", "1,3,6"),
], columns=["role_id", "role_name", "data_scope", "allowed_tabs"])
users = [(1, "ceo", 1, None)]
for b in branches.itertuples():
    users.append((len(users) + 1, f"branch_mgr_{b.name.split()[0].lower()}", 2, b.branch_id))
for uname, rid in [("product_mgr", 3), ("marketing_mgr", 4), ("finance_mgr", 5)]:
    users.append((len(users) + 1, uname, rid, None))
users = pd.DataFrame(users, columns=["user_id", "username", "role_id", "branch_id"])

customers_out = customers[["customer_id", "name", "segment", "country"]]
products_out = products[["product_id", "name", "category", "unit_price", "unit_cost"]]

tables = {"Branches": branches, "Products": products_out, "Customers": customers_out, "Sales": sales,
          "Employees": employees, "Targets": targets, "Roles": roles, "Users": users}

# ---------------------------------------------------------------- SQLite
db = os.path.join(OUT, "electronics.db")
if os.path.exists(db):
    os.remove(db)
con = sqlite3.connect(db)
con.executescript("""
PRAGMA foreign_keys = ON;
CREATE TABLE Branches (branch_id INTEGER PRIMARY KEY, name TEXT, country TEXT, region TEXT);
CREATE TABLE Products (product_id INTEGER PRIMARY KEY, name TEXT, category TEXT, unit_price REAL, unit_cost REAL);
CREATE TABLE Customers (customer_id INTEGER PRIMARY KEY, name TEXT, segment TEXT, country TEXT);
CREATE TABLE Employees (employee_id INTEGER PRIMARY KEY, branch_id INTEGER REFERENCES Branches, name TEXT);
CREATE TABLE Sales (sale_id INTEGER PRIMARY KEY, date TEXT, year INTEGER, month INTEGER, season TEXT,
  branch_id INTEGER REFERENCES Branches, product_id INTEGER REFERENCES Products,
  customer_id INTEGER REFERENCES Customers, employee_id INTEGER REFERENCES Employees,
  quantity INTEGER, discount_pct REAL, revenue REAL, cost REAL, profit REAL);
CREATE TABLE Targets (branch_id INTEGER REFERENCES Branches, period TEXT, target_revenue REAL,
  PRIMARY KEY (branch_id, period));
CREATE TABLE Roles (role_id INTEGER PRIMARY KEY, role_name TEXT, data_scope TEXT, allowed_tabs TEXT);
CREATE TABLE Users (user_id INTEGER PRIMARY KEY, username TEXT, role_id INTEGER REFERENCES Roles,
  branch_id INTEGER REFERENCES Branches);
""")
for name in ["Branches", "Products", "Customers", "Employees", "Sales", "Targets", "Roles", "Users"]:
    tables[name].to_sql(name, con, if_exists="append", index=False, chunksize=20000)
con.executescript("""
CREATE INDEX idx_sales_date ON Sales(date);
CREATE INDEX idx_sales_branch ON Sales(branch_id);
CREATE INDEX idx_sales_product ON Sales(product_id);
CREATE INDEX idx_sales_customer ON Sales(customer_id);
CREATE INDEX idx_sales_season ON Sales(season, year);
""")
con.commit()
con.close()

# ---------------------------------------------------------------- Excel + CSV
xl = os.path.join(OUT, "electronics.xlsx")
try:
    import xlsxwriter  # noqa
    engine = "xlsxwriter"
except ImportError:
    engine = "openpyxl"
with pd.ExcelWriter(xl, engine=engine) as w:
    readme = pd.DataFrame({"Sheet": list(tables), "Rows": [len(t) for t in tables.values()]})
    readme.to_excel(w, sheet_name="README", index=False)
    for name, t in tables.items():
        t.to_excel(w, sheet_name=name, index=False)
    if engine == "xlsxwriter":
        hdr = w.book.add_format({"bold": True, "font_name": "Arial", "bg_color": "#4B0082", "font_color": "#FFFFFF"})
        for name, t in {"README": readme, **tables}.items():
            ws = w.sheets[name]
            for j, col in enumerate(t.columns):
                ws.write(0, j, col, hdr)
                ws.set_column(j, j, 16)
            ws.freeze_panes(1, 0)

csv_dir = os.path.join(OUT, "csv")
os.makedirs(csv_dir, exist_ok=True)
for name, t in tables.items():
    t.to_csv(os.path.join(csv_dir, f"{name}.csv"), index=False)

print({k: len(v) for k, v in tables.items()})
print(f"Generated files: {OUT}")
