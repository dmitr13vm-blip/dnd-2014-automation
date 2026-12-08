# Технический аудит и реализация 0.0.3

## Исходный каркас

В рабочей среде был только файл ТЗ. По его данным версия 0.0.1 имела манифест, точку инициализации, диагностику и две локали. Содержимое исходников, текущий манифест на сервере и совместимость при объединении версий остаются непроверенными. Сборка 0.0.2 упакована как `dnd-2014-automation` и сохраняет двуязычную структуру. Foundry ведёт настройки под новым идентификатором, его же нужно указывать в команде диагностики.

## Что уже делает D&D 5e

В системном компендиуме 2014 Aura of Protection имеет стабильный идентификатор `aura-of-protection`, признак редакции `2014` и UUID `Compendium.dnd5e.classfeatures.Item.carGDhkIdoduTC0I`. В этом документе отсутствует настроенная механика эффекта. У класса Paladin есть таблица `aura-radius`. Модуль воспроизводит пороги 6 и 18 для совместимости с импортами класса, у которых таблица развития отсутствует. Уровень берётся из `actor.classes.paladin.system.levels`, Харизма из вычисленного поля `actor.system.abilities.cha.mod`. [Способность в 6.1.2](https://github.com/foundryvtt/dnd5e/blob/release-6.1.2/packs/_source/classfeatures/paladin/paladin-features/aura-of-protection.yml) · [Класс в 6.1.2](https://github.com/foundryvtt/dnd5e/blob/release-6.1.2/packs/_source/classes/paladin.yml) · [Actor5e](https://github.com/foundryvtt/dnd5e/blob/release-6.1.2/module/documents/actor/actor.mjs)

Спасбросок характеристики, концентрации и от смерти проходит через `Actor5e.rollSavingThrow()`. Карточка активности с тестом цели вызывает тот же метод и передаёт `message.data.speaker` с указанием токена. Общий конвейер броска вызывает `dnd5e.preRollSavingThrowV2` до конфигурации и оценки. Модуль добавляет свой именованный член формулы `@dlaAuraOfProtection` и числовое значение, сохраняя исходные слагаемые. У одноимённых аур учитывается один максимальный бонус. [Броски Actor5e](https://github.com/foundryvtt/dnd5e/blob/release-6.1.2/module/documents/actor/actor.mjs) · [Конвейер BasicRoll](https://github.com/foundryvtt/dnd5e/blob/release-6.1.2/module/dice/basic-roll.mjs) · [Save Activity](https://github.com/foundryvtt/dnd5e/blob/release-6.1.2/module/documents/activity/save.mjs)

## Граница между механикой и Foundry

`aura-of-protection.mjs` описывает условия действия. `aura-engine.mjs` разрешает одно описание ауры для получателя, а `saving-throws.mjs` находит контекст токена и передаёт вычисление в нативную формулу. При броске просматриваются токены сцены получателя. Геометрия вычисляется только для союзного источника, бонус которого может улучшить текущий результат. Движение и изменения документов доступны следующему броску сразу после синхронизации Foundry. Дополнительные сокеты, права на изменение чужих актёров и постоянные Active Effects для ауры не требуются. Модуль не ведёт параллельный журнал состояния и не создаёт дубликаты эффектов при перезагрузке.

`geometry.mjs` использует `TokenDocument.getOccupiedGridSpaceOffsets()` и `BaseGrid.measurePath()` между ближайшими пространствами оснований на высотах токенов. Для сцен без сетки используются ближайшие точки оснований в пикселях. Визуализация строит сечение той же метрики в плоскости основания источника. API сверили по открытым документам v14. На момент работы они описывали билд 14.371. Для 14.369 сверены заметки релиза, фактическое исполнение на целевом билде ещё требуется. [Foundry 14.369](https://foundryvtt.com/releases/14.369) · [TokenDocument](https://foundryvtt.com/api/v14/classes/foundry.documents.TokenDocument.html) · [BaseGrid](https://foundryvtt.com/api/v14/classes/foundry.grid.BaseGrid.html)

`aura-visuals.mjs` хранит только локальные временные объекты Pixi. События сцены обновляют затронутые токены, а события боя управляют отображением. Перерисовка изменений объединяется по кадру. Периодическое обновление применяется только к графике среднего и высокого качества при наличии отрисованных областей. При смене сцены графические объекты и таймер освобождаются. Для HUD используется публичный хук рендера ApplicationV2 и небольшой CSS. [TokenHUD](https://foundryvtt.com/api/v14/classes/foundry.applications.hud.TokenHUD.html) · [Хук рендера](https://foundryvtt.com/api/v14/functions/hookEvents.renderApplicationV2.html)

## Собственные документы и модификаторы на листе

Модуль поставляет LevelDB-компендиум `paladin-2014`. Исходные JSON хранятся в `packs/_source/paladin-2014/`. Все `ItemGrant` паладина указывают на документы этого пакета. Стабильные системные идентификаторы `paladin` и `aura-of-protection` позволяют распознавать и ранее импортированные документы, в которых указана редакция 2014. Получать предметы из системных компендиумов для этого не требуется. Компиляция и обратная распаковка выполнены официальным `@foundryvtt/foundryvtt-cli@3.0.5`. [Foundry VTT CLI](https://github.com/foundryvtt/foundryvtt-cli)

`save-sheet-display.mjs` добавляет к нативному числу только вклад ауры, вычисленный тем же методом, который использует хук броска. Нативные значения сохраняются в данных персонажа. Контекст листа выбирает токен так же, как запуск стандартного спасброска с этого листа. Обновления документов объединяются в одно обновление открытых листов. Селекторы сверены с шаблонами стандартного листа персонажа и NPC из D&D 5e 6.1.2. [Лист персонажа](https://github.com/foundryvtt/dnd5e/blob/release-6.1.2/templates/actors/tabs/character-details.hbs) · [Лист NPC](https://github.com/foundryvtt/dnd5e/blob/release-6.1.2/templates/actors/npc-header.hbs)

## Источник правил

This work includes material from the System Reference Document 5.1 by Wizards of the Coast LLC. The SRD 5.1 is licensed under the Creative Commons Attribution 4.0 International License. The module reproduces and formats licensed English rules text, provides Russian translations and adaptations, and adds Foundry configuration and automation. [System Reference Document 5.1](https://dnd.wizards.com/resources/systems-reference-document) · [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/legalcode)


## Паладин до 6-го уровня в 0.0.5

Новые пакеты `paladin-spells-2014` и `paladin-steeds-2014` исключают зависимость от UUID системных заклинаний и скакунов. Характеристики и формулы из SRD настроены в формате D&D 5e, текстовые пояснения кратко изложены на двух языках. Клятвы из дополнительных официальных книг представлены собственными краткими описаниями и механикой.

Логика нового набора использует публичные хуки применения активности, подготовки атаки, подготовки урона, расчёта урона и рендера чата в D&D 5e 6.1.2. Кубики, уровень ячейки, трата ячеек при обычном сотворении и параметры подсказок остаются интегрированы в системный лист. Бонусы оружия не меняют исходную формулу документа. Для существующих персонажей модуль добавляет отсутствующие активности только в собственные импортированные особенности и сохраняет уже настроенные значения. [ActivityMixin](https://github.com/foundryvtt/dnd5e/blob/release-6.1.2/module/documents/activity/mixin.mjs) · [BasicRoll](https://github.com/foundryvtt/dnd5e/blob/release-6.1.2/module/dice/basic-roll.mjs)

Команды, проверка слышимости, часть действий при страхе, принудительное перемещение и отдельные длительные заклинания требуют участия ведущего. Реакции Защиты и Перехвата относятся к явно выбранной атаке или карточке урона. Полный интеграционный тест сети в экземпляре Foundry пользователя не запускался.

Пакеты `equipment-2014` и `enemies-2014` содержат отдельные документы для оружия, снаряжения и порождения вампира. КД, урон и характеристики основаны на SRD 5.1. Портрет порождения создан для этого модуля.


## Прогрессия паладина в 0.0.9

Особенности базового класса и девяти официальных клятв правил 2014 года сверены с Player’s Handbook (2014), Dungeon Master’s Guide (2014), Sword Coast Adventurer’s Guide, Xanathar’s Guide to Everything и Tasha’s Cauldron of Everything. Статические описания в пакете кратко изложены своими словами. Правила 2024 года и Unearthed Arcana в эту прогрессию не входят. [Базовый класс](https://dnd5e.wikidot.com/paladin) · [SRD 5.1](https://dnd.wizards.com/resources/systems-reference-document)

Данные развития 7-го, 15-го и 20-го уровней добавлены в существующие компендии. У уже импортированных героев модуль дополняет продвижения клятвы и недостающие особенности. Заклинания клятв подготовлены вплоть до 5-го круга. Для них добавлены независимые документы с нативными активностями. Заклинания с сюжетным выбором, такими как прорицание и принуждение, сохраняют выбор у ведущего. Часть заклинаний использует штатные карточки спасбросков, шаблоны и ручное применение эффектов. Для аур паладина и условных реакций используются игровые события сцены и боя.


## Источники и локализация в 0.0.10

Поле источника указывает на книгу правил. PHB соответствует Player’s Handbook (2014), MM — Monster Manual (2014), DMG — Dungeon Master’s Guide (2014), SCAG — Sword Coast Adventurer’s Guide, XGE — Xanathar’s Guide to Everything, TCE — Tasha’s Cauldron of Everything. Английский текст порождения вампира приведён по SRD 5.1. Описания из материалов за пределами открытой лицензии изложены своими словами. [Порождение вампира](https://5thsrd.org/gamemaster_rules/monsters/vampire_spawn/)

Два последовательных укуса, лечение после сопротивления цели, повторное применение одной карточки и смена языка старой копии проверены на ядре Foundry 14.369 и D&D 5e 6.1.2 в изолированной среде. Язык сохраняется на клиенте. Переключатель меняет отображаемые поля, а связи документов и сохранённые данные актёров остаются доступны из обоих вариантов языка.
