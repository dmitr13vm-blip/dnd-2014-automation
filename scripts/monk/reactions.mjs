import { measureWithin } from "../geometry.mjs";
import { chooseValue, temporaryHP } from "../barbarian/effects.mjs";
import { chooseFor } from "../paladin/decisions.mjs";
import { reactionAvailable } from "../paladin/combat.mjs";
import { inheritedRollMode } from "../chat-mode.mjs";
import { readDocument, runOnce, targetDescriptor } from "../paladin/foundry.mjs";
import { attackModeOf } from "../paladin/smite.mjs";
import { addItem } from "./progression.mjs";
import { deal, nativeMonkAttack, rollEffects, visibleAdjacent } from "./effects.mjs";
import { activeToken, feature, flag, hasEffect, isIncapacitated, kiAvailable, kiCost, MODULE, monkRule, monkText,
  monkWeapon, optional, spendKi, turnKey } from "./rules.mjs";

const RAW = Symbol("monkRawDamage");
const HANDLED = Symbol("monkDamageHandled");
const REDUCE = Symbol("monkReduction");
const SURVIVE = Symbol("monkMastery");
const WAS_ALIVE = Symbol("monkBeforeDamage");
const DIAMOND = Symbol("diamondSoulRetry");
const elements = ["acid","cold","fire","force","lightning","thunder"];

export function evades(actor, ability, onSave) {
  return ability==="dex" && onSave==="half" && !!feature(actor,"monk-evasion");
}

const messageOf = options => options.originatingMessage ?? options.origin;
const attackOf = options => messageOf(options)?.getOriginatingMessage?.();
const damageSource = options => attackOf(options)?.getAssociatedToken?.() ?? messageOf(options)?.getAssociatedToken?.()
  ?? readDocument(options.dlaMonkOrigin);

function missile(options) {
  const attack = attackOf(options);
  return attack?.type==="attack" && attack.getAssociatedActivity()?.getActionType(attackModeOf(attack))==="rwak";
}

function physicalReaction(actor, options) {
  const token=activeToken(actor);
  if(!token||isIncapacitated(actor)||!reactionAvailable(token)) return;
  const raw=options[RAW] ?? [];
  if(raw.some(part=>part.properties?.has("falling")) || messageOf(options)?.getFlag?.("dnd5e","fall")) return feature(actor,"slow-fall");
  if(missile(options)) return feature(actor,"deflect-missiles");
  if(raw.some(part=>elements.includes(part.type)) && hasEffect(actor,"astral-arms")&&hasEffect(actor,"astral-visage")) {
    return feature(actor,"body-of-astral-self");
  }
}

async function returnMissile(actor, source) {
  const featureItem = feature(actor,"deflect-missiles");
  if(!source?.actor || !featureItem || kiAvailable(actor)<kiCost(featureItem)) return;
  const equipment=actor.itemTypes.equipment.filter(item=>item.system.equipped&&item.system.type?.value==="shield");
  const wielded=actor.itemTypes.weapon.filter(item=>item.system.equipped&&!item.getFlag(MODULE,"monkWeapon"));
  if(equipment.length+wielded.length>=2) return;
  const item=actor.itemTypes.weapon.find(item=>item.system.identifier==="deflected-missile")??await addItem(actor,"deflected-missile");
  const activity=item?.system.activities.contents[0];
  if(activity) await chooseFor(actor,"monk-return-missile",{target:source.name, token:source.uuid},
    {choices:[{id:activity.uuid,name:item.name}]});
}

export async function rollMonkCounter(actor, activityId, tokenId, returning=false) {
  const activity=readDocument(activityId), target=readDocument(tokenId), source=activeToken(actor);
  const item = feature(actor,returning ? "deflect-missiles" : "opportunist");
  if(!item||!activity||!actor?.isOwner||activity.actor?.uuid!==actor.uuid||!target?.actor
    ||!visibleAdjacent(source,target,monkRule(item,"range"))) return;
  if(returning) {
    if(activity.item.system.identifier!=="deflected-missile"||!await spendKi(actor,kiCost(item),"reaction")) return;
  } else if(activity.getActionType()!=="mwak") return;
  await nativeMonkAttack(activity,target,{activation:"reaction"});
}

async function preventDamage(actor, amount, options, item) {
  const source=damageSource(options);
  const kind=item?.system.identifier;
  let reduction=0, energyOnly=false;
  if(item&&await chooseFor(actor,"monk-defend",{name:item.name,amount},{reaction:true})) {
    energyOnly=kind==="body-of-astral-self";
    reduction=Math.max(0, await rollEffects(item,activeToken(actor),monkRule(item,"reduction"),"untyped",messageOf(options)));
  }
  const hp=actor.system.attributes.hp;
  const current=Math.max(0,amount-reduction);
  const mastery=feature(actor,"mastery-of-death");
  const survive=mastery && hp.value>0 && current>=hp.value+hp.temp && kiAvailable(actor)>=kiCost(mastery)
    && await chooseFor(actor,"monk-mastery",{name:mastery.name}) && await spendKi(actor,kiCost(mastery));
  await actor.applyDamage(options[RAW],{...options,[HANDLED]:true,[REDUCE]:{amount:reduction,energyOnly},[SURVIVE]:!!survive});
  if (kind==="deflect-missiles" && reduction>=amount && source) await returnMissile(actor,source);
}

