import { bookAllowed, legacyDocument, officialLegacy, revisedPack } from "../sources.mjs";
import { availableUses, escape, form, runOnce, select } from "../paladin/foundry.mjs";
import { noteSpent } from "../paladin/turn-actions.mjs";
import { MODULE, enabled, has, level, meta, pathOf, tr } from "./shared.mjs";
import { wildShape } from "./profiles.mjs";
import { chooseMany } from "./spells.mjs";

const pending = new WeakMap();
const overflow = Symbol("wildShapeExcess");
export const shapeOf = actor => actor?.isPolymorphed && actor.flags?.[MODULE]?.wildShape;
const familiar = new Set("bat cat crab frog toad hawk lizard octopus owl poisonous-snake venomous-snake fish quipper piranha rat raven sea-horse seahorse spider weasel".split(" "));
const special = new Set(["air-elemental","earth-elemental","fire-elemental","water-elemental"]);
const forms = new Set(["wild-shape","combat-wild-shape","elemental-wild-shape"]);
const sourceFields=["system.source","system.identifier","system.details.type","system.details.cr","system.attributes.movement","system.traits.size"];
const numberCR=value=>({"1/8":0.125,"1/4":0.25,"1/2":0.5})[value]??Number(value);
const slug=name=>String(name??"").toLowerCase().replace(/ +/g,"-");
export function eligibleForm(doc,limits,pack) {
  const {system:s,type}=doc;
  if (type!=="npc" || doc.flags?.[MODULE]?.companion || !officialLegacy(doc,pack)) return false;
  const kind=s.details?.type?.value??s.details?.type;
  if (limits.elemental) return kind==="elemental" && (special.has(s.identifier) || special.has(slug(doc.name)));
  const cr=numberCR(s.details?.cr);
  if (kind!=="beast" || s.details.cr==null || !(cr>=0 && cr<=limits.cr)) return false;
  if (limits.familiar && !familiar.has(s.identifier) && !familiar.has(slug(doc.name))) return false;
  if (limits.medium && !["tiny","sm","med"].includes(s.traits?.size)) return false;
  const speeds=s.attributes?.movement?.speeds??s.attributes?.movement;
  if (!speeds && (!limits.fly || !limits.swim)) return false;
  return (limits.fly || !Number(speeds.fly)) && (limits.swim || !Number(speeds.swim));
}
export async function chooseCreature(title,limits) {
  const candidates=[];
  function consider(doc,uuid,pack) {
    if (!eligibleForm(doc,limits,pack)) return;
    const cr=numberCR(doc.system.details.cr);
    candidates.push({name:doc.name+" · "+tr("CR ","ПО ")+cr,id:uuid});
  }
  for(const p of game.packs) {
    if (p.collection===MODULE+".companions-2014" || p.documentName!=="Actor" || p.visible===false || revisedPack(p)) continue;
    if (p.collection==="dnd5e.monsters" && (!bookAllowed("MM") || !bookAllowed("SRD 5.1"))) continue;
    try {
      const index=await p.getIndex({fields:sourceFields});
      for (const row of index) consider(row,`Compendium.${p.collection}.Actor.${row._id}`,p.collection);
    } catch (error) { console.warn(MODULE,p.collection,error); }
  }
  for(const doc of game.actors) if (doc.visible && !doc.isPolymorphed && !doc.flags?.dnd5e?.summon) consider(doc,doc.uuid);
  if (!candidates.length) {
    ui.notifications.warn(tr("No eligible 2014 creatures in accessible packs","В доступных сборниках нет подходящих существ 2014 года"));
    return;
  }
  const [picked]=await chooseMany(title,candidates,1);
  if (!picked) return;
  const doc=await fromUuid(picked.id);
  if (doc && eligibleForm(doc,limits)) return doc;
}

