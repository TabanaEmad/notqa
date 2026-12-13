// The shop's assistant: one place where a shopkeeper can ask about his own
// numbers in words, and get an answer built from the books on this device.
//
// Three rules hold here:
// 1. No provider is baked in. The shop picks one, pastes its own key, and the
//    key is kept on this device only — never in the code, never in the repo.
// 2. The model is told what the shop actually has: today's takings, the month,
//    what is owed, what is short on the shelf, who is drifting away. It is not a
//    general chat window.
// 3. Nothing is faked. Without a key the panel says what to do; a failed call
//    shows the provider's own words; and before a message is sent the panel says
//    it will be billed to his account at that provider.

import type { Store } from '../store';
import { CASH_LABEL, PAY_LABEL, agingOf, cashBalance, dayReport, drawerBalance, lowStock, monthKey, monthLabel, monthReport, openShift, totalOwed } from './ops';
import { balanceOf, customersLabel, dayKey, daysSince, lifetimeOf, summaryOf, tierLabel, tierOf, todayKey } from './model';

export type ProviderId = 'openai' | 'anthropic' | 'google';

export type Provider = {
    id: ProviderId;
    label: string;
    // Where the request goes and what it looks like. Kept here so a new provider
    // is one entry, not a change in the panel.
    endpoint: (model: string) => string;
    defaultModel: string;
    models: string[];
    docs: string;
    keyHint: string;
};

