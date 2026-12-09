import { measureWithin, toSceneDistance } from "../geometry.mjs";
import { chooseTarget, chooseTargets, chooseValue, planMovement } from "../barbarian/effects.mjs";
import { escape, noTotalCover, readDocument, runOnce, spendUses, availableUses, targetDescriptor } from "../paladin/foundry.mjs";
import { rollSpellSave } from "../paladin/spell-saves.mjs";
import { castDiscipline, castMonkSpell } from "./spells.mjs";
import { addItem } from "./progression.mjs";
import { clearCondition, creatureOptions, deal, healing, nativeMonkAttack, selectedToken, shadowAt, shadowTeleport, shove } from "./effects.mjs";
import { activeToken, actionData, approve, artwork, complete, dcFor, effectOn, feature, flag, hasEffect, inform, isIncapacitated, isOwnTurn,
  kensei, kiAvailable, maDie, MODULE, monkEffects, monkLevel, monkRule, monkText, monkWeapon, optional, spendKi,
  statusChange, turnKey, unarmed, useMartialArts } from "./rules.mjs";

const ELEMENTS = ["acid","cold","fire","lightning","poison"];
const CURES = ["diseased","blinded","deafened","paralyzed","poisoned","stunned"];
const selectMap = (name, values) => values.map(key => [key, monkText(`${name}.${key}`)]);
const types = varieties => varieties.map(key => [key, CONFIG.DND5E.damageTypes[key].label]);

function attacks(actor, mode) {
  const values = actor.itemTypes.weapon.filter(item => item.system.equipped || item.getFlag(MODULE, "monkWeapon")).filter(item => {
    if (item.system.identifier === "deflected-missile") return false;
    if (item.system.identifier === "radiant-bolt") return ["attack","solar"].includes(mode);
    if (item.system.identifier === "astral-arms-strike" && !hasEffect(actor,"astral-arms")) return false;
    return mode === "solar" ? false : mode === "unarmed" ? unarmed(item) : mode === "monk" ? monkWeapon(actor,item) : true;
  });
  return values.flatMap(item => item.system.activities.filter(activity => activity.type==="attack"));
}

async function strike(item, mode, context, target, waitForAttack) {
  const choices = attacks(item.actor, mode);
  const key = choices.length === 1 ? choices[0].uuid : await chooseValue(item.name, choices.map(a => [a.uuid, a.item.name]));
  const activity = choices.find(a => a.uuid === key);
  if (!activity) return false;
  const rolls = await nativeMonkAttack(activity, target, context);
  if (!rolls?.length) return false;
  await waitForAttack(rolls[0].parent);
  return true;
}

async function healMercy(item, token, free=false, completeAction=true) {
  const actor = item.actor;
  if (!token?.actor?.isOwner || !free && !await spendKi(actor,1,"action")) return false;
  if (completeAction) await complete(item,"action");
  await healing(item, token.actor, `1d${maDie(actor)} + ${actor.system.abilities.wis.mod}`);
  if (feature(actor,"physicians-touch")) await clearCondition(token.actor,CURES,item.name);
  return true;
}

function successfulAttack(actor) {
  const old = actor.getFlag(MODULE,"monkAttackAction");
  return old?.turn === turnKey(actor) ? old : null;
}

