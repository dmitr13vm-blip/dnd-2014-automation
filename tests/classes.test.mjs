import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync, readdirSync } from "node:fs";
import { catalogue, lists, gear, srd } from "../scripts/generated/classes.mjs";
import { content } from "../scripts/generated/content.mjs";
import { classes, spellLimits, maxSpellLevel, wildShape, steps, scales } from "../scripts/classes/profiles.mjs";
import { prepareClasses } from "../scripts/classes/passives.mjs";
import { kit } from "../scripts/classes/equipment.mjs";
import { conversions, recoveryPlan, classRest } from "../scripts/classes/resources.mjs";
import { freeWizardCast, prepareSignature } from "../scripts/classes/wizard.mjs";
import { optionalChoices, registerClasses } from "../scripts/classes/register.mjs";
import { sourceAllowed, uuidAllowed } from "../scripts/sources.mjs";
import { membership, syncSpells, configureSpell } from "../scripts/classes/spells.mjs";
import { MODULE, meta, enabled } from "../scripts/classes/shared.mjs";

const parse=url=>JSON.parse(readFileSync(url,"utf8"));
const readPack=key=>{
  const dir=new URL("../packs/_source/"+key+"-2014/",import.meta.url);
  return readdirSync(dir).filter(n=>n.endsWith(".json")).map(n=>parse(new URL(n,dir)));
};
const docs=Object.fromEntries(Object.keys(classes).map(key=>[key,readPack(key)]));
const values=Object.values;
const feature=(key,id,path="")=>docs[key].find(d=>d.type==="feat" && meta(d).id===id && meta(d).path===path);
const paths={artificer:4,bard:8,cleric:14,druid:7,fighter:10,ranger:8,rogue:9,sorcerer:8,warlock:9,wizard:13};
const normalASIs=[4,8,12,16,19];
const stepList=item=>values(item.system.advancement??{});
test("all 13 Legacy classes are present with class levels 1 to 20, correct Hit Dice, ASIs and subclass levels",()=>{
  const keys=Object.keys(content).filter(k=>values(content[k]).some(i=>i.key.startsWith("class:")));
  assert.equal(keys.length,13);
  assert.equal(keys.flatMap(k=>values(content[k])).filter(i=>i.key.startsWith("subclass:")).length,118);
  for (const pack of keys) {
    const key=pack.slice(0,-5);
    const [item]=readPack(key).filter(i=>i.type==="class");
    assert.equal(item.system.source.rules,"2014");
    const steps=stepList(item);
    assert.ok(steps.some(s=>s.type==="HitPoints"),key);
    const hd=({barbarian:12,fighter:10,ranger:10,paladin:10,sorcerer:6,wizard:6})[key]??8;
    assert.equal(item.system.hd.denomination,"d"+hd,key);
    assert.equal(steps.find(s=>s.type==="Subclass")?.level,({cleric:1,warlock:1,sorcerer:1,druid:2,wizard:2})[key]??3,key);
    const asi=steps.filter(s=>s.type==="AbilityScoreImprovement").map(s=>s.level);
    assert.deepEqual(asi,key==="fighter"?[4,6,8,12,14,16,19]:key==="rogue"?[4,8,10,12,16,19]:normalASIs,key);
    for (let l=1;l<=20;l++) assert.equal(asi.filter(n=>n<=l).length,normalASIs.filter(n=>n<=l).length+
      (key==="fighter"?Number(l>=6)+Number(l>=14):Number(key==="rogue"&&l>=10)),key+" "+l);
    if (!classes[key]) continue;
    const traits=steps.filter(s=>s.type==="Trait");
    const saves=traits.filter(s=>s.level===1 && s.configuration.grants.some(g=>g.startsWith("saves:")));
    assert.equal(saves.length,1,key);
    assert.equal(saves[0].classRestriction,"primary",key);
    assert.equal(saves[0].configuration.grants.filter(g=>g.startsWith("saves:")).length,2,key);
  }
});
test("90 new paths and all class features have localized labels, valid references and reachable choices",()=>{
  const ids=new Set();
  for (const [key,items] of Object.entries(docs)) {
    const byId=new Map(items.map(item=>[item._id,item]));
    const subs=items.filter(i=>i.type==="subclass");
    assert.equal(subs.length,paths[key]);
    assert.deepEqual(new Set(subs.map(s=>meta(s).path)),new Set(Object.keys(catalogue[key].subclasses)));
    const reached=new Set(values(catalogue[key].optional).map(o=>o.uuid.split(".").at(-1)));
    for (const item of items) {
      assert.match(item._id,/^Dc[a-f0-9]{14}$/);
      assert.ok(!ids.has(item._id)); ids.add(item._id);
      assert.equal(item.system.source.rules,"2014");
      assert.ok(item.name && item.img && item.system.description.value);
      assert.match(item.flags[MODULE].contentLocale.name,/[а-яё]/i,item.name);
      if (item.type==="subclass") assert.equal(item.system.classIdentifier,key);
      for (const step of stepList(item)) {
        const c=step.configuration;
        for (const ref of c.pool??c.items??[]) {
          const doc=byId.get(ref.uuid.split(".").at(-1));
          assert.ok(doc,ref.uuid);
          assert.equal(doc.type,"feat");
          assert.equal(meta(doc).path,meta(item).path,doc.name);
          if(step.type==="ItemGrant") assert.equal(meta(doc).level,step.level,doc.name);
          reached.add(doc._id);
        }
        let total=0;
        for (const [l,{count}] of Object.entries(step.type==="ItemChoice"?c.choices:{})) {
          total+=count;
          assert.ok(c.pool.filter(r=>meta(byId.get(r.uuid.split(".").at(-1))).level<=l).length>=total,item.name);
        }
      }
    }
    for (const feat of items.filter(i=>i.type==="feat")) {
      assert.ok(reached.has(feat._id),key+" "+feat.name);
      const info=meta(feat);
      assert.ok(info.level>=1 && info.level<=20);
      for (const id of info.replaces??[]) assert.ok(items.some(i=>i.type==="feat" && meta(i).id===id),id);
      for (const a of values(feat.system.activities)) for (const t of a.consumption.targets) {
        if (!t.target) assert.ok(feat.system.uses?.max,feat.name);
        else assert.ok(items.some(i=>"feat:"+i.system.identifier===t.target && i.system.uses?.max && meta(i).level<=info.level),feat.name);
      }
    }
  }
});
test("class activities reference defined scaling tables and shared resource pools",()=>{
  const all=values(docs).flat();
  const scales=new Set(all.flatMap(i=>stepList(i).filter(s=>s.type==="ScaleValue").map(s=>i.system.identifier+"."+s.configuration.identifier)));
  for (const doc of all) for(const [,name] of JSON.stringify(doc.system).matchAll(/@scale\.([a-z0-9-]+\.[a-z0-9-]+)/g)) assert.ok(scales.has(name),name);
  for(const f of docs.cleric.filter(i=>i.name.startsWith("Channel Divinity:") || i.name==="Turn Undead")) {
    assert.equal(values(f.system.activities)[0]?.consumption.targets[0]?.target,"feat:channel-divinity",f.name);
  }
  assert.equal(values(feature("rogue","psychic-blades","soulknife").system.activities)[0].type,"damage");
  assert.equal(values(feature("bard","psychic-blades","whispers").system.activities)[0].consumption.targets[0].target,"feat:bardic-inspiration");
  assert.equal(values(feature("druid","elemental-wild-shape","moon").system.activities)[0].consumption.targets[0].value,"2");
});
test("starting kits reference real equipment or weapon choices and respect cleric proficiencies",()=>{
  const choices=new Set(["melee","simple","martial",...Object.keys(gear.items),
    ...values(content["equipment-2014"]).filter(i=>i.key.startsWith("weapon:")).map(i=>i.key.split(":")[1])]);
  for (const key of Object.keys(classes)) for (const group of kit(key,true,true).flat()) for (const token of group.split(" ")) assert.ok(choices.has(token),token);
  assert.ok(!kit("cleric").flat().join(" ").includes("chain-mail"));
  assert.equal(kit("rogue")[1].filter(id=>id==="dagger").length,2);
});
test("class level controls spell limits, Magical Secrets, third casters and Wild Shape",()=>{
  const limits=(k,l,path)=>spellLimits(k,l,path,catalogue[k]);
  for(let l=1;l<=20;l++){
    assert.equal(maxSpellLevel("wizard",l),Math.min(9,Math.ceil(l/2)));
    assert.equal(maxSpellLevel("artificer",l),Math.ceil(l/4));
    assert.equal(maxSpellLevel("ranger",l),l===1?0:Math.ceil(l/4));
    assert.equal(maxSpellLevel("warlock",l),Math.min(5,Math.ceil(l/2)));
    assert.equal(maxSpellLevel("fighter",l,"champion"),0);
    assert.equal(limits("wizard",l).known,4+2*l);
    assert.equal(steps(scales.rogue["sneak-attack"],l),Math.ceil(l/2)+"d6");
    assert.equal(steps(scales.fighter.attacks,l),1+[5,11,20].filter(n=>n<=l).length);
  }
  assert.deepEqual(limits("bard",20,"lore"),{max:9,known:16,cantrips:4,secrets:8});
  assert.deepEqual(limits("rogue",3,"arcane-trickster"),{max:1,known:3,cantrips:2,secrets:0});
  assert.equal(limits("fighter",19,"eldritch-knight").max,4);
  assert.deepEqual(wildShape(3),{cr:.25,fly:false,swim:false,hours:1,unlimited:false});
  assert.equal(wildShape(6,true).cr,2);
  assert.equal(wildShape(20,true).cr,6);
  assert.ok(wildShape(20).unlimited);
});
function mockActor(key,l,path="",ids=[]) {
  const actor={type:"character",isOwner:true,flags:{},system:{details:{level:l},spells:{}},itemTypes:{class:[],subclass:[],feat:[],spell:[]},items:[],classes:{}};
  const attach=source=>{
    assert.ok(source,key+":"+path);
    const item={...structuredClone(source),actor,id:source._id,getFlag(m,f){return this.flags?.[m]?.[f];}};
    actor.items.push(item);
    actor.itemTypes[item.type].push(item);
    return item;
  };
  actor.items.has=id=>actor.items.some(i=>i.id===id);
  actor.classes[key]=attach(docs[key].find(i=>i.type==="class"));
  actor.classes[key].system.levels=l;
  if (path) attach(docs[key].find(i=>i.type==="subclass" && meta(i).path===path));
  for (const id of ids) attach(feature(key,id,path)??feature(key,id));
  actor.createEmbeddedDocuments=async(_kind,rows)=>rows.map(attach);
  return actor;
}
test("optional replacement policies restore the original feature when TCE is disabled",()=>{
  const actor=mockActor("cleric",8,"life",["divine-strike","blessed-strikes"]);
  const [base,option]=actor.itemTypes.feat;
  assert.equal(sourceAllowed(base,{}),false);
  assert.equal(sourceAllowed(option,{}),true);
  for (const rules of [{books:{TCE:false}},{groups:{cleric:false}},{options:{cleric:{"blessed-strikes":false}}}]) {
    assert.equal(sourceAllowed(base,rules),true);
    assert.equal(sourceAllowed(option,rules),false);
  }
  actor.classes.cleric.system.levels=7;
  assert.equal(enabled(option),false);
  const hunter=mockActor("ranger",3,"hunter");
  assert.ok(!optionalChoices(hunter,hunter.classes.ranger).some(([id])=>id==="primal-companion"));
  const bm=mockActor("ranger",3,"beast-master");
  assert.ok(optionalChoices(bm,bm.classes.ranger).some(([id])=>id==="primal-companion"));
  assert.equal(uuidAllowed(catalogue.artificer.uuid,{books:{TCE:false}}),false);
  assert.equal(uuidAllowed(catalogue.ranger.subclasses["gloom-stalker"].uuid,{books:{TCE:false}}),true);
  assert.equal(uuidAllowed(catalogue.ranger.subclasses["gloom-stalker"].uuid,{books:{XGE:false}}),false);
  assert.equal(membership("absorb-elements","ranger",null,false),"base");
  assert.equal(membership("aid","ranger",null,false),undefined);
  assert.equal(membership("aid","ranger",null,true),"extra");
  assert.ok(lists["eldritch-blast"]);
});
test("passive bonuses are computed from class IDs and disappear with the source",()=>{
  const actor=mockActor("ranger",7,"gloom-stalker",["dread-ambusher","deft-explorer"]);
  const sys=()=>({parent:actor,attributes:{init:{roll:{bonus:"5"}},movement:{speeds:{walk:30},units:"ft"}}});
  const first=sys();
  prepareClasses(first);
  assert.equal(first.attributes.init.roll.bonus,"5 + @abilities.wis.mod");
  assert.deepEqual(first.attributes.movement.speeds,{walk:35,swim:35,climb:35});
  actor.itemTypes.feat=[];
  const second=sys();
  prepareClasses(second);
  assert.equal(second.attributes.init.roll.bonus,"5");
  assert.equal(second.attributes.movement.speeds.walk,30);
  const champion=mockActor("fighter",15,"champion",["improved-critical","superior-critical"]);
  prepareClasses({parent:champion,attributes:{}});
  assert.equal(champion.flags.dnd5e.weaponCriticalThreshold,18);
});
test("slot conversion, recovery budgets, rest and free invocations",async()=>{
  const actor=mockActor("sorcerer",20,"",["font-of-magic","sorcerous-restoration"]);
  const font=actor.itemTypes.feat[0];
  font.system.uses={value:7,spent:13};
  actor.system.spells={spell1:{level:1,max:4,value:1},spell3:{level:3,max:3,value:0},pact:{level:3,max:2,value:1}};
  assert.equal(conversions(actor,font).find(r=>r.id==="give-5").cost,7);
  assert.equal(conversions(actor,font).find(r=>r.id==="take-pact").cost,-3);
  assert.deepEqual(recoveryPlan(actor,new Map([["spell1",1],["spell3",1]]),4),{"system.spells.spell1.value":2,"system.spells.spell3.value":1});
  assert.equal(recoveryPlan(actor,new Map([["spell1",2],["spell3",1]]),4),undefined);
  assert.equal(recoveryPlan(actor,new Map([["pact",1]]),4),undefined);
  let result;
  actor.performBulkUpdate=async data=>{result=data;};
  await classRest(actor,false);
  assert.equal(result.item[0]["system.uses.spent"],9);
  const bard=mockActor("bard",5,"",["bardic-inspiration","font-of-inspiration"]);
  bard.itemTypes.feat[0].system.uses.spent=2;
  bard.performBulkUpdate=actor.performBulkUpdate;
  await classRest(bard,false);
  assert.equal(result.item[0]["system.uses.spent"],0);
  for(const mode of ["free","free-self","arcanum","pact"]) {
    const data=configureSpell({flags:{[MODULE]:{}},system:{level:6,activities:{cast:{}}}},{key:"warlock",mode});
    assert.equal(data.system.uses.max,"1");
    assert.equal(data.system.activities.cast.consumption.spellSlot,mode==="pact");
  }
});
test("sync prepares domain spells, preserves player choices, skips 2024 and never duplicates on repeat",async t=>{
  const docs=new Map();
  const spells=[["bless",1],["cure-wounds",1],["healing-word",1],["aid",2],["lesser-restoration",2],["spiritual-weapon",2]];
  const rows=spells.map(([id,n])=>({_id:srd[id],type:"spell",name:id,system:{identifier:id,level:n,source:{rules:"2014"},activities:{}}}));
  const pack={collection:"dnd5e.spells",documentName:"Item",metadata:{},getIndex:async()=>rows};
  for (const row of rows) {
    const uuid="Compendium.dnd5e.spells.Item."+row._id;
    docs.set(uuid,{...row,uuid,toObject:()=>structuredClone(row)});
  }
  rows.push({_id:"modern",type:"spell",name:"modern",system:{identifier:"command",level:1,source:{rules:"2024"}}});
  Object.assign(globalThis,{game:{packs:[pack]},ui:{notifications:{warn(){}}},fromUuid:async id=>docs.get(id),foundry:{utils:{randomID:()=>crypto.randomUUID().slice(0,16)}}});
  t.after(()=>{for(const key of ["game","ui","fromUuid","foundry"]) delete globalThis[key];});
  const actor=mockActor("cleric",1,"life");
  const sync=()=>syncSpells(actor,actor.classes.cleric);
  await sync();
  assert.equal(actor.itemTypes.spell.length,3);
  const healing=actor.itemTypes.spell.find(s=>s.system.identifier==="healing-word");
  assert.equal(healing.system.prepared,0);
  assert.equal(actor.itemTypes.spell.find(s=>s.system.identifier==="bless").system.prepared,2);
  healing.system.prepared=1;
  actor.classes.cleric.system.levels=3;
  await sync(); await sync();
  assert.equal(actor.itemTypes.spell.length,6);
  assert.equal(healing.system.prepared,1);
  actor.classes.cleric.system.levels=1;
  assert.equal(sourceAllowed(actor.itemTypes.spell.find(s=>s.system.identifier==="aid")),false);
});

