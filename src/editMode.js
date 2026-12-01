// ============================================================
// EDIT MODE
//
// Toggleable skill-tree editor with three submodes:
//   select  — click a node to inspect/edit its properties (default)
//   addNode — click the purple debug sphere to place a new node
//   connect — click a dependent node, then its prerequisite, to link them
//
// Regardless of submode, clicking an existing ARC in edit mode asks
// to delete that requirement (see handleEditModeConnectionClick,
// called from Tree.js's createLinesNTubes click handlers).
//
// ATTRIBUTE EFFECTS ("Nadaj Atrybut") can be EDITED in place (name,
// description, bonuses, training flag) via the "Edytuj" button next to
// them in the effects list, and any attribute — a plain one or an
// option of "Atrybut do Wyboru" — can be flagged as an "Atrybut
// treningowy" with a training ability (see characterState.js's
// ATRYBUTY TRENINGOWE section). Training attributes show a
// " (T. <umiejętność>)" suffix everywhere.
//
// Exports:
//   initEditMode()                  — builds the (hidden) panel DOM.
//   toggleEditMode()                — flips AppState.editMode, bound to 'E'.
//   handleEditModeNodeClick(node)   — called from TreeNode.onClick.
//   handleTreesphereClick(hit)      — called from Tree.js's treesphere.onClick.
//   handleEditModeConnectionClick(tree, ownerIndex, reqIndex)
//                                    — called from Tree.js's arc click handlers.
//
// This module only imports AppState and characterState.js (for the
// effect-type config) — no local imports back into Tree.js /
// TreeNode.js — so both are free to import THIS module without
// creating a circular import.
//
// Still out of scope (later steps): deleting nodes, editing the
// mutual-exclusion group a node belongs to (this one's actually done
// — see below).
// ============================================================

import AppState from './appState.js';
import {
    EFFECT_TYPES, CHARACTERISTICS_CONFIG, ABILITIES_CONFIG, ATTRIBUTE_BONUS_KINDS,
    formatAttributeName,
} from './characterState.js';
import { SPELL_SCHOOLS } from './spellSchema.js';

function isCharacteristicReq(req) {
    return !!req && typeof req === 'object' && !Array.isArray(req) && req.type === 'characteristic';
}

let panelEl  = null;
let bodyEl   = null; // re-rendered per selection / submode
let statusEl = null; // small transient status/error message


// ============================================================
// initEditMode
// ============================================================
export function initEditMode() {
    panelEl = document.createElement('div');
    panelEl.id = 'editorPanel';
    panelEl.className = 'editor-panel editor-hidden';

    panelEl.innerHTML = `
        <div class="editor-header">
            <strong>Edit Mode</strong>
            <span class="editor-hint">press <kbd>E</kbd> to toggle</span>
        </div>
        <div class="editor-toolbar" id="editorModeButtons">
            <button class="editor-btn editor-mode-btn" data-mode="select">Select</button>
            <button class="editor-btn editor-mode-btn" data-mode="addNode">Add Node</button>
            <button class="editor-btn editor-mode-btn" data-mode="connect">Connect</button>
            <button class="editor-btn editor-mode-btn" data-mode="deleteNode">Delete Node</button>
            <button class="editor-btn editor-mode-btn" data-mode="groups">Grupy</button>
        </div>
        <div class="editor-toolbar">
            <button class="editor-btn" id="editorExportBtn">Export nodes.json</button>
        </div>
        <div class="editor-status" id="editorStatus"></div>
        <div class="editor-body" id="editorBody">
            <em>Click a node to inspect it.</em>
        </div>
    `;

    document.body.appendChild(panelEl);
    bodyEl   = panelEl.querySelector('#editorBody');
    statusEl = panelEl.querySelector('#editorStatus');

    panelEl.querySelector('#editorExportBtn').addEventListener('click', exportTreeJSON);
    panelEl.querySelector('#editorModeButtons').addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-mode]');
        if (btn) setEditSubMode(btn.dataset.mode);
    });

    updateModeButtons();
}


// ============================================================
// toggleEditMode
// ============================================================
export function toggleEditMode() {
    AppState.editMode = !AppState.editMode;
    AppState.editSubMode = 'select';
    AppState.selectedNode = null;
    AppState.connectSourceNode = null;
    AppState.pendingNewNodePos = null;
    resetAttributeChoiceDraft();
    resetSpellSchoolUnlockDraft();
    // Toggling visibility of sheet edit mode buttons:
    document.getElementById("arcana-edit-toggle").hidden == false
    ?  document.getElementById("arcana-edit-toggle").hidden = true
    : document.getElementById("arcana-edit-toggle").hidden = false;
    document.getElementById("equip-edit-toggle").hidden == false
    ?  document.getElementById("equip-edit-toggle").hidden = true
    : document.getElementById("equip-edit-toggle").hidden = false;
    document.getElementById("manual-edit-toggle").hidden == false
    ?  document.getElementById("manual-edit-toggle").hidden = true
    : document.getElementById("manual-edit-toggle").hidden = false;
    if (panelEl) panelEl.classList.toggle('editor-hidden', !AppState.editMode);
    updateModeButtons();
    setStatus('');
    renderInspector();

    console.log(`Edit mode ${AppState.editMode ? 'ON' : 'OFF'}`);
}


// ============================================================
// setEditSubMode
// ============================================================
function setEditSubMode(mode) {
    AppState.editSubMode = mode;
    AppState.connectSourceNode = null;
    AppState.pendingNewNodePos = null;
    updateModeButtons();

    const hints = {
        select:     'Click a node to inspect and edit it.',
        addNode:    'Click anywhere on the purple sphere to place a new node.',
        connect:    'Click the DEPENDENT node first, then click its PREREQUISITE. Click an existing connection any time to delete it.',
        deleteNode: 'Click a node to delete it (you\'ll be asked to confirm).',
        groups: 'Zarządzaj grupami węzłów — twórz, edytuj i usuwaj poniżej.',
    };
    setStatus(hints[mode] || '');
    renderInspector();
}

function updateModeButtons() {
    if (!panelEl) return;
    panelEl.querySelectorAll('.editor-mode-btn').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.mode === AppState.editSubMode);
    });
}


// ============================================================
// handleEditModeNodeClick
// Routes a node click based on the current submode.
// ============================================================
export function handleEditModeNodeClick(node) {
    if (AppState.editSubMode === 'connect') {
        handleConnectClick(node);
        return;
    }
    if (AppState.editSubMode === 'deleteNode') {
        deleteNodeWithConfirm(node);
        return;
    }
    // 'select' (and 'addNode', if the user happens to click an existing
    // node instead of empty sphere) both just select it for inspection.
    AppState.selectedNode = node;
    AppState.pendingNewNodePos = null;
    resetAttributeChoiceDraft();
    resetSpellSchoolUnlockDraft();
    resetGroupDraft();
    setStatus('');
    renderInspector();
}

/** Shared by the deleteNode submode click and the inspector's own Delete button. */
function deleteNodeWithConfirm(node) {
    const ok = window.confirm(`Delete node "${node.nodeName}" (id ${node.nodeId})? This also removes any connections that reference it.`);
    if (!ok) return;

    AppState.tr.removeNode(node.nodeId);
    if (AppState.selectedNode && AppState.selectedNode.nodeId === node.nodeId) {
        AppState.selectedNode = null;
    }
    setStatus(`Deleted "${node.nodeName}".`);
    renderInspector();
}

function handleConnectClick(node) {
    if (!AppState.connectSourceNode) {
        AppState.connectSourceNode = node;
        setStatus(`Dependent node: "${node.nodeName}". Now click its prerequisite.`);
        return;
    }

    const dependent = AppState.connectSourceNode;
    AppState.connectSourceNode = null;

    if (dependent.nodeId === node.nodeId) {
        setStatus('A node can\'t require itself — pick a different prerequisite.', true);
        return;
    }
    const alreadyLinked = dependent.requires.some(req => !Array.isArray(req) && req === node.nodeId);
    if (alreadyLinked) {
        setStatus(`"${dependent.nodeName}" already requires "${node.nodeName}".`, true);
        return;
    }

    AppState.tr.addRequirement(dependent.nodeId, node.nodeId);
    setStatus(`"${dependent.nodeName}" now requires "${node.nodeName}". Click another dependent node to keep connecting.`);

    if (AppState.selectedNode && AppState.selectedNode.nodeId === dependent.nodeId) {
        renderInspector(); // refresh the open inspector if it's showing the node we just changed
    }
}


// ============================================================
// handleTreesphereClick  (addNode submode)
// ============================================================
export function handleTreesphereClick(hit) {
    if (!AppState.editMode || AppState.editSubMode !== 'addNode') return;

    // Nodes sit ON the same sphere surface as this debug sphere, so a
    // click that also hit an actual node fires both handlers off one
    // ray. Treat that as "clicked the node", not "place a node here".
    const alsoHitNode = AppState.intersects.some(i => i.object && i.object.nodeId !== undefined);
    if (alsoHitNode) return;

    const { fiDeg, thetaDeg } = AppState.tr.worldPointToFiTheta(hit.point);
    AppState.pendingNewNodePos = { fiDeg, thetaDeg };
    AppState.selectedNode = null;
    renderInspector();
    setStatus(`Placed at fi=${fiDeg.toFixed(1)}°, theta=${thetaDeg.toFixed(1)}°. Fill in the fields and click "Create Node".`);
}


// ============================================================
// handleEditModeConnectionClick  (arc click → delete, any submode)
// ============================================================
export function handleEditModeConnectionClick(tree, ownerIndex, reqIndex) {
    const owner = tree.nodes[ownerIndex];
    if (!owner || owner.requires[reqIndex] === undefined) return;

    const removed = owner.requires[reqIndex];
    const label = Array.isArray(removed) ? `one of [${removed.join(', ')}]` : removed;
    const ok = window.confirm(`Remove this connection?\n"${owner.nodeName}" requires ${label}`);
    if (!ok) return;

    tree.removeRequirement(owner.nodeId, reqIndex);
    setStatus(`Removed a requirement from "${owner.nodeName}".`);

    if (AppState.selectedNode && AppState.selectedNode.nodeId === owner.nodeId) {
        renderInspector();
    }
}


