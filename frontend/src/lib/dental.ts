import type { Urgency } from "./api";

// One colour per finding. "treat" findings need attention, "existing" is past work, "missing" is a gap.
export interface FindingKind { word: string; abbr: string; color: string; group: "treat" | "existing" | "missing"; explain: string }

export const FINDINGS: Record<string, FindingKind> = {
  "Tooth Fracture": { word: "Fracture", abbr: "Fx", color: "var(--hue-red)", group: "treat", explain: "A crack or break in the tooth" },
  "Periapical Lesion": { word: "Root infection", abbr: "PA", color: "var(--hue-violet)", group: "treat", explain: "Signs of infection at the root tip" },
  "Retained Root": { word: "Retained root", abbr: "RR", color: "var(--hue-magenta)", group: "treat", explain: "Only the root is left" },
  "Dental Caries": { word: "Caries", abbr: "C", color: "var(--hue-amber)", group: "treat", explain: "A cavity" },
  "Impacted Third Molar": { word: "Impacted wisdom tooth", abbr: "Imp", color: "var(--hue-blue)", group: "treat", explain: "Stuck under gum or bone" },
  "Endodontically Treated Tooth": { word: "Root canal treated", abbr: "RCT", color: "var(--hue-teal)", group: "existing", explain: "Treated before" },
  "Missing Tooth": { word: "Missing tooth", abbr: "M", color: "var(--hue-grey)", group: "missing", explain: "A gap where a tooth was" },
};
export const FINDING_ORDER = Object.keys(FINDINGS); // most serious first
export const kind = (label: string): FindingKind =>
  FINDINGS[label] ?? { word: label, abbr: "?", color: "var(--hue-grey)", group: "treat", explain: "" };

export const URGENCY: Record<Urgency, { word: string; title: string; line: string; color: string }> = {
  emergency: { word: "Emergency", title: "Go to the nearest emergency room now.", line: "Trouble breathing or swallowing can be life-threatening. Don't wait for our call.", color: "var(--hue-red)" },
  urgent: { word: "Today", title: "Please come in today.", line: "We'll call you as soon as we can to fit you in. If it gets worse, call the clinic.", color: "var(--hue-orange)" },
  soon: { word: "This week", title: "Book a visit in the next few days.", line: "We'll call you to choose a time.", color: "var(--hue-amber)" },
  routine: { word: "Routine", title: "A regular check-up is fine.", line: "We'll call you to choose a time that suits you.", color: "var(--hue-green)" },
};
export const URGENCY_ORDER: Urgency[] = ["emergency", "urgent", "soon", "routine"];

const QUADRANT: Record<number, string> = { 1: "upper right", 2: "upper left", 3: "lower left", 4: "lower right" };
const TOOTH: Record<number, string> = {
  1: "central incisor", 2: "lateral incisor", 3: "canine", 4: "first premolar",
  5: "second premolar", 6: "first molar", 7: "second molar", 8: "wisdom tooth",
};
export const toothName = (fdi: number) => `${QUADRANT[Math.floor(fdi / 10)]} ${TOOTH[fdi % 10]}`;
export const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export const PHOTO_COLORS: Record<string, string> = {
  "Possible cavity": "var(--hue-red)",
  "Existing filling": "var(--hue-blue)",
  "Existing crown": "var(--hue-violet)",
  "Worn enamel": "var(--hue-amber)",
};
