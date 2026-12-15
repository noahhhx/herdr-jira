// Validate Jira request/response bodies against the pruned Atlassian OpenAPI spec (test/jira-openapi.json).
import { readFileSync } from 'node:fs';
import Ajv from 'ajv';
import addFormats from 'ajv-formats';

const load = (f) => JSON.parse(readFileSync(new URL(f, import.meta.url), 'utf8'));
// Two published specs: Jira platform v3 and Jira Software (agile). Their schema names don't clash, so merge them.
const platform = load('./jira-openapi.json');
const agile = load('./jira-agile-openapi.json');
// Observed on a live site: board configuration's location carries key, id, self and name, which the spec forbids.
delete agile.paths['/rest/agile/1.0/board/{boardId}/configuration'].get.responses[200].content['application/json'].schema.properties.location.additionalProperties;
// The assign endpoint's text says a null accountId unassigns, but its request schema is the User schema, which wants a string. Allow null in a copy.
platform.paths['/rest/api/3/issue/{issueIdOrKey}/assignee'].put.requestBody.content['application/json'].schema = {
  type: 'object',
  additionalProperties: false,
  properties: { accountId: { type: ['string', 'null'] } },
};
const spec = {
  ...platform,
  paths: { ...platform.paths, ...agile.paths },
  components: { schemas: { ...platform.components.schemas, ...agile.components.schemas } },
};

// The agile spec publishes only an example, no schema, for these responses; describe them here from the docs.
const SUPPLEMENT = {
  'get /rest/agile/1.0/board/{boardId}/sprint': {
    type: 'object',
    required: ['values', 'isLast'],
    properties: {
      isLast: { type: 'boolean' },
      values: {
        type: 'array',
        items: {
          type: 'object',
          required: ['id', 'name', 'state'],
          properties: { id: { type: 'integer' }, name: { type: 'string' }, state: { enum: ['future', 'active', 'closed'] } },
        },
      },
    },
  },
  'get /rest/agile/1.0/sprint/{sprintId}/issue': { $ref: 'spec#/components/schemas/SearchResults' },
};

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
  const supplement = status === 200 ? SUPPLEMENT[`${method} ${pathTemplate}`] : undefined;
  if (!supplement && !decl.content?.['application/json']?.schema) return [];
  if (status === 204 && (body === undefined || body === null)) return [];
  const validate = supplement
    ? (cache.get(`supp ${method} ${pathTemplate}`) ?? cache.set(`supp ${method} ${pathTemplate}`, ajv.compile(supplement)).get(`supp ${method} ${pathTemplate}`))
    : compiled(pathTemplate, method, `responses/${status}/content/${esc('application/json')}/schema`);
  if (!validate) return [];
  if (!validate(body)) return fmt(validate.errors);
  return issueFieldErrors(body.issues ?? (pathTemplate.endsWith('{issueIdOrKey}') ? [body] : []));
}

// IssueBean.fields is free-form in the spec, so check the well-known fields against their component schemas.
const FIELD_SCHEMAS = { status: 'StatusDetails', assignee: 'UserDetails', reporter: 'UserDetails', comment: 'PageOfComments' };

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
