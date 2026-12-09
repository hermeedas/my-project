// ─── SQL STATEMENT SPLITTER (migration runner primitive) ─────────────────────
// PostgreSQL refuses `ALTER TYPE ... ADD VALUE` followed by a *use* of the new
// value inside the same transaction (error 55P04). The migration runner
// therefore sends each DDL statement on its own, which means it must split a
// plain .sql file into statements without relying on a driver feature.
//
// The rules that matter for this repository's migrations:
//
//   • `'...'` string literals may span several lines and may contain `;`,
//     `--` and `$$`. A quote closes a literal unless it is doubled (`''`),
//     which is PostgreSQL's escape for a literal quote.
//   • `$$ ... $$` (and `$tag$ ... $tag$`) bodies are single units — a
//     PL/pgSQL `DO` block contains many semicolons that must not split it.
//   • `--` comments run to end of line and are ignored wherever they appear,
//     except inside a string or a dollar-quoted body.
//   • `/* ... */` block comments nest in PostgreSQL and may contain a `;`.
//   • A trailing statement without `;` is still a statement.
//
// Everything is returned verbatim (comments included) so a statement can be
// logged or checksummed exactly as the operator wrote it.
//
// This module is intentionally dependency-free and deterministic: it is used
// by the migration runner, by the release rehearsal in CI, and by unit tests.

/** @typedef {{ text: string, startLine: number }} SqlStatement */

/**
 * Split a SQL script into executable statements.
 * @param {string} sqlText
 * @returns {string[]} trimmed, non-empty statements in source order
 */
export function splitSqlStatements(sqlText) {
  /** @type {string[]} */
  const statements = [];
  let current = "";
  let inDollar = false;
  let dollarTag = "";
  let inString = false;
  let inLineComment = false;
  let blockDepth = 0;

  for (let i = 0; i < sqlText.length; i += 1) {
    const ch = sqlText[i];
    const next = sqlText[i + 1];

    // ── Block comment (`/* ... */`, nesting allowed) ────────────────────────
    if (blockDepth > 0) {
      current += ch;
      if (ch === "*" && next === "/") {
        current += next;
        i += 1;
        blockDepth -= 1;
      } else if (ch === "/" && next === "*") {
        current += next;
        i += 1;
        blockDepth += 1;
      }
      continue;
    }

    // ── Line comment: everything up to the newline, including `;` ──────────
    if (inLineComment) {
      current += ch;
      if (ch === "\n") inLineComment = false;
      continue;
    }

    // ── Inside a dollar-quoted body: only the closing tag matters ──────────
    if (inDollar) {
      if (ch === "$" && sqlText.startsWith(dollarTag, i)) {
        current += dollarTag;
        i += dollarTag.length - 1;
        inDollar = false;
        dollarTag = "";
        continue;
      }
      current += ch;
      continue;
    }

    // ── Inside a single-quoted literal ─────────────────────────────────────
    if (inString) {
      current += ch;
      if (ch === "'") {
        // `''` is an escaped quote, not the end of the literal.
        if (next === "'") {
          current += next;
          i += 1;
        } else {
          inString = false;
        }
      }
      continue;
    }

    // ── Normal code ────────────────────────────────────────────────────────
    if (ch === "'") {
      inString = true;
      current += ch;
      continue;
    }
    if (ch === "-" && next === "-") {
      inLineComment = true;
      current += ch;
      continue;
    }
    if (ch === "/" && next === "*") {
      blockDepth = 1;
      current += ch;
      continue;
    }
    if (ch === "$") {
      const tag = readDollarTag(sqlText, i);
      if (tag) {
        inDollar = true;
        dollarTag = tag;
        current += tag;
        i += tag.length - 1;
        continue;
      }
    }
    if (ch === ";") {
      current += ch;
      const statement = current.trim();
      if (statement) statements.push(statement);
      current = "";
      continue;
    }
    current += ch;
  }

  const tail = current.trim();
  if (tail) statements.push(tail);
  return statements;
}

/**
 * Read a dollar-quote opening tag at `index` (e.g. `$$`, `$body$`).
 * Returns null when the `$` is just an operator or an identifier character.
 * @param {string} text
 * @param {number} index
 * @returns {string | null}
 */
function readDollarTag(text, index) {
  let cursor = index + 1;
  if (text[cursor] === "$") return "$$";
  const start = cursor;
  while (cursor < text.length && /[A-Za-z0-9_]/.test(text[cursor])) cursor += 1;
  if (cursor === start) return null;
  if (text[cursor] !== "$") return null;
  const tag = text.slice(index, cursor + 1);
  // PostgreSQL tags must start with a letter or underscore.
  if (!/^[A-Za-z_]/.test(tag.slice(1, -1))) return null;
  return tag;
}

/**
 * Split a migration file the way the runner does: the drizzle
 * `--> statement-breakpoint` marker first, then real statement boundaries.
 * @param {string} sqlText
 * @returns {string[]}
 */
export function splitMigrationFile(sqlText) {
  return sqlText
    .split("--> statement-breakpoint")
    .flatMap((chunk) => splitSqlStatements(chunk))
    .map((statement) => statement.trim())
    .filter(Boolean);
}