// ============================================================
// renderInspector — dispatches to the right form for current state
// ============================================================
function renderInspector() {
    if (!bodyEl) return;

    if (AppState.editSubMode === 'groups') {
        renderGroupsManager();
        return;
    }

    if (AppState.pendingNewNodePos) {
        renderNewNodeForm(AppState.pendingNewNodePos.fiDeg, AppState.pendingNewNodePos.thetaDeg);
        return;
    }
    if (!AppState.selectedNode) {
        bodyEl.innerHTML = '<em>Click a node to inspect it.</em>';
        return;
    }
    renderExistingNodeForm(AppState.selectedNode);
}


// ============================================================
// Effect list — a node can carry any number of effects. Both forms
// below show the current list (with a ✕ per entry) plus a small
// "add one more" mini-form. Adding/removing is applied immediately
// (same live-edit pattern as Requirements) rather than staged behind
// the node's "Save Changes" button.
// ============================================================

/**
 * Staged {key, kind, amount} ability bonuses for the plain "Nadaj
 * Atrybut" effect form (addEffectFormTemplate/wireAddEffectForm) —
 * only relevant while that form's type is 'attribute'. Reset
 * alongside attributeChoiceDraft (see resetAttributeChoiceDraft()),
 * since both are per-node/per-form scratch state.
 */
let attributeBonusDraft = [];

/**
 * Index into a node's `effects` array (or, for the new-node form,
 * `pendingNewNodeEffects`) of the plain 'attribute' effect currently
 * loaded into the "add effect" mini-form for editing, or null while
 * adding a brand-new effect. Reset to null every time the form is
 * (re)wired, since a freshly-built form is always in "add" mode.
 */
let editingAttributeEffectIndex = null;

/** Options for the "target" dropdown, given a chosen effect type. */
function effectFieldOptions(type) {
    const cfg = EFFECT_TYPES.find(e => e.value === type);
    return cfg ? cfg.options : [];
}

/** Rebuilds a "target" <select>'s options for the given effect type, preserving selectedKey if possible. */
function populateEffectKeyOptions(selectEl, type, selectedKey) {
    const options = effectFieldOptions(type);
    selectEl.innerHTML = options.map(o => `
        <option value="${escapeHtml(o.key)}" ${o.key === selectedKey ? 'selected' : ''}>${escapeHtml(o.label)}</option>
    `).join('');
    selectEl.disabled = options.length === 0;
}

/**
 * Renders a staged list of {key, kind, amount} ability bonuses as
 * removable rows — shared by the plain "Nadaj Atrybut" effect form
 * and the "Atrybut do Wyboru" per-option builder, both of which let
 * an Atrybut carry numeric Doświadczenie/Improwizacja bonuses
 * alongside its free-text description.
 * @param {{key:string, kind:string, amount:number}[]} bonuses
 * @param {string} removeAttr — data-attribute name for this list's remove button
 */
function renderBonusRows(bonuses, removeAttr) {
    if (!bonuses || bonuses.length === 0) return '<em>Brak bonusów.</em>';
    return bonuses.map((b, i) => {
        const abilityCfg = b.key ? ABILITIES_CONFIG.find(a => a.key === b.key) : null;
        const abilityLabel = b.key ? (abilityCfg ? abilityCfg.label : b.key) : 'Dowolna umiejętność (gracz wybiera)';
        const kindCfg = ATTRIBUTE_BONUS_KINDS.find(k => k.value === b.kind);
        const sign = b.amount > 0 ? '+' : '';
        return `
            <div class="editor-req-row">
                <span>${sign}${b.amount} ${escapeHtml(kindCfg ? kindCfg.label : b.kind)} — ${escapeHtml(abilityLabel)}</span>
                <button class="editor-btn editor-btn-small" data-${removeAttr}="${i}">✕</button>
            </div>
        `;
    }).join('');
}

/** Markup for a small "add one ability bonus" row — an ability select, a Doświadczenie/Improwizacja select, an amount input, and an add button. */
function bonusBuilderRowHTML(idPrefix) {
    return `
        <select id="${idPrefix}-bonus-ability">
            <option value="">— Dowolna umiejętność (gracz wybiera) —</option>
            ${ABILITIES_CONFIG.map(a => `<option value="${a.key}">${escapeHtml(a.label)}</option>`).join('')}
        </select>
        <select id="${idPrefix}-bonus-kind">
            ${ATTRIBUTE_BONUS_KINDS.map(k => `<option value="${k.value}">${escapeHtml(k.label)}</option>`).join('')}
        </select>
        <input id="${idPrefix}-bonus-amount" type="number" step="1" value="1" placeholder="Ilość" style="max-width:5em;" />
        <button class="editor-btn editor-btn-small" id="${idPrefix}-bonus-add-btn">Dodaj bonus</button>
    `;
}

/**
 * Reads one bonus out of a bonusBuilderRowHTML() row and pushes it
 * onto `targetArray`, then calls `onChanged()` to re-render whatever
 * list is showing it. Validation errors go through setStatus().
 * @param {string} idPrefix
 * @param {object[]} targetArray
 * @param {function} onChanged
 */
function wireBonusBuilderRow(idPrefix, targetArray, onChanged) {
    const addBtn = bodyEl.querySelector(`#${idPrefix}-bonus-add-btn`);
    if (!addBtn) return;
    addBtn.addEventListener('click', () => {
        // Empty selection = "Dowolna umiejętność (gracz wybiera)" — stored
        // as a null key, which routes this bonus into the shared Punkty
        // Doświadczenia/Improwizacji pool instead of a fixed ability (see
        // characterState.js's attributeBonusFieldPath()).
        const rawKey = bodyEl.querySelector(`#${idPrefix}-bonus-ability`).value;
        const key    = rawKey || null;
        const kind   = bodyEl.querySelector(`#${idPrefix}-bonus-kind`).value;
        const amount = Number(bodyEl.querySelector(`#${idPrefix}-bonus-amount`).value);
        if (!Number.isFinite(amount) || amount === 0) { setStatus('Bonus wymaga niezerowej wartości „Ilość”.', true); return; }
        targetArray.push({ key, kind, amount });
        onChanged();
        setStatus('');
    });
}

/**
 * Markup for the "Atrybut treningowy" checkbox + training-ability select
 * — shared by the plain attribute effect form and each "Atrybut do
 * Wyboru" option. `p` is the id prefix; the ids are `${p}-training-cb`
 * and `${p}-training-ability`.
 */
function trainingFieldsHTML(p) {
    return `
        <div>
            <label><input type="checkbox" id="${p}-training-cb" /> Atrybut treningowy (trening)</label>
            <select id="${p}-training-ability" style="display:none;">
                <option value="">— Umiejętność treningu —</option>
                ${ABILITIES_CONFIG.map(a => `<option value="${a.key}">${escapeHtml(a.label)}</option>`).join('')}
            </select>
        </div>
    `;
}

/**
 * Wires a trainingFieldsHTML() block (shows the ability select only
 * while the checkbox is ticked) and returns a small handle:
 *   read()  → { training:boolean, ability:string }
 *   write(training, ability)
 *   reset()
 */
function wireTrainingFields(p) {
    const cb  = bodyEl.querySelector(`#${p}-training-cb`);
    const sel = bodyEl.querySelector(`#${p}-training-ability`);
    const sync = () => { sel.style.display = cb.checked ? '' : 'none'; };
    cb.addEventListener('change', sync);
    sync();
    const write = (training, ability) => {
        cb.checked = !!training;
        sel.value = ability || '';
        sync();
    };
    return {
        read: () => ({ training: cb.checked, ability: sel.value }),
        write,
        reset: () => write(false, ''),
    };
}

/** Copies an option's/effect's training flags (only when it really is a training attribute). */
function copyTraining(src) {
    return (src && src.training && src.trainingAbility)
        ? { training: true, trainingAbility: src.trainingAbility }
        : {};
}

/** "(T. Siła)"-suffixed name for a plain attribute effect / attributeChoice option. */
function attributeLabel(name, src) {
    return formatAttributeName(name, src && src.training ? src.trainingAbility : null);
}

/**
 * Renders the current effects list as removable rows (reuses the
 * Requirements row styling). Most effect types show "Label — Target:
 * ±Amount"; effect types marked `needsDescription` (currently just
 * 'attribute') show "Label — Name: “description text”" instead,
 * since they don't carry a numeric amount at all — any ability
 * bonuses that Atrybut also carries are appended in brackets. Those
 * rows additionally get an "Edytuj" button.
 */
function renderEffectsList(effects) {
    if (!effects || effects.length === 0) return '<em>Brak efektów.</em>';
    return effects.map((eff, i) => {
        if (eff.type === 'attributeChoice') {
            const names = (eff.options || []).map(o => attributeLabel(o.name, o)).join(', ');
            const count = Math.max(1, Number(eff.count) || 1);
            return `
                <div class="editor-req-row">
                    <span>Atrybut do Wyboru — gracz wybiera ${count} z: ${escapeHtml(names || '(brak opcji)')}</span>
                    <span style="display:flex; gap:0.25em;">
                        <button class="editor-btn editor-btn-small" data-edit-attrchoice-effect="${i}">Edytuj</button>
                        <button class="editor-btn editor-btn-small" data-remove-effect="${i}">✕</button>
                    </span>
                </div>
            `;
        }

        if (eff.type === 'spellSchoolUnlock') {
            const schoolLabels = (eff.schools || []).map(s => (SPELL_SCHOOLS.find(o => o.value === s) || {}).label || s).join(', ');
            return `
                <div class="editor-req-row">
                    <span>Odblokowanie Zaklęć wg Szkoły — ${escapeHtml(schoolLabels || '(brak szkół)')} (maks. złożoność ${eff.maxComplexity ?? 0})</span>
                    <button class="editor-btn editor-btn-small" data-remove-effect="${i}">✕</button>
                </div>
            `;
        }

        const def = EFFECT_TYPES.find(e => e.value === eff.type);
        const defLabel = def ? def.label : eff.type;
        const needsKey = def ? def.needsKey !== false : true;
        // Freeform effects (e.g. 'proficiency', 'attribute') don't resolve
        // against a fixed options list — eff.key IS the display name already.
        const isFreeform = !!(def && def.freeform);
        const needsDescription = !!(def && def.needsDescription);
        const needsAmount = !def || def.needsAmount !== false;
        let targetLabel = needsKey
            ? (isFreeform
                ? eff.key
                : ((def && def.options.find(o => o.key === eff.key)) || {}).label || eff.key)
            : null;
        if (needsDescription && targetLabel) targetLabel = attributeLabel(targetLabel, eff);

        let line;
        if (needsDescription) {
            const descText = escapeHtml(eff.description || '');
            const bonusText = (eff.bonuses && eff.bonuses.length)
                ? ' [' + eff.bonuses.map(b => {
                    const abilityCfg = b.key ? ABILITIES_CONFIG.find(a => a.key === b.key) : null;
                    const abilityLabel = b.key ? (abilityCfg ? abilityCfg.label : b.key) : 'dowolna umiejętność';
                    const kindCfg = ATTRIBUTE_BONUS_KINDS.find(k => k.value === b.kind);
                    const sign = b.amount > 0 ? '+' : '';
                    return `${sign}${b.amount} ${kindCfg ? kindCfg.label : b.kind} ${abilityLabel}`;
                }).join(', ') + ']'
                : '';
            line = targetLabel
                ? `${escapeHtml(defLabel)} — ${escapeHtml(targetLabel)}: “${descText}”${escapeHtml(bonusText)}`
                : `${escapeHtml(defLabel)}: “${descText}”${escapeHtml(bonusText)}`;
        } else if (!needsAmount) {
            // Presence-only effect (e.g. 'spellUnlock') — no numeric amount to show.
            line = targetLabel
                ? `${escapeHtml(defLabel)} — ${escapeHtml(targetLabel)}`
                : `${escapeHtml(defLabel)}`;
        } else {
            const sign = eff.amount > 0 ? '+' : '';
            line = targetLabel
                ? `${escapeHtml(defLabel)} — ${escapeHtml(targetLabel)}: ${sign}${eff.amount}`
                : `${escapeHtml(defLabel)}: ${sign}${eff.amount}`;
        }

        const buttons = needsDescription
            ? `<span style="display:flex; gap:0.25em;">
                    <button class="editor-btn editor-btn-small" data-edit-attr-effect="${i}">Edytuj</button>
                    <button class="editor-btn editor-btn-small" data-remove-effect="${i}">✕</button>
               </span>`
            : `<button class="editor-btn editor-btn-small" data-remove-effect="${i}">✕</button>`;

        return `
            <div class="editor-req-row">
                <span>${line}</span>
                ${buttons}
            </div>
        `;
    }).join('');
}

