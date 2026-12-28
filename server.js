require("dotenv").config();
const express = require("express");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const Database = require("better-sqlite3");

const app = express();
const PORT = process.env.PORT || 3000;
const DATA_DIR = path.join(__dirname, "data");
const DB_FILE = path.join(DATA_DIR, "scans.json");
const GOALS_FILE = path.join(DATA_DIR, "goals.json");
const FOOD_FILE = path.join(DATA_DIR, "foods.json");
const USDA_FOOD_FILE = path.join(DATA_DIR, "usda-foods.json");
const USDA_BRANDED_FILE = path.join(DATA_DIR, "usda-branded-foods.json");
const FOOD_CACHE_FILE = path.join(DATA_DIR, "food-cache.json");
const USERS_FILE = path.join(DATA_DIR, "users.json");
const SESSIONS_FILE = path.join(DATA_DIR, "sessions.json");
const ACCOUNT_DB_FILE = path.join(DATA_DIR, "nutriscan.db");
fs.mkdirSync(DATA_DIR, { recursive: true });
if (!fs.existsSync(DB_FILE)) fs.writeFileSync(DB_FILE, "[]");
if (!fs.existsSync(GOALS_FILE)) fs.writeFileSync(GOALS_FILE, JSON.stringify({ calories: 2000, protein: 120 }));
if (!fs.existsSync(FOOD_CACHE_FILE)) fs.writeFileSync(FOOD_CACHE_FILE, "[]");
if (!fs.existsSync(USERS_FILE)) fs.writeFileSync(USERS_FILE, "[]");
if (!fs.existsSync(SESSIONS_FILE)) fs.writeFileSync(SESSIONS_FILE, "[]");

const accountDb = new Database(ACCOUNT_DB_FILE);
accountDb.pragma("journal_mode = WAL");
accountDb.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    reset_otp_hash TEXT,
    reset_otp_expires_at TEXT,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );
