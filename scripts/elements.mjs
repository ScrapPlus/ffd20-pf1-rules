/**
 * "FFd20 elements only" world setting.
 *
 * PF1 has energy types (Cold, Electricity, Acid, Sonic, Force, Negative, Positive). FFd20 replaced them
 * with its own elements (Ice, Lightning, Wind, Earth, Water, Light, Dark, Non-Elemental). By default this
 * module keeps both lists, so PF1 and FFd20 material can be mixed. In an FFd20-only game the GM can tick
 * this setting to hide PF1's energy types.
 *
 * Hiding them is not enough: PF1 monsters and items in compendiums still say "cold" or "acid". So we
 * also translate old types to FFd20 ones wherever damage or resistances are read:
 *
 *   Cold -> Ice        Electricity -> Lightning
 *   Negative -> Dark   Positive -> Light
 *   Acid, Sonic, Force -> removed (plain untyped damage; Shou's choice, 2026-12-20)
 *
 * The translation happens only in memory while the game runs. Nothing in the saved data is changed,
 * so turning the setting off again restores everything exactly.
 */

import { MODULE_ID } from "./constants.mjs";

/** PF1 type -> FFd20 type. `null` means "drop it" (damage becomes untyped). */
export const ELEMENT_MAP = {
  cold: "ice",
  electric: "lightning",
  electricity: "lightning", // some older data spells it out
  negative: "dark",
  positive: "light",
  acid: null,
  sonic: null,
  force: null,
};

const enabled = () => game.settings.get(MODULE_ID, "ffd20OnlyElements");

/**
 * Translate a list of damage type ids. Works for arrays and Sets, returns the same kind.
 *
 * @param {Iterable<string>} types
 * @returns {string[] | Set<string>}
 */
export function mapTypes(types) {
  const out = [];
  for (const t of types ?? []) {
    if (!(t in ELEMENT_MAP)) out.push(t); // not a PF1 energy type: keep
    else if (ELEMENT_MAP[t]) out.push(ELEMENT_MAP[t]); // translate
    // else: dropped
  }
  const unique = [...new Set(out)];
  return types instanceof Set ? new Set(unique) : unique;
}

/* -------------------------------------------- */
/*  Damage                                      */
/* -------------------------------------------- */

/**
 * Every piece of damage in PF1 v12 (on an action, in a chat card, in the Apply dialog) is a DamagePartModel.
 * Its prepareData() runs whenever one is created, so translating there covers all of them at once.
 */
function patchDamageParts() {
  const proto = pf1.models.action.DamagePartModel.prototype;
  const orig = proto.prepareData;
  proto.prepareData = function (...args) {
    orig.apply(this, args);
    if (!this.types) return;
    const mapped = mapTypes(this.types);
    // If every type was dropped (pure acid damage), mark it untyped so PF1 still shows something sensible
    if (!(mapped.size ?? mapped.length)) {
      if (mapped instanceof Set) mapped.add("untyped");
      else mapped.push("untyped");
    }
    this.types = mapped;
  };
}

/* -------------------------------------------- */
/*  Resistances and immunities                  */
/* -------------------------------------------- */

/**
 * The Apply Damage dialog asks `actor.getDefenses()` for DR, energy resistance, immunities and
 * vulnerabilities. We hand back a translated copy, so "resist cold 10" protects against Ice.
 */
function patchDefenses() {
  const proto = CONFIG.Actor.documentClass.prototype;
  const orig = proto.getDefenses;
  proto.getDefenses = function (...args) {
    const defs = orig.apply(this, args);
    if (!defs) return defs;
    const copy = { ...defs }; // shallow copy: never change the actor's real data

    // DR and ER are lists of { amount, types, ... }
    for (const key of ["dr", "er"]) {
      if (!Array.isArray(defs[key])) continue;
      copy[key] = defs[key]
        .map((entry) => ({ ...entry, types: mapTypes(entry.types) }))
        .filter((entry) => (entry.types.size ?? entry.types.length) > 0); // resistance to only acid: gone
    }

    // Immunities (di) and vulnerabilities (dv) keep ids in two Sets: `standard` (ids in the registry) and
    // `custom` (anything else, which includes PF1's types once they are hidden). `total` is only computed
    // from those two, so the translation has to go into the Sets of a copy.
    for (const key of ["di", "dv"]) {
      const trait = defs[key];
      if (!(trait?.standard instanceof Set) || typeof trait.clone !== "function") continue;
      const mapped = trait.clone();
      for (const id of trait.total) {
        if (!(id in ELEMENT_MAP)) continue;
        mapped.standard.delete(id);
        mapped.custom.delete(id);
        if (ELEMENT_MAP[id]) mapped.standard.add(ELEMENT_MAP[id]);
      }
      copy[key] = mapped;
    }
    return copy;
  };
}

/* -------------------------------------------- */
/*  Hiding PF1's types                          */
/* -------------------------------------------- */

/**
 * Remove PF1's energy types from the damage type registry, so they no longer appear in any picker.
 * `pf1.registry.damageTypes` is a Foundry Collection (a Map), so `delete(id)` removes an entry.
 */
function hidePF1Types() {
  const registry = pf1.registry.damageTypes;
  for (const id of Object.keys(ELEMENT_MAP)) {
    const entry = registry.get(id);
    if (entry && entry.namespace === "pf1") registry.delete(id); // only remove PF1's own, never another module's
  }
}

/* -------------------------------------------- */
/*  Registration                                */
/* -------------------------------------------- */

export function registerElementSettings() {
  game.settings.register(MODULE_ID, "ffd20OnlyElements", {
    name: "FFD20PF1.Settings.Elements.Name",
    hint: "FFD20PF1.Settings.Elements.Hint",
    scope: "world", // one value for the whole world, only a GM can change it
    config: true, // show it in Configure Settings
    type: Boolean,
    default: false,
    requiresReload: true, // registries are built at startup, so a reload is the clean way to switch
  });
}

/** Runs at "setup", after settings and PF1's registries exist. Does nothing unless the setting is on. */
export function setupElements() {
  if (!enabled()) return;
  hidePF1Types();
  patchDamageParts();
  patchDefenses();
  console.log("FFd20 Rules | FFd20-only elements: PF1 energy types hidden and translated");
}

export const api = { ELEMENT_MAP, mapTypes };
