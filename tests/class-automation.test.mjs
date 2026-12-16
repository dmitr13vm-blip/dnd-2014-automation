import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync,readdirSync } from "node:fs";
import { MODULE,meta } from "../scripts/classes/shared.mjs";
import { content } from "../scripts/generated/content.mjs";
import { lists,srd,catalogue } from "../scripts/generated/classes.mjs";
import { configureSpell, syncSpells, indexSpells, registerSpellFollowups } from "../scripts/classes/spells.mjs";
import { beastCasting, eligibleForm, excessDamage, legacyShapeSettings, shape, revert, registerShapes } from "../scripts/classes/shapes.mjs";
import { companionStats,templates } from "../scripts/classes/companions.mjs";
import { companionMenu,companionFeatures,belongsTo,statChanges } from "../scripts/classes/summons.mjs";
import { acceptsInfusion,activeInfusions,fitsInfusions,enhance,infusionPassives,dawnInfusions } from "../scripts/classes/infusions.mjs";
import { absorbWard,defenses,rechargeWard,registerDefenses } from "../scripts/classes/defenses.mjs";
import { queueDamage } from "../scripts/damage.mjs";
import { classRest } from "../scripts/classes/resources.mjs";

import { classStrikes } from "../scripts/classes/strikes.mjs";
import { castingRequirements } from "../scripts/paladin/casting-components.mjs";
import { freeWizardCast, prepareSignature } from "../scripts/classes/wizard.mjs";

const packs=new Map();
function read(name) {
  if (!packs.has(name)) {
    const dir=new URL("../packs/_source/"+name+"-2014/",import.meta.url);
    packs.set(name,readdirSync(dir).filter(n=>n.endsWith(".json")).map(n=>JSON.parse(readFileSync(new URL(n,dir),"utf8"))));
  }
  return packs.get(name);
}
function actorFor(key,l,path,...ids) {
  const docs=read(key);
  const a={uuid:"Actor.A",id:"A",type:"character",isOwner:true,flags:{},items:[],itemTypes:{feat:[],class:[],subclass:[]},
    classes:{},statuses:new Set(),getFlag(m,k){return this.flags?.[m]?.[k];},
    system:{attributes:{prof:Math.ceil(l/4)+1,hp:{value:38,max:38,temp:2}},abilities:{int:{mod:4},wis:{mod:3}},
      spells:{spell1:{level:1,max:4,value:3}},traits:{dr:{value:new Set()}}}};
  a.system.parent=a;
  a.items.get=id=>a.items.find(i=>i.id===id);
  a.items.has=id=>!!a.items.get(id);
  const attach=d=>{
    assert.ok(d,key+"/"+ids);
    const i={...structuredClone(d),actor:a,id:d._id,uuid:a.uuid+".Item."+d._id,isOwner:true,
      getFlag(m,k){return this.flags[m]?.[k];},toObject:()=>structuredClone(d),
      async update(changes){
        for (const [k,v] of Object.entries(changes)) {
          if (k==="system.uses.spent") {this.system.uses.spent=v;this.system.uses.value=Number(this.system.uses.max)-v;}
          if (k==="flags."+MODULE+".ward") this.flags[MODULE].ward=v;
        }
      }};
    if (i.system.uses) i.system.uses.value=Number(i.system.uses.max);
    a.itemTypes[d.type].push(i);
    a.items.push(i);
    return i;
  };
  a.classes[key]=attach(docs.find(i=>i.type==="class"));
  a.classes[key].system.levels=l;
  if (path) attach(docs.find(i=>i.type==="subclass" && meta(i).path===path));
  for (const id of ids) attach(docs.find(i=>i.type==="feat" && meta(i).id===id && (!meta(i).path || meta(i).path===path)));
  return a;
}
function setup(policy={}) {
  const events=new Map(),answers=[];
  globalThis.game={users:[],user:{id:"u",isGM:true},time:{worldTime:3600},combats:{active:null},packs:[],actors:[],
    settings:{get:(_m,k)=>k==="sourcePolicy"?policy:k==="transformationSettings"?new class Setting {}:undefined}};
  globalThis.ui={notifications:{warn(){},info(){}}};
  globalThis.foundry={utils:{randomID:()=>"abc"},applications:{api:{DialogV2:{wait:async()=>answers.shift()}}}};
  globalThis.Hooks={on:(name,fn)=>events.set(name,fn),off:name=>events.delete(name),onError:(_m,e)=>{throw e;}};
  return {events,answers};
}
afterEach(()=>{for (const k of ["game","ui","foundry","Hooks","fromUuid","fromUuidSync","CONFIG","canvas","Roll"]) delete globalThis[k];});
const wolf={name:"Wolf",uuid:"Actor.wolf",visible:true,type:"npc",system:{identifier:"wolf",source:{rules:"2014",book:"MM"},
  attributes:{movement:{speeds:{walk:40}}},details:{cr:"1/4",type:{value:"beast"}},traits:{size:"med"}}};