async function flurry(item, waitForAttack) {
  const actor = item.actor;
  if (!await approve(item, isOwnTurn(actor) && successfulAttack(actor), "RequiresAttack")) return;
  const advanced = feature(actor,"intoxicated-frenzy");
  const different = advanced && await optional(advanced,"ManyFlurry");
  const max = different ? 5 : 2;
  const healingFeature = feature(actor,"hand-of-healing");
  const excluded = new Set();
  let heals = 0;
  let spent = false;
  const authorize = async () => {
    if (spent) return true;
    if (!await spendKi(actor,1,"bonus")) return false;
    spent = true;
    await complete(item,"bonus");
    const drunken = feature(actor,"drunken-technique");
    if (drunken) await effectOn(actor,drunken,"disengage",{phase:"end",seconds:6,
      changes:[statusChange("system.attributes.movement.walk",10)]});
    return true;
  };
  if (!attacks(actor,"unarmed").length) return;
  for (let step=0; step<max; step++) {
    const canHeal = !!healingFeature && heals < (feature(actor,"flurry-of-healing-and-harm") ? 2 : 1);
    const option = await chooseValue(item.name, [
      ["attack",monkText("FlurryStrike",{count:step+1})], ...(canHeal ? [["heal",healingFeature.name]] : [])
    ]);
    if (!option) break;
    if (option==="heal") {
      const target = await chooseTarget(healingFeature,5,token=>token.actor.isOwner);
      if (!target || !await authorize()) break;
      if (await healMercy(healingFeature,target,true,false)) heals++;
      continue;
    }
    let target = selectedToken();
    if (different) {
      target = await chooseTarget(item,10,token=>token.actor!==actor && !excluded.has(token.uuid));
      if (!target) break;
      excluded.add(target.uuid);
    }
    if (!await authorize() || !await strike(item,"unarmed",{activation:"bonus",flurry:true},target,waitForAttack)) break;
  }
}

async function attackAction(item, waitForAttack) {
  const actor = item.actor;
  const breath = feature(actor,"breath-of-the-dragon");
  const count = hasEffect(actor,"astral-awakened") ? 3 : monkLevel(actor)>=5 ? 2 : 1;
  let breathed=false;
  for (let n=0;n<count;n++) {
    if (breath && !breathed) {
      const pick=await chooseValue(item.name,[["attack",monkText("Attack")],["breath",breath.name]]);
      if (!pick) break;
      if (pick==="breath") {
        if (!await dragonBreath(breath)) break;
        breathed=true;
        continue;
      }
    }
    if (!await strike(item,hasEffect(actor,"astral-awakened") ? "unarmed":"attack",{activation:"action"},selectedToken(),waitForAttack)) break;
  }
}

async function dodge(item) {
  if (await spendKi(item.actor,1,"bonus")) {
    await complete(item,"bonus");
    await effectOn(item.actor,item,"patient-defense",{phase:"start",seconds:6,statuses:["dlaMonkDodge"]});
  }
}

async function stepWind(item, dash) {
  const actor=item.actor, source=activeToken(actor);
  if (!await spendKi(actor,1,"bonus")) return;
  await complete(item,"bonus");
  await effectOn(actor,item,dash ? "step-dash":"disengage",{phase:"end",seconds:6});
  const wings=feature(actor,"wings-unfurled");
  if (wings && availableUses(wings) && await optional(wings,"Wings") && await spendUses(wings,1)) {
    await effectOn(actor,wings,"wings",{phase:"end",seconds:6,changes:[
      statusChange("system.attributes.movement.fly","@attributes.movement.walk","upgrade")
    ]});
  }
  if (dash && source) await planMovement(source,actor.system.attributes.movement.walk,{name:item.name});
}

async function strikeBonus(item, mode, waitForAttack) {
  const actor=item.actor, attack=successfulAttack(actor);
  const current=item.system.identifier==="ki-fueled-attack" ? actor.getFlag(MODULE,"monkKiAction")===turnKey(actor) : attack?.martial;
  if (!await approve(item,isOwnTurn(actor)&&current,item.system.identifier==="ki-fueled-attack"?"RequiresKiAction":"RequiresAttack")) return;
  if (await strike(item,mode,{activation:"bonus"},selectedToken(),waitForAttack)) await complete(item,"bonus");
}

async function solarFlurry(item, waitForAttack) {
  const actor=item.actor;
  if (!await approve(item,isOwnTurn(actor)&&successfulAttack(actor)?.solar,"RequiresSolar") || !await spendKi(actor,1,"bonus")) return;
  await complete(item,"bonus");
  for (let n=0;n<2;n++) if (!await strike(item,"solar",{activation:"bonus"},selectedToken(),waitForAttack)) break;
}