/**
 * Markup for the "add one more effect" mini-form: type / target /
 * amount (or description) + a button. The "target" slot renders BOTH
 * a <select> (for fixed-option effect types) and a text <input> (for
 * freeform ones, e.g. 'proficiency', 'attribute'); the description
 * textarea and the amount input are both always present in the DOM
 * and toggled by wireAddEffectForm() below based on the chosen type's
 * `freeform` / `needsAmount` / `needsDescription` flags. For
 * description-carrying effects (Atrybut) it also holds the "Atrybut
 * treningowy" fields and an "Anuluj edycję" button used while an
 * existing effect is loaded for editing.
 */
function addEffectFormTemplate(idPrefix) {
    return `
        <div class="editor-row">
            <div>
                <select id="${idPrefix}-add-effect-type">
                    <option value="">Wybierz typ…</option>
                    ${EFFECT_TYPES.filter(t => !t.custom).map(t => `<option value="${t.value}">${escapeHtml(t.label)}</option>`).join('')}
                </select>
            </div>
            <div>
                <select id="${idPrefix}-add-effect-key"></select>
                <input id="${idPrefix}-add-effect-key-text" type="text" placeholder="Nazwa…" style="display:none;" />
            </div>
        </div>
        <textarea id="${idPrefix}-add-effect-desc" rows="3" placeholder="Opis atrybutu…" style="display:none;"></textarea>
        <div id="${idPrefix}-add-effect-bonuses-wrap" style="display:none;">
            <label class="editor-label">Bonusy do Umiejętności przyznawane przez ten Atrybut (opcjonalnie)</label>
            <div id="${idPrefix}-add-effect-bonuses-list">${renderBonusRows(attributeBonusDraft, 'remove-attr-bonus')}</div>
            <div class="editor-row">${bonusBuilderRowHTML(`${idPrefix}-add-effect`)}</div>
        </div>
        <div id="${idPrefix}-add-effect-training-wrap" style="display:none;">
            ${trainingFieldsHTML(`${idPrefix}-add-effect`)}
        </div>
        <div class="editor-row">
            <input id="${idPrefix}-add-effect-amount" type="number" step="1" value="1" placeholder="Ilość" />
            <button class="editor-btn editor-btn-small" id="${idPrefix}-add-effect-btn">Dodaj efekt</button>
            <button class="editor-btn editor-btn-small" id="${idPrefix}-add-effect-cancel-btn" style="display:none;">Anuluj edycję</button>
        </div>
    `;
}

/**
 * Wires the "add one more effect" mini-form built by addEffectFormTemplate().
 * `onAdd(effect, editingIndex)` is called with a validated effect object
 * once the user clicks the button; `editingIndex` is the index of the
 * 'attribute' effect that was loaded for editing (see the returned
 * handle's loadEffectForEditing()), or null when this is a brand-new
 * effect — the caller decides whether to update in place or append.
 * Validation errors are shown via setStatus().
 *
 * Most effect types target one of a fixed `options` list (a <select>)
 * and carry a numeric `amount`. Types marked `freeform: true` (e.g.
 * 'proficiency', 'attribute') target an arbitrary typed name instead —
 * for those the text input is shown and the select hidden. Types
 * marked `needsAmount: false` (currently just 'attribute') hide the
 * Amount field entirely and omit `amount` from the built effect.
 * Types marked `needsDescription: true` (currently just 'attribute')
 * show an extra description textarea and require non-empty text, plus
 * the optional training flag (`training: true, trainingAbility: key`).
 *
 * Returns { loadEffectForEditing(effect, index), resetFormDom() } so
 * the "Edytuj" button of an attribute row can load that effect back
 * into this exact form by direct DOM updates (no full re-render — for
 * a not-yet-created node a re-render would wipe pendingNewNodeEffects).
 */
function wireAddEffectForm(idPrefix, onAdd) {
    const typeSelect   = bodyEl.querySelector(`#${idPrefix}-add-effect-type`);
    const keySelect    = bodyEl.querySelector(`#${idPrefix}-add-effect-key`);
    const keyTextInput = bodyEl.querySelector(`#${idPrefix}-add-effect-key-text`);
    const descInput    = bodyEl.querySelector(`#${idPrefix}-add-effect-desc`);
    const amountInput  = bodyEl.querySelector(`#${idPrefix}-add-effect-amount`);
    const addBtn       = bodyEl.querySelector(`#${idPrefix}-add-effect-btn`);
    const cancelBtn    = bodyEl.querySelector(`#${idPrefix}-add-effect-cancel-btn`);
    const trainingCtl  = wireTrainingFields(`${idPrefix}-add-effect`);

    // A freshly built form is always in "add a new effect" mode.
    editingAttributeEffectIndex = null;

    function currentDef() {
        return EFFECT_TYPES.find(e => e.value === typeSelect.value);
    }

    function updateFieldVisibility() {
        const def = currentDef();
        const isFreeform        = !!(def && def.freeform);
        const needsDescription  = !!(def && def.needsDescription);
        const needsAmount       = !def || def.needsAmount !== false;

        keySelect.style.display    = isFreeform ? 'none' : '';
        keyTextInput.style.display = isFreeform ? '' : 'none';
        if (!isFreeform) populateEffectKeyOptions(keySelect, typeSelect.value, null);

        descInput.style.display   = needsDescription ? '' : 'none';
        amountInput.style.display = needsAmount ? '' : 'none';

        const bonusesWrap = bodyEl.querySelector(`#${idPrefix}-add-effect-bonuses-wrap`);
        if (bonusesWrap) bonusesWrap.style.display = needsDescription ? '' : 'none';
        const trainingWrap = bodyEl.querySelector(`#${idPrefix}-add-effect-training-wrap`);
        if (trainingWrap) trainingWrap.style.display = needsDescription ? '' : 'none';
    }

    updateFieldVisibility();
    typeSelect.addEventListener('change', updateFieldVisibility);

    function refreshBonusList() {
        const listEl = bodyEl.querySelector(`#${idPrefix}-add-effect-bonuses-list`);
        if (!listEl) return;
        listEl.innerHTML = renderBonusRows(attributeBonusDraft, 'remove-attr-bonus');
        listEl.querySelectorAll('[data-remove-attr-bonus]').forEach(btn => {
            btn.addEventListener('click', () => {
                attributeBonusDraft.splice(Number(btn.dataset.removeAttrBonus), 1);
                refreshBonusList();
            });
        });
    }
    refreshBonusList();
    wireBonusBuilderRow(`${idPrefix}-add-effect`, attributeBonusDraft, refreshBonusList);

    /** Back to "add a new effect" mode (button labels, type select) without touching the typed fields. */
    function resetEditingMode() {
        editingAttributeEffectIndex = null;
        typeSelect.disabled = false;
        addBtn.textContent = 'Dodaj efekt';
        cancelBtn.style.display = 'none';
    }

    /** Clears the attribute-specific inputs and returns to "add" mode. */
    function resetFormDom() {
        resetEditingMode();
        keyTextInput.value = '';
        descInput.value = '';
        // Clear IN PLACE (not `= []`) — wireBonusBuilderRow()'s "Dodaj
        // bonus" button closed over this exact array object. Reassigning
        // the variable to a new array would leave that button pushing
        // into an orphaned array nothing renders any more, silently
        // breaking every bonus added after this reset.
        attributeBonusDraft.length = 0;
        refreshBonusList();
        trainingCtl.reset();
    }

    /**
     * Loads an existing 'attribute' effect into this form for editing.
     * Nothing on the real node/pending effect changes until the
     * "Zapisz zmiany efektu" button is clicked.
     */
    function loadEffectForEditing(effect, index) {
        editingAttributeEffectIndex = index;
        typeSelect.value = effect.type;
        typeSelect.disabled = true; // the type can't change while editing
        updateFieldVisibility();

        keyTextInput.value = effect.key || '';
        descInput.value = effect.description || '';
        attributeBonusDraft.length = 0;
        (effect.bonuses || []).forEach(b => attributeBonusDraft.push({ ...b }));
        refreshBonusList();
        trainingCtl.write(!!effect.training, effect.trainingAbility);

        addBtn.textContent = 'Zapisz zmiany efektu';
        cancelBtn.style.display = '';
    }

    cancelBtn.addEventListener('click', () => {
        resetFormDom();
        setStatus('');
    });

    addBtn.addEventListener('click', () => {
        const type              = typeSelect.value;
        const def               = currentDef();
        const needsKey          = def ? def.needsKey !== false : true;
        const isFreeform         = !!(def && def.freeform);
        const needsDescription   = !!(def && def.needsDescription);
        const needsAmount        = !def || def.needsAmount !== false;

        const key         = needsKey ? (isFreeform ? keyTextInput.value.trim() : keySelect.value) : null;
        const description = needsDescription ? descInput.value.trim() : null;
        const amount       = needsAmount ? Number(amountInput.value) : null;

        if (!type) { setStatus('Wybierz typ efektu.', true); return; }
        if (needsKey && !key) { setStatus('Wybierz lub wpisz cel efektu.', true); return; }
        if (needsDescription && !description) { setStatus('Ten efekt wymaga opisu.', true); return; }
        if (needsAmount && (!Number.isFinite(amount) || amount === 0)) { setStatus('Efekt wymaga niezerowej wartości „Ilość”.', true); return; }

        const training = needsDescription ? trainingCtl.read() : { training: false, ability: '' };
        if (training.training && !training.ability) { setStatus('Atrybut treningowy wymaga wybrania umiejętności treningu.', true); return; }

        const effect = { type, key };
        if (needsAmount) effect.amount = amount;
        if (needsDescription) {
            effect.description = description;
            effect.bonuses = attributeBonusDraft.map(b => ({ ...b }));
            if (training.training) {
                effect.training = true;
                effect.trainingAbility = training.ability;
            }
        }

        const editIndex = editingAttributeEffectIndex;
        onAdd(effect, editIndex);

        if (isFreeform) keyTextInput.value = '';
        if (needsDescription) {
            descInput.value = '';
            attributeBonusDraft.length = 0;
            refreshBonusList();
            trainingCtl.reset();
        }
        resetEditingMode();
    });

    return { loadEffectForEditing, resetFormDom };
}

