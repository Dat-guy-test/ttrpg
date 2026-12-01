// ============================================================
// CHARACTER STATE
//
// Data model + persistence for the Character Data tab.
// Same pattern as appState.js: one mutable singleton object,
// imported and written to directly by whatever module needs it.
//
// ------------------------------------------------------------
// PERK-ONLY STAT FIELDS
// ------------------------------------------------------------
// Charakterystyki, both halves of every Umiejętność (Doświadczenie
// + Improwizacja), and every Wprawa entry are NOT editable on the
// sheet — they only change through the perk tree. Each is stored as:
//
//   { base: number, modifiers: [{ sourceId, amount, label }] }
//
// `base` is a code-level starting value (0 unless you set one
// elsewhere, e.g. a future character-creation flow) — there is no
// UI for editing it. `modifiers` is populated by perkEffects.js
// when a tree node with an `effect` is activated/deactivated.
// computeStatValue() sums base + modifiers for display.
//
// Fields are addressed by dot-path string (e.g.
// 'abilities.sila.experience', 'resources.actionPoints.max') so
// setPerkModifier() / clearPerkModifiers() work generically across
// every perk-driven NUMERIC field without special-casing each group.
//
// Resource Maxima (Punkty Akcji/Energii, Wytrzymałość) are NOT
// separate perk-driven fields at all — they're read directly off a
// linked Charakterystyka (see RESOURCE_MAX_SOURCES below), so they
// automatically track whatever perks grant that Charakterystyka.
//
// Wprawa (proficiencies) differs from the other perk-only fields in
// that its keys are NOT a fixed config list — a perk effect can
// grant a level in any named Wprawa via free text, so entries are
// created on demand the first time a perk targets that name (see
// setPerkModifier()'s 'proficiency:' special-case below).
//
// Atrybuty (attributes) are NOT numeric at all — a perk grants a
// named trait plus a free-text description, and the trait is either
// present or it isn't (no amount to add up). Because of that they
// don't go through setPerkModifier()/computeStatValue() like
// everything above; they have their own tiny source-tracked store —
// see the ATRYBUTY section and setAttributeSource()/
// clearAttributeSource() further down. An Atrybut may additionally be
// a "treningowy" (training) attribute — see the ATRYBUTY TRENINGOWE
// part of that section.
//
// Currency and Items (equipmentState.js) are ALSO not numeric fields
// here — they live in their own module entirely, with their own
// storage key, because unlike every stat above they're meant to be
// directly spent/traded by the player rather than only tracked as
// "base + perk modifiers". 'currency' and 'item' EFFECT_TYPES below
// are routed to equipmentState.js by perkEffects.js's small explicit
// branch, same pattern as 'attribute'.
// ============================================================

import { INITIAL_PERK_POINTS } from './constants.js';

const STORAGE_KEY = 'ttrpgCharacterSheet.v2'; // bumped: v1 sheets had editable base stats

import { ITEMS_CONFIG } from './equipmentState.js';
import { SPELLS_CONFIG } from './spellState.js';
// Only imports constants.js itself, so this creates no cycle — needed so
// setPotentialTotal() below can cap "Potencjał" at INITIAL_PERK_POINTS
// while the character is still in the Character Creation stage (see that
// function's comment).
import { getStage, STAGES } from './progressionState.js';

// ---- Static config: edit these arrays to add/rename/reorder fields ----

export const CHARACTERISTICS_CONFIG = [
    { key: 'forma',    label: 'Forma' },
    { key: 'bystrosc', label: 'Bystrość' },
    { key: 'silaWoli', label: 'Siła Woli' },
    { key: 'szybkosc', label: 'Szybkość' },
    { key: 'udzwig',   label: 'Udźwig' },
];

export const ABILITIES_CONFIG = [
    { key: 'sila',               label: 'Siła' },
    { key: 'wigor',              label: 'Wigor' },
    { key: 'zrecznosc',          label: 'Zręczność' },
    { key: 'czasReakcji',        label: 'Czas Reakcji' },
    { key: 'instynkt',           label: 'Instynkt' },
    { key: 'determinacja',       label: 'Determinacja' },
    { key: 'spostrzegawczosc',   label: 'Spostrzegawczość' },
    { key: 'skradanieSie',       label: 'Skradanie się' },
    { key: 'alchemia',           label: 'Alchemia' },
    { key: 'majsterkowanie',     label: 'Majsterkowanie' },
    { key: 'zaklinanie',         label: 'Zaklinanie' },
    { key: 'wiedzaMedyczna',     label: 'Wiedza Medyczna' },
    { key: 'wiedzaPowszechna',   label: 'Wiedza Powszechna' },
    { key: 'wiedzaMagiczna',     label: 'Wiedza Tajemna' },
    { key: 'wykuwanieZaklec',    label: 'Wykuwanie Zaklęć' },
    { key: 'kreacja',            label: 'Kreacja' },
    { key: 'projekcja',          label: 'Projekcja' },
    { key: 'transmutacja',       label: 'Transmutacja' },
    { key: 'przywolywanie',      label: 'Przywoływanie' },
    { key: 'destrukcja',         label: 'Destrukcja' },
];

// Rows 2-7 (critical: true) get highlighted; "Zwyk." (critical: false)
// does not. "Łącznie" is a single computed field, handled separately.
export const DAMAGE_ROWS_CONFIG = [
    { key: 'rany',        label: 'Rany',   critical: true  },
    { key: 'zlamania',    label: 'Złamania',  critical: true  },
    { key: 'wewnetrzne',  label: 'Wewnętrzne',  critical: true  },
    { key: 'temperatura', label: 'Od Temperatury',  critical: true  },
    { key: 'choroby',     label: 'Od Chorób i Trucizn',  critical: true  },
    { key: 'krytyczne',   label: 'Suma Krytycznych',  critical: true  },
    { key: 'zwykle',      label: 'Obrzęnia Zwykłe',  critical: false },
];


// Improvisation is a 1-6 level; level 0 means "no die yet". Also
// reused as-is for Wprawa levels (see refreshProficiency effect type
// below) — same dice progression, just keyed by free text instead of
// a fixed ability list.
export const IMPROVISATION_DICE = ['—', '+1d4', '+1d6', '+1d8', '+1d10', '+1d12', '+1d20'];

