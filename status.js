export const STORE_KEY = 'gamja_rp_status';
export const AI_KEY = 'gamja_rp_status_ai';
const LEGACY_MANUAL_KEY = 'gamja_rp_status_manual';

export const DEFAULT_FIELDS = [
    ['날짜', '현재 롤플레잉 날짜를 YYYY.MM.DD (Mon) 형식으로 표시'],
    ['시간', '현재 롤플레잉 시간을 HH:MM으로 표시'],
    ['날씨', '현재 롤플레잉의 날씨를 짧은 단어로 표시하고, 이모지 1개 노출 (예: ☀️ 맑음)'],
    ['기온', '현재 롤플레잉의 기온을 섭씨(°C)로 표기'],
    ['장소', '현재 롤플레잉의 장소를 간단하게 표시'],
    ['옷차림', '현재 {{char}}의 옷차림을 간단하게 표시'],
    ['호감도', '{{user}}에 대한 {{char}}의 호감도를 퍼센트(%)로 표시', 'gauge'],
    ['속마음', '현재 {{char}}의 속마음을 1-2문장으로 표시'],
].map(([key, rule, type = 'text']) => ({ key, label: key, type, enabled: true, rule }));

function validKey(key) {
    return typeof key === 'string' && key.length <= 40
        && /^[\p{L}\p{N}_][\p{L}\p{M}\p{N}_-]*$/u.test(key)
        && !['항목들', '__proto__', 'constructor', 'prototype'].includes(key)
        && !key.endsWith('_게이지');
}

export function createFieldKey(label, used) {
    const slug = label.normalize('NFC')
        .replace(/[^\p{L}\p{M}\p{N}_-]+/gu, '_')
        .replace(/^[^\p{L}\p{N}]+|_+$/gu, '')
        .slice(0, 40)
        .replace(/[\uD800-\uDBFF]$/, '');
    const base = validKey(slug) ? slug : 'field';
    let key = base;
    for (let index = 2; used.has(key); index++) {
        const suffix = `_${index}`;
        key = base.slice(0, 40 - suffix.length).replace(/[\uD800-\uDBFF]$/, '') + suffix;
    }
    return key;
}

export function indexFields(fields, includeLegacyNames = true) {
    const byKey = new Map(fields.map(field => [field.key, field]));
    for (const field of fields) {
        for (const name of [field.variable, ...(field.variableAliases ?? [])]) {
            if (validKey(name) && !byKey.has(name)) byKey.set(name, field);
        }
    }
    // Older profiles and chat updates use 애정 for the built-in 호감도 field.
    if (includeLegacyNames) {
        if (!byKey.has('호감도') && byKey.has('애정')) byKey.set('호감도', byKey.get('애정'));
        if (!byKey.has('애정') && byKey.has('호감도')) byKey.set('애정', byKey.get('호감도'));
    }
    return byKey;
}

export function assignThemeVariables(fields) {
    const claims = indexFields(fields, false);
    const namesByField = new Map(fields.map(field => [field, []]));
    for (const [name, field] of claims) namesByField.get(field).push(name);
    const used = new Set(claims.keys());

    return fields.map(field => {
        const { variable: previous, variableAliases = [], ...saved } = field;
        const owned = namesByField.get(field);
        for (const name of owned) used.delete(name);
        const variable = createFieldKey(field.label || field.key, used);
        for (const name of owned) used.add(name);
        used.add(variable);

        // Keep the original key for chat history and previous names for saved themes.
        const aliases = new Set([...variableAliases, previous].filter(validKey));
        aliases.delete(field.key);
        aliases.delete(variable);
        if (variable !== field.key) saved.variable = variable;
        if (aliases.size) saved.variableAliases = [...aliases];
        return saved;
    });
}

export function normalizeValue(field, value) {
    if (value === null || (typeof value === 'string' && !value.trim())) return null;
    if (field.type === 'gauge') {
        const number = typeof value === 'string' && /^-?\d+(?:\.\d+)?\s*%?$/.test(value.trim())
            ? Number.parseFloat(value) : value;
        if (typeof number !== 'number' || !Number.isFinite(number)) return undefined;
        return Math.round(Math.max(0, Math.min(100, number)));
    }
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
    if (typeof value === 'string') return value.trim();
    return undefined;
}

function cleanPatch(entries, byKey) {
    const result = {};
    for (const [key, raw] of entries) {
        const field = byKey.get(key);
        if (!field) continue;
        const value = normalizeValue(field, raw);
        if (value !== undefined) result[field.key] = value;
    }
    return result;
}

