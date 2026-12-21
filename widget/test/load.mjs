import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const NODES = ["VStack", "HStack", "ZStack", "Grid", "GridRow", "Group", "Spacer", "Divider", "Text", "Icon",
  "Image", "Rectangle", "RoundedRectangle", "Circle", "Ellipse", "Capsule", "Path", "Gauge", "Progress", "Chart",
  "Dots", "Button", "Toggle", "Link", "List", "Header"];

// Runs widget.js in a fresh context with stubbed host globals. Top-level function
// declarations become properties of the returned object.
export function loadWidget() {
  const ctx = vm.createContext({ console });
  for (const n of NODES) ctx[n] = (...a) => ({ type: n, args: a });
  ctx.storage = { get: (_k, f) => f, set() {}, remove() {} };
  ctx.location = { current: async () => { throw new Error("no location"); } };
  ctx.fetch = async () => { throw new Error("no network"); };
  vm.runInContext(fs.readFileSync(path.join(here, "../widget.js"), "utf8"), ctx, { filename: "widget.js" });
  return ctx;
}

// Values created inside the vm have another realm's prototypes; normalise before strict compares.
export const J = (x) => JSON.parse(JSON.stringify(x));
