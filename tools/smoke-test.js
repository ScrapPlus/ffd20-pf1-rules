// FFd20 Rules smoke test. Paste into the browser console (F12) of a Foundry v14 world running PF1 v12
// with ffd20-pf1-rules enabled, as a GM. Creates and deletes a temporary actor. Prints PASS/FAIL lines.
(async () => {
  const out = [];
  const check = (name, ok, extra = "") => out.push(`${ok ? "PASS" : "FAIL"} ${name} ${extra}`);
  const F = "ffd20-pf1";
  const api = game.modules.get("ffd20-pf1-rules")?.api;
  check("module api", !!api?.mp);
  check("buff targets", !!pf1.config.buffTargets.mmp && !!pf1.config.buffTargets.mprec);
  check("config tables", !!pf1.config.ffd20?.classMPlevels?.fullCaster);

  const actor = await Actor.create({
    name: "FFd20 MP Test",
    type: "character",
    system: {
      abilities: {
        str: { value: 10 }, dex: { value: 10 }, con: { value: 10 },
        int: { value: 18 }, wis: { value: 10 }, cha: { value: 10 },
      },
    },
  });
  try {
    await actor.createEmbeddedDocuments("Item", [
      {
        name: "Black Mage",
        type: "class",
        system: { level: 5, tag: "blackMage", hd: 6 },
        flags: { [F]: { mp: { progression: "fullCaster", castingStat: "int" } } },
      },
      {
        name: "Warrior",
        type: "class",
        system: { level: 2, tag: "warrior", hd: 10 },
        flags: { [F]: { mp: { auto: "no" } } },
      },
    ]);
    const mp = actor.system.attributes.mp;
    const table = pf1.config.ffd20.classMPlevels.fullCaster[4];
    // Int 18 (+4): spell levels 1-3 at CL5 -> bonus ceil(4/4)*1 + ceil(3/4)*2 + ceil(2/4)*3 = 1+2+3 = 6
    check("max MP", mp.max === table + 6, `(got ${mp.max}, expected ${table + 6})`);
    check("recovery", mp.recover === 5 + 4, `(got ${mp.recover}, expected 9)`);
    check("current = max", mp.value === mp.max, `(got ${mp.value})`);
    check("roll data", actor.getRollData().attributes?.mp?.max === mp.max);

    await api.mp.setMP(actor, { temp: 2 });
    await api.mp.spendMP(actor, 5);
    check("spend uses temp first", actor.system.attributes.mp.temp === 0 && actor.system.attributes.mp.value === mp.max - 3,
      `(value ${actor.system.attributes.mp.value}, temp ${actor.system.attributes.mp.temp})`);

    await actor.applyDamage(4, { asManaDamage: true });
    check("MP damage", actor.system.attributes.mp.value === mp.max - 7, `(got ${actor.system.attributes.mp.value})`);
    const hpBefore = actor.system.attributes.hp.value;
    check("HP untouched", actor.system.attributes.hp.value === hpBefore);

    await actor.performRest({ restoreHealth: true, restoreDailyUses: true });
    check("rest recovery", actor.system.attributes.mp.value === Math.min(mp.max, mp.max - 7 + 9), `(got ${actor.system.attributes.mp.value})`);

    // Spellcasting profile with spell points uses the pool
    const [profile] = await actor.createEmbeddedDocuments("Item", [
      { name: "Black Magic", type: "spellcasting", system: { identifier: "primary", class: "blackMage", spellPoints: { enabled: true }, slots: { auto: false } } },
    ]);
    check("profile uses pool", api.mp.usesPool(profile), `(enabled ${profile.system.spellPoints.enabled})`);
    check("profile shows pool", profile.system.spellPoints.max === actor.system.attributes.mp.max,
      `(sp ${profile.system.spellPoints.value}/${profile.system.spellPoints.max})`);
    const [spell] = await actor.createEmbeddedDocuments("Item", [
      { name: "Fire II", type: "spell", system: { level: 2, profile: "primary", preparation: { value: 1, max: 1 } } },
    ]);
    const before = actor.system.attributes.mp.value;
    await spell.addCharges(-2);
    check("spell spends MP", actor.system.attributes.mp.value === before - 2, `(got ${actor.system.attributes.mp.value})`);
    check("default cost formula", spell.system.getDefaultChargeFormula() === "@sl", `(got ${spell.system.getDefaultChargeFormula()})`);

    // An action marked "MP damage" sends damage to MP (mana-damage.mjs)
    const mpBefore = actor.system.attributes.mp.value;
    await actor.applyDamage(1, { action: { flags: { [F]: { manadamage: true } } } });
    check("MP damage action flag", actor.system.attributes.mp.value === mpBefore - 1, `(got ${actor.system.attributes.mp.value})`);

    // Multi-school spells show their schools (multischool.mjs)
    const [multi] = await actor.createEmbeddedDocuments("Item", [
      { name: "Blizzaga", type: "spell", system: { level: 3, school: "multi", profile: "primary" }, flags: { [F]: { multischool: ["enfele"] } } },
    ]);
    const schools = api.multischool.getSchools(multi);
    check("multischool split", schools.join(",") === "enf,ele", `(got ${schools.join(",")})`);
    const labels = multi.getLabels();
    check("multischool label", !!labels.multischool, `(school label: ${labels.school})`);

    // Sheet renders with the MP box
    await actor.sheet.render(true);
    await new Promise((r) => setTimeout(r, 1500));
    check("sheet MP box", !!actor.sheet.element?.querySelector(".ffd20-mp-box"));
    await actor.sheet.close();
  }
  catch (err) {
    out.push(`FAIL exception ${err?.stack ?? err}`);
  }
  finally {
    await actor.delete();
  }
  console.log(out.join("\n"));
  return out.join("\n");
})();
