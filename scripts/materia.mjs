/**
 * FFd20 materia on PF1 v12.
 *
 * Materia are equipment items with sub-type "materia". The FFd20-only data lives in item flags `ffd20-pf1`:
 *   materia        true for materia
 *   materiaType    ability | independent | spell | summon | support
 *   materiaRarity  common | uncommon | rare | legendary
 *   materiaSlot    which slots it fits (any, weapon, armor, shield, weaponarmor, armorShield, other)
 *   materiaSlotted which slot it is in now (unslotted, weapon, shield, armor, other)
 *   materiaHost    id of the owned weapon or armor it is slotted into (optional)
 *
 * The UI adds a Materia section to the materia item sheet, a tag in the actor's inventory, and a list of
 * slotted materia on the weapon or armor that holds them.
 */

import { FLAG } from "./constants.mjs";

/** Make text safe to put inside HTML (turns < > & " into codes). Use it on anything a user could have typed. */
const esc = (s) => foundry.utils.escapeHTML(String(s ?? ""));
/** Translate a language key such as "FFD20.Materia.Rarity.Rare" into the player's language (lang/en.json). */
const loc = (k) => game.i18n.localize(k ?? "");

/** True for materia: equipment whose sub-type is "materia", or that the content marked as materia. */
export const isMateria = (item) => item?.type === "equipment" && (item.system?.subType === "materia" || !!item.flags?.[FLAG]?.materia);

/** Read a materia's settings in one place, with defaults, so the rest of the file never reads flags directly. */
function getMateria(item) {
  const f = item.flags?.[FLAG] ?? {};
  return {
    type: f.materiaType ?? item.system?.equipmentSubtype ?? "",
    rarity: f.materiaRarity ?? "",
    slot: f.materiaSlot ?? item.system?.slot ?? "any",
    slotted: f.materiaSlotted ?? "unslotted",
    host: f.materiaHost ?? "",
  };
}

/** Which FFd20 slot a holder item counts as: weapon, armor, shield or other. */
function hostSlot(host) {
  if (!host) return "unslotted";
  if (host.type === "weapon" || host.type === "attack") return "weapon";
  if (host.type === "equipment") {
    if (host.system?.subType === "armor") return "armor";
    if (host.system?.subType === "shield") return "shield";
  }
  return "other";
}

/** Owned items a materia could be slotted into. */
function candidateHosts(actor, materia) {
  if (!actor) return [];
  return actor.items.filter((i) => i.id !== materia.id && !isMateria(i) && (i.type === "weapon" || i.type === "equipment"));
}

function rarityLabel(key) {
  return loc(pf1.config.ffd20?.materia?.Rarity?.[key]);
}

function typeChoices() {
  const types = foundry.utils.deepClone(pf1.config.equipmentTypes?.materia ?? {});
  delete types._label;
  return types;
}

function select(name, choices, selected, blank) {
  let opts = blank !== undefined ? `<option value="">${esc(blank)}</option>` : "";
  opts += Object.entries(choices)
    .map(([k, label]) => `<option value="${esc(k)}"${k === selected ? " selected" : ""}>${esc(loc(label))}</option>`)
    .join("");
  return `<select data-ffd20-materia="${name}">${opts}</select>`;
}

/** Materia section on a materia's own sheet. */
function renderMateriaSection(app, root, item) {
  // Build the section as HTML text, put it at the top of the Details tab, then attach change listeners.
  // Each <select> has a data-ffd20-materia attribute naming the flag it edits, so one listener handles all.
  const tab = root.querySelector('.tab[data-tab="details"]');
  if (!tab) return;
  const m = getMateria(item);
  const cfg = pf1.config.ffd20?.materia ?? {};
  const hosts = candidateHosts(item.actor, item);
  const hostChoices = Object.fromEntries(hosts.map((h) => [h.id, h.name]));

  const wrap = document.createElement("div");
  wrap.className = "ffd20-materia";
  wrap.innerHTML = `
    <h3 class="form-header">${esc(loc("FFD20.Subtypes.Item.equipment.materia.Single"))}</h3>
    <div class="form-group">
      <label>${esc(loc("FFD20PF1.Materia.Type"))}</label>
      <div class="form-fields">${select("materiaType", typeChoices(), m.type, "")}</div>
    </div>
    <div class="form-group">
      <label>${esc(loc("FFD20PF1.Materia.Rarity"))}</label>
      <div class="form-fields">${select("materiaRarity", cfg.Rarity ?? {}, m.rarity, "")}</div>
    </div>
    <div class="form-group">
      <label>${esc(loc("FFD20PF1.Materia.Fits"))}</label>
      <div class="form-fields">${select("materiaSlot", pf1.config.equipmentSlots?.materia ?? {}, m.slot)}</div>
    </div>
    <div class="form-group">
      <label>${esc(loc("FFD20PF1.Materia.Slotted"))}</label>
      <div class="form-fields">${select("materiaSlotted", cfg.Slot ?? {}, m.slotted)}</div>
    </div>
    ${
      item.actor
        ? `<div class="form-group">
      <label>${esc(loc("FFD20PF1.Materia.Host"))}</label>
      <div class="form-fields">${select("materiaHost", hostChoices, m.host, loc("FFD20PF1.Materia.NoHost"))}</div>
      <p class="hint">${esc(loc("FFD20PF1.Materia.HostHint"))}</p>
    </div>`
        : ""
    }`;
  tab.prepend(wrap);

  const editable = app.isEditable ?? item.isOwner;
  for (const el of wrap.querySelectorAll("[data-ffd20-materia]")) {
    if (!editable) el.disabled = true;
    el.addEventListener("change", async (ev) => {
      ev.stopPropagation();
      const key = el.dataset.ffd20Materia;
      // `[`...`]: value` inside { } is a "computed key": the key is built from the text in the backticks.
      // Saving null removes the value.
      const update = { [`flags.${FLAG}.materia`]: true, [`flags.${FLAG}.${key}`]: el.value || null };
      if (key === "materiaHost") update[`flags.${FLAG}.materiaSlotted`] = hostSlot(item.actor?.items.get(el.value));
      if (key === "materiaSlotted" && el.value === "unslotted") update[`flags.${FLAG}.materiaHost`] = null;
      await item.update(update);
    });
  }
}

