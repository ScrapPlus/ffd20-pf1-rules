/**
 * MP damage on attacks, chat cards, the Apply Damage dialog and inline @Damage links.
 *
 * In the FFd20 system an action (an attack or spell use) had a "MP Damage" checkbox. When ticked:
 *   - the chat card got an "MP Damage" (or "MP Healing") tag among its properties,
 *   - clicking Apply took the damage off the target's MP instead of their HP.
 * The Apply Damage dialog also had an MP option, and inline links could say "this is MP damage".
 *
 * PF1 v12 has none of this, and a module cannot add new fields to PF1's data models. What a module CAN do:
 *   1. Store extra data in "flags". Every document (actor, item, chat message) and every action has a
 *      `flags` object where modules may keep their own data, under their own key (a "scope").
 *      We use `action.flags["ffd20-pf1"].manadamage = true`.
 *   2. Listen to "hooks". Foundry and PF1 call named hooks at certain moments (for example
 *      "renderActionSheet" right after the action sheet is drawn). `Hooks.on(name, fn)` runs `fn` then.
 *   3. "Wrap" a method: keep a reference to PF1's original function, replace it with ours, and call the
 *      original from inside ours. Our code then runs before or after PF1's, without copying PF1's code.
 *
 * The actual MP update happens in mp.mjs (`spendMP`); this file only decides WHEN damage is MP damage.
 */

import { FLAG } from "./constants.mjs";

/** Is this action marked as dealing MP damage? `?.` stops with `undefined` instead of an error if a part is missing. */
export const isManaAction = (action) => !!action?.flags?.[FLAG]?.manadamage;

/**
 * Decide whether damage being applied should go to MP.
 * Called from mp.mjs's applyDamage wrapper with the options PF1 passes around.
 *
 * Order matters: an explicit true/false (from the dialog checkbox or a macro) always wins.
 *
 * @param {object} options - PF1's ApplyDamageOptions
 * @returns {boolean}
 */
export function inferManaDamage(options) {
  // 1. Someone already decided (dialog checkbox, macro, inline link)
  if (typeof options.asManaDamage === "boolean") return options.asManaDamage;

  // 2. The chat card of an action marked "MP damage" (we store this on the message, see generateChatMetadata below)
  if (options.message?.system?.config?.[FLAG]?.manadamage) return true;

  // 3. The action itself, when PF1 passes it along
  if (isManaAction(options.action)) return true;

  // 4. Every damage instance is of the MP damage type
  if (options.instances?.length) return options.instances.every((i) => i.types?.has?.("manapoint"));

  return false;
}

/* -------------------------------------------- */
/*  1. Checkbox on the action sheet             */
/* -------------------------------------------- */

/**
 * Add an "MP damage" checkbox next to PF1's "Nonlethal" checkbox on the action sheet.
 *
 * @param {ApplicationV2} app - The action sheet. `app.action` is the action being edited.
 * @param {HTMLElement} html - The sheet's HTML element.
 */
function onRenderActionSheet(app, html) {
  const action = app.action;
  const root = html instanceof HTMLElement ? html : html?.[0];
  if (!action || !root) return;

  // Sheets re-render often. Remove what we added last time so we never end up with two checkboxes.
  root.querySelectorAll(".ffd20-manadamage").forEach((el) => el.remove());

  // Find PF1's nonlethal checkbox and put ours right after its <label>.
  const nonlethal = root.querySelector('input[name="nonlethal"]')?.closest("label");
  if (!nonlethal) return;

  const label = document.createElement("label");
  label.className = "checkbox ffd20-manadamage";
  label.dataset.tooltip = game.i18n.localize("FFD20PF1.ManaDamage.Hint");
  // No `name` attribute on purpose: PF1's form handler would try to save it as a real action field and fail.
  label.innerHTML = `<input type="checkbox" ${isManaAction(action) ? "checked" : ""}> ${game.i18n.localize("FFD20PF1.ManaDamage.Label")}`;
  nonlethal.after(label);

  const input = label.querySelector("input");
  if (!app.isEditable) input.disabled = true;
  input.addEventListener("change", async (event) => {
    // Stop the event here so PF1's sheet does not also react to it
    event.stopPropagation();
    // Actions are not documents, but PF1 gives them an update() that saves into the parent item
    await action.update({ [`flags.${FLAG}.manadamage`]: input.checked });
  });
}

/* -------------------------------------------- */
/*  2. Chat card label and message data         */
/* -------------------------------------------- */

/**
 * Wrap two methods of PF1's ActionUse, the object that runs one use of an action and writes its chat card.
 */