`);

const accountStatements = {
  findByEmail: accountDb.prepare("SELECT * FROM users WHERE email = ?"),
  findById: accountDb.prepare("SELECT * FROM users WHERE id = ?"),
  insertUser: accountDb.prepare("INSERT INTO users (id, name, email, password_hash, created_at) VALUES (?, ?, ?, ?, ?)"),
  setResetOtp: accountDb.prepare("UPDATE users SET reset_otp_hash = ?, reset_otp_expires_at = ? WHERE email = ?"),
  setPassword: accountDb.prepare("UPDATE users SET password_hash = ?, reset_otp_hash = NULL, reset_otp_expires_at = NULL WHERE email = ?"),
  insertSession: accountDb.prepare("INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)"),
  findSession: accountDb.prepare("SELECT * FROM sessions WHERE token = ? AND expires_at > ?"),
  deleteSession: accountDb.prepare("DELETE FROM sessions WHERE token = ?"),
  deleteExpiredSessions: accountDb.prepare("DELETE FROM sessions WHERE expires_at <= ?")
};

function migrateLegacyAccounts() {
  const legacyUsers = readJson(USERS_FILE, []);
  const insert = accountDb.transaction(rows => {
    for (const user of rows) {
      if (!user?.email || accountStatements.findByEmail.get(user.email)) continue;
      accountStatements.insertUser.run(
        user.id || crypto.randomUUID(),
        cleanText(user.name, 80),
        cleanText(user.email, 120).toLocaleLowerCase(),
        user.passwordHash || "",
        user.createdAt || new Date().toISOString()
      );
      if (user.resetOtpHash) accountStatements.setResetOtp.run(user.resetOtpHash, user.resetOtpExpiresAt || null, user.email);
    }
  });
  insert(legacyUsers);
}

app.use(express.json({ limit: "12mb" }));
app.use("/vendor/html5-qrcode", express.static(path.join(__dirname, "node_modules", "html5-qrcode")));
app.use(express.static(path.join(__dirname, "public")));

function readScans() {
  try { return JSON.parse(fs.readFileSync(DB_FILE, "utf8")); }
  catch { return []; }
}
function writeScans(rows) {
  fs.writeFileSync(DB_FILE, JSON.stringify(rows, null, 2));
}
function cleanText(v, max = 120) {
  return String(v || "").trim().slice(0, max);
}

function readJson(file, fallback) {
  try {
    const value = JSON.parse(fs.readFileSync(file, "utf8"));
    return Array.isArray(fallback) ? (Array.isArray(value) ? value : fallback) : (value && typeof value === "object" ? value : fallback);
  } catch { return fallback; }
}
function writeJson(file, value) {
  fs.writeFileSync(file, JSON.stringify(value, null, 2));
}
function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, 64, (error, derivedKey) => {
      if (error) reject(error);
      else resolve(`scrypt$${salt}$${derivedKey.toString("hex")}`);
    });
  });
}
function verifyPassword(password, stored) {
  const [method, salt, key] = String(stored || "").split("$");
  if (method !== "scrypt" || !salt || !key) return Promise.resolve(false);
  return new Promise(resolve => {
    crypto.scrypt(password, salt, 64, (error, derivedKey) =>
      resolve(!error && crypto.timingSafeEqual(Buffer.from(key, "hex"), derivedKey))
    );
  });
}
function parseCookies(header = "") {
  return Object.fromEntries(header.split(";").map(part => {
    const separator = part.indexOf("=");
    return separator < 0 ? ["", ""] : [part.slice(0, separator).trim(), decodeURIComponent(part.slice(separator + 1).trim())];
  }).filter(([key]) => key));
}
function sessionUser(req) {
  const token = parseCookies(req.headers.cookie).nutriscan_session;
  if (!token) return null;
  const session = accountStatements.findSession.get(token, new Date().toISOString());
  if (!session) return null;
  const user = accountStatements.findById.get(session.user_id);
  return user ? { id: user.id, name: user.name, email: user.email, createdAt: user.created_at } : null;
}
function setSession(res, userId) {
  const token = crypto.randomBytes(32).toString("hex");
  accountStatements.deleteExpiredSessions.run(new Date().toISOString());
  accountStatements.insertSession.run(token, userId, new Date(Date.now() + 30 * 86400000).toISOString());
  res.setHeader("Set-Cookie", `nutriscan_session=${token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${30 * 86400}`);
}
function clearSession(req, res) {
  const token = parseCookies(req.headers.cookie).nutriscan_session;
  if (token) accountStatements.deleteSession.run(token);
  res.setHeader("Set-Cookie", "nutriscan_session=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0");
}
function validEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value || "").trim());
}
migrateLegacyAccounts();

app.post("/api/auth/register", async (req, res) => {
  const name = cleanText(req.body?.name, 80);
  const email = cleanText(req.body?.email, 120).toLocaleLowerCase();
  const password = String(req.body?.password || "");
  if (!name || !validEmail(email) || password.length < 8)
    return res.status(400).json({ error: "Enter your name, a valid email and a password of at least 8 characters." });
  if (accountStatements.findByEmail.get(email))
    return res.status(409).json({ error: "An account with this email already exists." });
  const id = crypto.randomUUID ? crypto.randomUUID() : crypto.randomBytes(16).toString("hex");
  const createdAt = new Date().toISOString();
  accountStatements.insertUser.run(id, name, email, await hashPassword(password), createdAt);
  setSession(res, id);
  res.status(201).json({ user: { id, name, email, createdAt } });
});

app.post("/api/auth/login", async (req, res) => {
  const email = cleanText(req.body?.email, 120).toLocaleLowerCase();
  const password = String(req.body?.password || "");
  const user = accountStatements.findByEmail.get(email);
  if (!user || !(await verifyPassword(password, user.password_hash)))
    return res.status(401).json({ error: "Email or password is incorrect." });
  setSession(res, user.id);
  res.json({ user: { id: user.id, name: user.name, email: user.email, createdAt: user.created_at } });
});

app.get("/api/auth/me", (req, res) => {
  const user = sessionUser(req);
  if (!user) return res.status(401).json({ error: "Not signed in." });
  res.json({ user });
});

app.post("/api/auth/logout", (req, res) => {
  clearSession(req, res);
  res.json({ ok: true });
});

app.post("/api/auth/forgot", (req, res) => {
  const email = cleanText(req.body?.email, 120).toLocaleLowerCase();
  const user = accountStatements.findByEmail.get(email);
  if (user) {
    const otp = String(crypto.randomInt(100000, 1000000));
    accountStatements.setResetOtp.run(
      crypto.createHash("sha256").update(otp).digest("hex"),
      new Date(Date.now() + 10 * 60000).toISOString(),
      email
    );
    console.log(`Password reset OTP for ${email}: ${otp}`);
    if (process.env.NODE_ENV !== "production") return res.json({ ok: true, message: "OTP generated for this local account.", developmentOtp: otp });
  }
  res.json({ ok: true, message: "If an account exists, a password reset OTP has been generated." });
});

app.post("/api/auth/reset", async (req, res) => {
  const email = cleanText(req.body?.email, 120).toLocaleLowerCase();
  const otp = String(req.body?.otp || "").trim();
  const password = String(req.body?.password || "");
  if (!/^\d{6}$/.test(otp) || password.length < 8)
    return res.status(400).json({ error: "Enter the 6-digit OTP and a new password of at least 8 characters." });
  const user = accountStatements.findByEmail.get(email);
  const otpHash = crypto.createHash("sha256").update(otp).digest("hex");
  if (!user || user.reset_otp_hash !== otpHash || new Date(user.reset_otp_expires_at) <= new Date())
    return res.status(400).json({ error: "The OTP is invalid or expired." });
  accountStatements.setPassword.run(await hashPassword(password), email);
  res.json({ ok: true, message: "Password updated. You can now sign in." });
});

app.get("/api/health", (_req, res) => res.json({
  ok: true, service: "NutriScan AI", photoAI: Boolean(process.env.GEMINI_API_KEY),
  catalogEntries: getCatalogSize(),
  categories: getCatalogCategoryCounts(),
  database: "SQLite",
  accountEntries: accountDb.prepare("SELECT COUNT(*) AS count FROM users").get().count
}));

function readGoals() {
  try { return JSON.parse(fs.readFileSync(GOALS_FILE, "utf8")); }
  catch { return { calories: 2000, protein: 120 }; }
}
function writeGoals(goals) {
  fs.writeFileSync(GOALS_FILE, JSON.stringify(goals, null, 2));
}
function startOfDay(date) {
  const value = new Date(date);
  value.setHours(0, 0, 0, 0);
  return value;
}
function boundedNumber(value, fallback, min, max) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.min(max, Math.max(min, parsed)) : fallback;
}

// Scan history is stored locally in data/scans.json. Add authentication before public deployment.
app.get("/api/scans", (_req, res) => {
  res.json(readScans().sort((a,b) => new Date(b.createdAt) - new Date(a.createdAt)));
});
app.post("/api/scans", (req, res) => {
  const item = req.body || {};
  if (!cleanText(item.food, 100)) return res.status(400).json({ error: "Food name is required." });
  const scan = {
    id: (globalThis.crypto && crypto.randomUUID) ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`,
    food: cleanText(item.food, 100),
    calories: Number(item.calories) || 0,
    protein: Number(item.protein) || 0,
    carbs: Number(item.carbs) || 0,
    fat: Number(item.fat) || 0,
    fiber: Number(item.fiber) || 0,
    serving: cleanText(item.serving || "100 g", 40),
    notes: cleanText(item.notes, 500),
    items: Array.isArray(item.items) ? item.items.filter(entry => entry && typeof entry === "object").slice(0, 30).map(entry => ({
      food: cleanText(entry.food, 100),
      serving: cleanText(entry.serving, 40),
      calories: Number(entry.calories) || 0,
      protein: Number(entry.protein) || 0,
      carbs: Number(entry.carbs) || 0,
      fat: Number(entry.fat) || 0,
      fiber: Number(entry.fiber) || 0
    })).filter(entry => entry.food) : [],
    createdAt: new Date().toISOString()
  };
  const rows = readScans(); rows.push(scan); writeScans(rows);
  res.status(201).json(scan);
});
app.delete("/api/scans/:id", (req, res) => {
  const rows = readScans();
  const next = rows.filter(x => x.id !== req.params.id);
  if (next.length === rows.length) return res.status(404).json({ error: "Scan not found." });
  writeScans(next); res.json({ ok: true });
});