/** @param {number} level @returns {string} e.g. "+1d8", or "—" at level 0 */
export function formatImprovisation(level) {
    const clamped = Math.max(0, Math.min(6, Math.round(Number(level) || 0)));
    return IMPROVISATION_DICE[clamped];
}

// ------------------------------------------------------------
// RESOURCE MAXIMA — linked Charakterystyki
// ------------------------------------------------------------
// Each resource's Maximum isn't its own perk-driven field — it's
// just whatever the linked Charakterystyka currently computes to
// (base + perk modifiers). This means perks never need to target
// resource maxima directly; boosting the linked Charakterystyka is
// enough, and it's impossible for the two to drift out of sync.
export const RESOURCE_MAX_SOURCES = {
    actionPoints: 'bystrosc',
    energyPoints: 'silaWoli',
    endurance:    'forma',
};

/**
 * Udźwig's displayed/effective value is always its own perk-driven
 * value PLUS the character's current Forma — carrying capacity scales
 * with Forma on top of whatever Udźwig itself grants directly. Use
 * this instead of computeStatValue() anywhere Udźwig's value is shown.
 * @returns {{ value:number, isModified:boolean, modifiers:object[] }}
 */
export function computeUdzwigValue() {
    const base  = computeStatValue(CharacterState.characteristics.udzwig);
    const forma = computeStatValue(CharacterState.characteristics.forma);
    return { ...base, value: base.value + forma.value };
}

/**
 * @param {string} resourceKey — 'actionPoints' | 'energyPoints' | 'endurance'
 * @returns {{ value:number, isModified:boolean, modifiers:object[] }}
 */
export function computeResourceMax(resourceKey) {
    const charKey = RESOURCE_MAX_SOURCES[resourceKey];
    const field = charKey ? CharacterState.characteristics[charKey] : null;
    return computeStatValue(field);
}

// ------------------------------------------------------------
// POTENCJAŁ (perk-point budget)
// ------------------------------------------------------------
// `potential.total` is the ONLY player-editable half of this pair —
// it's the max number of perk points the tree can spend, with a
// hard floor of MIN_POTENTIAL (a fresh/blank character always starts
// with at least that many). `potential.available` is never stored;
// it's always derived as total - spent, where "spent" is the sum of
// nodeCost across every currently-active tree node — CharacterState
// .perksTaken already carries each active node's cost (see
// perkEffects.js's refreshPerksTaken()), so no separate tracking is
// needed. setPotentialTotal() is the only way to change `total` and
// refuses to drop it below whatever's already spent.
export const MIN_POTENTIAL = 25;

// ------------------------------------------------------------
// POINT POOLS
// ------------------------------------------------------------
// A perk can grant a lump of points instead of (or alongside) a fixed
// stat bump. The player then spends those points themselves, one at a
// time, via +/- buttons next to the eligible stats. Each pool tracks:
//   - granted: a perk-only {base, modifiers} field, same as any other
//     perk-driven stat — perks add to it via setPerkModifier().
//   - spent:   NOT stored directly; it's derived by summing the
//     player's own allocation modifiers (sourceId 'pool:<poolKey>')
//     across every field the pool is allowed to target. See
//     computePoolSpent()/adjustPoolAllocation() below.
//
// `targetKind` says which computeStatValue-shaped fields the pool may
// be spent on; `allowedCharacteristics` narrows that further for the
// 'characteristic' kind (only some characteristics are spendable).
export const POINT_POOLS_CONFIG = [
    {
        key: 'characteristicPoints',
        label: 'Punkty Charakterystyki',
        targetKind: 'characteristic',
        allowedCharacteristics: ['forma', 'bystrosc', 'silaWoli'],
    },
    {
        key: 'skillExperiencePoints',
        label: 'Punkty Doświadczenia',
        targetKind: 'skillExperience', // spendable on any ability's Doświadczenie
    },
    {
        key: 'skillImprovisationPoints',
        label: 'Punkty Improwizacji',
        targetKind: 'skillImprovisation', // spendable on any ability's Improwizacja
    },
];

