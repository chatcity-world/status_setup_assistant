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

export async function openStatusEditor(context, message, fields, values) {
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
    input.addEventListener('input', () => { error.textContent = ''; });

    let value;
    const popup = new context.Popup(content, context.POPUP_TYPE.CONFIRM, '', {
        okButton: '저장',
        cancelButton: '취소',
        onClosing: closing => {
            if (closing.result !== context.POPUP_RESULT.AFFIRMATIVE) return true;
            value = parseStatusCode(input.value);
            if (value) return true;
            error.textContent = '쉼표나 따옴표가 빠진 곳이 있어요. 확인하고 다시 저장해 주세요.';
            return false;
        },
    });
    const result = await popup.show();
    return result === context.POPUP_RESULT.AFFIRMATIVE && value ? { text: formatStatus(body, value) } : undefined;
}