export function legacyShapeSettings(beastSpells) {
  const keep=["class","feats","bio","mental","languages","gearProf","tempHP"];
  if (beastSpells) keep.push("spells");
  return {preset:"wildshape",transformTokens:true,keep,merge:["saves","skills"],
    effects:["otherOrigin","origin","feat","spell","class","background"],other:[],
    minimumAC:"",tempFormula:"",spellLists:[]};
}
export function excessDamage(hp,amount) {
  return Math.max(0,amount-hp.value-(hp.temp??0));
}
function shapeLimits(actor,elemental) {
  return {...wildShape(level(actor,"druid"),pathOf(actor,"druid")==="moon"),elemental};
}
export async function shape(actor,item) {
  if (shapeOf(actor)) return revert(actor,0,true);
  if (actor.isPolymorphed || !enabled(item)) return;
  if (!game.user.isGM && !game.settings.get("dnd5e","allowPolymorphing")) {
    return ui.notifications.warn(tr("Enable transformations in the dnd5e settings or ask the GM to transform","Разрешите превращения в настройках dnd5e либо проведите превращение от лица мастера"));
  }
  const id=meta(item).id, elemental=id==="elemental-wild-shape";
  const limits=shapeLimits(actor,elemental);
  const uses=has(actor,"druid","archdruid")?0:elemental?2:1;
  const pool=has(actor,"druid","wild-shape");
  if (!pool || availableUses(pool)<uses) return ui.notifications.warn(tr("Not enough Wild Shape uses","Не хватает применений Дикого облика"));
  const doc=await chooseCreature(item.name+(elemental?"":tr(" · Beasts you have seen"," · Выберите знакомого зверя")),limits);
  if (!doc) return;
  const duration=limits.hours*3600;
  const ok=await form(item.name,`<p>${escape(doc.name)} · ${limits.hours} ${tr("h","ч")} · ${tr("Cost","Расход")} ${uses}</p>`,{modal:true});
  if (!ok || !enabled(item) || !actor.isOwner || actor.isPolymorphed || !eligibleForm(doc,shapeLimits(actor,elemental))
      || has(actor,"druid","wild-shape")!==pool || availableUses(pool)<uses) return;
  const Setting=game.settings.get("dnd5e","transformationSettings").constructor;
  const settings=new Setting(legacyShapeSettings(!!has(actor,"druid","beast-spells")));
  const mark={original:actor.uuid,source:doc.uuid,expires:game.time.worldTime+duration,elemental};
  const before=pool.system.uses.spent;
  if (uses) await pool.update({"system.uses.spent":before+uses});
  const state={mark,created:false,temp:actor.system.attributes.hp.temp??0};
  pending.set(actor,state);
  try {
    const result=await actor.transformInto(doc,settings,{renderSheet:true});
    if (actor.isToken && result?.actor?.isPolymorphed) {
      state.created=true;
      await result.actor.update({["flags."+MODULE+".wildShape"]:mark,"system.attributes.hp.temp":state.temp});
    }
    if (!state.created && Array.isArray(result)) state.created=result.some(t=>shapeOf(t.actor));
    if (state.created) await noteSpent(state.actor??result?.actor??actor,id==="wild-shape"?"action":"bonus");
  } finally {
    pending.delete(actor);
    if (!state.created && uses && pool.system.uses.spent===before+uses) await pool.update({"system.uses.spent":before});
  }
}
export async function revert(actor,excess=0,manual=false) {
  const mark=shapeOf(actor);
  if (!mark || !actor.isOwner) return;
  const original=fromUuidSync(mark.original);
  if (!original?.isOwner || (!actor.isToken && actor.flags.dnd5e.originalActor!==original.id)) return;
  // dnd5e restores the stored form, so preserve slot expenditure while healing in beast form.
  const slots=Object.fromEntries(Object.entries(actor.system.spells??{}).filter(([,s])=>s.max>0).map(([k,s])=>[k,s.value]));
  const result=await actor.revertOriginalForm();
  const base=result?.actor??result;
  if (!base?.isOwner || base.isPolymorphed) return;
  const updates={};
  for (const [k,v] of Object.entries(slots)) {
    const slot=base.system.spells?.[k];
    if (slot && slot.value>v) updates["system.spells."+k+".value"]=v;
  }
  if (Object.keys(updates).length) await base.update(updates);
  if (manual) await noteSpent(base,"bonus");
  if (excess>0) await base.applyDamage(excess,{ignore:true});
}
async function heal(actor) {
  const options=Object.entries(actor.system.spells??{}).filter(([k,s])=>/^(pact|spell[1-9])$/.test(k) && s.level && s.value>0);
  if (!options.length || actor.system.attributes.hp.value>=actor.system.attributes.hp.max) return;
  const pick=await form(actor.name,select("slot",tr("Healing","Лечение"),options.map(([k,s])=>[k,(k==="pact"?tr("Pact · ","Договор · "):"")+s.level+"d8"])),{modal:true});
  const key=pick?.get("slot"), slot=actor.system.spells[key];
  if (!options.some(([k])=>k===key) || !slot?.value || !shapeOf(actor) || !has(actor,"druid","combat-wild-shape")) return;
  const roll=await new Roll(slot.level+"d8").evaluate();
  const hp=actor.system.attributes.hp;
  await actor.update({["system.spells."+key+".value"]:slot.value-1,"system.attributes.hp.value":Math.min(hp.max,hp.value+roll.total)});
  await noteSpent(actor,"bonus");
  await roll.toMessage({speaker:ChatMessage.getSpeaker({actor}),flavor:tr("Combat Wild Shape","Боевой дикий облик")});
}

