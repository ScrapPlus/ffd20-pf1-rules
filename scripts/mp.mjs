/**
 * FFd20 Mana Points (MP) on PF1 v12.
 *
 * FFd20 replaces spell slots with one MP pool per character:
 * - Max MP comes from each class's MP progression (or a manual value), plus bonus MP from the casting ability.
 * - Spells cost MP (by default their spell level) and draw from temporary MP first.
 * - Damage typed "manapoint" hits MP instead of HP.
 * - Resting restores MP equal to caster levels + casting modifier ("MP recovery").
 *
 * Storage
 * - Persisted: actor flags `ffd20-pf1.mp` = { offset, temp, base }. `offset` is current MP minus max MP,
 *   like PF1 stores hit points, so level ups keep the MP already spent.
 * - Derived: `actor.system.attributes.mp` = { max, value, temp, recover, offset, base } (also in roll data as @attributes.mp).
 * - Class MP settings: class flags `ffd20-pf1.mp` = { progression, auto, castingStat, manual }.
 * - Spellcasting profiles that use spell points draw from the pool, unless the profile is set to keep its own
 *   points (flag `ffd20-pf1.mpSource` = "pool" | "own"; empty follows the world setting).
 */

import { inferManaDamage } from "./mana-damage.mjs";

import { MODULE_ID, FLAG } from "./constants.mjs";

export { FLAG };

/**
 * PF1's "Changes" (the bonuses on buffs, feats, classes ...) name a *target* such as "mhp" (max HP).
 * PF1 turns each target into the data path it should add to. These are our two new targets:
 *   mmp   -> max MP
 *   mprec -> MP recovered per rest
 */
const MP_PATHS = {
  mmp: "system.attributes.mp.max",
  mprec: "system.attributes.mp.recover",
};

/** What an FFd20 class uses when a setting is missing: FFd20's own defaults (from its template.json). */
const CLASS_DEFAULTS = { progression: "noncaster", auto: "yes", castingStat: "noncaster", manual: 0 };
/** FFd20's "casting stat" choices and the ability scores each one means. "intAndWis" uses both. */
const ABILITIES = {
  int: ["int"],
  wis: ["wis"],
  cha: ["cha"],
  intAndWis: ["int", "wis"],
};

/** Only characters and NPCs have MP. Haunts, traps and vehicles don't. (An "arrow function": input => result.) */
const hasMP = (actor) => ["character", "npc"].includes(actor?.type) && !!actor.system?.attributes;

/* -------------------------------------------- */
/*  Class settings                              */
/* -------------------------------------------- */

/**
 * MP settings of a class item, with FFd20's defaults filled in.
 *
 * @param {Item} cls
 * @returns {{progression: string, auto: string, castingStat: string, manual: number}}
 */
export function getClassMP(cls) {
  const flag = cls?.flags?.[FLAG]?.mp ?? {};
  const out = { ...CLASS_DEFAULTS }; // `...` copies the defaults into a new object we can change
  // Use the class's own value wherever it has one; empty values fall back to the default
  for (const key of Object.keys(CLASS_DEFAULTS)) {
    const v = flag[key];
    if (v !== undefined && v !== null && v !== "") out[key] = v;
  }
  out.manual = Number(out.manual) || 0;
  if (!ABILITIES[out.castingStat]) out.castingStat = "noncaster";
  return out;
}

/**
 * Highest spell level a class has reached on its MP progression.
 * The tables in data.mjs are formulas such as "min(floor(((@level)+1)/2),9)" (full caster: 1st level spells
 * at 1, 2nd at 3, ... 9th at 17). RollPF.safeRollSync works out a formula with values for the @ names,
 * and never throws on a broken formula, which is why it is used here.
 */
function spellLevelFor(progression, level) {
  const formula = pf1.config.ffd20?.classSpellLevelProgression?.[progression];
  if (!formula) return 0;
  try {
    return Math.max(0, Math.floor(RollPF.safeRollSync(formula, { level }).total) || 0);
  }
  catch (_err) {
    return 0;
  }
}

/**
 * Class MP from the FFd20 progression tables.
 * `classMPlevels.fullCaster` is a list with one number per class level. Lists count from 0, so level 1 is
 * entry 0, hence `level - 1`. Levels past the end of the table use its last entry.
 * Half-casters get no MP before 4th level, like their spells.
 */
