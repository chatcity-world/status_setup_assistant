import { AI_KEY, formatStatus, indexFields, parseStatusCode, splitStatus } from './status.js';

export function addEditButton(message) {
    const buttons = message.querySelector('.extraMesButtons');
    if (!buttons || buttons.querySelector('.rp-status-edit')) return;
    const button = document.createElement('div');
    button.className = 'mes_button rp-status-edit fa-solid fa-table-list interactable';
    button.title = '상태창 수정';
    button.tabIndex = 0;
    button.setAttribute('role', 'button');
    buttons.prepend(button);
}

function initialCode(codes, message, fields, values) {
    const parsed = codes.map(parseStatusCode);
    // Show a code that cannot be read as it is, so it can be corrected by hand.
    if (codes.length && !parsed.at(-1)) return { code: codes.at(-1) };
    if (codes.length) {
        const byKey = indexFields(fields);
        const result = {};
        for (const part of [message.extra?.[AI_KEY]?.base ?? {}, ...parsed.filter(Boolean)]) {
            for (const [key, value] of Object.entries(part)) {
                const field = byKey.get(key);
                result[field ? field.variable ?? field.key : key] = value;
            }
        }
        return { code: JSON.stringify(result, null, 2) };
    }
    const previous = fields.filter(field => field.enabled)
        .map(field => [field.variable ?? field.key, Object.hasOwn(values, field.key) ? values[field.key] : '']);
    return { code: JSON.stringify(Object.fromEntries(previous), null, 2), missing: true };
}

const MAX_BEFORE = 5;
const MAX_AFTER = 10;
const chosen = { before: MAX_BEFORE, after: MAX_AFTER };

function countPicker(name, side, maximum) {
    const label = document.createElement('label');
    const select = document.createElement('select');
    select.className = 'text_pole';
    for (let count = 0; count <= maximum; count++) select.add(new Option(`${count}개`, String(count)));
    select.value = String(Math.min(chosen[side], maximum));
    select.addEventListener('change', () => { chosen[side] = Number(select.value); });
    label.append(name, select);
    return { label, select };
}

/** `available` holds how many replies with a status exist before and after this message. */
export async function openStatusEditor(context, message, fields, values, available) {
    const { body, codes } = splitStatus(message.mes, fields);
    const { code, missing } = initialCode(codes, message, fields, values);

    const content = document.createElement('div');
    content.className = 'rp-status-editor';
    const title = document.createElement('h3');
    title.textContent = '상태창 수정';
    const input = document.createElement('textarea');
    input.className = 'text_pole';
    input.value = code;
    input.spellcheck = false;
    input.autocapitalize = 'off';
    input.setAttribute('autocorrect', 'off');
    input.setAttribute('aria-label', '상태창 코드');
    const error = document.createElement('p');
    error.setAttribute('role', 'alert');
    content.append(title);
    if (missing) {
        const note = document.createElement('p');
        note.textContent = '이 메시지에는 상태창이 없어서 직전 상태를 채워 뒀어요.';
        content.append(note);
    }
    content.append(input, error);

    const before = countPicker('앞', 'before', Math.min(MAX_BEFORE, available.before));
    const after = countPicker('뒤', 'after', Math.min(MAX_AFTER, available.after));
    const syncButton = document.createElement('button');
    syncButton.type = 'button';
    syncButton.className = 'menu_button';
    syncButton.textContent = '앞뒤도 맞추기';
    const range = document.createElement('div');
    range.className = 'rp-status-editor-range';
    range.append(before.label, after.label, syncButton);
    const hint = document.createElement('small');
    hint.textContent = `앞 메시지는 ${MAX_BEFORE}개까지, 뒤 메시지는 ${MAX_AFTER}개까지 가능해요.`;
    if (available.before || available.after) content.append(range, hint);
    input.addEventListener('input', () => { error.textContent = ''; });

    const { AFFIRMATIVE, CUSTOM1: SYNC } = context.POPUP_RESULT;
    let value;
    const popup = new context.Popup(content, context.POPUP_TYPE.CONFIRM, '', {
        okButton: '저장',
        cancelButton: '취소',
        onClosing: closing => {
            if (closing.result !== AFFIRMATIVE && closing.result !== SYNC) return true;
            value = parseStatusCode(input.value);
            if (value) return true;
            error.textContent = '쉼표나 따옴표가 빠진 곳이 있어요. 확인하고 다시 저장해 주세요.';
            return false;
        },
    });
    syncButton.addEventListener('click', () => popup.complete(SYNC));
    const result = await popup.show();
    if ((result !== AFFIRMATIVE && result !== SYNC) || !value) return undefined;
    return {
        text: formatStatus(body, value),
        sync: result === SYNC ? { before: Number(before.select.value), after: Number(after.select.value) } : undefined,
    };
}

/** Shows what would change in each message. Resolves to true when the user applies it. */
export async function confirmChanges(context, changes) {
    const content = document.createElement('div');
    content.className = 'rp-status-editor';
    const title = document.createElement('h3');
    title.textContent = '이렇게 바꿀까요?';
    const list = document.createElement('div');
    list.className = 'rp-status-changes';
    for (const { place, body, fields } of changes) {
        const item = document.createElement('section');
        const heading = document.createElement('strong');
        heading.textContent = place;
        const quote = document.createElement('small');
        quote.textContent = body.replace(/\s+/g, ' ').trim().slice(0, 60);
        item.append(heading, quote);
        for (const { label, from, to } of fields) {
            const row = document.createElement('p');
            const next = document.createElement('b');
            next.textContent = to;
            row.append(`${label}: ${from ?? '없음'} → `, next);
            item.append(row);
        }
        list.append(item);
    }
    content.append(title, list);
    const popup = new context.Popup(content, context.POPUP_TYPE.CONFIRM, '', { okButton: '적용', cancelButton: '취소' });
    return await popup.show() === context.POPUP_RESULT.AFFIRMATIVE;
}