/** List of materia slotted into a weapon or armor, on that item's sheet. */
function renderHostSection(root, item) {
  const actor = item.actor;
  if (!actor) return;
  const slotted = actor.items.filter((i) => isMateria(i) && i.flags?.[FLAG]?.materiaHost === item.id);
  if (!slotted.length) return;
  const tab = root.querySelector('.tab[data-tab="details"]');
  if (!tab) return;

  const wrap = document.createElement("div");
  wrap.className = "ffd20-materia";
  wrap.innerHTML = `
    <h3 class="form-header">${esc(loc("FFD20PF1.Materia.SlottedHere"))}</h3>
    <ul class="ffd20-materia-list">
      ${slotted
        .map((m) => {
          const r = rarityLabel(getMateria(m).rarity);
          return `<li data-item-id="${m.id}"><img src="${esc(m.img)}" alt=""><a class="ffd20-open">${esc(m.name)}</a>${r ? ` <span class="ffd20-materia-rarity">${esc(r)}</span>` : ""}</li>`;
        })
        .join("")}
    </ul>`;
  tab.prepend(wrap);
  for (const a of wrap.querySelectorAll("a.ffd20-open")) {
    a.addEventListener("click", (ev) => {
      ev.preventDefault();
      actor.items.get(a.closest("li").dataset.itemId)?.sheet.render(true);
    });
  }
}

/**
 * Runs after a weapon or equipment sheet is drawn. Materia get their settings section; weapons and armor
 * get the list of materia slotted into them. We always remove last render's copy first, because sheets
 * redraw often and we would otherwise add the section twice.
 */
function onRenderItemSheet(app, html) {
  const item = app.item ?? app.document;
  const root = html instanceof HTMLElement ? html : html?.[0];
  if (!item || !root) return;
  root.querySelectorAll(".ffd20-materia").forEach((el) => el.remove());
  if (isMateria(item)) renderMateriaSection(app, root, item);
  else if (item.type === "weapon" || item.type === "equipment") renderHostSection(root, item);
}

/** Rarity and host tag after each materia's name in the inventory. */
function onRenderActorSheet(app, html) {
  const actor = app.actor ?? app.document;
  const root = html instanceof HTMLElement ? html : html?.[0];
  if (!actor || !root) return;
  for (const li of root.querySelectorAll("li.item[data-item-id]")) {
    const item = actor.items.get(li.dataset.itemId);
    if (!isMateria(item)) continue;
    const name = li.querySelector(".item-name");
    if (!name) continue;
    name.querySelectorAll(".ffd20-materia-tag").forEach((el) => el.remove());
    const m = getMateria(item);
    const parts = [];
    if (m.rarity) parts.push(rarityLabel(m.rarity));
    const host = m.host ? actor.items.get(m.host) : null;
    if (host) parts.push(game.i18n.format("FFD20PF1.Materia.InHost", { name: host.name }));
    else if (m.slotted && m.slotted !== "unslotted") parts.push(loc(pf1.config.ffd20?.materia?.Slot?.[m.slotted]));
    if (!parts.length) continue;
    const tag = document.createElement("span");
    tag.className = `ffd20-materia-tag rarity-${m.rarity || "none"}`;
    tag.textContent = parts.join(" · ");
    name.append(tag);
  }
}

/** Unslot materia whose host item is deleted. */
/*
 * "deleteItem" runs on every connected computer. Checking userId === game.user.id makes only the person who
 * deleted the item do the clean-up, so it isn't done several times at once.
 */
function onDeleteItem(item, _options, userId) {
  if (userId !== game.user.id || !item.actor) return;
  const updates = item.actor.items
    .filter((i) => isMateria(i) && i.flags?.[FLAG]?.materiaHost === item.id)
    .map((i) => ({ _id: i.id, [`flags.${FLAG}.materiaHost`]: null, [`flags.${FLAG}.materiaSlotted`]: "unslotted" }));
  if (updates.length) item.actor.updateEmbeddedDocuments("Item", updates);
}

/** Mark items as materia when their sub-type is switched to materia. */
/** "preUpdateItem" runs just before an item is saved, and can add to what is saved (`changes`). */
function onPreUpdateItem(item, changes) {
  const sub = foundry.utils.getProperty(changes, "system.subType");
  if (item.type === "equipment" && sub === "materia" && !item.flags?.[FLAG]?.materia) {
    foundry.utils.setProperty(changes, `flags.${FLAG}.materia`, true);
  }
}

export function initMateria() {
  Hooks.on("renderEquipmentSheetPF", onRenderItemSheet);
  Hooks.on("renderWeaponSheetPF", onRenderItemSheet);
  Hooks.on("renderActorSheetPF", onRenderActorSheet);
  Hooks.on("deleteItem", onDeleteItem);
  Hooks.on("preUpdateItem", onPreUpdateItem);
}

export const api = { isMateria, getMateria };