app.get("/api/goals", (_req, res) => {
  res.json(readGoals());
});

app.put("/api/goals", (req, res) => {
  const current = readGoals();
  const goals = {
    calories: boundedNumber(req.body?.calories, current.calories, 800, 10000),
    protein: boundedNumber(req.body?.protein, current.protein, 20, 500)
  };
  writeGoals(goals);
  res.json(goals);
});

app.get("/api/stats", (_req, res) => {
  const rows = readScans();
  const goals = readGoals();
  const now = new Date();
  const todayStart = startOfDay(now);
  const weekStart = new Date(todayStart);
  weekStart.setDate(weekStart.getDate() - 6);

  const byDay = [];
  for (let i = 6; i >= 0; i--) {
    const date = new Date(todayStart);
    date.setDate(date.getDate() - i);
    const next = new Date(date);
    next.setDate(next.getDate() + 1);
    const dayRows = rows.filter(row => {
      const created = new Date(row.createdAt);
      return created >= date && created < next;
    });
    byDay.push({
      date: date.toISOString().slice(0, 10),
      label: date.toLocaleDateString(undefined, { weekday: "short" }),
      calories: Math.round(dayRows.reduce((sum, row) => sum + Number(row.calories || 0), 0)),
      protein: Number(dayRows.reduce((sum, row) => sum + Number(row.protein || 0), 0).toFixed(1)),
      meals: dayRows.length
    });
  }

  const today = byDay[6];
  const weekRows = rows.filter(row => new Date(row.createdAt) >= weekStart);
  const daysWithMeals = byDay.filter(day => day.meals > 0).length;
  const averageCalories = Math.round(byDay.reduce((sum, day) => sum + day.calories, 0) / 7);
  const highestDay = byDay.reduce((best, day) => day.calories > best.calories ? day : best, byDay[0]);
  const proteinPercent = Math.round(today.protein / goals.protein * 100);
  const caloriesPercent = Math.round(today.calories / goals.calories * 100);

  let streak = 0;
  const cursor = new Date(todayStart);
  while (rows.some(row => {
    const created = new Date(row.createdAt);
    return created >= startOfDay(cursor) && created < new Date(startOfDay(cursor).getTime() + 86400000);
  })) {
    streak++;
    cursor.setDate(cursor.getDate() - 1);
  }

  res.json({
    goals,
    today,
    streak,
    daysWithMeals,
    averageCalories,
    highestDay,
    caloriesPercent,
    proteinPercent,
    week: byDay,
    weeklyMeals: weekRows.length
  });
});

