const express = require("express");
const cors    = require("cors");
const jwt     = require("jsonwebtoken");
const { initDB } = require("./db");

const app = express();

const PORT           = process.env.PORT || 3001;
const JWT_SECRET     = process.env.JWT_SECRET     || "tennis-secret-CAMBIA-IN-PRODUZIONE";
const ADMIN_USERNAME = process.env.ADMIN_USERNAME || "admin";
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "tennis2024";

// CORS: accetta richieste dal dominio Netlify (impostato via env) e localhost
const allowedOrigins = [
  process.env.FRONTEND_URL,
  "http://localhost:3000",
].filter(Boolean);

app.use(cors({
  origin: (origin, cb) => {
    if (!origin || allowedOrigins.includes(origin)) return cb(null, true);
    cb(new Error("CORS non consentito"));
  },
}));
app.use(express.json());

// ── Auth middleware ───────────────────────────────────────────────────────────
function requireAuth(req, res, next) {
  const auth = req.headers.authorization;
  if (!auth?.startsWith("Bearer ")) return res.status(401).json({ error: "Non autenticato" });
  try { req.admin = jwt.verify(auth.slice(7), JWT_SECRET); next(); }
  catch { res.status(401).json({ error: "Token non valido" }); }
}

// Avvia server solo dopo che il DB è pronto
initDB().then(pool => {

  // ── AUTH ────────────────────────────────────────────────────────────────────
  app.post("/api/auth/login", (req, res) => {
    const { username, password } = req.body;
    if (username === ADMIN_USERNAME && password === ADMIN_PASSWORD) {
      const token = jwt.sign({ username }, JWT_SECRET, { expiresIn: "8h" });
      return res.json({ token });
    }
    res.status(401).json({ error: "Credenziali non valide" });
  });

  // ── COURTS ──────────────────────────────────────────────────────────────────
  app.get("/api/courts", async (req, res) => {
    const [rows] = await pool.execute("SELECT * FROM courts WHERE active=1 ORDER BY id");
    res.json(rows);
  });

  app.post("/api/courts", requireAuth, async (req, res) => {
    const { name, surface } = req.body;
    if (!name) return res.status(400).json({ error: "Nome obbligatorio" });
    const [result] = await pool.execute(
      "INSERT INTO courts (name, surface) VALUES (?, ?)",
      [name, surface || "Terra rossa"]
    );
    res.status(201).json({ id: result.insertId, name, surface: surface || "Terra rossa", active: 1 });
  });

  app.patch("/api/courts/:id", requireAuth, async (req, res) => {
    const { name, surface, active } = req.body;
    const [[court]] = await pool.execute("SELECT * FROM courts WHERE id=?", [req.params.id]);
    if (!court) return res.status(404).json({ error: "Campo non trovato" });
    await pool.execute(
      "UPDATE courts SET name=?, surface=?, active=? WHERE id=?",
      [name ?? court.name, surface ?? court.surface, active ?? court.active, req.params.id]
    );
    res.json({ ok: true });
  });

  // ── AVAILABILITY ────────────────────────────────────────────────────────────
  app.get("/api/courts/:id/availability", async (req, res) => {
    const { date } = req.query;
    if (!date) return res.status(400).json({ error: "Data obbligatoria" });
    const [booked] = await pool.execute(
      "SELECT slot FROM bookings WHERE court_id=? AND date=?",
      [req.params.id, date]
    );
    const bookedSlots = booked.map(r => r.slot);
    const slots = [];
    for (let h = 8; h <= 20; h++) {
      const slot = `${String(h).padStart(2, "0")}:00`;
      slots.push({ slot, available: !bookedSlots.includes(slot) });
    }
    res.json(slots);
  });

  // ── BOOKINGS ────────────────────────────────────────────────────────────────
  app.get("/api/bookings", async (req, res) => {
    const { court_id, date, from, to } = req.query;
    let query = `SELECT b.*, c.name AS court_name
                 FROM bookings b JOIN courts c ON c.id = b.court_id
                 WHERE 1=1`;
    const params = [];
    if (court_id) { query += " AND b.court_id=?"; params.push(court_id); }
    if (date)     { query += " AND b.date=?";     params.push(date); }
    if (from)     { query += " AND b.date>=?";    params.push(from); }
    if (to)       { query += " AND b.date<=?";    params.push(to); }
    query += " ORDER BY b.date, b.slot";
    const [rows] = await pool.execute(query, params);
    res.json(rows);
  });

  app.post("/api/bookings", async (req, res) => {
    const { court_id, date, slot, duration, name, phone, email, notes } = req.body;
    if (!court_id || !date || !slot || !name || !phone)
      return res.status(400).json({ error: "Campi obbligatori mancanti" });
    const today = new Date().toISOString().split("T")[0];
    if (date < today) return res.status(400).json({ error: "Non puoi prenotare per una data passata" });
    try {
      const [result] = await pool.execute(
        "INSERT INTO bookings (court_id,date,slot,duration,name,phone,email,notes) VALUES (?,?,?,?,?,?,?,?)",
        [court_id, date, slot, duration || 60, name, phone, email || null, notes || null]
      );
      res.status(201).json({ id: result.insertId });
    } catch (err) {
      if (err.code === "ER_DUP_ENTRY") return res.status(409).json({ error: "Slot già occupato" });
      throw err;
    }
  });

  app.patch("/api/bookings/:id", requireAuth, async (req, res) => {
    const { date, slot, duration, name, phone, email, notes } = req.body;
    const [[b]] = await pool.execute("SELECT * FROM bookings WHERE id=?", [req.params.id]);
    if (!b) return res.status(404).json({ error: "Prenotazione non trovata" });
    try {
      await pool.execute(
        "UPDATE bookings SET date=?,slot=?,duration=?,name=?,phone=?,email=?,notes=? WHERE id=?",
        [date??b.date, slot??b.slot, duration??b.duration, name??b.name,
         phone??b.phone, email??b.email, notes??b.notes, req.params.id]
      );
      res.json({ ok: true });
    } catch (err) {
      if (err.code === "ER_DUP_ENTRY") return res.status(409).json({ error: "Slot già occupato" });
      throw err;
    }
  });

  app.delete("/api/bookings/:id", requireAuth, async (req, res) => {
    const [result] = await pool.execute("DELETE FROM bookings WHERE id=?", [req.params.id]);
    if (result.affectedRows === 0) return res.status(404).json({ error: "Prenotazione non trovata" });
    res.json({ ok: true });
  });

  // ── Health check ─────────────────────────────────────────────────────────────
  app.get("/api/health", (req, res) => res.json({ status: "ok" }));

  app.listen(PORT, () => console.log(`✅ Server avviato su porta ${PORT}`));

}).catch(err => {
  console.error("❌ Errore connessione database:", err.message);
  process.exit(1);
});
