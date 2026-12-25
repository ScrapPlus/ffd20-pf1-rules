/**
 * FFd20 Rules for Pathfinder 1e: entry point.
 *
 * ---------------------------------------------------------------------------------------------
 * How a Foundry module starts (read this first if you are new to Foundry code)
 * ---------------------------------------------------------------------------------------------
 * module.json lists this file under "esmodules". Foundry loads it once, when a world opens, and runs
 * the top level of the file straight away. At that moment almost nothing exists yet: no settings,
 * no PF1 config, no actors. So the top level only *registers* functions to be called later, using hooks:
 *
 *   Hooks.once("init", fn)   Foundry is starting. The PF1 system has just set itself up (pf1.config,
 *                            pf1.registry). Register settings and hook listeners here.
 *   Hooks.once("setup", fn)  Settings and world data are loaded. Safe to read settings and to replace
 *                            ("wrap") PF1's methods.
 *   Hooks.once("ready", fn)  Everything is loaded and drawn. (Not needed by this module.)
 *
 * Each feature lives in its own file with an init*() and/or setup*() function, and this file calls them
 * at the right moment. To read one feature, open its file:
 *
 *   data.mjs, damage-types.mjs   FFd20 tables generated from the FFd20 system (schools, conditions, MP tables)
 *   constants.mjs                the module id and the flag scope used everywhere
 *   mp.mjs                       Mana Points: max MP, recovery, spending, sheets, token bars
 *   mana-damage.mjs              when damage counts as MP damage (action checkbox, chat card, dialog, links)
 *   multischool.mjs              spells with more than one school
 *   class-info.mjs               class sub-type and parent class fields
 *   materia.mjs                  materia fields and slotting materia into weapons and armor
 *   elements.mjs                 optional "FFd20 elements only" mode
 */
import { CONFIG_ADDITIONS, FFD20, CONDITIONS } from "./data.mjs";
import { DAMAGE_TYPES } from "./damage-types.mjs";
import { MODULE_ID } from "./constants.mjs";
import { initMP, setupMP, registerMPSettings, api as mpApi } from "./mp.mjs";
import { initMateria, api as materiaApi } from "./materia.mjs";
import { initManaDamage, setupManaDamage } from "./mana-damage.mjs";
import { initMultischool, setupMultischool, api as multischoolApi } from "./multischool.mjs";
import { initClassInfo, api as classInfoApi } from "./class-info.mjs";
import { registerElementSettings, setupElements, api as elementsApi } from "./elements.mjs";

export { MODULE_ID };

/** console.log with a prefix, so our messages are easy to find in the browser console (F12). */
const log = (...args) => console.log("FFd20 Rules |", ...args);

/* -------------------------------------------- */
/*  Damage types                                */
/* -------------------------------------------- */

/**
 * PF1 keeps damage types in a "registry", a list other code can add to. Each entry needs an id and some
 * display data (name, icon, colour). We add FFd20's elements (Ice, Wind, Earth, ...) and the MP type.
 *
 * @param {object} registry - pf1.registry.damageTypes
 */
function registerDamageTypes(registry) {
  for (const [id, data] of Object.entries(DAMAGE_TYPES)) {
    if (registry.has(id)) continue; // already there (for example registered twice): skip
    try {
      // The first argument is the "namespace": who owns the entry. PF1 uses it to tell entries apart.
      registry.register(MODULE_ID, id, data);
    }
    catch (err) {
      // One bad entry should not stop the rest, so report it and carry on
      console.error(`FFd20 Rules | Failed to register damage type "${id}"`, err);
    }
  }
}

/* -------------------------------------------- */
/*  Conditions                                  */
/* -------------------------------------------- */

/**
 * Same idea for conditions (Berserk, Frog, Mini, Stop, ...). `hud.exclude` keeps them off the token
 * menu of haunts, traps and vehicles, which can't be frogged.
 */
function registerConditions(registry) {
  for (const [id, data] of Object.entries(CONDITIONS)) {
    if (registry.has(id)) continue;
    try {
      // deepClone makes a full copy, so changing `entry` never changes the original table in data.mjs
      const entry = foundry.utils.deepClone(data);
      entry.hud ??= { exclude: ["haunt", "trap", "vehicle"] }; // `??=` sets it only if it isn't set yet
      registry.register(MODULE_ID, id, entry);
    }
    catch (err) {
      console.error(`FFd20 Rules | Failed to register condition "${id}"`, err);
    }
  }
}

// PF1 calls these hooks while it builds its registries, during its own init. Listening at the top level
// (not inside "init") makes sure we are already listening when PF1 calls them.
// The registry name in the hook comes from a class name, so we cover both spellings to be safe.
for (const name of ["DamageTypes", "damageTypes"]) Hooks.on(`pf1.register.${name}`, registerDamageTypes);
for (const name of ["Conditions", "conditions"]) Hooks.on(`pf1.register.${name}`, registerConditions);

