import Database from 'better-sqlite3';

let localDb: Database.Database | undefined;

export function getDb() {
  if (process.env.VERCEL || process.env.SUPABASE_URL) {
    throw new Error('SQLite is available only in standalone local mode.');
  }
  return localDb ??= new Database('danang_green.db');
}

export function closeLocalDb() {
  localDb?.close();
  localDb = undefined;
}

export const initDb = () => {
  const db = getDb();
  // Users table
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT UNIQUE,
      password TEXT,
      role TEXT, -- 'admin', 'district_manager', 'ward_manager', 'school_manager', 'department_manager', 'environment_department'
      area TEXT, -- e.g., 'Hai Chau', 'Son Tra', 'Hoa Vang'
      organizationName TEXT,
      email TEXT,
      phone TEXT,
      status TEXT DEFAULT 'active',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);

  // Migration: Add columns if they don't exist
  try {
    db.exec("ALTER TABLE users ADD COLUMN organizationName TEXT");
  } catch (e) {}
  try {
    db.exec("ALTER TABLE users ADD COLUMN email TEXT");
  } catch (e) {}
  try {
    db.exec("ALTER TABLE users ADD COLUMN phone TEXT");
  } catch (e) {}
  try {
    db.exec("ALTER TABLE users ADD COLUMN status TEXT DEFAULT 'active'");
  } catch (e) {}
  try {
    db.exec("ALTER TABLE users ADD COLUMN created_at DATETIME DEFAULT CURRENT_TIMESTAMP");
  } catch (e) {}

  // Reports table
  db.exec(`
    CREATE TABLE IF NOT EXISTS reports (
      id TEXT PRIMARY KEY,
      mediaUrl TEXT,
      mediaType TEXT,
      latitude REAL,
      longitude REAL,
      userDescription TEXT,
      issueType TEXT,
      description TEXT,
      priority TEXT,
      solution TEXT,
      isIssuePresent INTEGER, -- boolean stored as 0/1
      status TEXT,
      timestamp TEXT,
      area TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);

  try {
    db.exec("ALTER TABLE reports ADD COLUMN created_at DATETIME DEFAULT CURRENT_TIMESTAMP");
  } catch (e) {}

  // Notifications table
  db.exec(`
    CREATE TABLE IF NOT EXISTS notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      userId INTEGER,
      reportId TEXT,
      message TEXT,
      type TEXT, -- 'new_report', 'status_update', 'emergency'
      isRead INTEGER DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY(userId) REFERENCES users(id),
      FOREIGN KEY(reportId) REFERENCES reports(id)
    )
  `);

  // Orders table
  db.exec(`
    CREATE TABLE IF NOT EXISTS orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      userId INTEGER,
      productName TEXT NOT NULL,
      quantity INTEGER NOT NULL,
      address TEXT NOT NULL,
      phone TEXT NOT NULL,
      status TEXT DEFAULT 'pending',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY(userId) REFERENCES users(id)
    )
  `);

};