// ============================================================
// Attribute-choice effect builder ("Atrybut do Wyboru")
// ------------------------------------------------------------
// Unlike every other effect type, this one needs its OWN small list
// of {name, description} options staged before it can be added as a
// single effect — so it gets a dedicated mini-editor instead of going
// through addEffectFormTemplate/wireAddEffectForm. Mirrors
// itemEditor.js's pattern for building up a sub-list (e.g. Tryby
// Ataku) before submitting it as one unit. Each option may be flagged
// as a training attribute.
// ============================================================
let attributeChoiceDraft = { count: 1, options: [] };

/**
 * Staged {key, kind, amount} ability bonuses for the option CURRENTLY
 * being built OR EDITED in the "Atrybut do Wyboru" mini-editor,
 * before it's pushed onto attributeChoiceDraft.options as that
 * option's own `bonuses` list. Reset whenever attributeChoiceDraft
 * itself resets, and after each option is added/saved to the list.
 */
let attributeChoiceOptionBonusDraft = [];

/**
 * Index into a node's `effects` array (or, for the new-node form,
 * `pendingNewNodeEffects`) of the 'attributeChoice' effect currently
 * loaded into the mini-editor for editing — set by
 * wireAttributeChoiceForm()'s loadEffectForEditing(), read by its
 * "Zapisz zmiany"/"Dodaj efekt" button to decide whether to update
 * that existing effect in place or append a brand-new one. null while
 * building a brand-new effect (the normal/default state).
 */
let editingAttributeChoiceEffectIndex = null;

/**
 * Index into attributeChoiceDraft.options of the option currently
 * loaded into the "add one option" mini-form for editing, or null
 * while adding a brand-new option.
 */
let editingAttributeChoiceOptionIndex = null;

function resetAttributeChoiceDraft() {
    attributeChoiceDraft = { count: 1, options: [] };
    // These two must be cleared IN PLACE (`.length = 0`), never reassigned
    // (`= []`) — see wireBonusBuilderRow()'s comment below for why a
    // reassignment here silently breaks the "Dodaj bonus" button.
    attributeChoiceOptionBonusDraft.length = 0;
    attributeBonusDraft.length = 0;
    editingAttributeChoiceEffectIndex = null;
    editingAttributeChoiceOptionIndex = null;
}

function attributeChoiceOptionsListHTML() {
    if (attributeChoiceDraft.options.length === 0) return '<em>Brak opcji.</em>';
    const lastIdx = attributeChoiceDraft.options.length - 1;
    return attributeChoiceDraft.options.map((o, i) => {
        const bonusText = (o.bonuses && o.bonuses.length)
            ? ' [' + o.bonuses.map(b => {
                const abilityCfg = b.key ? ABILITIES_CONFIG.find(a => a.key === b.key) : null;
                const abilityLabel = b.key ? (abilityCfg ? abilityCfg.label : b.key) : 'dowolna umiejętność';
                const kindCfg = ATTRIBUTE_BONUS_KINDS.find(k => k.value === b.kind);
                const sign = b.amount > 0 ? '+' : '';
                return `${sign}${b.amount} ${kindCfg ? kindCfg.label : b.kind} ${abilityLabel}`;
            }).join(', ') + ']'
            : '';
        return `
        <div class="editor-req-row">
            <span><strong>${escapeHtml(attributeLabel(o.name, o))}</strong>${o.description ? ` — ${escapeHtml(o.description)}` : ''}${escapeHtml(bonusText)}</span>
            <span style="display:flex; gap:0.25em;">
                <button class="editor-btn editor-btn-small" data-move-attrchoice-opt-up="${i}" title="Przesuń wyżej" ${i === 0 ? 'disabled' : ''}>↑</button>
                <button class="editor-btn editor-btn-small" data-move-attrchoice-opt-down="${i}" title="Przesuń niżej" ${i === lastIdx ? 'disabled' : ''}>↓</button>
                <button class="editor-btn editor-btn-small" data-edit-attrchoice-opt="${i}">Edytuj</button>
                <button class="editor-btn editor-btn-small" data-remove-attrchoice-opt="${i}">✕</button>
            </span>
        </div>
    `;
    }).join('');
}

function attributeChoiceFormTemplate(idPrefix) {
    const editingEffect = editingAttributeChoiceEffectIndex !== null;
    const editingOption = editingAttributeChoiceOptionIndex !== null;
    return `
        <label class="editor-label">Atrybut do Wyboru — opcje, spośród których gracz wybierze</label>
        <div id="${idPrefix}-attrchoice-options-list">${attributeChoiceOptionsListHTML()}</div>
        <input id="${idPrefix}-attrchoice-name" type="text" placeholder="Nazwa atrybutu…" />
        <textarea id="${idPrefix}-attrchoice-desc" rows="2" placeholder="Opis atrybutu…"></textarea>
        ${trainingFieldsHTML(`${idPrefix}-attrchoice-opt`)}
        <div class="editor-hint">Bonusy do Umiejętności dla TEJ opcji (opcjonalnie) — dodaj przed „Dodaj opcję do listy”:</div>
        <div id="${idPrefix}-attrchoice-opt-bonuses-list">${renderBonusRows(attributeChoiceOptionBonusDraft, 'remove-attrchoice-opt-bonus')}</div>
        <div class="editor-row">${bonusBuilderRowHTML(`${idPrefix}-attrchoice-opt`)}</div>
        <div class="editor-row">
            <button class="editor-btn editor-btn-small" id="${idPrefix}-attrchoice-addopt-btn">${editingOption ? 'Zapisz opcję' : 'Dodaj opcję do listy'}</button>
            <button class="editor-btn editor-btn-small" id="${idPrefix}-attrchoice-cancelopt-btn" style="${editingOption ? '' : 'display:none;'}">Anuluj edycję opcji</button>
        </div>
        <div class="editor-row">
            <input id="${idPrefix}-attrchoice-count" type="number" min="1" value="${attributeChoiceDraft.count}" placeholder="Ile wybiera gracz" />
            <button class="editor-btn editor-btn-small" id="${idPrefix}-attrchoice-create-btn">${editingEffect ? 'Zapisz zmiany „Atrybut do Wyboru”' : 'Dodaj efekt „Atrybut do Wyboru”'}</button>
            <button class="editor-btn editor-btn-small" id="${idPrefix}-attrchoice-cancel-btn" style="${editingEffect ? '' : 'display:none;'}">Anuluj edycję efektu</button>
        </div>
        <div class="editor-hint">Kliknij „Edytuj” przy istniejącym efekcie „Atrybut do Wyboru” na liście efektów powyżej, by zmienić jego opcje (dodać/usunąć/zmienić/przestawić) lub liczbę wyboru.</div>
    `;
}

/**
 * Wires the "Atrybut do Wyboru" mini-editor built by
 * attributeChoiceFormTemplate(). `onSave(effect, editingIndex)` is
 * called once the player clicks "Dodaj efekt…"/"Zapisz zmiany…" with
 * a validated { type: 'attributeChoice', count, options } effect;
 * `editingIndex` is the index (into node.effects or
 * pendingNewNodeEffects, whichever `idPrefix` belongs to) of the
 * effect that was being edited, or null when this was a brand-new
 * effect — the caller decides whether to update-in-place or append.
 *
 * Returns a small handle — { loadEffectForEditing, resetFormDom } —
 * so the "Edytuj" button rendered next to an existing 'attributeChoice'
 * entry in renderEffectsList() can load that effect back into this
 * exact form (and, on save/cancel/removal, reset it back to "add a
 * new effect" mode) via direct DOM updates, WITHOUT triggering a full
 * renderInspector()/renderNewNodeForm() re-render — the latter would
 * be harmless for an existing node (renderExistingNodeForm() rebuilds
 * purely from node.effects) but would silently wipe
 * pendingNewNodeEffects for a not-yet-created node (renderNewNodeForm()
 * resets that array itself on every call).
 */