function applyPatch(values, patch) {
    const updated = { ...values };
    for (const [key, value] of Object.entries(patch)) {
        if (value === null) delete updated[key];
        else updated[key] = value;
    }
    return updated;
}

function different(left, right, fields) {
    return fields.some(({ key, enabled }) => {
        if (!enabled) return false;
        const before = Object.hasOwn(left, key) ? left[key] : undefined;
        const after = Object.hasOwn(right, key) ? right[key] : undefined;
        return before !== after;
    });
}

const PROTOCOL = /(?:^[ \t]*```(?:json)?[ \t]*\r?\n[ \t]*)?\[\[RP_STATUS\]\]([\s\S]*?)(\[\[\/RP_STATUS\]\]|(?![\s\S]))(?:[ \t]*\r?\n[ \t]*```[ \t]*(?=\r?$))?/gim;
const OPENING = '[[RP_STATUS]]';
const HAS_PROTOCOL = /\[\[RP_STATUS\]\]/i;
const FENCE_BEFORE_BLOCK = /(?:^|\n)[ \t]*```(?:json)?[ \t]*$/i;

export function stripStatus(text, streaming = false) {
    if (typeof text !== 'string') return text;
    let cleaned = HAS_PROTOCOL.test(text) ? text.replace(PROTOCOL, '').trimEnd() : text;
    if (streaming) {
        const marker = cleaned.lastIndexOf('[[');
        if (marker !== -1 && OPENING.startsWith(cleaned.slice(marker).toUpperCase())) {
            cleaned = cleaned.slice(0, marker).trimEnd().replace(FENCE_BEFORE_BLOCK, '').trimEnd();
        }
    }
    return cleaned;
}

const GAP = String.raw`[\s\\\u200b\u2060\ufeff]*`;
const looseTag = slash => String.raw`(?:\\?\[${GAP}){1,2}${slash}${GAP}RP[\s\\_-]*STATUS${GAP}\](?:${GAP}\])?`;
const OPEN_TAG = looseTag('');
const CLOSE_TAG = looseTag('/');
// Without a closing marker, stop at the end of the JSON so roleplay text after it is never lost.
const LOOSE_BLOCK = new RegExp(
    String.raw`(?:\x60{3}(?:json)?\s*)?${OPEN_TAG}(?:((?:(?!${OPEN_TAG})[\s\S])*?)${CLOSE_TAG}|(\s*(?:\x60{3}(?:json)?\s*)?\{[^{}]*\}))?(?:\s*(?:${CLOSE_TAG}|${OPEN_TAG}(?=\s*(?:\x60{3}\s*)?$)))?(?:\s*\x60{3}(?=\s*(?:\n|$)))?`, 'gi');
const BARE_BLOCK = /(?:```(?:json)?\s*)?(\{[^{}]*\})\s*(?:```)?\s*$/i;

export function parseStatusCode(code) {
    const json = code.replace(new RegExp(`${OPEN_TAG}|${CLOSE_TAG}`, 'gi'), '').trim()
        .replace(/^```(?:json)?\s*([\s\S]*?)\s*(?:```)?$/i, '$1');
    // Phone keyboards turn straight quotes into curly ones.
    for (const text of [json, json.replace(/[“”„‟＂]/g, '"').replace(/,\s*}\s*$/, '}')]) {
        try {
            const value = JSON.parse(text);
            if (value && typeof value === 'object' && !Array.isArray(value)) return value;
        } catch {
            // Try the next form.
        }
    }
    return undefined;
}

/** Splits a reply into roleplay text and status codes, including codes the strict reader cannot use. */
export function splitStatus(text, fields) {
    const codes = [];
    let body = text.replace(LOOSE_BLOCK, (_, closed, open) => {
        const code = (closed ?? open ?? '').trim();
        if (code) codes.push(code);
        return '';
    });
    const bare = codes.length ? undefined : body.match(BARE_BLOCK);
    if (bare) {
        const known = indexFields(fields);
        const names = [...bare[1].matchAll(/["“”]([^"“”]+)["“”]\s*:/g)].filter(match => known.has(match[1]));
        if (names.length >= Math.min(2, fields.length)) {
            codes.push(bare[1]);
            body = body.slice(0, bare.index);
        }
    }
    return { body: body.trimEnd(), codes };
}

export function formatStatus(body, value) {
    return `${body}\n\n${OPENING}\n${JSON.stringify(value)}\n[[/RP_STATUS]]`;
}

const parsedMessages = new WeakMap();

function getRawEntries(message) {
    const text = typeof message.mes === 'string' ? message.mes : '';
    if (!HAS_PROTOCOL.test(text)) return [];
    const cached = parsedMessages.get(message);
    if (cached?.text === text) return cached.entries;

    const entries = new Map();
    for (const match of text.matchAll(PROTOCOL)) {
        const [, body, closing] = match;
        if (!closing) continue;
        const json = body.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/i, '$1');
        try {
            const value = JSON.parse(json);
            if (value && typeof value === 'object' && !Array.isArray(value)) {
                for (const [key, raw] of Object.entries(value)) {
                    // Keep the latest occurrence of each key in reply order, including aliases.
                    entries.delete(key);
                    entries.set(key, raw);
                }
            }
        } catch {
            // A partial or malformed update does not change the scene.
        }
    }
    parsedMessages.set(message, { text, entries });
    return entries;
}

export function aiPatch(message, fields, byKey = indexFields(fields)) {
    const decision = message.extra?.[AI_KEY];
    const base = cleanPatch(Object.entries(decision?.base ?? {}), byKey);
    return decision?.ignore ? base : { ...base, ...cleanPatch(getRawEntries(message), byKey) };
}

export function isAssistant(message) {
    return message && !message.is_user && !message.is_system && message.extra?.type !== 'narrator';
}

function isReply(message) {
    if (!isAssistant(message) || typeof message.mes !== 'string' || !message.mes.trim() || message.mes.trim() === '...') return false;
    return !Array.isArray(message.swipes) || (message.swipe_id ?? 0) < message.swipes.length;
}

export function timeline(chat, fields, streamingId = -1, locked = null) {
    let values = {};
    let previousReply = {};
    const cards = new Map();
    const byKey = indexFields(fields);

    for (let id = 0; id < chat.length; id++) {
        const message = chat[id];
        if (!message) continue;
        // Replay values committed by older versions so existing chat history still renders.
        const legacy = cleanPatch(Object.entries(message[LEGACY_MANUAL_KEY] ?? {}), byKey);
        if (Object.keys(legacy).length) values = applyPatch(values, legacy);
        if (locked?.has(message)) {
            values = applyPatch(values, cleanPatch(Object.entries(locked.get(message) ?? {}), byKey));
            previousReply = values;
            continue;
        }
        if (id === streamingId) continue;
        if (!isReply(message)) continue;

        const automatic = aiPatch(message, fields, byKey);
        if (Object.keys(automatic).length) values = applyPatch(values, automatic);
        cards.set(id, { values, changed: different(previousReply, values, fields) });
        previousReply = values;
    }

    return { cards, values };
}

function promptJson(value) {
    return JSON.stringify(value).replaceAll('{{', '\\u007b\\u007b').replaceAll('}}', '\\u007d\\u007d');
}

export function promptFor(values, fields, { character, user } = {}) {
    const active = fields.filter(field => field.enabled);
    if (!active.length) return '';
    const current = Object.fromEntries(active.map(field => [
        field.variable ?? field.key,
        Object.hasOwn(values, field.key) ? values[field.key] : null,
    ]));
    const keys = active.map(field => `${field.variable ?? field.key}${field.type === 'gauge' ? ' (integer 0–100)' : ''}`).join(', ');
    const labels = active.filter(field => field.label && field.label !== (field.variable ?? field.key))
        .map(field => [field.variable ?? field.key, field.label]);
    const names = { char: character || '답변하는 캐릭터', user: user || '사용자' };
    const rules = active.filter(field => typeof field.rule === 'string' && field.rule.trim())
        .map(({ key, variable, rule }) => [variable ?? key, rule.trim().replace(/\{\{\s*(char|user)\s*\}\}/gi, (_, name) => names[name.toLowerCase()])]);
    return [
        `Allowed state keys: ${keys}.`,
        ...(labels.length ? [`Field display names by key: ${promptJson(Object.fromEntries(labels))}`] : []),
        ...(rules.length ? [`Apply these writing rules only to the corresponding state values: ${promptJson(Object.fromEntries(rules))}`] : []),
        'Write the roleplay body first. Then always append exactly one status block using the markers on separate lines as shown below. Use the markers only around that block, outside any thinking or roleplay text.',
        'The JSON below lists the required keys and their prior values. Include every key exactly as written, starting with the first reply and even when nothing changed. Copy unchanged values, update changed values, and replace each null with a value from the current scene. For unspecified details, choose plausible values consistent with the story and the field rules.',
        'Give every text field a nonempty string and every gauge an integer from 0 to 100. Do not assign private thoughts, decisions, or actions to the user. If using 속마음, it refers to the speaking character.',
        `[[RP_STATUS]]\n${promptJson(current)}\n[[/RP_STATUS]]`,
    ].join('\n');
}
