require('dotenv').config();
const express = require('express');
const path = require('path');
const { neon } = require('@neondatabase/serverless');

const app = express();
const sql = neon(process.env.DATABASE_URL);

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// Ensure table and entry_time column exist
async function initDB() {
  await sql`
    CREATE TABLE IF NOT EXISTS students (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL,
      class_name TEXT NOT NULL,
      attended BOOLEAN DEFAULT FALSE,
      entry_time TEXT,
      created_at TIMESTAMP DEFAULT NOW()
    )
  `;
  // Safely add entry_time if upgrading from the earlier table
  await sql`
    ALTER TABLE students ADD COLUMN IF NOT EXISTS entry_time TEXT
  `;
}
initDB().catch(console.error);

// 1. Get all students
app.get('/api/students', async (req, res) => {
  try {
    const rows = await sql`
      SELECT id, name, class_name, attended, entry_time 
      FROM students 
      ORDER BY id DESC
    `;
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 2. Check for duplicate names (case-insensitive)
app.get('/api/students/check', async (req, res) => {
  try {
    const name = (req.query.name || '').trim();
    if (!name) return res.json([]);
    const rows = await sql`
      SELECT id, name, class_name, attended, entry_time 
      FROM students 
      WHERE LOWER(name) = LOWER(${name})
      ORDER BY id DESC
    `;
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 3. Add a new student
app.post('/api/students', async (req, res) => {
  try {
    const { name, class_name, attended, entry_time } = req.body;
    const [student] = await sql`
      INSERT INTO students (name, class_name, attended, entry_time)
      VALUES (${name.trim()}, ${class_name.trim()}, ${Boolean(attended)}, ${entry_time || ''})
      RETURNING *
    `;
    res.status(201).json(student);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 4. Mark an existing duplicate student as attended (and update timestamp)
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

// 5. Full Edit of an existing student record
app.put('/api/students/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const { name, class_name, attended, entry_time } = req.body;
    const [updated] = await sql`
      UPDATE students 
      SET name = ${name.trim()},
          class_name = ${class_name.trim()},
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