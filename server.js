require("dotenv").config();

const express = require("express");
const session = require("express-session");
const PgSession = require("connect-pg-simple")(session);
const { Pool } = require("pg");
const bcrypt = require("bcryptjs");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const path = require("path");

const app = express();
const isProduction = process.env.NODE_ENV === "production";

if (!process.env.DATABASE_URL) {
  console.error("DATABASE_URL is required. Add your PostgreSQL connection string.");
}
if (!process.env.SESSION_SECRET && isProduction) {
  console.error("SESSION_SECRET is required in production.");
}

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: isProduction ? { rejectUnauthorized: false } : undefined,
  max: 5,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000
});

pool.on("error", (err) => console.error("Unexpected PostgreSQL pool error:", err));

app.set("view engine", "ejs");
app.set("views", path.join(__dirname, "views"));
app.disable("x-powered-by");
app.set("trust proxy", 1);
app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.urlencoded({ extended: false, limit: "20kb" }));
app.use(express.static(path.join(__dirname, "public")));

app.use(session({
  name: "team97.sid",
  store: new PgSession({
    pool,
    tableName: "session",
    createTableIfMissing: true
  }),
  secret: process.env.SESSION_SECRET || "local-development-secret-change-this",
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    sameSite: "lax",
    secure: isProduction,
    maxAge: 1000 * 60 * 60 * 24 * 7
  }
}));

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: "Too many attempts. Please wait a little and try again."
});

app.use((req, res, next) => {
  res.locals.currentUser = req.session.user || null;
  res.locals.notice = req.session.notice || null;
  delete req.session.notice;
  next();
});

function requireAuth(req, res, next) {
  if (!req.session.user) return res.redirect("/login");
  next();
}
function setNotice(req, message) {
  req.session.notice = message;
}
function validText(value, max = 120) {
  return typeof value === "string" && value.trim().length > 0 && value.trim().length <= max;
}
async function query(text, params = []) {
  return pool.query(text, params);
}
async function one(text, params = []) {
  const result = await query(text, params);
  return result.rows[0] || null;
}

app.get("/", (req, res) => {
  res.redirect(req.session.user ? "/lists" : "/login");
});

app.get("/signup", (req, res) => {
  if (req.session.user) return res.redirect("/lists");
  res.render("auth", { mode: "signup", error: null, email: "" });
});

app.post("/signup", authLimiter, async (req, res, next) => {
  try {
    const email = String(req.body.email || "").trim().toLowerCase();
    const password = String(req.body.password || "");
    if (!validText(email, 254) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || password.length < 10) {
      return res.status(400).render("auth", {
        mode: "signup",
        error: "Enter a valid email and a password with at least 10 characters.",
        email
      });
    }
    const existing = await one("SELECT id FROM users WHERE email = $1", [email]);
    if (existing) {
      return res.status(409).render("auth", {
        mode: "signup", error: "An account with that email already exists. Please log in.", email
      });
    }
    const hash = await bcrypt.hash(password, 12);
    let created;
    try {
      created = await one(
        "INSERT INTO users (email, password_hash) VALUES ($1, $2) RETURNING id",
        [email, hash]
      );
    } catch (err) {
      if (err.code === "23505") {
        return res.status(409).render("auth", {
          mode: "signup", error: "That account already exists. Please log in.", email
        });
      }
      throw err;
    }
    req.session.regenerate((err) => {
      if (err) return next(err);
      req.session.user = { id: created.id, email };
      req.session.save((saveErr) => saveErr ? next(saveErr) : res.redirect("/lists"));
    });
  } catch (err) { next(err); }
});

app.get("/login", (req, res) => {
  if (req.session.user) return res.redirect("/lists");
  res.render("auth", { mode: "login", error: null, email: "" });
});

app.post("/login", authLimiter, async (req, res, next) => {
  try {
    const email = String(req.body.email || "").trim().toLowerCase();
    const password = String(req.body.password || "");
    if (!email || !password) {
      return res.status(400).render("auth", { mode: "login", error: "Enter your email and password.", email });
    }
    const user = await one("SELECT id, email, password_hash FROM users WHERE email = $1", [email]);
    const ok = user && await bcrypt.compare(password, user.password_hash);
    if (!ok) {
      return res.status(401).render("auth", { mode: "login", error: "Email or password is incorrect.", email });
    }
    req.session.regenerate((err) => {
      if (err) return next(err);
      req.session.user = { id: user.id, email: user.email };
      req.session.save((saveErr) => saveErr ? next(saveErr) : res.redirect("/lists"));
    });
  } catch (err) { next(err); }
});

