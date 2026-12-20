/**
 * Class sub-type and parent class.
 *
 * FFd20 sorts classes into Core, Base and Hybrid classes, each with archetype variants
 * ("Core Archetype" and so on), and an archetype names the class it belongs to ("parent class").
 * These are labels for people and for sorting; they do not change any numbers.
 *
 * The content module stores them as:
 *   item.flags["ffd20-pf1"].classType    one of pf1.config.ffd20.classSubTypes (none, core, coreArc, base, ...)
 *   item.flags["ffd20-pf1"].parentClass  free text, the parent class's name
 *
 * This file shows both as fields at the top of the class sheet's Details tab.
 */

import { FLAG } from "./constants.mjs";

const esc = (s) => foundry.utils.escapeHTML(String(s ?? ""));

/** Read the two values with safe defaults. */
export function getClassInfo(item) {
  const f = item?.flags?.[FLAG] ?? {};
  return { classType: f.classType || "none", parentClass: f.parentClass || "" };
}

function onRenderClassSheet(app, html) {
  const item = app.item ?? app.document;
  const root = html instanceof HTMLElement ? html : html?.[0];
  if (item?.type !== "class" || !root) return;

  // Remove the copy from the previous render, if any
  root.querySelectorAll(".ffd20-class-info").forEach((el) => el.remove());
  const tab = root.querySelector('.tab[data-tab="details"]');
  if (!tab) return;

  const info = getClassInfo(item);
  const types = pf1.config.ffd20?.classSubTypes ?? {};

  // Suggest parent classes: other classes on the same actor, plus every class name in FFd20's class packs.
  // A <datalist> gives the text box a dropdown of suggestions while still allowing any text.
  const names = new Set();
  for (const cls of item.actor?.itemTypes?.class ?? []) if (cls !== item) names.add(cls.name);
  for (const pack of game.packs) {
    if (pack.metadata.packageName !== FLAG || pack.documentName !== "Item") continue;
    // The index is a small summary of every entry that Foundry keeps in memory, so this costs nothing
    for (const entry of pack.index) if (entry.type === "class") names.add(entry.name);
  }
  const listId = `ffd20-parent-${item.id ?? foundry.utils.randomID()}`;

  const wrap = document.createElement("div");
  wrap.className = "ffd20-class-info";
  wrap.innerHTML = `
    <div class="form-group">
      <label>${esc(game.i18n.localize("FFD20PF1.ClassInfo.Type"))}</label>
      <div class="form-fields">
        <select data-ffd20-class="classType">
          ${Object.entries(types)
            .map(([k, label]) => `<option value="${esc(k)}"${k === info.classType ? " selected" : ""}>${esc(game.i18n.localize(label))}</option>`)
            .join("")}
        </select>
      </div>
    </div>
    <div class="form-group">
      <label>${esc(game.i18n.localize("FFD20PF1.ClassInfo.Parent"))}</label>
      <div class="form-fields">
        <input type="text" data-ffd20-class="parentClass" value="${esc(info.parentClass)}" list="${listId}">
        <datalist id="${listId}">${[...names].sort().map((n) => `<option value="${esc(n)}"></option>`).join("")}</datalist>
      </div>
      <p class="hint">${esc(game.i18n.localize("FFD20PF1.ClassInfo.ParentHint"))}</p>
    </div>`;
  tab.prepend(wrap);

  for (const el of wrap.querySelectorAll("[data-ffd20-class]")) {
    if (!app.isEditable) el.disabled = true;
    el.addEventListener("change", async (event) => {
      event.stopPropagation();
      await item.update({ [`flags.${FLAG}.${el.dataset.ffd20Class}`]: el.value || null });
    });
  }
}

export function initClassInfo() {
  Hooks.on("renderClassSheetPF", onRenderClassSheet);
}

export const api = { getClassInfo };
