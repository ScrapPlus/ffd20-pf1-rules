/**
 * FFd20 elements as PF1 damage types.
 *
 * PF1's own fire, bludgeoning, piercing, slashing, untyped etc. are kept as is.
 * FFd20 replaces cold/electricity/acid/sonic/force/positive/negative with its own elements.
 */
export const DAMAGE_TYPES = {
  ice: {
    name: "FFD20.DamageTypes.ice.Label",
    icon: "ra ra-frost-emblem",
    color: "aqua",
    category: "energy",
    diceSoNice: { colorset: "ice", texture: "ice" },
  },
  wind: {
    name: "FFD20.DamageTypes.wind.Label",
    icon: "ra ra-slash-ring",
    color: "#04e0ce",
    category: "energy",
    diceSoNice: { colorset: "air", texture: "fire" },
  },
  earth: {
    name: "FFD20.DamageTypes.earth.Label",
    icon: "ra ra-groundbreaker",
    color: "#664a02",
    category: "energy",
    diceSoNice: { colorset: "earth", texture: "stone" },
  },
  lightning: {
    name: "FFD20.DamageTypes.lightning.Label",
    icon: "ra ra-lightning-bolt",
    color: "yellow",
    category: "energy",
    diceSoNice: { colorset: "lightning", texture: "ice" },
  },
  water: {
    name: "FFD20.DamageTypes.water.Label",
    icon: "ra ra-droplet",
    color: "blue",
    category: "energy",
    diceSoNice: { colorset: "water", texture: "marble" },
  },
  light: {
    name: "FFD20.DamageTypes.light.Label",
    icon: "ra ra-sunbeams",
    color: "#defffc",
    category: "energy",
    diceSoNice: { colorset: "astralsea", texture: "astral" },
  },
  dark: {
    name: "FFD20.DamageTypes.dark.Label",
    icon: "ra ra-skull",
    color: "#765898",
    category: "energy",
    diceSoNice: { colorset: "necrotic", texture: "skulls" },
  },
  nonelemental: {
    name: "FFD20.DamageTypes.nonElemental.Label",
    icon: "ra ra-doubled",
    color: "#a200ff",
    category: "energy",
    diceSoNice: { colorset: "force", texture: "stars" },
  },
  manapoint: {
    name: "FFD20.ManaDamage",
    icon: "ra ra-incense",
    color: "#2e6bd6",
    category: "misc",
    isModifier: true,
    resist: false,
  },
};
