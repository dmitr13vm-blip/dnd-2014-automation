import { automationEnabled } from "../rule-config.mjs";
import { feat, identifier, selected, text } from "./data.mjs";

// Entries contain the book, any warlock level, prerequisite feature, and the associated spell and casting mode.
export const invocations = {
  "agonizing-blast": ["Agonizing Blast", "Мучительный взрыв", "PHB", 0, "eldritch-blast"],
  "armor-of-shadows": ["Armor of Shadows", "Доспех теней", "PHB", 0, "", "mage-armor", "self"],
  "ascendant-step": ["Ascendant Step", "Восходящий шаг", "PHB", 9, "", "levitate", "self"],
  "beast-speech": ["Beast Speech", "Животная речь", "PHB", 0, "", "speak-with-animals", "will"],
  "beguiling-influence": ["Beguiling Influence", "Обманчивое влияние", "PHB"],
  "bewitching-whispers": ["Bewitching Whispers", "Завораживающий шёпот", "PHB", 7, "", "compulsion", "pact"],
  "book-of-ancient-secrets": ["Book of Ancient Secrets", "Книга древних секретов", "PHB", 0, "pact-of-the-tome"],
  "chains-of-carceri": ["Chains of Carceri", "Цепи Карцери", "PHB", 15, "pact-of-the-chain", "hold-monster", "will"],
  "devils-sight": ["Devil’s Sight", "Дьявольский взгляд", "PHB"],
  "dreadful-word": ["Dreadful Word", "Ужасающее слово", "PHB", 7, "", "confusion", "pact"],
  "eldritch-sight": ["Eldritch Sight", "Магическое зрение", "PHB", 0, "", "detect-magic", "will"],
  "eldritch-spear": ["Eldritch Spear", "Мистическое копьё", "PHB", 0, "eldritch-blast"],
  "eyes-of-the-rune-keeper": ["Eyes of the Rune Keeper", "Глаза хранителя рун", "PHB"],
  "fiendish-vigor": ["Fiendish Vigor", "Мощь исчадия", "PHB", 0, "", "false-life", "self"],
  "gaze-of-two-minds": ["Gaze of Two Minds", "Взор двух умов", "PHB"],
  "lifedrinker": ["Lifedrinker", "Поглотитель жизни", "PHB", 12, "pact-of-the-blade"],
  "mask-of-many-faces": ["Mask of Many Faces", "Маска многих лиц", "PHB", 0, "", "disguise-self", "will"],
  "master-of-myriad-forms": ["Master of Myriad Forms", "Мастер мириад форм", "PHB", 15, "", "alter-self", "will"],
  "minions-of-chaos": ["Minions of Chaos", "Приспешники хаоса", "PHB", 9, "", "conjure-elemental", "pact"],
  "mire-the-mind": ["Mire the Mind", "Трясина разума", "PHB", 5, "", "slow", "pact"],
  "misty-visions": ["Misty Visions", "Туманные видения", "PHB", 0, "", "silent-image", "will"],
  "one-with-shadows": ["One with Shadows", "Единство с тенью", "PHB", 5],
  "otherworldly-leap": ["Otherworldly Leap", "Потусторонний прыжок", "PHB", 9, "", "jump", "self"],
  "repelling-blast": ["Repelling Blast", "Отталкивающий взрыв", "PHB", 0, "eldritch-blast"],
  "sculptor-of-flesh": ["Sculptor of Flesh", "Скульптор плоти", "PHB", 7, "", "polymorph", "pact"],
  "sign-of-ill-omen": ["Sign of Ill Omen", "Знак дурного предзнаменования", "PHB", 5, "", "bestow-curse", "pact"],
  "thief-of-five-fates": ["Thief of Five Fates", "Вор пяти судеб", "PHB", 0, "", "bane", "pact"],
  "thirsting-blade": ["Thirsting Blade", "Жаждущий клинок", "PHB", 5, "pact-of-the-blade"],
  "visions-of-distant-realms": ["Visions of Distant Realms", "Видения далёких королевств", "PHB", 15, "", "arcane-eye", "will"],
  "voice-of-the-chain-master": ["Voice of the Chain Master", "Глас цепного мастера", "PHB", 0, "pact-of-the-chain"],
  "whispers-of-the-grave": ["Whispers of the Grave", "Могильный шёпот", "PHB", 9, "", "speak-with-dead", "will"],
  "witch-sight": ["Witch Sight", "Ведьмачий взор", "PHB", 15],
  "aspect-of-the-moon": ["Aspect of the Moon", "Облик луны", "XGE", 0, "pact-of-the-tome"],
  "cloak-of-flies": ["Cloak of Flies", "Покров мух", "XGE", 5],
  "eldritch-smite": ["Eldritch Smite", "Мистическая кара", "XGE", 5, "pact-of-the-blade"],
  "ghostly-gaze": ["Ghostly Gaze", "Призрачный взор", "XGE", 7],
  "gift-of-the-depths": ["Gift of the Depths", "Дар глубин", "XGE", 5, "", "water-breathing", "free"],
  "gift-of-the-ever-living-ones": ["Gift of the Ever-Living Ones", "Дар вечноживых", "XGE", 0, "pact-of-the-chain"],
  "grasp-of-hadar": ["Grasp of Hadar", "Хватка Хадара", "XGE", 0, "eldritch-blast"],
  "improved-pact-weapon": ["Improved Pact Weapon", "Улучшенное оружие договора", "XGE", 0, "pact-of-the-blade"],
  "lance-of-lethargy": ["Lance of Lethargy", "Копьё летаргии", "XGE", 0, "eldritch-blast"],
  "maddening-hex": ["Maddening Hex", "Сводящее с ума проклятие", "XGE", 5, "hex"],
  "relentless-hex": ["Relentless Hex", "Безжалостное проклятие", "XGE", 7, "hex"],
  "shroud-of-shadow": ["Shroud of Shadow", "Саван теней", "XGE", 15, "", "invisibility", "will"],
  "tomb-of-levistus": ["Tomb of Levistus", "Гробница Левистуса", "XGE", 5],
  "tricksters-escape": ["Trickster’s Escape", "Побег плута", "XGE", 7, "", "freedom-of-movement", "free-self"],
  "eldritch-mind": ["Eldritch Mind", "Мистический разум", "TCE"],
  "far-scribe": ["Far Scribe", "Дальний писарь", "TCE", 5, "pact-of-the-tome", "sending", "will"],
  "gift-of-the-protectors": ["Gift of the Protectors", "Дар защитников", "TCE", 9, "pact-of-the-tome"],
  "investment-of-the-chain-master": ["Investment of the Chain Master", "Вклад цепного мастера", "TCE", 0, "pact-of-the-chain"],
  "protection-of-the-talisman": ["Protection of the Talisman", "Защита талисмана", "TCE", 7, "pact-of-the-talisman"],
  "rebuke-of-the-talisman": ["Rebuke of the Talisman", "Упрёк талисмана", "TCE", 0, "pact-of-the-talisman"],
  "undying-servitude": ["Undying Servitude", "Бессмертная служба", "TCE", 5, "", "animate-dead", "free"],
  "bond-of-the-talisman": ["Bond of the Talisman", "Связь талисмана", "TCE", 12, "pact-of-the-talisman"]
};

export function invocationOptions(actor, item) {
  const known = [...actor.items].filter(other => other.id !== item.id).map(identifier);
  const level = actor.classes?.warlock?.system?.levels ?? 0;
  return Object.entries(invocations).filter(([key, [, , , min=0, feature]]) =>
    !known.includes(key) && ((!min && !feature) || (level >= Math.max(1, min)
      && (!feature || known.includes(feature) || (feature === "hex" && known.some(key => /curse/.test(key)))))))
    .map(([key, [en, ru]]) => [key, text(en, ru)]);
}

export function activeInvocation(actor, key) {
  const item = feat(actor, "eldritch-adept");
  return item && automationEnabled("feats", item) && selected(item)?.invocation === key;
}