// ------------------------------------------------------------
// EFFECT TYPES
// ------------------------------------------------------------
// Single source of truth for what a tree node's `effects` entries can
// target. Used by editMode.js to build the inspector's effect form,
// and by perkEffects.js to resolve/apply the actual effect. Add a new
// entry here to make a new kind of perk effect available in the
// editor — nothing else needs to change (with the caveat that a
// wholly non-numeric effect — like 'attribute', 'currency', or
// 'item' — needs a small explicit branch in perkEffects.js's
// applyNodeEffect/removeNodeEffect, since setPerkModifier() only
// understands numeric {base,modifiers} fields).
//
// Per-entry flags editMode.js's effect form reads:
//   needsKey         (default true)  — false for "grant points to a
//                     pool" effects; there's only one pool of each
//                     kind so no target picker is shown. Also false
//                     for 'currency' — there's only one currency.
//   freeform         (default false) — target ISN'T one of a fixed
//                     `options` list; the editor shows a text input
//                     instead of a dropdown, and the field springs
//                     into existence the first time something uses
//                     that name (Wprawa, Atrybuty).
//   needsAmount      (default true)  — false for effects with no
//                     numeric magnitude (currently just 'attribute');
//                     the editor hides the Amount input and the
//                     effect object simply omits `amount`.
//   needsDescription (default false) — true for effects that carry a
//                     free-text description alongside their name
//                     (currently just 'attribute'); the editor shows
//                     an extra textarea and the effect object carries
//                     a `description` string.
export const EFFECT_TYPES = [
    {
        value: 'characteristic',
        label: 'Zwiększ Charakterystykę (stała wartość)',
        options: CHARACTERISTICS_CONFIG,
        needsKey: true,
        fieldPath: (key) => `characteristics.${key}`,
    },
    {
        value: 'skillExperience',
        label: 'Zwiększ Doświadczenie Umiejętności (stała wartość)',
        options: ABILITIES_CONFIG,
        needsKey: true,
        fieldPath: (key) => `abilities.${key}.experience`,
    },
    {
        value: 'skillImprovisation',
        label: 'Zwiększ Poziom Improwizacji (stała wartość)',
        options: ABILITIES_CONFIG,
        needsKey: true,
        fieldPath: (key) => `abilities.${key}.improvisation`,
    },
    {
        value: 'proficiency',
        label: 'Zwiększ Poziom Wprawy (dowolna nazwa)',
        options: [],
        needsKey: true,
        freeform: true, // editor shows a text input for the target instead of a dropdown
        fieldPath: (key) => `proficiency:${key}`,
    },
    {
        value: 'attribute',
        label: 'Nadaj Atrybut (nazwa + opis)',
        options: [],
        needsKey: true,
        freeform: true,        // editor shows a text input for the name instead of a dropdown
        needsAmount: false,    // attributes are present-or-not, not additive
        needsDescription: true, // editor shows an extra description textarea
        // Not used by setPerkModifier() — attributes are non-numeric and are
        // routed to setAttributeSource()/clearAttributeSource() instead; see
        // perkEffects.js's applyNodeEffect()/removeNodeEffect(). Kept here
        // only so every EFFECT_TYPES entry has a fieldPath for consistency.
        fieldPath: (key) => `attribute:${key}`,
    },
    {
        value: 'attributeChoice',
        label: 'Nadaj Atrybut do Wyboru (gracz wybiera spośród opcji)',
        options: [],
        needsKey: false,
        needsAmount: false,
        // This effect type isn't built through the generic key/amount
        // mini-form (editMode.js's addEffectFormTemplate/wireAddEffectForm) —
        // it needs its own preset options list + pick-count editor instead.
        // See editMode.js's attributeChoiceFormTemplate/wireAttributeChoiceForm.
        custom: true,
        // Not used by setPerkModifier() — resolved at activation time via a
        // player prompt, then routed to setAttributeSource()/
        // clearAttributeSource() same as a plain 'attribute'. See
        // perkEffects.js's applyAttributeChoiceEffect().
        fieldPath: () => 'attributeChoice',
    },
    {
        value: 'characteristicPoints',
        label: 'Przyznaj Punkty Charakterystyki (Forma / Bystrość / Siła Woli)',
        options: [],
        needsKey: false,
        fieldPath: () => 'pointPools.characteristicPoints.granted',
    },
    {
        value: 'skillExperiencePoints',
        label: 'Przyznaj Punkty Doświadczenia (dowolna Umiejętność)',
        options: [],
        needsKey: false,
        fieldPath: () => 'pointPools.skillExperiencePoints.granted',
    },
    {
        value: 'skillImprovisationPoints',
        label: 'Przyznaj Punkty Improwizacji (dowolna Umiejętność)',
        options: [],
        needsKey: false,
        fieldPath: () => 'pointPools.skillImprovisationPoints.granted',
    },
    {
        value: 'currency',
        label: 'Przyznaj Walutę (Pierścienie)',
        options: [],
        needsKey: false,
        // Not used by setPerkModifier() — routed to equipmentState.js's
        // addCurrency() instead; see perkEffects.js. Kept for consistency
        // with every other EFFECT_TYPES entry having a fieldPath.
        fieldPath: () => 'equipment:currency',
    },
    {
        value: 'item',
        label: 'Przyznaj Przedmiot',
        options: ITEMS_CONFIG,
        needsKey: true,
        // Not used by setPerkModifier() — routed to equipmentState.js's
        // addItemQuantity() instead; see perkEffects.js.
        fieldPath: (key) => `equipment:item:${key}`,
    },
    {
        value: 'spellUnlock',
        label: 'Odblokuj Zaklęcie (konkretne)',
        options: SPELLS_CONFIG,
        needsKey: true,
        needsAmount: false, // known-or-not, not additive
        // Not used by setPerkModifier() — routed to spellState.js's
        // addKnownSpell()/removeKnownSpell() instead; see perkEffects.js.
        fieldPath: (key) => `spell:${key}`,
    },
    {
        value: 'spellSchoolUnlock',
        label: 'Odblokuj Zaklęcia wg Szkoły (szkoła(y) + maks. złożoność)',
        options: [],
        needsKey: false,
        needsAmount: false,
        // Like 'attributeChoice', this effect type isn't built through the
        // generic key/amount mini-form — it needs its own school-picker +
        // max-complexity editor instead. See editMode.js's
        // spellSchoolUnlockFormTemplate/wireSpellSchoolUnlockForm.
        custom: true,
        // Not used by setPerkModifier() — routed to spellState.js's
        // addSpellSchoolGrant()/removeSpellSchoolGrant() instead; see
        // perkEffects.js.
        fieldPath: () => 'spellSchoolUnlock',
    },
];


// ---- Helpers to build default shapes -----------------------------------

function makeStatField(base = 0) {
    return { base, modifiers: [] };
}

function buildDefaultState() {
    const characteristics = {};
    for (const c of CHARACTERISTICS_CONFIG) characteristics[c.key] = makeStatField(0);

    const abilities = {};
    for (const a of ABILITIES_CONFIG) {
        abilities[a.key] = {
            experience:    makeStatField(0),
            improvisation: makeStatField(1), // level 1 = +1d4, see IMPROVISATION_DICE
        };
    }

    const damage = {};
    for (const d of DAMAGE_ROWS_CONFIG) damage[d.key] = { nZal: 0, zal: 0 };

    const pointPools = {};
    for (const p of POINT_POOLS_CONFIG) pointPools[p.key] = { granted: makeStatField(0) };

    return {
        name: '',
        potential:  { total: INITIAL_PERK_POINTS }, // starting budget — see constants.js
        resources: {
            // No 'max' fields here — resource maxima are read live off a
            // linked Charakterystyka, see RESOURCE_MAX_SOURCES/computeResourceMax().
            actionPoints: { current: 0 },
            energyPoints: { current: 0 },
            endurance:    {},
        },
        damage,                 // { [rowKey]: { nZal, zal } } — freely editable
        characteristics,         // { [key]: { base, modifiers } } — perk-only
        abilities,                 // { [key]: { experience, improvisation } } — perk-only
        pointPools,                 // { [poolKey]: { granted: {base, modifiers} } } — perk-only totals; spend via adjustPoolAllocation()
        proficiencies: {},               // { [name]: { base, modifiers } } — perk-only; keys created on demand, see EFFECT_TYPES's 'proficiency' entry
        attributes: {},                     // { [name]: { description, sources: {[sourceId]: description} } } — perk-only; see ATRYBUTY section below
        perksTaken: [],                 // [{ id, name, cost }] — derived live from active tree nodes, see perkEffects.js
    };
}

