import { invocations } from "../../scripts/feats/invocation-data.mjs";
const parse = str => str.trim().split("\n").map(line => line.split("|"));
const styles = parse(`
archery|Archery|Стрельба|+2 to ranged weapon attacks.|+2 к атакам дальнобойным оружием.
defense|Defense|Оборона|+1 AC in armor.|+1 КД в доспехах.
dueling|Dueling|Дуэлянт|+2 damage with one melee weapon held in one hand and no other weapon.|+2 урона единственным одноручно удерживаемым рукопашным оружием.
great-weapon-fighting|Great Weapon Fighting|Сражение большим оружием|Reroll each weapon die showing 1 or 2 once when using two hands with a two-handed or versatile melee weapon.|Один раз перебрасывайте единицы и двойки на костях урона двуручного или универсального рукопашного оружия при удержании двумя руками.
protection|Protection|Защита|Use a shield and reaction to impose disadvantage on one attack against an adjacent ally.|Реакцией со щитом дайте помеху одной атаке по союзнику в 5 футах.
two-weapon-fighting|Two-Weapon Fighting|Сражение двумя оружиями|Add your ability modifier to damage of the off-hand attack.|Добавляйте модификатор характеристики к урону второй руки.
blind-fighting|Blind Fighting|Слепой бой|Blindsight 10 ft.|Слепое зрение 10 футов.|TCE
interception|Interception|Перехват|Reduce damage to another target within 5 ft by 1d10 + proficiency using a reaction.|Реакцией уменьшите урон соседней цели на 1к10 + бонус мастерства.|TCE
thrown-weapon-fighting|Thrown Weapon Fighting|Бой метательным оружием|Draw as part of the attack. +2 damage on ranged hits with thrown weapons.|Извлекайте оружие при атаке. +2 к урону при метании.|TCE
superior-technique|Superior Technique|Превосходная техника|Learn a maneuver and gain a d6 superiority die per short rest.|Один приём и одна кость превосходства к6 за короткий отдых.|TCE
unarmed-fighting|Unarmed Fighting|Безоружный бой|Unarmed die d6 or d8 with both hands free. Deal d4 to a grappled target at turn start.|Безоружная атака к6 либо к8 без оружия и щита. В начале хода захваченной цели можно нанести к4.|TCE
druidic-warrior|Druidic Warrior|Воин-друид|Learn two druid cantrips as ranger spells.|Выберите два заговора друида. Для вас это заклинания следопыта.|TCE`);
const meta = parse(`
careful|Careful Spell|Аккуратное заклинание|1|Allies automatically save|Союзники автоматически проходят спасбросок
distant|Distant Spell|Дальнее заклинание|1|Double range or turn touch into 30 ft|Удвойте дистанцию или замените касание на 30 футов
empowered|Empowered Spell|Усиленное заклинание|1|Reroll up to Charisma modifier damage dice|Перебросьте кости урона в пределах модификатора Харизмы
extended|Extended Spell|Продлённое заклинание|1|Double duration up to 24 hours|Удвойте длительность до предела в сутки
heightened|Heightened Spell|Повышенное заклинание|3|One target has disadvantage on its first save|Одна цель получает помеху на первый спасбросок
quickened|Quickened Spell|Ускоренное заклинание|2|Change one action into one bonus action|Сократите действие до бонусного
subtle|Subtle Spell|Неуловимое заклинание|1|Omit verbal and somatic components|Исключите вербальные и соматические компоненты
twinned|Twinned Spell|Удвоенное заклинание|1+|Target one more creature. Cost equals spell level, minimum one|Добавьте вторую цель. Цена равна кругу, минимум один
seeking|Seeking Spell|Ищущее заклинание|2|Reroll a missed spell attack|Перебросьте промах атакой заклинанием
transmuted|Transmuted Spell|Преобразованное заклинание|1|Exchange an elemental damage type|Замените тип стихийного урона`);
const infusions = parse(`
2|Enhanced Arcane Focus|Усиленная магическая фокусировка
2|Enhanced Defense|Усиленная защита
2|Enhanced Weapon|Усиленное оружие
2|Homunculus Servant|Слуга-гомункул
2|Mind Sharpener|Обостритель разума
2|Repeating Shot|Многозарядное оружие
2|Returning Weapon|Возвращающееся оружие
6|Boots of the Winding Path|Сапоги извилистого пути
6|Radiant Weapon|Сияющее оружие
6|Repulsion Shield|Щит отталкивания
6|Resistant Armor|Устойчивый доспех
6|Spell-Refueling Ring|Кольцо восстановления заклинаний
2|Armor of Magical Strength|Доспех магической силы
10|Helm of Awareness|Шлем осведомлённости
14|Arcane Propulsion Armor|Доспех магического движения
2|Replicate Magic Item|Копирование магического предмета`);
const maneuvers = parse(`
Commander’s Strike|Командирский удар
Disarming Attack|Обезоруживающая атака
Distracting Strike|Отвлекающий удар
Evasive Footwork|Уклончивая работа ног
Feinting Attack|Обманная атака
Goading Attack|Провоцирующая атака
Lunging Attack|Выпад
Maneuvering Attack|Маневрирующая атака
Menacing Attack|Угрожающая атака
Parry|Парирование
Precision Attack|Точная атака
Pushing Attack|Толкающая атака
Rally|Воодушевление
Riposte|Ответный удар
Sweeping Attack|Размашистая атака
Trip Attack|Сбивающая атака
Ambush|Засада|TCE
Bait and Switch|Подмена|TCE
Brace|На изготовку|TCE
Commanding Presence|Командирское присутствие|TCE
Grappling Strike|Захватывающий удар|TCE
Quick Toss|Быстрый бросок|TCE
Tactical Assessment|Тактическая оценка|TCE`);
const boons = parse(`
pact-of-the-chain|Pact of the Chain|Договор цепи|Learn Find Familiar and special familiar forms.|Изучите призыв фамильяра с дополнительными обликами.
pact-of-the-blade|Pact of the Blade|Договор клинка|Summon a pact weapon or bind a magic weapon with a ritual.|Призовите оружие договора или свяжите с собой магическое оружие ритуалом.
pact-of-the-tome|Pact of the Tome|Договор гримуара|Learn three cantrips from any class while carrying the book.|Выберите три заговора любых классов. Для применения носите гримуар при себе.
pact-of-the-talisman|Pact of the Talisman|Договор талисмана|Add 1d4 to a failed ability check by the wearer.|Добавьте 1к4 к проваленной проверке владельца.|TCE`);
const hunter = {
  3: [["Colossus Slayer","Убийца колоссов"],["Giant Killer","Убийца великанов"],["Horde Breaker","Сокрушитель орд"]],
  7: [["Escape the Horde","Уход от орды"],["Multiattack Defense","Защита от мультиатаки"],["Steel Will","Стальная воля"]],
  11: [["Volley","Залп"],["Whirlwind Attack","Вихревая атака"]],
  15: [["Evasion","Увёртливость"],["Stand Against the Tide","Против течения"],["Uncanny Dodge","Невероятное уклонение"]]
};

