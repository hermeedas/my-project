#!/usr/bin/env node
// ─── ONE-OFF A11Y CODEMOD: associate <label> with its control ──────────────
// Karixo's forms were written as:
//
//   <label className="…">حداقل امتیاز</label>
//   <select …>…</select>
//
// which renders a label that is not programmatically associated with any
// control, so screen readers announce the field as unlabelled.
//
// This script rewrites the *sibling* pattern to a nested one:
//
//   <label className="…">
//     <span className="sr-only">حداقل امتیاز</span>  ← no, see below
//   </label>
//
// Actually it uses the simplest correct transform: give the label an htmlFor
// and the control a matching id, both derived from a slug of the label text
// plus a per-file counter (guaranteeing uniqueness within a file).
//
// Only the narrow, unambiguous case is touched:
//   * a <label> WITHOUT htmlFor/id
//   * immediately followed (ignoring whitespace/comments) by a single
//     <input|select|textarea> opening tag that has no id
//
// Everything else is left for manual review.

import { readFileSync, writeFileSync } from "node:fs";

const files = process.argv.slice(2);
if (files.length === 0) {
  console.error("usage: node scripts/a11y-label-codemod.mjs <files...>");
  process.exit(1);
}

let totalChanged = 0;

for (const file of files) {
  const src = readFileSync(file, "utf8");
  let out = "";
  let cursor = 0;
  let counter = 0;
  let changed = 0;

  // <label ...>text</label> followed by an <input|select|textarea ...
  const labelRe = /<label\b([^>]*)>([\s\S]*?)<\/label>(\s*)(<(input|select|textarea)\b)/g;

  let m;
  while ((m = labelRe.exec(src)) !== null) {
    const [full, labelAttrs, labelInner, gap, ctrlOpen, ctrlTag] = m;

    // Skip when the label already targets a control, or the label is not a
    // plain text label (contains a nested control).
    if (/\bhtmlFor=/.test(labelAttrs) || /<(input|select|textarea)\b/.test(labelInner)) {
      continue;
    }

    // Find the control's opening tag bounds to check for an existing id.
    const ctrlStart = m.index + full.length - ctrlOpen.length;
    let i = ctrlStart;
    let depth = 0;
    let end = -1;
    for (; i < src.length; i++) {
      const ch = src[i];
      if (ch === "{") depth++;
      else if (ch === "}") depth--;
      else if (ch === ">" && depth === 0) {
        end = i;
        break;
      }
    }
    if (end === -1) continue;

    const ctrlAttrs = src.slice(ctrlStart + ctrlOpen.length, end);
    if (/\bid=/.test(ctrlAttrs)) continue;

    // Build a stable, unique id from the file name + counter.
    // Derived from the full path, not just the basename: dozens of files are
    // named page.tsx and two of them can render in the same document
    // (layout + page), so basename-only ids would collide.
    const base =
      file
        .replace(/^src\/(app|components)\//, "")
        .replace(/\.(tsx|jsx)$/, "")
        .replace(/[^a-zA-Z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .toLowerCase() || "field";
    const id = `${base}-f${++counter}`;

    out += src.slice(cursor, m.index);
    out += `<label${labelAttrs} htmlFor="${id}">${labelInner}</label>${gap}`;
    out += `${ctrlOpen} id="${id}"`;
    cursor = ctrlStart + ctrlOpen.length;
    changed++;

    labelRe.lastIndex = ctrlStart + ctrlOpen.length;
  }

  if (changed > 0) {
    out += src.slice(cursor);
    writeFileSync(file, out);
    console.log(`${String(changed).padStart(3)}  ${file}`);
    totalChanged += changed;
  }
}

console.log(`\nassociated ${totalChanged} label/control pair(s)`);
