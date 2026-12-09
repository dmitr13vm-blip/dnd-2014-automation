import { noteSpent } from "./turn-actions.mjs";
import { activePower } from "./progression.mjs";
import { MODULE, creatureKind, legacyFeature, paladinLevel } from "./rules.mjs";
import { measureWithin, toSceneDistance } from "../geometry.mjs";
import { reserveReaction, smiteReceipt } from "./combat.mjs";
import {
  activeToken, availableUses, escape, form, local, noTotalCover, paladinSaveDC, readDocument,
  select, sendNotice, spendUses, targetTokens, warn
} from "./foundry.mjs";

const turns = {
  "turn-the-unholy": ["fiend", "undead"],
  "turn-the-faithless": ["fey", "fiend"],
  "abjure-extraplanar": ["aberration", "celestial", "elemental", "fey", "fiend"]
};

export function activeOathEffects(actor) {
  return actor?.effects?.filter(effect => {
    const data = effect.getFlag(MODULE, "oath");
    return data && !effect.disabled && data.expires > game.time.worldTime;
  }) ?? [];
}

function canSee(source, target) {
  return !source.actor.statuses.has("blinded") && !target.actor.statuses.has("invisible")
    && noTotalCover(source, target);
}

function formTargets(targets, multiple) {
  const options = targets.map(token => [token.id, token.name]);
  if (!multiple) return select("target", local("Target"), options);
  return options.map(([id, name]) => `<label class="form-group">
    <input type="checkbox" name="target" value="${escape(id)}"> ${escape(name)}</label>`).join("");
}

async function targetsFromForm(source, radius, check, { multiple=false, extra="" }={}) {
  const candidates = targetTokens(source, radius, target => check(target));
  if (!candidates.length) return warn("InvalidTarget");
  const content = formTargets(candidates, multiple) + extra;
  const choice = await form(local("ChannelDivinity"), content);
  if (!choice) return null;
  const ids = new Set(choice.getAll("target"));
  const targets = candidates.filter(target => ids.has(target.id));
  if (!targets.length || targets.some(target => !check(target))) return warn("InvalidTarget");
  return { targets, choice };
}

function checkWrites(targets) {
  if (targets.some(target => !target.actor.isOwner)) return warn("OathNeedsGM");
  return true;
}

async function save(actor, ability, dc, { disadvantage=false, source, target }={}) {
  if (source && target && activePower(source.actor, "elder-champion") && source.disposition !== target.disposition
    && measureWithin(source, target, 10)) disadvantage = true;
  const [roll] = await actor.rollSavingThrow({
    ability, target: dc, ...(disadvantage ? { rolls: [{ options: { disadvantage: true } }] } : {})
  }, { configure: true }) ?? [];
  if (!roll) return null;
  return roll.total >= dc;
}

async function oathEffect(item, target, key, {
  seconds=60, statuses=[], changes=[], data={}
}={}) {
  const actor = target.actor ?? target;
  const old = activeOathEffects(actor).filter(effect => {
    const flag = effect.getFlag(MODULE, "oath");
    return flag.key === key && flag.actor === item.actor.uuid;
  });
  const condition = CONFIG.statusEffects?.find?.(entry => entry.id === statuses[0]);
  const effectData = {
    name: local(`Channel.${key}`),
    img: condition?.img ?? item.img, origin: item.uuid, type: "base",
    statuses, duration: { value: seconds, units: "seconds" }, system: { changes },
    flags: { [MODULE]: { oath: { key, actor: item.actor.uuid, expires: game.time.worldTime + seconds, ...data } } }
  };
  if (old.length) await actor.deleteEmbeddedDocuments("ActiveEffect", old.map(effect => effect.id));
  return actor.createEmbeddedDocuments("ActiveEffect", [effectData]);
}

function movementChange(type, value) {
  return {
    key: "system.attributes.movement.multiplier",
    type, value: String(value)
  };
}

async function spendChannel(pool, item) {
  if (!await spendUses(pool, 1)) return false;
  const type = item.system.activities.find(activity => ["action", "bonus", "reaction"].includes(activity.activation.type))
    ?.activation.type;
  await noteSpent(item.actor, type, activeToken(item.actor));
  return true;
}

function effectImmune(actor, status) {
  return actor.system.traits?.ci?.value?.has(status) ?? false;
}