export function beastCasting(actor,item) {
  if (!shapeOf(actor) || item?.type!=="spell" || !legacyDocument(item)) return true;
  if (!has(actor,"druid","beast-spells") || item.system.sourceItem!=="class:druid") return false;
  const {properties,materials}=item.system;
  return !properties?.has("material") || (!!has(actor,"druid","archdruid") && !materials?.consumed && !(materials?.cost>0));
}

export function registerShapes(supported) {
  Hooks.on("dnd5e.preUseActivity",({actor,item,flags},usage)=>{
    if (!supported() || !actor?.isOwner || flags?.[MODULE]?.continuation) return;
    if (!beastCasting(actor,item)) {
      ui.notifications.warn(tr("This spell cannot be cast in Wild Shape","В Диком облике это заклинание недоступно"));
      return false;
    }
    if (!forms.has(meta(item)?.id) || !enabled(item) || usage.consume===false) return;
    void runOnce(actor.uuid+".wildShape",()=>shape(actor,actor.items.get(item.id)??item));
    return false;
  });
  Hooks.on("dnd5e.transformActorV2",(actor,doc,data)=>{
    const state=pending.get(actor);
    if (!state || doc.uuid!==state.mark.source) return;
    (data.flags[MODULE]??={}).wildShape=state.mark;
    data.system.attributes.hp.temp=actor.system.attributes.hp.temp??0;
  });
  Hooks.on("createActor",doc=>{
    const mark=shapeOf(doc);
    if (!mark) return;
    const source=fromUuidSync(mark.original);
    const state=source && pending.get(source);
    if (state?.mark.source===mark.source) { state.created=true;state.actor=doc; }
  });
  Hooks.on("dnd5e.preApplyDamage",(actor,amount,_changes,options)=>{
    if (shapeOf(actor) && amount>0) options[overflow]=excessDamage(actor.system.attributes.hp,amount);
  });
  Hooks.on("dnd5e.applyDamage",(actor,amount,options)=>{
    if (supported() && shapeOf(actor) && actor.isOwner && amount>0 && actor.system.attributes.hp.value===0) {
      void runOnce(actor.uuid+".wildShape",()=>revert(actor,options[overflow]??0));
    }
  });
  Hooks.on("createActiveEffect",(effect,_options,user)=>{
    const actor=effect.parent;
    if (supported() && user===game.user.id && actor?.isOwner && shapeOf(actor) && actor.system.attributes.hp.value>0
        && !effect.disabled && ["unconscious","dead"].some(s=>effect.statuses?.has(s))) {
      void runOnce(actor.uuid+".wildShape",()=>revert(actor));
    }
  });
  Hooks.on("updateWorldTime",()=>{
    if (!supported() || !game.user.isActiveGM) return;
    const actors=new Set([...game.actors,...(globalThis.canvas?.scene?.tokens??[]).map(t=>t.actor)]);
    for (const actor of actors) if (actor?.isOwner && shapeOf(actor)?.expires<=game.time.worldTime) {
      void runOnce(actor.uuid+".wildShape",()=>revert(actor));
    }
  });
  Hooks.on("renderCharacterActorSheet",({actor},html)=>{
    const state=shapeOf(actor);
    if (!state || !supported() || !actor.isOwner || html.querySelector("[data-dla-shape]")) return;
    const actions=[[tr("Revert","Вернуть облик"),()=>revert(actor,0,true)]];
    if (has(actor,"druid","combat-wild-shape")) actions.push([tr("Heal · slot","Лечение за ячейку"),()=>heal(actor)]);
    for (const [name,fn] of actions) {
      const button=html.ownerDocument.createElement("button");
      button.type="button";button.dataset.dlaShape="true";button.textContent=name;
      button.addEventListener("click",()=>void runOnce(actor.uuid+".wildShape",fn));
      (html.querySelector(".sheet-header")??html).append(button);
    }
  });
}
