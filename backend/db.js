const mysql = require("mysql2/promise");

let pool;

function getPool() {
  if (!pool) {
    pool = mysql.createPool({
      host:     process.env.DB_HOST,
      port:     parseInt(process.env.DB_PORT || "3306"),
      user:     process.env.DB_USER,
      password: process.env.DB_PASSWORD,
      database: process.env.DB_NAME,
      waitForConnections: true,
      connectionLimit: 5,
      ssl: process.env.DB_SSL === "true" ? { rejectUnauthorized: false } : undefined,
    });
  }
  return pool;
}

async function initDB() {
  const pool = getPool();

  await pool.execute(`
    CREATE TABLE IF NOT EXISTS courts (
      id         INT AUTO_INCREMENT PRIMARY KEY,
      name       VARCHAR(100) NOT NULL,
      surface    VARCHAR(100) NOT NULL DEFAULT 'Terra rossa',
      active     TINYINT(1)   NOT NULL DEFAULT 1,
      created_at DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await pool.execute(`
    CREATE TABLE IF NOT EXISTS bookings (
      id         INT AUTO_INCREMENT PRIMARY KEY,
      court_id   INT          NOT NULL,
      date       DATE         NOT NULL,
      slot       VARCHAR(5)   NOT NULL,
      duration   INT          NOT NULL DEFAULT 60,
      name       VARCHAR(150) NOT NULL,
      phone      VARCHAR(30)  NOT NULL,
      email      VARCHAR(150),
      notes      TEXT,
      created_at DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY unique_slot (court_id, date, slot),
      FOREIGN KEY (court_id) REFERENCES courts(id) ON DELETE CASCADE
    )
  `);

  // Inserisci campo default se non esiste nessuno
  const [rows] = await pool.execute("SELECT COUNT(*) as n FROM courts");
  if (rows[0].n === 0) {
    await pool.execute("INSERT INTO courts (name, surface) VALUES (?, ?)", ["Campo 1", "Terra rossa"]);
  }

  console.log("✅ Database inizializzato");
  return pool;
}

module.exports = { initDB, getPool };
