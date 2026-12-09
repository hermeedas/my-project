#!/usr/bin/env node
// ─── ONE-OFF A11Y CODEMOD: aria-label for placeholder-only controls ────────
// Many Karixo search/filter inputs are rendered as an icon plus a bare input
// whose only human-readable text is its placeholder:
//
//   <Search className="absolute right-4 …" />
//   <input placeholder="جستجو در سوالات..." … />
//
// A placeholder is not an accessible name (it disappears on input and is
// ignored by several screen readers), so these fail
// jsx-a11y/control-has-associated-label. Where the placeholder text IS the
// intended label, promoting it to aria-label is the correct minimal fix.
//
// This script is deliberately *driven by the ESLint report* rather than by a
// broad regex: it only rewrites tags that ESLint actually flagged, so it can
// never touch a control that is already labelled correctly.
//
//   npx eslint src --config ./eslint.a11y.mjs -f json > report.json
//   node scripts/a11y-aria-label-codemod.mjs report.json
//
// Controls whose placeholder is not a plain string literal, or that have no
// placeholder at all, are listed as "skipped" for manual handling.

import { readFileSync, writeFileSync } from "node:fs";

const reportPath = process.argv[2];
if (!reportPath) {
  console.error("usage: node scripts/a11y-aria-label-codemod.mjs <eslint-report.json>");
  process.exit(1);
}

const RULE = "jsx-a11y/control-has-associated-label";
const report = JSON.parse(readFileSync(reportPath, "utf8"));

const skipped = [];
let fixed = 0;

for (const entry of report) {
  const targets = entry.messages
    .filter((m) => m.ruleId === RULE)
    .map((m) => ({ line: m.line, column: m.column }));
  if (targets.length === 0) continue;

  const file = entry.filePath;
  let src = readFileSync(file, "utf8");
  const lineStarts = [0];
  for (let i = 0; i < src.length; i++) if (src[i] === "\n") lineStarts.push(i + 1);

  // Work back-to-front so earlier offsets stay valid as we splice.
  targets.sort((a, b) => b.line - a.line || b.column - a.column);

  for (const t of targets) {
    const tagStart = lineStarts[t.line - 1] + (t.column - 1);
    if (src[tagStart] !== "<") {
      skipped.push(`${file}:${t.line} (not a tag start)`);
      continue;
    }

    // Scan to the end of the opening tag, ignoring '>' inside JSX braces.
    let depth = 0;
    let tagEnd = -1;
    for (let i = tagStart; i < src.length; i++) {
      const ch = src[i];
      if (ch === "{") depth++;
      else if (ch === "}") depth--;
      else if (ch === ">" && depth === 0) {
        tagEnd = i;
        break;
      }
    }
    if (tagEnd === -1) {
      skipped.push(`${file}:${t.line} (unterminated tag)`);
      continue;
    }

    const tag = src.slice(tagStart, tagEnd);
    const nameMatch = /^<([A-Za-z][A-Za-z0-9]*)/.exec(tag);
    const tagName = nameMatch ? nameMatch[1] : "?";

    if (/\baria-label[=\s]/.test(tag) || /\baria-labelledby=/.test(tag)) {
      skipped.push(`${file}:${t.line} <${tagName}> (already labelled)`);
      continue;
    }

    const ph = /\bplaceholder="([^"]+)"/.exec(tag);
    if (!ph) {
      skipped.push(`${file}:${t.line} <${tagName}> (no literal placeholder)`);
      continue;
    }

    // Trim trailing ellipsis/dots so the announced name reads as a label.
    const label = ph[1].replace(/[.\u2026]+$/u, "").trim();
    // Insert BEFORE the self-closing slash, otherwise `<input … />` becomes
    // `<input … / aria-label="…">` which is a syntax error.
    let insertAt = tagEnd;
    while (insertAt > tagStart && /\s/.test(src[insertAt - 1])) insertAt--;
    if (src[insertAt - 1] === "/") insertAt--;
    const pad = /\s/.test(src[insertAt - 1]) ? "" : " ";
    src = src.slice(0, insertAt) + `${pad}aria-label="${label}" ` + src.slice(insertAt);
    fixed++;
  }

  writeFileSync(file, src);
}

console.log(`added aria-label to ${fixed} control(s)\n`);
if (skipped.length) {
  console.log(`${skipped.length} location(s) need manual review:`);
  for (const s of skipped) console.log("  " + s.replace(process.cwd() + "/", ""));
}
