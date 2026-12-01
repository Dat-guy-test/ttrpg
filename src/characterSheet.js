// ============================================================
// CHARACTER SHEET  (Character Data tab)
//
// Builds the whole sheet into an existing #characterPage element
// and wires up every editable input. Same approach as editMode.js:
// one initCharacterSheet() call builds static structure, event
// delegation handles the rest.
//
// Editable by the player: Nazwa, Potencjał (max perk points),
// resource "current" values, damage table.
// Everything else (Dostępny Potencjał, Charakterystyki, Umiejętności,
// resource maxima, Wprawa, Atrybuty) is perk-only or derived —
// displayed read-only here. See characterState.js for how each is
// computed.
//
// "Atrybuty Treningowe" section: every training attribute granted by an
// active perk can be exchanged for +1 Doświadczenia in its training
// ability, or for another training attribute (with a GM-permission
// warning), and each exchange can be undone at any time. See
// characterState.js's ATRYBUTY TRENINGOWE section.
//
// Toolbar also hosts the app-wide "character data" actions:
//   - "Resetuj Wszystko" — see resetAll.js's resetEverything(). Wipes
//     tree progress (perks taken), the character sheet, equipment,
//     known spells, AND the Tworzenie Postaci/Użytkowanie/Level Up
//     stage, all together — this is the one reset button that
//     actually resets everything a character would otherwise leave
//     stale (see treePersistence.js's header comment for why that
//     used to be inconsistent).
//   - "Zapisz Postać" / "Wczytaj Postać" — see characterExport.js.
//     Bundles the same full set of character state into one
//     downloadable .json file, and can load one back in.
//
// Exports:
//   initCharacterSheet()    — call once, after #characterPage exists.
//   refreshCharacterSheet() — full re-render; called by perkEffects.js
//                             whenever a perk's contribution changes,
//                             and safe to call any other time
//                             CharacterState changes in bulk.
// ============================================================

import AppState from './appState.js';
import { getStage, getStageDisplayName, getStageButtonLabel, advanceStage, isRootNodeActive, STAGES } from './progressionState.js';

import {
    CharacterState,
    saveCharacterState,
    resetCharacterState,
    computeStatValue,
    computeDamageTotal,
    computeResourceMax,
    computePotentialAvailable,
    computeUdzwigValue,
    setPotentialTotal,
    MIN_POTENTIAL,
    formatImprovisation,
        CHARACTERISTICS_CONFIG,
        ABILITIES_CONFIG,
        DAMAGE_ROWS_CONFIG,
        POINT_POOLS_CONFIG,
        computePoolSpent,
        computePoolAvailable,
        getFieldPoolAllocation,
        adjustPoolAllocation,
        getAttributeDisplayName,
        formatAttributeName,
        getTrainingSlots,
        swapTrainingToAbility,
        swapTrainingToAttribute,
        revertTraining,
} from './characterState.js';
import { resetEverything } from './resetAll.js';
import { downloadCharacterExport, importCharacterFromObject } from './characterExport.js';
import { printCharacterSheet } from './characterPrintSheet.js';
import { refreshPremadeCharacterButton } from './premadeCharacters.js';
import { chooseTrainingReplacement } from './choiceDialog.js';

const CHARACTERISTIC_POOL = POINT_POOLS_CONFIG.find(p => p.key === 'characteristicPoints');

const TRAINING_SWAP_WARNING = 'Uwaga, atrybut powinno zmieniać się nie częściej niż raz na sesję i tylko za pozwoleniem MG!';

let rootEl = null;

// ============================================================
// initCharacterSheet
// ============================================================
export function initCharacterSheet() {
    rootEl = document.getElementById('characterPage');
    if (!rootEl) {
        console.error('characterSheet: no #characterPage element found in the DOM.');
        return;
    }
    render();
}

/** Full re-render — safe to call any time CharacterState changes in bulk. */
export function refreshCharacterSheet() {
    if (rootEl) render();
}


