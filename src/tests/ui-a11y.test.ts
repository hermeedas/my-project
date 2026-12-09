// ─── KARIXO UI ACCESSIBILITY CONTRACT SUITE (P7) ───────────────────────────
// The P7 phase swapped the behaviour layer of the a11y-critical primitives
// (Modal / Drawer / ConfirmDialog / Select / Tabs / Toast) to Radix UI while
// keeping the Karixo public API, styling and call sites unchanged. This suite
// pins the CONTRACT that swap must keep:
//
//   1. Radix primitives are actually used (imports + JSX wiring).
//   2. The hand-rolled focus-trap / scroll-lock / focus-restore code is gone
//      (Radix Dialog owns it now).
//   3. Public props/behaviour shims behave identically (Select "" option,
//      onChange event shape, Tabs onChange mapping, toast registry).
//   4. Geometry classes (centering, drawer side, mobile inset) are preserved
//      so the RTL geometry E2E assertions keep passing.
//   5. DropdownPanel is intentionally NOT migrated (documented deviation):
//      Radix DropdownMenu is menu-semantics and cannot host SearchPicker's
//      listbox-with-searchbox interaction without a behaviour regression.
//
// Real-browser axe scans + keyboard-only flows live in e2e/a11y.spec.ts.
//
// Run with: node --env-file=.env.local ./node_modules/tsx/dist/cli.mjs src/tests/ui-a11y.test.ts

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { toInternalValue, toExternalValue } from "@/components/ui/Select";
import { createToastId } from "@/components/ui/Toast";

let passed = 0;
let failed = 0;

function check(name: string, ok: boolean, extra?: unknown) {
  if (ok) {
    passed++;
    console.log(`✅ ${name}`);
  } else {
    failed++;
    console.log(`❌ ${name}`, extra ?? "");
  }
}

const ROOT = join(process.cwd());
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");

const modalSrc = read("src/components/ui/Modal.tsx");
const drawerSrc = read("src/components/ui/Drawer.tsx");
const confirmSrc = read("src/components/ui/ConfirmDialog.tsx");
const selectSrc = read("src/components/ui/Select.tsx");
const tabsSrc = read("src/components/ui/Tabs.tsx");
const toastSrc = read("src/components/ui/Toast.tsx");
const dropdownSrc = read("src/components/ui/DropdownPanel.tsx");

console.log("🎯 Karixo UI Accessibility Contract (P7)");
console.log("=========================================");

// ─── 1. Radix wiring: Dialog (Modal + Drawer) ───────────────────────────────
check("Modal imports @radix-ui/react-dialog", modalSrc.includes('from "@radix-ui/react-dialog"'));
check("Modal renders Dialog.Root/Portal/Overlay/Content", ["Root", "Portal", "Overlay", "Content"].every((p) => modalSrc.includes(`Dialog.${p}`)));
check("Modal renders Dialog.Title + Dialog.Close", modalSrc.includes("Dialog.Title") && modalSrc.includes("Dialog.Close"));
check("Drawer imports @radix-ui/react-dialog", drawerSrc.includes('from "@radix-ui/react-dialog"'));
check("Drawer renders Dialog.Root/Portal/Overlay/Content", ["Root", "Portal", "Overlay", "Content"].every((p) => drawerSrc.includes(`Dialog.${p}`)));

// ─── 2. Hand-rolled focus/scroll code removed (Radix owns it now) ──────────
for (const [name, src] of [
  ["Modal", modalSrc],
  ["Drawer", drawerSrc],
] as const) {
  check(`${name}: no manual window keydown trap`, !src.includes('addEventListener("keydown"'));
  check(`${name}: no manual body scroll lock`, !src.includes('body.style.overflow'));
  check(`${name}: no manual focus restore`, !src.includes("previouslyFocused"));
  check(`${name}: no FOCUSABLE selector string`, !src.includes("FOCUSABLE"));
  check(`${name}: no useRef/useEffect focus plumbing`, !src.includes("panelRef"));
}

// ─── 3. Public API preserved ─────────────────────────────────────────────────
check("Modal keeps props open/onClose/title/ariaLabel/size/showClose", [
  "open: boolean",
  "onClose: () => void",
  "title?: string",
  "ariaLabel?: string",
  'size?: "sm" | "md" | "lg" | "xl"',
  "showClose?: boolean",
].every((p) => modalSrc.includes(p)));
check("Modal size map intact (sm/md/lg/xl)", ["max-w-sm", "max-w-md", "max-w-lg", "max-w-xl"].every((c) => modalSrc.includes(c)));
check("Modal keeps mobile inset parity (w-[calc(100vw-2rem)])", modalSrc.includes("w-[calc(100vw-2rem)]"));
check("Modal sr-only Title fallback for ariaLabel-only dialogs", modalSrc.includes('className="sr-only"'));
check("Drawer keeps props open/onClose/title/side/size", [
  "side?: \"left\" | \"right\"",
  'size?: "sm" | "md" | "lg"',
].every((p) => drawerSrc.includes(p)));
check("Drawer side geometry preserved (right→right-0, left→left-0)", drawerSrc.includes('"right-0 border-l border-border') && drawerSrc.includes('"left-0 border-r border-border'));

