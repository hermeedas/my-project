#!/usr/bin/env node
// Static discovery aid for the `public.users` access-boundary review.
// It records Drizzle table operations and raw SQL references; it does not infer
// runtime authorization or prove that a query is safe. Run: node scripts/audit-users-access.mjs

import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import ts from "typescript";

const root = process.cwd();
const sourceRoots = [path.join(root, "src"), path.join(root, "scripts")];
const operations = new Set(["from", "innerJoin", "leftJoin", "rightJoin", "fullJoin", "insert", "update", "delete"]);

function sourceFiles(directory) {
  const found = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      if (!new Set(["node_modules", ".next", "dist", "build", ".build", "coverage"]).has(entry.name)) found.push(...sourceFiles(full));
    } else if (/\.(?:tsx?|jsx?|mjs|cjs)$/.test(entry.name)) found.push(full);
  }
  return found.sort();
}

function operationCategory(relative) {
  if (/(^|\/)tests\//.test(relative)) return "test-only";
  if (/\/api\/auth\/(otp|recovery|webauthn)/.test(relative)) return "pre-authentication";
  if (/\/api\/admin\//.test(relative) || /staff-provisioning|super-admin-bootstrap|staff-auth/.test(relative)) return "staff-or-administration";
  if (/\/api\/users\/profile|\/api\/specialists\/me/.test(relative)) return "authenticated-owner";
  if (/\/api\/(specialists|explore)/.test(relative) || /specialistSearch/.test(relative)) return "public-discovery";
  if (/\/api\/finance\//.test(relative)) return "finance-workflow";
  if (/ticket|chat|report|notification/.test(relative)) return "relationship-or-service-workflow";
  return "application-service-review";
}

function nearestFunction(node) {
  for (let current = node.parent; current; current = current.parent) {
    if (ts.isFunctionDeclaration(current) || ts.isMethodDeclaration(current) || ts.isFunctionExpression(current) || ts.isArrowFunction(current)) {
      const name = current.name?.getText() ?? "<anonymous>";
      return { name, body: current.body?.getText() ?? "" };
    }
  }
  return { name: "<module-scope>", body: "" };
}

function fieldsFromObject(node) {
  if (!node || !ts.isObjectLiteralExpression(node)) return [];
  return node.properties.map((property) => {
    if (ts.isPropertyAssignment(property) || ts.isShorthandPropertyAssignment(property)) return property.name?.getText() ?? "<spread>";
    return "<computed-or-spread>";
  });
}

function hasUsersReference(node, visited, initializers) {
  let found = false;
  function visit(child) {
    if (found) return;
    if (ts.isPropertyAccessExpression(child) && child.expression.getText() === "users") { found = true; return; }
    if (ts.isIdentifier(child) && !visited.has(child.text)) {
      visited.add(child.text);
      const initializer = initializers.get(child.text);
      if (initializer) visit(initializer);
    }
    ts.forEachChild(child, visit);
  }
  visit(node);
  return found;
}

function scanFile(filename) {
  const text = readFileSync(filename, "utf8");
  const scriptKind = filename.endsWith(".tsx") ? ts.ScriptKind.TSX : /\.ts$/.test(filename) ? ts.ScriptKind.TS : ts.ScriptKind.JS;
  const source = ts.createSourceFile(filename, text, ts.ScriptTarget.Latest, true, scriptKind);
  const relative = path.relative(root, filename).split(path.sep).join("/");
  const variableInitializers = new Map();
  function collectVariables(node) {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) variableInitializers.set(node.name.text, node.initializer);
    ts.forEachChild(node, collectVariables);
  }
  collectVariables(source);
  const calls = [];
  function visit(node) {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
      const operation = node.expression.name.text;
      if (operations.has(operation) && node.arguments[0]?.getText(source) === "users") {
        let statement = node;
        while (statement.parent && !ts.isStatement(statement)) statement = statement.parent;
        const containingFunction = nearestFunction(node);
        const usedColumns = new Set();
        const projections = [];
        const resolvedIdentifiers = new Set();
        function inspect(child) {
          if (ts.isPropertyAccessExpression(child) && child.expression.getText(source) === "users") usedColumns.add(child.name.text);
          if (ts.isIdentifier(child) && variableInitializers.has(child.text) && !resolvedIdentifiers.has(child.text)) {
            resolvedIdentifiers.add(child.text);
            const initializer = variableInitializers.get(child.text);
            if (initializer && hasUsersReference(initializer, new Set(), variableInitializers)) inspect(initializer);
          }
          if (ts.isCallExpression(child) && ts.isPropertyAccessExpression(child.expression) && ["select", "set", "values"].includes(child.expression.name.text)) {
            const argument = child.arguments[0];
            const resolved = argument && ts.isIdentifier(argument) ? variableInitializers.get(argument.text) : argument;
            projections.push({
              method: child.expression.name.text,
              fields: fieldsFromObject(resolved),
              wildcard: child.expression.name.text === "select" && child.arguments.length === 0,
              reference: argument && ts.isIdentifier(argument) ? argument.text : null,
            });
            if (resolved && resolved !== argument) inspect(resolved);
          }
          ts.forEachChild(child, inspect);
        }
        inspect(statement);
        const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
        const functionText = containingFunction.body;
        for (const projection of projections) {
          const argumentName = projection.reference;
          if (argumentName && ["set", "values"].includes(projection.method)) {
            const assigned = new Set();
            function collectAssigned(child) {
              if (ts.isBinaryExpression(child) && child.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
                  ts.isPropertyAccessExpression(child.left) && child.left.expression.getText(source) === argumentName) {
                assigned.add(child.left.name.text);
              }
              ts.forEachChild(child, collectAssigned);
            }
            const bodyNode = (() => {
              for (let current = node.parent; current; current = current.parent) {
                if (ts.isFunctionDeclaration(current) || ts.isMethodDeclaration(current) || ts.isFunctionExpression(current) || ts.isArrowFunction(current)) return current.body;
              }
              return undefined;
            })();
            if (bodyNode) collectAssigned(bodyNode);
            projection.assignedProperties = [...assigned].sort();
          }
        }
        calls.push({
          kind: "drizzle",
          file: relative,
          line,
          operation,
          category: operationCategory(relative),
          function: containingFunction.name,
          referencedColumns: [...usedColumns].filter((column) => column !== "$inferInsert").sort(),
          wildcardProjection: projections.some((projection) => projection.method === "select" && projection.wildcard),
          writeProjections: projections.filter((projection) => ["set", "values"].includes(projection.method)),
          identityHints: ["withRlsUserTransaction", "runWithRlsUserIdentity", "requireCallerUser", "requireStaffPermission", "withStaffPermission", "callerUser", "currentRlsUserIdentity"]
            .filter((hint) => functionText.includes(hint)),
        });
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(source);

  const rawSqlPattern = /\b(?:FROM|JOIN|UPDATE|INSERT\s+INTO|DELETE\s+FROM)\s+(?:public\.)?users\b/gi;
  const rawSql = [];
  for (const match of text.matchAll(rawSqlPattern)) {
    const line = text.slice(0, match.index).split("\n").length;
    rawSql.push({ kind: "raw-sql-candidate", file: relative, line, sqlVerb: match[0].trim().split(/\s+/)[0].toUpperCase(), category: operationCategory(relative) });
  }
  return { calls, rawSql };
}

const files = sourceRoots.flatMap(sourceFiles).sort();
const results = files.map(scanFile);
const drizzle = results.flatMap((result) => result.calls);
const rawSql = results.flatMap((result) => result.rawSql);
const product = drizzle.filter((entry) => entry.category !== "test-only");
const summarize = (entries) => Object.fromEntries([...operations].map((operation) => [operation, entries.filter((entry) => entry.operation === operation).length]));
const report = {
  caveat: "Static discovery only; raw SQL candidates need source inspection, and category/identity hints are heuristics, not authorization proofs.",
  counts: { typescriptFiles: files.length, drizzleAll: summarize(drizzle), drizzleProduct: summarize(product), rawSqlCandidates: rawSql.length },
  drizzle,
  rawSql,
};

if (process.argv.includes("--json")) console.log(JSON.stringify(report, null, 2));
else {
  console.log("public.users static-access discovery (not an authorization proof)");
  console.log(JSON.stringify(report.counts, null, 2));
  console.log("Direct Drizzle sites by product file:");
  const grouped = new Map();
  for (const entry of product) {
    const group = grouped.get(entry.file) ?? [];
    group.push(entry);
    grouped.set(entry.file, group);
  }
  for (const [file, entries] of grouped) {
    const counts = summarize(entries);
    const accesses = entries.map((entry) => `${entry.operation}@${entry.line}${entry.wildcardProjection ? "[*]" : `[${entry.referencedColumns.join(",")}]`}`).join("; ");
    console.log(`- ${file}: ${JSON.stringify(counts)} — ${accesses}`);
  }
  console.log(`Raw SQL candidate sites: ${rawSql.length} (review JSON output for lines)`);
}