/**
 * Merges a saved sheet on top of a fresh default shape. Only restores
 * the parts of the sheet a player can actually edit by hand (name,
 * potential.total, resource "current", damage) plus each perk-field's
 * `base`. Modifiers are never restored from storage — they're derived
 * from which tree nodes are currently active, and re-applied live by
 * perkEffects.js as the player (re)activates nodes each session.
 * `perksTaken`, `proficiencies`, and `attributes` are the same story:
 * rebuilt/created live from whichever nodes are active, so they're
 * deliberately never restored here either — stale data from a
 * previous session would otherwise show perks/Wprawa/Atrybuty the
 * tree doesn't actually grant anymore.
 */
function mergeWithDefaults(defaults, saved) {
    if (!saved || typeof saved !== 'object') return defaults;

    const out = defaults;
    out.name = typeof saved.name === 'string' ? saved.name : out.name;

    if (saved.potential) {
        const total = Number(saved.potential.total);
        if (Number.isFinite(total)) out.potential.total = Math.max(MIN_POTENTIAL, Math.round(total));
    }

    if (saved.resources) {
        for (const key of Object.keys(out.resources)) {
            const savedRes = saved.resources[key];
            if (!savedRes) continue;
            if ('current' in savedRes) out.resources[key].current = Number(savedRes.current) || 0;
        }
    }

    if (saved.damage) {
        for (const key of Object.keys(out.damage)) {
            if (saved.damage[key]) Object.assign(out.damage[key], saved.damage[key]);
        }
    }

    if (saved.characteristics) {
        for (const key of Object.keys(out.characteristics)) {
            const savedField = saved.characteristics[key];
            if (savedField && typeof savedField.base === 'number') out.characteristics[key].base = savedField.base;
        }
    }

    if (saved.abilities) {
        for (const key of Object.keys(out.abilities)) {
            const savedAbility = saved.abilities[key];
            if (!savedAbility) continue;
            if (savedAbility.experience && typeof savedAbility.experience.base === 'number') {
                out.abilities[key].experience.base = savedAbility.experience.base;
            }
            if (savedAbility.improvisation && typeof savedAbility.improvisation.base === 'number') {
                out.abilities[key].improvisation.base = savedAbility.improvisation.base;
            }
        }
    }

    if (saved.pointPools) {
        for (const key of Object.keys(out.pointPools)) {
            const savedPool = saved.pointPools[key];
            if (savedPool && savedPool.granted && typeof savedPool.granted.base === 'number') {
                out.pointPools[key].granted.base = savedPool.granted.base;
            }
        }
    }

    // Player-spent points (modifiers with a 'pool:' sourceId) ARE restored,
    // unlike perk modifiers — spending is a deliberate player choice, not
    // something re-derived from which tree nodes happen to be active.
    restorePoolModifiers(out, saved);

    return out;
}

function load() {
    try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (!raw) return buildDefaultState();
        return mergeWithDefaults(buildDefaultState(), JSON.parse(raw));
    } catch (e) {
        console.error('CharacterState: failed to load saved sheet — starting fresh.', e);
        return buildDefaultState();
    }
}

export const CharacterState = load();

export function saveCharacterState() {
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(CharacterState));
    } catch (e) {
        console.error('CharacterState: failed to save.', e);
    }
}

export function resetCharacterState() {
    Object.assign(CharacterState, buildDefaultState());
    resetTrainingSwaps(); // training swaps are part of the character's own progress
    saveCharacterState();
}


// ---- Computed values -----------------------------------------------------

/**
 * @param {{base:number, modifiers:{sourceId:string,amount:number,label:string}[]}} field
 * @returns {{ value:number, isModified:boolean, modifiers:object[] }}
 */
export function computeStatValue(field) {
    if (!field) return { value: 0, isModified: false, modifiers: [] };
    const value = field.modifiers.reduce((sum, m) => sum + Number(m.amount || 0), Number(field.base) || 0);
    return { value, isModified: field.modifiers.length > 0, modifiers: field.modifiers };
}

/** Sums every damage row's two columns into the "Łącznie" total. */
export function computeDamageTotal() {
    let total = 0;
    for (const row of Object.values(CharacterState.damage)) {
        total += Number(row.nZal || 0) + Number(row.zal || 0);
    }
    return total;
}

// ---- Perk-system hooks (called by perkEffects.js) -------------------------

function getByPath(path) {
    return path.split('.').reduce((obj, key) => (obj ? obj[key] : undefined), CharacterState);
}

function isStatField(node) {
    return !!node && typeof node === 'object' && Array.isArray(node.modifiers) && 'base' in node;
}

/** Recursively visits every {base, modifiers} field anywhere in CharacterState. */
function walkStatFields(node, cb) {
    if (!node || typeof node !== 'object') return;
    if (isStatField(node)) { cb(node); return; }
    for (const value of Object.values(node)) walkStatFields(value, cb);
}

/**
 * Walks `outNode` (a freshly-built default field tree) alongside
 * `savedNode` (the raw parsed JSON) and copies over only the
 * modifiers whose sourceId starts with 'pool:' — i.e. points the
 * player has actually spent — leaving perk-contributed modifiers
 * (sourceId 'node:...') to be re-derived live from active tree nodes,
 * same as before. Used by mergeWithDefaults() on load.
 */
function restorePoolModifiers(outNode, savedNode) {
    if (!outNode || typeof outNode !== 'object' || !savedNode || typeof savedNode !== 'object') return;
    if (isStatField(outNode)) {
        if (Array.isArray(savedNode.modifiers)) {
            const poolMods = savedNode.modifiers.filter(m => typeof m.sourceId === 'string' && m.sourceId.startsWith('pool:'));
            if (poolMods.length) outNode.modifiers = poolMods.map(m => ({ ...m }));
        }
        return;
    }
    for (const key of Object.keys(outNode)) {
        if (savedNode[key] !== undefined) restorePoolModifiers(outNode[key], savedNode[key]);
    }
}

/**
 * Finds (creating if necessary) the stat field for one named Wprawa
 * entry. Unlike every other perk-only field, Wprawa's key-space isn't
 * a fixed config list — a perk can target any name — so the field
 * has to be able to spring into existence the first time something
 * targets it, instead of being pre-built by buildDefaultState().
 */
function ensureProficiencyField(name) {
    const trimmed = String(name || '').trim();
    if (!trimmed) return null;
    if (!CharacterState.proficiencies[trimmed]) {
        CharacterState.proficiencies[trimmed] = makeStatField(0);
    }
    return CharacterState.proficiencies[trimmed];
}

