# Editing this module by hand

This guide is for changing the module without any AI tools. You need a text editor and a browser. A free editor like [VS Code](https://code.visualstudio.com/) helps because it colours the code and shows errors, but Notepad++ works too.

## 1. The edit, reload, check loop

1. Find the module's folder in your Foundry data: `Data/modules/ffd20-pf1-rules/`. Edit files there directly while you are experimenting. Copy them back into your git copy when the change works.
2. Edit a `.mjs` file and save it.
3. In Foundry, press **F5** to reload the world. Script changes load on reload. A server restart is only needed when you change `module.json`.
4. Press **F12** to open the browser console. Errors show up in red. Your own `console.log("something", value)` lines show up there too. Most files use the prefix `FFd20 Rules |`, so you can type `FFd20` in the console's filter box to see only those lines.
5. You can try code live in the console, for example:
   ```js
   const actor = game.actors.getName("Cloud");
   actor.system.attributes.mp          // see the MP numbers
   game.modules.get("ffd20-pf1-rules").api.mp.spendMP(actor, 3)   // spend 3 MP
   ```

## 2. Where things are

| File | What it does |
| --- | --- |
| `module.json` | The module's name, version, files and compendiums. Foundry reads it at server start. |
| `scripts/main.mjs` | The starting point. Read its top comment first: it explains `init` and `setup` and lists the other files. |
| `scripts/constants.mjs` | The module id and the flag scope (`ffd20-pf1`) where all FFd20 data is stored. |
| `scripts/data.mjs` | FFd20's tables: schools, MP per level, conditions, materia rarities. Change numbers here. |
| `scripts/damage-types.mjs` | FFd20's elements (Ice, Wind, ...) and the MP damage type. |
| `scripts/mp.mjs` | Mana Points: max MP, recovery, spending, the MP box, token bars, spellbooks. |
| `scripts/mana-damage.mjs` | Deciding when damage goes to MP (action checkbox, chat card, Apply dialog, inline links). |
| `scripts/multischool.mjs` | Spells with several schools. |
| `scripts/class-info.mjs` | Class sub-type (Core, Base, Hybrid) and parent class. |
| `scripts/materia.mjs` | Materia settings and slotting materia into weapons and armor. |
| `scripts/elements.mjs` | The optional "FFd20 elements only" setting. |
| `lang/en.json` | Every piece of text the player sees. Code uses keys like `FFD20PF1.MP.Manual`; the text is here. |
| `styles/ffd20-rules.css` | Colours and layout of what the module adds to sheets. |
| `tools/smoke-test.js` | A test you paste into the console (see section 5). |

## 3. The three tricks this module uses

The FFd20 system was a copy (fork) of PF1, so it could change PF1's code directly. A module can't. It has to plug into PF1 from the outside. Everything in this module is built from three tricks.

**Flags.** Extra data is saved under `flags["ffd20-pf1"]` on actors, items and actions. Read a flag with `item.flags["ffd20-pf1"]?.multischool`. Save one with `item.update({ "flags.ffd20-pf1.multischool": ["enh", "ele"] })`.

**Hooks.** Foundry and PF1 announce events by name. `Hooks.on("renderClassSheetPF", myFunction)` runs `myFunction` each time a class sheet is drawn. To find the hook names PF1 uses, search PF1's source for `callHook(` and `Hooks.call`. Sheets always fire `render` plus the sheet's class name, for example `renderSpellSheetPF`.

**Wrapping.** To change what a PF1 function does, keep the original and put your own function in its place:
```js
const original = SomeClass.prototype.someMethod;
SomeClass.prototype.someMethod = function (...args) {
  const result = original.apply(this, args); // PF1 does its normal work
  // ...then change or add to the result here...
  return result;
};
```
Always call the original unless you mean to replace PF1's behaviour completely. That way a PF1 update that fixes something in that method still reaches you.

## 4. Reading PF1's own code

You will often need to see what PF1 does before you change it. PF1's source is at <https://gitlab.com/foundryvtt_pathfinder1e/foundryvtt-pathfinder1>. Pick the tag that matches the PF1 version you run, for example `v12.0`, then:

- `module/models/...` holds the data: what an actor, item, spell or action stores.
- `module/documents/actor.mjs` and `module/documents/item.mjs` hold most actions: applying damage, resting, rolling.
- `module/applications/...` holds the sheets and dialogs. Their HTML is in `public/templates/...`.

GitLab's search box ("Search this project") is the quickest way to find a function name.

The original FFd20 system's code can be read the same way. Its `ffd20.js.map` file contains every original source file, and `tools/` in the ffd20-pf1 content module shows how they were pulled out.

## 5. Testing a change

1. Open a test world as GM, press F12, open `tools/smoke-test.js`, copy all of it, paste it into the console and press Enter.
2. It creates a temporary character, checks MP, spending, damage, resting and spellbooks, prints `PASS` or `FAIL` for each check, then deletes the character.
3. When you add a feature, add a check for it to that file in the same style. A test you can rerun in ten seconds saves a lot of clicking.

Things that tripped us up before:
- When you create a test actor with `Actor.create`, give it all six ability scores. If you give only some, PF1 v12 replaces the whole list and the actor breaks.
- Sheets redraw often. Code that adds HTML in a `render...` hook must remove its previous copy first. Every file here does `querySelectorAll(".ffd20-...").forEach((el) => el.remove())`.
- Inputs added to PF1 sheets have no `name` attribute. With a name, PF1 would try to save them as its own fields and fail.

## 6. Adding a setting or a piece of text

- **Text:** add a key to `lang/en.json`, for example `"FFD20PF1": { "MyText": "Hello" }`, then use `game.i18n.localize("FFD20PF1.MyText")` in code.
- **Setting:** copy one of the `game.settings.register(...)` blocks in `mp.mjs` or `elements.mjs`, give it a new name, and read it with `game.settings.get("ffd20-pf1-rules", "yourSettingName")`.

## 7. Releasing a new version

1. Raise `"version"` in `module.json` (for example `0.3.0` to `0.3.1`).
2. Run `npm install` once, then `npm run build`. This builds the `packs/` folder from `packs-src/`. You need [Node.js](https://nodejs.org/), which is free.
3. Zip `module.json`, `scripts`, `lang`, `styles`, `assets`, `packs` and the licence files into `ffd20-pf1-rules.zip`. To install it, unzip it into `Data/modules/ffd20-pf1-rules/`.
