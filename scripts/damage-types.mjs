/**
 * FFd20 elements as PF1 damage types.
 *
 * PF1's own fire, bludgeoning, piercing, slashing, untyped etc. are kept as is.
 * FFd20 replaces cold/electricity/acid/sonic/force/positive/negative with its own elements.
 *
 * Icons: FFd20 used the "RPG Awesome" icon font (ra ra-...), which PF1 v12 doesn't load. These use PF1's
 * own icon font where it has a match (pf-icon pf-...) and Font Awesome, which Foundry always loads
 * (fa-solid fa-...), for the rest. Browse Font Awesome icons at https://fontawesome.com/search?ic=free
 */
export const DAMAGE_TYPES = {
  ice: {
    name: "FFD20.DamageTypes.ice.Label",
    icon: "pf-icon pf-frozen-orb",
    color: "aqua",
    category: "energy",
    diceSoNice: { colorset: "ice", texture: "ice" },
  },
  wind: {
    name: "FFD20.DamageTypes.wind.Label",
    icon: "fa-solid fa-wind",
    color: "#04e0ce",
    category: "energy",
    diceSoNice: { colorset: "air", texture: "fire" },
  },
  earth: {
    name: "FFD20.DamageTypes.earth.Label",
    icon: "fa-solid fa-mountain",
    color: "#664a02",
    category: "energy",
    diceSoNice: { colorset: "earth", texture: "stone" },
  },
  lightning: {
    name: "FFD20.DamageTypes.lightning.Label",
    icon: "pf-icon pf-electric",
    color: "yellow",
    category: "energy",
    diceSoNice: { colorset: "lightning", texture: "ice" },
  },
  water: {
    name: "FFD20.DamageTypes.water.Label",
    icon: "fa-solid fa-droplet",
    color: "blue",
    category: "energy",
    diceSoNice: { colorset: "water", texture: "marble" },
  },
  light: {
    name: "FFD20.DamageTypes.light.Label",
    icon: "pf-icon pf-sunbeams",
    color: "#defffc",
    category: "energy",
    diceSoNice: { colorset: "astralsea", texture: "astral" },
  },
  dark: {
    name: "FFD20.DamageTypes.dark.Label",
    icon: "pf-icon pf-death-skull",
    color: "#765898",
    category: "energy",
    diceSoNice: { colorset: "necrotic", texture: "skulls" },
  },
  nonelemental: {
    name: "FFD20.DamageTypes.nonElemental.Label",
    icon: "pf-icon pf-doubled",
    color: "#a200ff",
    category: "energy",
    diceSoNice: { colorset: "force", texture: "stars" },
  },
  manapoint: {
    name: "FFD20PF1.ManaDamage.Label",
    icon: "fa-solid fa-hat-wizard",
    color: "#2e6bd6",
    category: "misc",
    isModifier: true,
    resist: false,
  },
};