// ============================================================
// Top-level render
// ============================================================
function render() {
    rootEl.innerHTML = `
    <div class="charSheet">
    <div class="charSheet-toolbar">
    <button class="charBtn" id="char-print-btn"><span>Drukuj</span></button>
    <button class="charBtn" id="char-export-btn"><span>Zapisz Postać</span></button>
    <button class="charBtn" id="char-import-btn"><span>Wczytaj Postać</span></button>
    <input type="file" id="char-import-file" accept="application/json,.json" style="display:none;" />
    <button class="charBtn charBtn-danger" id="char-reset-btn"><span>Resetuj Wszystko</span></button>
    </div>

    ${renderHeader()}
    <div class="charRow">
    ${renderResources()}
    ${renderDamageTable()}
    </div>
    <div class="charRow">
    ${renderCharacteristicsSection()}
    ${renderAbilitiesSection()}
    </div>
    ${renderProficienciesSection()}
    ${renderAttributesSection()}
    ${renderTrainingSection()}
    ${renderPerksSection()}
    </div>
    `;

    attachHandlers();
}


// ============================================================
// Section templates
// ============================================================

function renderHeader() {
    const { name, potential } = CharacterState;
    const available = computePotentialAvailable();
    return `
    <section class="charHeader" id="characterNameWrapper">
    <div class="charField charField-name">
    <label class="charField-label">Nazwa Postaci</label>
    <input type="text" id="char-name" value="${escapeHtml(name)}" placeholder="Imię postaci" />
    </div>
    <div class="charField">
    <label class="charField-label">Potencjał</label>
    <input type="number" id="char-potential-total" min="${MIN_POTENTIAL}" value="${potential.total}" />
    </div>
    <div class="charField">
    <label class="charField-label">Dostępny Potencjał</label>
    <span class="charStat-readonly" id="char-potential-available">${available}</span>
    </div>
    <div class="charField">
    <label class="charField-label">Etap Postaci</label>
    <span class="charStat-readonly">${escapeHtml(getStageDisplayName())}</span>
    </div>
    <button class="charBtn" id="char-stage-btn">${escapeHtml(getStageButtonLabel())}</button>
    </section>
    `;
}

function renderResources() {
    const { actionPoints, energyPoints } = CharacterState.resources;

    const apRow = renderResourceRow(
        'Punkty Akcji',
        `<input type="number" class="charResource-input" data-resource="actionPoints" value="${actionPoints.current}" />`,
        computeResourceMax('actionPoints')
    );
    const epRow = renderResourceRow(
        'Punkty Energii',
        `<input type="number" class="charResource-input" data-resource="energyPoints" value="${energyPoints.current}" />`,
        computeResourceMax('energyPoints')
    );
    // Wytrzymałość has no player-editable "current" — its current-column
    // cell shows the Punkty Obrażeń total instead (see task instructions);
    // its max is still read off the linked Charakterystyka (Forma), same
    // as every other resource.
    const enRow = renderResourceRow(
        'Wytrzymałość',
        `<span class="charStat-readonly">${computeDamageTotal()}</span>`,
                                    computeResourceMax('endurance')
    );

    return `
    <section class="charSection charSection-half">
    <h2 class="charSection-title">Zasoby</h2>
    <table class="charTable charTable-resources">
    <thead><tr><th>Zasób</th><th>Obecnie</th><th>Maks.</th></tr></thead>
    <tbody>${apRow}${epRow}${enRow}</tbody>
    </table>
    <p class="charSection-hint">Maksimum to wartość powiązanej Charakterystyki (Bystrość / Siła Woli / Forma). Wytrzymałość: "Obecnie" pokazuje łączną liczbę Punktów Obrażeń.</p>
    </section>
    `;
}

/** One row of the Zasoby table. `currentCellHtml` is either a player input or a readonly span (Wytrzymałość). */
function renderResourceRow(label, currentCellHtml, max) {
    const maxTitle = max.isModified ? escapeHtml(modifierBreakdown(max.modifiers)) : '';
    return `
    <tr>
    <td class="charTable-rowLabel">${escapeHtml(label)}</td>
    <td>${currentCellHtml}</td>
    <td><span class="charStat-readonly" ${maxTitle ? `title="${maxTitle}"` : ''}>${max.value}</span></td>
    </tr>
    `;
}