/**
 * Sets (or clears, if amount is falsy) one perk's contribution to a
 * single perk-ready field, addressed by dot-path — e.g.
 * 'characteristics.forma', 'abilities.sila.experience'. Safe to call
 * repeatedly for the same sourceId — each call replaces that source's
 * previous modifier on this field instead of stacking duplicates.
 *
 * A fieldPath of the form 'proficiency:<name>' is a special case:
 * rather than being looked up (and required to already exist) via
 * getByPath's dot-split, it's resolved/created through
 * ensureProficiencyField() — this is what lets a perk grant Wprawa in
 * an arbitrary, freely-typed name instead of a fixed field.
 *
 * @param {string} fieldPath
 * @param {string} sourceId  — stable id, e.g. `node:${treeNode.nodeId}`
 * @param {number} amount    — modifier amount (may be negative)
 * @param {string} [label]   — human-readable reason, shown in the tooltip
 */
export function setPerkModifier(fieldPath, sourceId, amount, label = '') {
    let field;
    if (fieldPath.startsWith('proficiency:')) {
        field = ensureProficiencyField(fieldPath.slice('proficiency:'.length));
    } else {
        field = getByPath(fieldPath);
    }
    if (!isStatField(field)) {
        console.error(`CharacterState.setPerkModifier: no perk-ready field at "${fieldPath}"`);
        return;
    }
    field.modifiers = field.modifiers.filter(m => m.sourceId !== sourceId);
    if (amount) field.modifiers.push({ sourceId, amount: Number(amount), label });
}

/** Removes every NUMERIC modifier contributed by one source (e.g. one perk node) from every perk-ready field. Does not touch Atrybuty — see clearAttributeSource() for that. */
export function clearPerkModifiers(sourceId) {
    walkStatFields(CharacterState, (field) => {
        field.modifiers = field.modifiers.filter(m => m.sourceId !== sourceId);
    });
}

/** Replaces the "Wybrane Perki" list shown on the sheet. Each entry also carries its nodeCost, so computePerkPointsSpent() can total it. */
export function setPerksTaken(perkList) {
    CharacterState.perksTaken = perkList;
    saveCharacterState();
}

/** Sum of nodeCost across every currently-active tree node (see perksTaken). */
export function computePerkPointsSpent() {
    return CharacterState.perksTaken.reduce((sum, p) => sum + (Number(p.cost) || 0), 0);
}

/** "Dostępny Potencjał" — total minus whatever's currently spent. Never stored; always derived. */
export function computePotentialAvailable() {
    return CharacterState.potential.total - computePerkPointsSpent();
}

/**
 * Sets the "Potencjał" (max perk-point budget). Clamped to a floor of
 * MIN_POTENTIAL. Refuses — returning false, leaving the value
 * unchanged — if the new total would be lower than what's already
 * spent (i.e. would make "Dostępny Potencjał" negative).
 *
 * While the character is still in the Character Creation stage (see
 * progressionState.js), the total is ALSO capped at
 * INITIAL_PERK_POINTS — a player can't inflate their own starting
 * budget (and therefore how much they can spend on perks) above the
 * fixed amount every character begins with, just by typing a bigger
 * number into "Potencjał". This cap only applies during Character
 * Creation: once the stage moves on to Usage/Level Up, later stages
 * are expected to grant additional Potencjał on top of that starting
 * amount (e.g. a future Level Up flow), so the cap is not applied
 * there.
 *
 * @param {number|string} newTotal
 * @returns {boolean}
 */
export function setPotentialTotal(newTotal) {
    const spent  = computePerkPointsSpent();
    const parsed = Number(newTotal);
    let clamped = Math.max(MIN_POTENTIAL, Math.round(Number.isFinite(parsed) ? parsed : MIN_POTENTIAL));
    if (getStage() === STAGES.CREATION) {
        clamped = Math.min(clamped, INITIAL_PERK_POINTS);
    }
    if (clamped < spent) return false;
    CharacterState.potential.total = clamped;
    saveCharacterState();
    return true;
}


// ---- Point pools: player spending API --------------------------------

/** Stable modifier source id for points a player has allocated FROM a given pool. */
function poolAllocationSourceId(poolKey) {
    return `pool:${poolKey}`;
}

/** Every field-path a given pool is allowed to spend into. */
function poolTargetFieldPaths(poolKey) {
    const cfg = POINT_POOLS_CONFIG.find(p => p.key === poolKey);
    if (!cfg) return [];
    if (cfg.targetKind === 'characteristic') {
        return cfg.allowedCharacteristics.map(k => `characteristics.${k}`);
    }
    if (cfg.targetKind === 'skillExperience') {
        return ABILITIES_CONFIG.map(a => `abilities.${a.key}.experience`);
    }
    if (cfg.targetKind === 'skillImprovisation') {
        return ABILITIES_CONFIG.map(a => `abilities.${a.key}.improvisation`);
    }
    return [];
}

/** How many points from this pool are currently allocated across all its eligible fields. */
export function computePoolSpent(poolKey) {
    const sourceId = poolAllocationSourceId(poolKey);
    let spent = 0;
    for (const path of poolTargetFieldPaths(poolKey)) {
        const field = getByPath(path);
        const mod = field && field.modifiers.find(m => m.sourceId === sourceId);
        if (mod) spent += Number(mod.amount) || 0;
    }
    return spent;
}

/** granted - spent, for the "available to spend" display. */
export function computePoolAvailable(poolKey) {
    const pool = CharacterState.pointPools[poolKey];
    if (!pool) return 0;
    return computeStatValue(pool.granted).value - computePoolSpent(poolKey);
}

/** How many points from this pool are currently sitting in one specific field (for a field's own -/+ button state). */
export function getFieldPoolAllocation(fieldPath, poolKey) {
    const field = getByPath(fieldPath);
    const mod = field && field.modifiers.find(m => m.sourceId === poolAllocationSourceId(poolKey));
    return mod ? Number(mod.amount) || 0 : 0;
}

/**
 * Spends (delta > 0) or refunds (delta < 0, typically -1) one point
 * from a pool into a specific field. Refuses — returning false,
 * leaving everything unchanged — if that would refund more than was
 * put into this field, spend more than the pool currently has
 * available, or (for Improwizacja) push the field past level 6.
 * Unlike perk modifiers, a successful spend IS persisted immediately.
 *
 * @param {string} poolKey    — e.g. 'characteristicPoints'
 * @param {string} fieldPath  — e.g. 'characteristics.forma'
 * @param {number} delta      — +1 to spend a point, -1 to refund one
 * @returns {boolean}
 */
