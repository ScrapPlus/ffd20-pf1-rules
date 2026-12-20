# FFd20 Rules for Pathfinder 1e

Final Fantasy d20 rules as a module for the **Pathfinder 1e system (v12)** on **Foundry VTT v14**. Taken from the [FFd20 system](https://github.com/Ritsuna/Foundry_FFD20) (v12.11.11.0, GPL-3.0), which is a fork of PF1 v11.

The FFd20 content (classes, spells, gear, bestiary) is in [ffd20-pf1](https://github.com/ScrapPlus/ffd20-pf1), which needs this module.

## What it adds to PF1

- FFd20 spell schools (Chronomancy, Dark, Elemental, Enfeebling, Enhancing, Healing, Light, Non-Elemental, Summoning, multi-school) next to PF1's.
- Elements as damage types: Ice, Wind, Earth, Lightning, Water, Light/Holy, Dark/Shadow, Non-Elemental, MP.
- 26 FFd20 conditions with icons and mechanics (Berserk, Frog, Mini, Stop, Zombie, Static, Drenched, ...).
- An **FFd20** skill preset (PF1 core skills plus Drive, Knowledge (technology), Navigate, Pilot, Repair). Choose it in PF1's campaign setup.
- Item sub-types: Materia equipment and slots, Chef and Power weapons, alchemical consumables, oils; FFd20 race types, racial trait categories, languages, creature subtypes, weapon proficiencies.
- Change targets `mmp` (max MP) and `mprec` (MP recovery).
- `pf1.config.ffd20`: FFd20 MP tables (class MP by level, spell level progression, casting stats, materia rarity/slots).

## Mana Points (MP)

- **Max MP** is worked out for you from each class's MP settings, shown in an *FFd20 Mana Points* section on the class sheet: MP progression (non-caster, 1/2, 3/4, full...), whether to use the FFd20 table (yes, half, or no for a manual value) and the casting ability. Bonus MP from the casting ability is added for each spell level the class can cast. More MP can be added with Changes targeting *Mana Points*.
- **MP on the sheet**: an MP box next to hit points with current, max (hover for the sources), temp MP and rest recovery. Type `+5` or `-3` to adjust.
- **Spells cost MP.** Spellcasting profiles that use spell points spend from the shared MP pool, temp MP first. The default cost is the spell level (world setting *Default MP cost*); a spell's own spell point cost overrides it. Each profile can choose *Shared MP pool* or *This profile's own spell points* on its sheet; the world setting picks the default.
- **MP damage**: damage that is entirely of the MP type comes off MP instead of hit points. Negative values restore MP.
- **Resting** restores MP equal to caster levels of casting classes (half-casters from 4th level) plus the casting modifier, doubled with long-term care. Add more with Changes targeting *MP Recovery*.
- **Token bars** can show `attributes.mp`.
- Macros: `game.modules.get("ffd20-pf1-rules").api.mp.spendMP(actor, 3)` spends 3 MP; `setMP(actor, { value, temp })` sets it.

Data: the actor keeps `flags.ffd20-pf1.mp = { offset, temp }` (current MP is max plus offset, like PF1 hit points). Derived values are at `actor.system.attributes.mp` and `@attributes.mp` in formulas. Class settings are in `flags.ffd20-pf1.mp = { progression, auto, castingStat, manual }`.

## Spellbooks

PF1 v12 keeps spellcasting in *spellcasting profile* items, and an actor can have as many as it needs, so FFd20's 4th spellbook needs no extra code. Old FFd20 actors with a quaternary spellbook are migrated by PF1 like the other three.

## Materia

Materia are equipment with the *Materia* sub-type. Their sheet gets a Materia section: materia type, rarity, which slots it fits, which slot it is in, and (on an actor) the weapon or armor it is slotted into. That weapon or armor then lists its slotted materia, and the inventory shows each materia's rarity and where it is slotted.
