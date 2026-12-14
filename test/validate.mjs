// Validate Jira request/response bodies against the pruned Atlassian OpenAPI spec (test/jira-openapi.json).
import { readFileSync } from 'node:fs';
import Ajv from 'ajv';
import addFormats from 'ajv-formats';

const spec = JSON.parse(readFileSync(new URL('./jira-openapi.json', import.meta.url), 'utf8'));

const ajv = new Ajv({ strict: false, validateSchema: false, allErrors: true });
addFormats(ajv);
// Real Jira emits offsets like +0000, which strict RFC 3339 rejects.
ajv.addFormat('date-time', /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?(Z|[+-]\d\d:?\d\d)$/i);
ajv.addSchema(spec, 'spec');

const esc = (s) => s.replace(/~/g, '~0').replace(/\//g, '~1');
const cache = new Map();

function compiled(path, method, tail) {
  const key = `${method} ${path} ${tail}`;
  if (!cache.has(key)) {
    const ptr = `spec#/paths/${esc(path)}/${method}/${tail}`;
    cache.set(key, ajv.getSchema(ptr) ?? null);
  }
  return cache.get(key);
}

const fmt = (errs) => errs.map((e) => `${e.instancePath || '/'} ${e.message}`);

// Returns a list of violation strings; empty means valid.
export function validateResponse(method, pathTemplate, status, body) {
  method = method.toLowerCase();
  const op = spec.paths[pathTemplate]?.[method];
  if (!op) return [`${method.toUpperCase()} ${pathTemplate} is not in the spec`];
  const decl = op.responses[String(status)];
  if (!decl) {
    return status === 429 || status === 500 ? [] : [`status ${status} is not declared for ${method.toUpperCase()} ${pathTemplate}`];
  }
  if (!decl.content?.['application/json']?.schema) return [];
  if (status === 204 && (body === undefined || body === null)) return [];
  const validate = compiled(pathTemplate, method, `responses/${status}/content/${esc('application/json')}/schema`);
  if (!validate) return [];
  if (!validate(body)) return fmt(validate.errors);
  return issueFieldErrors(body.issues ?? (pathTemplate.endsWith('{issueIdOrKey}') ? [body] : []));
}

// IssueBean.fields is free-form in the spec, so check the well-known fields against their component schemas.
const FIELD_SCHEMAS = { status: 'StatusDetails', assignee: 'UserDetails', reporter: 'UserDetails' };

function issueFieldErrors(issues) {
  const errs = [];
  for (const issue of issues) {
    for (const [name, schema] of Object.entries(FIELD_SCHEMAS)) {
      const value = issue.fields?.[name];
      if (value === undefined || (value === null && name !== 'status')) continue;
      const validate = ajv.getSchema(`spec#/components/schemas/${schema}`);
      if (!validate(value)) errs.push(...fmt(validate.errors).map((e) => `${issue.key} fields.${name}${e}`));
    }
  }
  return errs;
}

export function validateRequest(method, pathTemplate, body) {
  method = method.toLowerCase();
  const op = spec.paths[pathTemplate]?.[method];
  if (!op?.requestBody) return [`${method.toUpperCase()} ${pathTemplate} has no request body in the spec`];
  const validate = compiled(pathTemplate, method, `requestBody/content/${esc('application/json')}/schema`);
  return validate(body) ? [] : fmt(validate.errors);
}