function renderDamageTable() {
    const rows = DAMAGE_ROWS_CONFIG.map(row => {
        const val = CharacterState.damage[row.key];
        return `
        <tr class="${row.critical ? 'dmgTable-critical' : ''}">
        <td class="dmgTable-rowLabel">${escapeHtml(row.label)}</td>
        <td><input type="number" min="0" class="dmgTable-input" data-dmg-row="${row.key}" data-dmg-col="nZal" value="${val.nZal}" /></td>
        <td><input type="number" min="0" class="dmgTable-input" data-dmg-row="${row.key}" data-dmg-col="zal" value="${val.zal}" /></td>
        </tr>
        `;
    }).join('');

    return `
    <section class="charSection charSection-half">
    <h2 class="charSection-title">Punkty Obrażeń</h2>
    <table class="dmgTable">
    <thead>
    <tr><th></th><th>N. Zal.</th><th>Zal.</th></tr>
    </thead>
    <tbody>
    ${rows}
    <tr class="dmgTable-totalRow">
    <td class="dmgTable-rowLabel">Łącznie:</td>
    <td colspan="2"><output id="char-dmg-total">${computeDamageTotal()}</output></td>
    </tr>
    </tbody>
    </table>
    </section>
    `;
}

/** A +/- pair for spending one point from `poolKey` into `fieldPath`. Buttons disable themselves when spending/refunding isn't possible. */
function renderPointSpender(poolKey, fieldPath) {
    const allocatedHere = getFieldPoolAllocation(fieldPath, poolKey);
    const available     = computePoolAvailable(poolKey);
    return `
    <button class="charSpend-btn" data-spend-pool="${poolKey}" data-spend-path="${fieldPath}" data-spend-delta="-1" ${allocatedHere <= 0 ? 'disabled' : ''} title="Odbierz 1 punkt">–</button>
    <button class="charSpend-btn" data-spend-pool="${poolKey}" data-spend-path="${fieldPath}" data-spend-delta="1" ${available <= 0 ? 'disabled' : ''} title="Wydaj 1 punkt">+</button>
    `;
}

/** Charakterystyki — single perk-only value per stat. Forma/Bystrość/Siła Woli also get +/- spenders for Punkty Charakterystyki. */
function renderCharacteristicsSection() {
    const rows = CHARACTERISTICS_CONFIG.map(cfg => {
        const fieldPath = `characteristics.${cfg.key}`;
        const { value, isModified, modifiers } = cfg.key === 'udzwig'
        ? computeUdzwigValue()
        : computeStatValue(CharacterState.characteristics[cfg.key]);
        const title = isModified ? escapeHtml(modifierBreakdown(modifiers)) : '';
        const spendable = CHARACTERISTIC_POOL && CHARACTERISTIC_POOL.allowedCharacteristics.includes(cfg.key);

        return `
        <tr>
        <td class="charTable-rowLabel">${escapeHtml(cfg.label)}</td>
        <td>
        <span class="charStat-readonly" ${title ? `title="${title}"` : ''}>${value}</span>
        ${spendable ? renderPointSpender('characteristicPoints', fieldPath) : ''}
        </td>
        </tr>
        `;
    }).join('');

    return `
    <section class="charSection charSection-half">
    <h2 class="charSection-title">Charakterystyki</h2>
    <table class="charTable charTable-characteristics">
    <thead><tr><th>Charakterystyka</th><th>Wartość</th></tr></thead>
    <tbody>${rows}</tbody>
    </table>
    </section>
    `;
}

/**
 * Umiejętności — each ability has two independent perk-only tracks,
 * each spendable from its own pool:
 *   Doświadczenie (Experience) — a plain number, spent from Punkty Doświadczenia
 *   Improwizacja (Improvisation) — a 1-6 level, spent from Punkty Improwizacji
 */
function renderAbilitiesSection() {
    const rows = ABILITIES_CONFIG.map(cfg => {
        const ability = CharacterState.abilities[cfg.key];
        const expPath    = `abilities.${cfg.key}.experience`;
        const improvPath = `abilities.${cfg.key}.improvisation`;
        const exp    = computeStatValue(ability.experience);
        const improv = computeStatValue(ability.improvisation);
        const expTitle    = exp.isModified    ? escapeHtml(modifierBreakdown(exp.modifiers))    : '';
        const improvTitle = improv.isModified ? escapeHtml(modifierBreakdown(improv.modifiers)) : '';

        return `
        <tr>
        <td class="charTable-rowLabel">${escapeHtml(cfg.label)}</td>
        <td>
        <span class="charStat-readonly" ${expTitle ? `title="${expTitle}"` : ''}>${exp.value}</span>
        ${renderPointSpender('skillExperiencePoints', expPath)}
        </td>
        <td>
        <span class="charStat-readonly" ${improvTitle ? `title="${improvTitle}"` : ''}>${formatImprovisation(improv.value)}</span>
        ${renderPointSpender('skillImprovisationPoints', improvPath)}
        </td>
        </tr>
        `;
    }).join('');

    return `
    <section class="charSection charSection-half">
    <h2 class="charSection-title">Umiejętności</h2>
    <table class="charTable charTable-abilities">
    <thead><tr><th>Umiejętność</th><th>Dośw.</th><th>Improw.</th></tr></thead>
    <tbody>${rows}</tbody>
    </table>
    </section>
    `;
}

