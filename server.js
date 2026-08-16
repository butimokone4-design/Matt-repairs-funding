require("dotenv").config();
const express = require("express");
const session = require("express-session");
const Database = require("better-sqlite3");
const crypto = require("crypto");
const path = require("path");

const app = express();
const PORT = process.env.PORT || 3000;
const db = new Database(path.join(__dirname, "data.sqlite"));

db.exec(`
CREATE TABLE IF NOT EXISTS donations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  reference TEXT UNIQUE NOT NULL,
  donor_name TEXT NOT NULL,
  donor_email TEXT,
  amount INTEGER NOT NULL,
  currency TEXT NOT NULL DEFAULT 'ZAR',
  status TEXT NOT NULL DEFAULT 'pending',
  public_name INTEGER NOT NULL DEFAULT 1,
  message TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`);

function setting(key, fallback) {
  const row = db.prepare("SELECT value FROM settings WHERE key=?").get(key);
  return row ? row.value : fallback;
}
function setSetting(key, value) {
  db.prepare("INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value")
    .run(key, String(value));
}
setSetting("goal_usd", process.env.CAMPAIGN_GOAL_USD || "100000");

app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(session({
  secret: process.env.SESSION_SECRET || crypto.randomBytes(32).toString("hex"),
  resave: false,
  saveUninitialized: false,
  cookie: { httpOnly: true, sameSite: "lax", secure: false, maxAge: 8*60*60*1000 }
}));

function requireAdmin(req, res, next) {
  if (!req.session.admin) return res.status(401).json({error:"Not authenticated"});
  next();
}

app.use(express.static(path.join(__dirname, "public")));

app.get("/api/config", (req,res) => {
  res.json({
    paystackPublicKey: process.env.PAYSTACK_PUBLIC_KEY || "",
    goalUsd: Number(setting("goal_usd", "100000"))
  });
});

app.get("/api/campaign", (req,res) => {
  const paid = db.prepare("SELECT COALESCE(SUM(amount),0) AS total, COUNT(*) AS supporters FROM donations WHERE status='paid'").get();
  const recent = db.prepare(`
    SELECT donor_name AS name, amount, currency, message, created_at
    FROM donations
    WHERE status='paid' AND public_name=1
    ORDER BY id DESC LIMIT 30
  `).all();
  res.json({
    raisedZar: paid.total,
    supporters: paid.supporters,
    goalUsd: Number(setting("goal_usd","100000")),
    recent
  });
});

app.post("/api/donate/start", async (req,res) => {
  try {
    const { name, email, amount, message, publicName=true } = req.body;
    const numeric = Math.round(Number(amount));
    if (!name || name.trim().length < 2) return res.status(400).json({error:"Please enter your name."});
    if (!email || !email.includes("@")) return res.status(400).json({error:"Please enter a valid email."});
    if (!Number.isFinite(numeric) || numeric < 100) return res.status(400).json({error:"Minimum donation is R1.00."});
    if (!process.env.PAYSTACK_SECRET_KEY) return res.status(503).json({error:"Payment provider is not configured yet."});

    const reference = "MATT-" + Date.now() + "-" + crypto.randomBytes(4).toString("hex").toUpperCase();
    db.prepare(`INSERT INTO donations(reference, donor_name, donor_email, amount, public_name, message)
                VALUES(?,?,?,?,?,?)`)
      .run(reference, name.trim(), email.trim(), numeric, publicName ? 1 : 0, message || "");

    const response = await fetch("https://api.paystack.co/transaction/initialize", {
      method:"POST",
      headers:{
        "Authorization":"Bearer " + process.env.PAYSTACK_SECRET_KEY,
        "Content-Type":"application/json"
      },
      body: JSON.stringify({
        email: email.trim(),
        amount: numeric,
        currency: "ZAR",
        reference,
        callback_url: `${process.env.BASE_URL || "http://localhost:"+PORT}/?payment=complete&reference=${encodeURIComponent(reference)}`
      })
    });
    const data = await response.json();
    if (!response.ok || !data.status) {
      db.prepare("UPDATE donations SET status='failed' WHERE reference=?").run(reference);
      return res.status(502).json({error:"Could not start payment.", detail:data.message || "Payment provider error"});
    }
    res.json({authorization_url:data.data.authorization_url, reference});
  } catch(e) {
    console.error(e);
    res.status(500).json({error:"Server error starting payment."});
  }
});