app.post("/logout", requireAuth, (req, res, next) => {
  req.session.destroy((err) => {
    if (err) return next(err);
    res.clearCookie("team97.sid", { httpOnly: true, sameSite: "lax", secure: isProduction });
    res.redirect("/login");
  });
});

app.get("/lists", requireAuth, async (req, res, next) => {
  try {
    const result = await query(`
      SELECT l.id, l.name, l.created_at,
        COUNT(i.id) FILTER (WHERE i.done = FALSE) AS open_count,
        COUNT(i.id) AS total_count
      FROM lists l LEFT JOIN items i ON i.list_id = l.id AND i.user_id = l.user_id
      WHERE l.user_id = $1
      GROUP BY l.id ORDER BY l.created_at DESC, l.id DESC
    `, [req.session.user.id]);
    res.render("lists", { lists: result.rows });
  } catch (err) { next(err); }
});

app.post("/lists", requireAuth, async (req, res, next) => {
  try {
    const name = String(req.body.name || "").trim();
    if (!validText(name, 80)) {
      setNotice(req, "List names must contain 1–80 characters.");
      return res.redirect("/lists");
    }
    await query("INSERT INTO lists (user_id, name) VALUES ($1, $2)", [req.session.user.id, name]);
    setNotice(req, "List created.");
    res.redirect("/lists");
  } catch (err) { next(err); }
});

app.get("/lists/:id", requireAuth, async (req, res, next) => {
  try {
    const list = await one("SELECT id, name FROM lists WHERE id = $1 AND user_id = $2", [req.params.id, req.session.user.id]);
    if (!list) return res.status(404).render("not-found");
    const result = await query(
      "SELECT id, text, done, created_at FROM items WHERE list_id = $1 AND user_id = $2 ORDER BY done ASC, id DESC",
      [list.id, req.session.user.id]
    );
    const items = result.rows.map(item => ({ ...item, done: Boolean(item.done) }));
    res.render("list", { list, items, openCount: items.filter(x => !x.done).length });
  } catch (err) { next(err); }
});

app.post("/lists/:id/rename", requireAuth, async (req, res, next) => {
  try {
    const name = String(req.body.name || "").trim();
    if (!validText(name, 80)) {
      setNotice(req, "List names must contain 1–80 characters.");
      return res.redirect("/lists");
    }
    const result = await query("UPDATE lists SET name = $1 WHERE id = $2 AND user_id = $3", [name, req.params.id, req.session.user.id]);
    if (!result.rowCount) return res.sendStatus(404);
    setNotice(req, "List renamed.");
    res.redirect("/lists/" + req.params.id);
  } catch (err) { next(err); }
});

app.post("/lists/:id/delete", requireAuth, async (req, res, next) => {
  try {
    await query("DELETE FROM lists WHERE id = $1 AND user_id = $2", [req.params.id, req.session.user.id]);
    setNotice(req, "List deleted.");
    res.redirect("/lists");
  } catch (err) { next(err); }
});

app.post("/lists/:id/items", requireAuth, async (req, res, next) => {
  try {
    const text = String(req.body.text || "").trim();
    const list = await one("SELECT id FROM lists WHERE id = $1 AND user_id = $2", [req.params.id, req.session.user.id]);
    if (!list) return res.sendStatus(404);
    if (!validText(text, 240)) {
      setNotice(req, "Items must contain 1–240 characters.");
      return res.redirect("/lists/" + req.params.id);
    }
    await query("INSERT INTO items (list_id, user_id, text) VALUES ($1, $2, $3)", [list.id, req.session.user.id, text]);
    res.redirect("/lists/" + req.params.id);
  } catch (err) { next(err); }
});

app.post("/lists/:listId/items/:itemId/edit", requireAuth, async (req, res, next) => {
  try {
    const text = String(req.body.text || "").trim();
    if (!validText(text, 240)) {
      setNotice(req, "Items must contain 1–240 characters.");
      return res.redirect("/lists/" + req.params.listId);
    }
    const result = await query(
      "UPDATE items SET text = $1 WHERE id = $2 AND list_id = $3 AND user_id = $4",
      [text, req.params.itemId, req.params.listId, req.session.user.id]
    );
    if (!result.rowCount) return res.sendStatus(404);
    res.redirect("/lists/" + req.params.listId);
  } catch (err) { next(err); }
});