function readFoodCache() {
  const foods = JSON.parse(fs.readFileSync(FOOD_CACHE_FILE, "utf8"));
  if (!Array.isArray(foods)) throw new Error("Food cache has an invalid format.");
  return foods;
}
function writeFoodCache(foods) {
  fs.writeFileSync(FOOD_CACHE_FILE, JSON.stringify(foods.slice(-10000), null, 2));
}
function readFoodSeed() {
  const foods = JSON.parse(fs.readFileSync(FOOD_FILE, "utf8"));
  if (!Array.isArray(foods)) throw new Error("Food catalog has an invalid format.");
  return foods;
}
function readUsdaFoods() {
  const foods = JSON.parse(fs.readFileSync(USDA_FOOD_FILE, "utf8"));
  if (!Array.isArray(foods)) throw new Error("USDA food catalog has an invalid format.");
  return foods;
}
function readUsdaBrandedFoods() {
  const foods = JSON.parse(fs.readFileSync(USDA_BRANDED_FILE, "utf8"));
  if (!Array.isArray(foods)) throw new Error("USDA branded food catalog has an invalid format.");
  return foods;
}
function foodCatalogKey(food) {
  return food.barcode ? `barcode:${food.barcode}` : String(food.food || "").toLocaleLowerCase();
}
function buildFoodIndex(foodGroups) {
  const index = new Map();
  for (const group of foodGroups) {
    for (const food of group) {
      const key = foodCatalogKey(food);
      if (key && !index.has(key)) index.set(key, food);
    }
  }
  return index;
}

