// Base stat blocks and level-dependent values for the same profiles are shared by
// the pack builder, the placement preview and subsequent level-up adjustments.
const construct={type:"construct",immune:["poison"],conditions:["exhaustion","poisoned"]};
const beast={type:"beast",stats:[14,14,15,8,14,11],size:"med",ac:13};
const cannon={type:"construct",stats:[10,10,10,10,10,10],size:"sm",speed:{walk:15,climb:15},ac:18,
  immune:["poison","psychic"],conditions:["blinded","charmed","deafened","exhaustion","frightened","grappled","incapacitated","invisible","paralyzed","petrified","poisoned","prone","restrained","stunned","unconscious"],icon:"artillerist"};
const hit=(name,ru,dice,damage,range=5,spell=false)=>({name,ru,dice,damage,range,spell});
export const templates={
  land:{...beast,name:"Beast of the Land",ru:"Зверь земли",icon:"beast-master",speed:{walk:40,climb:40},
    attack:hit("Maul","Растерзание","1d8 + 2 + @prof","slashing"),
    note:["After a straight 20 ft charge a hit adds 1d6 slashing and can knock prone on a failed Strength save.",
      "После разбега по прямой на 20 футов попадание наносит ещё 1к6 рубящего урона. Провал Силы сбивает с ног."]},
  sea:{...beast,name:"Beast of the Sea",ru:"Зверь моря",icon:"fathomless",speed:{walk:5,swim:60},
    attack:hit("Binding Strike","Связывающий удар","1d6 + 2 + @prof","piercing"),
    note:["Amphibious. On a hit grapple one target. Escape DC matches your spell DC.",
      "Дышит в воде и воздухе. При попадании захватывает одну цель. Сл освобождения равна Сл заклинаний хозяина."]},
  sky:{...beast,name:"Beast of the Sky",ru:"Зверь неба",icon:"swarmkeeper",size:"sm",stats:[6,16,13,8,14,11],speed:{walk:10,fly:60},
    attack:hit("Shred","Когти","1d4 + 3 + @prof","slashing"),
    note:["Flying out of reach does not provoke opportunity attacks.","При вылете из досягаемости не провоцирует атаки."]},
  steel:{...construct,name:"Steel Defender",ru:"Стальной защитник",icon:"battle-smith",ac:15,stats:[14,12,14,4,10,6],
    conditions:[...construct.conditions,"charmed"],saves:["dex","con"],skills:{ath:1,prc:2},size:"med",speed:{walk:40},
    attack:hit("Force-Empowered Rend","Силовой разрыв","1d8 + @prof","force"),
    note:["Use your reaction against an adjacent attacker targeting another creature. Repair a construct or object three times per day.",
      "Реакцией помешайте соседнему противнику атаковать другую цель. Трижды в день можно починить конструкта или предмет."]},
  homunculus:{...construct,name:"Homunculus Servant",ru:"Слуга-гомункул",icon:"arcane-trickster",ac:13,stats:[4,15,12,10,10,7],
    saves:["dex"],skills:{prc:2,ste:1},size:"tiny",speed:{walk:20,fly:30},
    attack:hit("Force Strike","Силовой удар","1d4 + @prof","force",30),
    note:["Evasion. Deliver a touch spell with a reaction within 120 ft of your creator.",
      "Увёртливость. Реакцией передайте заклинание с дистанцией касания в 120 футах от создателя."]},
  wildfire:{name:"Wildfire Spirit",ru:"Дух дикого огня",type:"elemental",icon:"wildfire",ac:13,stats:[10,14,14,13,15,11],size:"sm",
    immune:["fire"],conditions:["charmed","frightened","grappled","prone","restrained"],speed:{walk:30,fly:30,hover:true},
    attack:hit("Flame Seed","Огненное семя","1d6 + @prof","fire",60),
    note:["Teleport with willing nearby allies up to 15 ft. Other adjacent creatures save against fire.",
      "Телепортируйтесь с согласными союзниками до 15 футов. Остальные соседние существа спасаются от огня."]},
  drake:{name:"Drake Companion",ru:"Дракончик",type:"dragon",book:"FTD",icon:"drakewarden",ac:14,stats:[16,12,15,8,14,8],size:"sm",
    saves:["dex","wis"],speed:{walk:40},attack:hit("Bite","Укус","1d6 + @prof","piercing"),
    note:["After another creature hits with a weapon within 30 ft, use a reaction to add 1d6 of the chosen element.",
      "Когда другое существо в 30 футах попадает оружием, реакцией добавьте 1к6 урона выбранной стихии."]},
  ballista:{...cannon,name:"Force Ballista",ru:"Силовая баллиста",attack:hit("Force shot","Силовой выстрел","2d8","force",120,true),
    note:["On a hit push a creature up to 5 ft away from the cannon.","При попадании можно оттолкнуть существо от пушки на 5 футов."]},
  flame:{...cannon,name:"Flamethrower",ru:"Огнемёт",note:["A 15 ft cone of fire. Dexterity halves damage.","Конус огня 15 футов. Ловкость уменьшает урон вдвое."]},
  protector:{...cannon,name:"Protector",ru:"Защитник",note:["Grant temporary HP to the cannon and selected creatures within 10 ft.","Дайте временные хиты пушке и выбранным существам в 10 футах."]}
};
export const companions={
  "primal-companion":{key:"ranger",profiles:["land","sea","sky"]},
  "rangers-companion":{key:"ranger",profiles:["beast"]},
  "drake-companion":{key:"ranger",profiles:["drake"],payment:"daily"},
  "steel-defender":{key:"artificer",profiles:["steel"]},
  "homunculus-servant":{key:"artificer",profiles:["homunculus"]},
  "eldritch-cannon":{key:"artificer",profiles:["ballista","flame","protector"],payment:"daily",duration:3600},
  "summon-wildfire-spirit":{key:"druid",profiles:["wildfire"],payment:"shape",duration:3600},
  "wild-companion":{key:"druid",profiles:["familiar"],payment:"shape"}
};
export function companionStats(id,l,pb,mod,base={}) {
  if (id==="beast") return {hp:Math.max(base.hp,4*l),ac:base.ac+pb};
  if (id==="familiar") return {};
  const t=templates[id],speed={...t.speed};
  let hp,ac=t.ac,size=t.size;
  if (t.type==="beast") {
    hp=5+(id==="sky"?4:5)*l;
    ac+=pb;
  } else if (id==="steel") {
    hp=2+mod+5*l;
    if (l>=15) ac+=2;
  } else if (id==="homunculus") hp=1+mod+l;
  else if (id==="wildfire") hp=5+5*l;
  else if (id==="drake") {
    hp=5+5*l;
    ac+=pb;
    if (l>=7) {speed.fly=40;size=l>=15?"lg":"med";}
  } else hp=5*l;
  return {hp:Math.max(1,hp),ac,size,speed,attack:id==="drake"?pb+3:pb+mod,dc:8+pb+mod,
    bonusDice:id==="drake"?(l>=15?2:l>=7?1:0):0,cannonDice:l>=9?3:2};
}
