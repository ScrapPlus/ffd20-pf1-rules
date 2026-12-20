/**
 * FFd20 for Pathfinder 1e
 *
 * Registers the FFd20 rules vocabulary (spell schools, elements, conditions,
 * skills, item sub-types, languages...) on top of the PF1 system so the
 * converted FFd20 content packs display and roll correctly.
 */
import { CONFIG_ADDITIONS, FFD20, CONDITIONS } from "./data.mjs";
import { DAMAGE_TYPES } from "./damage-types.mjs";
import { initMP, setupMP, registerMPSettings, api as mpApi } from "./mp.mjs";
import { initMateria, api as materiaApi } from "./materia.mjs";

export const MODULE_ID = "ffd20-pf1-rules";

const log = (...args) => console.log("FFd20 Rules |", ...args);

/* -------------------------------------------- */
/*  Damage types                                */
/* -------------------------------------------- */

function registerDamageTypes(registry) {
  for (const [id, data] of Object.entries(DAMAGE_TYPES)) {
    if (registry.has(id)) continue;
    try {
      registry.register(MODULE_ID, id, data);
    }
    catch (err) {
      console.error(`FFd20 Rules | Failed to register damage type "${id}"`, err);
    }
  }
}

/* -------------------------------------------- */
/*  Conditions                                  */
/* -------------------------------------------- */

function registerConditions(registry) {
  for (const [id, data] of Object.entries(CONDITIONS)) {
    if (registry.has(id)) continue;
    try {
      const entry = foundry.utils.deepClone(data);
      entry.hud ??= { exclude: ["haunt", "trap", "vehicle"] };
      registry.register(MODULE_ID, id, entry);
    }
    catch (err) {
      console.error(`FFd20 Rules | Failed to register condition "${id}"`, err);
    }
  }
}

// PF1 fires these while building its registries during its own init.
// Registry names come from class names; cover both spellings.
for (const name of ["DamageTypes", "damageTypes"]) Hooks.on(`pf1.register.${name}`, registerDamageTypes);
for (const name of ["Conditions", "conditions"]) Hooks.on(`pf1.register.${name}`, registerConditions);

/* -------------------------------------------- */
/*  Config                                      */
/* -------------------------------------------- */

/**
 * Merge FFd20 entries into a PF1 config object without replacing PF1's own.
 *
 * @param {object} target
 * @param {object} additions
 */
function mergeConfig(target, additions) {
  for (const [key, value] of Object.entries(additions)) {
    if (value && typeof value === "object" && !Array.isArray(value) && value._merge) {
      const { _merge, ...rest } = value;
      target[key] ??= {};
      mergeConfig(target[key], rest);
    }
    else if (Array.isArray(value) && Array.isArray(target[key])) {
      target[key] = [...new Set([...target[key], ...value])];
    }
    else if (!(key in target)) {
      target[key] = foundry.utils.deepClone(value);
    }
  }
}

function extendConfig() {
  const cfg = pf1.config;

  for (const [key, additions] of Object.entries(CONFIG_ADDITIONS)) {
    if (!cfg[key]) {
      console.warn(`FFd20 Rules | pf1.config.${key} not found, skipping`);
      continue;
    }
    // Some PF1 config objects are frozen; replace them with an extended copy if so.
    if (Object.isFrozen(cfg[key])) cfg[key] = foundry.utils.deepClone(cfg[key]);
    mergeConfig(cfg[key], additions);
  }

  // Buff target categories: make sure the MP targets land somewhere valid
  for (const id of ["mmp", "mprec"]) {
    const bt = cfg.buffTargets[id];
    if (bt && !cfg.buffTargetCategories?.[bt.category]) bt.category = "misc";
  }

  // Skill preset: PF1 core skills plus the FFd20 extras (Drive, Knowledge (technology), Navigate, Pilot, Repair)
  if (cfg.skillPresets) {
    cfg.skillPresets.ffd20 = {
      label: "FFD20PF1.SkillPreset",
      packs: ["pf1.skills-core", `${MODULE_ID}.ffd20-skills`],
    };
  }

  // Expose FFd20 rule tables for macros and later automation
  pf1.config.ffd20 = foundry.utils.deepClone(FFD20);
}

Hooks.once("init", () => {
  extendConfig();
  registerMPSettings();
  initMP();
  initMateria();

  // Safety net in case the registry hooks above did not fire
  if (pf1.registry?.damageTypes) registerDamageTypes(pf1.registry.damageTypes);
  if (pf1.registry?.conditions) {
    registerConditions(pf1.registry.conditions);
    for (const id of Object.keys(CONDITIONS)) {
      const cond = pf1.registry.conditions.get(id);
      if (cond && !CONFIG.statusEffects[id]) CONFIG.statusEffects[id] = cond.toStatusEffect();
    }
  }

  game.modules.get(MODULE_ID).api = { config: FFD20, mp: mpApi, materia: materiaApi };
  log("initialized");
});

Hooks.once("setup", () => {
  setupMP();
});
