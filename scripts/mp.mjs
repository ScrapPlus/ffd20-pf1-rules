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

export const FLAG = "ffd20-pf1";
const MODULE_ID = "ffd20-pf1-rules";
const MP_PATHS = {
  mmp: "system.attributes.mp.max",
  mprec: "system.attributes.mp.recover",
};

const CLASS_DEFAULTS = { progression: "noncaster", auto: "yes", castingStat: "noncaster", manual: 0 };
const ABILITIES = {
  int: ["int"],
  wis: ["wis"],
  cha: ["cha"],
  intAndWis: ["int", "wis"],
};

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
  const out = { ...CLASS_DEFAULTS };
  for (const key of Object.keys(CLASS_DEFAULTS)) {
    const v = flag[key];
    if (v !== undefined && v !== null && v !== "") out[key] = v;
  }
  out.manual = Number(out.manual) || 0;
  if (!ABILITIES[out.castingStat]) out.castingStat = "noncaster";
  return out;
}

/** Highest spell level a class has reached on its MP progression. */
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

/** Class MP from the FFd20 progression tables. */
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

    // Bonus MP from the casting ability, for each spell level the class can cast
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

    // MP recovery counts caster levels of casting classes (half-casters from 4th level)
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

function makeOverride() {
  const result = { add: Object.create(null), set: Object.create(null) };
  for (const k of Object.keys(pf1.config.bonusTypes)) {
    result.add[k] = { value: null, sources: [] };
    result.set[k] = { value: null, sources: [] };
  }
  return result;
}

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

/** Persisted MP state, reading FFd20's old attribute data if that is all there is. */
export function getStoredMP(actor) {
  const st = actor?.flags?.[FLAG]?.mp ?? {};
  return {
    offset: Number(st.offset) || 0,
    temp: Number(st.temp) || 0,
    base: Number(st.base) || 0,
  };
}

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

function onPrepareDerived(actor) {
  const mp = actor.system?.attributes?.mp;
  if (!mp) return;
  mp.max = Math.max(0, Math.floor(mp.max) || 0);
  mp.recover = Math.max(0, Math.floor(mp.recover) || 0);
  mp.value = mp.max + mp.offset;
  for (const profile of actor.itemTypes?.spellcasting ?? []) syncProfile(profile.system);
}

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
  return game.settings.get(MODULE_ID, "mpPoolDefault");
}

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
  if (!mp || !amount) return;
  let value = mp.value;
  let temp = mp.temp;
  if (amount > 0) {
    const fromTemp = Math.min(temp, amount);
    temp -= fromTemp;
    value -= amount - fromTemp;
    if (clamp) value = Math.max(0, value);
  }
  else {
    value = Math.max(value, Math.min(mp.max, value - amount));
    if (!clamp) value = mp.value - amount;
  }
  return actor.update(mpUpdate(actor, { value, temp }));
}

/** Parse "5", "+5" or "-3" against a current value. */
function parseInput(raw, current) {
  const str = String(raw).trim();
  if (!str) return null;
  const n = Number(str.replace(/^\+/, ""));
  if (!Number.isFinite(n)) return null;
  return /^[+-]/.test(str) ? current + n : n;
}

/* -------------------------------------------- */
/*  Damage, rest, token bars                    */
/* -------------------------------------------- */

function patchApplyDamage() {
  const proto = CONFIG.Actor.documentClass.prototype;
  const orig = proto.applyDamage;
  proto.applyDamage = async function (value = 0, options = {}) {
    if (options.asManaDamage === undefined && options.instances?.length) {
      options.asManaDamage = options.instances.every((i) => i.types?.has?.("manapoint"));
    }
    if (!options.asManaDamage || !this.system?.attributes?.mp) return orig.call(this, value, options);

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
}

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

function patchSpells() {
  const SpellModel = pf1.models.item.SpellModel;
  const SpellcastingModel = pf1.models.item.SpellcastingModel;

  // Spells in a pooled profile pay from the pool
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

  // Default MP cost: FFd20 charges the spell level
  const origFormula = SpellModel.prototype.getDefaultChargeFormula;
  SpellModel.prototype.getDefaultChargeFormula = function (...args) {
    if (this.spellPoints?.enabled && !this.spellPoints?.cost) {
      const profile = this.getProfile?.();
      if (profile && usesPool(profile)) return game.settings.get(MODULE_ID, "mpCostFormula") || "@sl";
    }
    return origFormula.apply(this, args);
  };

  // Pooled profiles show the pool as their spell points
  const origFinalize = SpellcastingModel.prototype.finalizeData;
  SpellcastingModel.prototype.finalizeData = function (...args) {
    const rv = origFinalize.apply(this, args);
    syncProfile(this);
    return rv;
  };

  // Editing the spell points on the sheet edits the pool
  const origIndirect = SpellcastingModel.prototype._updateIndirect;
  SpellcastingModel.prototype._updateIndirect = function (subject, value) {
    if (subject?.length === 1 && subject[0] === "sp" && usesPool(this)) {
      const actor = this.parent.actor;
      const mp = actor.system.attributes.mp;
      return spendMP(actor, mp.value + mp.temp - value, { clamp: false });
    }
    return origIndirect.call(this, subject, value);
  };

  // Resting must not reset a pooled profile's own (unused) points over the pool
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

function selectHTML(name, choices, selected) {
  const opts = Object.entries(choices)
    .map(([k, label]) => `<option value="${esc(k)}"${k === selected ? " selected" : ""}>${esc(game.i18n.localize(label))}</option>`)
    .join("");
  return `<select data-ffd20-mp="${name}">${opts}</select>`;
}

/** MP box next to hit points on character and NPC sheets. */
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

/** MP settings on the class sheet's details tab. */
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

/** MP source choice on spellcasting profiles that use spell points. */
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

export function setupMP() {
  patchApplyDamage();
  patchSpells();
  patchTokenBars();
}

export const api = { getClassMP, getStoredMP, usesPool, setMP, spendMP };
