/**
 * Checks what a model wrote against the form that was asked. The server is asked for the same form, but a small model, or a server that ignores the option, can answer anything.
 * Only the part of JSON Schema used by AEGIS: type, required, properties, items, enum and sizes. Unknown fields are removed.
 */
const typeOf = (value) => (value === null ? 'null' : Array.isArray(value) ? 'array' : Number.isInteger(value) ? 'integer' : typeof value);
const matches = (type, value) => { const t = typeOf(value); return t === type || (type === 'number' && t === 'integer'); };

function checkObject(schema, value, path, errors) {
  for (const key of schema.required || []) if (value[key] === undefined) errors.push(`${path}.${key} is missing`);
  const known = Object.entries(schema.properties || {}).filter(([key]) => value[key] !== undefined);
  return Object.fromEntries(known.map(([key, child]) => [key, check(child, value[key], `${path}.${key}`, errors)]));
}

function checkArray(schema, value, path, errors) {
  if (value.length < (schema.minItems ?? 0)) errors.push(`${path} is too short`);
  return value.slice(0, schema.maxItems ?? value.length).map((item, i) => check(schema.items || {}, item, `${path}[${i}]`, errors));
}

function check(schema, value, path, errors) {
  if (schema.type && !matches(schema.type, value)) { errors.push(`${path} must be of type ${schema.type}`); return value; }
  if (schema.enum && !schema.enum.includes(value)) errors.push(`${path} must be one of ${schema.enum.join(', ')}`);
  if (schema.type === 'object') return checkObject(schema, value, path, errors);
  if (schema.type === 'array') return checkArray(schema, value, path, errors);
  if (schema.type === 'string') return schema.maxLength ? value.slice(0, schema.maxLength) : value;
  return value;
}

/** @returns {{ value: any, errors: string[] }} */
export function validateShape(schema, value) {
  const errors = [];
  const clean = check(schema, value, 'answer', errors);
  return { value: clean, errors };
}

/** JSON written by a model: alone, between ``` marks, or after its reasoning. `null` when there is none. */
export function readJson(text) {
  const answer = String(text).replace(/<think>[\s\S]*?<\/think>/g, '').trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(answer)?.[1];
  for (const candidate of [answer, fenced, answer.slice(answer.indexOf('{'), answer.lastIndexOf('}') + 1)]) {
    if (!candidate) continue;
    try { return JSON.parse(candidate); } catch { /* next form */ }
  }
  return null;
}