function wireAttributeChoiceForm(idPrefix, onSave) {
    const nameInput       = bodyEl.querySelector(`#${idPrefix}-attrchoice-name`);
    const descInput       = bodyEl.querySelector(`#${idPrefix}-attrchoice-desc`);
    const countInput      = bodyEl.querySelector(`#${idPrefix}-attrchoice-count`);
    const addOptBtn       = bodyEl.querySelector(`#${idPrefix}-attrchoice-addopt-btn`);
    const cancelOptBtn    = bodyEl.querySelector(`#${idPrefix}-attrchoice-cancelopt-btn`);
    const createBtn       = bodyEl.querySelector(`#${idPrefix}-attrchoice-create-btn`);
    const cancelEffectBtn = bodyEl.querySelector(`#${idPrefix}-attrchoice-cancel-btn`);
    const optTraining     = wireTrainingFields(`${idPrefix}-attrchoice-opt`);

    function refreshOptionBonusList() {
        const listEl = bodyEl.querySelector(`#${idPrefix}-attrchoice-opt-bonuses-list`);
        if (!listEl) return;
        listEl.innerHTML = renderBonusRows(attributeChoiceOptionBonusDraft, 'remove-attrchoice-opt-bonus');
        listEl.querySelectorAll('[data-remove-attrchoice-opt-bonus]').forEach(btn => {
            btn.addEventListener('click', () => {
                attributeChoiceOptionBonusDraft.splice(Number(btn.dataset.removeAttrchoiceOptBonus), 1);
                refreshOptionBonusList();
            });
        });
    }

    /** Resets the "add/edit one option" mini-form back to "add a new option" mode. */
    function resetOptionMiniForm() {
        editingAttributeChoiceOptionIndex = null;
        nameInput.value = '';
        descInput.value = '';
        optTraining.reset();
        attributeChoiceOptionBonusDraft.length = 0;
        refreshOptionBonusList();
        addOptBtn.textContent = 'Dodaj opcję do listy';
        cancelOptBtn.style.display = 'none';
    }

    function refreshOptionsList() {
        const listEl = bodyEl.querySelector(`#${idPrefix}-attrchoice-options-list`);
        if (!listEl) return;
        listEl.innerHTML = attributeChoiceOptionsListHTML();

        listEl.querySelectorAll('[data-remove-attrchoice-opt]').forEach(btn => {
            btn.addEventListener('click', () => {
                const idx = Number(btn.dataset.removeAttrchoiceOpt);
                attributeChoiceDraft.options.splice(idx, 1);
                // Removing the option currently loaded for editing (or one
                // before it) would otherwise silently save over the wrong
                // entry — safest is to just drop back to "add new" (same
                // rule itemEditor.js/manualEditor.js use for their own
                // staged sub-lists).
                if (editingAttributeChoiceOptionIndex !== null && idx <= editingAttributeChoiceOptionIndex) resetOptionMiniForm();
                refreshOptionsList();
            });
        });
        listEl.querySelectorAll('[data-move-attrchoice-opt-up]').forEach(btn => {
            btn.addEventListener('click', () => {
                const idx = Number(btn.dataset.moveAttrchoiceOptUp);
                if (idx <= 0) return;
                const opts = attributeChoiceDraft.options;
                [opts[idx - 1], opts[idx]] = [opts[idx], opts[idx - 1]];
                if (editingAttributeChoiceOptionIndex === idx) editingAttributeChoiceOptionIndex = idx - 1;
                else if (editingAttributeChoiceOptionIndex === idx - 1) editingAttributeChoiceOptionIndex = idx;
                refreshOptionsList();
            });
        });
        listEl.querySelectorAll('[data-move-attrchoice-opt-down]').forEach(btn => {
            btn.addEventListener('click', () => {
                const idx = Number(btn.dataset.moveAttrchoiceOptDown);
                const opts = attributeChoiceDraft.options;
                if (idx >= opts.length - 1) return;
                [opts[idx + 1], opts[idx]] = [opts[idx], opts[idx + 1]];
                if (editingAttributeChoiceOptionIndex === idx) editingAttributeChoiceOptionIndex = idx + 1;
                else if (editingAttributeChoiceOptionIndex === idx + 1) editingAttributeChoiceOptionIndex = idx;
                refreshOptionsList();
            });
        });
        listEl.querySelectorAll('[data-edit-attrchoice-opt]').forEach(btn => {
            btn.addEventListener('click', () => {
                const idx = Number(btn.dataset.editAttrchoiceOpt);
                const opt = attributeChoiceDraft.options[idx];
                if (!opt) return;
                editingAttributeChoiceOptionIndex = idx;
                nameInput.value = opt.name;
                descInput.value = opt.description || '';
                optTraining.write(!!opt.training, opt.trainingAbility);
                attributeChoiceOptionBonusDraft.length = 0;
                (opt.bonuses || []).forEach(b => attributeChoiceOptionBonusDraft.push({ ...b }));
                refreshOptionBonusList();
                addOptBtn.textContent = 'Zapisz opcję';
                cancelOptBtn.style.display = '';
                setStatus('');
            });
        });
    }

    /**
     * Resets THIS form instance's DOM (options list, count, add/save
     * button, cancel button) back to "add a brand-new effect" mode.
     * Does not itself touch node.effects/pendingNewNodeEffects — call
     * resetAttributeChoiceDraft() alongside it to also clear the
     * underlying draft/editing-index state.
     */
    function resetFormDom() {
        resetOptionMiniForm();
        refreshOptionsList();
        countInput.value = attributeChoiceDraft.count;
        createBtn.textContent = 'Dodaj efekt „Atrybut do Wyboru”';
        cancelEffectBtn.style.display = 'none';
    }

    /**
     * Loads an existing 'attributeChoice' effect into this form for
     * editing — called from the "Edytuj" button rendered next to that
     * effect by renderEffectsList(). Deep-copies the effect's options
     * (and their bonuses/training flags) into attributeChoiceDraft so
     * editing here never touches the real node/pending effect until
     * "Zapisz zmiany" is actually clicked.
     * @param {{type:string, count:number, options:object[]}} effect
     * @param {number} index — this effect's position in node.effects/pendingNewNodeEffects
     */
    function loadEffectForEditing(effect, index) {
        attributeChoiceDraft = {
            count: Math.max(1, Number(effect.count) || 1),
            options: (effect.options || []).map(o => ({
                name: o.name,
                description: o.description || '',
                bonuses: (o.bonuses || []).map(b => ({ ...b })),
                ...copyTraining(o),
            })),
        };
        editingAttributeChoiceEffectIndex = index;
        editingAttributeChoiceOptionIndex = null;
        attributeChoiceOptionBonusDraft.length = 0;

        nameInput.value = '';
        descInput.value = '';
        optTraining.reset();
        refreshOptionBonusList();
        addOptBtn.textContent = 'Dodaj opcję do listy';
        cancelOptBtn.style.display = 'none';

        countInput.value = attributeChoiceDraft.count;
        createBtn.textContent = 'Zapisz zmiany „Atrybut do Wyboru”';
        cancelEffectBtn.style.display = '';
        refreshOptionsList();
    }

    refreshOptionsList();
    refreshOptionBonusList();
    wireBonusBuilderRow(`${idPrefix}-attrchoice-opt`, attributeChoiceOptionBonusDraft, refreshOptionBonusList);

    cancelOptBtn.addEventListener('click', () => {
        resetOptionMiniForm();
        setStatus('');
    });

    addOptBtn.addEventListener('click', () => {
        const name = nameInput.value.trim();
        const description = descInput.value.trim();
        if (!name) { setStatus('Opcja atrybutu wymaga nazwy.', true); return; }

        const training = optTraining.read();
        if (training.training && !training.ability) { setStatus('Atrybut treningowy wymaga wybrania umiejętności treningu.', true); return; }

        const option = {
            name, description,
            bonuses: attributeChoiceOptionBonusDraft.map(b => ({ ...b })),
            ...(training.training ? { training: true, trainingAbility: training.ability } : {}),
        };
        if (editingAttributeChoiceOptionIndex !== null) {
            attributeChoiceDraft.options[editingAttributeChoiceOptionIndex] = option;
        } else {
            attributeChoiceDraft.options.push(option);
        }

        resetOptionMiniForm();
        refreshOptionsList();
        setStatus('');
    });

    cancelEffectBtn.addEventListener('click', () => {
        resetAttributeChoiceDraft();
        resetFormDom();
        setStatus('');
    });

    createBtn.addEventListener('click', () => {
        const count = Number(countInput.value);
        if (attributeChoiceDraft.options.length === 0) { setStatus('Dodaj przynajmniej jedną opcję atrybutu.', true); return; }
        if (!Number.isFinite(count) || count < 1) { setStatus('Liczba wyboru musi być dodatnią liczbą całkowitą.', true); return; }

        const effect = {
            type: 'attributeChoice',
            count: Math.min(Math.round(count), attributeChoiceDraft.options.length),
            options: attributeChoiceDraft.options.map(o => ({
                name: o.name,
                description: o.description,
                bonuses: (o.bonuses || []).map(b => ({ ...b })),
                ...copyTraining(o),
            })),
        };
        const editingIndex = editingAttributeChoiceEffectIndex;

        resetAttributeChoiceDraft();
        resetFormDom();
        onSave(effect, editingIndex);
    });

    return { loadEffectForEditing, resetFormDom };
}

// ============================================================
// Spell-school-unlock effect builder ("Odblokuj Zaklęcia wg Szkoły")
// ------------------------------------------------------------
// Like 'attributeChoice', this effect type needs its own small
// picker (schools + a max-complexity number) staged before it can be
// added as a single effect — so it gets a dedicated mini-editor
// instead of going through addEffectFormTemplate/wireAddEffectForm.
// ============================================================
let spellSchoolUnlockDraft = { schools: [], maxComplexity: 1 };

function resetSpellSchoolUnlockDraft() {
    spellSchoolUnlockDraft = { schools: [], maxComplexity: 1 };
}

function spellSchoolUnlockFormTemplate(idPrefix) {
    return `
        <label class="editor-label">Odblokuj Zaklęcia wg Szkoły — szkoła(y) i maksymalna złożoność</label>
        <div class="editor-checkboxGroup">
            ${SPELL_SCHOOLS.map(s => `
                <label><input type="checkbox" class="${idPrefix}-spellschool-cb" value="${s.value}" ${spellSchoolUnlockDraft.schools.includes(s.value) ? 'checked' : ''}/> ${escapeHtml(s.label)}</label>
            `).join('')}
        </div>
        <div class="editor-row">
            <input id="${idPrefix}-spellschool-maxcomplexity" type="number" min="0" step="1" value="${spellSchoolUnlockDraft.maxComplexity}" placeholder="Maks. Złożoność" />
            <button class="editor-btn editor-btn-small" id="${idPrefix}-spellschool-create-btn">Dodaj efekt „Odblokuj Zaklęcia wg Szkoły”</button>
        </div>
    `;
}

/**
 * Wires the "Odblokuj Zaklęcia wg Szkoły" mini-editor. `onAdd(effect)`
 * is called with a validated { type: 'spellSchoolUnlock', schools,
 * maxComplexity } effect once the player clicks the button.
 */
