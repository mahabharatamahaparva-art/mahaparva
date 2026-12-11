require('dotenv').config();
const express = require('express');
const path = require('path');
const { neon } = require('@neondatabase/serverless');

const app = express();
const sql = neon(process.env.DATABASE_URL);

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// Ensure table and columns exist
async function initDB() {
  await sql`
    CREATE TABLE IF NOT EXISTS students (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL,
      class_name TEXT NOT NULL,
      role_type TEXT DEFAULT 'student',
      attended BOOLEAN DEFAULT FALSE,
      entry_time TEXT,
      created_at TIMESTAMP DEFAULT NOW()
    )
  `;
  await sql`ALTER TABLE students ADD COLUMN IF NOT EXISTS entry_time TEXT`;
  await sql`ALTER TABLE students ADD COLUMN IF NOT EXISTS role_type TEXT DEFAULT 'student'`;
}
initDB().catch(console.error);

// 1. Get all entries
app.get('/api/students', async (req, res) => {
  try {
    const rows = await sql`
      SELECT id, name, class_name, COALESCE(role_type, 'student') AS role_type, attended, entry_time
      FROM students
      ORDER BY id DESC
    `;
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 2. Check for matching/similar names (e.g. "pratheek" matches "Pratheeksha")
app.get('/api/students/check', async (req, res) => {
  try {
    const name = (req.query.name || '').trim();
    if (!name) return res.json([]);
    const pattern = `%${name.toLowerCase()}%`;
    const rows = await sql`
      SELECT id, name, class_name, COALESCE(role_type, 'student') AS role_type, attended, entry_time
      FROM students
      WHERE LOWER(name) LIKE ${pattern}
      ORDER BY
        CASE WHEN LOWER(name) LIKE ${name.toLowerCase() + '%'} THEN 0 ELSE 1 END,
        id DESC
    `;
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 3. Add a new entry
app.post('/api/students', async (req, res) => {
  try {
    const { name, class_name, role_type, attended, entry_time } = req.body;
    const cleanRole = role_type === 'staff' ? 'staff' : 'student';
    const [student] = await sql`
      INSERT INTO students (name, class_name, role_type, attended, entry_time)
      VALUES (${name.trim()}, ${class_name.trim()}, ${cleanRole}, ${Boolean(attended)}, ${entry_time || ''})
      RETURNING *
    `;
    res.status(201).json(student);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 4. Mark an existing matching record as attended
app.patch('/api/students/:id/attend', async (req, res) => {
  try {
    const { id } = req.params;
    const { attended, entry_time } = req.body;
    const [updated] = await sql`
      UPDATE students
      SET attended = ${Boolean(attended)},
          entry_time = COALESCE(NULLIF(${entry_time || ''}, ''), entry_time)
      WHERE id = ${id}
      RETURNING *
    `;
    res.json(updated);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 5. Full Edit of an existing record
app.put('/api/students/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const { name, class_name, role_type, attended, entry_time } = req.body;
    const cleanRole = role_type === 'staff' ? 'staff' : 'student';
    const [updated] = await sql`
      UPDATE students
      SET name = ${name.trim()},
          class_name = ${class_name.trim()},
          role_type = ${cleanRole},
          attended = ${Boolean(attended)},
          entry_time = ${entry_time || ''}
      WHERE id = ${id}
      RETURNING *
    `;
    res.json(updated);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

if (process.env.NODE_ENV !== 'production') {
  const PORT = process.env.PORT || 3000;
  app.listen(PORT, () => console.log(`Server running on http://localhost:${PORT}`));
}

module.exports = app;