const baseFoodIndex = buildFoodIndex([readFoodSeed(), readUsdaFoods(), readUsdaBrandedFoods()]);
let foodCache = readFoodCache();
let foodCacheIndex = buildFoodIndex([foodCache]);
function getCatalogSize() {
  let count = baseFoodIndex.size;
  for (const key of foodCacheIndex.keys()) if (!baseFoodIndex.has(key)) count++;
  return count;
}
function addFoodCategoryCounts(counts, food) {
  const labels = new Set([food.category, ...(Array.isArray(food.tags) ? food.tags : [])]);
  for (const label of labels) if (label) counts[label] = (counts[label] || 0) + 1;
}
const baseCategoryCounts = [...baseFoodIndex.values()].reduce((counts, food) => {
  addFoodCategoryCounts(counts, food);
  return counts;
}, {});
function getCatalogCategoryCounts() {
  const counts = { ...baseCategoryCounts };
  for (const [key, food] of foodCacheIndex) {
    if (!baseFoodIndex.has(key)) addFoodCategoryCounts(counts, food);
  }
  return counts;
}

function searchLocalFoods(query = "", category = "") {
  const q = query.toLocaleLowerCase();
  const terms = q.split(/\s+/).filter(Boolean);
  const categoryFilter = category.toLocaleLowerCase();
  const results = [];
  const matches = food => {
    const tags = Array.isArray(food.tags) ? food.tags : [];
    const text = [food.food, food.brand, food.category, food.region, food.sourceCategory, ...tags, ...(food.keywords || [])].join(" ").toLocaleLowerCase();
    const words = text.split(/[^a-z0-9]+/).filter(Boolean);
    const matchesCategory = String(food.category || "").toLocaleLowerCase() === categoryFilter ||
      tags.some(tag => String(tag).toLocaleLowerCase() === categoryFilter);
    return (!terms.length || terms.every(term => words.some(word => word.startsWith(term)))) &&
      (!categoryFilter || matchesCategory);
  };
  for (const food of baseFoodIndex.values()) if (matches(food)) results.push(food);
  for (const [key, food] of foodCacheIndex) {
    if (!baseFoodIndex.has(key) && matches(food)) results.push(food);
  }
  return results
    .map(food => ({ ...food, source: food.source || "NutriScan curated estimate" }))
    .sort((a, b) => {
      const aName = String(a.food).toLocaleLowerCase();
      const bName = String(b.food).toLocaleLowerCase();
      return Number(bName.startsWith(q)) - Number(aName.startsWith(q)) || aName.localeCompare(bName);
    });
}
function nutrientNumber(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}
function mapOpenFoodFacts(product) {
  const n = product.nutriments || {};
  const food = cleanText(product.product_name || product.generic_name, 120);
  if (!food) return null;
  const result = {
    food,
    brand: cleanText(product.brands, 100),
    category: "Packaged food",
    region: "",
    barcode: cleanText(product.code, 20),
    serving: cleanText(product.serving_size, 50) || "100 g",
    calories: nutrientNumber(n["energy-kcal_100g"] ?? n["energy-kcal"]),
    protein: nutrientNumber(n.proteins_100g),
    carbs: nutrientNumber(n.carbohydrates_100g),
    fat: nutrientNumber(n.fat_100g),
    fiber: nutrientNumber(n.fiber_100g),
    source: "Open Food Facts"
  };
  return result.calories || result.protein || result.carbs || result.fat ? result : null;
}
function mapUsdaFood(food) {
  const nutrients = food.foodNutrients || [];
  const findNutrient = (...ids) => nutrientNumber(nutrients.find(item =>
    ids.some(id => String(item.nutrientNumber) === String(id) || String(item.nutrientId) === String(id)))?.value);
  const energy = findNutrient(1008, 208);
  const result = {
    food: cleanText(food.description, 120),
    category: "FoodData Central",
    region: "",
    serving: "100 g",
    calories: energy || Math.round(findNutrient(1062, 268) / 4.184),
    protein: findNutrient(1003, 203),
    carbs: findNutrient(1005, 205),
    fat: findNutrient(1004, 204),
    fiber: findNutrient(1079, 291),
    source: "USDA FoodData Central"
  };
  return result.food && (result.calories || result.protein || result.carbs || result.fat) ? result : null;
}
async function fetchJson(url, options = {}) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);
  try {
    const response = await fetch(url, { ...options, signal: controller.signal });
    if (!response.ok) throw new Error(`Food data service returned HTTP ${response.status}.`);
    return await response.json();
  } finally {
    clearTimeout(timeout);
  }
}
function mergeAndCacheFoods(foods) {
  const cache = [...foodCache];
  for (const food of foods) {
    const key = food.barcode
      ? `barcode:${food.barcode}`
      : `${food.source}:${String(food.food).toLocaleLowerCase()}`;
    const index = cache.findIndex(item => (item.barcode
      ? `barcode:${item.barcode}`
      : `${item.source}:${String(item.food).toLocaleLowerCase()}`) === key);
    if (index >= 0) cache[index] = { ...cache[index], ...food };
    else cache.push(food);
  }
  foodCache = cache.slice(-10000);
  writeFoodCache(foodCache);
  foodCacheIndex = buildFoodIndex([foodCache]);
}

