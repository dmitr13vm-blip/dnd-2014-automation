import { registerDefenses } from "./defenses.mjs";
import { registerShapes } from "./shapes.mjs";
import { companionMenu, companionFeatures, registerSummons } from "./summons.mjs";
import { registerInfusions, infusionMenu } from "./infusions.mjs";
import { registerWizard, wizardChoices } from "./wizard.mjs";
import { catalogue } from "../generated/classes.mjs";
import { optionAllowed, sourceAllowed } from "../sources.mjs";
import { form, escape, select, runOnce } from "../paladin/foundry.mjs";
import { openNativeSubclass } from "../paladin/starting-options.mjs";
import { MODULE, tr, cls, level, meta, has, pathOf, copy, primary } from "./shared.mjs";
import { grantKit } from "./equipment.mjs";
import { chooseMany, syncSpells, registerSpellFollowups } from "./spells.mjs";
import { registerResources } from "./resources.mjs";

const ownedClasses=actor=>(actor.itemTypes.class??[]).filter(i=>cls(actor,meta(i)?.key)===i);
const availableKit=(actor,item)=>primary(actor,item) && !item.getFlag(MODULE,"kit");
export function optionalChoices(actor,item,all=false) {
  const {key}=meta(item);
  const offered=item.getFlag(MODULE,"offered")??[];
  return Object.entries(catalogue[key].optional).filter(([id,o])=>
    o.level<=level(actor,key) && (!o.path || o.path===pathOf(actor,key)) && optionAllowed(key,id)
    && (all || !offered.includes(id)) && !has(actor,key,id));
}
async function offer(actor,item,all=false) {
  const {key}=meta(item);
  const possible=optionalChoices(actor,item,all);
  if (!possible.length) return;
  const docs=(await Promise.all(possible.map(([,opt])=>fromUuid(opt.uuid)))).filter(d=>d && sourceAllowed(d));
  if (!docs.length) return;
  const rows=docs.map(d=>{
    const replaced=meta(d).replaces.map(id=>has(actor,key,id)?.name).filter(Boolean);
    return `<label style="display:block"><input type="checkbox" name="add" value="${meta(d).id}"> <b>${escape(d.name)}</b>${replaced.length?" ↔ "+escape(replaced.join(", ")):""}</label>${d.system.description.value}`;
  });
  const result=await form(item.name+" · TCE",`<div style="max-height:55vh;overflow:auto">${rows.join("")}</div>`,{modal:true});
  if (!result || !cls(actor,key)) return;
  const data=docs.filter(d=>result.getAll("add").includes(meta(d).id) && sourceAllowed(d) && !has(actor,key,meta(d).id)).map(copy);
  if (data.length) await actor.createEmbeddedDocuments("Item",data);
  await item.setFlag(MODULE,"offered",[...new Set([...(item.getFlag(MODULE,"offered")??[]),...docs.map(d=>meta(d).id)])]);
}
const rowsFor=(en,ru)=>en.split(",").map((id,i)=>({id,name:tr(id,ru.split(",")[i])}));
const enemies=rowsFor("Aberrations,Beasts,Celestials,Constructs,Dragons,Elementals,Fey,Fiends,Giants,Monstrosities,Oozes,Plants,Undead,Two humanoid races",
  "Аберрации,Звери,Небожители,Конструкты,Драконы,Элементали,Феи,Исчадия,Великаны,Монстры,Слизи,Растения,Нежить,Две расы гуманоидов");
const lands=rowsFor("Arctic,Coast,Desert,Forest,Grassland,Mountain,Swamp,Underdark",
  "Арктика,Побережье,Пустыня,Лес,Равнина,Горы,Болото,Подземье");
