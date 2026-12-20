/**
 * Multi-school spells.
 *
 * Many FFd20 spells belong to two schools at once, for example Enhancing and Elemental.
 * In FFd20 data such a spell has the school "multi" (Multi-School), and its real schools are listed
 * separately. The content module keeps that list at `spell.flags["ffd20-pf1"].multischool`,
 * for example ["enh", "ele"].
 *
 * This file:
 *   - adds a "Schools" picker under the school on the spell sheet,
 *   - writes the schools into the spell's labels, so the spell card shows "Multi-School (Enhancing, Elemental)",
 *   - adds a "Schools" line to the spell's chat card.
 */

import { FLAG } from "./constants.mjs";

/**
 * All schools a multi-school spell can list: FFd20's own plus PF1's (Evocation, Necromancy, ...),
 * since FFd20 spells sometimes mix the two. Returns { key: localized label }.
 */
function schoolChoices() {
  const out = {};
  const add = (obj) => {
    for (const [k, label] of Object.entries(obj ?? {})) {
      if (k === "multi" || k in out) continue; // "Multi-School" can't be one of its own parts
      out[k] = game.i18n.localize(label);
    }
  };
  add(pf1.config.ffd20?.spellMultischools);
  add(pf1.config.spellSchools);
  return out;
}

/**
 * Read a spell's list of schools.
 *
 * Some converted entries glue two keys together, like "enfele" (Enfeebling + Elemental). If a key is
 * unknown, we try to split it into known keys from left to right before giving up and showing it as is.
 *
 * @param {Item} item - A spell
 * @returns {string[]} school keys
 */
export function getSchools(item) {
  let raw = item?.flags?.[FLAG]?.multischool ?? [];
  if (typeof raw === "string") raw = raw.split(/[;,]/); // tolerate "enh;ele"
  if (!Array.isArray(raw)) return [];

  const known = schoolChoices();
  const keys = Object.keys(known).sort((a, b) => b.length - a.length); // try longer keys first ("heal" before "he...")
  const out = [];
  for (let key of raw) {
    key = String(key).trim();
    if (!key) continue;
    if (key in known) {
      out.push(key);
      continue;
    }
    // Greedy split: peel a known key off the front until the string is used up
    const parts = [];
    let rest = key;
    while (rest) {
      const hit = keys.find((k) => rest.startsWith(k));
      if (!hit) break;
      parts.push(hit);
      rest = rest.slice(hit.length);
    }
    if (!rest && parts.length) out.push(...parts);
    else out.push(key); // unknown: keep it, it will show as the raw key
  }
  return [...new Set(out)]; // Set removes duplicates
}

/** Localized, comma-joined school names, e.g. "Enhancing, Elemental". */
export function schoolNames(item) {
  const known = schoolChoices();
  return getSchools(item).map((k) => known[k] ?? k);
}

/* -------------------------------------------- */
/*  Labels and chat card                        */
/* -------------------------------------------- */

function patchSpellModel() {
  const proto = pf1.models.item.SpellModel.prototype;

  // getLabels fills the short texts PF1 shows on the spell card ("School: Evocation (Fire)").
  const origLabels = proto.getLabels;
  proto.getLabels = function (labels, options) {
    origLabels.call(this, labels, options);
    // `this` is the spell's data model; `this.parent` is the spell item itself
    const names = schoolNames(this.parent);
    if (names.length) {
      labels.multischool = names.join(", ");
      // Put the real schools after "Multi-School" the way FFd20 did
      labels.school = labels.school ? `${game.i18n.localize(labels.school)} (${labels.multischool})` : labels.multischool;
    }
  };

  // getChatData builds the property tags at the bottom of the chat card.
  const origChat = proto.getChatData;
  proto.getChatData = async function (options) {
    const result = await origChat.call(this, options);
    const names = schoolNames(this.parent);
    const common = result?.properties?.find?.((p) => p.id === "common")?.value;
    if (names.length && common) {
      common.push({ text: `${game.i18n.localize("FFD20PF1.Multischool.Label")}: ${names.join(", ")}` });
    }
    return result;
  };
}

/* -------------------------------------------- */
/*  Spell sheet                                 */
/* -------------------------------------------- */

/**
 * Show the schools as tags under PF1's "School" dropdown, with a button that opens a checklist dialog.
 */
function onRenderSpellSheet(app, html) {
  const item = app.item ?? app.document;
  const root = html instanceof HTMLElement ? html : html?.[0];
  if (item?.type !== "spell" || !root) return;
  root.querySelectorAll(".ffd20-multischool").forEach((el) => el.remove());

  const schoolGroup = root.querySelector('select[name="system.school"]')?.closest(".form-group");
  if (!schoolGroup) return;

  const schools = getSchools(item);
  const known = schoolChoices();
  // Only show the row when it matters: the spell is Multi-School, or already lists schools
  if (item.system.school !== "multi" && !schools.length) return;

  const esc = foundry.utils.escapeHTML;
  const group = document.createElement("div");
  group.className = "form-group ffd20-multischool";
  group.innerHTML = `
    <label>${esc(game.i18n.localize("FFD20PF1.Multischool.Label"))}</label>
    <div class="form-fields">
      <ul class="traits-list tag-list">
        ${schools.length ? schools.map((k) => `<li class="tag">${esc(known[k] ?? k)}</li>`).join("") : `<span class="placeholder">${esc(game.i18n.localize("PF1.NonApplicable"))}</span>`}
      </ul>
      <div class="controls">
        <a class="ffd20-edit-schools${app.isEditable ? "" : " disabled"}" data-tooltip="${esc(game.i18n.localize("FFD20PF1.Multischool.Edit"))}"><i class="fa-solid fa-edit fa-fw" inert></i></a>
      </div>
    </div>`;
  schoolGroup.after(group);

  if (!app.isEditable) return;
  group.querySelector(".ffd20-edit-schools").addEventListener("click", (event) => {
    event.preventDefault();
    editSchools(item);
  });
}

/**
 * Small dialog with one checkbox per school. Uses Foundry v13+'s DialogV2.
 *
 * @param {Item} item
 */
async function editSchools(item) {
  const current = new Set(getSchools(item));
  const esc = foundry.utils.escapeHTML;
  const boxes = Object.entries(schoolChoices())
    .sort((a, b) => a[1].localeCompare(b[1]))
    .map(
      ([k, label]) =>
        `<label class="checkbox"><input type="checkbox" name="${esc(k)}" ${current.has(k) ? "checked" : ""}> ${esc(label)}</label>`,
    )
    .join("");

  const result = await foundry.applications.api.DialogV2.prompt({
    window: { title: game.i18n.localize("FFD20PF1.Multischool.Edit") },
    content: `<div class="ffd20-school-grid">${boxes}</div>`,
    ok: {
      label: game.i18n.localize("PF1.Save"),
      // Runs when OK is pressed; returns the names of the ticked boxes
      callback: (_event, button) => [...button.form.querySelectorAll("input:checked")].map((i) => i.name),
    },
    rejectClose: false, // closing the window returns null instead of throwing an error
  });
  if (!result) return;

  const update = { [`flags.${FLAG}.multischool`]: result };
  // Two or more schools: make it a Multi-School spell, like FFd20 data does
  if (result.length > 1 && item.system.school !== "multi") update["system.school"] = "multi";
  await item.update(update);
}

/* -------------------------------------------- */
/*  Registration                                */
/* -------------------------------------------- */

export function initMultischool() {
  Hooks.on("renderSpellSheetPF", onRenderSpellSheet);
}

export function setupMultischool() {
  patchSpellModel();
}

export const api = { getSchools, schoolNames };