function patchActionUse() {
  const ActionUse = pf1.components.ActionUse;
  const proto = ActionUse.prototype; // methods shared by every ActionUse live on the prototype

  // a) The property tags on the card ("Nonlethal", "Touch" ...). Add "MP Damage" / "MP Healing".
  const origLabels = proto.addGenericPropertyLabels;
  proto.addGenericPropertyLabels = function (...args) {
    // `this` is the ActionUse. `origLabels.apply(this, args)` runs PF1's version with the same `this` and arguments.
    const properties = origLabels.apply(this, args);
    if (isManaAction(this.action)) {
      const healing = this.action.isHealing ?? this.shared?.isHealing;
      properties.push(game.i18n.localize(healing ? "FFD20PF1.ManaDamage.Healing" : "FFD20PF1.ManaDamage.Label"));
    }
    return properties;
  };

  // b) The data saved with the chat message. The Apply button reads it later (see inferManaDamage).
  const origMeta = proto.generateChatMetadata;
  proto.generateChatMetadata = function (...args) {
    const metadata = origMeta.apply(this, args);
    if (isManaAction(this.action)) {
      metadata.config ??= {};
      metadata.config[FLAG] = { manadamage: true };
    }
    return metadata;
  };
}

/* -------------------------------------------- */
/*  3. Apply Damage dialog                      */
/* -------------------------------------------- */

/**
 * Add an "MP" checkbox to the Apply Damage dialog.
 *
 * PF1 copies `app.damageOptions` into the options of every target's applyDamage() call
 * ("allowing modules to extend the options", says PF1's own comment), so setting
 * `app.damageOptions.asManaDamage` is all it takes.
 */
function onRenderApplyDamage(app, html) {
  const root = html instanceof HTMLElement ? html : html?.[0];
  if (!root || !app.damageOptions) return;
  root.querySelectorAll(".ffd20-manadamage").forEach((el) => el.remove());

  // First render: work out the starting value the same way a direct Apply click would.
  if (typeof app.damageOptions.asManaDamage !== "boolean") {
    app.damageOptions.asManaDamage = inferManaDamage({ ...app.options, ...app.extraOptions, instances: app.instances });
  }

  const anchor = root.querySelector('input[name="options.asNonlethal"], input[name="options.asWounds"]')?.closest("label");
  if (!anchor) return;

  const label = document.createElement("label");
  label.className = "checkbox ffd20-manadamage";
  label.innerHTML = `<input type="checkbox" ${app.damageOptions.asManaDamage ? "checked" : ""}> ${game.i18n.localize("FFD20PF1.ManaDamage.ToMP")}`;
  anchor.after(label);
  label.querySelector("input").addEventListener("change", (event) => {
    event.stopPropagation();
    app.damageOptions.asManaDamage = event.currentTarget.checked;
  });
}

/* -------------------------------------------- */
/*  4. Inline @Damage / @Heal links             */
/* -------------------------------------------- */

/**
 * PF1 turns text like `@Damage[2d6;nonlethal]` into a clickable link. The options after `;` become
 * `data-` attributes on the link, so `@Damage[2d6;mp]` produces `data-mp="true"`.
 *
 * PF1's click handler doesn't know about `mp`, and its options object is built inside the handler where
 * we cannot reach it. So we listen for the click ourselves, a moment earlier ("capture" phase), and
 * remember that the next applyDamage call came from an MP link. mp.mjs's wrapper reads `pendingManaLink`.
 */
export let pendingManaLink = false;

function onInlineClick(event) {
  const a = event.target?.closest?.("a[data-handler='health'], a[data-command='damage'], a[data-command='heal']");
  if (!a) return;
  const ds = a.dataset;
  pendingManaLink = !!(ds.mp || ds.manadamage || ds.manapoint);
  // Forget it shortly after, so a later unrelated Apply is not affected
  if (pendingManaLink) setTimeout(() => (pendingManaLink = false), 2000);
}

/** Called by mp.mjs once it has used the flag. */
export function consumeManaLink() {
  const was = pendingManaLink;
  pendingManaLink = false;
  return was;
}

/* -------------------------------------------- */
/*  Registration                                */
/* -------------------------------------------- */

/** Runs during Foundry's "init" hook: only register listeners here. */
export function initManaDamage() {
  Hooks.on("renderActionSheet", onRenderActionSheet);
  Hooks.on("renderApplyDamage", onRenderApplyDamage);
  // `true` = capture phase: we see the click before PF1's own handler on the link
  document.addEventListener("click", onInlineClick, true);
}

/** Runs during "setup": PF1's classes exist by now, so we can wrap their methods. */
export function setupManaDamage() {
  patchActionUse();
}