async function sacredWeapon(item, pool, source) {
  const weapons = item.actor.itemTypes.weapon.filter(weapon => weapon.system.equipped);
  if (!weapons.length) return warn("NoWeapon");
  const choice = await form(local("Channel.sacred-weapon"), select("weapon", local("Weapon"),
    weapons.map(weapon => [weapon.id, weapon.name])));
  const weapon = weapons.find(value => value.id === choice?.get("weapon"));
  if (!weapon) return;
  if (!(await spendChannel(pool, item))) return;
  const before = { bright: source.light.bright, dim: source.light.dim };
  const raised = {
    bright: Math.max(before.bright, toSceneDistance(source.parent.grid, 20)),
    dim: Math.max(before.dim, toSceneDistance(source.parent.grid, 40))
  };
  const light = source.isOwner ? { token: source.uuid, before, raised } : null;
  await oathEffect(item, item.actor, "sacred-weapon", { data: { item: weapon.id, light } });
  if (light) await source.update({ "light.bright": raised.bright, "light.dim": raised.dim });
}

export async function restoreSacredLight(effect, userId) {
  const data = effect.getFlag(MODULE, "oath");
  if (data?.key !== "sacred-weapon" || !data.light) return;
  if (userId !== game.user.id && game.users.activeGM?.id !== game.user.id) return;
  const { token, before, raised } = data.light;
  const source = readDocument(token);
  if (!source?.isOwner) return;
  const changes = {};
  for (const key of ["bright", "dim"]) {
    if (source.light[key] === raised[key] && before[key] !== raised[key]) changes[`light.${key}`] = before[key];
  }
  if (Object.keys(changes).length) await source.update(changes);
}

async function vowOfEnmity(item, pool, source) {
  const selected = await targetsFromForm(source, 10, target => target !== source && canSee(source, target));
  if (!selected) return;
  if (await spendChannel(pool, item)) await oathEffect(item, item.actor, "vow-of-enmity", {
    data: { target: selected.targets[0].uuid }
  });
}

async function turnCreatures(item, pool, source, key) {
  // The participant confirms whether a creature can see or hear the invocation.
  const selected = await targetsFromForm(source, 30, target => target !== source
    && turns[key].includes(creatureKind(target.actor)), { multiple: true });
  if (!selected || !checkWrites(selected.targets) || !(await spendChannel(pool, item))) return;
  const dc = paladinSaveDC(item.actor);
  for (const token of selected.targets) {
    if (await save(token.actor, "wis", dc) === false) await oathEffect(item, token, "turned", {
      data: { source: source.uuid, target: token.uuid }
    });
  }
}

async function naturesWrath(item, pool, source) {
  const selected = await targetsFromForm(source, 10, target => target !== source && canSee(source, target),
    { extra: select("ability", local("ChosenSave"), [["str", game.i18n.localize("DND5E.AbilityStr")],
      ["dex", game.i18n.localize("DND5E.AbilityDex")]]) });
  if (!selected || !checkWrites(selected.targets) || !(await spendChannel(pool, item))) return;
  const [token] = selected.targets;
  const ability = selected.choice.get("ability");
  const dc = paladinSaveDC(item.actor);
  if (await save(token.actor, ability, dc) !== false || effectImmune(token.actor, "restrained")) return;
  await oathEffect(item, token, "natures-wrath", {
    statuses: ["restrained"], data: { ability, dc, repeat: "always", target: token.uuid }
  });
}

async function abjureEnemy(item, pool, source) {
  const selected = await targetsFromForm(source, 60, target => target !== source && canSee(source, target));
  if (!selected || !checkWrites(selected.targets) || !(await spendChannel(pool, item))) return;
  const [token] = selected.targets;
  if (effectImmune(token.actor, "frightened")) return;
  const disadvantage = ["fiend", "undead"].includes(creatureKind(token.actor));
  const result = await save(token.actor, "wis", paladinSaveDC(item.actor), { disadvantage, source, target: token });
  if (result === null) return;
  await oathEffect(item, token, "abjure-enemy", {
    statuses: result ? [] : ["frightened"],
    changes: [movementChange(result ? "multiply" : "override", result ? 0.5 : 0)],
    data: { source: source.uuid, target: token.uuid }
  });
}