// ConfirmDialog still composes Modal with the ariaLabel contract (E2E: same
// confirm/cancel semantics — confirm button first, cancel second).
check("ConfirmDialog still wraps <Modal", confirmSrc.includes("<Modal"));
check("ConfirmDialog passes ariaLabel + hidden title + no close X", confirmSrc.includes('ariaLabel={title}') && confirmSrc.includes('title=""') && confirmSrc.includes("showClose={false}"));
const confirmButtons = confirmSrc.match(/<Button\s/g) ?? [];
check("ConfirmDialog keeps confirm-then-cancel button order", confirmSrc.indexOf("onClick={onConfirm}") < confirmSrc.indexOf("onClick={onClose}") && confirmButtons.length === 2);

// ─── 4. Select shim ("" option + native event shape) ─────────────────────────
check("Select imports @radix-ui/react-select", selectSrc.includes('from "@radix-ui/react-select"'));
check("Select renders Root/Trigger/Portal/Content/Item", ["Root", "Trigger", "Portal", "Content", "Item"].every((p) => selectSrc.includes(`SelectPrimitive.${p}`)));
check('toInternalValue("") → sentinel ("" option stays selectable)', toInternalValue("") !== "" && toInternalValue("new") === "new");
check("toExternalValue(sentinel) → \"\"", toExternalValue(toInternalValue("")) === "");
check("Select onChange keeps native event shape (e.target.value)", selectSrc.includes("target: { value: toExternalValue(next) }"));
check("Select uses Radix Label for the field label", selectSrc.includes('from "./Label"') && selectSrc.includes("<Label htmlFor={selectId}"));
check("Select keeps placeholder fallback only when no \"\" option", selectSrc.includes("showPlaceholder") && selectSrc.includes("!hasEmptyOption"));
check("Select content width matches trigger width", selectSrc.includes("w-[var(--radix-select-trigger-width)]"));
check("Select keeps error/hint/aria-describedby wiring", selectSrc.includes("aria-describedby") && selectSrc.includes("`${selectId}-error`"));

// ─── 5. Tabs (Radix Tabs, single children panel) ─────────────────────────────
check("Tabs imports @radix-ui/react-tabs", tabsSrc.includes('from "@radix-ui/react-tabs"'));
check("Tabs renders Root/List/Trigger/Content", ["Root", "List", "Trigger", "Content"].every((p) => tabsSrc.includes(`TabsPrimitive.${p}`)));
check('Tabs tablist keeps aria-label="فیلترها"', tabsSrc.includes('aria-label="فیلترها"'));
check("Tabs maps onValueChange → onChange(id)", tabsSrc.includes("onChange?.(tabId)"));
check("Tabs panel keeps mt-4 wrapper", tabsSrc.includes('className="mt-4 outline-none"'));
// Selected badge sits on the blue accent pill: white-on-white/20 blends to
// ≈3.6:1 (WCAG fail) — a dark overlay keeps the count legible (7.9:1).
check("Tabs count badge is selected-aware", tabsSrc.includes('selected ? "bg-black/25" : "bg-surface-hover"'));

// ─── 6. Toast (Radix Toast + registry) ───────────────────────────────────────
check("Toast imports @radix-ui/react-toast", toastSrc.includes('from "@radix-ui/react-toast"'));
check("Toast renders Provider/Viewport/Root/Description/Close", ["Provider", "Viewport", "Root", "Description", "Close"].every((p) => toastSrc.includes(`ToastPrimitive.${p}`)));
check("showToast dispatches to newest registered container (stack)", toastSrc.includes("toastHandlers[toastHandlers.length - 1]"));
check("Toast duration is per-toast and auto-dismisses via onOpenChange", toastSrc.includes("toast.duration ?? 4000") && toastSrc.includes("onOpenChange"));
check("Toast keeps live-region viewport classes (fixed top-4 left-4 z-[100])", toastSrc.includes("fixed top-4 left-4 z-[100]"));
check("createToastId is unique across calls", createToastId() !== createToastId() && createToastId().startsWith("toast_"));

// ─── 7. DropdownPanel: documented deviation (NOT migrated to Radix) ─────────
// Radix DropdownMenu is menu-semantics; SearchPicker needs a listbox with an
// embedded searchbox + roving focus + aria-activedescendant. Migrating would
// be a behaviour regression, so the portal chrome stays as-is (already
// portal-rendered, Escape + outside-click, explicit role/aria-label/id).
check("DropdownPanel keeps its portal chrome (documented deviation)", dropdownSrc.includes("createPortal") && dropdownSrc.includes("useFloatingPosition"));
check("DropdownPanel keeps Escape + outside-click dismissal", dropdownSrc.includes('event.key === "Escape"') && dropdownSrc.includes("mousedown"));
check("DropdownPanel keeps role/ariaLabel/id surface", dropdownSrc.includes("role = \"listbox\"") && dropdownSrc.includes("ariaLabel"));

console.log("=========================================");
console.log(`♿ نتایج قرارداد دسترس‌پذیری: ${passed} موفق، ${failed} ناموفق از ${passed + failed} تست`);
if (failed > 0) process.exit(1);