function wireSpellSchoolUnlockForm(idPrefix, onAdd) {
    bodyEl.querySelector(`#${idPrefix}-spellschool-create-btn`).addEventListener('click', () => {
        const schools = Array.from(bodyEl.querySelectorAll(`.${idPrefix}-spellschool-cb:checked`)).map(cb => cb.value);
        const maxComplexity = Number(bodyEl.querySelector(`#${idPrefix}-spellschool-maxcomplexity`).value);

        if (schools.length === 0) { setStatus('Wybierz przynajmniej jedną szkołę magii.', true); return; }
        if (!Number.isFinite(maxComplexity) || maxComplexity < 0) { setStatus('Maksymalna złożoność musi być nieujemną liczbą.', true); return; }

        onAdd({ type: 'spellSchoolUnlock', schools, maxComplexity: Math.round(maxComplexity) });
        resetSpellSchoolUnlockDraft();
    });
}

function addCharacteristicRequirement(node) {
    const stat = bodyEl.querySelector('#ed-new-req-char').value;
    const min  = Number(bodyEl.querySelector('#ed-new-req-char-min').value);

    if (!Number.isFinite(min)) { setStatus('Podaj liczbową wartość minimalną.', true); return; }

    const ok = AppState.tr.addRequirement(node.nodeId, { type: 'characteristic', stat, min });
    setStatus(ok ? `Dodano wymóg charakterystyki do "${node.nodeName}".` : 'Nie udało się dodać wymogu.', !ok);
    renderInspector();
}

// ============================================================
// Existing-node form (properties + requirements + effect)
// ============================================================
function renderExistingNodeForm(node) {
    const fiDeg    = -node.fi * 180 / Math.PI;
    const thetaDeg =  node.theta * 180 / Math.PI;

    const requiresRows = (node.requires.length === 0)
        ? '<em>No requirements.</em>'
        : node.requires.map((req, i) => {
            let label;
            if (Array.isArray(req)) {
                label = `OR: ${req.join(', ')}`;
            } else if (isCharacteristicReq(req)) {
                const cfg = CHARACTERISTICS_CONFIG.find(c => c.key === req.stat);
                label = `Charakterystyka: ${cfg ? cfg.label : req.stat} ≥ ${req.min}`;
            } else {
                label = `AND: ${req}`;
            }
            return `<div class="editor-req-row">
                <span>${escapeHtml(label)}</span>
                <button class="editor-btn editor-btn-small" data-remove-req="${i}">✕</button>
            </div>`;
    }).join('');

    bodyEl.innerHTML = `
        <div class="editor-field readonly">
            <span class="editor-label">ID</span><span>${escapeHtml(node.nodeId)}</span>
        </div>

        <label class="editor-label" for="ed-name">Name</label>
        <input id="ed-name" type="text" value="${escapeHtml(node.nodeName)}" />

        <label class="editor-label" for="ed-desc">Description (use &lt;D&gt; for line breaks)</label>
        <textarea id="ed-desc" rows="5">${escapeHtml(node.nodeDesc)}</textarea>

        <label class="editor-label" for="ed-hover">Hover text</label>
        <input id="ed-hover" type="text" value="${escapeHtml(node.hovertext)}" />

        <div class="editor-row">
            <div>
                <label class="editor-label" for="ed-cost">Cost</label>
                <input id="ed-cost" type="number" value="${node.nodeCost}" />
            </div>
            <div>
                <label class="editor-label" for="ed-temp">Temperature (K)</label>
                <input id="ed-temp" type="number" value="${node.temperature}" />
            </div>
        </div>

        <div class="editor-row">
            <div>
                <label class="editor-label" for="ed-fi">Fi (deg)</label>
                <input id="ed-fi" type="number" step="0.1" value="${fiDeg.toFixed(2)}" />
            </div>
            <div>
                <label class="editor-label" for="ed-theta">Theta (deg)</label>
                <input id="ed-theta" type="number" step="0.1" value="${thetaDeg.toFixed(2)}" />
            </div>
        </div>

        <div class="editor-row">
            <button class="editor-btn editor-save-btn" id="ed-save">Save Changes</button>
            <button class="editor-btn editor-btn-danger" id="ed-delete">Delete Node</button>
        </div>

        <label class="editor-label">Requirements</label>
        ${requiresRows}
        <div class="editor-row">
            <input id="ed-new-req" type="text" placeholder="id — or id1,id2 for OR" />
            <button class="editor-btn editor-btn-small" id="ed-add-req">Add</button>
        </div>
        <div class="editor-row">
            <select id="ed-new-req-char">
                ${CHARACTERISTICS_CONFIG.map(c => `<option value="${c.key}">${escapeHtml(c.label)}</option>`).join('')}
            </select>
            <input id="ed-new-req-char-min" type="number" placeholder="Min" />
            <button class="editor-btn editor-btn-small" id="ed-add-req-char">Add Charakterystykę</button>
        </div>

        <label class="editor-label">Efekty perku (wpływ na arkusz postaci)</label>
        <div id="ed-effects-list">${renderEffectsList(node.effects)}</div>
        ${addEffectFormTemplate('ed')}
        <div class="editor-hint">Jeden perk może mieć wiele efektów — dodaj kolejne po kolei. Zmiany są zapisywane od razu, bez „Save Changes”. „Edytuj” przy efekcie „Nadaj Atrybut” ładuje go do formularza powyżej (nazwa, opis, bonusy, atrybut treningowy).</div>

        ${attributeChoiceFormTemplate('ed')}
        <div class="editor-hint">Powyższe „Atrybut do Wyboru” pozwala graczowi samodzielnie wybrać (przy aktywacji perku) jeden lub więcej atrybutów spośród podanych opcji.</div>

        ${spellSchoolUnlockFormTemplate('ed')}
        <div class="editor-hint">Powyższe „Odblokuj Zaklęcia wg Szkoły” daje dostęp do KAŻDEGO zaklęcia z Wielkiej Księgi pasującego do wybranych szkół, o złożoności nie większej niż podana.</div>

        <label class="editor-label" for="ed-exclgroup">Mutual-exclusion group</label>
        <select id="ed-exclgroup">
            <option value="">None</option>
            ${(AppState.tr.mutExclGroups || []).map(g => `
                <option value="${escapeHtml(g.label)}" ${node.excl && node.excl.label === g.label ? 'selected' : ''}>
                    ${escapeHtml(g.label)} (max ${g.max}, ${g.members.length} member${g.members.length === 1 ? '' : 's'})
                </option>
            `).join('')}
            <option value="__new__">+ New group…</option>
        </select>

        <div id="ed-newgroup-wrap" style="display:none;">
            <label class="editor-label" for="ed-newgroup-label">New group label</label>
            <input id="ed-newgroup-label" type="text" placeholder="e.g. origins" />
        </div>

        <label class="editor-label" for="ed-exclmax">Max active in this group</label>
        <input id="ed-exclmax" type="number" min="1" value="${node.excl ? node.excl.max : 1}" />

        <div class="editor-field readonly">
            <span class="editor-label">Current group</span><span>${formatExclGroup(node.excl)}</span>
        </div>
        <div class="editor-field readonly">
            <span class="editor-label">Active</span><span>${node.nodeActive ? 'Yes' : 'No'}</span>
        </div>
    `;

    const attrEffectFormHandle = wireAddEffectForm('ed', (effect, editIdx) => {
        if (editIdx !== null && editIdx !== undefined) {
            AppState.tr.updateNodeEffectAt(node.nodeId, editIdx, effect);
        } else {
            AppState.tr.addNodeEffect(node.nodeId, effect);
        }
        renderInspector(); // re-render the node form, same as adding a Requirement does today
    });
    const attrChoiceFormHandle = wireAttributeChoiceForm('ed', (effect, editingIndex) => {
        if (editingIndex !== null) {
            AppState.tr.updateNodeEffectAt(node.nodeId, editingIndex, effect);
        } else {
            AppState.tr.addNodeEffect(node.nodeId, effect);
        }
        renderInspector();
    });
    wireSpellSchoolUnlockForm('ed', (effect) => {
        AppState.tr.addNodeEffect(node.nodeId, effect);
        renderInspector();
    });
    bodyEl.querySelectorAll('[data-remove-effect]').forEach(btn => {
        btn.addEventListener('click', () => {
            const idx = Number(btn.dataset.removeEffect);
            // Removing the attributeChoice effect currently loaded in the
            // mini-editor above (or one before it, which would shift this
            // one's index) would otherwise silently let "Zapisz zmiany"
            // save over the wrong entry — safest is to just drop the
            // mini-editor back to "add a new effect" mode. (The attribute
            // effect form is rebuilt by renderInspector() below, which
            // also resets its own editing index.)
            if (editingAttributeChoiceEffectIndex !== null && idx <= editingAttributeChoiceEffectIndex) {
                resetAttributeChoiceDraft();
            }
            AppState.tr.removeNodeEffectAt(node.nodeId, idx);
            renderInspector();
        });
    });
    bodyEl.querySelectorAll('[data-edit-attrchoice-effect]').forEach(btn => {
        btn.addEventListener('click', () => {
            const idx = Number(btn.dataset.editAttrchoiceEffect);
            const effect = node.effects[idx];
            if (effect && effect.type === 'attributeChoice') {
                attrChoiceFormHandle.loadEffectForEditing(effect, idx);
                setStatus('');
            }
        });
    });
    bodyEl.querySelectorAll('[data-edit-attr-effect]').forEach(btn => {
        btn.addEventListener('click', () => {
            const idx = Number(btn.dataset.editAttrEffect);
            const effect = node.effects[idx];
            if (effect && effect.type === 'attribute') {
                attrEffectFormHandle.loadEffectForEditing(effect, idx);
                setStatus('');
            }
        });
    });

    const exclSelect  = bodyEl.querySelector('#ed-exclgroup');
    const newGroupWrap = bodyEl.querySelector('#ed-newgroup-wrap');
    const maxInput    = bodyEl.querySelector('#ed-exclmax');

    exclSelect.addEventListener('change', () => {
        const val = exclSelect.value;
        newGroupWrap.style.display = (val === '__new__') ? '' : 'none';

        if (val === '__new__' || val === '') {
            maxInput.value = 1;
        } else {
            const g = (AppState.tr.mutExclGroups || []).find(g => g.label === val);
            if (g) maxInput.value = g.max;
        }
    });

    bodyEl.querySelector('#ed-save').addEventListener('click', () => saveNode(node));
    bodyEl.querySelector('#ed-delete').addEventListener('click', () => deleteNodeWithConfirm(node));
    bodyEl.querySelector('#ed-add-req').addEventListener('click', () => addRequirementFromInput(node));
    bodyEl.querySelector('#ed-add-req-char').addEventListener('click', () => addCharacteristicRequirement(node));
    bodyEl.querySelectorAll('[data-remove-req]').forEach(btn => {
        btn.addEventListener('click', () => {
            AppState.tr.removeRequirement(node.nodeId, Number(btn.dataset.removeReq));
            renderInspector();
        });
    });
}