app.get("/api/catalog", (req, res) => {
  try {
    const q = cleanText(req.query.q, 100);
    const category = cleanText(req.query.category, 50);
    const page = Math.max(1, Math.floor(boundedNumber(req.query.page, 1, 1, 100000)));
    const limit = Math.floor(boundedNumber(req.query.limit, 24, 1, 100));
    const foods = searchLocalFoods(q, category);
    res.json({
      results: foods.slice((page - 1) * limit, page * limit),
      total: foods.length,
      page,
      limit,
      pages: Math.ceil(foods.length / limit),
      source: "USDA FoodData Central, branded labels, NutriScan starter catalog, and saved lookups"
    });
  } catch (error) {
    console.error("Catalog read failed:", error);
    res.status(500).json({ error: "Could not read the saved food catalog." });
  }
});

app.post("/api/catalog", (req, res) => {
  const item = req.body || {};
  const foodName = cleanText(item.food, 120);
  if (!foodName) return res.status(400).json({ error: "Food name is required." });
  const categories = ["Fruit", "Vegetable", "Non-veg", "Dish", "Indian dish", "World dish", "Legume", "Grain", "Dairy", "Protein", "Other", "Other food"];
  const category = cleanText(item.category, 40) || "Other";
  if (!categories.includes(category)) return res.status(400).json({ error: "Choose a valid food category." });
  const serving = cleanText(item.serving, 50);
  if (!serving) return res.status(400).json({ error: "Serving description is required." });
  const nutrients = {};
  for (const [key, max] of [["calories", 10000], ["protein", 1000], ["carbs", 1000], ["fat", 1000], ["fiber", 1000]]) {
    const value = Number(item[key]);
    if (item[key] === undefined || item[key] === "" || !Number.isFinite(value) || value < 0 || value > max)
      return res.status(400).json({ error: `Enter a valid ${key} value between 0 and ${max}.` });
    nutrients[key] = value;
  }

  try {
    const duplicate = [...readFoodSeed(), ...readUsdaFoods(), ...readFoodCache()].some(food =>
      String(food.food).toLocaleLowerCase() === foodName.toLocaleLowerCase());
    if (duplicate) return res.status(409).json({ error: "That food is already in your catalog." });
    const keywords = Array.isArray(item.keywords) ? item.keywords : String(item.keywords || "").split(",");
    const food = {
      food: foodName,
      category,
      region: cleanText(item.region, 80),
      serving,
      ...nutrients,
      keywords: keywords.map(value => cleanText(value, 40)).filter(Boolean).slice(0, 12),
      source: "User-added",
      createdAt: new Date().toISOString()
    };
    mergeAndCacheFoods([food]);
    res.status(201).json(food);
  } catch (error) {
    console.error("Could not add food to catalog:", error);
    res.status(500).json({ error: "Could not save this food to the local catalog." });
  }
});