async function releasePalm(item) {
  const actor=item.actor, target=readDocument(actor.getFlag(MODULE,"monkPalm"));
  const mark=monkEffects(target?.actor,"quivering-palm").find(effect=>flag(effect).source===actor.uuid);
  if (!mark||!target.actor.isOwner||!await optional(item,"ReleasePalm",{target:target.name})) return;
  await complete(item,"action");
  const dc=dcFor(actor);
  const save=await rollSpellSave(target,{ability:"con",dc,ruleDocument:item});
  if (!save) return;
  await mark.delete();
  await actor.unsetFlag(MODULE,"monkPalm");
  if (save.total>=dc) await deal(item,target,"10d10","necrotic");
  else await target.actor.update({"system.attributes.hp.value":0});
}

async function darkMove(item, teleport=false) {
  const actor=item.actor, token=activeToken(actor);
  if (!token) return;
  const valid=state=>approve(item,state,"DimLight");
  if (teleport) {
    if (!await shadowTeleport(token,item,valid)) return;
    await complete(item,"bonus");
    await effectOn(actor,item,"shadow-step",{phase:"end",seconds:6});
  } else if (await valid(shadowAt(token.parent,token.getCenterPoint()))) {
    await complete(item,"action");
    await effectOn(actor,item,"cloak-of-shadows",{statuses:["invisible"]});
  }
}

async function emptyBody(item) {
  const actor=item.actor;
  if (!await spendKi(actor,4,"action")) return;
  const damage=Object.keys(CONFIG.DND5E.damageTypes).filter(type=>type!=="force");
  await complete(item,"action");
  await effectOn(actor,item,"empty-body",{seconds:60,statuses:["invisible"],
    changes:damage.map(type=>statusChange("system.traits.dr.value",type))});
}

async function elementalAttack(item, whip) {
  const actor=item.actor, source=activeToken(actor);
  const token=await chooseTarget(item,30,t=>t.actor!==actor && t.actor.isOwner);
  if (!token) return;
  const cap=Math.min(kiAvailable(actor),12);
  const costs=Array.from({ length:Math.max(0,cap-1) },(_,i)=>[String(i+2),monkText("KiDice",{cost:i+2,dice:i+3})]);
  const cost=Number(await chooseValue(item.name,costs));
  if (!cost||!await spendKi(actor,cost,"action")) return;
  const choice=whip ? await chooseValue(item.name,selectMap("OpenHand",["prone","pull"])) : "push";
  await complete(item,"action");
  const result=await deal(item,token,`${cost+1}d10`,"bludgeoning",{save:whip?"dex":"str",half:true});
  if (!result||result.success) return;
  if (choice==="push"||choice==="pull") await shove(source,token,whip?25:20,whip,item.name);
  if (!whip||choice==="prone") await token.actor.toggleStatusEffect("prone",{active:true});
}

async function reaping(item) {
  const actor=item.actor, source=activeToken(actor);
  await complete(item,"action");
  for (const target of creatureOptions(actor,30,t=>t!==source && !t.actor.statuses.has("blinded") && t.actor.isOwner)) {
    const dc=dcFor(actor);
    const save=await rollSpellSave(target,{ability:"wis",dc,ruleDocument:item});
    if (save?.total<dc && !target.actor.system.traits.ci.value.has("frightened")) await effectOn(target.actor,item,"hour-of-reaping",
      {statuses:["frightened"],phase:"nextEnd",seconds:12});
  }
}

async function longTouch(item) {
  const actor=item.actor;
  const token=await chooseTarget(item,5,token=>token.actor!==actor&&token.actor.isOwner);
  if (!token) return;
  const options=Array.from({length:Math.min(10,kiAvailable(actor))},(_,i)=>[String(i+1),monkText("KiDice",{cost:i+1,dice:2*(i+1)})]);
  const amount=Number(await chooseValue(item.name,options));
  if (!amount||!await spendKi(actor,amount,"action")) return;
  await complete(item,"action");
  await deal(item,token,`${2*amount}d10`,"necrotic",{save:"con",half:true});
}

async function arcStrike(item) {
  const actor=item.actor;
  if (!await approve(item,isOwnTurn(actor)&&successfulAttack(actor),"RequiresAttack")) return;
  const max=Math.min(kiAvailable(actor),Math.floor(monkLevel(actor)/2));
  const cost=Number(await chooseValue(item.name,Array.from({length:Math.max(0,max-1)},(_,n)=>
    [String(n+2),monkText("CastAt",{level:n+1,cost:n+2})])));
  if (cost) await castMonkSpell(actor,"burning-hands",{cost,scaling:cost-2,bonus:true,recordAction:false});
}