function saveNode(node) {
    const name  = bodyEl.querySelector('#ed-name').value.trim();
    const desc  = bodyEl.querySelector('#ed-desc').value;
    const hover = bodyEl.querySelector('#ed-hover').value;
    const cost  = Number(bodyEl.querySelector('#ed-cost').value);
    const temp  = Number(bodyEl.querySelector('#ed-temp').value);
    const fiDeg = Number(bodyEl.querySelector('#ed-fi').value);
    const thDeg = Number(bodyEl.querySelector('#ed-theta').value);

    const exclSelectVal = bodyEl.querySelector('#ed-exclgroup').value;
    const newGroupLabel = bodyEl.querySelector('#ed-newgroup-label')?.value.trim() ?? '';
    const exclMax = Number(bodyEl.querySelector('#ed-exclmax').value);

    if (!name) { setStatus('Name can\'t be empty.', true); return; }
    if (!Number.isFinite(temp) || temp <= 0) { setStatus('Temperature must be a positive number.', true); return; }
    if (!Number.isFinite(fiDeg) || !Number.isFinite(thDeg)) { setStatus('Fi/theta must be numbers.', true); return; }

    let groupLabel = null;
    if (exclSelectVal === '__new__') {
        if (!newGroupLabel) { setStatus('New group needs a label.', true); return; }
        groupLabel = newGroupLabel;
    } else if (exclSelectVal) {
        groupLabel = exclSelectVal;
    }
    if (groupLabel && (!Number.isFinite(exclMax) || exclMax < 1)) {
        setStatus('Max active must be at least 1.', true); return;
    }

    node.nodeName    = name;
    node.nodeDesc    = desc;
    node.hovertext   = hover;
    node.nodeCost    = cost;
    node.temperature = temp; // doesn't re-tint the already-loaded star texture — cosmetic only on export

    AppState.tr.setNodeExclGroup(node.nodeId, groupLabel, groupLabel ? exclMax : undefined);

    const moved = fiDeg !== (-node.fi * 180 / Math.PI) || thDeg !== (node.theta * 180 / Math.PI);
    if (moved) {
        node.reposition(fiDeg, thDeg);
        AppState.tr.rebuildArcs(); // arc geometry is baked at draw time — redraw so it follows the move
    }

    setStatus(`Saved "${node.nodeName}".${moved ? ' Position updated.' : ''}`);
    renderInspector();
}

function addRequirementFromInput(node) {
    const raw = bodyEl.querySelector('#ed-new-req').value.trim();
    if (!raw) return;

    const entry = raw.includes(',')
        ? raw.split(',').map(s => s.trim()).filter(Boolean)
        : raw;

    const ok = AppState.tr.addRequirement(node.nodeId, entry);
    setStatus(ok ? `Added requirement to "${node.nodeName}".` : 'Could not add that requirement.', !ok);
    renderInspector();
}


// ============================================================
// New-node form (addNode submode)
// ============================================================

// The node doesn't exist yet, so its effects can't be live-edited
// against the tree the way an existing node's can — they're staged
// here and only submitted once "Create Node" is clicked. Reset every
// time the form (re)opens.
let pendingNewNodeEffects = [];

// Handles returned by wireAttributeChoiceForm('new', …) and
// wireAddEffectForm('new', …) for the currently-open "Add Node" form —
// let renderPendingEffectsList()'s "Edytuj" buttons load an effect back
// into the matching mini-editor via direct DOM updates, WITHOUT doing a
// full renderNewNodeForm() re-render, which would otherwise reset
// pendingNewNodeEffects and every draft back to empty on every call.
let newNodeAttrChoiceFormHandle = null;
let newNodeAttrEffectFormHandle = null;

function renderNewNodeForm(fiDeg, thetaDeg) {
    pendingNewNodeEffects = [];
    resetAttributeChoiceDraft();
    resetSpellSchoolUnlockDraft();

    bodyEl.innerHTML = `
        <div class="editor-field readonly">
            <span class="editor-label">Placing new node at</span>
            <span>fi ${fiDeg.toFixed(2)}°, theta ${thetaDeg.toFixed(2)}°</span>
        </div>

        <label class="editor-label" for="new-id">ID (optional — auto-generated if blank)</label>
        <input id="new-id" type="text" placeholder="e.g. 11" />

        <label class="editor-label" for="new-name">Name</label>
        <input id="new-name" type="text" value="New Node" />

        <label class="editor-label" for="new-desc">Description (use &lt;D&gt; for line breaks)</label>
        <textarea id="new-desc" rows="4"></textarea>

        <label class="editor-label" for="new-hover">Hover text</label>
        <input id="new-hover" type="text" />

        <div class="editor-row">
            <div>
                <label class="editor-label" for="new-cost">Cost</label>
                <input id="new-cost" type="number" value="1" />
            </div>
            <div>
                <label class="editor-label" for="new-temp">Temperature (K)</label>
                <input id="new-temp" type="number" value="6000" />
            </div>
        </div>

        <label class="editor-label">Efekty perku (opcjonalnie)</label>
        <div id="new-effects-list"><em>Brak efektów.</em></div>
        ${addEffectFormTemplate('new')}

        ${attributeChoiceFormTemplate('new')}

        ${spellSchoolUnlockFormTemplate('new')}

        <button class="editor-btn editor-save-btn" id="new-create">Create Node</button>
        <button class="editor-btn" id="new-cancel">Cancel</button>
    `;

    newNodeAttrEffectFormHandle = wireAddEffectForm('new', (effect, editIdx) => {
        if (editIdx !== null && editIdx !== undefined) {
            pendingNewNodeEffects[editIdx] = effect;
        } else {
            pendingNewNodeEffects.push(effect);
        }
        renderPendingEffectsList();
        setStatus('');
    });
    newNodeAttrChoiceFormHandle = wireAttributeChoiceForm('new', (effect, editingIndex) => {
        if (editingIndex !== null) {
            pendingNewNodeEffects[editingIndex] = effect;
        } else {
            pendingNewNodeEffects.push(effect);
        }
        renderPendingEffectsList();
        setStatus('');
    });
    wireSpellSchoolUnlockForm('new', (effect) => {
        pendingNewNodeEffects.push(effect);
        renderPendingEffectsList();
        setStatus('');
    });
    renderPendingEffectsList();

    bodyEl.querySelector('#new-create').addEventListener('click', () => createNodeFromForm(fiDeg, thetaDeg));
    bodyEl.querySelector('#new-cancel').addEventListener('click', () => {
        AppState.pendingNewNodePos = null;
        setStatus('');
        renderInspector();
    });
}

/** Re-renders just the #new-effects-list div (not the whole form) so other typed fields stay intact. */
function renderPendingEffectsList() {
    const listEl = bodyEl.querySelector('#new-effects-list');
    if (!listEl) return;
    listEl.innerHTML = renderEffectsList(pendingNewNodeEffects);
    listEl.querySelectorAll('[data-remove-effect]').forEach(btn => {
        btn.addEventListener('click', () => {
            const idx = Number(btn.dataset.removeEffect);
            pendingNewNodeEffects.splice(idx, 1);
            // Same "drop back to add-new" rule as the existing-node form's
            // equivalent handler — see its comment above.
            if (editingAttributeChoiceEffectIndex !== null && idx <= editingAttributeChoiceEffectIndex) {
                resetAttributeChoiceDraft();
                if (newNodeAttrChoiceFormHandle) newNodeAttrChoiceFormHandle.resetFormDom();
            }
            if (editingAttributeEffectIndex !== null && idx <= editingAttributeEffectIndex) {
                if (newNodeAttrEffectFormHandle) newNodeAttrEffectFormHandle.resetFormDom();
            }
            renderPendingEffectsList();
        });
    });
    listEl.querySelectorAll('[data-edit-attrchoice-effect]').forEach(btn => {
        btn.addEventListener('click', () => {
            const idx = Number(btn.dataset.editAttrchoiceEffect);
            const effect = pendingNewNodeEffects[idx];
            if (effect && effect.type === 'attributeChoice' && newNodeAttrChoiceFormHandle) {
                newNodeAttrChoiceFormHandle.loadEffectForEditing(effect, idx);
                setStatus('');
            }
        });
    });
    listEl.querySelectorAll('[data-edit-attr-effect]').forEach(btn => {
        btn.addEventListener('click', () => {
            const idx = Number(btn.dataset.editAttrEffect);
            const effect = pendingNewNodeEffects[idx];
            if (effect && effect.type === 'attribute' && newNodeAttrEffectFormHandle) {
                newNodeAttrEffectFormHandle.loadEffectForEditing(effect, idx);
                setStatus('');
            }
        });
    });
}

function createNodeFromForm(fiDeg, thetaDeg) {
    const id    = bodyEl.querySelector('#new-id').value.trim();
    const name  = bodyEl.querySelector('#new-name').value.trim();
    const desc  = bodyEl.querySelector('#new-desc').value;
    const hover = bodyEl.querySelector('#new-hover').value;
    const cost  = Number(bodyEl.querySelector('#new-cost').value);
    const temp  = Number(bodyEl.querySelector('#new-temp').value);

    if (!name) { setStatus('Name can\'t be empty.', true); return; }
    if (!Number.isFinite(temp) || temp <= 0) { setStatus('Temperature must be a positive number.', true); return; }

    const node = AppState.tr.addNode({
        id, name, desc, hoverText: hover, cost, temperature: temp, fi: fiDeg, theta: thetaDeg,
        effects: pendingNewNodeEffects,
    });
    if (!node) { setStatus(`Couldn't create node — id "${id}" is already taken.`, true); return; }

    AppState.editSubMode = 'select';
    AppState.pendingNewNodePos = null;
    AppState.selectedNode = node;
    updateModeButtons();
    setStatus(`Created "${node.nodeName}" (id ${node.nodeId}). Link it up in Connect mode or below.`);
    renderInspector();
}