function tableMana(progression, level, auto) {
  if (progression === "noncaster" || level <= 0) return 0;
  if (progression === "halfCaster" && level < 4) return 0;
  const chart = pf1.config.ffd20?.classMPlevels?.[progression];
  if (!Array.isArray(chart) || !chart.length) return 0;
  const base = chart[Math.min(level, chart.length) - 1] ?? 0;
  return Math.floor(base * (auto === "half" ? 0.5 : 1));
}

/* -------------------------------------------- */
/*  Changes                                     */
/* -------------------------------------------- */

/**
 * Build one Change the way PF1 builds its own automatic ones (for example HP from class levels).
 * A MetaChange lives only in memory: it is recreated every time the actor's data is prepared, never saved.
 * "untypedPerm" (untyped, permanent) bonuses always stack with each other, which is what we want.
 * `builtIn: true` tells PF1's sheet this came from the rules, not from an item.
 */
function metaChange(data) {
  return new pf1.models.components.MetaChange({
    operator: "add",
    type: "untypedPerm",
    builtIn: true,
    ...data,
    formula: String(data.formula),
  });
}

/**
 * Add the class MP and MP recovery Changes, as FFd20's _calculateMaxMana did.
 *
 * @param {Actor} actor
 * @param {object[]} changes
 */
function addDefaultChanges(actor, changes) {
  // PF1 calls this through the "pf1.change.defaults" hook every time it prepares an actor.
  // We only *push* Changes into PF1's list; PF1 then adds them up with every other Change.
  if (!hasMP(actor)) return;

  let casterLevels = 0;
  const recoveryAbilities = new Set();

  const classes = [...(actor.itemTypes?.class ?? [])].sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0));
  for (const cls of classes) {
    const level = Number(cls.system?.level) || 0;
    if (level <= 0) continue;
    const mp = getClassMP(cls);

    // Class MP: from the progression table, or the manual value
    const amount = mp.auto === "no" ? mp.manual : tableMana(mp.progression, level, mp.auto);
    if (amount) changes.push(metaChange({ formula: amount, target: "mmp", flavor: cls.name }));

    // Bonus MP from the casting ability, for each spell level the class can cast.
    // FFd20 gives bonus MP the way PF1 gives bonus spells: for spell level N you get one "bonus spell"
    // if your modifier is at least N, and one more for every 4 points above that. Each bonus spell of
    // level N is worth N MP. Example, Int +4 and spells up to 3rd level:
    //   level 1: ceil(4/4)*1 = 1   level 2: ceil(3/4)*2 = 2   level 3: ceil(2/4)*3 = 3   total 6.
    // The formula is a string with "@abilities.int.mod", so PF1 fills in the current modifier itself,
    // including buffs and ability damage.
    const abilities = ABILITIES[mp.castingStat] ?? [];
    const maxSpellLevel = spellLevelFor(mp.progression, level);
    for (const abl of abilities) {
      const label = game.i18n.localize(pf1.config.abilities?.[abl] ?? abl);
      for (let sl = 1; sl <= maxSpellLevel; sl++) {
        changes.push(
          metaChange({
            formula: `ceil(max(@abilities.${abl}.mod - ${sl - 1}, 0) / 4) * ${sl}`,
            target: "mmp",
            flavor: game.i18n.format("FFD20PF1.MP.BonusFlavor", { class: cls.name, ability: label, level: sl }),
          }),
        );
      }
    }

    // MP recovery counts caster levels of casting classes (half-casters from 4th level).
    // FFd20's code meant to do this but its test `x !== "" || x !== "noncaster"` is always true,
    // so it counted every class. Here a class counts only if it has a casting stat.
    if (abilities.length) {
      casterLevels += mp.progression === "halfCaster" ? Math.max(0, level - 3) : level;
      for (const abl of abilities) recoveryAbilities.add(abl);
    }
  }

  if (casterLevels) {
    changes.push(
      metaChange({ formula: casterLevels, target: "mprec", flavor: game.i18n.localize("FFD20PF1.MP.RecoveryLevels") }),
    );
  }
  for (const abl of recoveryAbilities) {
    const label = game.i18n.localize(pf1.config.abilities?.[abl] ?? abl);
    changes.push(metaChange({ formula: `@abilities.${abl}.mod`, target: "mprec", flavor: label }));
  }
}

/**
 * PF1 keeps a record ("override") for every data path a Change can touch, so it knows which bonuses
 * of each type are already applied (two +2 morale bonuses don't stack, for example). It builds these
 * records only for targets it knows about. This makes an empty one in the same shape for our paths.
 */