test("2014 form filters handle fractions, movement, familiar limits, legacy index fields, books and elementals",()=>{
  const policy={books:{}};
  setup(policy);
  const limits={cr:.25,medium:true,fly:false,swim:false},doc=structuredClone(wolf);
  assert.ok(eligibleForm(doc,limits));
  assert.equal(eligibleForm(doc,{...limits,familiar:true}),false);
  doc.system.attributes.movement={fly:30};
  assert.equal(eligibleForm(doc,limits),false);
  assert.ok(eligibleForm(doc,{...limits,fly:true}));
  doc.system.details.type.value="elemental";
  assert.equal(eligibleForm(doc,{elemental:true}),false);
  doc.system.identifier="air-elemental";
  assert.ok(eligibleForm(doc,{elemental:true}));
  policy.books.MM=false;
  assert.equal(eligibleForm(doc,{elemental:true}),false);
  doc.system.source={rules:"2024"};
  assert.equal(eligibleForm(doc,{elemental:true}),false);
  assert.ok(!legacyShapeSettings(false).keep.includes("hp"));
  assert.ok(legacyShapeSettings(true).keep.includes("spells"));
});
test("shape only spends on success, passes legacy settings and captures the exact transformed actor",async()=>{
  const {events,answers}=setup();
  registerShapes(()=>true);
  const actor=actorFor("druid",3,null,"wild-shape"),[item]=actor.itemTypes.feat;
  game.actors.push(wolf);
  globalThis.fromUuid=async()=>wolf;
  globalThis.fromUuidSync=()=>actor;
  answers.push([wolf.uuid],null);
  await shape(actor,item);
  assert.equal(item.system.uses.spent,0);
  answers.push([wolf.uuid],new FormData());
  actor.transformInto=async()=>{throw new Error("cancelled");};
  await assert.rejects(shape(actor,item),/cancelled/);
  assert.equal(item.system.uses.spent,0);
  answers.push([wolf.uuid],new FormData());
  actor.transformInto=async source=>{
    const temp={flags:{},system:{attributes:{hp:{}}},isPolymorphed:true};
    events.get("dnd5e.transformActorV2")(actor,source,temp);
    events.get("createActor")(temp);
    assert.equal(temp.flags[MODULE].wildShape.expires,7200);
    assert.equal(temp.system.attributes.hp.temp,2);
    return [];
  };
  await shape(actor,item);
  assert.equal(item.system.uses.spent,1);
});
test("excess damage excludes temporary HP and restores the spent slot count exactly once",async()=>{
  setup();
  const base=actorFor("druid",5,"moon");
  const actor={isOwner:true,isPolymorphed:true,flags:{dnd5e:{originalActor:base.id},[MODULE]:{wildShape:{original:base.uuid}}},
    system:{spells:{spell1:{level:1,max:4,value:1}}},revertOriginalForm:async()=>base};
  globalThis.fromUuidSync=()=>base;
  const calls=[];
  base.update=async data=>calls.push(data);
  base.applyDamage=async (n,options)=>calls.push([n,options]);
  await revert(actor,excessDamage({value:8,temp:2},17));
  assert.deepEqual(calls,[{"system.spells.spell1.value":1},[7,{ignore:true}]]);
  assert.equal(excessDamage({value:8,temp:2},4),0);
});
test("all ten companion profiles have native activities and stable bilingual actor references",()=>{
  const pack=read("companions");
  assert.equal(pack.length,10);
  for (const doc of pack) {
    const id=doc.flags[MODULE].companion;
    assert.ok(templates[id]);
    assert.equal(doc.prototypeToken.actorLink,false);
    assert.equal(content["companions-2014"][doc._id].key,"npc:companion-"+id);
    assert.ok(doc.items.length);
    for(const i of doc.items) {
      assert.equal(i._key,"!actors.items!"+doc._id+"."+i._id);
      assert.ok(Object.values(i.system.activities).length);
    }
  }
  assert.equal(companionStats("sky",5,3,4).hp,25);
  assert.equal(companionStats("sea",5,3,4).ac,16);
  assert.equal(companionStats("steel",15,5,4).ac,17);
  assert.equal(companionStats("steel",15,5,4).hp,81);
  assert.equal(companionStats("drake",7,3,3).speed.fly,40);
  assert.equal(companionStats("drake",15,5,3).bonusDice,2);
  assert.equal(companionStats("ballista",9,4,4).cannonDice,3);
  assert.equal(companionStats("homunculus",4,2,4).hp,9);
});
test("token previews are reversible, cancellation is free, linked prototypes are refused and successful placement spends once",async()=>{
  const {events,answers}=setup();
  const actor=actorFor("artificer",9,"artillerist","eldritch-cannon");
  const [feature]=actor.itemTypes.feat;
  const scene={tokens:[]};
  globalThis.canvas={scene};
  let mode="cancel";
  globalThis.CONFIG={Item:{documentClass:class {
    constructor(data,{parent}) {
      assert.equal(parent,actor);
      const activity=Object.values(data.system.activities)[0];
      assert.match(activity.profiles[0].uuid,/companions-2014\.Actor\./);
      const temp={canSummon:true,placeSummons:async()=>{
        if (mode==="cancel") return [];
        const actorUpdates={items:[]},tokenUpdates={};
        const doc={prototypeToken:{actorLink:mode==="linked"},system:{attributes:{hp:{value:1,max:1}}},items:[]};
        const result=events.get("dnd5e.preSummonToken")(temp,{}, {actor:doc,actorUpdates,tokenUpdates});
        if (mode==="linked") {assert.equal(result,false);return [];}
        assert.equal(actorUpdates["system.attributes.hp.max"],45);
        assert.equal(tokenUpdates["flags."+MODULE+".companion"].expires,7200);
        return [{}];
      }};
      this.system={activities:new Map([[activity._id,temp]])};
    }
    prepareFinalAttributes(){}
  }}};
  for (mode of ["cancel","linked","place"]) {
    const data=new FormData();
    data.set("profile","ballista");data.set("cost",feature.id);
    answers.push(data);
    await companionMenu(actor,"artificer");
    assert.equal(events.has("dnd5e.preSummonToken"),false);
    assert.equal(feature.system.uses.spent,mode==="place"?1:0);
  }
  const token={flags:{[MODULE]:{companion:{owner:actor.uuid,feature:feature.id}}},actor:{flags:{dnd5e:{summon:{origin:feature.uuid}}}}};
  assert.ok(belongsTo(token,feature));
  token.actorLink=true;
  assert.equal(belongsTo(token,feature),false);
});
test("companion recalculation keeps wounds and never revives or stacks a PHB beast bonus",()=>{
  const a=actorFor("ranger",7,"beast-master","rangers-companion","primal-companion");
  assert.equal(companionFeatures(a,"ranger").length,1);
  assert.equal(meta(companionFeatures(a,"ranger")[0]).id,"primal-companion");
  const doc={system:{attributes:{hp:{value:11,max:20}},skills:{prc:{value:1,roll:{bonus:"2"}}}},items:[]};
  const mark={id:"beast",base:{ac:13,hp:11,moves:{}}};
  const calc=()=>statChanges(a.itemTypes.feat[0],doc,mark,true).actor;
  assert.equal(calc()["system.attributes.hp.value"],19);
  assert.equal(calc()["system.attributes.ac.override"],16);
  assert.equal(calc()["system.skills.prc.roll.bonus"],"2 + 3");
  doc.system.skills.prc.roll.bonus="2 + 3";
  doc.system.attributes.hp.value=0;
  assert.equal(calc()["system.skills.prc.roll.bonus"],"2 + 3");
  assert.equal(calc()["system.attributes.hp.value"],0);
});
test("infusion eligibility, armorer extension, armor/attack scaling and class/source removal are reversible",()=>{
  const policy={books:{}};
  setup(policy);
  const a=actorFor("artificer",10,null,"infuse-item","resistant-armor");
  const gear={type:"equipment",id:"armor",system:{equipped:true,attuned:true,armor:{value:16},type:{value:"heavy"},properties:new Set()}};
  assert.ok(acceptsInfusion("resistant-armor",gear));
  const raw=structuredClone(gear.system);
  enhance(gear.system,"enhanced-defense",10);
  assert.equal(gear.system.armor.magicalBonus,"2");
  assert.equal(acceptsInfusion("resistant-armor",gear),false);
  assert.equal(raw.armor.magicalBonus,undefined);
  gear.system=raw;
  a.items.push(gear);
  const feature=a.itemTypes.feat[1];
  gear.flags={[MODULE]:{infusion:{feature:feature.id,owner:a.uuid,id:"resistant-armor",element:"fire"}}};
  assert.equal(activeInfusions(a)[0].feature,feature);
  infusionPassives(a.system);
  assert.ok(a.system.traits.dr.value.has("fire"));
  policy.books.TCE=false;
  assert.equal(activeInfusions(a).length,0);
  policy.books.TCE=true;
  a.itemTypes.feat.pop();
  assert.equal(activeInfusions(a).length,0);
  assert.equal(fitsInfusions(5,1,4,true),true);
  assert.equal(fitsInfusions(6,1,4,true),false);
  assert.equal(fitsInfusions(6,2,4,true),true);
  assert.equal(fitsInfusions(5,2,4,false),false);
  const weapon={type:"weapon",system:{properties:new Set(["amm","lod"]),attuned:true,type:{value:"martialR"}}};
  assert.ok(acceptsInfusion("repeating-shot",weapon));
  enhance(weapon.system,"repeating-shot",3);
  assert.equal(weapon.system.magicalBonus,"1");
  assert.equal(weapon.system.properties.has("lod"),false);
});
test("dawn restores spent charges up to their maximum",async()=>{
  const a=actorFor("artificer",4,null,"infuse-item","mind-sharpener");
  a.items.push({id:"robe",flags:{[MODULE]:{infusion:{feature:a.itemTypes.feat[1].id,owner:a.uuid,id:"mind-sharpener",spent:2}}}});
  globalThis.Roll=class { async evaluate(){return {total:4};} };
  let update;
  a.updateEmbeddedDocuments=async(_kind,rows)=>{update=rows;};
  await dawnInfusions(a);
  assert.deepEqual(update,[{_id:"robe",["flags."+MODULE+".infusion.spent"]:0}]);
});
test("Arcane Ward absorbs before resistance, recharges by spell level and expires after long rest",async()=>{
  const a=actorFor("wizard",6,"abjuration","arcane-ward");
  const [ward]=a.itemTypes.feat;
  ward.flags[MODULE].ward=true;
  ward.system.uses={max:16,spent:11,value:5};
  const parts=[{type:"cold",value:6},{type:"fire",value:12}];
  const reduced=await absorbWard(a,parts,{multiplier:0.5});
  assert.deepEqual(reduced.map(p=>p.value),[0,8]);
  assert.equal(ward.system.uses.spent,16);
  await rechargeWard(a,3);
  assert.equal(ward.system.uses.spent,10);
  a.performBulkUpdate=async({item})=>assert.equal(item[0]["flags."+MODULE+".-=ward"],null);
  await classRest(a,true);
});
test("queued Ward replay applies only the remainder and skips another round of Ward processing",async()=>{
  const {events}=setup();
  registerDefenses(()=>true);
  const a=actorFor("wizard",6,"abjuration","arcane-ward"),[ward]=a.itemTypes.feat;
  ward.flags[MODULE].ward=true;ward.system.uses={max:16,spent:11,value:5};
  const parts=[{type:"cold",value:12}];
  a.calculateDamage=rows=>({amount:Math.floor(rows[0].value/2)});
  let calls=0;
  a.applyDamage=async (rows,opts)=>{
    calls++;
    assert.equal(rows[0].value,7);
    assert.equal(events.get("dnd5e.preApplyDamage")(a,3,{},opts),undefined);
  };
  await queueDamage(a,{},async opts=>{
    events.get("dnd5e.preCalculateDamage")(a,parts,opts);
    assert.equal(events.get("dnd5e.preApplyDamage")(a,6,{},opts),false);
  });
  assert.equal(calls,1);
});
test("Uncanny Dodge needs a visible attack and an available reaction for both legacy classes",()=>{
  setup();
  for (const a of [actorFor("rogue",5,null,"uncanny-dodge"),actorFor("ranger",15,"hunter","uncanny-dodge")]) {
    const parent={walls:[]},source={parent,actor:{statuses:new Set()}};
    a.isToken=true;a.token={actor:a,parent};
    const options={originatingMessage:{type:"attack",getAssociatedToken:()=>source}};
    assert.equal(defenses(a,options)[0].id,"dodge");
    assert.deepEqual(defenses(a,{}),[]);
    source.hidden=true;
    assert.deepEqual(defenses(a,options),[]);
    source.hidden=false;
    a.statuses.add("noReactions");
    assert.deepEqual(defenses(a,options),[]);
  }
});
test("all list and subclass spell IDs have a 2014 reference, with independent saves after combined attacks",()=>{
  const extra=read("class-spells");
  assert.equal(extra.length,182);
  const available=new Set([...Object.keys(srd),...extra.concat(read("paladin-spells")).map(d=>d.system.identifier)]);
  for (const id of Object.keys(lists)) assert.ok(available.has(id),id);
  for (const c of Object.values(catalogue)) for (const path of Object.values(c.subclasses)) {
    for(const [,group] of path.spells??[]) for(const id of Object.values(group).flat()) assert.ok(available.has(id),id);
  }
  for(const d of extra) {
    assert.equal(d.system.source.rules,"2014");
    const activities=Object.values(d.system.activities);
    assert.equal(activities.filter(a=>a.consumption.spellSlot).length,Number(d.system.level>0));
    for (const a of activities) for(const p of a.damage?.parts??[]) {
      assert.ok(p.types.length && (p.denomination || p.custom?.formula),d.name);
    }
  }
  for (const id of ["ice-knife","ray-of-sickness"]) {
    const item=extra.find(d=>d.system.identifier===id);
    assert.deepEqual(Object.values(item.system.activities).map(a=>a.type),["attack","save"]);
  }
});
test("spell index respects official sources and cannot be shadowed by a world item",async()=>{
  const policy={books:{}};
  setup(policy);
  const extra=read("class-spells");
  const hex=extra.find(d=>d.system.identifier==="hex");
  game.packs=[{collection:MODULE+".class-spells-2014",documentName:"Item",metadata:{},getIndex:async()=>extra}];
  game.items=[{...hex,visible:true,uuid:"Item.custom"}];
  const index=await indexSpells();
  assert.equal(index.size,181);
  assert.equal(index.get("hex").uuid,"Compendium."+MODULE+".class-spells-2014.Item."+hex._id);
  assert.equal(index.has("linked-glyphs"),false);
  policy.books.AITFRAVT=true;
  assert.equal((await indexSpells()).size,182);
  policy.books.TCE=false;
  const limited=await indexSpells();
  assert.equal(limited.has("mind-sliver"),false);
  assert.ok(limited.has("absorb-elements"));
});