/**
 * Wprawa — perk-only, like Charakterystyki/Umiejętności, but its
 * entries aren't a fixed config list: a perk can grant a level in any
 * named Wprawa (see characterState.js's 'proficiency' EFFECT_TYPES
 * entry). Only entries with a level > 0 are shown — an entry with no
 * active modifiers left (e.g. its granting perk was deactivated) just
 * drops out of the list rather than showing "—".
 */
function renderProficienciesSection() {
    return `
    <section class="charSection">
    <h2 class="charSection-title">Wprawa</h2>
    <div id="char-perks-list-wprawa">${renderProficienciesList()}</div>
    <p class="charSection-hint">Wprawa jest przyznawana wyłącznie przez atuty.</p>
    </section>
    `;
}

function renderProficienciesList() {
    const entries = Object.entries(CharacterState.proficiencies)
    .map(([name, field]) => ({ name, ...computeStatValue(field) }))
    .filter(e => e.value > 0);

    if (entries.length === 0) {
        return '<p class="charSection-hint">Brak wprawy — aktywuj odpowiednie atuty w drzewku umiejętności.</p>';
    }
    return '<ul class="charListRows">' + entries.map(e => {
        const title = e.isModified ? escapeHtml(modifierBreakdown(e.modifiers)) : '';
        return `
        <li class="charListRow">
        <span>${escapeHtml(e.name)}</span>
        <span class="charStat-readonly" ${title ? `title="${title}"` : ''}>${formatImprovisation(e.value + 1)}</span>
        </li>
        `;
    }).join('') + '</ul>';
}

/**
 * Atrybuty — perk-only free-text traits (name + description), NOT
 * numeric like everything else on the sheet. CharacterState.attributes
 * is a plain { [name]: {description, sources} } dict; a name only
 * appears here while at least one perk still grants it (see
 * characterState.js's setAttributeSource()/clearAttributeSource() and
 * perkEffects.js's routing of the 'attribute'/'attributeChoice' effect
 * types). Object keys are unique by construction, so a given name can
 * never appear twice even though multiple perks may be the ones
 * granting it.
 *
 * Training attributes are shown with a " (T. <umiejętność>)" suffix.
 *
 * An Atrybut can ALSO carry one or more numeric Doświadczenie/
 * Improwizacja bonuses (see characterState.js's ATTRIBUTE_BONUS_KINDS)
 * — those are already reflected live in the Umiejętności table above
 * (as an ordinary perk modifier, tooltip-labelled "Atrybut: <name>"),
 * so they don't need their own spending/interaction here. This section
 * just surfaces a short read-only summary alongside the description,
 * so it's clear at a glance which Atrybuty are "just flavour" and
 * which are also doing mechanical work.
 */
function renderAttributesSection() {
    return `
    <section class="charSection">
    <h2 class="charSection-title">Atrybuty</h2>
    <div id="char-attributes-list">${renderAttributesList()}</div>
    <p class="charSection-hint">Atrybuty są przyznawane wyłącznie przez atuty.</p>
    </section>
    `;
}

/** Every {key, kind, amount} bonus any currently-active source of this Atrybut carries, flattened into one list. */
function collectAttributeBonuses(entry) {
    return Object.values(entry.sources).flatMap(s => (s && s.bonuses) || []);
}

/** Short "+1 Doświadczenia (Siła), +1 Improwizacji (Wigor)" style summary, or '' if this Atrybut carries no numeric bonuses. */
function formatAttributeBonuses(entry) {
    const bonuses = collectAttributeBonuses(entry);
    if (bonuses.length === 0) return '';
    return bonuses.map(b => {
        const abilityCfg = b.key ? ABILITIES_CONFIG.find(a => a.key === b.key) : null;
        const label = b.key ? (abilityCfg ? abilityCfg.label : b.key) : 'dowolna umiejętność';
        const kindLabel = b.kind === 'improvisation' ? 'Improwizacji' : 'Doświadczenia';
        const sign = b.amount > 0 ? '+' : '';
        return `${sign}${b.amount} ${kindLabel} (${escapeHtml(label)})`;
    }).join(', ');
}