function makeOverride() {
  const result = { add: Object.create(null), set: Object.create(null) };
  for (const k of Object.keys(pf1.config.bonusTypes)) {
    result.add[k] = { value: null, sources: [] };
    result.set[k] = { value: null, sources: [] };
  }
  return result;
}

/**
 * "pf1.change.targets" hook: PF1 asks "which data path does target X change?". For our two targets we
 * answer by adding the path to `result`. For every other target we do nothing and PF1 answers itself.
 */
function onChangeTargets(target, result, actor) {
  const path = MP_PATHS[target];
  if (!path || !hasMP(actor)) return;
  result.push(path);
  // PF1 only pre-builds overrides for targets its own model knows; without one the Change is skipped.
  const overrides = actor.changeOverrides;
  if (overrides && !overrides[path]) overrides[path] = makeOverride();
}

/* -------------------------------------------- */
/*  Data preparation                            */
/* -------------------------------------------- */

/**
 * The MP values that are saved with the actor.
 *
 * Why "offset" instead of "current MP"? Max MP changes when you level up or put on a buff. If we saved
 * current MP, a character at full MP would stop being at full when max goes up. PF1 stores HP the same
 * way: it saves how far below max you are (offset 0 = full, -5 = five down) and works out current = max + offset.
 * `Number(x) || 0` turns missing or broken values into 0.
 */
export function getStoredMP(actor) {
  const st = actor?.flags?.[FLAG]?.mp ?? {};
  return {
    offset: Number(st.offset) || 0,
    temp: Number(st.temp) || 0,
    base: Number(st.base) || 0,
  };
}

/**
 * "pf1.actor.prepareBaseData" hook, at the start of every data preparation. Foundry rebuilds an actor's
 * calculated values from scratch whenever anything changes, so we create a fresh `system.attributes.mp`
 * here, with max 0, for the Changes to add to.
 */
function onPrepareBase(actor) {
  if (!hasMP(actor)) return;
  const st = getStoredMP(actor);
  actor.system.attributes.mp = {
    base: st.base,
    max: st.base,
    recover: 0,
    offset: st.offset,
    temp: st.temp,
    value: 0,
  };
}

/**
 * "pf1.actor.prepareDerivedData" hook, after PF1 has applied all Changes, so max MP and recovery are final.
 * Round them, work out current MP, and show the pool on spell point spellbooks.
 */
function onPrepareDerived(actor) {
  const mp = actor.system?.attributes?.mp;
  if (!mp) return;
  mp.max = Math.max(0, Math.floor(mp.max) || 0);
  mp.recover = Math.max(0, Math.floor(mp.recover) || 0);
  mp.value = mp.max + mp.offset;
  for (const profile of actor.itemTypes?.spellcasting ?? []) syncProfile(profile.system);
}

/**
 * "pf1.rollData" hook: the values formulas can use, like @abilities.int.mod. Adds @attributes.mp.value,
 * @attributes.mp.max, @attributes.mp.temp and @attributes.mp.recover.
 */
function onRollData(doc, result) {
  if (!(doc instanceof Actor)) return;
  const mp = doc.system?.attributes?.mp;
  if (!mp || !result?.attributes) return;
  result.attributes.mp = { ...mp };
}

/* -------------------------------------------- */
/*  Spellcasting profiles                       */
/* -------------------------------------------- */

/**
 * Whether a spellcasting profile spends from the actor's MP pool.
 *
 * @param {Item | object} profile - Spellcasting item or its system data
 */
export function usesPool(profile) {
  const item = profile?.parent?.documentName === "Item" ? profile.parent : profile;
  const system = item?.system ?? profile;
  if (!system?.spellPoints?.enabled) return false;
  if (!hasMP(item?.actor)) return false;
  const mode = item?.flags?.[FLAG]?.mpSource;
  if (mode === "pool") return true;
  if (mode === "own") return false;
  // Default: use the pool only if the actor has one. A creature with spell points but no FFd20 casting
  // class (an imported monster, for example) has max MP 0, so it keeps its own spell points.
  if (!(item.actor.system?.attributes?.mp?.max > 0)) return false;
  return game.settings.get(MODULE_ID, "mpPoolDefault");
}

/**
 * Make a pooled spellbook display the MP pool as its spell points. PF1's sheet and its "can I cast this?"
 * checks read `spellPoints.value` and `spellPoints.max`, so setting those is enough.
 */
