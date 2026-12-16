import { MODULE, features, has, level, meta, tr } from "./shared.mjs";
import { scales, steps } from "./profiles.mjs";
import { escape, form, select } from "../paladin/foundry.mjs";
import { sourceAllowed, revisedDocument } from "../sources.mjs";

const armor=["light","medium","heavy"];
const attuned=new Set(["enhanced-arcane-focus","repeating-shot","boots-of-the-winding-path","radiant-weapon",
  "repulsion-shield","resistant-armor","spell-refueling-ring","armor-of-magical-strength","helm-of-awareness","arcane-propulsion-armor"]);
const charges={"mind-sharpener":[4,"1d4"],"radiant-weapon":[4,"1d4"],"repulsion-shield":[4,"1d4"],
  "armor-of-magical-strength":[6,"1d6"],"spell-refueling-ring":[1,"1"]};
const elements="acid cold fire force lightning necrotic poison psychic radiant thunder".split(" ");
const binding=i=>i.flags?.[MODULE]?.infusion;
const all=actor=>Array.from(actor.items??[]).filter(binding);
const targets=actor=>Array.from(actor.items??[]).filter(i=>["weapon","equipment","loot","tool","container"].includes(i.type));
const owner="artificer";
const learned=actor=>features(actor,owner,"infusion");
const nonmagic=i=>!i.system.properties?.has?.("mgc") && !i.system.magicalBonus && !i.system.armor?.magicalBonus;
export function acceptsInfusion(id,item) {
  const s=item.system,t=s.type?.value;
  if (!nonmagic(item) || !sourceAllowed(item) || revisedDocument(item) || s.quantity>1 || binding(item)) return false;
  const suit=item.type==="equipment" && armor.includes(t);
  const wearable=item.type==="equipment" && !suit && t!=="shield";
  switch(id) {
    case "enhanced-defense":return suit || t==="shield";
    case "mind-sharpener":return suit || wearable;
    case "armor-of-magical-strength":case "resistant-armor":case "arcane-propulsion-armor":return suit;
    case "repulsion-shield":return t==="shield";
    case "radiant-weapon":case "enhanced-weapon":return item.type==="weapon" && /^(simple|martial)/.test(t);
    case "repeating-shot":return acceptsInfusion("enhanced-weapon",item) && s.properties?.has("amm");
    case "returning-weapon":return acceptsInfusion("enhanced-weapon",item) && s.properties?.has("thr");
    case "enhanced-arcane-focus":return ["equipment","weapon"].includes(item.type) && !suit && t!=="shield";
    case "homunculus-servant":return ["loot","equipment"].includes(item.type);
    case "replicate-magic-item":return true;
    case "helm-of-awareness":case "spell-refueling-ring":case "boots-of-the-winding-path":return wearable;
    default:return false;
  }
}
export function fitsInfusions(count,parts,base,armorMod) {
  return count<=base+(armorMod?Math.min(2,parts):0);
}
function capacity(actor) {
  return {base:steps(scales.artificer["infused-items"],level(actor,owner)),armorMod:!!has(actor,owner,"armor-modifications")};
}
export function activeInfusions(actor) {
  if (!has(actor,owner,"infuse-item")) return [];
  const {base,armorMod}=capacity(actor);
  const formulas=learned(actor),selected=[];
  let parts=0;
  for (const target of all(actor).sort((a,b)=>binding(a).time-binding(b).time)) {
    const b=binding(target),feature=formulas.find(i=>i.id===b.feature && meta(i).id===b.id);
    if (!feature || b.owner!==actor.uuid || revisedDocument(target) || !sourceAllowed(target) || selected.some(e=>e.feature===feature)) continue;
    const n=parts+Number(!!b.part);
    if (!fitsInfusions(selected.length+1,n,base,armorMod)) continue;
    selected.push({...b,target,feature});
    parts=n;
  }
  return selected;
}
export function enhance(system,id,l) {
  system.properties?.add?.("mgc");
  if (attuned.has(id) && "attunement" in system) system.attunement="required";
  const bonus=l>=10?"2":"1";
  if (id==="enhanced-defense" || id==="repulsion-shield") system.armor.magicalBonus=id==="enhanced-defense"?bonus:"1";
  if (id==="enhanced-weapon") system.magicalBonus=bonus;
  if (["returning-weapon","radiant-weapon","repeating-shot"].includes(id)) system.magicalBonus="1";
  if (id==="returning-weapon") system.properties.add("ret");
  if (id==="repeating-shot" && system.attuned) system.properties.delete("lod");
}
export function registerInfusions(supported) {
  // Before dnd5e evaluates attunement, armor and attack labels. Never change _source.
  const proto=globalThis.CONFIG?.Item?.documentClass?.prototype,prepare=proto?.prepareFinalAttributes;
  if (!prepare) return;
  proto.prepareFinalAttributes=function(...args) {
    if (binding(this) && this.actor && supported()) {
      const match=activeInfusions(this.actor).find(b=>b.target.id===this.id);
      if (match) enhance(this.system,match.id,level(this.actor,owner));
    }
    return prepare.apply(this,args);
  };
}
const usable=b=>b.target.system.equipped && (!attuned.has(b.id) || b.target.system.attuned);
export function infusionPassives(system) {
  const actor=system.parent;
  if (actor.statuses?.has("antimagic")) return;
  for (const b of activeInfusions(actor).filter(usable)) {
    const {id,element}=b;
    if (id==="resistant-armor" && elements.includes(element)) system.traits.dr.value.add(element);
    if (id==="arcane-propulsion-armor" && system.attributes.movement.speeds.walk) {
      system.attributes.movement.speeds.walk+=system.attributes.movement.units==="m"?1.5:5;
    }
    if (id==="helm-of-awareness") {
      const init=system.attributes.init.roll;
      init.mode=init.mode<0?0:1;
    }
    if (id==="enhanced-arcane-focus") for (const k of ["msak","rsak"]) {
      const roll=system.rolls?.attack?.[k];
      if (roll) roll.bonus=[roll.bonus,level(actor,owner)>=10?"2":"1"].filter(Boolean).join(" + ");
    }
  }
}
export async function dawnInfusions(actor) {
  const updates=[];
  for(const b of activeInfusions(actor)) {
    if (!charges[b.id] || !b.spent) continue;
    const roll=await new Roll(charges[b.id][1]).evaluate();
    updates.push({_id:b.target.id,["flags."+MODULE+".infusion.spent"]:Math.max(0,b.spent-roll.total)});
  }
  if (updates.length) await actor.updateEmbeddedDocuments("Item",updates);
}
async function spend(actor,target) {
  const b=activeInfusions(actor).find(e=>e.target===target);
  if (!b || !usable(b) || actor.statuses?.has("antimagic") || !(b.spent<charges[b.id]?.[0])) return;
  const change={};
  if (b.id==="spell-refueling-ring") {
    const slots=Object.entries(actor.system.spells).filter(([,s])=>s.level>0 && s.level<=3 && s.value<s.max);
    if (!slots.length) return ui.notifications.warn(tr("No expended slot of levels 1–3","Нет потраченных ячеек 1–3 круга"));
    const data=await form(target.name,select("slot",tr("Slot","Ячейка"),slots.map(([k,s])=>[k,k+" · "+s.level])),{modal:true});
    const k=data?.get("slot"),s=actor.system.spells[k];
    if (!slots.some(([key])=>key===k) || s.value>=s.max) return;
    change["system.spells."+k+".value"]=s.value+1;
  }
  if (binding(target)?.spent!==b.spent || !actor.isOwner) return;
  await actor.performBulkUpdate({actor:change,item:[{_id:target.id,["flags."+MODULE+".infusion.spent"]:b.spent+1}]});
}
const hints={
  "enhanced-arcane-focus":["Rod, staff or wand","Жезл, посох или волшебная палочка"],
  "homunculus-servant":["Gem or crystal worth 100 gp or more","Самоцвет или кристалл стоимостью от 100 зм"],
  "mind-sharpener":["Armor or robes","Доспех или мантия"],
  "boots-of-the-winding-path":["Boots","Сапоги"],
  "helm-of-awareness":["Helmet","Шлем"],
  "spell-refueling-ring":["Ring","Кольцо"],
  "replicate-magic-item":["Record an approved replica. Apply its special properties manually.","Укажите согласованную копию. Её свойства настраиваются вручную."]
};
export async function infusionMenu(actor) {
  const core=has(actor,owner,"infuse-item");
  if (!core && !all(actor).length) return;
  const {base,armorMod}=capacity(actor),bound=all(actor),active=activeInfusions(actor);
  const free=learned(actor).filter(f=>!bound.some(t=>binding(t).feature===f.id));
  const actions=core?free.map(f=>["add."+f.id,"+ "+f.name]):[];
  const status=bound.map(target=>{
    const b=active.find(b=>b.target===target);
    const label=target.name+" · "+(b?.feature.name??tr("inactive","неактивно"));
    const max=charges[b?.id]?.[0];
    if (max && usable(b) && b.spent<max) actions.push(["use."+target.id,tr("Use charge","Потратить заряд")+" · "+label]);
    actions.push(["remove."+target.id,"− "+label]);
    return escape(label+(b?.replica?" · "+b.replica:"")+(max?" · "+(max-b.spent)+"/"+max:""));
  });
  const title=tr("Infusions","Инфузии")+" · "+active.length+"/"+base+(armorMod?" (+2)":"");
  if (!actions.length) return ui.notifications.info(tr("Learn an infusion first","Сначала изучите инфузию"));
  const data=await form(title,"<p>"+status.join("<br>")+"</p>"+select("op",tr("After a long rest","После продолжительного отдыха"),actions),{modal:true});
  if (!data) return;
  const [op,key]=data.get("op").split(".");
  if (!actor.isOwner) return;
  const current=bound.find(t=>t.id===key);
  if (op==="use" && current) return spend(actor,current);
  if (op==="remove" && current && await form(title,"<p>"+tr("End infusion? ","Снять инфузию? ")+escape(current.name)+"</p>",{modal:true})) {
    const changes={["flags."+MODULE+".-=infusion"]:null};
    if (attuned.has(binding(current)?.id) && current._source.system.attuned) changes["system.attuned"]=false;
    return current.update(changes);
  }
  const feature=free.find(f=>f.id===key);
  if (!feature || op!=="add") return;
  const {id}=meta(feature);
  const items=targets(actor).filter(t=>acceptsInfusion(id,t));
  if (!items.length) return ui.notifications.warn(tr("No eligible nonmagical single item","Нет подходящего немагического предмета в количестве 1"));
  const result=await form(feature.name,(hints[id]?"<p>"+escape(tr(...hints[id]))+"</p>":"")+
    select("target",tr("Item","Предмет"),items.map(t=>[t.id,t.name]))+
    (id==="resistant-armor"?select("element",tr("Resistance","Сопротивление"),elements.map(e=>[e,CONFIG.DND5E.damageTypes[e].label])):"")+
    (id==="replicate-magic-item"?'<input name="replica" required maxlength="100">':"")+
    (armorMod?'<label><input type="checkbox" name="part">'+tr("Arcane Armor component","Часть магического доспеха")+"</label>":""),{modal:true});
  const target=items.find(t=>t.id===result?.get("target"));
  if (!target || !acceptsInfusion(id,target) || !learned(actor).includes(feature) || !has(actor,owner,"infuse-item")) return;
  const part=armorMod && result.has("part"),now=all(actor);
  const replica=result.get("replica")?.trim();
  if (id==="replicate-magic-item" && !replica || now.some(t=>binding(t).feature===key)) return;
  if (!fitsInfusions(now.length+1,now.filter(t=>binding(t).part).length+Number(part),base,armorMod)) {
    return ui.notifications.warn(tr("End another infusion first","Сначала снимите другую инфузию"));
  }
  await target.setFlag(MODULE,"infusion",{id,owner:actor.uuid,feature:key,time:game.time.worldTime,part,element:result.get("element"),spent:0,replica});
  if (attuned.has(id)) ui.notifications.info(tr("Equip and attune the item","Экипируйте предмет и настройтесь на него"));
}