export async function channelDivinity(item, key) {
  const pool = legacyFeature(item.actor, "channel-divinity");
  if (!pool || !availableUses(pool)) return warn("NoUses");
  const source = activeToken(item.actor);
  if (!source || item.actor.statuses.has("incapacitated")) return warn("SelectPaladin");
  if (key in turns) return turnCreatures(item, pool, source, key);
  switch (key) {
    case "sacred-weapon": return sacredWeapon(item, pool, source);
    case "natures-wrath": return naturesWrath(item, pool, source);
    case "abjure-enemy": return abjureEnemy(item, pool, source);
    case "vow-of-enmity": return vowOfEnmity(item, pool, source);
    case "control-undead": return controlUndead(item, pool, source);
    case "dreadful-aspect":
    case "conquering-presence": return saveAgainstFear(item, pool, source, key);
    case "champion-challenge": return championChallenge(item, pool, source);
    case "turn-the-tide": return turnTide(item, pool, source);
    case "guided-strike": return guidedStrike(item, pool);
    case "rebuke-the-violent": return rebukeViolent(item, pool, source);
    case "watchers-will": return watchersWill(item, pool, source);
    case "inspiring-smite": return inspiringSmite(item, pool, source);
    case "emissary-of-peace":
      if (await spendChannel(pool, item)) return oathEffect(item, item.actor, key, { seconds: 600 });
      break;
    case "peerless-athlete":
      if (await spendChannel(pool, item)) return oathEffect(item, item.actor, key, {
        seconds: 600, changes: [{ key: "flags.dnd5e.powerfulBuild", type: "override", value: "true" }]
      });
      break;
    default: return warn("ChannelChooseOption");
  }
}

export async function selectChannel(actor) {
  const features = actor.itemTypes.feat.filter(item => item.getFlag(MODULE, "paladinChannel"));
  if (!features.length) return warn("ChannelChooseOption");
  const choice = await form(local("ChannelDivinity"), select("option", local("ChannelDivinity"),
    features.map(item => [item.id, local(`Channel.${item.getFlag(MODULE, "paladinChannel")}`)])));
  const feature = features.find(item => item.id === choice?.get("option"));
  if (feature) await channelDivinity(feature, feature.getFlag(MODULE, "paladinChannel"));
}

export async function onTurnEnd(actor) {
  for (const effect of activeOathEffects(actor)) {
    const { repeat, ability, dc, source, target } = effect.getFlag(MODULE, "oath");
    const a = readDocument(source), b = readDocument(target);
    const outside = repeat === "outside30" && a && b && (a.parent !== b.parent || !measureWithin(a, b, 30));
    if ((repeat === "always" || outside) && await save(actor, ability, dc)) {
      await actor.deleteEmbeddedDocuments("ActiveEffect", [effect.id]);
    }
  }
}

export async function onOathDamage(actor, amount) {
  if (!actor.isOwner || amount <= 0) return;
  const effects = activeOathEffects(actor).filter(effect => {
    const { key } = effect.getFlag(MODULE, "oath");
    return key === "turned" || key === "abjure-enemy";
  });
  if (effects.length) await actor.deleteEmbeddedDocuments("ActiveEffect", effects.map(effect => effect.id));
}

async function saveAgainstFear(item, pool, source, key) {
  const selected = await targetsFromForm(source, 30, target => target !== source
    && (key !== "dreadful-aspect" || canSee(target, source)), { multiple: true });
  if (!selected || !checkWrites(selected.targets) || !(await spendChannel(pool, item))) return;
  const dc = paladinSaveDC(item.actor);
  for (const token of selected.targets) {
    if (!effectImmune(token.actor, "frightened") && await save(token.actor, "wis", dc) === false) {
      await oathEffect(item, token, key, {
        statuses: ["frightened"],
        data: { ability: "wis", dc, repeat: key === "dreadful-aspect" ? "outside30" : "always",
          source: source.uuid, target: token.uuid }
      });
    }
  }
}

async function controlUndead(item, pool, source) {
  const selected = await targetsFromForm(source, 30, target => target !== source && canSee(source, target)
    && creatureKind(target.actor) === "undead" && Number.isFinite(target.actor.system.details.cr)
    && target.actor.system.details.cr < paladinLevel(item.actor));
  if (!selected || !checkWrites(selected.targets) || !(await spendChannel(pool, item))) return;
  const [token] = selected.targets;
  if (await save(token.actor, "wis", paladinSaveDC(item.actor), { source, target: token }) !== false) return;
  const existing = readDocument(item.actor.getFlag(MODULE, "controlledUndead"));
  if (existing?.isOwner) {
    const effects = activeOathEffects(existing).filter(effect =>
      effect.getFlag(MODULE, "oath").key === "control-undead" && effect.getFlag(MODULE, "oath").actor === item.actor.uuid);
    if (effects.length) await existing.deleteEmbeddedDocuments("ActiveEffect", effects.map(effect => effect.id));
  }
  await oathEffect(item, token, "control-undead", { seconds: 86400, data: { source: source.uuid } });
  await item.actor.setFlag(MODULE, "controlledUndead", token.actor.uuid);
}

