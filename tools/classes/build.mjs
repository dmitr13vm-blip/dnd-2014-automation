import { createHash } from "node:crypto";
import { readFile, writeFile, mkdir, readdir, unlink } from "node:fs/promises";
import { classes, title, asi, third, scales, levelSeries, prepared } from "../../scripts/classes/profiles.mjs";
import { rules, traits, pathScales } from "./feature-rules.mjs";
import { options, hints } from "./optional.mjs";
import { buildChoices } from "./choices.mjs";

const MODULE = "dnd-2014-automation";
const file = path => new URL(path,import.meta.url);
const read = async path => JSON.parse(await readFile(file(path),"utf8"));
const profiles = await read("profiles.json");
const paths = await read("paths.json");
const slugs = name => name.toLowerCase().replace(/^channel divinity: /,"").replace(/['’]/g,"").replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"");
const stable = text => "Dc" + createHash("sha256").update(text).digest("hex").slice(0,14);
const images=await read("icons.json");
const icons = { artificer:"icons/svg/hammer.svg", bard:"icons/tools/instruments/harp-yellow-teal.webp",
  cleric:"icons/magic/life/ankh-gold-blue.webp", druid:"icons/creatures/mammals/elk-moose-marked-green.webp",
  fighter:"icons/skills/melee/hand-grip-sword-red.webp", ranger:"icons/weapons/bows/shortbow-recurve-yellow.webp",
  rogue:"icons/skills/melee/strike-sword-stabbed-brown.webp", sorcerer:"icons/magic/earth/projectiles-magma-stone-orange.webp",
  warlock:"icons/creatures/mammals/bat-giant-tattered-purple.webp", wizard:"icons/magic/air/wind-tornado-wall-blue.webp" };
const core = {};
let section;
for (const row of (await readFile(file("core.txt"),"utf8")).split(/\r?\n/)) {
  if (row.startsWith("[")) section = core[row.slice(1,-1)] = [];
  else if (/^\d/.test(row)) section.push(row.split("|"));
}
function activity(doc, [action,max="",period="",formula="",amount=1]) {
  const { system, flags } = doc;
  const shared = max.startsWith("#");
  if (max && !shared) system.uses = { max, spent:0, recovery: [{period, type:"recoverAll"}] };
  if (!action) return;
  const id = stable(doc._id + "/use");
  const targets = max ? [{ type:"itemUses", target:shared ? "feat:"+max.slice(1) : "", value:String(amount) }] : [];
  const act = { _id:id, type:"utility", name:"", activation:{ type:action, value:1, override:true },
    consumption:{ spellSlot:false,targets } };
  const [type,...parts] = formula.replaceAll("CLASS",flags[MODULE].legacyClass.path).split(":");
  const dice = (f,t) => ({custom:{enabled:true,formula:f},types:t?[t]:[]});
  if (type === "save") {
    const [save,stat,damage,kind,effect] = parts;
    act.type = "save";
    act.save = { ability:[save], dc:{calculation:stat} };
    act.damage = { parts:damage?[dice(damage,kind)]:[], onSave: effect ?? (damage ? "half" : "none") };
  } else if (type === "heal" || type === "temp") {
    act.type = "heal";
    act.healing = dice(parts[0], type === "heal" ? "healing" : "temphp");
  } else if (type === "damage") {
    act.type = "damage";
    act.damage = { parts:[dice(...parts)] };
  } else if (formula) act.roll = { formula:type, visible:true, prompt:false };
  system.activities[id] = act;
}
function spellcasting(key) {
  const [,,,progression,ability]=classes[key];
  const count = key === "artificer" ? "floor(@classes.artificer.levels / 2)" : `@classes.${key}.levels`;
  return {progression, ability, preparation:{formula:prepared.includes(key) ? `max(1,@abilities.${ability}.mod + ${count})` : ""}};
}
function addStep(doc,tag,type,configuration,level,extra={}) {
  const _id=stable(doc._id+"/"+tag);
  const steps=doc.system.advancement ??= {};
  if (steps[_id]) throw Error("Duplicate step " + tag);
  steps[_id]={_id,type,configuration,level,value:{},...extra};
}
function addTrait(doc,[level,restriction,mode,grants,count,pool],index) {
  addStep(doc,"trait/"+index,"Trait",{mode,allowReplacements:false,
    grants:grants ? grants.split(" "):[],choices:count?[{count,pool:pool.split(" ")}]:[]},level,
    restriction ? {classRestriction:restriction} : {});
}
function addScales(doc,values) {
  for (const [identifier,series] of Object.entries(values)) {
    if (!Object.keys(series).length) continue;
    const type = typeof Object.values(series)[0] === "string" ? "dice" : identifier.endsWith("-cr") || identifier==="destroy-undead" ? "cr" : "number";
    const scale=Object.fromEntries(Object.entries(series).map(([level,value])=>{
      if (type!=="dice") return [level,{value}];
      const [number,faces]=value.split("d").map(Number);
      return [level,{number,faces}];
    }));
    addStep(doc,"scale/"+identifier,"ScaleValue",{identifier,type,scale},undefined,{title:title(identifier.replaceAll("-"," "))});
  }
}
function grant(doc,item,level,uuid) {
  const _id=stable(doc._id+"/grant/"+level);
  if (!doc.system.advancement?.[_id]) addStep(doc,"grant/"+level,"ItemGrant",{items:[],optional:false},level);
  doc.system.advancement[_id].configuration.items.push({uuid:uuid(item),optional:false});
}
const catalogue = {};
const notes=await read("notes.json");
const tips=new Map((await readFile(file("choice-notes.txt"),"utf8")).trim().split(/\r?\n/).map(line=>{
  const [id,en,ru]=line.split("|");
  if (!id || !en || !ru) throw Error("Incomplete choice note "+id);
  return [id,[en,ru]];
}));
for (const [key,[ru,primary,at]] of Object.entries(classes)) {
  const pack=key+"-2014";
  const directory=file("../../packs/_source/"+pack+"/");
  await mkdir(directory,{recursive:true});
  const docs=new Map();
  const uuid=doc=>`Compendium.${MODULE}.${pack}.Item.${doc._id}`;
  const make=(ref,type,id,name,nameRu,book,en,text,metadata={})=>{
    const _id=stable(pack+"/"+ref);
    if (docs.has(_id)) throw Error("Duplicate "+ref);
    const doc={_id,_key:"!items!"+_id,name,type,img:images[type+"/"+id] ?? images["path/"+metadata.path] ?? images["class/"+key] ?? icons[key],
      system:{identifier:id,source:{rules:"2014",book},description:{value:"<p>"+en+"</p>"}},
      flags:{[MODULE]:{legacyClass:{key,id,path:"",...metadata},contentLocale:{name:nameRu,description:"<p>"+text+"</p>"}}},
      effects:[]};
    docs.set(_id,doc);
    return doc;
  };
  const book=key==="artificer"?"TCE":"PHB";
  const p=profiles[key];
  const cls=make("class","class",key,title(key),ru,book,
    `Hit Die d${p.hd}. Select a subclass at level ${at}.`,
    `Кость хитов к${p.hd}. Выбор специализации на ${at}-м уровне.`);
  catalogue[key]={uuid:uuid(cls), optional:{}, subclasses:{}, cantrips:p.cantrips,known:p.known};
  Object.assign(cls.system,{levels:1,hd:{denomination:"d"+p.hd,spent:0},wealth:classes[key][5]+"d4 * 10",
    primaryAbility:{value:primary.split(" "),all:key!=="fighter"},spellcasting:spellcasting(key),startingEquipment:[]});
  addStep(cls,"hp","HitPoints",{});
  p.traits.forEach((v,i)=>addTrait(cls,v,i));
  addScales(cls,{...scales[key],"cantrips-known":levelSeries(p.cantrips),"spells-known":levelSeries(p.known)});
  for (const level of asi(key)) addStep(cls,"asi/"+level,"AbilityScoreImprovement",{points:2,cap:2},level);
  addStep(cls,"subclass","Subclass",{},at);
  const feature=(parent,path,level,id,en,local,source,hint,hintRu,meta={},spec)=>{
    const prefix=path || key;
    const item=make([prefix,meta.kind??"core",id,level].join("/"),"feat",id,en,local,source,
      hint,hintRu,{path,level,...meta});
    Object.assign(item.system,{type:{value:"class",subtype:""},requirements:title(key)+" "+level,
      prerequisites:{level,items:meta.requires?.startsWith("pact-of-") ? ["feat:"+meta.requires] : [],
        repeatable:id==="replicate-magic-item"},activities:{}});
    const rule = id==="psychic-blades" && path==="soulknife" ? ["action","","","damage:1d6 + @abilities.dex.mod:psychic"] : rules[id];
    activity(item,spec ?? rule ?? []);
    if (parent) grant(parent,item,level,uuid);
    return item;
  };
  for (const [level,en,local,desc,descRu,...spec] of core[key]) {
    const id=slugs(en);
    feature(cls,"",Number(level),id,en,local,book,desc,descRu,{},spec.length ? spec : undefined);
  }
  for (const [id,[level,en,local,replaces=[],path=""]] of Object.entries(options[key]??{})) {
    const item=feature(null,path,level,id,en,local,"TCE",...hints[id],{kind:"option",replaces});
    catalogue[key].optional[id]={uuid:uuid(item),level,path,replaces};
  }
  function choices(parent,path) {
    buildChoices(key,path,(kind,label,counts,rows)=>{
      const pool=rows.map(([code,en,local,desc,descRu,source,min,requires="",choice="",spell,mode])=>{
        const id=code || slugs(en);
        const level=Math.max(min||1,Math.min(...Object.keys(counts).map(Number)));
        const [tip,tipRu]=tips.get(id)??[];
        if (!tip && !["style","boon","metamagic"].includes(kind) && !spell) throw Error("Missing choice text "+id);
        const reaction=["brace","parry","riposte","cloud-rune","stone-rune"].includes(id);
        const bonus=["commanders-strike","feinting-attack","grappling-strike","quick-toss","rally","frost-rune","hill-rune","storm-rune"].includes(id);
        const action=reaction?"reaction":bonus?"bonus":"special";
        const spec=kind==="maneuver"?[action,"#combat-superiority","","@scale.battle-master.superiority-die"]:
          kind==="rune"?[action,"@scale.rune-knight.rune-uses","sr"]:kind==="shot"?["special","#arcane-shot"]:undefined;
        const item=feature(null,path,level,id,en,local,source??(path && kind!=="style"?paths[path].book:book),
          tip ? tip+(kind==="maneuver"?" "+desc:"") : desc,tipRu ? tipRu+(kind==="maneuver"?" "+descRu:"") : descRu,
          {kind,requires,choice:choice||id,spell,mode},spec);
        return {uuid:uuid(item)};
      });
      const choices=Object.fromEntries(Object.entries(counts).map(([l,count])=>[l,{count,replacement:false}]));
      addStep(parent,"choice/"+kind,"ItemChoice",{pool,choices,allowDrops:false,type:"feat",restriction:{},spell:null},
        undefined,{title:label});
    });
  }
  choices(cls,"");
  for (const [path,info] of Object.entries(paths).filter(([,v])=>v.class===key)) {
    const sub=make("path/"+path,"subclass",path==="moon"?"circle-moon":path,info.name,info.ru,info.book,
      title(key)+" · "+info.name,ru+" · "+info.ru,{path});
    sub.system.classIdentifier=key;
    if (third.includes(path)) sub.system.spellcasting={progression:"third",ability:"int",preparation:{formula:""}};
    catalogue[key].subclasses[path]={uuid:uuid(sub),spells:info.spells??[]};
    const subRules=pathScales[path]??{};
    addScales(sub,subRules);
    for (const [i,str] of (traits[path]??[]).entries()) {
      const [level,...fields]=str.split(" ");
      const count=fields[0].startsWith("?")?Number(fields.shift().slice(1)):0;
      addTrait(sub,[Number(level),"",path==="knowledge" && fields[0]==="skills:arc" ? "forcedExpertise" : "default",count?"":fields.join(" "),count,fields.join(" ")],i);
    }
    for (const [level,en,local] of info.features) {
      const id=slugs(en);
      const note=notes[path]?.[level];
      if (!note?.[0] || !note?.[1]) throw Error("Missing level notes for "+path+" "+level);
      const left=`${info.name} · ${title(key)} ${level}`;
      const right=`${info.ru} · ${ru} ${level}`;
      feature(sub,path,level,id,en,local,info.book,
        [left,note[0]].filter(Boolean).join("</p><p>"),[right,note[1]].filter(Boolean).join("</p><p>"));
    }
    choices(sub,path);
  }
  for (const doc of docs.values()) {
    if (doc.type==="class" || doc.type==="subclass") {
      const steps=Object.values(doc.system.advancement).filter(a=>a.type==="ItemGrant").sort((a,b)=>a.level-b.level);
      for (const language of ["en","ru"]) {
        const rows=steps.map(a=>`<li><strong>${a.level}</strong> · `+a.configuration.items.map(({uuid})=>{
          const item=docs.get(uuid.split(".").at(-1));
          return `@UUID[${uuid}]{${language==="ru"?item.flags[MODULE].contentLocale.name:item.name}}`;
        }).join(", ")+"</li>").join("");
        if (language==="ru") doc.flags[MODULE].contentLocale.description+="<ul>"+rows+"</ul>";
        else doc.system.description.value+="<ul>"+rows+"</ul>";
      }
    }
  }
  for (const old of await readdir(directory)) if (/^Dc[a-f0-9]{14}\.json$/.test(old) && !docs.has(old.slice(0,-5))) await unlink(new URL(old,directory));
  for (const doc of docs.values()) await writeFile(new URL(doc._id+".json",directory),JSON.stringify(doc,null,2)+"\n");
}
await mkdir(file("../../scripts/generated/"),{recursive:true});
const output={catalogue,lists:await read("lists.json"),srd:await read("srd.json"),gear:await read("gear.json")};
await writeFile(file("../../scripts/generated/classes.mjs"),Object.entries(output)
  .map(([k,v])=>`export const ${k} = ${JSON.stringify(v)};\n`).join(""));
