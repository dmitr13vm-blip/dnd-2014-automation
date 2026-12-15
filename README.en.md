# D&D 2014 Automation

Foundry VTT 14.369+ and D&D 5e 6.1.2, 2014 Legacy rules. English and Russian are supported.

## Class progression in 0.0.32

Drag the class document from its **(2014)** compendium to the character sheet and use the standard dnd5e level-up workflow. The module ships 13 classes and 118 subclasses. Previously installed classes from other compendiums keep their original data.

The ten newly bundled classes have a **Development** button for revisiting choices. Only the original class receives starting equipment. Enable TCE for artificers. Spell selection uses the installed SRD and available 2014 documents with compatible identifiers. Missing auto-granted spells are reported. Prepare spells on the character sheet. Source restrictions and class levels are checked when using granted spells.

The degree of automation varies by ability. Some entries provide a resource, roll or play reminder. Creature forms, companion setup, targeting, environment checks and certain replacements require manual decisions. See [class design and limitations in Russian](docs/CLASSES-2014.md) and [attribution](docs/ATTRIBUTION.md).

## Sources and optional rules

Open **Game Settings → D&D 2014 Automation → Sources and optional rules → Configure** as GM. Choose books, individual feats and Tasha’s options by class. To enable only Dedicated Weapon for monks, enable TCE and Monk, click **Clear all** inside Monk, select Dedicated Weapon and save. Disabling TCE preserves your selections. The module reads earlier class switches until the first save.

The menu covers 36 bundled books, additional registered sources and 105 feats. External 2014 items can use compatible identifiers, such as `deft-explorer`, `favored-foe` or `primal-companion` for ranger. Shared features need a class identifier. Unmarked content and independent scripts from other modules may bypass these controls. Previously assigned ability scores, proficiencies and inventory remain intact.

Choose origin swaps when adding a race, or use **Ancestry choices** on the race sheet. Each increase retains its size, must use a distinct ability and cannot raise it above 20. Options native to the race remain available without TCE.

Choose starting gear through the dnd5e advancement manager. Finish all choices to receive the equipment. Alert and aasimar resistances are calculated directly on the sheet. When a GM joins, recognized legacy effects with their original changes are removed. Existing feature items remain in place.

## Changes in 0.0.30

Hits on the same actor wait for pending defensive choices. The GM can resolve a player's pending save or skill check from the chat request. The first valid result counts. Spell areas check movement paths, and compendium weapons check reach and range.

In **Ability studio**, select a draft rule and click **Test rule**. Try different save totals, targets and incoming damage. The preview lists costs and effects without checking resource availability, posting messages or changing documents. An empty or fully disabled replacement leaves the original ability active.

## Monk (2014)

Add the class from the **Monk (2014)** compendium. The native advancement window offers traditions, disciplines, and optional features. Ki, Martial Arts attacks, and techniques are available on the sheet. Light, terrain, flight, and falls depend on scene data and may require GM adjudication.

## Species (2014)

Open **Species (2014)** and choose the source in parentheses after a name. On dropping a species into a character sheet, choose the ancestry or heritage and any applicable ability increases or spellcasting ability. Follow the native advancement screens for skills, spells and size. The **Ancestry choices** button is available for owned species that have choices. Classic half-elf and SCAG heritages remain in **Species & Backgrounds (2014)**. Eberron half-elves with dragonmarks have their own card. [Changelog](CHANGELOG.md)

## Feats (2014)

During an Ability Score Improvement, select **Choose a 2014 feat** in the native advancement window. The world's D&D 5e settings must allow feats. Alternatively, open the **Feats (2014)** compendium. After acquiring a feat, open **Feat options** to edit its choices, and use its Effects and Activities tabs for the native bonuses and actions. The campaign source setting enables Planescape and Dragonlance premises with the codes PAM and SDQ. See the changelog for covered mechanics and manual cases. [Changelog](CHANGELOG.md)

## Installation

Published releases can be installed from the stable manifest and updated in Foundry. See the [release guide](docs/UPDATES.md).

Back up the installed module folder outside `Data/modules/` and shut down the test world. Replace `Data/modules/dnd-2014-automation/` with the folder from the ZIP. Restart Foundry, verify that D&D 2014 Automation is active, and reload each connected client.

Inspect runtime diagnostics in the browser console with `game.modules.get("dnd-2014-automation").api.diagnostics()`.

## Editing automation in Foundry

Open **Game Settings → Configure Settings → D&D 2014 Automation → Automation rules** for world defaults. Use **Configure automation** on a module item, a paladin, or a Vampire Spawn to override the defaults for that document. A blank field inherits the actor or world setting, the native activity, or the default rule.

- Set **Warding Bond → Transferred damage** to `50` to copy half the damage the target actually takes. A hit for 18 reduced to 9 by the target’s resistance transfers 4 damage. Set it to `0` to disable the transfer.
- Edit the vampire’s claw and bite damage in their native activities. Sunlight, running water and regeneration also use native activity formulas unless a formula is entered in the automation settings.
- Edit item properties, activity effects and advancements in their native sheets. To use your own background equipment, disable automatic equipment for that background and add an Item Grant advancement.
- The Half-Elf is a single race with a heritage choice, followed by any required trait choices and native advancement. Enabled heritages can be changed in the module's settings.

**Requirement checks** offers **Strict RAW**, **Warn and ask**, and **Effects only** for supported requirements. Foundry permissions and native roll resolution still apply. Optional abilities still require a player decision. Trigger sequences and some special-case conditions are defined in the module code.

## Content language