async function championChallenge(item, pool, source) {
  const selected = await targetsFromForm(source, 30, target => target !== source && canSee(source, target), {multiple: true});
  if (!selected || !checkWrites(selected.targets) || !(await spendChannel(pool, item))) return;
  const dc = paladinSaveDC(item.actor);
  for (const token of selected.targets) {
    if (await save(token.actor, "wis", dc) === false) await oathEffect(item, token, "champion-challenge", {
      seconds: 86400, data: { source: source.uuid, target: token.uuid }
    });
  }
}

function belowHalfHP(token) {
  const hp = token.actor.system.attributes?.hp;
  return hp && hp.value <= hp.max / 2;
}

async function turnTide(item, pool, source) {
  const selected = await targetsFromForm(source, 30, target => belowHalfHP(target)
    && !target.actor.statuses.has("deafened"), { multiple: true });
  if (!selected || !checkWrites(selected.targets) || !(await spendChannel(pool, item))) return;
  const modifier = item.actor.system.abilities.cha.mod;
  const roll = await new Roll(`1d6 + ${modifier}`).evaluate();
  const amount = Math.max(1, roll.total);
  for (const token of selected.targets.filter(belowHalfHP)) {
    await token.actor.applyDamage([{ type: "healing", value: amount }], { only: "healing" });
  }
  await roll.toMessage({ flavor: local("Channel.turn-the-tide"), speaker: ChatMessage.getSpeaker({ actor: item.actor }) });
}

async function watchersWill(item, pool, source) {
  const limit = Math.max(1, item.actor.system.abilities.cha.mod);
  const selected = await targetsFromForm(source, 30, token => canSee(source, token), {
    multiple: true, extra: `<p>${escape(local("UpToTargets", { limit }))}</p>`
  });
  if (!selected) return;
  if (selected.targets.length > limit) return warn("UpToTargets", { limit });
  if (!checkWrites(selected.targets) || !(await spendChannel(pool, item))) return;
  for (const token of selected.targets) await oathEffect(item, token, "watchers-will");
}

async function rebukeViolent(item, pool, source) {
  const selected = await targetsFromForm(source, 30, token => token !== source && canSee(source, token),
    { extra: `<label class="form-group">${escape(local("DamageTaken"))}
      <input type="number" name="damage" min="1" step="1"></label>` });
  if (!selected) return;
  const [token] = selected.targets;
  const damage = Number(selected.choice.get("damage"));
  if (!Number.isSafeInteger(damage) || damage <= 0) return warn("InvalidTarget");
  if (!checkWrites([token]) || !(await reserveReaction(source)) || !(await spendChannel(pool, item))) return;
  const result = await save(token.actor, "wis", paladinSaveDC(item.actor), { source, target: token });
  if (result === null) return;
  const amount = result ? Math.floor(damage / 2) : damage;
  if (amount) await token.actor.applyDamage([{ type: "radiant", value: amount }], { only: "damage" });
  await sendNotice(item.actor, `<p>${escape(local("RadiantRebuke", { amount, target: token.name }))}</p>`);
}

async function inspiringSmite(item, pool, source) {
  const receipt = smiteReceipt(item.actor);
  if (!receipt || receipt.getFlag(MODULE, "inspiringUsed")) return warn("InspireAfterSmite");
  const targets = targetTokens(source, 30, token => token.actor.isOwner && token.actor.system.attributes?.hp);
  if (!targets.length || !availableUses(pool)) return warn("InvalidTarget");
  const roll = await new Roll(`2d8 + ${paladinLevel(item.actor)}`).evaluate();
  const fields = targets.map(token => `<label class="form-group">${escape(token.name)}
    <input type="number" min="0" max="${roll.total}" step="1" value="0" name="${escape(token.id)}"></label>`).join("");
  const choice = await form(local("Channel.inspiring-smite"),
    `<p>${escape(local("TempPool", { total: roll.total }))}</p>${fields}`);
  if (!choice) return;
  const assigned = targets.map(token => ({ token, amount: Number(choice.get(token.id)) }));
  const total = assigned.reduce((sum, entry) => sum + entry.amount, 0);
  if (assigned.some(entry => !Number.isSafeInteger(entry.amount) || entry.amount < 0)
    || total > roll.total || total < 1 || receipt.getFlag(MODULE, "inspiringUsed")) return warn("InvalidHealing");
  if (!(await spendChannel(pool, item))) return;
  await receipt.setFlag(MODULE, "inspiringUsed", true);
  for (const { token, amount } of assigned) {
    if (amount) await token.actor.applyDamage([{ type: "temphp", value: amount }], { only: "healing" });
  }
  await roll.toMessage({ flavor: local("Channel.inspiring-smite"), speaker: ChatMessage.getSpeaker({ actor: item.actor }) });
}