async function sunburst(item) {
  const actor=item.actor, source=activeToken(actor);
  const anchor=await chooseTarget(item,150);
  if (!source||!anchor) return;
  const cost=Number(await chooseValue(item.name,Array.from({length:Math.min(3,kiAvailable(actor))+1},(_,n)=>
    [String(n),monkText("KiDice",{cost:n,dice:2+2*n})])));
  if (!Number.isFinite(cost)||!await spendKi(actor,cost,"action")) return;
  await complete(item,"action");
  for(const target of anchor.parent.tokens) {
    if(target.actor?.isOwner&&measureWithin(anchor,target,20)&&noTotalCover(anchor,target)) {
      await deal(item,target,`${2+2*cost}d6`,"radiant",{save:"con"});
    }
  }
}

async function sunShield(item) {
  const actor=item.actor, source=activeToken(actor), old=hasEffect(actor,"sun-shield");
  await complete(item,"bonus");
  if (old) { await old.delete(); return; }
  const bright=source ? toSceneDistance(source.parent.grid,30):30;
  await effectOn(actor,item,"sun-shield",{changes:[statusChange("token.light.bright",bright,"upgrade"),
    statusChange("token.light.dim",bright*2,"upgrade")]});
}

async function sharpen(item) {
  const actor=item.actor;
  const options=actor.itemTypes.weapon.filter(weapon=>weapon.system.equipped&&kensei(actor,weapon)
    && !Number(weapon.system.magicalBonus) && !weapon.effects.some(e=>e.getFlag(MODULE,"monkSharpen")));
  const choice=await chooseValue(item.name,options.map(weapon=>[weapon.id,weapon.name]));
  const weapon=options.find(weapon=>weapon.id===choice);
  if(!weapon) return;
  const amount=Number(await chooseValue(item.name,Array.from({length:Math.min(3,kiAvailable(actor))},(_,i)=>
    [String(i+1),monkText("FocusChoice",{cost:i+1,bonus:i+1,total:i+1})])));
  if(!amount||!await spendKi(actor,amount,"bonus")) return;
  for (const weapon of actor.itemTypes.weapon) {
    const previous=weapon.effects.filter(effect=>effect.getFlag(MODULE,"monkSharpen"));
    if(previous.length) await weapon.deleteEmbeddedDocuments("ActiveEffect",previous.map(effect=>effect.id));
  }
  await weapon.createEmbeddedDocuments("ActiveEffect",[{name:item.name,img:item.img,type:"enchantment",origin:item.uuid,
    duration:{value:60,units:"seconds"},system:{changes:[statusChange("system.magicalBonus",String(amount),"override"),
      statusChange("system.properties","mgc")]},flags:{[MODULE]:{monkSharpen:true}}}]);
  await complete(item,"bonus");
}

async function mercyResurrection(item) {
  const actor=item.actor;
  if (!availableUses(item)) return;
  const target=await chooseTarget(item,5,token=>token.actor!==actor&&token.actor.isOwner&&token.actor.statuses.has("dead"));
  if(!target||!await optional(item,"ReviveConfirm",{target:target.name})||!await spendKi(actor,5,"action")) return;
  if(!await spendUses(item,1)) return;
  await complete(item,"action");
  await target.actor.toggleStatusEffect("dead",{active:false});
  await healing(item,target.actor,`4d10 + ${actor.system.abilities.wis.mod}`);
  for(const status of CURES) if(target.actor.statuses.has(status)) await target.actor.toggleStatusEffect(status,{active:false});
}