export const PROVIDERS: Provider[] = [
    {
        id: 'openai',
        label: 'OpenAI',
        endpoint: () => 'https://api.openai.com/v1/chat/completions',
        defaultModel: 'gpt-4o-mini',
        models: ['gpt-4o-mini', 'gpt-4o', 'gpt-4.1-mini'],
        docs: 'https://platform.openai.com/api-keys',
        keyHint: 'مفتاح بيبدأ بـ sk-',
    },
    {
        id: 'anthropic',
        label: 'Anthropic (Claude)',
        endpoint: () => 'https://api.anthropic.com/v1/messages',
        defaultModel: 'claude-sonnet-4-20250514',
        models: ['claude-sonnet-4-20250514', 'claude-haiku-4-20250514'],
        docs: 'https://console.anthropic.com/settings/keys',
        keyHint: 'مفتاح بيبدأ بـ sk-ant-',
    },
    {
        id: 'google',
        label: 'Google (Gemini)',
        endpoint: (model) => `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
        defaultModel: 'gemini-2.0-flash',
        models: ['gemini-2.0-flash', 'gemini-1.5-flash'],
        docs: 'https://aistudio.google.com/app/apikey',
        keyHint: 'مفتاح من Google AI Studio',
    },
];

export type AiConfig = { provider: ProviderId; model: string; key: string };

export const AI_KEY = 'notqa.ai.v1';

export function readConfig(): AiConfig | null {
    try {
        const raw = window.localStorage.getItem(AI_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw) as AiConfig;
        if (!parsed || !parsed.key || !parsed.provider) return null;
        return parsed;
    } catch {
        return null;
    }
}

export function saveConfig(config: AiConfig | null): void {
    try {
        if (!config) window.localStorage.removeItem(AI_KEY);
        else window.localStorage.setItem(AI_KEY, JSON.stringify(config));
    } catch {
        // a browser that blocks storage simply asks for the key again next time
    }
}

export function providerOf(id: ProviderId): Provider {
    return PROVIDERS.find((item) => item.id === id) || PROVIDERS[0];
}

// What the assistant is allowed to know. It is a summary, not the ledger: enough
// to answer a question about the shop, and nothing about a customer that the
// shopkeeper could not already see on his own screens.
export function shopBrief(store: Store): string {
    const today = todayKey();
    const month = monthKey(Date.now());
    const earn = store.data.ledger.filter((entry) => entry.kind === 'earn');
    const day = dayReport(store.ops, earn, today);
    const monthTotals = monthReport(store.ops, month);
    const loyalty = summaryOf(store.data, today);
    const aging = agingOf(store.ops.partners);
    const shift = openShift(store.ops.front);
    const shop = store.data.shop;

    const top = store.data.customers
        .map((customer) => {
            const life = lifetimeOf(store.data.carry, store.data.ledger, customer.id);
            return { name: customer.name, spend: life.spend, visits: life.visits, last: life.lastAt ? daysSince(life.lastAt) : null };
        })
        .sort((a, b) => b.spend - a.spend)
        .slice(0, 8);

    const lapsed = store.data.customers
        .map((customer) => {
            const life = lifetimeOf(store.data.carry, store.data.ledger, customer.id);
            return { name: customer.name, days: life.lastAt ? daysSince(life.lastAt) : null, points: balanceOf(store.data.carry, store.data.ledger, customer.id).points };
        })
        .filter((row) => row.days !== null && row.days >= 30)
        .sort((a, b) => (b.days || 0) - (a.days || 0))
        .slice(0, 8);

    const short = lowStock(store.ops.stock).slice(0, 8).map((item) => `${item.name} (${item.qty} متاح، الحد ${item.minQty})`);

    return [
        `المحل: ${shop.name} — ${shop.area || 'من غير منطقة'}`,
        `النهاردة (${today}): مبيعات ${day.sales} ج.م في ${day.salesCount} فاتورة، خارج ${day.cashOut} ج.م، صافي ${day.net} ج.م.`,
        `طريقة الدفع النهاردة: ${day.methods.map((row) => `${PAY_LABEL[row.method]} ${row.total}`).join(' · ')}.`,
        `الشهر (${monthLabel(month)}): صافي ${monthTotals.net} ج.م على ${monthTotals.days.length} يوم فيه حركة.`,
        `الخزينة: ${cashBalance(store.ops.cash)} ج.م، والمتوقع في الدرج ${drawerBalance(store.ops.cash)} ج.م.${shift ? ' فيه وردية مفتوحة.' : ' مفيش وردية مفتوحة.'}`,
        `مستحق للموردين: ${totalOwed(store.ops.partners)} ج.م.${aging.filter((row) => row.late > 0).map((row) => ` متأخر عند ${row.name}: ${row.late} ج.م.`).join('')}`,
        `العملاء: ${customersLabel(store.data.customers.length)}، ${loyalty.visits} زيارة النهاردة، ${loyalty.newCustomers} جداد النهاردة.`,
        `أعلى العملاء قيمة: ${top.map((row) => `${row.name} (${row.spend} ج.م، ${row.visits} زيارة)`).join(' · ') || 'مفيش'}.`,
        `غايبين 30 يوم أو أكتر: ${lapsed.map((row) => `${row.name} (${row.days} يوم، ${row.points} نقطة)`).join(' · ') || 'مفيش'}.`,
        `أصناف تحت الحد: ${short.join(' · ') || 'مفيش'}.`,
        `قواعد الولااء: نقطة لكل ${shop.pointsPerEgp} ج.م، النقطة بتساوي ${shop.pointValueEgp} ج.م، ختم لكل زيارة ${shop.stampMinEgp} ج.م أو أكتر، و${shop.stampsForFree} أختام بتجيب مكافأة.`,
        `المكافآت المتاحة: ${store.data.rewards.map((reward) => `${reward.name} (${reward.costPoints ? `${reward.costPoints} نقطة` : `${reward.costStamps} أختام`})`).join(' · ')}.`,
    ].join('\n');
}

export const SYSTEM_PROMPT = `إنت مساعد محل مصري اسمه «نقطة». بتساعد صاحب المحل يفهم أرقامه ويكتب رسايل لعملائه.
قواعد:
- اتكلم مصري بسيط ومباشر، من غير مقدمات ولا حشو.
- الأرقام اللي تجيبها تكون من بيانات المحل اللي تحت بس. لو رقم مش موجود، قول إنه مش مسجل، ومتخمنش.
- لو السؤال عن قرار (أرفع السعر؟ أوقف صنف؟) ادّي رأي واضح وسببه من الأرقام.
- لما تكتب رسالة لعميل، اكتبها جاهزة للنسخ، بالعامية، قصيرة، ومن غير رموز كتير.
- متخترعش أرقام ولا عملاء ولا مبيعات.`;

export type ChatTurn = { role: 'user' | 'assistant'; text: string };

export type AskResult = { ok: true; text: string; note: string } | { ok: false; text: string };

function withTimeout(ms: number): { signal: AbortSignal; done: () => void } {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), ms);
    return { signal: controller.signal, done: () => window.clearTimeout(timer) };
}

// One request, shaped per provider. The key travels from this device straight to
// the provider; nothing passes through any server of ours, because there is none.
export async function ask(config: AiConfig, brief: string, turns: ChatTurn[]): Promise<AskResult> {
    const provider = providerOf(config.provider);
    const model = config.model || provider.defaultModel;
    const timeout = withTimeout(45000);

    try {
        if (config.provider === 'openai') {
            const response = await fetch(provider.endpoint(model), {
                method: 'POST',
                signal: timeout.signal,
                headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${config.key}` },
                body: JSON.stringify({
                    model,
                    messages: [
                        { role: 'system', content: `${SYSTEM_PROMPT}\n\nبيانات المحل:\n${brief}` },
                        ...turns.map((turn) => ({ role: turn.role, content: turn.text })),
                    ],
                    temperature: 0.4,
                }),
            });
            const data = await response.json();
            if (!response.ok) return { ok: false, text: data?.error?.message || `المزود رفض الطلب (${response.status}).` };
            const text = data?.choices?.[0]?.message?.content || '';
            const used = data?.usage ? `${data.usage.prompt_tokens} داخل · ${data.usage.completion_tokens} خارج` : '';
            return { ok: true, text: text.trim() || 'مفيش رد.', note: used };
        }

        if (config.provider === 'anthropic') {
            const response = await fetch(provider.endpoint(model), {
                method: 'POST',
                signal: timeout.signal,
                headers: {
                    'Content-Type': 'application/json',
                    'x-api-key': config.key,
                    'anthropic-version': '2023-06-01',
                    // Anthropic needs this header to accept a call straight from a page.
                    'anthropic-dangerous-direct-browser-access': 'true',
                },
                body: JSON.stringify({
                    model,
                    max_tokens: 900,
                    system: `${SYSTEM_PROMPT}\n\nبيانات المحل:\n${brief}`,
                    messages: turns.map((turn) => ({ role: turn.role, content: turn.text })),
                }),
            });
            const data = await response.json();
            if (!response.ok) return { ok: false, text: data?.error?.message || `المزود رفض الطلب (${response.status}).` };
            const text = (data?.content || []).filter((part: { type: string }) => part.type === 'text').map((part: { text: string }) => part.text).join('\n');
            const used = data?.usage ? `${data.usage.input_tokens} داخل · ${data.usage.output_tokens} خارج` : '';
            return { ok: true, text: text.trim() || 'مفيش رد.', note: used };
        }

        const url = `${provider.endpoint(model)}?key=${encodeURIComponent(config.key)}`;
        const response = await fetch(url, {
            method: 'POST',
            signal: timeout.signal,
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                systemInstruction: { parts: [{ text: `${SYSTEM_PROMPT}\n\nبيانات المحل:\n${brief}` }] },
                contents: turns.map((turn) => ({ role: turn.role === 'assistant' ? 'model' : 'user', parts: [{ text: turn.text }] })),
            }),
        });
        const data = await response.json();
        if (!response.ok) return { ok: false, text: data?.error?.message || `المزود رفض الطلب (${response.status}).` };
        const text = (data?.candidates?.[0]?.content?.parts || []).map((part: { text?: string }) => part.text || '').join('\n');
        const used = data?.usageMetadata ? `${data.usageMetadata.promptTokenCount || 0} داخل · ${data.usageMetadata.candidatesTokenCount || 0} خارج` : '';
        return { ok: true, text: text.trim() || 'مفيش رد.', note: used };
    } catch (error) {
        const message = error instanceof Error && error.name === 'AbortError' ? 'الطلب خد وقت أطول من 45 ثانية واتلغى.' : 'مش قادر أوصل للمزود. اتأكد من النت ومن المفتاح.';
        return { ok: false, text: message };
    } finally {
        timeout.done();
    }
}

// The questions a shopkeeper actually asks, so the panel is not a blank box.
export const STARTERS = [
    'اشرحلي تقرير النهاردة في 3 سطور.',
    'مين العملاء اللي محتاج أرجع لهم، وأكتب لكل واحد رسالة؟',
    'إيه اللي بيوقف فلوس في المخزون؟',
    'قارن الشهر ده باللي قبله، وقولي إيه اللي اتغير.',
    'اكتبلي رسالة لعملاء عندهم نقاط ومش بيزوروا.',
];