function strikeScene(actor) {
  const {answers}=setup();
  const scene={tokens:[],grid:{isGridless:true,units:"ft",measurePath:([a,b])=>({distance:Math.abs(a.x-b.x)})}};
  const token=(id,x,owner)=>({id,x,y:0,parent:scene,actor:owner??{statuses:new Set()},getSize:()=>({width:0,height:0})});
  const source=token("self",0,actor),target=token("other",10),ally=token("ally",15);
  scene.tokens.push(source,target,ally);
  globalThis.fromUuidSync=()=>target;
  const rolls=[{hasAdvantage:true,hasDisadvantage:false,isCritical:true}];
  const attack={isContentVisible:true,getAssociatedToken:()=>source,rolls,system:{mode:"melee"}};
  const item={type:"weapon",system:{type:{value:"simpleM"},properties:new Set(["fin","mgc"]),
    damage:{base:{types:new Set(["piercing"])}},source:{rules:"2014"}}};
  const activity={item,actor,getActionType:()=>"mwak"};
  const combat=game.combats.active={id:"c",started:true,round:1,turn:0,
    turns:[{actor,tokenId:"self",id:"a"},{actor:target.actor,tokenId:"other",id:"b"}]};
  for (const feature of actor.itemTypes.feat) feature.setFlag=async(m,k,v)=>{feature.flags[m][k]=v;};
  const pick=type=>{const data=new FormData();data.set("damageType",type);answers.push(data);};
  return {combat,item,roll:rolls[0],ally,pick,answers,attempt:()=>classStrikes(attack,activity,[{name:"Target",token:"target"}])};
}
test("Sneak Attack preserves critical handling and weapon properties, spends on rolled damage, and refreshes on another turn",async()=>{
  const actor=actorFor("rogue",7,null,"sneak-attack");
  const {attempt,pick,answers,combat,roll,item}=strikeScene(actor);
  answers.push(null);
  assert.deepEqual(await attempt(),[]);
  pick("piercing");
  const [unrolled]=await attempt();
  assert.deepEqual(unrolled.roll.parts,["4d6"]);
  assert.deepEqual(unrolled.roll.options.properties,["mgc"]);
  pick("piercing");
  const [confirmed]=await attempt();
  await confirmed.commit();
  pick("piercing");
  assert.deepEqual(await attempt(),[]);
  combat.turn=1;
  roll.hasAdvantage=false;roll.hasDisadvantage=true;
  assert.deepEqual(await attempt(),[]);
  roll.hasDisadvantage=false;
  item.system.properties.delete("fin");
  assert.deepEqual(await attempt(),[]);
  item.system.type.value="martialR";
  assert.equal((await attempt()).length,1);
  item.system.source.rules="2024";
  pick("piercing");
  assert.deepEqual(await attempt(),[]);
});
test("Sneak Attack checks for a nearby active creature when the roll has no advantage",async()=>{
  const {attempt,pick,ally,roll}=strikeScene(actorFor("rogue",1,null,"sneak-attack"));
  roll.hasAdvantage=false;
  pick("piercing");
  ally.x=16;
  assert.deepEqual(await attempt(),[]);
  ally.x=15;ally.actor.statuses.add("incapacitated");
  assert.deepEqual(await attempt(),[]);
  ally.actor.statuses.clear();
  assert.equal((await attempt())[0].roll.parts[0],"1d6");
});
test("Divine Strike is limited to the cleric's own turn and Blessed Strikes replaces it until next turn",async()=>{
  const a=actorFor("cleric",14,"nature","divine-strike");
  const scene=strikeScene(a);
  scene.combat.turn=1;
  scene.pick("cold");
  assert.deepEqual(await scene.attempt(),[]);
  scene.combat.turn=0;
  const [rider]=await scene.attempt();
  assert.deepEqual(rider.roll.parts,["2d8"]);
  assert.equal(rider.roll.options.type,"cold");
  await rider.commit();
  scene.pick("fire");
  assert.deepEqual(await scene.attempt(),[]);
  const b=actorFor("cleric",14,"life","divine-strike","blessed-strikes");
  const next=strikeScene(b);
  next.pick("radiant");
  const rows=await next.attempt();
  assert.equal(rows.length,1);
  assert.deepEqual(rows[0].roll.parts,["1d8"]);
  await rows[0].commit();
  next.combat.turn=1;
  next.pick("radiant");
  assert.deepEqual(await next.attempt(),[]);
  next.combat.round++;
  next.combat.turn=0;
  assert.equal((await next.attempt()).length,1);
});
test("Beast Spells and Archdruid distinguish other classes, mundane, consumed and priced components",()=>{
  setup();
  const a=actorFor("druid",18,"moon","wild-shape","beast-spells","archdruid");
  a.isPolymorphed=true;
  a.flags[MODULE]={wildShape:{original:a.uuid}};
  const spell={type:"spell",system:{sourceItem:"class:wizard",source:{rules:"2014"},properties:new Set(["vocal","somatic"]),materials:{}}};
  assert.ok(!beastCasting(a,spell));
  spell.system.sourceItem="class:druid";
  assert.ok(beastCasting(a,spell));
  spell.system.properties.add("material");
  assert.ok(!beastCasting(a,spell));
  a.classes.druid.system.levels=20;
  assert.ok(beastCasting(a,spell));
  a.statuses.add("silenced");
  assert.deepEqual(castingRequirements({item:spell,actor:a}).errors,[]);
  spell.system.materials.cost=10;
  assert.ok(!beastCasting(a,spell));
  spell.system.materials={consumed:true};
  assert.ok(!beastCasting(a,spell));
  a.isPolymorphed=false;
  assert.equal(castingRequirements({item:spell,actor:a}).errors[0].key,"CastMissingMaterial");
});
test("a modern spell on the sheet cannot suppress a Legacy grant, and a stale index cannot issue a revised spell",async()=>{
  setup();
  const a=actorFor("cleric",1,"life");
  const spell=(id,rules)=>({_id:srd[id],name:id,type:"spell",system:{level:1,source:{rules},identifier:id,sourceItem:"class:cleric"}});
  const old=spell("bless","2024");
  a.itemTypes.spell=[old];
  const source=[spell("bless","2014"),spell("cure-wounds","2014")];
  let scanned=false;
  game.packs=[{collection:"ext.new",documentName:"Item",metadata:{flags:{dnd5e:{rulesVersion:"modern"}}},
    getIndex:async()=>{scanned=true;return source;}},
    {collection:"ext.old",documentName:"Item",metadata:{},getIndex:async()=>{scanned=true;return source;}},
    {collection:"dnd5e.spells",documentName:"Item",metadata:{},getIndex:async()=>source}];
  globalThis.fromUuid=async uuid=>{
    const id=source.find(d=>uuid.endsWith(d._id)).system.identifier;
    const row=spell(id,id==="bless"?"2014":"2024");
    return {...row,uuid,toObject:()=>structuredClone(row)};
  };
  a.createEmbeddedDocuments=async(_kind,rows)=>a.itemTypes.spell.push(...rows);
  await syncSpells(a,a.classes.cleric);
  await syncSpells(a,a.classes.cleric);
  assert.equal(scanned,false);
  assert.equal(a.itemTypes.spell.length,2);
  assert.equal(a.itemTypes.spell[0],old);
  assert.equal(a.itemTypes.spell[1].system.source.rules,"2014");
  assert.equal(a.itemTypes.spell[1].system.identifier,"bless");
});
test("revised signatures cannot gain free preparation or casting, and follow-ups never spend another grant",()=>{
  const a=actorFor("wizard",20,null,"signature-spells");
  const feature=a.itemTypes.feat[0];
  const spell={id:"s",type:"spell",system:{sourceItem:"class:wizard",level:3,prepared:0,source:{rules:"2024"}}};
  a.itemTypes.spell=[spell];
  feature.flags[MODULE].signature=["s"];
  prepareSignature(a,feature);
  assert.equal(spell.system.prepared,0);
  spell.system.prepared=2;
  assert.equal(freeWizardCast(a,spell,{consume:{spellSlot:true}}),undefined);
  const ice=structuredClone(read("class-spells").find(s=>s.system.identifier==="ice-knife"));
  configureSpell(ice,{key:"warlock",mode:"daily"});
  const [cast,follow]=Object.values(ice.system.activities);
  assert.equal(cast.consumption.targets.length,1);
  assert.deepEqual(follow.consumption.targets,[]);
  assert.equal(follow.consumption.spellSlot,false);
});

