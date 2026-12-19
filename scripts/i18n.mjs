// Liste les textes français de src/ (et les messages d'erreur du serveur) qui n'ont pas encore de
// traduction dans src/i18n/en*.json. Les parties variables sont notées {0}, {1}…
//   npm run i18n              affiche les textes manquants
//   npm run i18n -- fichier   les écrit dans ce fichier
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const FRENCH =
  /[àâçéèêëîïôûùœÀÂÇÉÈÊÎÔ«»’]|(^|[\s(])(le|la|les|un|une|des|du|de|ton|ta|tes|son|sa|ses|pas|est|sur|avec|pour|dans|ou|et|en|ce|cette|tu|il|au|aux|ne|plus|aucun|aucune|met|perd|gagne|joue|ajoute|donne|pioche|redresse|choisit|requise|face|sa|leur|carte|cartes|tour|joueur|partie|deck|main|vie|jouer|voir|choisir|annuler|fermer|retour|valider|passer|quitter|copier|oui|non)(?=$|[\s,.!?:)…'])/i;
const UI_ATTRS = new Set(['title', 'placeholder', 'aria-label', 'alt', 'label', 'confirmLabel', 'cancelLabel', 'message']);

const norm = (s) => s.replace(/\s+/g, ' ').trim();

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? walk(p) : /\.tsx?$/.test(e.name) && !e.name.endsWith('.d.ts') ? [p] : [];
  });
}

const found = new Map(); // texte -> fichier

function add(text, file, force = false) {
  const clean = norm(text);
  const literal = clean.replace(/\{\d+\}/g, '');
  if (!/[A-Za-zÀ-ÿ]{2}/.test(literal)) return;
  if (!force && !FRENCH.test(literal)) return;
  if (!found.has(clean)) found.set(clean, file);
}

/** Morceaux d'une expression : chaînes telles quelles, le reste en variable (null). */
function parts(node) {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return [node.text];
  if (ts.isTemplateExpression(node)) return [node.head.text, ...node.templateSpans.flatMap((s) => [null, s.literal.text])];
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const all = [...parts(node.left), ...parts(node.right)];
    if (all.some((p) => p !== null)) return all;
  }
  if (ts.isParenthesizedExpression(node)) return parts(node.expression);
  return [null];
}

function template(list) {
  let n = 0;
  return list.map((p) => (p === null ? `{${n++}}` : p)).join('');
}

const hasJsx = (node) => ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node) || ts.isJsxFragment(node) || !!ts.forEachChild(node, hasJsx);

function ignored(node) {
  const p = node.parent;
  if (!p) return false;
  if (ts.isImportDeclaration(p) || ts.isExportDeclaration(p) || ts.isLiteralTypeNode(p)) return true;
  if ((ts.isPropertyAssignment(p) || ts.isPropertySignature(p)) && p.name === node) return true;
  for (let a = node; a.parent; a = a.parent) {
    if (ts.isJsxAttribute(a.parent) && /^(className|style|d|viewBox|key)$/.test(a.parent.name.getText())) return true;
    if (ts.isCallExpression(a.parent) && /^console\.|querySelector|closest|matches$/.test(a.parent.expression.getText())) return true;
  }
  return false;
}

function visit(node, file) {
  if (ts.isJsxElement(node) || ts.isJsxFragment(node)) {
    let run = [];
    const flush = () => {
      if (run.some((p) => p !== null)) add(template(run), file, run.some((p) => p !== null && /[A-Za-zÀ-ÿ]{2}/.test(p)));
      run = [];
    };
    for (const child of node.children) {
      if (ts.isJsxText(child)) {
        // Comme JSX : les retours à la ligne et l'indentation autour disparaissent.
        const lines = child.text.split('\n');
        const text = lines
          .map((l, i) => (i > 0 ? l.replace(/^\s+/, '') : l))
          .map((l, i) => (i < lines.length - 1 ? l.replace(/\s+$/, '') : l))
          .filter(Boolean)
          .join(' ')
          .replace(/&apos;/g, "'")
          .replace(/&nbsp;/g, ' ');
        if (text) run.push(text);
      } else if (ts.isJsxExpression(child)) {
        if (!child.expression) continue;
        if (hasJsx(child.expression)) flush();
        else run.push(...parts(child.expression));
      } else flush();
    }
    flush();
  }
  if (ts.isJsxAttribute(node) && node.initializer && ts.isStringLiteral(node.initializer) && UI_ATTRS.has(node.name.getText())) {
    add(node.initializer.text, file, true);
  }
  const isString = ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateExpression(node);
  const isConcat = ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken;
  const inConcat = node.parent && ts.isBinaryExpression(node.parent) && node.parent.operatorToken.kind === ts.SyntaxKind.PlusToken;
  if ((isString || isConcat) && !inConcat && !ignored(node)) {
    const list = parts(node);
    // Les lignes du journal de partie sont toujours à traduire.
    const logged = ts.isCallExpression(node.parent) && node.parent.expression.getText() === 'log';
    if (list.some((p) => p !== null)) add(template(list), file, logged);
  }
  ts.forEachChild(node, (c) => visit(c, file));
}

for (const file of walk('src')) {
  const source = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
  visit(source, file);
}
for (const m of fs.readFileSync('supabase/schema.sql', 'utf8').matchAll(/raise exception '((?:[^']|'')*)'/g)) {
  add(m[1].replace(/''/g, "'").replace(/%/g, '{0}'), 'supabase/schema.sql', true);
}

const known = new Set(
  fs
    .readdirSync('src/i18n')
    .filter((f) => /^en.*\.json$/.test(f))
    .flatMap((f) => Object.keys(JSON.parse(fs.readFileSync(path.join('src/i18n', f), 'utf8'))))
    .map(norm),
);

const missing = [...found].filter(([text]) => !known.has(text));
let file = '';
const out = missing
  .map(([text, f]) => {
    const head = f === file ? '' : `\n## ${(file = f)}\n`;
    return head + text;
  })
  .join('\n');
if (process.argv[2]) fs.writeFileSync(process.argv[2], out);
else console.log(out);
console.error(`${missing.length} texte(s) sans traduction sur ${found.size}`);