app.post("/lists/:listId/items/:itemId/toggle", requireAuth, async (req, res, next) => {
  try {
    const result = await query(
      "UPDATE items SET done = NOT done WHERE id = $1 AND list_id = $2 AND user_id = $3",
      [req.params.itemId, req.params.listId, req.session.user.id]
    );
    if (!result.rowCount) return res.sendStatus(404);
    res.redirect("/lists/" + req.params.listId);
  } catch (err) { next(err); }
});

app.post("/lists/:listId/items/:itemId/delete", requireAuth, async (req, res, next) => {
  try {
    const result = await query(
      "DELETE FROM items WHERE id = $1 AND list_id = $2 AND user_id = $3",
      [req.params.itemId, req.params.listId, req.session.user.id]
    );
    if (!result.rowCount) return res.sendStatus(404);
    res.redirect("/lists/" + req.params.listId);
  } catch (err) { next(err); }
});

app.get("/health", async (req, res) => {
  try {
    await query("SELECT 1");
    res.json({ status: "ok", database: "connected" });
  } catch (err) {
    res.status(503).json({ status: "error", database: "unavailable" });
  }
});

async function initializeDatabase() {
  await query(`
    CREATE TABLE IF NOT EXISTS users (
      id BIGSERIAL PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await query(`
    CREATE TABLE IF NOT EXISTS lists (
      id BIGSERIAL PRIMARY KEY,
      user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await query(`
    CREATE TABLE IF NOT EXISTS items (
      id BIGSERIAL PRIMARY KEY,
      list_id BIGINT NOT NULL REFERENCES lists(id) ON DELETE CASCADE,
      user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      text TEXT NOT NULL,
      done BOOLEAN NOT NULL DEFAULT FALSE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await query("CREATE INDEX IF NOT EXISTS lists_user_id_idx ON lists(user_id)");
  await query("CREATE INDEX IF NOT EXISTS items_list_user_idx ON items(list_id, user_id)");
}

async function seedDemoAccount() {
  const email = String(process.env.DEMO_EMAIL || "").trim().toLowerCase();
  const password = String(process.env.DEMO_PASSWORD || "");
  if (!email || !password) return;
  if (password.length < 12) {
    console.warn("DEMO_PASSWORD must be at least 12 characters; demo account was not seeded.");
    return;
  }
  const existing = await one("SELECT id FROM users WHERE email = $1", [email]);
  if (existing) return;
  const hash = await bcrypt.hash(password, 12);
  const user = await one("INSERT INTO users (email, password_hash) VALUES ($1, $2) RETURNING id", [email, hash]);
  const list = await one("INSERT INTO lists (user_id, name) VALUES ($1, $2) RETURNING id", [user.id, "My first list"]);
  await query("INSERT INTO items (list_id, user_id, text, done) VALUES ($1, $2, $3, FALSE)", [list.id, user.id, "Review the project brief"]);
  await query("INSERT INTO items (list_id, user_id, text, done) VALUES ($1, $2, $3, TRUE)", [list.id, user.id, "Create the demo account"]);
  console.log("Demo account seeded:", email);
}

// Vercel runs this Express application as a serverless function.
// Initialize PostgreSQL once per warm function instance before handling requests.
let databaseReady;
function ensureDatabaseReady() {
  if (!databaseReady) {
    databaseReady = initializeDatabase()
      .then(seedDemoAccount)
      .catch((err) => {
        databaseReady = null; // allow a later invocation to retry after a transient failure
        throw err;
      });
  }
  return databaseReady;
}

app.use(async (req, res, next) => {
  try {
    await ensureDatabaseReady();
    next();
  } catch (err) {
    console.error("Database initialization failed:", err);
    res.status(503).send("Daymark is temporarily unavailable. Please try again shortly.");
  }
});

// Vercel detects the Express app from this CommonJS export.
// For local development, run `npm start` to start a local HTTP server.
if (require.main === module) {
  const PORT = Number(process.env.PORT || 3000);
  app.listen(PORT, () => console.log(`Team 97 Daymark listening on ${PORT}`));
}

module.exports = app;
