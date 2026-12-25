import { aiPatch, formatStatus, parseStatusCode, splitStatus } from './status.js';
import { requestAnswer } from './theme-builder.js';

function named(fields, values) {
    return JSON.stringify(Object.fromEntries(fields.map(field => [field.variable ?? field.key, values[field.key] ?? null])));
}

function fieldRules(context, active) {
    const names = { char: context.name2 || '답변하는 캐릭터', user: context.name1 || '사용자' };
    return active.map(field => {
        const rule = (field.rule ?? '').trim().replace(/\{\{\s*(char|user)\s*\}\}/gi, (_, name) => names[name.toLowerCase()]);
        return `- ${field.variable ?? field.key}${field.type === 'gauge' ? ' (integer 0-100)' : ''}: ${rule || field.label}`;
    }).join('\n');
}

function cleanValues(value, fields) {
    const clean = aiPatch({ mes: formatStatus('', value) }, fields);
    return Object.fromEntries(Object.entries(clean).filter(([, item]) => item !== null));
}

function buildPrompt(context, { id, previousValues, values, targets, fields }) {
    const active = fields.filter(field => field.enabled);
    const wanted = new Map(targets.map(target => [target.id, target]));
    const first = Math.min(id, ...wanted.keys());
    const last = Math.max(id, ...wanted.keys());
    const story = [];
    for (let index = first; index <= last; index++) {
        const message = context.chat[index];
        if (!message || message.is_system) continue;
        const { body } = splitStatus(message.mes ?? '', fields);
        const head = index === id ? `#${index} (EDITED, FIXED)` : wanted.has(index) ? `#${index}` : 'Context only';
        const status = index === id ? `\nStatus: ${named(active, values)}`
            : wanted.has(index) ? `\nCurrent status: ${named(active, wanted.get(index).values)}` : '';
        story.push(`=== ${head} | ${message.name} ===\n${body}${status}`);
    }
    return [
        'You correct the status records attached to messages of a roleplay. Do not continue the story.',
        `The user edited the status of message #${id}. Treat the edited status as the truth and correct the statuses of the other numbered messages so that the whole timeline agrees with it.`,
        `Status fields and their writing rules:\n${fieldRules(context, active)}`,
        `Message #${id} before the edit: ${named(active, previousValues)}\nMessage #${id} after the edit: ${named(active, values)}`,
        `Messages in chronological order:\n\n${story.join('\n\n')}`,
        [
            'How to correct:',
            `- Work outward from #${id}. Later messages move forward in time from it, earlier messages lie before it.`,
            '- Follow what each message says. If a later message says it is the next day, its date is one day after the message before it, with the correct weekday. If an earlier message is the day before, count backward.',
            '- If no time jump is described, keep the elapsed time between messages plausible and similar to the current statuses.',
            '- Change place, clothes, pose, weather and similar fields only where the text or continuity with the edited status calls for it. Do not simply copy the edited status everywhere.',
            '- Leave fields that the edit does not affect exactly as they are. Keep the language and format of the existing values.',
        ].join('\n'),
        [
            `Answer with exactly one line for each of these messages: ${[...wanted.keys()].map(key => `#${key}`).join(', ')}.`,
            'Each line is the message number, a colon and a one-line JSON object holding only the fields that change. Use {} when nothing changes. Write nothing else.',
            'Example of the format: #12: {"field name":"new value"}',
        ].join('\n'),
    ].join('\n\n');
}

/** Asks the connected model for corrections. Returns a map of message id to changed values. */
export async function requestSync(context, request) {
    const answer = await requestAnswer(context, buildPrompt(context, request), 8192, 'AI가 빈 답을 보냈어요.');
    const patches = new Map();
    const wanted = new Set(request.targets.map(target => target.id));
    for (const [, number, code] of String(answer ?? '').matchAll(/#?\b(\d+)\b["*\s]*:\s*(\{[^{}]*\})/g)) {
        const value = parseStatusCode(code);
        if (!value || !wanted.has(Number(number))) continue;
        patches.set(Number(number), cleanValues(value, request.fields));
    }
    if (!patches.size) throw new Error('AI가 답을 알아볼 수 없게 보냈어요.');
    return patches;
}

/** Asks the connected model to write the status of one message from its text. */
export async function requestAnalysis(context, { id, previousValues, fields }) {
    const active = fields.filter(field => field.enabled);
    const textOf = message => splitStatus(message.mes ?? '', fields).body;
    const message = context.chat[id];
    const before = context.chat.slice(0, id).findLast(item => item && !item.is_system);
    const prompt = [
        'You write the status record of one roleplay message. Do not continue the story.',
        `Status fields and their writing rules:\n${fieldRules(context, active)}`,
        `Status before this message: ${named(active, previousValues)}`,
        ...(before ? [`Message just before it, for context only | ${before.name}:\n${textOf(before)}`] : []),
        `Message to analyze | ${message.name}:\n${textOf(message)}`,
        [
            'Write the status as it is at the end of the message to analyze.',
            '- Take every detail the message states or clearly implies: passing time, a new day, movement, clothes, pose, mood.',
            '- Keep the earlier value where the message gives no reason to change it.',
            '- Where there is no earlier value and no detail, choose a plausible value that fits the scene.',
            `Answer with only one JSON object holding exactly these keys: ${active.map(field => field.variable ?? field.key).join(', ')}. Write nothing else.`,
        ].join('\n'),
    ].join('\n\n');
    const answer = String(await requestAnswer(context, prompt, 8192, 'AI가 빈 답을 보냈어요.') ?? '');
    for (const [code] of [...answer.matchAll(/\{[^{}]*\}/g)].reverse()) {
        const value = parseStatusCode(code);
        const clean = value && cleanValues(value, fields);
        if (clean && Object.keys(clean).length) return clean;
    }
    throw new Error('AI가 답을 알아볼 수 없게 보냈어요.');
}