function syncProfile(system) {
  if (!usesPool(system)) return;
  const mp = system.parent?.actor?.system?.attributes?.mp;
  if (!mp || !Number.isFinite(mp.value)) return;
  system.spellPoints.max = mp.max;
  system.spellPoints.value = Math.max(0, mp.value + mp.temp);
}

/* -------------------------------------------- */
/*  Changing MP                                 */
/* -------------------------------------------- */

/**
 * Update data that sets an actor's current MP (and temp MP).
 *
 * @param {Actor} actor
 * @param {{value?: number, temp?: number}} data
 */
export function mpUpdate(actor, { value, temp } = {}) {
  // Builds update data only; the caller saves it with actor.update(). Keys like "flags.ffd20-pf1.mp.offset"
  // are dotted paths: Foundry writes just that one value and leaves the rest of the flags alone.
  const mp = actor.system.attributes.mp;
  const update = {};
  if (Number.isFinite(value)) update[`flags.${FLAG}.mp.offset`] = Math.floor(value) - mp.max;
  if (Number.isFinite(temp)) update[`flags.${FLAG}.mp.temp`] = Math.max(0, Math.floor(temp));
  return update;
}

/** Set current MP and/or temp MP. */
export async function setMP(actor, data) {
  if (!actor?.system?.attributes?.mp) return;
  const update = mpUpdate(actor, data);
  if (foundry.utils.isEmpty(update)) return;
  return actor.update(update);
}

/**
 * Spend MP (temporary MP first) or restore it.
 *
 * @param {Actor} actor
 * @param {number} amount - Positive spends or damages, negative restores.
 * @param {object} [options]
 * @param {boolean} [options.clamp=true] - Keep current MP between 0 and max.
 */
export async function spendMP(actor, amount, { clamp = true } = {}) {
  const mp = actor?.system?.attributes?.mp;
  if (!mp || !amount) return; // no MP pool, or nothing to do

  let value = mp.value; // current MP
  let temp = mp.temp; // temporary MP

  if (amount > 0) {
    // Spending or damage: take it from temporary MP first, the rest from current MP.
    // Example: 3 temp MP, spend 5 -> temp becomes 0, current MP goes down by 2.
    const fromTemp = Math.min(temp, amount);
    temp = temp - fromTemp;
    value = value - (amount - fromTemp);
    if (clamp && value < 0) value = 0; // can't go below 0 MP
  }
  else {
    // Restoring (amount is negative, so "minus amount" adds).
    value = value - amount;
    // Healing stops at max MP. If MP was already above max (unusual), leave it where it was.
    if (clamp) value = Math.max(mp.value, Math.min(mp.max, value));
  }

  return actor.update(mpUpdate(actor, { value, temp }));
}

/**
 * Read what the player typed in an MP box.
 *   "12" -> 12 (set it to 12)
 *   "+5" -> current + 5
 *   "-3" -> current - 3
 * Returns null for anything that isn't a number, so the caller can ignore it.
 */
function parseInput(raw, current) {
  const text = String(raw).trim();
  if (text === "") return null;

  const isRelative = text.startsWith("+") || text.startsWith("-");
  const number = Number(text); // Number("+5") is 5 and Number("-3") is -3
  if (!Number.isFinite(number)) return null; // "abc" becomes NaN, which is not finite

  if (isRelative) return current + number;
  return number;
}

/* -------------------------------------------- */
/*  Damage, rest, token bars                    */
/* -------------------------------------------- */

/**
 * Wrap PF1's actor.applyDamage(). Every way of applying damage ends up here: chat card buttons, the
 * Apply Damage dialog, token HUD, macros.
 *
 * "Wrapping" step by step:
 *   1. `orig` keeps PF1's original function.
 *   2. We put our own function in its place on the prototype (the object all actors share methods from).
 *   3. Ours checks whether this is MP damage. If not, it calls `orig` so PF1 does exactly what it always did.
 * Using `function` (not an arrow) matters: it makes `this` the actor the method was called on.
 */
function patchApplyDamage() {
  const proto = CONFIG.Actor.documentClass.prototype;
  const orig = proto.applyDamage;
  proto.applyDamage = async function (value = 0, options = {}) {
    // Work out whether this is MP damage (checkbox, inline link, chat card, action, or damage type). See mana-damage.mjs.
    options.asManaDamage = inferManaDamage(options);
    if (!options.asManaDamage || !this.system?.attributes?.mp) return orig.call(this, value, options);

    // Same arithmetic PF1 uses for HP: ratio (for example half damage) first, then any flat reduction.
    const ratio = options.ratio ?? 1;
    const reduction = options.reduction ?? 0;
    value = Math.floor(value * ratio);
    if (value < 0) value += Math.min(-value, reduction);
    else value -= Math.min(value, reduction);
    if (!value) return false;
    if (!this.isOwner) {
      ui.notifications.warn("PF1.Error.NoActorPermissionAlt", { format: { name: this.name } });
      return false;
    }
    return spendMP(this, value);
  };
}