test("upcast follow-ups reuse the latest successful scaling on that spell and do not spend a second slot",()=>{
  const {events}=setup();
  registerSpellFollowups(()=>true);
  const item=structuredClone(read("class-spells").find(s=>s.system.identifier==="ice-knife"));
  item.actor={isOwner:true}; item.id=item._id;
  item.system.activities=Object.values(item.system.activities);
  const [cast,follow]=item.system.activities;
  const updates={item:[{_id:item.id,"system.uses.spent":1}]};
  const record=events.get("dnd5e.activityConsumption");
  record({...cast,item},{consume:false,scaling:2},{},updates);
  const key="flags."+MODULE+".lastScaling";
  assert.equal(updates.item[0][key],undefined);
  record({...cast,item},{consume:{spellSlot:true},scaling:2},{},updates);
  assert.equal(updates.item.length,1);
  assert.equal(updates.item[0][key],2);
  item.flags[MODULE].lastScaling=2;
  const usage={spell:{slot:"spell1"},consume:{spellSlot:false},scaling:0};
  events.get("dnd5e.preUseActivity")({...follow,item},usage);
  assert.equal(usage.scaling,2);
  assert.equal(usage.spell.slot,undefined);
  assert.equal(usage.consume.spellSlot,false);
  assert.equal(follow.target.template.size,"5");
  assert.equal(follow.duration.concentration,false);
  record({...cast,item},{consume:{spellSlot:true},scaling:0},{},updates);
  assert.equal(updates.item[0][key],0);
});

