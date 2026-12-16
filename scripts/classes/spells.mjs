import { traditions } from "./spell-access.mjs";
import { content } from "../generated/content.mjs";
import { catalogue, lists, srd } from "../generated/classes.mjs";
import { originSpells, optionAllowed, sourceAllowed, bookAllowed, legacyDocument, revisedPack } from "../sources.mjs";
import { escape, form, select } from "../paladin/foundry.mjs";
import { classes, spellLimits, prepared, third, maxSpellLevel } from "./profiles.mjs";
import { MODULE, tr, copy, meta, features, has, pathOf, cls } from "./shared.mjs";

const srdIds = new Map(Object.entries(srd).map(([id,ref])=>[ref,id]));
export function spellKey(item) {
  const uuid=item._stats?.compendiumSource??item.uuid;
  const ref=uuid?.startsWith("Compendium.dnd5e.spells.") && uuid.split(".").at(-1);
  return srdIds.get(ref)??item.system.identifier;
}
const marker = item => item.flags?.[MODULE]?.classSpell;
const names = (str="") => str.split(" ");
export function membership(id,key,path,allowExtra) {
  if (key==="wizard" && traditions[path]?.has(id)) return "tradition";
  const [normal,extra] = lists[id] ?? [];
  const caster = third.includes(path) ? "wizard" : key;
  if (names(normal).includes(caster) || path==="divine-soul" && names(normal).includes("cleric")) return "base";
  if (allowExtra && caster===key && names(extra).includes(key)) return "extra";
}
// Use only the system's SRD 5.1 and this module's published 2014 records.
// A matching name or identifier on a world item is not proof of its origin.
const officialPacks=["dnd5e.spells",MODULE+".paladin-spells-2014",MODULE+".class-spells-2014"];
function officialId(row,pack) {
  if (row?.type!=="spell" || !legacyDocument(row) || !sourceAllowed(row)) return;
  const ref=row._id??row.id;
  if (pack==="dnd5e.spells") {
    if (bookAllowed("PHB") && bookAllowed("SRD 5.1")) return srdIds.get(ref);
    return;
  }
  if (!officialPacks.includes(pack)) return;
  const record=content[pack.slice(MODULE.length+1)]?.[ref];
  if (record?.key==="spell:"+row.system.identifier && record.source.book===row.system.source.book &&
      bookAllowed(record.source.book)) return row.system.identifier;
}
export async function indexSpells() {
  const entries = new Map();
  const packs = Array.from(game.packs).filter(p=>p.documentName==="Item" && p.visible!==false
    && officialPacks.includes(p.collection) && !revisedPack(p));
  packs.sort((a,b)=>officialPacks.indexOf(a.collection)-officialPacks.indexOf(b.collection));
  for (const p of packs) {
    try {
      const index=await p.getIndex({fields:["system.source","system.identifier","system.level","system.school"]});
      for (const row of index) {
        const id=officialId(row,p.collection);
        if (!id || entries.has(id) || !Number.isInteger(row.system.level)) continue;
        entries.set(id,{id,pack:p.collection,uuid:`Compendium.${p.collection}.Item.${row._id}`,
          name:row.name,level:row.system.level,school:row.system.school});
      }
    } catch (error) { console.warn(MODULE,p.collection,error); }
  }
  return entries;
}
export async function resolveSpell(row) {
  if (!row) return;
  const doc=await fromUuid(row.uuid);
  if (officialId(doc,row.pack)===row.id && doc.system.level===row.level && doc.system.school===row.school) return doc;
}
export async function chooseMany(title,rows,count) {
  if (!rows.length || !count) return [];
  const list = rows.slice().sort((a,b)=>(a.level??0)-(b.level??0) || a.name.localeCompare(b.name));
  const html = list.map(({id,name,level})=>`<label style="display:flex;align-items:center;gap:.45rem">
    <input type="checkbox" name="choice" value="${escape(id)}">${level==null?"":level+" · "}${escape(name)}</label>`).join("");
  const choice=await foundry.applications.api.DialogV2.wait({
    window:{title},modal:true,rejectClose:false,
    content:`<p>${tr("Select up to","Можно выбрать до")} ${count} <strong data-count></strong></p>
      <input type="search" placeholder="${tr("Search","Поиск")}"><div style="max-height:48vh;overflow:auto">${html}</div>`,
    render:(_event,app)=>{
      const root=app?.element??_event?.target?.element??_event?.currentTarget?.element;
      if (!root?.querySelector) return;
      const boxes=[...root.querySelectorAll('input[name="choice"]')];
      const search=root.querySelector('input[type="search"]');
      const refresh=()=>{
        const n=boxes.filter(b=>b.checked).length;
        root.querySelector("[data-count]").textContent="("+n+"/"+count+")";
        for(const box of boxes) {
          box.disabled=!box.checked && n>=count;
          box.parentElement.style.display=box.parentElement.textContent.toLowerCase().includes(search.value.trim().toLowerCase())?"flex":"none";
        }
      };
      root.addEventListener("input",refresh);
      refresh();
    },
    buttons:[{action:"apply",default:true,label:tr("Add","Добавить"),callback:(_e,b)=>new FormData(b.form).getAll("choice")},
      {action:"cancel",label:tr("Later","Позже"),callback:()=>null}]
  });
  return Array.isArray(choice) && choice.length<=count ? list.filter(r=>choice.includes(r.id)) : [];
}
export function configureSpell(data,grant) {
  const {key,kind,mode} = grant;
  const system=data.system;
  system.sourceItem="class:"+key;
  if (data._stats?.compendiumSource?.startsWith("Compendium.dnd5e.spells.") && !system.source.book) system.source.book="PHB";
  system.ability=classes[key][4] || "int";
  system.method=key==="warlock"?"pact":"spell";
  system.prepared=system.level && prepared.includes(key) && ["known","list","book"].includes(kind) ? 0 : 2;
  if (mode) {
    const limited = ["pact","daily","arcanum","once","lr","free","free-self"].includes(mode);
    if (mode!=="pact") system.method="atwill";
    if (limited) system.uses={max:"1",spent:0,recovery:[{period:"lr",type:"recoverAll"}]};
    for (const a of Object.values(system.activities??{})) {
      if (a.flags?.[MODULE]?.continuation || (a.consumption?.spellSlot===false && a.consumption.targets?.length)) continue;
      a.consumption={...a.consumption,spellSlot:mode==="pact",targets:limited?[{type:"itemUses",target:"",value:"1"}]:[]};
      if (mode==="self" || mode==="free-self") a.range={units:"self",override:true};
    }
  }
  data.flags[MODULE].classSpell=grant;
  return data;
}
const primal=["speak-with-animals","beast-sense","speak-with-plants","locate-creature","commune-with-nature"];
export async function syncSpells(actor,item) {
  const {key}=meta(item);
  const level=item.system.levels;
  const path=pathOf(actor,key);
  const profile=catalogue[key];
  const limit=spellLimits(key,level,path,profile);
  const sets=profile.subclasses[path]?.spells ?? [];
  if (!limit.max && !sets.length && !has(actor,key,"druidic-warrior")) return;
  const index=await indexSpells();
  const rows=[...index.values()];
  const used = new Set(), counts = new Map(), pending=[], missing=new Set();
  const count = kind=>counts.get(kind)??0;
  const record=({kind,id})=>{
    if (!["invocation","awareness"].includes(kind)) used.add(id);
    counts.set(kind,count(kind)+1);
    used.add(kind+"/"+id);
  };
  for (const spell of actor.itemTypes.spell ?? []) {
    if (!legacyDocument(spell)) continue;
    const grant=marker(spell);
    if (grant?.key===key && (!grant.path || grant.path===path)) record(grant);
    else if (!grant && spell.system.sourceItem==="class:"+key) record({kind:spell.system.level?"known":"cantrip",id:spellKey(spell)});
  }
  const add=(id,kind,min,extra={})=>{
    if (used.has(kind+"/"+id) || (used.has(id) && !["invocation","awareness"].includes(kind))) return;
    if (!index.has(id)) {missing.add(id);return;}
    const grant={id,key,kind,min,...extra};
    record(grant);
    pending.push(grant);
  };
  const expanded=new Set();
  if (sets.length) {
    const field="spells-"+path;
    let selected=item.getFlag(MODULE,field) ?? (sets.length===1 ? 0 : null);
    if (selected==null) {
      const data=await form(item.name,select("set",tr("Specialization","Специализация"),sets.map(([label,spells],i)=>
        [i,label || Object.values(spells).flat().map(id=>index.get(id)?.name??id).join(", ")])),{modal:true});
      if (!data) return;
      selected=Number(data.get("set"));
      await item.setFlag(MODULE,field,selected);
    }
    for (const [at,ids] of Object.entries(sets[selected]?.[1]??{})) if (+at<=level) {
      for (const id of ids) {
        if (key==="warlock" && !["light","sacred-flame","spare-the-dying"].includes(id)) expanded.add(id);
        else add(id,"subclass",Math.max(+at,classes[key][2]),{path,mode:path==="moon"?"will":""});
      }
    }
  }
  for (const inv of features(actor,key,"invocation")) {
    const info=meta(inv);
    if (info.spell) add(info.spell,"invocation",info.level,{mode:info.mode,feature:info.id});
  }
  if (has(actor,key,"primal-awareness")) [3,5,9,13,17].forEach((n,i)=>{
    if (level>=n) add(primal[i],"awareness",n,{feature:"primal-awareness",mode:"daily"});
  });
  if (has(actor,key,"pact-of-the-chain")) add("find-familiar","boon",3,{feature:"pact-of-the-chain"});
  if (path==="necromancy" && level>=6) add("animate-dead","book",6,{path});
  if (path==="transmutation" && level>=10) add("polymorph","book",10,{path});
  const extra = optionAllowed(key,"additional-spells");
  const source=id=>membership(id,key,path,extra);
  const additions=limit.max ? originSpells(actor) : new Set();
  const allowed=row=>source(row.id) || expanded.has(row.id) || additions.has(row.id);
  const origin=id=>{
    const route=source(id);
    const subclassOnly=route==="tradition" || (expanded.has(id) && !route)
      || (path==="divine-soul" && !!route && !membership(id,key,null,extra));
    return {extra:route==="extra" && !expanded.has(id),
      origin:!route && !expanded.has(id) && additions.has(id),
      path:third.includes(path) || subclassOnly ? path : ""};
  };
  const unlock=n=>Array.from({length:20},(_,i)=>i+1).find(l=>maxSpellLevel(key,l,path)>=n) ?? level;
  if (prepared.includes(key) && key!=="wizard") {
    for (const row of rows) if (row.level && row.level<=limit.max && allowed(row)) add(row.id,"list",unlock(row.level),origin(row.id));
  }
  const pick=async (kind,label,total,accept,details=origin)=>{
    const remaining=total-count(kind);
    if (remaining<=0) return;
    const available=rows.filter(row=>!used.has(row.id) && accept(row));
    if (!available.length) { ui.notifications.warn(item.name+" · "+label+" · "+tr("No compatible spells","Нет подходящих заклинаний"));return; }
    for (const row of await chooseMany(item.name+" · "+label,available,remaining)) {
      const at=["cantrip","known","secrets"].includes(kind) ? Array.from({length:level},(_,i)=>i+1)
        .find(l=>spellLimits(key,l,path,profile)[kind==="cantrip"?"cantrips":kind]>count(kind)) : level;
      const info=details(row.id);
      add(row.id,kind,Math.max(at??level,info.path?classes[key][2]:1,
        row.level && row.level<=limit.max ? unlock(row.level):1),info);
    }
  };
  await pick("cantrip",tr("Cantrips","Заговоры"),limit.cantrips,r=>!r.level && allowed(r));
  if (path==="nature" || path==="arcana" || path==="death" || path==="land") {
    const caster=path==="arcana"?"wizard":"druid";
    await pick("bonus",tr("Bonus cantrips","Дополнительные заговоры"),path==="arcana"?2:1,
      r=>!r.level && (path==="death"?r.school==="nec" && lists[r.id]:membership(r.id,caster)),()=>({path,min:classes[key][2]}));
  }
  if (path==="arcana" && level>=17) for (let n=6;n<=9;n++) {
    await pick("arcana"+n,tr("Arcane Mastery","Мастерство магии")+" · "+n,1,r=>r.level===n && membership(r.id,"wizard"),()=>({path,min:17}));
  }
  if (has(actor,key,"druidic-warrior")) await pick("style",tr("Druidic Warrior","Воин-друид"),2,
    r=>!r.level && membership(r.id,"druid"),()=>({feature:"druidic-warrior",min:2}));
  if (has(actor,key,"pact-of-the-tome")) await pick("tome",tr("Book of Shadows","Книга теней"),3,
    r=>!r.level && lists[r.id],()=>({feature:"pact-of-the-tome",min:3}));
  const leveled=r=>r.level>0 && r.level<=limit.max && allowed(r);
  if (third.includes(path)) {
    const free=[3,8,14,20].filter(l=>level>=l).length;
    const schools=key==="fighter"?["abj","evo"]:["enc","ill"];
    await pick("known",tr("School spells","Заклинания школ"),limit.known-free,r=>leveled(r) && schools.includes(r.school));
    await pick("free",tr("Any wizard school","Любая школа волшебника"),free,leveled);
  } else await pick("known",key==="wizard"?tr("Spellbook","Книга заклинаний"):tr("Known spells","Известные заклинания"),limit.known,leveled);
  await pick("secrets",tr("Magical Secrets","Тайны магии"),limit.secrets,r=>r.level<=limit.max && lists[r.id],()=>({}));
  if (key==="warlock") for (let n=6;n<=9;n++) if (level>=2*n-1) {
    await pick("arcanum"+n,"Mystic Arcanum · "+n,1,r=>r.level===n && allowed(r),id=>({...origin(id),mode:"arcanum",min:2*n-1}));
  }
  const batch=[];
  for (const grant of pending) {
    const row=index.get(grant.id);
    const doc=await resolveSpell(row);
    if (!doc) {
      missing.add(grant.id);
      continue;
    }
    const data=configureSpell(copy(doc),grant);
    if (sourceAllowed({...data,actor})) batch.push(data);
  }
  if (batch.length && cls(actor,key)?.id===item.id && item.system.levels===level) await actor.createEmbeddedDocuments("Item",batch);
  if (missing.size) ui.notifications.warn(tr("Missing or unavailable spells","Отсутствуют или недоступны заклинания")+" · "+[...missing].join(", "));
}

