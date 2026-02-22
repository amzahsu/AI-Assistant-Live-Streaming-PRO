import express from 'express';
import { createServer as createViteServer } from 'vite';
import Database from 'better-sqlite3';
import cors from 'cors';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer() {
  const app = express();
  const PORT = 3000;
  
  // Initialize SQLite Database
  const db = new Database('memory.db');
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      username TEXT PRIMARY KEY,
      comment_count INTEGER DEFAULT 0,
      last_seen DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);

  app.use(cors());
  app.use(express.json());

  // API Routes
  app.get('/api/user/:username', (req, res) => {
    const { username } = req.params;
    const user = db.prepare('SELECT * FROM users WHERE username = ?').get(username) as any;
    res.json(user || { username, comment_count: 0 });
  });

  app.post('/api/user/increment', (req, res) => {
    const { username } = req.body;
    const stmt = db.prepare(`
      INSERT INTO users (username, comment_count, last_seen)
      VALUES (?, 1, CURRENT_TIMESTAMP)
      ON CONFLICT(username) DO UPDATE SET
        comment_count = comment_count + 1,
        last_seen = CURRENT_TIMESTAMP
    `);
    stmt.run(username);
    const updatedUser = db.prepare('SELECT * FROM users WHERE username = ?').get(username) as any;
    res.json(updatedUser);
  });

  // Vite middleware for development
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(path.join(__dirname, 'dist')));
    app.get('*', (req, res) => {
      res.sendFile(path.join(__dirname, 'dist', 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();