function renderAttributesList() {
    const entries = Object.entries(CharacterState.attributes);

    if (entries.length === 0) {
        return '<p class="charSection-hint">Brak atrybutów — aktywuj odpowiednie atuty w drzewku umiejętności.</p>';
    }
    return '<ul class="charListRows charListRows-attributes">' + entries.map(([name, entry]) => {
        const bonusSummary = formatAttributeBonuses(entry);
        return `
    <li class="charListRow charListRow-attribute">
    <span class="charAttribute-name">${escapeHtml(getAttributeDisplayName(name))}</span>
    <span class="charAttribute-desc">${escapeHtml(entry.description)}</span>
    ${bonusSummary ? `<span class="charAttribute-bonus">${bonusSummary}</span>` : ''}
    </li>
    `;
    }).join('') + '</ul>';
}


// ---- Atrybuty Treningowe ------------------------------------------------

function abilityLabel(key) {
    const cfg = ABILITIES_CONFIG.find(a => a.key === key);
    return cfg ? cfg.label : key;
}

/**
 * Every training attribute defined anywhere in the skill tree (plain
 * 'attribute' effects and 'attributeChoice' options flagged as
 * training), de-duplicated by name — the pool a training attribute can
 * be swapped for.
 */
function getTrainingCatalog() {
    const out = new Map();
    const nodes = (AppState.tr && AppState.tr.nodes) || [];
    const add = (name, description, bonuses, ability) => {
        if (!name || !ABILITIES_CONFIG.some(a => a.key === ability) || out.has(name)) return;
        out.set(name, {
            name,
            description: description || '',
            bonuses: (bonuses || []).map(b => ({ ...b })),
            trainingAbility: ability,
        });
    };
    for (const node of nodes) {
        for (const e of (node.effects || [])) {
            if (!e) continue;
            if (e.type === 'attribute' && e.training) {
                add(e.key, e.description, e.bonuses, e.trainingAbility);
            } else if (e.type === 'attributeChoice') {
                for (const o of (e.options || [])) {
                    if (o && o.training) add(o.name, o.description, o.bonuses, o.trainingAbility);
                }
            }
        }
    }
    return [...out.values()];
}

function renderTrainingSlotRow(slot) {
    const aLabel = abilityLabel(slot.ability);
    const swap = slot.swap;
    const slotAttr = `data-training-slot="${escapeHtml(slot.slotId)}"`;

    let status;
    if (!swap) {
        status = 'Aktywny atrybut.';
    } else if (swap.mode === 'ability') {
        status = `Wymieniony na +1 poziom doświadczenia w umiejętności ${aLabel}.`;
    } else {
        status = `Wymieniony na atrybut: ${formatAttributeName(swap.attr.name, swap.attr.trainingAbility)}.`;
    }

    const buttons = [];
    if (swap) {
        buttons.push(`<button class="charBtn charBtn-small" data-training-action="revert" ${slotAttr}>Przywróć atrybut</button>`);
    }
    if (!swap || swap.mode !== 'ability') {
        buttons.push(`<button class="charBtn charBtn-small" data-training-action="ability" ${slotAttr}>Wymień na +1 dośw. (${escapeHtml(aLabel)})</button>`);
    }
    buttons.push(`<button class="charBtn charBtn-small" data-training-action="attribute" ${slotAttr}>${swap && swap.mode === 'attribute' ? 'Zmień na inny atrybut treningowy…' : 'Wymień na inny atrybut treningowy…'}</button>`);

    return `
    <li class="charListRow" style="flex-direction:column; align-items:flex-start;">
        <span class="charAttribute-name">${escapeHtml(formatAttributeName(slot.name, slot.ability))}</span>
        <span class="charAttribute-desc" style="white-space:pre-line;">${escapeHtml(status)}</span>
        <span style="display:flex; flex-wrap:wrap; gap:0.4em;">${buttons.join('')}</span>
    </li>
    `;
}