export function adjustPoolAllocation(poolKey, fieldPath, delta) {
    const poolCfg = POINT_POOLS_CONFIG.find(p => p.key === poolKey);
    const pool    = CharacterState.pointPools[poolKey];
    const field   = getByPath(fieldPath);
    if (!poolCfg || !pool || !isStatField(field)) return false;

    const nextAlloc = getFieldPoolAllocation(fieldPath, poolKey) + delta;
    if (nextAlloc < 0) return false; // can't refund more than was ever put here

    if (delta > 0) {
        const granted = computeStatValue(pool.granted).value;
        if (computePoolSpent(poolKey) + delta > granted) return false; // pool is empty

        if (poolCfg.targetKind === 'skillImprovisation') {
            const { value: currentTotal } = computeStatValue(field);
            if (currentTotal + delta > 6) return false; // dice table tops out at level 6 (+1d20)
        }
    }

    setPerkModifier(fieldPath, poolAllocationSourceId(poolKey), nextAlloc, poolCfg.label);
    saveCharacterState();
    return true;
}


// ------------------------------------------------------------
// ATRYBUTY (attributes)
// ------------------------------------------------------------
// Free-text traits granted by perks — e.g. "Żądza Krwi" with a full
// description paragraph (see nodes.json's Wampir origin for a
// real-world example of this kind of text). Unlike every perk-only
// field above, an Atrybut isn't itself a number that adds up: it's
// simply present or absent, and its name must stay unique —
// CharacterState.attributes is a plain object keyed by name, so that
// uniqueness is automatic (an object can't have two entries with the
// same key).
//
// An Atrybut CAN, however, additionally carry one or more numeric
// "bonuses" — e.g. "+1 Doświadczenia Siły" — that bump an ability's
// Doświadczenie or Improwizacja the moment the Atrybut is granted.
// These bonuses are NOT part of the free-text display; they're
// applied through the exact same setPerkModifier()/clearPerkModifiers()
// machinery every other numeric perk effect in this file uses (see
// ABILITIES_CONFIG's experience/improvisation fields), just triggered
// from setAttributeSource()/clearAttributeSource() instead of being a
// standalone EFFECT_TYPES entry — because the bonus only exists as
// part of granting the Atrybut, not on its own.
//
// Storage shape:
//   CharacterState.attributes = {
//     [name]: {
//       description: string,   // the text currently shown on the sheet
//       sources: {
//         [sourceId]: {
//           description: string,                                  // this source's text for this Atrybut
//           bonuses: {key:string, kind:'experience'|'improvisation', amount:number}[], // this source's numeric grants, if any
//           trainingAbility: string|null,                          // ABILITIES_CONFIG key if this is a training attribute
//         },
//       },
//     }
//   }
//
// Multiple perks can grant the SAME name — each gets its own entry in
// `sources`, so deactivating one doesn't remove the attribute as long
// as another source still grants it (falls back to that source's
// text instead, and its bonuses are unaffected). The attribute entry
// itself is only deleted once its `sources` dict goes empty. This
// mirrors the "many modifiers, one sourceId per contributor" shape
// used everywhere else in this file.
//
// ------------------------------------------------------------
// ATRYBUTY TRENINGOWE (training attributes)
// ------------------------------------------------------------
// A perk's attribute (plain 'attribute' effect or an 'attributeChoice'
// option) may carry `training: true` + `trainingAbility: <ability key>`.
// Such an attribute:
//   - is displayed everywhere with the suffix " (T. <ability label>)"
//     (see formatAttributeName()),
//   - can be exchanged for ONE bonus Doświadczenie level in its
//     trainingAbility, or for ANY OTHER training attribute. Either
//     exchange can be undone at any time.
//
// Each such grant is a "slot", identified by the attribute's source id.
// The ORIGINAL attribute is always remembered in `trainingGrants`
// (rebuilt live from the active perks, like every other perk derived
// state); the player's choice for each slot lives in `trainingSwaps`,
// which IS persisted (own localStorage key, bundled by
// characterExport.js):
//     trainingSwaps = { [slotId]: { mode:'ability' }
//                               | { mode:'attribute', attr:{name, description, bonuses, trainingAbility} } }
// No record = the original attribute is active.
//
// Applied state per slot:
//   original   → attribute source `<slotId>`
//   'ability'  → numeric modifier `train:<slotId>` (+1 Doświadczenia)
//   'attribute'→ attribute source `<slotId>~swap` (the replacement)
//
// Revoking the perk clears whatever is applied (clearAttributeSource)
// and treePersistence.js's markNodeInactive() calls
// dropNodeTrainingSwaps() so the swap record is forgotten too.
// ------------------------------------------------------------

/** Valid targets for an Atrybut's numeric ability bonuses. */
export const ATTRIBUTE_BONUS_KINDS = [
    { value: 'experience',    label: 'Doświadczenie' },
    { value: 'improvisation', label: 'Improwizacja' },
];

const TRAINING_STORAGE_KEY = 'ttrpgTrainingSwaps.v1';
const TRAINING_SWAP_SUFFIX = '~swap';

function isAbilityKey(key) {
    return ABILITIES_CONFIG.some(a => a.key === key);
}

/** " (T. Siła)" for a valid ability key, '' otherwise. */
export function trainingSuffix(abilityKey) {
    const cfg = ABILITIES_CONFIG.find(a => a.key === abilityKey);
    return cfg ? ` (T. ${cfg.label})` : '';
}

/** Name + training suffix (when `abilityKey` is given). */
export function formatAttributeName(name, abilityKey) {
    return `${name}${abilityKey ? trainingSuffix(abilityKey) : ''}`;
}

/** The training ability of a CharacterState.attributes entry (from any of its sources), or null. */
export function getAttributeTrainingAbility(entry) {
    if (!entry || !entry.sources) return null;
    const src = Object.values(entry.sources).find(s => s && s.trainingAbility);
    return src ? src.trainingAbility : null;
}

/** Display name (with suffix if it's a training attribute) of a currently-held attribute. */
export function getAttributeDisplayName(name) {
    return formatAttributeName(name, getAttributeTrainingAbility(CharacterState.attributes[name]));
}

