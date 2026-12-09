import { automationEnabled } from "../rule-config.mjs";
import { runOnce } from "../paladin/foundry.mjs";
import { measureWithin } from "../geometry.mjs";
import { registerActions } from "./actions.mjs";
import { actorMarks, shadowAt } from "./effects.mjs";
import { dedicateWeapon, registerProgression } from "./progression.mjs";
import { installRollChoices, registerReactions } from "./reactions.mjs";
import { registerMonkSpells } from "./spells.mjs";
import { installMartialArts, registerStrikes } from "./strikes.mjs";
import { activeToken, artwork, effectOn, feature, hasArmor, hasEffect, isIncapacitated, ki, kiAvailable, MODULE,
  monkLevel, monkText, optional, turnKey } from "./rules.mjs";

function registerDodge() {
  const id="dlaMonkDodge";
  const data={ name:monkText("Dodge"), img:artwork("open-hand") };
  CONFIG.DND5E.conditionTypes[id]=data;
  CONFIG.statusEffects[id]={...data,id,_id:dnd5e.utils.staticID(`dnd5e${id}`)};
}

function installMovement(Effect) {
  const old=Object.getOwnPropertyDescriptor(Effect.prototype,"isSuppressed");
  if (!old?.get) return;
  Object.defineProperty(Effect.prototype,"isSuppressed",{...old,get(){
    if(old.get.call(this))return true;
    return this.item?.getFlag(MODULE,"monkFeature")==="unarmored-movement"&&hasArmor(this.actor);
  }});
}

function rollAid(config,isSave) {
  const actor=config.subject;
  if(!actor)return;
  const dodge=isSave&&config.ability==="dex"&&hasEffect(actor,"patient-defense")&&!isIncapacitated(actor)
    && !["grappled","restrained","paralyzed","petrified"].some(id=>actor.statuses.has(id));
  const skill=!isSave&&hasEffect(actor,"astral-visage")&&["ins","itm"].includes(config.skill);
  const wisdom=config.ability==="str"&&hasEffect(actor,"astral-arms")
    ? Math.max(0,actor.system.abilities.wis.mod-actor.system.abilities.str.mod):0;
  for(const roll of config.rolls??[]) {
    if(dodge||skill)roll.options.advantage=true;
    if(wisdom){
      roll.data.dlaAstralWisdom=wisdom;
      roll.parts.push("@dlaAstralWisdom");
    }
  }
}

function clearCloak(actor) {
  const effect=hasEffect(actor,"cloak-of-shadows");
  if(effect?.isOwner)void runOnce(`${effect.uuid}.ends`,()=>effect.delete());
}

async function endTurn(token,actor,turn) {
  const expired=[...actorMarks(token?.parent,actor,turn,"end"),...actorMarks(token?.parent,actor,turn,"nextEnd")];
  const grounded=expired.some(effect=>effect.getFlag(MODULE,"monkEffect")?.key==="wings");
  for(const effect of expired)await effect.delete();
  if(grounded) {
    await token?.updateFalling?.();
    if(actor.statuses.has("falling"))await token?.plummet?.();
  }
}

async function trance(actor) {
  const item=feature(actor,"tranquility");
  if(!item)return;
  await effectOn(actor,item,"tranquility");
  const effect=hasEffect(actor,"tranquility");
  if(effect)await effect.setFlag(MODULE,"spellEffect",{key:"sanctuary",source:actor.uuid,dc:8+actor.system.attributes.prof+actor.system.abilities.wis.mod,item:item.uuid});
}

async function perfectSelf(combatant) {
  const actor=combatant.actor;
  if(!actor?.isOwner||!feature(actor,"perfect-self")||combatant.getFlag(MODULE,"perfectSelf")||kiAvailable(actor))return;
  const pool=ki(actor);
  if(!pool)return;
  await pool.update({"system.uses.spent":Math.max(0,pool.system.uses.max-4)});
  await combatant.setFlag(MODULE,"perfectSelf",true);
}