// Search local foods first, then enrich and persist results from public nutrition databases.
app.get("/api/food-search", async (req, res) => {
  const q = cleanText(req.query.q, 100);
  if (q.length < 2) return res.status(400).json({ error: "Enter at least 2 characters." });
  let results;
  try {
    results = searchLocalFoods(q).slice(0, 12);
  } catch (error) {
    console.error("Catalog search failed:", error);
    return res.status(500).json({ error: "Could not search the saved food catalog." });
  }

  const warnings = [];
  const remoteResults = [];
  const requests = [
    fetchJson(`https://world.openfoodfacts.org/cgi/search.pl?search_terms=${encodeURIComponent(q)}&search_simple=1&action=process&json=1&page_size=8`, {
      headers: { "User-Agent": "NutriScanAI/1.0 (nutrition education project)" }
    }).then(data => (data.products || []).map(mapOpenFoodFacts).filter(Boolean)),
    fetchJson(`https://api.nal.usda.gov/fdc/v1/foods/search?query=${encodeURIComponent(q)}&pageSize=8&api_key=${encodeURIComponent(process.env.USDA_API_KEY || "DEMO_KEY")}`)
      .then(data => (data.foods || []).map(mapUsdaFood).filter(Boolean))
  ];
  const settled = await Promise.allSettled(requests);
  settled.forEach((result, index) => {
    if (result.status === "fulfilled") remoteResults.push(...result.value);
    else warnings.push(index === 0 ? "Open Food Facts is temporarily unavailable." : "USDA FoodData Central is temporarily unavailable.");
  });
  try {
    mergeAndCacheFoods(remoteResults);
  } catch (error) {
    console.error("Could not save food lookup results:", error);
    warnings.push("Results were found but could not be saved to the local database.");
  }

  const seen = new Set();
  results = [...results, ...remoteResults].filter(food => {
    const key = `${food.food.toLocaleLowerCase()}|${food.brand || ""}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0, 24);
  res.json({ results, sources: [...new Set(results.map(food => food.source))], warnings });
});

app.get("/api/barcode/:code", async (req, res) => {
  const code = cleanText(req.params.code, 20);
  if (!/^\d{8,14}$/.test(code)) return res.status(400).json({ error: "Enter a valid 8–14 digit product barcode." });
  try {
    const key = `barcode:${code}`;
    const cached = foodCacheIndex.get(key) || baseFoodIndex.get(key);
    if (cached) return res.json(cached);
    const payload = await fetchJson(`https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(code)}.json?fields=code,product_name,generic_name,brands,serving_size,nutriments`);
    if (payload.status !== 1 || !payload.product) return res.status(404).json({ error: "No product found for that barcode. Try searching by food name." });
    const product = mapOpenFoodFacts({ ...payload.product, code });
    if (!product) return res.status(404).json({ error: "This product has no usable nutrition data in the database." });
    try {
      mergeAndCacheFoods([product]);
    } catch (error) {
      console.error("Could not save barcode lookup:", error);
      return res.status(500).json({ error: "Product found, but could not be saved to the local catalog." });
    }
    res.json(product);
  } catch (error) {
    console.error("Barcode lookup failed:", error);
    res.status(502).json({ error: "Barcode lookup is temporarily unavailable. Search by food name instead." });
  }
});

// AI photo recognition is optional. Without a key, the UI guides users to search the food database.
app.post("/api/analyze-image", async (req, res) => {
  const { image, mimeType = "image/jpeg" } = req.body || {};
  if (!image || typeof image !== "string") return res.status(400).json({ error: "Image data is required." });
  if (!process.env.GEMINI_API_KEY) return res.status(503).json({
    error: "Photo AI is not configured. Add GEMINI_API_KEY to your .env file, restart the server, or use food search."
  });
  try {
    const model = process.env.GEMINI_MODEL || "gemini-2.0-flash";
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${process.env.GEMINI_API_KEY}`;
    const prompt = `Identify the visible food and estimate its portion. Return ONLY valid JSON with keys food, serving, calories, protein, carbs, fat, fiber, notes. Nutrition values must be numeric, in kcal/grams, and clearly estimates for the pictured portion. If multiple foods are visible, give a concise combined estimate and mention uncertainty in notes. Do not claim medical accuracy.`;
    const response = await fetch(endpoint, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ contents: [{ parts: [
        { text: prompt },
        { inline_data: { mime_type: mimeType, data: image } }
      ] }], generationConfig: { temperature: 0.2, responseMimeType: "application/json" } })
    });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error?.message || "AI image request failed.");
    const raw = payload.candidates?.[0]?.content?.parts?.map(p => p.text || "").join("") || "";
    const parsed = JSON.parse(raw.replace(/^```json\s*|\s*```$/g, ""));
    const result = {
      food: cleanText(parsed.food, 100), serving: cleanText(parsed.serving || "Estimated serving", 40),
      calories: Number(parsed.calories) || 0, protein: Number(parsed.protein) || 0,
      carbs: Number(parsed.carbs) || 0, fat: Number(parsed.fat) || 0,
      fiber: Number(parsed.fiber) || 0, notes: cleanText(parsed.notes, 500),
      source: "Gemini photo estimate"
    };
    if (!result.food) throw new Error("AI could not identify the food clearly. Try another photo.");
    res.json(result);
  } catch (e) { res.status(502).json({ error: e.message || "Photo analysis failed." }); }
});