function modifyDamage(actor, damages, options) {
  const reduction=options[REDUCE];
  if(reduction?.amount) {
    let left=reduction.amount;
    for(const part of damages) {
      if(part.value<=0 || reduction.energyOnly&&!elements.includes(part.type) || !(part.type in CONFIG.DND5E.damageTypes) &&
        ![undefined,"untyped"].includes(part.type))continue;
      const cut=Math.min(part.value,left);
      part.value-=cut;
      damages.amount-=cut;
      left-=cut;
      if(!left)break;
    }
  }
  if(damages.amount<=0||options.ignore===true)return;
  const token=activeToken(actor);
  if(!token)return;
  const sources=[...token.parent.tokens].filter(source=>{
    const item = feature(source.actor,"aspect-of-the-wyrm");
    return item && source.disposition===token.disposition && measureWithin(source,token,monkRule(item,"radius"));
  });
  const resistance=new Set(sources.map(source=>flag(hasEffect(source.actor,"wyrm"))?.type).filter(type=>type&&type!=="fear"));
  for(const part of damages) if(part.value>0&&resistance.has(part.type)&&!part.active?.resistance) {
    const half=Math.floor(part.value/2);
    damages.amount-=part.value-half;
    part.value=half;
  }
}

async function touchOfDeath(victim,amount,options) {
  if(!options[WAS_ALIVE]||amount<=0||victim.system.attributes.hp.value!==0)return;
  const source=damageSource(options);
  if(!source?.actor?.isOwner)return;
  const item=feature(source.actor,"touch-of-death");
  const target=activeToken(victim);
  if(item&&target&&source.parent===target.parent&&measureWithin(source,target,5)) {
    await temporaryHP(source.actor,Math.max(1,monkLevel(source.actor)+source.actor.system.abilities.wis.mod));
  }
}

export async function monkAfterAttack(attack,activity,hitTargets) {
  const source=attack.getAssociatedToken?.()??activeToken(activity.actor);
  if(!source)return;
  const interested=hitTargets.some(({token})=>{
    const target=readDocument(token);
    return target?.actor && (hasEffect(target.actor,"sun-shield")
      || [...target.parent.tokens].some(ally=>ally!==source&&ally!==target&&feature(ally.actor,"opportunist")&&measureWithin(ally,target,5)));
  });
  if(!interested)return;
  if(game.users.activeGM&&!game.user.isActiveGM) {
    await attack.setFlag(MODULE,"monkReactionTargets",hitTargets.map(({token})=>token));
    return;
  }
  const melee=activity.getActionType(attack.system.mode)==="mwak";
  for(const {token} of hitTargets) {
    const target=readDocument(token);
    if(!target?.actor)continue;
    const item=feature(target.actor,"sun-shield");
    if(melee&&item&&hasEffect(target.actor,"sun-shield")&&reactionAvailable(target)
      &&await chooseFor(target.actor,"monk-sun-shield",{target:source.name},{reaction:true})) {
      await deal(item,source,undefined,undefined,{origin:attack});
    }
    for(const ally of [...target.parent.tokens]) {
      const opportunist = feature(ally.actor,"opportunist");
      if(ally===source||ally===target||!opportunist||!reactionAvailable(ally)
        ||!visibleAdjacent(ally,target,monkRule(opportunist,"range"))) continue;
      const candidates=ally.actor.itemTypes.weapon.filter(item=>item.system.equipped)
        .flatMap(item=>item.system.activities.filter(a=>a.type==="attack"&&a.getActionType()==="mwak"));
      if(candidates.length)await chooseFor(ally.actor,"monk-opportunist",{target:target.name,token:target.uuid},
        {reaction:true,choices:candidates.map(a=>({id:a.uuid,name:a.item.name}))});
    }
  }
}

export async function redirectMonkMiss(attack,activity,records) {
  const source=attack.getAssociatedToken?.()??activeToken(activity.actor);
  if(!source||activity.getActionType(attack.system.mode)!=="mwak")return;
  for(const record of records.filter(row=>row.isMiss)) {
    const victim=readDocument(record.token), actor=victim?.actor;
    const sway=feature(actor,"tipsy-sway");
    if(!sway||!actor.isOwner||kiAvailable(actor)<kiCost(sway)||!reactionAvailable(victim))continue;
    const candidates=[...victim.parent.tokens].filter(t=>t!==victim&&t!==source&&t.actor&&visibleAdjacent(victim,t,monkRule(sway,"range")));
    if(!candidates.length)continue;
    const id=await chooseFor(actor,"monk-redirect",{target:source.name},{reaction:true,
      choices:candidates.map(t=>({id:t.uuid,name:t.name}))});
    const target=candidates.find(t=>t.uuid===id);
    if(!target||!await spendKi(actor,kiCost(sway),"reaction"))continue;
    await activity.rollDamage({ability:attack.system.ability,attackMode:attack.system.mode,isCritical:false},
      {configure:true},{rollMode:inheritedRollMode(attack),data:{system:{origin:attack.id,targets:[targetDescriptor(target)]}}});
    break;
  }
}