/** @param {string} key — an ABILITIES_CONFIG key @param {string} kind — an ATTRIBUTE_BONUS_KINDS value */
function abilityBonusFieldPath(key, kind) {
    return `abilities.${key}.${kind}`;
}

/**
 * Resolves the field a single Atrybut bonus should target.
 *
 * A bonus with a `key` (an ABILITIES_CONFIG key) targets that specific
 * ability's Doświadczenie/Improwizacja directly, same as before.
 *
 * A bonus with NO key ("dowolna umiejętność" — any skill, player's
 * choice) instead targets the shared Punkty Doświadczenia/Punkty
 * Improwizacji POOL (see POINT_POOLS_CONFIG/pointPools above) —
 * the exact same pool a perk's 'skillExperiencePoints'/
 * 'skillImprovisationPoints' EFFECT_TYPES entry grants into. The
 * granted points then show up as ordinary spendable pool points on
 * the Umiejętności table (adjustPoolAllocation()'s +/- buttons),
 * letting the player pick which skill(s) to put them into, instead
 * of the Atrybut dictating a fixed ability up front.
 *
 * @param {{key?:string|null, kind:'experience'|'improvisation'}} bonus
 * @returns {string} a dot-path suitable for setPerkModifier()
 */
function attributeBonusFieldPath(bonus) {
    if (bonus.key) return abilityBonusFieldPath(bonus.key, bonus.kind);
    return bonus.kind === 'improvisation'
        ? 'pointPools.skillImprovisationPoints.granted'
        : 'pointPools.skillExperiencePoints.granted';
}

/**
 * Finds (creating if necessary) the entry for one named Atrybut.
 * Like Wprawa, an Atrybut's name isn't a fixed config list — any
 * name a perk targets springs into existence the first time it's
 * granted.
 */
function ensureAttributeEntry(name) {
    const trimmed = String(name || '').trim();
    if (!trimmed) return null;
    if (!CharacterState.attributes[trimmed]) {
        CharacterState.attributes[trimmed] = { description: '', sources: {} };
    }
    return CharacterState.attributes[trimmed];
}

/** Drops invalid bonus entries (bad kind / zero amount) and normalises the rest. */
function cleanBonuses(bonuses) {
    return Array.isArray(bonuses)
        ? bonuses.filter(b => b
            && (b.kind === 'experience' || b.kind === 'improvisation')
            && Number.isFinite(Number(b.amount)) && Number(b.amount) !== 0)
        .map(b => ({ key: b.key || null, kind: b.kind, amount: Number(b.amount) }))
        : [];
}

/** The plain (non-training-aware) "put this attribute on the sheet" routine. */
function applyAttributeRaw(name, sourceId, description, bonuses, trainingAbility) {
    const entry = ensureAttributeEntry(name);
    if (!entry) return;

    const cleaned = cleanBonuses(bonuses);

    entry.sources[sourceId] = {
        description: description || '',
        bonuses: cleaned,
        trainingAbility: isAbilityKey(trainingAbility) ? trainingAbility : null,
    };
    entry.description = description || '';

    cleaned.forEach((bonus, i) => {
        setPerkModifier(
            attributeBonusFieldPath(bonus),
            `attr:${sourceId}:${i}`,
            bonus.amount,
            `Atrybut: ${name}`
        );
    });
}

/** The plain "remove one source from every attribute it contributed to" routine. */
function removeAttributeSourceRaw(sourceId) {
    for (const name of Object.keys(CharacterState.attributes)) {
        const entry = CharacterState.attributes[name];
        if (!(sourceId in entry.sources)) continue;

        const removed = entry.sources[sourceId];
        delete entry.sources[sourceId];

        const removedBonuses = (removed && removed.bonuses) || [];
        removedBonuses.forEach((bonus, i) => {
            setPerkModifier(attributeBonusFieldPath(bonus), `attr:${sourceId}:${i}`, 0);
        });

        const remaining = Object.values(entry.sources);
        if (remaining.length === 0) {
            delete CharacterState.attributes[name];
        } else {
            entry.description = remaining[remaining.length - 1].description;
        }
    }
}

// ---- Training slots ---------------------------------------------------------

function sanitizeSwapAttr(a) {
    if (!a || typeof a !== 'object') return null;
    const name = String(a.name || '').trim();
    if (!name) return null;
    return {
        name,
        description: String(a.description || ''),
        bonuses: cleanBonuses(a.bonuses),
        trainingAbility: isAbilityKey(a.trainingAbility) ? a.trainingAbility : null,
    };
}

function loadTrainingSwaps() {
    try {
        const raw = localStorage.getItem(TRAINING_STORAGE_KEY);
        const parsed = raw ? JSON.parse(raw) : {};
        const out = {};
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            for (const [slotId, swap] of Object.entries(parsed)) {
                if (!swap) continue;
                if (swap.mode === 'ability') out[slotId] = { mode: 'ability' };
                else if (swap.mode === 'attribute') {
                    const attr = sanitizeSwapAttr(swap.attr);
                    if (attr) out[slotId] = { mode: 'attribute', attr };
                }
            }
        }
        return out;
    } catch (e) {
        console.error('CharacterState: failed to load training swaps — starting fresh.', e);
        return {};
    }
}

let trainingSwaps = loadTrainingSwaps(); // { [slotId]: swap } — persisted
const trainingGrants = {};              // { [slotId]: {name, description, bonuses, ability} } — rebuilt live from active perks

function saveTrainingSwaps() {
    try {
        localStorage.setItem(TRAINING_STORAGE_KEY, JSON.stringify(trainingSwaps));
    } catch (e) {
        console.error('CharacterState: failed to save training swaps.', e);
    }
}

/** Wipes every training swap (and live grant) — used by resetCharacterState(). */
export function resetTrainingSwaps() {
    trainingSwaps = {};
    for (const k of Object.keys(trainingGrants)) delete trainingGrants[k];
    saveTrainingSwaps();
}

/** Removes everything currently applied to the sheet for one slot (original, replacement and bonus level). */
function removeTrainingApplied(slotId) {
    removeAttributeSourceRaw(slotId);
    removeAttributeSourceRaw(slotId + TRAINING_SWAP_SUFFIX);
    clearPerkModifiers(`train:${slotId}`);
}