export function buildChoices(key, path, add) {
  if ((!path && ["fighter","ranger"].includes(key)) || path === "swords" || path === "champion") {
    const pool = styles.filter(([id]) => path === "swords" ? ["dueling","two-weapon-fighting"].includes(id)
      : key === "fighter" ? id !== "druidic-warrior"
        : !["great-weapon-fighting","protection","interception","superior-technique","unarmed-fighting"].includes(id));
    add("style","Fighting Style",{ [path === "swords" ? 3 : path === "champion" ? 10 : key === "ranger" ? 2 : 1]:1 },pool);
  }
  if (key === "sorcerer" && !path) add("metamagic","Metamagic",{3:2,10:1,17:1},
    meta.map(([id,en,ru,cost,desc,descRu],i) =>
      [id+"-spell",en,ru,`${desc}. Cost ${cost}.`,`${descRu}. Цена ${cost}.`,i>=8?"TCE":"PHB",1,"",id]));
  if (key === "warlock" && !path) {
    add("boon","Pact Boon",{3:1},boons);
    add("invocation","Eldritch Invocations",{2:2,5:1,7:1,9:1,12:1,15:1,18:1},
      Object.entries(invocations).map(([id,[en,ru,book,min=0,required="",spell="",mode=""]]) =>
        [id,en,ru,spell ? `Grants ${spell.replaceAll("-"," ")} (${mode}).` : "Requires a warlock invocation choice.",
          spell ? `Даёт заклинание «${spell.replaceAll("-"," ")}» (${mode}).` : "Занимает один выбор таинственного воззвания.",
          book,min,required,id,spell,mode]));
  }
  if (key === "artificer" && !path) add("infusion","Infusions",{2:4,6:2,10:2,14:2,18:2},
    infusions.map(([min,en,ru])=>["",en,ru,"Apply to a suitable nonmagical item after a long rest.",
      "Наложите на подходящий немагический предмет после продолжительного отдыха.","TCE",Number(min)]));
  if (path === "battle-master") add("maneuver","Maneuvers",{3:3,7:2,10:2,15:2},
    maneuvers.map(([en,ru,book])=>["",en,ru,"Spend one superiority die. Save DC 8 + proficiency + Strength or Dexterity.",
      "Потратьте одну кость превосходства. Сл равна 8 + бонус мастерства + Сила или Ловкость.",book]));
  if (path === "hunter") for (const [level,rows] of Object.entries(hunter)) {
    add("hunter-"+level,"Hunter",{[level]:1},rows.map(([en,ru])=>["",en,ru,"Choose one hunter technique at this level.",
      "Выберите один вариант охотника на этом уровне."]));
  }
  if (path === "rune-knight" || path === "arcane-archer") {
    const rune = path === "rune-knight";
    const choices = rune ? "Cloud/Облако Fire/Огонь Frost/Лёд Stone/Камень Hill/Холм Storm/Буря"
      : "Banishing/Изгоняющий Beguiling/Чарующий Bursting/Взрывной Enfeebling/Ослабляющий Grasping/Цепляющий Piercing/Пронзающий Seeking/Ищущий Shadow/Теневой";
    add(rune?"rune":"shot",rune?"Runes":"Arcane Shot",rune?{3:2,7:1,10:1,15:1}:{3:2,7:1,10:1,15:1,18:1},
      choices.split(" ").map((p,i)=>{
        const [en,ru]=p.split("/");
        return ["", en+(rune?" Rune":" Arrow"), (rune?"Руна ":"Выстрел ")+ru, rune?"Inscribe during a rest.":"One arcane shot per turn.",
          rune?"Нанесите руну на предмет во время отдыха.":"Один магический выстрел за ход.",rune?"TCE":"XGE",rune && i>=4?7:3];
      }));
  }
}