/* -------------------------------------------- */
/*  Config                                      */
/* -------------------------------------------- */

/**
 * Merge FFd20 entries into a PF1 config object without replacing PF1's own.
 *
 * In data.mjs, an object marked `_merge: true` means "add these keys inside PF1's object" instead of
 * "replace PF1's object". The function calls itself for nested objects (this is called recursion).
 *
 * @param {object} target - PF1's config object, changed in place
 * @param {object} additions - FFd20's entries
 */
function mergeConfig(target, additions) {
  for (const [key, value] of Object.entries(additions)) {
    if (value && typeof value === "object" && !Array.isArray(value) && value._merge) {
      const { _merge, ...rest } = value; // take `_merge` out, keep the rest
      target[key] ??= {};
      mergeConfig(target[key], rest);
    }
    else if (Array.isArray(value) && Array.isArray(target[key])) {
      // Lists: combine both, and a Set drops duplicates
      target[key] = [...new Set([...target[key], ...value])];
    }
    else if (!(key in target)) {
      // Only add keys PF1 doesn't have; never overwrite PF1's
      target[key] = foundry.utils.deepClone(value);
    }
  }
}

/** Add FFd20 entries to pf1.config (spell schools, item sub-types, languages, buff targets, ...). */
function extendConfig() {
  const cfg = pf1.config;

  for (const [key, additions] of Object.entries(CONFIG_ADDITIONS)) {
    if (!cfg[key]) {
      console.warn(`FFd20 Rules | pf1.config.${key} not found, skipping`);
      continue;
    }
    // Some PF1 config objects are frozen (read-only); replace them with an extended copy if so.
    if (Object.isFrozen(cfg[key])) cfg[key] = foundry.utils.deepClone(cfg[key]);
    mergeConfig(cfg[key], additions);
  }

  // Buff targets are what a Change can modify. Make sure ours sit in a category PF1 knows.
  for (const id of ["mmp", "mprec"]) {
    const bt = cfg.buffTargets[id];
    if (bt && !cfg.buffTargetCategories?.[bt.category]) bt.category = "misc";
  }

  // PF1's inventory only lists items whose sub-type is in some section's filter, and hides the rest.
  // Show materia in the Equipment section.
  const equipment = cfg.sheetSections?.inventory?.equipment?.filters?.find((f) => f.type === "equipment");
  if (equipment?.subTypes && !equipment.subTypes.includes("materia")) equipment.subTypes.push("materia");

  // Skill preset: PF1 core skills plus the FFd20 extras (Drive, Knowledge (technology), Navigate, Pilot, Repair).
  // GMs pick it in PF1's campaign setup.
  if (cfg.skillPresets) {
    cfg.skillPresets.ffd20 = {
      label: "FFD20PF1.SkillPreset",
      packs: ["pf1.skills-core", `${MODULE_ID}.ffd20-skills`],
    };
  }

  // FFd20's own tables (MP per level, spell level progression, materia rarity, ...) for the rest of the
  // module and for macros: pf1.config.ffd20.classMPlevels and so on.
  pf1.config.ffd20 = foundry.utils.deepClone(FFD20);
}

/* -------------------------------------------- */
/*  Start-up                                    */
/* -------------------------------------------- */

Hooks.once("init", () => {
  extendConfig();

  // Settings first, so features can read them later
  registerMPSettings();
  registerElementSettings();

  // Each feature registers its hook listeners
  initMP();
  initManaDamage();
  initMultischool();
  initClassInfo();
  initMateria();

  // Safety net in case the registry hooks at the top did not fire (for example a different PF1 version)
  if (pf1.registry?.damageTypes) registerDamageTypes(pf1.registry.damageTypes);
  if (pf1.registry?.conditions) {
    registerConditions(pf1.registry.conditions);
    // Foundry's token status menu reads CONFIG.statusEffects; add our conditions there too
    for (const id of Object.keys(CONDITIONS)) {
      const cond = pf1.registry.conditions.get(id);
      if (cond && !CONFIG.statusEffects[id]) CONFIG.statusEffects[id] = cond.toStatusEffect();
    }
  }

  // A small API for macros and other modules: game.modules.get("ffd20-pf1-rules").api
  game.modules.get(MODULE_ID).api = {
    config: FFD20,
    mp: mpApi,
    materia: materiaApi,
    multischool: multischoolApi,
    classInfo: classInfoApi,
    elements: elementsApi,
  };
  log("initialized");
});

Hooks.once("setup", () => {
  // Wrapping PF1's methods happens here, once PF1's classes and our settings are all available
  setupMP();
  setupManaDamage();
  setupMultischool();
  setupElements();
});