// ============================================================
// Export
// ============================================================
function exportTreeJSON() {
    if (!AppState.tr) { setStatus('Tree isn\'t loaded yet.', true); return; }

    const data = AppState.tr.toJSON();
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url  = URL.createObjectURL(blob);

    const a = document.createElement('a');
    a.href = url;
    a.download = 'nodes.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);

    setStatus('Exported nodes.json — replace the file in your project and commit it.');
}

// ============================================================
// Groups manager ("Grupy" submode)
// ------------------------------------------------------------
// Unlike nodes, groups aren't placed by clicking the sphere — their
// center/label/click-area are typed in as fi/theta numbers, same
// pattern as a node's Charakterystyka requirement inputs. Existing
// groups are listed with Edit/✕ buttons; editing loads a group into
// the same staged draft a brand-new group uses.
// ============================================================
let groupDraft = { id: null, center: { fi: 0, theta: 0 }, label: { text: '', fi: 0, theta: 0 }, clickArea: [] };
let editingGroupId = null;

function resetGroupDraft() {
    groupDraft = { id: null, center: { fi: 0, theta: 0 }, label: { text: '', fi: 0, theta: 0 }, clickArea: [] };
    editingGroupId = null;
}

function renderClickAreaList() {
    if (groupDraft.clickArea.length === 0) return '<em>Brak zakresów.</em>';
    return groupDraft.clickArea.map((r, i) => `
        <div class="editor-req-row">
            <span>Fi: ${r.fiMin}–${r.fiMax}, Theta: ${r.thetaMin}–${r.thetaMax}</span>
            <button class="editor-btn editor-btn-small" data-remove-ca="${i}">✕</button>
        </div>
    `).join('');
}

function renderGroupsManager() {
    if (!bodyEl) return;
    const groups = (AppState.tr && AppState.tr.groups) || [];

    bodyEl.innerHTML = `
        <label class="editor-label">Istniejące Grupy</label>
        <div id="groups-existing-list">${groups.length === 0 ? '<em>Brak grup.</em>' : groups.map(g => `
            <div class="editor-req-row">
                <span>${escapeHtml(g.label.text || g.id)}</span>
                <span style="display:flex; gap:0.25em;">
                    <button class="editor-btn editor-btn-small" data-edit-group="${escapeHtml(g.id)}">Edytuj</button>
                    <button class="editor-btn editor-btn-small" data-remove-group="${escapeHtml(g.id)}">✕</button>
                </span>
            </div>
        `).join('')}</div>

        <label class="editor-label" style="margin-top:1em;">${editingGroupId ? 'Edytuj Grupę' : 'Nowa Grupa'}</label>
        <input id="grp-id" type="text" placeholder="ID grupy (opcjonalnie)" value="${escapeHtml(groupDraft.id || '')}" ${editingGroupId ? 'disabled' : ''} />

        <label class="editor-label">Centrum Grupy (kamera celuje tutaj po kliknięciu)</label>
        <div class="editor-row">
            <input id="grp-center-fi" type="number" step="0.1" placeholder="Fi" value="${groupDraft.center.fi}" />
            <input id="grp-center-theta" type="number" step="0.1" placeholder="Theta" value="${groupDraft.center.theta}" />
        </div>

        <label class="editor-label">Etykieta</label>
        <input id="grp-label-text" type="text" placeholder="Tekst etykiety" value="${escapeHtml(groupDraft.label.text)}" />
        <div class="editor-row">
            <input id="grp-label-fi" type="number" step="0.1" placeholder="Fi etykiety" value="${groupDraft.label.fi}" />
            <input id="grp-label-theta" type="number" step="0.1" placeholder="Theta etykiety" value="${groupDraft.label.theta}" />
        </div>

        <label class="editor-label">Obszar Kliknięcia (zakresy Fi/Theta — może być kilka)</label>
        <div id="grp-clickarea-list">${renderClickAreaList()}</div>
        <div class="editor-row">
            <input id="grp-ca-fimin" type="number" step="0.1" placeholder="Fi min" />
            <input id="grp-ca-fimax" type="number" step="0.1" placeholder="Fi max" />
            <input id="grp-ca-thmin" type="number" step="0.1" placeholder="Theta min" />
            <input id="grp-ca-thmax" type="number" step="0.1" placeholder="Theta max" />
            <button class="editor-btn editor-btn-small" id="grp-ca-add-btn">Dodaj zakres</button>
        </div>

        <div class="editor-row" style="margin-top:0.5em;">
            <button class="editor-btn editor-save-btn" id="grp-save-btn">${editingGroupId ? 'Zapisz Zmiany' : 'Utwórz Grupę'}</button>
            <button class="editor-btn" id="grp-cancel-btn" style="${editingGroupId ? '' : 'display:none;'}">Anuluj edycję</button>
        </div>
        <div class="editor-hint">Kliknięcie w pusty obszar drzewka (poza węzłami i liniami) wewnątrz podanego zakresu Fi/Theta, gdy kamera jest wystarczająco oddalona (patrz GROUP_PAN_MIN_FOV w constants.js), przesuwa widok do centrum grupy.</div>
    `;

    wireGroupsManager();
}

function wireGroupsManager() {
    // ---- Edit an existing group ------------------------------------
    bodyEl.querySelectorAll('[data-edit-group]').forEach(btn => {
        btn.addEventListener('click', () => {
            const group = AppState.tr.resolveGroup(btn.dataset.editGroup);
            if (!group) return;
            editingGroupId = group.id;
            groupDraft = {
                id: group.id,
                center: { ...group.center },
                label: { ...group.label },
                clickArea: group.clickArea.map(r => ({ ...r })),
            };
            renderGroupsManager();
            setStatus('');
        });
    });

    // ---- Delete an existing group ----------------------------------
    bodyEl.querySelectorAll('[data-remove-group]').forEach(btn => {
        btn.addEventListener('click', () => {
            const id = btn.dataset.removeGroup;
            const group = AppState.tr.resolveGroup(id);
            if (!group) return;
            if (!window.confirm(`Usunąć grupę "${group.label.text || id}"?`)) return;

            AppState.tr.removeGroup(id);
            if (editingGroupId === id) resetGroupDraft();
            setStatus(`Usunięto grupę "${id}".`);
            renderGroupsManager();
        });
    });

    // ---- Simple draft fields ---------------------------------------
    const idInput = bodyEl.querySelector('#grp-id');
    if (idInput) idInput.addEventListener('input', (e) => { groupDraft.id = e.target.value.trim() || null; });

    bodyEl.querySelector('#grp-center-fi').addEventListener('input', (e) => { groupDraft.center.fi = Number(e.target.value) || 0; });
    bodyEl.querySelector('#grp-center-theta').addEventListener('input', (e) => { groupDraft.center.theta = Number(e.target.value) || 0; });
    bodyEl.querySelector('#grp-label-text').addEventListener('input', (e) => { groupDraft.label.text = e.target.value; });
    bodyEl.querySelector('#grp-label-fi').addEventListener('input', (e) => { groupDraft.label.fi = Number(e.target.value) || 0; });
    bodyEl.querySelector('#grp-label-theta').addEventListener('input', (e) => { groupDraft.label.theta = Number(e.target.value) || 0; });

    // ---- Click-area ranges -----------------------------------------
    // Only the list's own container is re-rendered (not the whole
    // manager), so half-typed values in the other inputs survive.
    function refreshClickAreaList() {
        const listEl = bodyEl.querySelector('#grp-clickarea-list');
        if (!listEl) return;
        listEl.innerHTML = renderClickAreaList();
        listEl.querySelectorAll('[data-remove-ca]').forEach(btn => {
            btn.addEventListener('click', () => {
                groupDraft.clickArea.splice(Number(btn.dataset.removeCa), 1);
                refreshClickAreaList();
            });
        });
    }
    refreshClickAreaList();

    bodyEl.querySelector('#grp-ca-add-btn').addEventListener('click', () => {
        const fields = ['#grp-ca-fimin', '#grp-ca-fimax', '#grp-ca-thmin', '#grp-ca-thmax']
            .map(sel => bodyEl.querySelector(sel));
        const raw = fields.map(f => f.value.trim());
        if (raw.some(v => v === '')) { setStatus('Wypełnij wszystkie cztery pola zakresu (Fi min/max, Theta min/max).', true); return; }

        const [fiMin, fiMax, thetaMin, thetaMax] = raw.map(Number);
        if (![fiMin, fiMax, thetaMin, thetaMax].every(Number.isFinite)) { setStatus('Zakresy muszą być liczbami.', true); return; }

        groupDraft.clickArea.push({ fiMin, fiMax, thetaMin, thetaMax });
        fields.forEach(f => { f.value = ''; });
        refreshClickAreaList();
        setStatus('');
    });

    // ---- Save / cancel ----------------------------------------------
    bodyEl.querySelector('#grp-save-btn').addEventListener('click', () => {
        if (groupDraft.clickArea.length === 0) { setStatus('Dodaj przynajmniej jeden zakres obszaru kliknięcia.', true); return; }
        if (!groupDraft.label.text.trim()) { setStatus('Etykieta wymaga tekstu.', true); return; }

        if (editingGroupId) {
            AppState.tr.updateGroup(editingGroupId, groupDraft);
            setStatus(`Zapisano grupę "${editingGroupId}".`);
        } else {
            groupDraft.id = bodyEl.querySelector('#grp-id').value.trim() || null;
            const group = AppState.tr.addGroup(groupDraft);
            if (!group) { setStatus('Nie udało się utworzyć grupy — ID już zajęte.', true); return; }
            setStatus(`Utworzono grupę "${group.id}".`);
        }
        resetGroupDraft();
        renderGroupsManager();
    });

    bodyEl.querySelector('#grp-cancel-btn').addEventListener('click', () => {
        resetGroupDraft();
        renderGroupsManager();
        setStatus('');
    });
}

// ============================================================
// Small helpers
// ============================================================

function setStatus(msg, isError) {
    if (!statusEl) return;
    statusEl.textContent = msg;
    statusEl.classList.toggle('editor-status-error', !!isError);
}

/** Renders a node's shared mutual-exclusion group object, if any. */
function formatExclGroup(group) {
    if (!group) return 'None';
    const members = Array.isArray(group.members) ? group.members.join(', ') : '(invalid members list — check nodes.json)';
    return `"${group.label}" (max ${group.max} active, members: ${members})`;
}

function escapeHtml(str) {
    return String(str ?? '')
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;');
}
