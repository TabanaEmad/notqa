// القاعدة: اللي بيوصل للعميل عربي قصير، والتفاصيل في السجل بس.
//
// أي نداء للسيرفر ممكن يرجع حاجة مش إنسانية: نص بوستجرس إنجليزي زي
// «null value in column "film_ids" violates not-null constraint»، أو نص
// PostgREST، أو رسالة من الشبكة. العميل واقف في المحل وماسك موبايله؛ الجملة دي
// مش بتفيده، وبتخلي المحل يبان مكسور.
//
// فالمخرج من هنا واحد من اتنين:
//   • رسالة السيرفر نفسها لو كانت عربي قصير ومفهومة (زي «الكود ده مش عميل في
//     المحل» أو «لعبت جولة النهاردة خلاص») — دي مكتوبة عشان تتقرا.
//   • وإلا: جملة عربية قصيرة واحدة، والنص الأصلي بيتكتب في الكونسول للمبرمج.

const ARABIC = /[\u0600-\u06FF]/;
// علامات إن النص ده تفاصيل قاعدة بيانات مش كلام موجه لعميل.
const TECHNICAL =
    /constraint|violat|null value|column|relation|duplicate key|syntax error|permission denied|does not exist|schema cache|PGRST|SQLSTATE|row-level security|foreign key|invalid input/i;

export const CUSTOMER_FALLBACK = 'حصلت مشكلة مؤقتة. جرّب تاني بعد شوية، ولو كملت قول للمحل.';

export function customerMessage(raw: string | null | undefined, fallback: string = CUSTOMER_FALLBACK): string {
    const text = (raw || '').trim();
    if (!text) return fallback;
    const readable = ARABIC.test(text) && !TECHNICAL.test(text) && text.length <= 120;
    if (readable) return text;
    // التفاصيل للمبرمج في الكونسول بس.
    console.warn('[notqa] server said:', text);
    return fallback;
}
