// One-off codemod: tr(lang, 'FR', 'EN') / text(lang, 'FR', 'EN') -> t(lang, 'ns.key', { vars }).
// Usage: node scripts/i18n-codemod.mjs [--write] <files...>
import ts from 'typescript';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, relative, basename } from 'node:path';

const write = process.argv.includes('--write');
const files = process.argv.slice(2).filter(arg => !arg.startsWith('--'));
const LOCALES = 'src/locales';
const load = lang => JSON.parse(readFileSync(`${LOCALES}/${lang}/common.json`, 'utf8'));
const fr = load('fr'), en = load('en');
const stats = { converted: 0, skipped: [], conflicts: [] };

const NS = { 'UsersPage': 'users', 'TeamsPage': 'teams', 'AssignmentsPage': 'assignments', 'SettingsPage': 'settings', 'LogsPage': 'logs',
  'OutboxPanel': 'outbox', 'NotificationsPage': 'notifications', 'ProfilePage': 'profile', 'ResultsPage': 'results', 'LearnerHome': 'learnerHome',
  'LearnerPages': 'learner', 'Lesson': 'lesson', 'CourseEditor': 'courseEditor', 'Management': 'management', 'AdminOverview': 'adminOverview',
  'Topbar': 'topbar', 'Sidebar': 'sidebar', 'App': 'app', 'LearningAssistant': 'assistant', 'ui': 'ui', 'Catalog': 'catalog',
  'InteractiveBlocks': 'interactive', 'ResumeVideo': 'video', 'AuthPages': 'auth' };
function namespaceOf(file) {
  const name = basename(file).replace(/\.tsx?$/, '');
  if (file.includes('/studio/')) return 'studio';
  if (file.includes('/superadmin/')) return 'superadmin';
  if (file.includes('/components/shared/')) return 'shared';
  if (file.includes('/components/ui/')) return 'ui';
  return NS[name] || name.charAt(0).toLowerCase() + name.slice(1);
}
function keyFrom(english) {
  const words = english.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\{\{\w+\}\}/g, ' ').replace(/[^A-Za-z0-9 ]+/g, ' ').trim().split(/\s+/).filter(Boolean).slice(0, 6);
  if (!words.length) return 'text';
  return words.map((w, i) => i === 0 ? w.toLowerCase() : w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()).join('').replace(/^(\d)/, 'n$1');
}
function placeholderName(expr, sf, used) {
  let name = ts.isIdentifier(expr) ? expr.text : ts.isPropertyAccessExpression(expr) ? expr.name.text : 'value';
  name = name.replace(/[^A-Za-z0-9]/g, '') || 'value';
  let candidate = name, n = 2;
  while (used.has(candidate) && used.get(candidate) !== expr.getText(sf)) candidate = name + n++;
  used.set(candidate, expr.getText(sf));
  return candidate;
}
function parts(node, sf) {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return { text: node.text, exprs: [] };
  if (ts.isTemplateExpression(node)) {
    const exprs = []; let text = node.head.text;
    for (const span of node.templateSpans) {
      if (ts.isConditionalExpression(span.expression)) return null; // inline plural/ternary: manual
      exprs.push(span.expression); text += '\u0000' + (exprs.length - 1) + '\u0000' + span.literal.text;
    }
    return { text, exprs };
  }
  return null;
}
function setKey(ns, key, frText, enText) {
  fr[ns] ??= {}; en[ns] ??= {};
  let candidate = key, n = 2;
  while (fr[ns][candidate] !== undefined && (fr[ns][candidate] !== frText || en[ns][candidate] !== enText)) candidate = key + n++;
  fr[ns][candidate] = frText; en[ns][candidate] = enText;
  return candidate;
}
function declaresT(node, ignoreLocalHelper) {
  for (let cur = node.parent; cur; cur = cur.parent) {
    if (ts.isFunctionLike(cur) && cur.parameters?.some(p => ts.isIdentifier(p.name) && p.name.text === 't')) return true;
    if (ts.isBlock(cur) || ts.isSourceFile(cur)) for (const st of cur.statements) if (ts.isVariableStatement(st) && st.declarationList.declarations.some(d => ts.isIdentifier(d.name) && d.name.text === 't' && !ignoreLocalHelper)) return true;
  }
  return false;
}

