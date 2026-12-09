import { automationEnabled, ruleValue } from "../rule-config.mjs";
import { measureWithin } from "../geometry.mjs";
import { activeToken, enqueue, escape, form, local, noTotalCover, readDocument, runOnce, sendNotice, warn } from "./foundry.mjs";
import { waitForAttack } from "../weapon-combat.mjs";
import { MODULE } from "./rules.mjs";
import { rollSpellSave } from "./spell-saves.mjs";

const guardianQueue = new Map();

async function celestialMultiattack(actor) {
  const count = Math.floor((actor.getFlag("dnd5e", "summon")?.level ?? 5) / 2);
  const attack = actor.itemTypes.weapon.flatMap(item => [...item.system.activities]).find(entry => entry.type === "attack");
  if (!attack) return;
  for (let i = 0; i < count; i++) {
    if (i && !await form(actor.name, `<p>${escape(local("AttackNumberGeneric", { index: i + 1, total: count }))}</p>`)) return;
    if (game.user.targets.size !== 1) return warn("OneWeaponTarget");
    const rolls = await attack.rollAttack();
    if (!rolls?.length) return;
    await waitForAttack(rolls[0].parent);
  }
}

async function pulse(guardian, token) {
  if (!guardian.actor.isOwner || !token.actor.isOwner || !noTotalCover(guardian, token)
    || token.actor.statuses.has("dead")) return;
  const spell = readDocument(guardian.actor.getFlag("dnd5e", "summon")?.origin);
  const activity = spell?.system.activities.find(entry => entry.type === "save");
  if (!activity || !automationEnabled("spells", spell)) return;
  const key = "guardian-of-faith";
  const radius = ruleValue(key, "radius", spell, Number(activity.range.value || 10));
  if (!measureWithin(guardian, token, radius)) return;
  const combat = game.combats.active;
  const turn = combat?.started ? `${combat.id}.${combat.round}.${combat.turn}` : `time.${game.time.worldTime}`;
  if (token.actor.getFlag(MODULE, `guardianTouches.${guardian.id}`) === turn) return;
  const roll = await rollSpellSave(token, { ability: activity.save.ability.first(), dc: activity.save.dc.value, activity,
    phase: `${guardian.uuid}.${turn}` });
  if (!roll) return;
  const override = ruleValue(key, "damage", spell);
  const saved = roll.total >= activity.save.dc.value;
  const multiplier = !saved || activity.damage.onSave === "full" ? 1 : activity.damage.onSave === "half" ? 0.5 : 0;
  let parts;
  if (override != null) {
    parts = [{ type: activity.damage.parts[0]?.types.first() ?? "radiant", value: Math.floor(override * multiplier),
      properties: new Set(["mgc"]) }];
  } else {
    const damage = await activity.rollDamage({}, { configure: false }, { create: false });
    if (!damage?.length) return;
    parts = dnd5e.dice.aggregateDamageRolls(damage, { respectProperties: true }).map(entry => ({
      type: entry.options.type, value: Math.floor(entry.total * multiplier),
      properties: new Set(entry.options.properties ?? [])
    }));
  }
  const applied = token.actor.calculateDamage(parts)?.amount ?? 0;
  await token.actor.applyDamage(parts, { isDelta: true });
  await token.actor.setFlag(MODULE, `guardianTouches.${guardian.id}`, turn);
  const damage = (guardian.actor.getFlag(MODULE, "guardianDamage") ?? 0) + applied;
  if (damage >= ruleValue(key, "damagePool", spell)) await guardian.delete();
  else if (applied) await guardian.actor.setFlag(MODULE, "guardianDamage", damage);
  await sendNotice(spell.actor,
    `<p>${escape(local("GuardianPulse", { target: token.name, amount: applied }))}</p>`);
}

export function registerSpellSummons(supported) {
  Hooks.on("dnd5e.preUseActivity", activity => {
    if (!supported() || !activity.actor?.isOwner || !automationEnabled("spells", activity.item) || !activity.item.getFlag(MODULE, "celestialMultiattack")) return;
    void runOnce(`${activity.actor.uuid}.celestial-multiattack`, () => celestialMultiattack(activity.actor));
    return false;
  });
  Hooks.on("moveToken", token => {
    if (!supported() || !game.user.isActiveGM || !token.actor?.isOwner) return;
    for (const guardian of token.parent.tokens) {
      if (guardian.actor?.getFlag(MODULE, "spellSummon") !== "guardian-of-faith"
        || !guardian.actor.getFlag("dnd5e", "summon") || guardian === token
        || guardian.disposition === token.disposition) continue;
      const task = () => pulse(guardian, token);
      void enqueue(guardianQueue, guardian.uuid, () => runOnce(`${guardian.uuid}.${token.uuid}.guardian-spell`, task));
    }
  });
}