/**
 * "pf1.rest.configure" hook: PF1 has prepared the database updates for a rest and lets modules add to
 * them before saving. We add the MP recovery to the same actor update, so it is one save, not two.
 * (An "operation" is one batch of database changes: what to do, to which kind of document, with which data.)
 */
function onRestConfigure(actor, options, operations) {
  const mp = actor.system?.attributes?.mp;
  if (!mp || options?.restoreHealth === false) return;
  let heal = mp.recover;
  if (options?.longTermCare) heal *= 2;
  if (heal <= 0 || mp.value >= mp.max) return;
  const newValue = Math.min(mp.max, mp.value + heal);
  const data = foundry.utils.expandObject(mpUpdate(actor, { value: newValue }));

  let op = operations.find((o) => o.documentName === "Actor" && o.action === "update" && o.updates?.some((u) => u._id === actor.id));
  if (op) {
    const u = op.updates.find((x) => x._id === actor.id);
    foundry.utils.mergeObject(u, data);
  }
  else {
    operations.push({ action: "update", documentName: "Actor", updates: [{ _id: actor.id, ...data }], pack: actor.pack });
  }
}

/**
 * Let token bars show MP. Foundry lists the values a bar can show by reading the actor's data model.
 * MP is not in PF1's model (we calculate it), so we add "attributes.mp" to that list ourselves.
 */
function patchTokenBars() {
  const cls = CONFIG.Token.documentClass;
  const orig = cls.getTrackedAttributes;
  if (typeof orig !== "function") return;
  cls.getTrackedAttributes = function (data, _path = []) {
    const result = orig.call(this, data, _path);
    if (_path.length || !result?.bar) return result;
    const has = (list, p) => list.some((x) => x.join(".") === p.join("."));
    if (!has(result.bar, ["attributes", "mp"])) result.bar.push(["attributes", "mp"]);
    for (const p of [
      ["attributes", "mp", "value"],
      ["attributes", "mp", "max"],
      ["attributes", "mp", "temp"],
    ]) if (!has(result.value, p)) result.value.push(p);
    return result;
  };

  // Foundry only lets you type into a bar whose value is in the saved data model, so MP came out read-only.
  // onModifyTokenAttribute below does the saving. Like PF1's hit point bar, the value shown includes temp MP.
  const origBar = cls.prototype.getBarAttribute;
  cls.prototype.getBarAttribute = function (...args) {
    const data = origBar.apply(this, args);
    if (data?.type === "bar" && data.attribute === "attributes.mp") {
      data.value += Number(this.actor?.system?.attributes?.mp?.temp) || 0;
      data.editable = true;
    }
    return data;
  };
}

/**
 * "modifyTokenAttribute" hook: someone typed into the token's MP bar. Foundry would try to save
 * system.attributes.mp, which doesn't exist in saved data, so we do the update ourselves and
 * return false, which tells Foundry to skip its own update.
 */
function onModifyTokenAttribute({ attribute, value, isDelta }, _updates, actor) {
  if (attribute !== "attributes.mp") return;
  const mp = actor?.system?.attributes?.mp;
  if (!mp) return;
  // Same rules as PF1's hit point bar: losses come off temp MP first
  const delta = isDelta ? value : value - (mp.value + mp.temp);
  spendMP(actor, -delta);
  return false;
}

/* -------------------------------------------- */
/*  Spells                                      */
/* -------------------------------------------- */

/**
 * Connect PF1's spell point system to the MP pool. PF1 v12 already supports spellbooks that use spell
 * points; we redirect four of its methods so pooled spellbooks read and spend the actor's MP instead.
 */