Open **Game Settings → Configure Settings → D&D 2014 Automation → Module content language**. Choose **English** or **Русский**, save, and reload when Foundry prompts. The selection applies to this client and changes the module’s compendium and imported content, including names, descriptions, and module prompts. Custom names and descriptions are preserved. Source labels show the original rulebooks. The module uses open English material from SRD 5.1 and original wording for rules outside that license.

## Spells and origins

Starting at paladin level 2, the character sheet receives all spells of eligible levels from the 2014 class list and its XGE and TCE additions. Use **Prepare Paladin Spells** to choose the spells to prepare. Oath spells unlock at their class levels and are always prepared.

Target creatures before casting or select them from the cast prompt. The native saving throw dialog opens for the player who controls the target. The GM rolls for unassigned targets. Damage and healing use the native dialogs. Spell templates use Foundry 14 scene regions and can be placed after casting. Warding Bond copies the ward’s final damage, after resistance, to the caster. Direct HP decreases on a ward are also copied. The GM adjudicates the details of orders, divination and choices that depend on the scene.

Drop the single **Half-Elf** entry onto the character sheet, choose a heritage, then choose its optional features and complete advancement. An existing Half-Elf can reopen the heritage choices from its character sheet. The same compendium offers 89 backgrounds. Complete the background’s choices to receive gear and coins automatically. **Rewarded** prompts for one language, one gaming set and one of three feats. The item you receive matches the gaming set selected for proficiency. Background-granted spells are tracked separately on the sheet. [Background index](https://dnd.su/backgrounds/)

## Paladin levels 1–6

Open your paladin sheet to choose starting gear. **Weapons & Equipment (2014)** also contains all 37 standard weapons, ammunition, and an unarmed strike. Place **Vampire Spawn** from **Enemies (2014)** on the scene. Hover over the enemy and press **T**, then use the equipped weapon’s Attack activity. Foundry checks the attack against AC and its damage rules. The module rolls weapon damage on a hit and the active GM applies it. When no GM is online, the attacker can apply automatic damage to targets they own.

After a melee weapon hit, the **Divine Smite** dialog lets a level 2 or higher paladin spend a spell slot before damage. Radiant and weapon damage share the same damage card. You can turn automatic damage off in the module settings. Level 3 opens the native Sacred Oath choice. Divine Sense is blocked by closed walls and total cover. Open Lay on Hands to choose the target and treatment. Protection is declared before the matching attack. Optional Tasha features are a world setting.

The paladin, oath options, level 1–2 spells and Find Steed profiles come from packs built with the module. Native spell activities still use the GM's judgment for orders, forced movement and individual ongoing conditions. The new workflows are covered by automated checks and still need a live Foundry playtest.

## Edit rules on the native sheets

Open the gear next to AC to edit the **Defense Fighting Style** formula in **Armor Class**. The formula applies with armor equipped, and the system adds the shield separately. **Tough** contributes an additive +2 per character level in **Hit Points**. Its description appears under **Features**.

Pouches and glass bottles have native capacities and icons. Imported bottles are converted on opening an actor sheet. Unique story items with no published price or weight have estimates for play.

Edit the damage or damage type of the **Sunlight Hypersensitivity** activity under **Vampire Weaknesses**. Deleting the activity disables its automatic damage and disadvantage. Running Water Damage and Regeneration also use their native activity formulas.

## Verify the aura

Create a square-grid scene at 5 feet per square. Add an allied level 6 paladin with Charisma 16 and the Aura of Protection feature granted by Paladin (2014) from this module's compendium, an allied level 18 paladin with Charisma 20, and allied and hostile targets. Test saves at 10 and 30 feet, movement across those boundaries, both paladins active at once, unconsciousness and recovery, and a client with graphics off. The sheet underlines modifiers adjusted by the aura and shows its contribution on hover. The highest applicable bonus is the one used by the roll. Repeat the checks from both GM and player clients with standard, concentration, and death saves.

Actors without a resolved token receive their own eligible aura. With multiple linked copies on a scene, use a selected token or an activity card that names the target token. The aura uses token disposition, nearest occupied spaces, elevation and the scene's native diagonal rules. A paladin at 0 HP loses the aura when the actor has the native unconscious or dead condition.

Combat starts and ends automatically show and hide graphics. The token HUD button overrides the current state until the next transition. The client graphics setting controls this client's display. The world `Automatic auras` setting controls mechanics.

From the source repository, run `npm ci --ignore-scripts`, `npm run build:packs`, and `npm test`. The new compendium and sheet display have yet to be verified in the target Foundry world. Exact release target checks, additional scenarios and replacement notes are in the [Russian guide](README.md).

The vampire spawn offers a damage-or-grapple choice on a claw hit. Each bite heals the spawn and reduces the target’s maximum HP by the necrotic damage taken after resistance and immunity. The reduction stacks, lasts until a long rest, and kills a target whose maximum HP drops to 0. Regeneration runs at turn start, with suppression from radiant damage, holy water, and marked scene regions. Name scene regions with `[sunlight]`, `[running-water]`, `[residence]`, or `[resting-place]` to enable the matching weakness. The GM confirms invitations and staking in the spawn's sheet.

Weapon damage opens the standard D&D 5e dialog after a hit. It accepts a situational bonus and the player's normal or critical selection. The Paladin class and all nine 2014-era oaths include progression through level 20, with optional choices for reactions and limited features. Subclass spells unlock through fifth level.

## Barbarian (2014)

Import **Barbarian (2014)** from the module compendium. The native advancement manager handles class features and the level 3 path. All nine official paths have their own documents and artwork. On the sheet, use the Rage feature to enter or end rage, and use each path feature for its optional or repeatable actions. Tasha's optional features and the Battlerager ancestry requirement have world settings.

See the [changelog](CHANGELOG.md) for all releases and remaining tabletop adjudication.