export function registerMonk(legacy,waitForAttack) {
  const supported=()=>legacy()&&automationEnabled("monk");
  registerProgression(supported);
  registerStrikes(supported);
  registerActions(supported,waitForAttack,dedicateWeapon);
  registerMonkSpells(supported);
  registerReactions(supported);
  Hooks.once("setup",()=>{
    if(game.system.id!=="dnd5e")return;
    registerDodge();
    installMartialArts(CONFIG.DND5E.activityTypes.attack.documentClass,supported);
    installMovement(CONFIG.ActiveEffect.documentClass);
    installRollChoices(CONFIG.Actor.documentClass,CONFIG.Dice.D20Roll,supported);
  });
  Hooks.on("dnd5e.preRollSavingThrowV2",config=>{if(supported())rollAid(config,true);});
  Hooks.on("dnd5e.preRollAbilityCheckV2",config=>{if(supported())rollAid(config,false);});
  Hooks.on("dnd5e.preRollSkillV2",config=>{if(supported())rollAid(config,false);});
  Hooks.on("dnd5e.rollSkillV2",(rolls,{skill,subject})=>{
    const item=feature(subject,"draconic-disciple");
    if(!supported()||!item||!["itm","per"].includes(skill)||!rolls[0]?.isFailure
      ||rolls[0].options.dlaDragonReroll||subject.getFlag(MODULE,"monkDragonPresence"))return;
    void runOnce(`${subject.uuid}.draconic-presence`,async()=>{
      if(!await optional(item,"DraconicPresence"))return;
      const retry=await subject.rollSkill({skill,target:rolls[0].options.target,rolls:[{options:{dlaDragonReroll:true}}]});
      if(retry?.[0]?.isSuccess)await subject.setFlag(MODULE,"monkDragonPresence",true);
    });
  });
  Hooks.on("dnd5e.postRollAttack",(rolls,{subject})=>{
    if(supported()&&rolls[0]?.parent?.author?.id===game.user.id)clearCloak(subject.actor);
  });
  Hooks.on("dnd5e.postUseActivity",activity=>{if(supported()&&activity.item.type==="spell")clearCloak(activity.actor);});
  Hooks.on("moveToken",(token)=>{
    if(supported()&&hasEffect(token.actor,"cloak-of-shadows")&&!shadowAt(token.parent,token.getCenterPoint()))clearCloak(token.actor);
  });
  Hooks.on("combatTurnChange",(combat,previous,current)=>{
    if(!supported()||!game.user.isActiveGM||!current?.round
      ||previous?.combatantId===current.combatantId&&previous.round===current.round)return;
    const ended=previous?.round&&combat.combatants.get(previous.combatantId);
    const started=combat.combatants.get(current.combatantId);
    if(ended?.actor?.isOwner) {
      const turn=`${combat.id}.${previous.round}.${previous.turn}`;
      void runOnce(`${ended.actor.uuid}.monk-turn-end`,()=>endTurn(ended.token,ended.actor,turn));
    }
    if(started?.actor?.isOwner) {
      const turn=turnKey(started.actor,started.token);
      for(const e of actorMarks(started.token?.parent,started.actor,turn,"start"))void e.delete();
    }
  });
  Hooks.on("dnd5e.restCompleted",(actor,result)=>{
    if(!supported()||!actor?.isOwner||!monkLevel(actor))return;
    void runOnce(`${actor.uuid}.monk-rest`,async()=>{
      await dedicateWeapon(actor);
      if(!result.longRest)return;
      if(actor.getFlag(MODULE,"monkDragonPresence"))await actor.unsetFlag(MODULE,"monkDragonPresence");
      await trance(actor);
    });
  });
  Hooks.on("updateCombatant",(combatant,changes,_options,userId)=>{
    if(supported()&&userId===game.user.id&&changes.initiative!=null)void runOnce(`${combatant.uuid}.perfect-self`,()=>perfectSelf(combatant));
  });
}
