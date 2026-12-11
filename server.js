require('dotenv').config();
const express = require('express');
const path = require('path');
const { neon } = require('@neondatabase/serverless');

const app = express();
const sql = neon(process.env.DATABASE_URL);

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// Ensure table exists on startup
async function initDB() {
  await sql`
    CREATE TABLE IF NOT EXISTS students (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL,
      class_name TEXT NOT NULL,
      attended BOOLEAN DEFAULT FALSE,
      created_at TIMESTAMP DEFAULT NOW()
    )
  `;
}
initDB().catch(console.error);

// 1. Get all students
app.get('/api/students', async (req, res) => {
  try {
    const rows = await sql`
      SELECT id, name, class_name, attended 
      FROM students 
      ORDER BY created_at DESC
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
      SELECT id, name, class_name, attended 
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
    const { name, class_name, attended } = req.body;
    const [student] = await sql`
      INSERT INTO students (name, class_name, attended)
      VALUES (${name.trim()}, ${class_name.trim()}, ${Boolean(attended)})
      RETURNING *
    `;
    res.status(201).json(student);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 4. Mark an existing student as attended
app.patch('/api/students/:id/attend', async (req, res) => {
  try {
    const { id } = req.params;
    const { attended } = req.body;
    const [updated] = await sql`
      UPDATE students 
      SET attended = ${Boolean(attended)} 
      WHERE id = ${id}
      RETURNING *
    `;
    res.json(updated);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Local server startup
if (process.env.NODE_ENV !== 'production') {
  const PORT = process.env.PORT || 3000;
  app.listen(PORT, () => console.log(`Server running on http://localhost:${PORT}`));
}

// Export for Vercel serverless
module.exports = app;