for (const file of files) {
  const source = readFileSync(file, 'utf8');
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  // Local bilingual helpers: `(fr, en) => lang === 'fr' ? fr : en` (closure) or `(lang, fr, en) => ...`.
  const helpers = new Map(), helperDecls = [];
  const isFrTest = cond => ts.isBinaryExpression(cond) && cond.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken && ts.isIdentifier(cond.left) && /^(lang|locale)$/.test(cond.left.text) && ts.isStringLiteral(cond.right) && cond.right.text === 'fr';
  const findHelpers = node => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer && ts.isArrowFunction(node.initializer)) {
      const fn = node.initializer, body = fn.body, params = fn.parameters.map(p => p.name.getText(sf));
      if (ts.isConditionalExpression(body) && isFrTest(body.condition) && [2, 3].includes(params.length)
          && body.whenTrue.getText(sf) === params[params.length - 2] && body.whenFalse.getText(sf) === params[params.length - 1]) {
        helpers.set(node.name.text, params.length);
        const stmt = node.parent.parent; if (ts.isVariableStatement(stmt) && node.parent.declarations.length === 1) helperDecls.push(stmt);
      }
    }
    ts.forEachChild(node, findHelpers);
  };
  findHelpers(sf);
  for (const name of ['tr', 'text']) if (!helpers.has(name)) helpers.set(name, 3);
  let ns = namespaceOf(file); if (typeof fr[ns] === 'string') ns += 'Page'; // never clash with a flat legacy key
  const edits = [];
  const visit = node => {
    const helperArity = ts.isCallExpression(node) && ts.isIdentifier(node.expression) ? helpers.get(node.expression.text) : undefined;
    const ternary = ts.isConditionalExpression(node) && isFrTest(node.condition) && parts(node.whenTrue, sf) && parts(node.whenFalse, sf);
    if ((helperArity && node.arguments.length === helperArity) || ternary) {
      const [langText, frArg, enArg] = ternary ? [node.condition.left.getText(sf), node.whenTrue, node.whenFalse]
        : helperArity === 3 ? [node.arguments[0].getText(sf), node.arguments[1], node.arguments[2]] : ['lang', node.arguments[0], node.arguments[1]];
      const a = parts(frArg, sf), b = parts(enArg, sf);
      const frSet = a && a.exprs.map(e => e.getText(sf)).sort().join('|'), enSet = b && b.exprs.map(e => e.getText(sf)).sort().join('|');
      if (!a || !b || frSet !== enSet) { stats.skipped.push(`${file}:${sf.getLineAndCharacterOfPosition(node.getStart()).line + 1} ${node.getText(sf).slice(0, 90)}`); }
      else {
        if (declaresT(node, helpers.get('t') === 2)) stats.conflicts.push(`${file}:${sf.getLineAndCharacterOfPosition(node.getStart()).line + 1}`);
        const used = new Map(), names = new Map();
        for (const expr of a.exprs) if (!names.has(expr.getText(sf))) names.set(expr.getText(sf), placeholderName(expr, sf, used));
        const render = (p) => p.text.replace(/\u0000(\d+)\u0000/g, (_, i) => '{{' + names.get(p.exprs[Number(i)].getText(sf)) + '}}');
        const frText = render(a), enText = render(b);
        const key = setKey(ns, keyFrom(enText), frText, enText);
        const values = [...names].map(([text, name]) => text === name ? name : `${name}: ${text}`);
        edits.push({ start: node.getStart(sf), end: node.getEnd(), text: `t(${langText}, '${ns}.${key}'${values.length ? ', { ' + values.join(', ') + ' }' : ''})` });
        stats.converted++;
      }
      return; // nested tr() inside arguments are handled with the outer call skipped or converted
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  if (!edits.length) continue;
  const remaining = name => { let found = false; const scan = n => { if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === name && !edits.some(e => n.getStart(sf) >= e.start && n.getEnd() <= e.end)) found = true; ts.forEachChild(n, scan); }; scan(sf); return found; };
  for (const stmt of helperDecls) { const name = stmt.declarationList.declarations[0].name.text; if (!remaining(name)) edits.push({ start: stmt.getFullStart(), end: stmt.getEnd(), text: '' }); }
  let out = source;
  for (const edit of edits.sort((x, y) => y.start - x.start)) out = out.slice(0, edit.start) + edit.text + out.slice(edit.end);
  // import { t } from '<rel>/i18n'
  const rel = relative(dirname(file), 'src/i18n').replace(/\\/g, '/');
  const spec = rel.startsWith('.') ? rel : './' + rel;
  const importRe = new RegExp(`import \\{([^}]*)\\} from '${spec.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}';`);
  const m = out.match(importRe);
  if (m) { if (!/\bt\b/.test(m[1])) out = out.replace(importRe, `import {${m[1].replace(/\s*$/, '')}, t } from '${spec}';`); }
  else { const lastImport = [...out.matchAll(/^import .*;$/gm)].pop(); const at = lastImport ? lastImport.index + lastImport[0].length : 0; out = out.slice(0, at) + `\nimport { t } from '${spec}';` + out.slice(at); }
  if (write) writeFileSync(file, out);
}
if (write) { for (const [lang, dict] of [['fr', fr], ['en', en]]) writeFileSync(`${LOCALES}/${lang}/common.json`, JSON.stringify(dict, null, 2) + '\n'); }
console.log(JSON.stringify({ converted: stats.converted, skipped: stats.skipped.length, conflicts: stats.conflicts.length }, null, 1));
if (process.argv.includes('--verbose')) { console.log('SKIPPED\n' + stats.skipped.join('\n')); console.log('CONFLICTS\n' + stats.conflicts.join('\n')); }