app.get("/api/donate/verify/:reference", async (req,res) => {
  try {
    if (!process.env.PAYSTACK_SECRET_KEY) return res.status(503).json({error:"Payment provider is not configured."});
    const reference = req.params.reference;
    const response = await fetch(`https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`, {
      headers:{ "Authorization":"Bearer " + process.env.PAYSTACK_SECRET_KEY }
    });
    const data = await response.json();
    if (data.status && data.data.status === "success") {
      db.prepare("UPDATE donations SET status='paid' WHERE reference=?").run(reference);
      return res.json({paid:true});
    }
    res.json({paid:false});
  } catch(e) {
    res.status(500).json({error:"Verification failed."});
  }
});

// Paystack webhook. In production, put the site behind HTTPS.
app.post("/api/paystack/webhook", (req,res) => {
  const signature = req.headers["x-paystack-signature"];
  if (!process.env.PAYSTACK_SECRET_KEY || !signature) return res.sendStatus(401);
  const hash = crypto.createHmac("sha512", process.env.PAYSTACK_SECRET_KEY)
    .update(JSON.stringify(req.body)).digest("hex");
  if (hash !== signature) return res.sendStatus(401);

  const event = req.body;
  if (event.event === "charge.success" && event.data && event.data.reference) {
    db.prepare("UPDATE donations SET status='paid' WHERE reference=?").run(event.data.reference);
  }
  res.sendStatus(200);
});

app.post("/api/admin/login", (req,res) => {
  const {email,password} = req.body;
  if (email === process.env.ADMIN_EMAIL && password === process.env.ADMIN_PASSWORD) {
    req.session.admin = true;
    return res.json({ok:true});
  }
  res.status(401).json({error:"Invalid login."});
});
app.post("/api/admin/logout", (req,res) => req.session.destroy(()=>res.json({ok:true})));
app.get("/api/admin/me", (req,res) => res.json({authenticated:!!req.session.admin}));

app.get("/api/admin/stats", requireAdmin, (req,res) => {
  const stats = db.prepare(`
    SELECT
      COALESCE(SUM(CASE WHEN status='paid' THEN amount ELSE 0 END),0) AS raised,
      COUNT(CASE WHEN status='paid' THEN 1 END) AS supporters,
      COUNT(CASE WHEN status='pending' THEN 1 END) AS pending,
      COUNT(*) AS total
    FROM donations
  `).get();
  res.json(stats);
});
app.get("/api/admin/donations", requireAdmin, (req,res) => {
  const rows = db.prepare("SELECT * FROM donations ORDER BY id DESC LIMIT 500").all();
  res.json(rows);
});
app.patch("/api/admin/donations/:id", requireAdmin, (req,res) => {
  const {publicName,message} = req.body;
  db.prepare("UPDATE donations SET public_name=?, message=? WHERE id=?")
    .run(publicName ? 1 : 0, message || "", req.params.id);
  res.json({ok:true});
});
app.post("/api/admin/settings", requireAdmin, (req,res) => {
  if (req.body.goalUsd) setSetting("goal_usd", Number(req.body.goalUsd));
  res.json({ok:true});
});

app.get("/admin", (req,res)=>res.sendFile(path.join(__dirname,"public","admin.html")));
app.listen(PORT, ()=>console.log(`MATT REPAIRS platform running on http://localhost:${PORT}`));