export function installRollChoices(Actor,D20,supported) {
  const original=Actor.prototype.rollSavingThrow;
  Actor.prototype.rollSavingThrow=async function(config={},dialog={},message={}) {
    const saved={...config,...(config.rolls?{rolls:[...config.rolls]}:{})};
    const rolls=await original.call(this,config,dialog,message);
    const diamond=feature(this,"diamond-soul");
    if(!supported()||!diamond||!rolls?.[0]?.isFailure||saved[DIAMOND]||kiAvailable(this)<kiCost(diamond)
      ||!await optional(diamond,"DiamondReroll")||!await spendKi(this,kiCost(diamond)))return rolls;
    const retry=await original.call(this,{...saved,event:null,[DIAMOND]:true},dialog,message);
    return retry?.length?retry:rolls;
  };
  const configure=D20.buildEvaluate;
  D20.buildEvaluate=async function(rolls,config,message,...args) {
    const actor=config.subject?.actor??config.subject;
    const luck=feature(actor,"drunkards-luck");
    const disadvantage=rolls?.find(roll=>roll.options.advantageMode===D20.ADV_MODE.DISADVANTAGE);
    if(supported()&&luck&&disadvantage&&kiAvailable(actor)>=kiCost(luck)&&await optional(luck,"DrunkardLuck")
      &&await spendKi(actor,kiCost(luck))) {
      for(const roll of rolls) if(roll.options.advantageMode===D20.ADV_MODE.DISADVANTAGE) {
        roll.options.disadvantage=false;
        roll.options.advantageMode=D20.ADV_MODE.NORMAL;
        roll.configureModifiers();
      }
    }
    return configure.call(this,rolls,config,message,...args);
  };
}

export function registerReactions(supported) {
  Hooks.on("updateChatMessage",(attack,changes)=>{
    const ids=changes.flags?.[MODULE]?.monkReactionTargets??changes[`flags.${MODULE}.monkReactionTargets`];
    if(!supported()||!Array.isArray(ids)||attack.type!=="attack"||!game.user.isActiveGM)return;
    const activity=attack.getAssociatedActivity();
    const result=attack.getFlag(MODULE,"paladinAttackResolution");
    if(!activity?.actor?.testUserPermission(attack.author,"OWNER"))return;
    const targets=(attack.system.evaluatedTargets??[]).filter(row=>ids.includes(row.token)
      &&!result?.misses.includes(row.token)&&(!row.isMiss||result?.hits.includes(row.token)));
    if(targets.length)void runOnce(`${attack.id}.monk-after-hit`,()=>monkAfterAttack(attack,activity,targets));
  });
  Hooks.on("dnd5e.preCalculateDamage",(actor,parts,options)=>{
    if(!supported())return;
    const eligible=feature(actor,"slow-fall")||feature(actor,"deflect-missiles")||feature(actor,"body-of-astral-self")||feature(actor,"mastery-of-death");
    if(eligible&&actor.isOwner&&!options[HANDLED]&&!options[RAW])options[RAW]=parts.map(part=>({...part}));
  });
  Hooks.on("dnd5e.calculateDamage",(actor,damages,options)=>{ if(supported())modifyDamage(actor,damages,options); });
  Hooks.on("dnd5e.preApplyDamage",(actor,amount,changes,options)=>{
    if(!supported()||amount<=0)return;
    options[WAS_ALIVE]=actor.system.attributes.hp.value>0;
    if(options[SURVIVE])changes["system.attributes.hp.value"]=1;
    if(options[HANDLED]||!options[RAW])return;
    const item=physicalReaction(actor,options);
    const mastery=feature(actor,"mastery-of-death");
    const canSurvive=mastery&&kiAvailable(actor)>=kiCost(mastery)&&changes["system.attributes.hp.value"]===0&&options[WAS_ALIVE];
    if(!item&&!canSurvive)return;
    void runOnce(`${actor.uuid}.monk-damage`,()=>preventDamage(actor,amount,options,item));
    return false;
  });
  Hooks.on("dnd5e.applyDamage",(actor,amount,options)=>{
    if(supported()&&actor.isOwner)void runOnce(`${actor.uuid}.monk-touch-of-death`,()=>touchOfDeath(actor,amount,options));
  });
}