function patchSpells() {
  const SpellModel = pf1.models.item.SpellModel;
  const SpellcastingModel = pf1.models.item.SpellcastingModel;

  // 1. Casting. PF1 calls spell.addCharges(-cost) when a spell is cast (the cost is negative: charges go down).
  //    For pooled spellbooks we spend MP instead. -value turns "-3 charges" into "spend 3 MP".
  //    At-will spells (cantrips marked at will) cost nothing, so they go to PF1's version.
  const origAdd = SpellModel.prototype.addCharges;
  SpellModel.prototype.addCharges = async function (value) {
    const profile = this.getProfile?.();
    if (!this.atWill && profile && usesPool(profile)) {
      const actor = this.parent.actor;
      if (!actor) return;
      return spendMP(actor, -value);
    }
    return origAdd.call(this, value);
  };

  // 2. Cost. When a spell has no cost of its own, PF1 asks for a default formula. FFd20's default is "@sl",
  //    the spell's level (a 3rd level spell costs 3 MP). GMs can change it in the module settings.
  const origFormula = SpellModel.prototype.getDefaultChargeFormula;
  SpellModel.prototype.getDefaultChargeFormula = function (...args) {
    if (this.spellPoints?.enabled && !this.spellPoints?.cost) {
      const profile = this.getProfile?.();
      if (profile && usesPool(profile)) return game.settings.get(MODULE_ID, "mpCostFormula") || "@sl";
    }
    return origFormula.apply(this, args);
  };

  // 3. Display. After PF1 works out a spellbook's numbers, overwrite its spell points with the pool.
  //    `rv` (return value) is whatever PF1's version returned; we pass it on unchanged.
  const origFinalize = SpellcastingModel.prototype.finalizeData;
  SpellcastingModel.prototype.finalizeData = function (...args) {
    const rv = origFinalize.apply(this, args);
    syncProfile(this);
    return rv;
  };

  // 4. Typing a number into the spell points box on the Spells tab. PF1 sends that through
  //    _updateIndirect with subject ["sp"]. For pooled spellbooks, set the pool so current + temp equals
  //    the typed number. clamp: false lets the GM set any number, even above max.
  const origIndirect = SpellcastingModel.prototype._updateIndirect;
  SpellcastingModel.prototype._updateIndirect = function (subject, value) {
    if (subject?.length === 1 && subject[0] === "sp" && usesPool(this)) {
      const actor = this.parent.actor;
      const mp = actor.system.attributes.mp;
      return spendMP(actor, mp.value + mp.temp - value, { clamp: false });
    }
    return origIndirect.call(this, subject, value);
  };

  // 5. Resting. PF1 refills every spellbook's own spell points. A pooled spellbook doesn't use its own
  //    points (rest recovery for the pool is in onRestConfigure), so return "no changes" for it.
  const origReset = SpellcastingModel.prototype.resetUsage;
  SpellcastingModel.prototype.resetUsage = async function (options = {}) {
    if (usesPool(this)) return options.commit ? undefined : {};
    return origReset.call(this, options);
  };
}

/* -------------------------------------------- */
/*  Sheets                                      */
/* -------------------------------------------- */

const esc = (s) => foundry.utils.escapeHTML(String(s ?? ""));

/**
 * Build a <select> dropdown as HTML text. `choices` is { value: label key }. Every text goes through
 * esc() (escapeHTML), so a name containing < or " can't break the page.
 */
function selectHTML(name, choices, selected) {
  const opts = Object.entries(choices)
    .map(([k, label]) => `<option value="${esc(k)}"${k === selected ? " selected" : ""}>${esc(game.i18n.localize(label))}</option>`)
    .join("");
  return `<select data-ffd20-mp="${name}">${opts}</select>`;
}

/** MP box next to hit points on character and NPC sheets. */
/**
 * "renderActorSheetPF" hook, after PF1 draws a character or NPC sheet. We add plain HTML and our own
 * event listeners. This avoids copying PF1's templates, so PF1 updates don't overwrite our changes.
 * The inputs have no `name` attribute on purpose, so PF1's form saving ignores them and ours handles them.
 */