// Reuse the slot of the most recent successful cast on this copy of the spell.
// Record it in the same transaction as the cost, never while a dialog is open.
export function registerSpellFollowups(supported) {
  const applies=item=>supported() && item?.actor?.isOwner && item.flags?.[MODULE]?.supplement && legacyDocument(item) && sourceAllowed(item);
  Hooks.on("dnd5e.activityConsumption",({item,flags},usage,_message,updates)=>{
    if (!applies(item) || flags?.[MODULE]?.continuation || !item.system.level || usage.consume===false
        || !item.system.activities.some(a=>a.flags?.[MODULE]?.continuation)) return;
    const scaling=Number(usage.scaling)||0;
    if (!Number.isInteger(scaling) || scaling<0 || scaling>9-item.system.level || (item.flags[MODULE].lastScaling??0)===scaling) return;
    let entry=updates.item.find(u=>u._id===item.id);
    if (!entry) updates.item.push(entry={_id:item.id});
    entry["flags."+MODULE+".lastScaling"]=scaling;
  });
  Hooks.on("dnd5e.preUseActivity",({item,flags},usage)=>{
    if (!flags?.[MODULE]?.continuation || !applies(item) || !item.system.level) return;
    const scaling=item.flags[MODULE].lastScaling??0;
    if (!Number.isInteger(scaling) || scaling<0 || scaling>9-item.system.level) return;
    // The native slot key takes precedence over usage.scaling in dnd5e 6.1.
    if (usage.spell) delete usage.spell.slot;
    usage.scaling=scaling;
  });
}