test("wizard free cast requires its class, base level and preparation, with one charge per signature spell",async()=>{
  const actor=mockActor("wizard",20,"",["spell-mastery","signature-spells"]);
  const [mastery,signature]=actor.itemTypes.feat;
  const spell=(id,n)=>({id,type:"spell",system:{level:n,sourceItem:"class:wizard",prepared:1,source:{rules:"2014"}}});
  const first=spell("first",1),third=spell("third",3),other=spell("other",3);
  actor.itemTypes.spell.push(first,third,other);
  mastery.flags[MODULE].level1=first.id;
  signature.flags[MODULE].signature=[third.id,other.id];
  prepareSignature(actor,signature);
  const usage={consume:{spellSlot:true}};
  assert.ok(freeWizardCast(actor,first,usage));
  assert.equal(freeWizardCast(actor,first,{...usage,scaling:1}),undefined);
  first.system.prepared=0;
  assert.equal(freeWizardCast(actor,first,usage),undefined);
  assert.equal(third.system.prepared,2);
  assert.equal(freeWizardCast(actor,third,usage).feature,signature);
  signature.flags[MODULE].spent=[third.id];
  assert.equal(freeWizardCast(actor,third,usage),undefined);
  assert.ok(freeWizardCast(actor,other,usage));
  actor.performBulkUpdate=async data=>{assert.equal(data.item[0]._id,signature.id);};
  await classRest(actor,false);
});
test("development hooks are guarded, canceled conversions spend nothing and created slots expire on long rest",async t=>{
  const events=new Map();
  globalThis.Hooks={on:(id,fn)=>events.set(id,fn),onError:(_m,error)=>{throw error;}};
  globalThis.foundry={applications:{api:{DialogV2:{wait:async()=>null}}}};
  t.after(()=>{delete globalThis.Hooks;delete globalThis.foundry;});
  let supported=false;
  registerClasses(()=>supported);
  const actor=mockActor("sorcerer",10,"",["font-of-magic"]);
  const item=actor.itemTypes.feat[0];
  item.system.uses={value:7,spent:3};
  actor.system.spells.spell1={level:1,max:5,value:5};
  actor.flags[MODULE]={extraSlots:{spell1:1}};
  let commits=[];
  actor.performBulkUpdate=async data=>commits.push(data);
  const use=events.get("dnd5e.preUseActivity");
  assert.equal(use({item,actor},{}),undefined);
  supported=true;
  assert.equal(use({item,actor},{}),false);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(commits.length,0);
  await classRest(actor,true);
  assert.equal(commits[0].actor["system.spells.spell1.value"],4);
  assert.equal(commits[0].actor["flags."+MODULE+".-=extraSlots"],null);
});