function onRenderActorSheet(app, html) {
  const actor = app.actor ?? app.document;
  const mp = actor?.system?.attributes?.mp;
  const root = html instanceof HTMLElement ? html : html?.[0];
  if (!mp || !root) return;

  root.querySelectorAll(".ffd20-mp-box").forEach((el) => el.remove());

  const hpInput = root.querySelector('[name="system.attributes.hp.value"], [name="system.attributes.vigor.value"]');
  const anchor = hpInput?.closest(".info-box-header") ?? hpInput?.closest(".health-details");
  const host = anchor?.closest(".wounds-vigor") ?? anchor;
  if (!host) return;

  const editable = app.isEditable ?? actor.isOwner;
  const sources = (() => {
    try {
      return actor
        .getSourceDetails("system.attributes.mp.max")
        .map((s) => `${s.name}: ${s.value}`)
        .join("<br>");
    }
    catch (_err) {
      return "";
    }
  })();

  const box = document.createElement("div");
  box.className = "info-box-header health-details ffd20-mp-box";
  box.innerHTML = `
    <h3>${esc(game.i18n.localize("FFD20.ManaPoints"))}</h3>
    <div class="info-box-joined">
      <div class="info-box current">
        <h5>${esc(game.i18n.localize("PF1.Current"))}</h5>
        <input type="text" class="value ffd20-mp-input" data-ffd20-mp="value" value="${mp.value}" ${editable ? "" : "disabled"}>
      </div>
      <div class="info-box maximum" ${sources ? `data-tooltip="${esc(sources)}"` : ""}>
        <h5>${esc(game.i18n.localize("PF1.Max.Label"))}</h5>
        <span class="value text-box readonly">${mp.max}</span>
      </div>
      <div class="info-box temp">
        <h5>${esc(game.i18n.localize("PF1.Health.Temp.Short"))}</h5>
        <input type="text" class="value ffd20-mp-input" data-ffd20-mp="temp" value="${mp.temp || ""}" placeholder="0" ${editable ? "" : "disabled"}>
      </div>
      <div class="info-box recover" data-tooltip="${esc(game.i18n.localize("FFD20PF1.MP.RecoveryHint"))}">
        <h5>${esc(game.i18n.localize("FFD20PF1.MP.RecoveryShort"))}</h5>
        <span class="value text-box readonly">${mp.recover}</span>
      </div>
    </div>`;
  host.after(box);

  for (const input of box.querySelectorAll("input.ffd20-mp-input")) {
    input.addEventListener("focus", () => input.select());
    input.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") {
        ev.preventDefault();
        input.blur();
      }
    });
    input.addEventListener("change", async (ev) => {
      ev.stopPropagation();
      const key = input.dataset.ffd20Mp;
      const current = key === "temp" ? mp.temp : mp.value;
      const next = parseInput(input.value, current);
      if (next === null) {
        input.value = key === "temp" ? mp.temp || "" : mp.value;
        return;
      }
      await setMP(actor, { [key]: next });
    });
  }
}

/**
 * MP settings on the class sheet's Details tab: progression, table/half/manual, manual MP, casting stat.
 * Changing one saves it straight into the class's flags; the actor then recalculates on its own.
 */
function onRenderClassSheet(app, html) {
  const item = app.item ?? app.document;
  const root = html instanceof HTMLElement ? html : html?.[0];
  if (item?.type !== "class" || !root) return;

  root.querySelectorAll(".ffd20-class-mp").forEach((el) => el.remove());
  const tab = root.querySelector('.tab[data-tab="details"]');
  if (!tab) return;

  const mp = getClassMP(item);
  const cfg = pf1.config.ffd20 ?? {};
  const editable = app.isEditable ?? item.isOwner;

  const wrap = document.createElement("div");
  wrap.className = "ffd20-class-mp";
  wrap.innerHTML = `
    <h3 class="form-header">${esc(game.i18n.localize("FFD20PF1.MP.ClassHeader"))}</h3>
    <div class="form-group">
      <label>${esc(game.i18n.localize("FFD20PF1.MP.Progression"))}</label>
      <div class="form-fields">${selectHTML("progression", cfg.classBaseMPTypes ?? {}, mp.progression)}</div>
    </div>
    <div class="form-group">
      <label>${esc(game.i18n.localize("FFD20PF1.MP.Auto"))}</label>
      <div class="form-fields">${selectHTML("auto", cfg.classBaseMPauto ?? {}, mp.auto)}</div>
      <p class="hint">${esc(game.i18n.localize("FFD20PF1.MP.AutoHint"))}</p>
    </div>
    <div class="form-group">
      <label>${esc(game.i18n.localize("FFD20PF1.MP.Manual"))}</label>
      <div class="form-fields"><input type="number" step="1" data-ffd20-mp="manual" value="${mp.manual}"></div>
    </div>
    <div class="form-group">
      <label>${esc(game.i18n.localize("FFD20PF1.MP.CastingStat"))}</label>
      <div class="form-fields">${selectHTML("castingStat", cfg.classCastingStats ?? {}, mp.castingStat)}</div>
    </div>`;

  // Put it right above PF1's own spellcasting section when present
  let before = tab.querySelector(".spellcasting-type");
  while (before && before.previousElementSibling && !before.matches("h3.form-header")) before = before.previousElementSibling;
  if (before?.matches("h3.form-header")) before.before(wrap);
  else tab.append(wrap);

  for (const el of wrap.querySelectorAll("[data-ffd20-mp]")) {
    if (!editable) el.disabled = true;
    el.addEventListener("change", async (ev) => {
      ev.stopPropagation();
      const key = el.dataset.ffd20Mp;
      const value = key === "manual" ? Number(el.value) || 0 : el.value;
      await item.update({ [`flags.${FLAG}.mp.${key}`]: value });
    });
  }
}