/** (Re)applies one slot according to its current swap state. */
function applyTrainingSlot(slotId) {
    const grant = trainingGrants[slotId];
    if (!grant) return;
    removeTrainingApplied(slotId);

    const swap = trainingSwaps[slotId];
    if (swap && swap.mode === 'ability') {
        setPerkModifier(`abilities.${grant.ability}.experience`, `train:${slotId}`, 1, `Trening: ${grant.name}`);
    } else if (swap && swap.mode === 'attribute' && swap.attr) {
        const a = swap.attr;
        applyAttributeRaw(a.name, slotId + TRAINING_SWAP_SUFFIX, a.description, a.bonuses, a.trainingAbility);
    } else {
        applyAttributeRaw(grant.name, slotId, grant.description, grant.bonuses, grant.ability);
    }
}

/**
 * Grants (or updates) one perk's contribution to a named Atrybut,
 * optionally including one or more numeric ability bonuses. Safe to
 * call repeatedly for the same sourceId — each call replaces that
 * source's previous text AND bonuses for this name instead of
 * duplicating them. The displayed `description` always reflects
 * whichever source was applied most recently (same "last write for
 * this sourceId wins, but every source keeps its own copy" idea as
 * setPerkModifier).
 *
 * Each valid bonus is applied immediately via setPerkModifier(),
 * under its own derived source id (`attr:<sourceId>:<bonusIndex>`) so
 * several bonuses from the same Atrybut grant apply independently.
 * Invalid entries (unrecognised kind, or a zero/NaN amount) are
 * silently dropped rather than applied as a no-op modifier.
 *
 * If `trainingAbility` is a valid ability key this is a TRAINING
 * attribute: it becomes an exchangeable slot (see the section header)
 * and whatever the player previously chose for that slot is applied.
 *
 * @param {string} name
 * @param {string} sourceId    — e.g. `node:<nodeId>:<effectIndex>`
 * @param {string} description
 * @param {{key:string|null, kind:'experience'|'improvisation', amount:number}[]} [bonuses]
 * @param {string|null} [trainingAbility] — ABILITIES_CONFIG key, or null for an ordinary attribute
 */
export function setAttributeSource(name, sourceId, description, bonuses = [], trainingAbility = null) {
    const trimmed = String(name || '').trim();
    if (!trimmed) return;

    if (isAbilityKey(trainingAbility)) {
        trainingGrants[sourceId] = {
            name: trimmed,
            description: description || '',
            bonuses: cleanBonuses(bonuses),
            ability: trainingAbility,
        };
        applyTrainingSlot(sourceId);
        return;
    }

    delete trainingGrants[sourceId];
    applyAttributeRaw(trimmed, sourceId, description, bonuses, null);
}

/**
 * Removes one source's grant from every Atrybut it contributed to
 * (a single perk node could in principle grant more than one named
 * Atrybut across its effects list, so this checks all of them),
 * clearing any numeric ability bonuses that source's grant carried
 * along with it — and, for a training attribute, whatever its slot
 * currently has applied (original attribute, replacement attribute or
 * bonus Doświadczenie level). The persisted swap RECORD is kept (so
 * edit mode re-applying an active perk doesn't lose it); it's dropped
 * by dropNodeTrainingSwaps() when the perk is really revoked.
 *
 * If an attribute still has other sources after removing this one, it
 * falls back to showing one of their descriptions instead of going
 * blank (their own bonuses are untouched); if none remain, the whole
 * attribute entry is deleted — matching clearPerkModifiers()'s "the
 * source's contribution disappears" behaviour for numeric fields.
 *
 * @param {string} sourceId
 */
export function clearAttributeSource(sourceId) {
    removeTrainingApplied(sourceId);
    delete trainingGrants[sourceId];
}

/** Forgets every persisted training swap belonging to one tree node (called when its perk is revoked). */
export function dropNodeTrainingSwaps(nodeId) {
    const prefix = `node:${nodeId}:`;
    let changed = false;
    for (const slotId of Object.keys(trainingSwaps)) {
        if (slotId.startsWith(prefix)) { delete trainingSwaps[slotId]; changed = true; }
    }
    if (changed) saveTrainingSwaps();
}

/**
 * @returns {{slotId:string, name:string, description:string, bonuses:object[], ability:string,
 *            swap: null | {mode:'ability'} | {mode:'attribute', attr:object}}[]}
 *   every training attribute currently granted by an active perk, with its swap state.
 */
export function getTrainingSlots() {
    return Object.entries(trainingGrants).map(([slotId, g]) => {
        const swap = trainingSwaps[slotId];
        return {
            slotId,
            name: g.name,
            description: g.description,
            bonuses: g.bonuses.map(b => ({ ...b })),
            ability: g.ability,
            swap: swap
                ? (swap.mode === 'attribute' ? { mode: 'attribute', attr: { ...swap.attr, bonuses: swap.attr.bonuses.map(b => ({ ...b })) } } : { mode: 'ability' })
                : null,
        };
    });
}

/** Exchanges a training attribute for +1 Doświadczenia in its training ability. @returns {boolean} */
export function swapTrainingToAbility(slotId) {
    if (!trainingGrants[slotId]) return false;
    trainingSwaps[slotId] = { mode: 'ability' };
    saveTrainingSwaps();
    applyTrainingSlot(slotId);
    return true;
}

/**
 * Exchanges a training attribute for another training attribute.
 * Refuses if the replacement is the slot's own original or the
 * character already holds an attribute of that name from elsewhere.
 * @param {string} slotId
 * @param {{name:string, description?:string, bonuses?:object[], trainingAbility?:string}} attr
 * @returns {boolean}
 */
export function swapTrainingToAttribute(slotId, attr) {
    const grant = trainingGrants[slotId];
    const clean = sanitizeSwapAttr(attr);
    if (!grant || !clean || !clean.trainingAbility) return false;
    if (clean.name === grant.name) return false;

    const existing = CharacterState.attributes[clean.name];
    if (existing && Object.keys(existing.sources).some(s => s !== slotId + TRAINING_SWAP_SUFFIX)) return false;

    trainingSwaps[slotId] = { mode: 'attribute', attr: clean };
    saveTrainingSwaps();
    applyTrainingSlot(slotId);
    return true;
}

/** Undoes any exchange: the original attribute becomes active again. @returns {boolean} */
export function revertTraining(slotId) {
    if (!trainingGrants[slotId]) return false;
    delete trainingSwaps[slotId];
    saveTrainingSwaps();
    applyTrainingSlot(slotId);
    return true;
}