// Nearby healthy places via OpenStreetMap Overpass. Browser location permission is required.
app.get("/api/nearby", async (req, res) => {
  const lat = Number(req.query.lat), lon = Number(req.query.lon);
  const radius = Math.min(Math.max(Number(req.query.radius) || 3500, 500), 10000);
  const placeType = ["cafe", "restaurant", "shop"].includes(String(req.query.type)) ? String(req.query.type) : "all";
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat)>90 || Math.abs(lon)>180)
    return res.status(400).json({ error: "Valid latitude and longitude are required." });
  const amenityFilter = placeType === "cafe" ? "cafe" :
    placeType === "restaurant" ? "restaurant|fast_food" : "restaurant|cafe|fast_food";
  const shopFilter = placeType === "cafe" || placeType === "restaurant" ? "" : "greengrocer|supermarket|health_food";
  const amenityQuery = placeType === "shop" ? "" :
    `node["amenity"~"${amenityFilter}"](around:${radius},${lat},${lon});way["amenity"~"${amenityFilter}"](around:${radius},${lat},${lon});`;
  const shopQuery = placeType === "cafe" || placeType === "restaurant" ? "" :
    `node["shop"~"${shopFilter}"](around:${radius},${lat},${lon});way["shop"~"${shopFilter}"](around:${radius},${lat},${lon});`;
  const query = `[out:json][timeout:20];(${amenityQuery}${shopQuery});out center tags;`;
  try {
    const r = await fetch("https://overpass-api.de/api/interpreter", {
      method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: "data=" + encodeURIComponent(query)
    });
    if (!r.ok) throw new Error("Map places service is temporarily unavailable.");
    const data = await r.json();
    const places = (data.elements || []).map(x => {
      const t = x.tags || {};
      return { id: x.id, name: t.name || t.brand || "Unnamed food place",
        type: t.amenity || t.shop || "food", lat: x.lat ?? x.center?.lat, lon: x.lon ?? x.center?.lon,
        cuisine: t.cuisine || "", address: [t["addr:street"], t["addr:city"]].filter(Boolean).join(", ") };
    }).filter(x => Number.isFinite(x.lat) && Number.isFinite(x.lon)).slice(0, 60);
    res.json({ places, attribution: "© OpenStreetMap contributors" });
  } catch (e) { res.status(502).json({ error: e.message || "Nearby search failed." }); }
});

app.get("*", (_req, res) => res.sendFile(path.join(__dirname, "public", "index.html")));
app.listen(PORT, () => console.log(`NutriScan AI running at http://localhost:${PORT}`));
