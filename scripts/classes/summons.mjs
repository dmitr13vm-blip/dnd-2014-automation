import { content } from "../generated/content.mjs";
import { availableUses, escape, form, select, runOnce } from "../paladin/foundry.mjs";
import { noteSpent } from "../paladin/turn-actions.mjs";
import { MODULE, enabled, features, has, level, meta, tr } from "./shared.mjs";
import { chooseCreature } from "./shapes.mjs";
import { companions, templates, companionStats } from "./companions.mjs";
import { activeInfusions } from "./infusions.mjs";

const aid="DlaSummon2014001";
const elements=["acid","cold","fire","lightning","poison"];
const ability=key=>key==="artificer"?"int":"wis";
const warn=()=>ui.notifications.warn(tr("Check resource, permissions and active scene","Проверьте ресурс, разрешения и активную сцену"));
const flag=token=>token.flags?.[MODULE]?.companion;
export const companionFeatures=(actor,key)=>features(actor,key).filter(i=>companions[meta(i).id]?.key===key &&
  (meta(i).id!=="homunculus-servant" || activeInfusions(actor).some(b=>b.feature===i)));
export function belongsTo(token,item) {
  return !token.actorLink && flag(token)?.owner===item.actor.uuid && flag(token)?.feature===item.id
    && token.actor?.flags?.dnd5e?.summon?.origin===item.uuid;
}
const current=item=>Array.from(canvas.scene.tokens).filter(t=>belongsTo(t,item));
const max=item=>meta(item).id==="eldritch-cannon" && level(item.actor,"artificer")>=15?2:1;
const ready=item=>item.actor.isOwner && enabled(item) && companionFeatures(item.actor,meta(item).key).includes(item);
function costs(item) {
  const {actor}=item;
  const {payment}=companions[meta(item).id];
  if (!payment || (payment==="shape" && has(actor,"druid","archdruid"))) return [["free","—"]];
  const pool=payment==="shape"?has(actor,"druid","wild-shape"):item;
  if (availableUses(pool)>0) return [[pool.id,pool.name+" · 1"]];
  if (payment==="shape") return [];
  return Object.entries(actor.system.spells??{}).filter(([k,s])=>/^(pact|spell[1-9])$/.test(k) && s.value>0)
    .map(([k,s])=>[k,(k==="pact"?tr("Pact","Договор"):tr("Slot","Ячейка"))+" · "+s.level]);
}
async function charge(item,key) {
  if (!costs(item).some(([k])=>k===key)) throw new Error(tr("Resource changed","Ресурс изменился"));
  const actor=item.actor;
  if (key==="free") return;
  const pool=actor.items.get(key);
  if (pool) return pool.update({"system.uses.spent":pool.system.uses.spent+1});
  await actor.update({["system.spells."+key+".value"]:actor.system.spells[key].value-1});
}
function summonActivity(item,id,uuid) {
  const data=item.toObject();
  data.system.activities={[aid]:{_id:aid,type:"summon",summon:{mode:"direct",prompt:true},
    profiles:[{_id:aid,count:"1",uuid}],match:{proficiency:!!templates[id],ability:ability(meta(item).key),disposition:true}}};
  const temp=new CONFIG.Item.documentClass(data,{parent:item.actor});
  temp.prepareFinalAttributes();
  return temp.system.activities.get(aid);
}
const part=(formula,type)=>({custom:{enabled:true,formula},types:[type]});
export function statChanges(item,doc,mark,refresh=false) {
  const {actor}=item,{id,element}=mark,{key}=meta(item);
  if (id==="familiar") return {actor:{"system.details.type.value":"fey"},item:[]};
  const pb=actor.system.attributes.prof,mod=actor.system.abilities[ability(key)].mod;
  const stats=companionStats(id,level(actor,key),pb,mod,mark.base);
  const old=doc.system.attributes.hp;
  const value=refresh?Math.max(0,Math.min(stats.hp,stats.hp-old.max+old.value)):stats.hp;
  const updates={"system.attributes.hp.max":stats.hp,"system.attributes.hp.value":refresh && !old.value?0:value,
    "system.attributes.ac.override":stats.ac};
  if (id==="beast") {
    const saved=mark.base.bonuses??={};
    const add=(path,bonus)=>{
      const value=saved[path]??=bonus||"0";
      updates[path]=value+" + "+pb;
    };
    for (const [k,s] of Object.entries(doc.system.skills??{})) if (s.value>=1) add("system.skills."+k+".roll.bonus",s.roll?.bonus);
    for (const [k,s] of Object.entries(doc.system.abilities??{})) if (s.proficient) add("system.abilities."+k+".save.roll.bonus",s.save?.roll?.bonus);
  }
  if (stats.size) updates["system.traits.size"]=mark.tiny?"tiny":stats.size;
  if (id==="drake") {
    updates["system.traits.di.value"]=[element];
    updates["system.attributes.movement.speeds.fly"]=stats.speed.fly??0;
  }
  const changes=[];
  for (const move of doc.items) {
    const changed={_id:move.id};
    for (const a of move.system.activities??[]) {
      const field="system.activities."+a.id+".";
      const moveId=move.system.identifier;
      if (id==="beast") {
        if (a.type==="attack") {
          // dnd5e prepends a derived base part. Persisting it would roll the bite twice.
          const prior=mark.base.moves[move.id+"-"+a.id]??={attack:a.attack.bonus||"0",
            damage:a.damage.parts.filter(p=>!p.base).map(p=>p.toObject()),
            type:a.damage.parts[0]?.types?.values().next().value??move.system.damage?.base?.types?.values().next().value};
          changed[field+"attack.bonus"]=prior.attack+" + "+pb;
          if (prior.type) changed[field+"damage.parts"]=[...prior.damage,part(String(pb),prior.type)];
        }
        continue;
      }
      if (a.type==="attack") changed[field+"attack.bonus"]=String(stats.attack);
      if (a.type==="save") changed[field+"save.dc.formula"]=String(stats.dc);
      if (moveId==="protector") changed[field+"healing.custom.formula"]="1d8 + "+mod;
      if (["flame","ballista"].includes(id)) changed[field+"damage.parts"]=[part(stats.cannonDice+"d8",id==="flame"?"fire":"force")];
      if (id==="drake") {
        if (moveId==="infused-strikes") changed[field+"damage.parts"]=[part("1d6",element)];
        else changed[field+"damage.parts"]=[part("1d6 + @prof","piercing"),...(stats.bonusDice?[part(stats.bonusDice+"d6",element)]:[])];
      }
    }
    if (Object.keys(changed).length>1) changes.push(changed);
  }
  return {actor:updates,item:changes};
}
async function refresh(item,token) {
  if (!ready(item) || !belongsTo(token,item) || !token.actor.isOwner) return warn();
  const mark=flag(token),doc=token.actor;
  const changes=statChanges(item,doc,mark,true);
  const match=doc.effects.find(e=>e.system.changes?.some(c=>c.key==="system.attributes.prof" && c.type==="override"));
  if (match && templates[mark.id]) {
    const list=match.toObject().system.changes;
    for (const c of list) if (c.key==="system.attributes.prof") c.value=item.actor.system.attributes.prof;
    changes.operations=[{action:"update",documentName:"ActiveEffect",parent:doc,updates:[{_id:match.id,"system.changes":list}]}];
  }
  await doc.performBulkUpdate(changes);
  if (mark.id==="drake") {
    const size=changes.actor["system.traits.size"]==="lg"?2:1;
    await token.update({width:size,height:size});
  }
}
async function place(item,scene) {
  const {id:feature,key}=meta(item),{actor}=item;
  const {profiles,duration}=companions[feature];
  const options=costs(item);
  if (!options.length) return warn();
  const labels=profiles.map(id=>[id,templates[id]?tr(templates[id].name,templates[id].ru):
    id==="beast"?tr("Beast","Зверь"):tr("Familiar","Фамильяр")]);
  const result=await form(item.name,select("profile",tr("Form","Форма"),labels)+
    (feature==="drake-companion"?select("element",tr("Element","Стихия"),elements.map(e=>[e,CONFIG.DND5E.damageTypes[e].label])):"")+
    (feature==="eldritch-cannon"?select("size",tr("Size","Размер"),[["sm",tr("Small","Маленький")],["tiny",tr("Tiny","Крошечный")]]):"")+
    select("cost",tr("Cost","Расход"),options),{modal:true});
  const id=result?.get("profile"),cost=result?.get("cost"),element=result?.get("element");
  if (!profiles.includes(id) || (id==="drake" && !elements.includes(element))) return;
  let uuid;
  if (templates[id]) {
    const entry=Object.entries(content["companions-2014"]).find(([,e])=>e.key==="npc:companion-"+id);
    uuid="Compendium."+MODULE+".companions-2014.Actor."+entry[0];
  } else {
    const doc=await chooseCreature(item.name,{medium:true,cr:0.25,fly:true,swim:true,familiar:id==="familiar"});
    if (!doc) return;
    uuid=doc.uuid;
  }
  const canPlace=()=>ready(item) && canvas.scene===scene && current(item).length<max(item) && costs(item).some(([k])=>k===cost);
  const activity=summonActivity(item,id,uuid);
  if (!activity.canSummon || !canPlace()) return warn();
  const ttl=duration??(id==="familiar"?Math.floor(level(actor,key)/2)*3600:0);
  const mark={owner:actor.uuid,feature:item.id,id,element,tiny:result.get("size")==="tiny",expires:ttl?game.time.worldTime+ttl:null};
  const hook=Hooks.on("dnd5e.preSummonToken",(source,_profile,{actor:doc,actorUpdates,tokenUpdates})=>{
    if (source!==activity) return;
    if (!canPlace() || doc.prototypeToken.actorLink) {warn();return false;}
    if (id==="beast") mark.base={ac:doc.system.attributes.ac.value,hp:doc.system.attributes.hp.max,moves:{}};
    const changes=statChanges(item,doc,mark);
    Object.assign(actorUpdates,changes.actor);
    actorUpdates.items.push(...changes.item);
    tokenUpdates["flags."+MODULE+".companion"]=mark;
    actorUpdates["flags."+MODULE+".summonedBy"]=mark;
    if (mark.tiny) tokenUpdates.width=tokenUpdates.height=0.5;
    if (changes.actor["system.traits.size"]==="lg") tokenUpdates.width=tokenUpdates.height=2;
  });
  let created;
  try { created=await activity.placeSummons({profile:aid}); }
  finally {Hooks.off("dnd5e.preSummonToken",hook);}
  if (!created?.length) return;
  try { await charge(item,cost); }
  catch (error) {
    for (const token of created) if (belongsTo(token,item)) await token.delete();
    throw error;
  }
  if (["drake-companion","eldritch-cannon","wild-companion","summon-wildfire-spirit"].includes(feature)) await noteSpent(actor,"action");
  if (id==="wildfire") await item.system.activities.getByType("save")[0]?.use({consume:false});
}
export async function companionMenu(actor,key,provided) {
  const scene=globalThis.canvas?.scene;
  if (!scene) return warn();
  const choices=companionFeatures(actor,key);
  const selected=provided || (choices.length===1 ? choices[0] : null);
  const pick=selected?.id??(await form(actor.name,select("feature",tr("Companion","Спутник"),choices.map(i=>[i.id,i.name])),{modal:true}))?.get("feature");
  const item=choices.find(i=>i.id===pick);
  if (!item || !ready(item)) return;
  const tokens=current(item);
  if (!tokens.length) return place(item,scene);
  const actions=tokens.flatMap(t=>[["open."+t.id,t.name+" · "+tr("Sheet","Лист")],
    ["refresh."+t.id,t.name+" · "+tr("Recalculate","Пересчитать")],["end."+t.id,t.name+" · "+tr("Dismiss","Отозвать")]]);
  if (tokens.length<max(item)) actions.push(["add",tr("Place another","Разместить ещё одного")]);
  const status=tokens.map(t=>{
    const end=flag(t).expires;
    return escape(t.name)+(end? " · "+Math.max(0,Math.ceil((end-game.time.worldTime)/60))+tr(" min"," мин"):"");
  });
  const result=await form(item.name,"<p>"+status.join("<br>")+"</p>"+select("op",tr("Action","Действие"),actions),{modal:true});
  if (!result || scene!==canvas.scene) return;
  const [op,id]=result.get("op").split(".");
  if (op==="add") return place(item,scene);
  const token=scene.tokens.get(id);
  if (!token || !belongsTo(token,item)) return;
  if (op==="open") return token.actor.sheet.render(true);
  if (op==="refresh") return refresh(item,token);
  if (op==="end" && await form(item.name,"<p>"+tr("Remove token from scene? ","Убрать токен со сцены? ")+escape(token.name)+"</p>",{modal:true})
    && belongsTo(token,item) && token.isOwner) return token.delete();
}
export function registerSummons(supported) {
  Hooks.on("dnd5e.preUseActivity",({actor,item,type},usage)=>{
    if (!supported()) return;
    const origin=actor?.flags?.[MODULE]?.summonedBy;
    if (origin && actor.flags.dnd5e?.summon?.origin===origin.owner+".Item."+origin.feature) {
      if (origin.id==="familiar" && type==="attack") {
        ui.notifications.warn(tr("A Wild Companion familiar cannot attack","Фамильяр Дикого спутника не может атаковать"));
        return false;
      }
      const owner=fromUuidSync(origin.owner);
      const feature=owner?.items?.get(origin.feature);
      if ((origin.expires && origin.expires<=game.time.worldTime) ||
          (owner?.isOwner && (!feature || !companionFeatures(owner,meta(feature)?.key).includes(feature)))) {
        ui.notifications.warn(tr("Companion inactive or expired","Спутник недоступен или срок призыва истёк"));
        return false;
      }
    }
    const info=meta(item);
    if (!actor?.isOwner || !companions[info?.id] || usage.consume===false || !enabled(item)) return;
    void runOnce(actor.uuid+".development",()=>companionMenu(actor,info.key,actor.items.get(item.id)));
    return false;
  });
}
