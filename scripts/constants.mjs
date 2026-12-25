/**
 * Names shared by every file of the module.
 *
 * Keeping them in one place means a typo can't make two files disagree about where data is stored.
 */

/** This module's id, as written in module.json. Used for settings and the module API. */
export const MODULE_ID = "ffd20-pf1-rules";

/**
 * The flag "scope" (the key under `flags`) where all FFd20 data on actors, items and actions is kept.
 * It is the content module's id, because the converted FFd20 content was written with this scope.
 * Example: a class's MP settings are at `item.flags["ffd20-pf1"].mp`.
 */
export const FLAG = "ffd20-pf1";