async function astralForm(item,key) {
  const actor=item.actor;
  const arms=key!=="visage-of-astral-self", awake=key==="awakened-astral-self", visage=key==="visage-of-astral-self";
  let addVisage=visage||awake;
  if (!addVisage && feature(actor,"visage-of-astral-self") && kiAvailable(actor)>=2) addVisage=await optional(item,"VisageTogether");
  const cost=awake?5:arms&&addVisage?2:1;
  if(!await spendKi(actor,cost,"bonus")) return;
  await complete(item,"bonus");
  if(arms) {
    if(!actor.itemTypes.weapon.some(weapon=>weapon.system.identifier==="astral-arms-strike")) await addItem(actor,"astral-arms-strike");
    await effectOn(actor,item,"astral-arms",{seconds:600});
    const targets=await chooseTargets(item,creatureOptions(actor,10,t=>t.actor!==actor),64);
    for(const target of targets) await deal(item,target,`2d${maDie(actor)}`,"force",{save:"dex"});
  }
  if(addVisage) await effectOn(actor,item,"astral-visage",{seconds:600,changes:[
    statusChange("system.attributes.senses.darkvision",120,"upgrade")
  ]});
  if(awake) await effectOn(actor,item,"astral-awakened",{seconds:600,changes:[statusChange("system.attributes.ac.bonus",2)]});
}

function inBreath(source, direction, target, shape, range) {
  if(target===source||!measureWithin(source,target,range)||!noTotalCover(source,target)) return false;
  const a=source.getCenterPoint(), b=direction.getCenterPoint(), v=target.getCenterPoint();
  const dx=b.x-a.x,dy=b.y-a.y,length=Math.hypot(dx,dy);
  if(!length) return false;
  const forward=((v.x-a.x)*dx+(v.y-a.y)*dy)/length;
  const lateral=Math.abs((v.y-a.y)*dx-(v.x-a.x)*dy)/length;
  const grid=source.parent.grid;
  return forward>0&&(shape==="cone"?lateral<=forward/2:lateral<=(grid.size??100)/2);
}

async function dragonBreath(item) {
  const actor=item.actor,source=activeToken(actor);
  const origin=await chooseTarget(item,90,t=>t!==source);
  if(!source||!origin) return false;
  const shape=await chooseValue(item.name,selectMap("Breath",["cone","line"]));
  const type=shape&&await chooseValue(item.name,types(ELEMENTS));
  if(!type) return false;
  const free=availableUses(item)>0;
  const enhanced=feature(actor,"ascendant-aspect")&&kiAvailable(actor)>=(free?1:3)&&await optional(item,"EnhanceBreath");
  if(!await spendKi(actor,(free?0:2)+(enhanced?1:0),"action")) return false;
  if(free&&!await spendUses(item,1)) return false;
  await complete(item,"action");
  await actor.setFlag(MODULE,"monkAttackAction",{turn:turnKey(actor)});
  const range=enhanced?(shape==="cone"?60:90):shape==="cone"?20:30;
  const dice=enhanced?4:monkLevel(actor)>=11?3:2;
  for(const token of source.parent.tokens) if(token.actor?.isOwner&&inBreath(source,origin,token,shape,range)) {
    await deal(item,token,`${dice}d${maDie(actor)}`,type,{save:"dex",half:true});
  }
  return true;
}

async function frightenWyrm(item) {
  const actor=item.actor,token=await chooseTarget(item,10,t=>t.actor!==actor&&t.actor.isOwner);
  if(!token) return;
  const dc=dcFor(actor),save=await rollSpellSave(token,{ability:"wis",dc,ruleDocument:item});
  if(save?.total<dc&&!token.actor.system.traits.ci.value.has("frightened")) {
    await effectOn(token.actor,item,"wyrm-fright",{phase:"nextEnd",seconds:12,statuses:["frightened"]});
  }
}

async function wyrm(item) {
  const actor=item.actor, old=hasEffect(actor,"wyrm");
  if(flag(old)?.fear) { if(await optional(item,"WyrmContinue")) {await complete(item,"bonus");return frightenWyrm(item);} }
  const type=await chooseValue(item.name,[["fear",monkText("Frighten")],...types(ELEMENTS)]);
  if(!type) return;
  if(availableUses(item)) { if(!await spendUses(item,1)) return; }
  else if(!await spendKi(actor,3,"bonus")) return;
  await complete(item,"bonus");
  await effectOn(actor,item,"wyrm",{seconds:60,fields:{type,fear:type==="fear"}});
  if(type==="fear") await frightenWyrm(item);
  if(feature(actor,"ascendant-aspect")&&await optional(item,"ExplosiveFury")) {
    const targets=await chooseTargets(item,creatureOptions(actor,10,t=>t.actor!==actor),64);
    const element=targets.length&&await chooseValue(item.name,types(ELEMENTS));
    if(element) for(const token of targets) await deal(item,token,"3d10",element,{save:"dex"});
  }
}