/**
 * On a spellbook (spellcasting profile) that uses spell points: choose whether it spends the shared MP pool
 * or its own spell points. Empty means "follow the world setting".
 */
function onRenderSpellcastingSheet(app, html) {
  const item = app.item ?? app.document;
  const root = html instanceof HTMLElement ? html : html?.[0];
  if (item?.type !== "spellcasting" || !root) return;

  root.querySelectorAll(".ffd20-mp-source").forEach((el) => el.remove());
  const enabled = root.querySelector('[name="system.spellPoints.enabled"]');
  const anchor = enabled?.closest(".form-group, label, fieldset");
  if (!anchor) return;

  const mode = item.flags?.[FLAG]?.mpSource ?? "";
  const def = game.settings.get(MODULE_ID, "mpPoolDefault") ? "FFD20PF1.MP.SourcePool" : "FFD20PF1.MP.SourceOwn";
  const choices = {
    "": game.i18n.format("FFD20PF1.MP.SourceDefault", { mode: game.i18n.localize(def) }),
    pool: "FFD20PF1.MP.SourcePool",
    own: "FFD20PF1.MP.SourceOwn",
  };
  const group = document.createElement("div");
  group.className = "form-group ffd20-mp-source";
  group.innerHTML = `
    <label>${esc(game.i18n.localize("FFD20PF1.MP.Source"))}</label>
    <div class="form-fields">${selectHTML("mpSource", choices, mode)}</div>
    <p class="hint">${esc(game.i18n.localize("FFD20PF1.MP.SourceHint"))}</p>`;
  const fieldset = anchor.closest("fieldset") ?? anchor;
  fieldset.append(group);

  const select = group.querySelector("select");
  if (!(app.isEditable ?? item.isOwner)) select.disabled = true;
  select.addEventListener("change", async (ev) => {
    ev.stopPropagation();
    await item.update({ [`flags.${FLAG}.mpSource`]: select.value || null });
  });
}

/* -------------------------------------------- */
/*  Setup                                       */
/* -------------------------------------------- */

/**
 * World settings (Game Settings > Configure Settings > FFd20 Rules). `scope: "world"` means one value
 * for everyone, and only the GM can change it.
 */
export function registerMPSettings() {
  game.settings.register(MODULE_ID, "mpPoolDefault", {
    name: "FFD20PF1.Settings.MPPool.Name",
    hint: "FFD20PF1.Settings.MPPool.Hint",
    scope: "world",
    config: true,
    type: Boolean,
    default: true,
    onChange: () => game.actors?.forEach((a) => a.reset()),
  });
  game.settings.register(MODULE_ID, "mpCostFormula", {
    name: "FFD20PF1.Settings.MPCost.Name",
    hint: "FFD20PF1.Settings.MPCost.Hint",
    scope: "world",
    config: true,
    type: String,
    default: "@sl",
  });
}

/** Called from main.mjs during "init": listen to the hooks this file needs. */
export function initMP() {
  Hooks.on("pf1.change.defaults", addDefaultChanges);
  Hooks.on("pf1.change.targets", (target, result, { actor } = {}) => onChangeTargets(target, result, actor));
  Hooks.on("pf1.actor.prepareBaseData", onPrepareBase);
  Hooks.on("pf1.actor.prepareDerivedData", onPrepareDerived);
  Hooks.on("pf1.rollData", onRollData);
  Hooks.on("pf1.rest.configure", onRestConfigure);
  Hooks.on("modifyTokenAttribute", onModifyTokenAttribute);
  Hooks.on("renderActorSheetPF", onRenderActorSheet);
  Hooks.on("renderClassSheetPF", onRenderClassSheet);
  Hooks.on("renderSpellcastingSheetPF", onRenderSpellcastingSheet);
}

/** Called from main.mjs during "setup": replace (wrap) PF1 methods. */
export function setupMP() {
  patchApplyDamage();
  patchSpells();
  patchTokenBars();
}

export const api = { getClassMP, getStoredMP, usesPool, setMP, spendMP };
