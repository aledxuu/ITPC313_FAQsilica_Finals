// JSON Schema validation for canonical payloads (ADR-006).
// Producers validate before publishing; consumers validate on receipt.
const path = require('path');
const fs = require('fs');
const Ajv2020 = require('ajv/dist/2020');
const addFormats = require('ajv-formats');

const SCHEMA_DIR = process.env.SCHEMA_DIR || path.join(__dirname, '..', 'contracts', 'schemas');

const ajv = new Ajv2020({ allErrors: true, strict: false });
addFormats(ajv);

for (const file of fs.readdirSync(SCHEMA_DIR)) {
  if (file.endsWith('.json')) {
    ajv.addSchema(JSON.parse(fs.readFileSync(path.join(SCHEMA_DIR, file), 'utf8')));
  }
}

const BASE = 'https://faqsilica.local/schemas/';

function validate(schemaName, data) {
  const check = ajv.getSchema(BASE + schemaName + '.json');
  if (!check) throw new Error(`Unknown schema ${schemaName}`);
  const ok = check(data);
  return { ok, errors: ok ? [] : check.errors.map((e) => `${e.instancePath || '/'} ${e.message}`) };
}

// Maps each event type to the schema of its "data" part.
const EVENT_DATA_SCHEMA = {
  'activity.approved': 'activity-fund-request',
  'fund.released': 'fund-released',
  'activity.status-changed': 'status-changed',
  'liquidation.submitted': 'liquidation-submitted',
};

function validateEvent(message) {
  const envelope = validate('event-envelope', message);
  if (!envelope.ok) return envelope;
  const dataSchema = EVENT_DATA_SCHEMA[message.eventType];
  if (!dataSchema) return { ok: false, errors: [`Unknown eventType ${message.eventType}`] };
  return validate(dataSchema, message.data);
}

module.exports = { validate, validateEvent };
