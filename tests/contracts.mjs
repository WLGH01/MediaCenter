import { readFileSync as read, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const source = (p) => read(p, 'utf8');
const baseline = [...source('REFACTOR_PLAN.md').matchAll(/^\| (GET|POST|PUT|DELETE) (\/\S+) /gm)].map(([, method, path]) => method + ' /api' + path);
assert.equal(new Set(baseline).size, 50);
const main = source('src/index.ts');
const paths = [...main.matchAll(/app\.(get|post)\('(\/api\/[^']+)'/g)].map(([, m, p]) => m.toUpperCase() + ' ' + p);
for (const name of readdirSync('src/routes')) {
    const prefix = '/api/' + name.replace('.ts', '');
    if (!main.includes("app.use('" + prefix + "'")) continue;
    for (const [, m, p] of source('src/routes/' + name).matchAll(/router\.(get|post|put|delete)\('([^']+)'/g)) paths.push(m.toUpperCase() + ' ' + prefix + (p === '/' ? '' : p));
}
for (const route of baseline) assert(paths.includes(route), route);
console.log('50 original routes present');