const simpleActions={
  "monk-attack":attackAction,
  "martial-bonus":(item,w)=>strikeBonus(item,"unarmed",w),
  "ki-bonus":(item,w)=>strikeBonus(item,"monk",w),
  "flurry":flurry,
  "solar-flurry":solarFlurry,
  "patient-defense":dodge,
  "step-dash":item=>stepWind(item,true),
  "step-disengage":item=>stepWind(item,false),
  "stillness":async item=>{ if(await clearCondition(item.actor,["charmed","frightened"],item.name)) await complete(item,"action"); },
  "quickened":async item=>{ if(await spendKi(item.actor,2,"action")) { await complete(item,"action");
    await healing(item,item.actor,`1d${maDie(item.actor)} + ${item.actor.system.attributes.prof}`); } },
  "wholeness-of-body":async item=>{ if(await spendUses(item,1)) {await complete(item,"action");await healing(item,item.actor,String(3*monkLevel(item.actor)));} },
  "quivering-palm":releasePalm,"shadow-step":item=>darkMove(item,true),"cloak-of-shadows":darkMove,"empty-body":emptyBody,
  "empty-projection":item=>castMonkSpell(item.actor,"astral-projection",{cost:8}),
  "fist-of-unbroken-air":item=>elementalAttack(item,false),"water-whip":item=>elementalAttack(item,true),
  "fangs-of-the-fire-snake":async item=>{if(await spendKi(item.actor,1,"action"))await effectOn(item.actor,item,"fire-fangs",{phase:"end",seconds:6});},
  "hour-of-reaping":reaping,"touch-of-long-death":longTouch,"searing-arc-strike":arcStrike,
  "searing-sunburst":sunburst,"sun-shield":sunShield,
  "tipsy-sway":async item=>{ if(item.actor.statuses.has("prone")) {await item.actor.toggleStatusEffect("prone",{active:false});await inform(item.actor,"StandFive");} },
  "path-of-the-kensei":async item=>{await complete(item,"bonus");await effectOn(item.actor,item,"kensei-shot",{phase:"end",seconds:6});},
  "sharpen-the-blade":sharpen,
  "hand-of-healing":async item=>healMercy(item,await chooseTarget(item,5,t=>t.actor.isOwner)),
  "hand-of-ultimate-mercy":mercyResurrection,
  "arms-of-astral-self":item=>astralForm(item,"arms-of-astral-self"),
  "visage-of-astral-self":item=>astralForm(item,"visage-of-astral-self"),
  "awakened-astral-self":item=>astralForm(item,"awakened-astral-self"),
  "breath-of-the-dragon":dragonBreath,"aspect-of-the-wyrm":wyrm,
  "elemental-attunement":item=>inform(item.actor,"EnvironmentAdjudication"),
  "shape-the-flowing-river":async item=>{if(await optional(item,"EnvironmentAdjudication")&&await spendKi(item.actor,1,"action")) await complete(item,"action");}
};

export function registerActions(supported,waitForAttack,dedicateWeapon) {
  Hooks.on("dnd5e.preUseActivity",(activity)=>{
    if(!supported()||!activity.actor?.isOwner) return;
    const {actor,item}=activity;
    const action=actionData(activity);
    if(!action||action.key==="monk-strike") return;
    if(!feature(actor,item.getFlag(MODULE,"monkFeature"))&&item.type==="feat") return false;
    void runOnce(`${actor.uuid}.${action.key}`,async()=>{
      if(isIncapacitated(actor)&&!await approve(item,false,"Incapacitated"))return;
      if(action.key==="dedicate")return dedicateWeapon(actor);
      if(item.getFlag(MODULE,"monkDiscipline")?.spell)return castDiscipline(item);
      return simpleActions[action.key]?.(item,waitForAttack);
    });
    return false;
  });
}