test("ranger companion bonus excludes Foundry's transient base dice and keeps attacks on distinct items independent",()=>{
  const a=actorFor("ranger",7,"beast-master","rangers-companion");
  const mark={id:"beast",base:{ac:13,hp:11,moves:{}}};
  const doc={system:{attributes:{hp:{max:11,value:11}}},items:["bite","claw"].map((id,i)=>({
    id,system:{activities:[{id:"attack",type:"attack",attack:{bonus:String(i)},damage:{parts:[
      {base:true,types:new Set([i?"slashing":"piercing"])},
      {types:new Set(["poison"]),toObject:()=>({number:1,denomination:6,types:["poison"]})}
    ]}}]}
  }))};
  const recalc=()=>statChanges(a.itemTypes.feat[0],doc,mark,true).item;
  for (const [i,row] of recalc().entries()) {
    const parts=row["system.activities.attack.damage.parts"];
    assert.equal(parts.length,2);
    assert.deepEqual(parts[0].types,["poison"]);
    assert.deepEqual(parts[1].types,[i?"slashing":"piercing"]);
    assert.equal(parts[1].custom.formula,"3");
    assert.equal(row["system.activities.attack.attack.bonus"],i+" + 3");
  }
  a.system.attributes.prof=4;
  assert.equal(recalc()[0]["system.activities.attack.attack.bonus"],"0 + 4");
});
