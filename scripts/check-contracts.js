// Validates every OpenAPI file and compiles every JSON Schema. Run in CI and before commits.
const fs = require('fs');
const path = require('path');
const SwaggerParser = require('@apidevtools/swagger-parser');
const Ajv2020 = require('ajv/dist/2020');
const addFormats = require('ajv-formats');

(async () => {
  let failed = 0;
  const apiDir = path.join(__dirname, '..', 'contracts', 'openapi');
  for (const f of fs.readdirSync(apiDir).filter((x) => x.endsWith('.yaml'))) {
    try {
      const api = await SwaggerParser.validate(path.join(apiDir, f));
      console.log(`OK   openapi/${f} (${Object.keys(api.paths).length} paths)`);
    } catch (e) {
      failed++;
      console.error(`FAIL openapi/${f}: ${e.message}`);
    }
  }
  const ajv = new Ajv2020({ strict: true });
  addFormats(ajv);
  const schemaDir = path.join(__dirname, '..', 'contracts', 'schemas');
  for (const f of fs.readdirSync(schemaDir).filter((x) => x.endsWith('.json'))) {
    try {
      ajv.compile(JSON.parse(fs.readFileSync(path.join(schemaDir, f), 'utf8')));
      console.log(`OK   schemas/${f}`);
    } catch (e) {
      failed++;
      console.error(`FAIL schemas/${f}: ${e.message}`);
    }
  }
  process.exit(failed ? 1 : 0);
})();
