import React, { useMemo, useRef, useState } from 'react';
import { Callout, CopyButton } from './kit';
import { Btn, Field, Note, Panel } from './ui';
import type { Result } from './ui';
import { PROVIDERS, STARTERS, ask, providerOf, readConfig, saveConfig, shopBrief } from './lib/ai';
import type { AiConfig, ChatTurn, ProviderId } from './lib/ai';
import type { Store } from './store';

// The assistant panel. Three states, and it never pretends to be in a fourth:
// no key — it says how to get one; ready — it answers from the shop's own books;
// error — it shows what the provider actually said.
export function Assistant({ store }: { store: Store }) {
    const [config, setConfig] = useState<AiConfig | null>(() => readConfig());
    const [editing, setEditing] = useState(() => !readConfig());
    const [provider, setProvider] = useState<ProviderId>(() => (readConfig()?.provider as ProviderId) || 'openai');
    const [model, setModel] = useState(() => readConfig()?.model || PROVIDERS[0].defaultModel);
    const [key, setKey] = useState('');
    const [turns, setTurns] = useState<ChatTurn[]>([]);
    const [question, setQuestion] = useState('');
    const [busy, setBusy] = useState(false);
    const [result, setResult] = useState<Result | null>(null);
    const [note, setNote] = useState<string>('');
    const brief = useMemo(() => shopBrief(store), [store]);
    const listRef = useRef<HTMLDivElement | null>(null);


    function connect() {
        if (!key.trim()) {
            setResult({ ok: false, text: 'الصق مفتاح المزود الأول.' });
            return;
        }
        const next: AiConfig = { provider, model: model.trim() || providerOf(provider).defaultModel, key: key.trim() };
        saveConfig(next);
        setConfig(next);
        setKey('');
        setEditing(false);
        setResult({ ok: true, text: 'المفتاح اتحفظ على الجهاز ده بس. مش بيتبعت لأي حد غير المزود اللي اخترته.' });
    }

    function disconnect() {
        saveConfig(null);
        setConfig(null);
        setEditing(true);
        setTurns([]);
        setResult({ ok: true, text: 'المفتاح اتشال من الجهاز.' });
    }

    async function send(text: string) {
        const clean = text.trim();
        if (!clean || !config || busy) return;
        const next: ChatTurn[] = [...turns, { role: 'user', text: clean }];
        setTurns(next);
        setQuestion('');
        setBusy(true);
        setResult(null);
        const answer = await ask(config, brief, next);
        setBusy(false);
        if (answer.ok) {
            setTurns([...next, { role: 'assistant', text: answer.text }]);
            setNote(answer.note);
        } else {
            setResult({ ok: false, text: answer.text });
            setTurns(turns);
        }
        window.setTimeout(() => {
            if (listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight;
        }, 50);
    }

    return (
        <>
            <Panel title="المساعد" sub="بيسأل في أرقام محلّك إنت — مبيعات، عملاء، مخزون، ديون — وبيكتب رسايل لعملائك. مش شات عام.">
                {config ? (
                    <div className="nq-ai-state">
                        <div>
                            <b>{providerOf(config.provider).label}</b>
                            <i>{config.model}</i>
                        </div>
                        <div className="nq-act nq-act-row">
                            <Btn kind="ghost" small onClick={() => { setEditing(!editing); setProvider(config.provider); setModel(config.model); }}>
                                تغيير
                            </Btn>
                            <Btn kind="ghost" small onClick={disconnect}>
                                امسح المفتاح
                            </Btn>
                        </div>
                    </div>
                ) : null}

                {editing || !config ? (
                    <>
                        <div className="nq-switch nq-switch-three" role="tablist" aria-label="المزود">
                            {PROVIDERS.map((item) => (
                                <button
                                    key={item.id}
                                    type="button"
                                    role="tab"
                                    aria-selected={provider === item.id}
                                    className={provider === item.id ? 'is-on' : ''}
                                    onClick={() => {
                                        setProvider(item.id);
                                        setModel(item.defaultModel);
                                    }}
                                >
                                    {item.label}
                                </button>
                            ))}
                        </div>
                        <Field label="الموديل" value={model} onChange={setModel} placeholder={providerOf(provider).defaultModel} hint={`المتاح عندهم مثلًا: ${providerOf(provider).models.join(' · ')}`} />
                        <Field label="مفتاح الـ API" value={key} onChange={setKey} type="password" placeholder={providerOf(provider).keyHint} hint="بيتحفظ على الجهاز ده بس. الكود مفتوح، فمتستخدمش مفتاح فيه صلاحيات تانية غير المحادثة." />
                        <div className="nq-act nq-act-row">
                            <Btn onClick={connect}>وصّل المساعد</Btn>
                            <a className="nq-btn is-ghost" href={providerOf(provider).docs} target="_blank" rel="noreferrer">
                                هات مفتاح من {providerOf(provider).label}
                            </a>
                        </div>
                        <Note result={result} />
                        <Callout title="التكلفة عليك عند المزود" tone="warning">
                            <p className="nq-callout-p">كل سؤال بيتبعت للمزود اللي اخترته، وهو اللي بيحسب التكلفة على حسابك عنده — غالبًا كسور قرش للسؤال. البرنامج مش بياخد حاجة، ومش بيقدر يحسب الفاتورة بدقة، فبيرجّعلك عدد التوكنز اللي رجعت من المزود بعد كل رد.</p>
                            <p className="nq-callout-p">المفتاح بيتحفظ في المتصفح ده بس. لو مسحت بيانات المتصفح، بتحتاج تلصقه تاني.</p>
                        </Callout>
                    </>
                ) : (
                    <>
                        <div className="nq-ai-chat" ref={listRef}>
                            {turns.length === 0 ? (
                                <div className="nq-ai-empty">
                                    <p>اسأل عن حاجة في محلك، أو اختار سؤال جاهز:</p>
                                    <div className="nq-ai-starters">
                                        {STARTERS.map((starter) => (
                                            <button key={starter} type="button" onClick={() => { void send(starter); }} disabled={busy}>
                                                {starter}
                                            </button>
                                        ))}
                                    </div>
                                </div>
                            ) : null}
                            {turns.map((turn, index) => (
                                <div key={index} className={turn.role === 'user' ? 'nq-ai-turn is-me' : 'nq-ai-turn'}>
                                    <p>{turn.text}</p>
                                    {turn.role === 'assistant' ? (
                                        <div className="nq-ai-copy">
                                            <CopyButton text={turn.text} label="انسخ" />
                                        </div>
                                    ) : null}
                                </div>
                            ))}
                            {busy ? <p className="nq-ai-thinking">بيفكر…</p> : null}
                        </div>

                        <Field label="سؤالك" value={question} onChange={setQuestion} placeholder="مثال: إيه أكتر حاجة وقفت فلوس الشهر ده؟" onEnter={() => { void send(question); }} />
                        <div className="nq-act nq-act-row">
                            <Btn onClick={() => { void send(question); }} disabled={busy || !question.trim()}>
                                {busy ? 'بيبعت…' : 'اسأل'}
                            </Btn>
                            {turns.length ? (
                                <Btn kind="ghost" onClick={() => { setTurns([]); setNote(''); }}>
                                    محادثة جديدة
                                </Btn>
                            ) : null}
                        </div>
                        <Note result={result} />
                        <p className="nq-fine">
                            بيتبعت للمزود: بيانات محلّك المختصرة (مبيعات النهاردة والشهر، الخزينة، المستحق للموردين، أعلى العملاء، الغايبين، النواقص) وسؤالك. مش بيتبعت أي بيانات لجهة تانية، ومفيش سيرفر في النص. {note ? `آخر رد استخدم ${note} توكن.` : ''}
                        </p>
                    </>
                )}
            </Panel>

            {config ? (
                <Panel title="اللي المساعد بيشوفه" sub="نفس الملخص اللي بيتبعت مع كل سؤال. لو حاجة مش عايزها تطلع منه، متستخدمهوش.">
                    <pre className="nq-ai-brief">{brief}</pre>
                    <div className="nq-act">
                        <CopyButton text={brief} label="انسخ الملخص" />
                    </div>
                </Panel>
            ) : null}
        </>
    );
}