function isGuidedStrikeRoll(message, actor) {
  return message.type === "attack" && message.isContentVisible && message.getAssociatedActor()?.uuid === actor.uuid
    && (game.user.isGM || message.author?.id === game.user.id) && message.rolls[0]?.evaluated
    && !message.getFlag(MODULE, "guidedStrike");
}

async function guidedStrike(item, pool) {
  const candidates = game.messages.contents.filter(message => isGuidedStrikeRoll(message, item.actor)).slice(-8).reverse();
  if (!candidates.length) return warn("GuidedStrikeNoAttack");
  const choice = await form(local("Channel.guided-strike"), select("message", local("AttackRoll"),
    candidates.map(message => [message.id, `${message.flavor} · ${message.rolls[0].total}`])));
  const message = candidates.find(row => row.id === choice?.get("message"));
  if (!message || !isGuidedStrikeRoll(message, item.actor)) return;

  // Use the rolled terms unchanged; append an evaluated numeric term to the displayed score.
  const roll = message.rolls[0];
  const { NumericTerm, OperatorTerm } = foundry.dice.terms;
  const bonus = new NumericTerm({ number: 10 });
  const plus = new OperatorTerm({ operator: "+" });
  await Promise.all([bonus.evaluate(), plus.evaluate()]);
  const amended = roll.constructor.fromTerms([...roll.terms, plus, bonus], roll.options);
  if (amended.total !== roll.total + 10) return warn("GuidedStrikeNoAttack");
  if (!(await spendChannel(pool, item))) return;
  try {
    await message.update({
      rolls: [amended.toJSON(), ...message.rolls.slice(1).map(entry => entry.toJSON())],
      [`flags.${MODULE}.guidedStrike`]: true
    });
  } catch (error) {
    await pool.update({ "system.uses.spent": Math.max(0, pool.system.uses.spent - 1) });
    throw error;
  }
}

export function oathSaveBonus(config) {
  if (!["int", "wis", "cha"].includes(config.ability)) return;
  if (!activeOathEffects(config.subject).some(effect => effect.getFlag(MODULE, "oath").key === "watchers-will")) return;
  for (const roll of config.rolls ?? []) {
    roll.options ??= {};
    roll.options.advantage = true;
  }
}

export function oathSkillBonus(config) {
  const keys = new Set(activeOathEffects(config.subject).map(effect => effect.getFlag(MODULE, "oath").key));
  for (const roll of config.rolls ?? []) {
    if (keys.has("peerless-athlete") && ["ath", "acr"].includes(config.skill)) {
      roll.options ??= {};
      roll.options.advantage = true;
    }
  }
}

export function addEmissaryBonus(process, roll) {
  if (process.skill !== "per" || !activeOathEffects(process.subject)
    .some(effect => effect.getFlag(MODULE, "oath").key === "emissary-of-peace")) return;
  roll.parts.push("@dlaEmissary");
  roll.data.dlaEmissary = 5;
}

export async function maintainOathEffects(actor) {
  if (!actor.isOwner) return;
  const expired = actor.effects.filter(effect => {
    const data = effect.getFlag(MODULE, "oath");
    if (!data) return false;
    if (data.expires <= game.time.worldTime) return true;
    if (data.key === "sacred-weapon" && (actor.statuses.has("unconscious") || actor.statuses.has("dead")
      || !actor.items.has(data.item))) return true;
    if (data.key === "champion-challenge") {
      const source = readDocument(data.source);
      const target = readDocument(data.target);
      return !source || !target || source.actor.statuses.has("incapacitated") || source.actor.statuses.has("dead")
        || source.parent !== target.parent || !measureWithin(source, target, 30);
    }
    return false;
  });
  if (expired.length) await actor.deleteEmbeddedDocuments("ActiveEffect", expired.map(effect => effect.id));
}