/** "Atrybuty Treningowe" — empty string when no active perk grants a training attribute. */
function renderTrainingSection() {
    const slots = getTrainingSlots();
    if (slots.length === 0) return '';
    return `
    <section class="charSection">
    <h2 class="charSection-title">Atrybuty Treningowe</h2>
    <ul class="charListRows">${slots.map(renderTrainingSlotRow).join('')}</ul>
    <p class="charSection-hint">Atrybut treningowy można wymienić na jeden poziom doświadczenia w wskazanej umiejętności albo na inny atrybut treningowy (tylko za zgodą MG, nie częściej niż raz na sesję). Każdą wymianę można cofnąć — wymiana zostaje cofnięta także po wycofaniu atutu.</p>
    </section>
    `;
}

async function onTrainingAction(action, slotId) {
    if (action === 'revert') {
        if (revertTraining(slotId)) render();
        return;
    }
    if (action === 'ability') {
        if (swapTrainingToAbility(slotId)) render();
        return;
    }
    if (action === 'attribute') {
        const slot = getTrainingSlots().find(s => s.slotId === slotId);
        if (!slot) return;

        const candidates = getTrainingCatalog()
            .filter(c => c.name !== slot.name && !CharacterState.attributes[c.name]);
        if (candidates.length === 0) {
            window.alert('Brak innych dostępnych atrybutów treningowych, na które można zamienić ten atrybut.');
            return;
        }

        const picked = await chooseTrainingReplacement({
            currentName: formatAttributeName(slot.name, slot.ability),
            candidates,
        });
        if (picked === null) return;

        if (!window.confirm(`${TRAINING_SWAP_WARNING}\n\nZamienić na: ${formatAttributeName(picked.name, picked.trainingAbility)}?`)) return;

        if (swapTrainingToAttribute(slotId, picked)) render();
        else window.alert('Nie udało się zamienić atrybutu.');
    }
}

function renderPerksSection() {
    return `
    <section class="charSection">
    <h2 class="charSection-title">Wybrane Perki</h2>
    <div id="char-perks-list">${renderPerksList()}</div>
    </section>
    `;
}

function renderPerksList() {
    if (CharacterState.perksTaken.length === 0) {
        return '<p class="charSection-hint">Brak wybranych perków — aktywuj węzły w drzewku umiejętności.</p>';
    }
    return '<ul class="charListRows">' + CharacterState.perksTaken.map(p => `
    <li class="charListRow"><span>${escapeHtml(p.name)}</span></li>
    `).join('') + '</ul>';
}

function modifierBreakdown(modifiers) {
    return modifiers.map(m => `${m.label || m.sourceId}: ${m.amount > 0 ? '+' : ''}${m.amount}`).join('\n');
}


