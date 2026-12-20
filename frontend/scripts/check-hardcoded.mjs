// Reports user-visible text written directly in components instead of t('...') keys.
// Usage: node scripts/check-hardcoded.mjs [files...]   (exit code 1 when something is found)
import ts from 'typescript';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const ATTRS = new Set(['label', 'title', 'placeholder', 'aria-label', 'alt', 'description', 'eyebrow', 'subtitle', 'hint', 'optional', 'summary', 'closeLabel', 'dismissLabel']);
const PROPS = new Set(['label', 'header', 'title', 'description', 'placeholder', 'hint']);
// Proper nouns, codes and symbols that are the same in every language.
const ALLOWED = /^(Waresens|OpenRouter|Ollama|PDF|CSV|JSON|URL|SMTP|Resend|IA|AI|SUPERADMIN|ID|MFA|QCM|QCU|N\/A|—|·|•|…|%|\+|-|×|\/|FR|EN|OK|[A-Z]{2,4}|\d+[a-z%]*)$/;
// Translation keys, e-mail/URL/path examples, technical identifiers and language endonyms.
const TECHNICAL = /^([a-z][\w]*(\.[\w-]+)+|[\w.+-]+@[\w.-]+|https?:\/\/\S*|\/[\S]*|[a-z0-9]+([-_/][a-z0-9.-]+)+|sk-[\w-]*…?|[a-z_]+(,[a-z_]+)+)$/;
const ENDONYMS = new Set(['Français', 'English', 'Español', 'Deutsch', 'Italiano', 'Português', 'Nederlands', 'Polski', 'Română', 'العربية', '简体中文', '中文', '日本語', 'Русский']);
const hasWords = text => /[A-Za-zÀ-ÿ]{2,}/.test(text) && !ALLOWED.test(text.trim()) && !TECHNICAL.test(text.trim()) && !ENDONYMS.has(text.trim());

function files(dir) {
  return readdirSync(dir).flatMap(name => { const path = join(dir, name); return statSync(path).isDirectory() ? (name === 'locales' ? [] : files(path)) : /\.tsx$/.test(name) && !/\.test\./.test(name) ? [path] : []; });
}
const targets = process.argv.slice(2).length ? process.argv.slice(2) : files('src');
const findings = [];
for (const file of targets) {
  if (readFileSync(file, 'utf8').includes('i18n-ignore-file')) continue;
  const sf = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const lines = sf.text.split('\n');
  const report = (node, text) => { const line = sf.getLineAndCharacterOfPosition(node.getStart()).line; if (lines[line].includes('i18n-ignore')) return; findings.push(`${file}:${sf.getLineAndCharacterOfPosition(node.getStart()).line + 1}  ${JSON.stringify(text.trim().slice(0, 70))}`); };
  const visit = node => {
    if (ts.isJsxText(node) && hasWords(node.text)) report(node, node.text);
    if (ts.isJsxAttribute(node) && node.initializer && ATTRS.has(node.name.getText(sf))) {
      const init = ts.isJsxExpression(node.initializer) ? node.initializer.expression : node.initializer;
      if (init && (ts.isStringLiteral(init) || ts.isNoSubstitutionTemplateLiteral(init)) && hasWords(init.text)) report(init, init.text);
    }
    if (ts.isPropertyAssignment(node) && PROPS.has(node.name.getText(sf)) && (ts.isStringLiteral(node.initializer) || ts.isNoSubstitutionTemplateLiteral(node.initializer)) && hasWords(node.initializer.text)) report(node.initializer, node.initializer.text);
    // Language branches belong in translation files, not in components.
    if (ts.isBinaryExpression(node) && [ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken].includes(node.operatorToken.kind)
        && /^(lang|locale|\w+\.lang)$/.test(node.left.getText(sf)) && ts.isStringLiteral(node.right) && /^(fr|en)$/.test(node.right.text)) report(node, node.getText(sf));
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && ['tr', 'text', 'words', 'pick'].includes(node.expression.text) && node.arguments.length >= 3) report(node, node.getText(sf));
    ts.forEachChild(node, visit);
  };
  visit(sf);
}
console.log(findings.join('\n'));
console.error(`${findings.length} hard-coded text(s) or language branch(es)`);
process.exit(findings.length ? 1 : 0);
