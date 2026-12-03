// Mocked SIS: answers one question for AAWS, "is this student enrolled and in good standing?"
// Replaceable by a real SIS that implements contracts/openapi/sis.yaml (QA7).
const express = require('express');
const helmet = require('helmet');
const students = require('./students.json');
const { verifyJwt, authorize } = require('../shared/auth');
const { healthRoutes, requestLog } = require('../shared/http');

const SERVICE = 'sis-mock';
const PORT = Number(process.env.PORT || 3004);
const app = express();
app.use(helmet());
healthRoutes(app, { service: SERVICE });
app.use(requestLog(SERVICE));
app.use(verifyJwt);

app.get('/students/:studentId/status', authorize('service'), (req, res) => {
  if (!/^\d{4}-\d{5}$/.test(req.params.studentId)) {
    return res.status(400).json({ error: 'validation_error', message: 'studentId must look like 2023-00451' });
  }
  const s = students.find((x) => x.studentId === req.params.studentId);
  if (!s) return res.status(404).json({ error: 'not_found', message: 'Student not found' });
  return res.json(s);
});

app.use((req, res) => res.status(404).json({ error: 'not_found', message: 'No such route' }));
app.listen(PORT, () => console.log(JSON.stringify({ level: 'info', event: 'listening', service: SERVICE, port: PORT })));