function languages(actor) {
  return ["standard","exotic"].flatMap(k=>Object.entries(CONFIG.DND5E.languages[k]?.children??{}))
    .filter(([id])=>!actor.system.traits.languages.value.has(id)).map(([id,label])=>({id,name:label.label??label}));
}
async function rangerChoices(actor,all=false) {
  const deft=has(actor,"ranger","deft-explorer");
  if (deft && (all || !deft.getFlag(MODULE,"canny"))) {
    const current=deft.getFlag(MODULE,"canny");
    const skills=Object.entries(actor.system.skills).filter(([id,s])=>s.value===1 || id===current?.skill)
      .map(([id])=>({id,name:CONFIG.DND5E.skills[id].label}));
    const [skill]=await chooseMany(deft.name,skills,1);
    if (skill) {
      const known=await chooseMany(tr("Languages","Языки"),languages(actor),2);
      if (known.length===2) await deft.setFlag(MODULE,"canny",{skill:skill.id,languages:known.map(l=>l.id)});
    }
  }
  for(const [id,rows,levels] of [["favored-enemy",enemies,[1,6,14]],["natural-explorer",lands,[1,6,10]]]) {
    const source=has(actor,"ranger",id);
    if (!source) continue;
    const picked=source.getFlag(MODULE,"favored")??[];
    const n=levels.filter(l=>level(actor,"ranger")>=l).length;
    if (picked.length>=n && !all) continue;
    const available=rows.filter(r=>!picked.some(p=>p.id===r.id) || r.id==="Two humanoid races");
    const html=picked.map(p=>escape(p.name)).join(", ");
    const answer=await form(source.name,`<p>${html}</p>`+(picked.length<n?
      select("choice",source.name,available.map(r=>[r.id,r.name]))+(id==="favored-enemy"?
        `<label>${tr("Humanoid races, if applicable","Расы гуманоидов при выборе этого варианта")}<input type="text" name="races"></label>`+
        select("language",tr("Language if applicable","Язык, если применимо"),[["","—"],...languages(actor).map(l=>[l.id,l.name])]):""):""),{modal:true});
    const row=available.find(r=>r.id===answer?.get("choice"));
    if (!row || picked.length>=n) continue;
    const name=row.id==="Two humanoid races" ? answer.get("races")?.trim() : row.name;
    if (name) {
      await source.setFlag(MODULE,"favored",[...picked,{id:row.id,name,language:answer.get("language")}]);
      if (picked.length+1<n) return rangerChoices(actor);
    }
  }
}
async function development(actor,item,manual) {
  const {key}=meta(item);
  const n=level(actor,key);
  const operations=[];
  if (key==="artificer" && (has(actor,key,"infuse-item") || actor.items.some(i=>i.flags?.[MODULE]?.infusion))) {
    operations.push(["infusions",tr("Manage infusions","Управление инфузиями")]);
  }
  if (companionFeatures(actor,key).length) operations.push(["companion",tr("Companions","Спутники")]);
  if (availableKit(actor,item)) operations.push(["gear",tr("Starting equipment","Стартовое снаряжение")]);
  if (optionalChoices(actor,item,true).length) operations.push(["options",tr("Optional features","Опциональные умения")+" · TCE"]);
  if (key==="ranger") operations.push(["ranger",tr("Favored enemy, terrain and skills","Враг, местность и навыки")]);
  if (!["fighter","rogue"].includes(key) || ["arcane-archer","eldritch-knight","arcane-trickster"].includes(pathOf(actor,key))) {
    operations.push(["spells",tr("Learn or restore spells","Выбрать или восстановить заклинания")]);
  }
  if (key==="wizard" && actor.flags[MODULE]?.songUntil) operations.push(["end",tr("End Bladesong","Завершить песнь клинка")]);
  operations.push(["view",tr("Class advancement","Таблица развития")]);
  const action=manual?(await form(item.name,select("action",tr("Development","Развитие"),operations),{modal:true}))?.get("action"):"auto";
  if (!action) return;
  if (action==="infusions") return infusionMenu(actor);
  if (action==="companion") return companionMenu(actor,key);
  if (action==="view") return item.sheet.render(true);
  if (action==="end") return actor.unsetFlag(MODULE,"songUntil");
  if (action==="gear" || (!manual && !item.getFlag(MODULE,"progress") && !actor.itemTypes.weapon?.some(i=>i.system.identifier!=="unarmed-strike"))) {
    await grantKit(actor,item);
  }
  if (!manual || action==="options") await offer(actor,item,manual);
  if (key==="ranger" && (!manual || ["options","ranger"].includes(action))) await rangerChoices(actor,action==="ranger");
  if (!manual || ["spells","options"].includes(action)) {
    await syncSpells(actor,item);
    if (key==="wizard" && n>=18) await wizardChoices(actor);
  }
  if (!manual && level(actor,key)===n && actor.items.has(item.id)) await item.setFlag(MODULE,"progress",n);
}
export function registerClasses(supported) {
  registerDefenses(supported);
  registerInfusions(supported);
  registerSummons(supported);
  registerWizard(supported);
  registerSpellFollowups(supported);
  Hooks.on("renderSubclassFlow",(flow,html)=>{
    const key=meta(flow.advancement?.item)?.key;
    if (supported() && catalogue[key]) void openNativeSubclass(flow,html,flow.advancement.id,tr("Subclass","Подкласс"),
      async()=>(await game.packs.get(MODULE+"."+key+"-2014").getDocuments()).filter(d=>d.type==="subclass"));
  });
  Hooks.on("dnd5e.advancementManagerComplete",({actor})=>{
    if (!supported() || !actor?.isOwner || actor.type!=="character") return;
    void runOnce(actor.uuid+".development",async()=>{
      for (const item of ownedClasses(actor)) {
        const last=item.getFlag(MODULE,"progress")??0;
        if (last<item.system.levels) await development(actor,item,false);
        else if (last>item.system.levels) await item.setFlag(MODULE,"progress",item.system.levels);
      }
    });
  });
  Hooks.on("renderCharacterActorSheet",({actor},html)=>{
    if (!supported() || !actor?.isOwner || !html?.querySelector || html.querySelector("[data-dla-class]")) return;
    for (const item of ownedClasses(actor)) {
      const button=html.ownerDocument.createElement("button");
      button.type="button";
      button.dataset.dlaClass=item.id;
      button.textContent=tr("Development","Развитие")+" · "+item.name;
      button.addEventListener("click",()=>void runOnce(actor.uuid+".development",()=>development(actor,item,true)));
      (html.querySelector(".sheet-header")??html).append(button);
    }
  });
  registerShapes(supported);
  registerResources(supported);
}