// ============================================================
// Event wiring (delegated on rootEl — attached once per render)
// ============================================================
function attachHandlers() {
    rootEl.querySelector('#char-print-btn').addEventListener('click', () => printCharacterSheet());

    // ---- Resetuj Wszystko ------------------------------------------
    // The ONE reset button — see resetAll.js's resetEverything() for
    // exactly what this wipes (tree progress/perks, character sheet,
    // equipment, known spells, and the progression stage). Reloads the
    // page itself once done, so no local render() call is needed here.
    rootEl.querySelector('#char-reset-btn').addEventListener('click', () => {
        const ok = window.confirm(
            'Zresetować WSZYSTKO: wybrane atuty, kartę postaci, ekwipunek, znane zaklęcia oraz etap gry (Tworzenie Postaci/Użytkowanie/Level Up)? Tej operacji nie można cofnąć.'
        );
        if (ok) resetEverything();
    });

    // ---- Zapisz / Wczytaj Postać --------------------------------
    rootEl.querySelector('#char-export-btn').addEventListener('click', () => {
        downloadCharacterExport();
    });

    const importInput = rootEl.querySelector('#char-import-file');
    rootEl.querySelector('#char-import-btn').addEventListener('click', () => importInput.click());
    importInput.addEventListener('change', async (e) => {
        const file = e.target.files[0];
        if (!file) return;

        try {
            const text = await file.text();
            const parsed = JSON.parse(text);

            const ok = window.confirm(
                'Zaimportować tę postać? Nadpisze to WSZYSTKIE obecne dane postaci — wybrane atuty, kartę postaci, ekwipunek, znane zaklęcia i etap gry. Tej operacji nie można cofnąć.'
            );
            if (!ok) return;

            const result = importCharacterFromObject(parsed);
            if (!result.ok) {
                window.alert(`Nie udało się zaimportować postaci: ${result.error}`);
                return;
            }
            // Reload so every module's own load()/mergeWithDefaults()
            // picks up the freshly-written localStorage keys, same as
            // resetAll.js's resetEverything().
            window.location.reload();
        } catch (err) {
            window.alert(`Nie udało się odczytać pliku postaci: ${err.message}`);
        } finally {
            importInput.value = '';
        }
    });

    // ---- Header ----
    rootEl.querySelector('#char-name').addEventListener('input', (e) => {
        CharacterState.name = e.target.value;
        saveCharacterState();
    });

    // "Potencjał" — the max perk-point budget. "Dostępny Potencjał" is
    // read-only and derived, so it's just patched here rather than
    // wired as its own input. setPotentialTotal() clamps to the
    // MIN_POTENTIAL floor internally and refuses (returning false) any
    // value that would drop below what's already spent — in that case
    // the input snaps back to the last valid value.
    const potentialInput     = rootEl.querySelector('#char-potential-total');
    const potentialAvailable = rootEl.querySelector('#char-potential-available');
    potentialInput.addEventListener('input', (e) => {
        const ok = setPotentialTotal(e.target.value);
        if (!ok) {
            e.target.value = CharacterState.potential.total;
        }
        potentialAvailable.textContent = computePotentialAvailable();
    });

    //Stage button wiring
    const stageBtn = rootEl.querySelector('#char-stage-btn');
    if (stageBtn) stageBtn.addEventListener('click', () => {
        const tr = AppState.tr;
        if (!tr) { window.alert('Drzewko umiejętności jeszcze się nie załadowało.'); return; }

        const stage = getStage();

        if (stage === STAGES.CREATION && !isRootNodeActive(tr)) {
            window.alert('Musisz najpierw wybrać perk "Podróżnik", zanim zakończysz Tworzenie Postaci.');
            return;
        }

        let confirmMsg = null;
        if (stage === STAGES.CREATION) {
            confirmMsg = 'Zakończyć Tworzenie Postaci? Każdy aktualnie wybrany perk o niższej wartości theta niż węzeł "Podróżnik" zostanie trwale zablokowany i nie będzie już mógł zostać cofnięty.';
        } else if (stage === STAGES.LEVELUP) {
            confirmMsg = 'Zakończyć wybór atrybutów? Każdy perk wybrany podczas tego etapu Rozwoju Postaci zostanie trwale zablokowany.';
        }
        if (confirmMsg && !window.confirm(confirmMsg)) return;

        if (advanceStage(tr)) { render(); refreshPremadeCharacterButton(); }
    });

    // ---- Resources ("current" only — "max" is derived from Charakterystyki) ----
    rootEl.querySelectorAll('.charResource-input').forEach((input) => {
        input.addEventListener('input', (e) => {
            const { resource } = e.target.dataset;
            CharacterState.resources[resource].current = Number(e.target.value) || 0;
            saveCharacterState();
        });
    });

    // ---- Damage table ----
    rootEl.querySelectorAll('.dmgTable-input').forEach((input) => {
        input.addEventListener('input', (e) => {
            const { dmgRow, dmgCol } = e.target.dataset;
            CharacterState.damage[dmgRow][dmgCol] = Number(e.target.value) || 0;
            saveCharacterState();
            rootEl.querySelector('#char-dmg-total').textContent = computeDamageTotal();
        });
    });

    // ---- Point pool spending (Charakterystyki + Umiejętności +/- buttons) ----
    // A full re-render is needed (not just a local DOM patch) because spending
    // from a pool changes that pool's "available" balance everywhere it's
    // shown, not just next to the field that was just clicked.
    rootEl.querySelectorAll('[data-spend-pool]').forEach((btn) => {
        btn.addEventListener('click', () => {
            const { spendPool, spendPath, spendDelta } = btn.dataset;
            if (adjustPoolAllocation(spendPool, spendPath, Number(spendDelta))) render();
        });
    });

    // ---- Atrybuty Treningowe: exchange / undo ----
    rootEl.querySelectorAll('[data-training-action]').forEach((btn) => {
        btn.addEventListener('click', () => {
            onTrainingAction(btn.dataset.trainingAction, btn.dataset.trainingSlot);
        });
    });
}


// ============================================================
// Small helpers
// ============================================================
function escapeHtml(str) {
    return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}
