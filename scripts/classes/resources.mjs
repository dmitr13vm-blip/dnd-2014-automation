import { availableUses, escape, form, select, runOnce } from "../paladin/foundry.mjs";
import { meta, MODULE, level, has, pathOf, enabled, tr } from "./shared.mjs";
import { canSing, singing } from "./passives.mjs";
import { slotCosts, wildShape } from "./profiles.mjs";

const missing=()=>ui.notifications.warn(tr("No eligible resource available","Нет доступного ресурса"));
const slots=actor=>Object.entries(actor.system.spells??{}).filter(([key,s])=>
  (key==="pact" || /^spell[1-9]$/.test(key)) && s.level>0);
const change=(item,amount)=>({_id:item.id,"system.uses.spent":Math.max(0,(item.system.uses.spent??0)+amount)});
const slotField=key=>"system.spells."+key+".value";
const slotName=(key,s)=>(key==="pact"?tr("Pact","Договор"):tr("Level","Круг"))+" "+s.level;
export function conversions(actor,item) {
  const available=availableUses(item);
  const spent=item.system.uses.spent??0;
  const choices=[];
  for (const [key,s] of slots(actor)) {
    if (s.value>0 && s.level<=spent) choices.push({key,id:"take-"+key,value:s.value-1,cost:-s.level,
      label:slotName(key,s)+" → +"+s.level+" "+tr("points","ед.")});
  }
  for (let n=1;n<=5;n++) if (slotCosts[n]<=available) {
    const key="spell"+n;
    choices.push({key,id:"give-"+n,value:(actor.system.spells[key]?.value??0)+1,cost:slotCosts[n],
      label:slotCosts[n]+" "+tr("points → slot","ед. → ячейка")+" "+n});
  }
  return choices;
}
async function convert(item) {
  const actor=item.actor;
  const rows=conversions(actor,item);
  if (!rows.length) return missing();
  const response=await form(item.name,select("mode",tr("Conversion","Преобразование"),rows.map(r=>[r.id,r.label])),{modal:true});
  if (!response) return;
  const row=conversions(actor,item).find(r=>r.id===response.get("mode"));
  if (!row || !enabled(item)) return missing();
  const update={[slotField(row.key)]:row.value};
  if (row.cost>0) update[`flags.${MODULE}.extraSlots.${row.key}`]=(actor.flags[MODULE]?.extraSlots?.[row.key]??0)+1;
  await actor.performBulkUpdate({actor:update,item:[change(item,row.cost)]});
}
export function recoveryPlan(actor,picks,budget,single=false) {
  let total=0,n=0;
  const update={};
  for (const [key,s] of slots(actor)) {
    const qty=Number(picks.get(key)??0);
    if (!qty) continue;
    if (!Number.isInteger(qty) || qty<0 || qty+s.value>s.max || (!single && (key==="pact" || s.level>=6))) return;
    total+=qty*s.level;
    n+=qty;
    update[slotField(key)]=s.value+qty;
  }
  if (total && total<=budget && (!single || n===1)) return update;
}
async function recover(item) {
  const actor=item.actor;
  const {key,id}=meta(item);
  const single=id==="harness-divine-power";
  const pool=single ? has(actor,key,"channel-divinity") : null;
  const budget=Math.ceil((single?actor.system.attributes.prof:level(actor,key))/2);
  if (!availableUses(item) || (single && !availableUses(pool))) return missing();
  const rows=slots(actor).filter(([k,s])=>s.value<s.max && s.level<=budget && (single || (k!=="pact" && s.level<=5)));
  if (!rows.length) return missing();
  const response=await form(item.name,`<p>${single?tr("One slot up to level","Одна ячейка до круга"):tr("Combined levels up to","Сумма кругов до")} ${budget}</p>`+
    rows.map(([k,s])=>select(k,slotName(k,s),Array.from({length:1+Math.min(s.max-s.value,single?1:Math.floor(budget/s.level))},(_,i)=>[i,i]))).join(""),{modal:true});
  if (!response) return;
  const actorUpdate=recoveryPlan(actor,response,budget,single);
  if (!actorUpdate || !enabled(item) || !availableUses(item) || (single && (!enabled(pool) || !availableUses(pool)))) return missing();
  await actor.performBulkUpdate({actor:actorUpdate,item:[change(item,1),...(pool?[change(pool,1)]:[])]});
}
export async function classRest(actor,longRest) {
  const updates=[],data={};
  const signature=has(actor,"wizard","signature-spells");
  if (signature?.getFlag(MODULE,"spent")?.length) updates.push({_id:signature.id,["flags."+MODULE+".-=spent"]:null});
  if (!longRest) {
    const inspire=has(actor,"bard","bardic-inspiration");
    if (inspire?.system.uses?.spent && has(actor,"bard","font-of-inspiration")) updates.push(change(inspire,-Infinity));
    const font=has(actor,"sorcerer","font-of-magic");
    if (font?.system.uses?.spent && has(actor,"sorcerer","sorcerous-restoration")) updates.push(change(font,-4));
  } else if (actor.flags[MODULE]?.extraSlots) {
    data["flags."+MODULE+".-=extraSlots"]=null;
    for (const [key,n] of Object.entries(actor.flags[MODULE].extraSlots)) {
      const slot=actor.system.spells[key];
      if (slot && slot.value>slot.max-n) data[slotField(key)]=Math.max(0,slot.max-n);
    }
  }
  if (actor.flags[MODULE]?.songUntil) data["flags."+MODULE+".-=songUntil"]=null;
  if (updates.length || Object.keys(data).length) await actor.performBulkUpdate({actor:data,item:updates});
}
export function registerResources(supported) {
  Hooks.on("dnd5e.prepareSpellSlots",(spells,actor,progression)=>{
    const extra=actor?.flags?.[MODULE]?.extraSlots;
    if (!extra || !supported()) return;
    CONFIG.DND5E.spellcasting.spell.prepareSlots(spells,actor,progression);
    for (const [k,v] of Object.entries(extra)) if (spells[k] && Number.isInteger(v) && v>0) spells[k].max+=v;
    return false;
  });
  Hooks.on("dnd5e.restCompleted",(actor,result)=>{
    if (supported() && actor?.isOwner && actor.type==="character") void runOnce(actor.uuid+".classRest",()=>classRest(actor,result.longRest));
  });
  Hooks.on("dnd5e.preUseActivity",(activity,usage)=>{
    const {item,actor}=activity;
    const info=meta(item);
    if (!info || !supported() || !actor?.isOwner) return;
    if (!enabled(item)) {
      ui.notifications.warn(tr("Class feature unavailable","Классовая особенность недоступна"));
      return false;
    }
    const {id,key}=info;
    if (id==="bladesong" && !canSing(actor)) {
      ui.notifications.warn(tr("Check armor, shield and conditions","Проверьте доспехи, щит и состояния"));
      return false;
    }
    if (usage.consume===false) return;
    if (["font-of-magic","arcane-recovery","natural-recovery","harness-divine-power"].includes(id)) {
      void runOnce(actor.uuid+".conversion",()=>id==="font-of-magic"?convert(item):recover(item));
      return false;
    }
    if (key==="druid" && (id==="wild-shape" || activity.consumption?.targets?.some(t=>t.target==="feat:wild-shape" || meta(actor.items.get(t.target))?.id==="wild-shape"))) {
      const shape=wildShape(level(actor,key),pathOf(actor,key)==="moon");
      if (shape.unlimited && has(actor,key,"archdruid") && usage.consume) usage.consume.resources=[];
      if (["wild-shape","combat-wild-shape"].includes(id)) {
        const restrictions=[!shape.swim && tr("no swimming","без плавания"),!shape.fly && tr("no flight","без полёта")].filter(Boolean);
        ui.notifications.info([escape(item.name),tr("CR","ПО")+" ≤ "+shape.cr,shape.hours+tr(" h"," ч"),...restrictions].join(" · "));
      }
    }
  });
  Hooks.on("dnd5e.postUseActivity",(activity,usage)=>{
    const {actor,item}=activity;
    if (!supported() || !actor?.isOwner || !meta(item) || !enabled(item) || usage.consume===false) return;
    if (meta(item).id==="eldritch-master" && actor.system.spells.pact?.max) {
      void actor.update({"system.spells.pact.value":actor.system.spells.pact.max});
    }
    if (meta(item).id==="bladesong") void actor.setFlag(MODULE,"songUntil",game.time.worldTime+60);
  });
  Hooks.on("dnd5e.preRollConcentrationV2",process=>{
    const actor=process.subject;
    if (supported() && actor && singing(actor) && has(actor,"wizard","bladesong")) {
      for (const roll of process.rolls??[]) roll.parts.push("max(1,@abilities.int.mod)");
    }
  });
  Hooks.on("updateWorldTime",()=>{
    if (!supported() || !game.user.isActiveGM) return;
    for (const actor of game.actors) {
      const until=actor.flags?.[MODULE]?.songUntil;
      if (until && until<=game.time.worldTime) void actor.unsetFlag(MODULE,"songUntil");
    }
  });
}
