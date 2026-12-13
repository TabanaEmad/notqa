// Every word the ads tab says, in the three languages, in the dictionary's own
// shape: one key, then ar / en / it. It lives in its own file so the screen's
// text can be dropped into the app dictionary without touching this screen.
//
// Arabic is the app's language and the fallback: if a language is missing a key
// the Arabic shows, which is always right, never blank.
//
// The wording follows the project glossary: عرض is "offer", صنف is "item",
// صاحب المحل is "shop owner", and the brand is Noqta in en and it.

export type AdsLang = 'ar' | 'en' | 'it';
type Row = { ar: string; en: string; it: string };

export const ADS_STRINGS: Record<string, Row> = {
    'ads.title': { ar: 'الإعلانات', en: 'Ads', it: 'Annunci' },
    'ads.sub': {
        ar: 'اعمل الإعلان هنا: صورة بمقاس كل منصة، وكلام جاهز. تنشره إنت من حسابك، أو تنشره مدفوع من جوه البرنامج لما الحسابات تتوصل.',
        en: 'Build the ad here: a picture at each platform size, and words ready to post. Publish it yourself from your account, or publish it as a paid ad from here once the accounts are connected.',
        it: 'Crea qui l\'annuncio: un\'immagine per ogni piattaforma e il testo pronto. Lo pubblichi tu dal tuo account, oppure lo pubblichi come annuncio a pagamento da qui quando gli account sono collegati.',
    },
    'ads.ownerOnly': {
        ar: 'تاب الإعلانات لصاحب المحل. الكاشير مش بيشوفه.',
        en: 'The ads tab belongs to the shop owner. The cashier does not see it.',
        it: 'La scheda Annunci è del titolare. Il cassiere non la vede.',
    },
    'ads.step.source': { ar: '١. الإعلان على إيه؟', en: '1. What is the ad about?', it: '1. Su cosa è l\'annuncio?' },
    'ads.src.offer': { ar: 'عرض من العروض', en: 'An offer', it: 'Un\'offerta' },
    'ads.src.item': { ar: 'صنف من المخزون', en: 'An item from stock', it: 'Un articolo dal magazzino' },
    'ads.src.brief': { ar: 'بريف من عندك', en: 'A brief of your own', it: 'Un brief tuo' },
    'ads.src.offerHint': {
        ar: 'العروض الشغالة بس هي اللي بتظهر هنا، وبتتقرا من تاب العروض.',
        en: 'Only offers that are live show here, read from the offers tab.',
        it: 'Qui compaiono solo le offerte attive, lette dalla scheda Offerte.',
    },
    'ads.src.offerEmpty': { ar: 'مفيش عروض شغالة دلوقتي.', en: 'No live offers right now.', it: 'Nessuna offerta attiva adesso.' },
    'ads.src.itemHint': {
        ar: 'الأصناف اللي في المخزون، بسعرها اللي في المخزون.',
        en: 'The items in stock, at the price the stock carries.',
        it: 'Gli articoli in magazzino, al prezzo che ha il magazzino.',
    },
    'ads.src.itemEmpty': { ar: 'مفيش أصناف في المخزون.', en: 'No items in stock.', it: 'Nessun articolo in magazzino.' },
    'ads.src.pickOffer': { ar: 'اختار العرض', en: 'Pick the offer', it: 'Scegli l\'offerta' },
    'ads.src.pickItem': { ar: 'اختار الصنف', en: 'Pick the item', it: 'Scegli l\'articolo' },
    'ads.src.signIn': { ar: 'سجّل دخول السيرفر', en: 'Sign in to the server', it: 'Accedi al server' },
    'ads.src.signInWhy': {
        ar: 'العروض بتتقرا من حساب المحل على السيرفر. دخولك هنا بيفتحها في نفس الشاشة، ومش بيمسح حاجة من الجهاز.',
        en: 'Offers are read from the shop account on the server. Signing in here opens them on the same screen, and erases nothing on this device.',
        it: 'Le offerte si leggono dall\'account del negozio sul server. Accedendo qui si aprono sulla stessa schermata e non cancella nulla su questo dispositivo.',
    },
    'ads.src.signInDone': { ar: 'دخلت — اقرا العروض', en: 'Signed in — read the offers', it: 'Accesso fatto — leggi le offerte' },
    'ads.conn.unavailable': {
        ar: 'الربط مش متاح لسه. لما الحساب يبقى جاهز، الزرار هيظهر مكان السطر ده.',
        en: 'Connecting is not available yet. When the account is ready, the button appears here.',
        it: 'Il collegamento non è ancora disponibile. Quando l\'account sarà pronto, il pulsante compare qui.',
    },
    'ads.src.briefHead': { ar: 'العنوان', en: 'Headline', it: 'Titolo' },
    'ads.src.briefLine': { ar: 'سطر تحته', en: 'A line under it', it: 'Una riga sotto' },
    'ads.src.briefHint': {
        ar: 'اكتب اللي عايز تقوله. مفيش حاجة بتطلع من الجهاز.',
        en: 'Write what you want to say. Nothing leaves this device.',
        it: 'Scrivi quello che vuoi dire. Niente esce da questo dispositivo.',
    },
    'ads.step.goal': { ar: '٢. الإعلان بيقول إيه؟', en: '2. What does the ad say?', it: '2. Cosa dice l\'annuncio?' },
    'ads.goal.offer': { ar: 'عرض', en: 'Offer', it: 'Offerta' },
    'ads.goal.new': { ar: 'وصل جديد', en: 'New arrival', it: 'Novità' },
    'ads.goal.points': { ar: 'تنبيه نقاط', en: 'Points reminder', it: 'Promemoria punti' },
    'ads.goal.back': { ar: 'رجع للمخزون', en: 'Back in stock', it: 'Di nuovo disponibile' },
    'ads.step.words': { ar: '٣. الكلام', en: '3. The words', it: '3. Le parole' },
    'ads.w.headline': { ar: 'العنوان الكبير', en: 'The big headline', it: 'Il titolo grande' },
    'ads.w.price': { ar: 'السطر اللي تحته', en: 'The line under it', it: 'La riga sotto' },
    'ads.w.body': { ar: 'سطر صغير تحت', en: 'A small line under', it: 'Una riga piccola sotto' },
    'ads.w.hint': {
        ar: 'أي كلمة بتعدلها هنا بتروح على الصورة والكلام اللي هتنشره.',
        en: 'Anything you change here goes into the picture and into the words you post.',
        it: 'Quello che cambi qui finisce nell\'immagine e nel testo che pubblichi.',
    },
    'ads.regen': { ar: 'صمّم صورة تانية', en: 'Design another picture', it: 'Progetta un\'altra immagine' },
    'ads.design': { ar: 'تصميم {n} من {total}', en: 'Design {n} of {total}', it: 'Design {n} di {total}' },
    'ads.building': { ar: 'بيتصمم…', en: 'Designing…', it: 'Sto progettando…' },
    'ads.preview': { ar: 'المعاينة', en: 'Preview', it: 'Anteprima' },
    'ads.previewSub': {
        ar: 'شكل الإعلان في الفيد على كل منصة، وفي الاستوري. المساحة اللي عليها خط متقطع هي اللي واجهة المنصة بتغطيها.',
        en: 'How the ad looks in each platform\'s feed, and in a story. The dashed area is the part the platform\'s own interface covers.',
        it: 'Come appare l\'annuncio nel feed di ogni piattaforma e in una storia. L\'area tratteggiata è quella coperta dall\'interfaccia della piattaforma.',
    },
    'ads.platform.facebook': { ar: 'فيسبوك', en: 'Facebook', it: 'Facebook' },
    'ads.platform.instagram': { ar: 'انستجرام', en: 'Instagram', it: 'Instagram' },
    'ads.platform.tiktok': { ar: 'تيك توك', en: 'TikTok', it: 'TikTok' },
    'ads.form.feed': { ar: 'الفيد', en: 'Feed', it: 'Feed' },
    'ads.form.story': { ar: 'استوري / ريل', en: 'Story / reel', it: 'Storia / reel' },
    'ads.size': { ar: '{w}×{h}', en: '{w}×{h}', it: '{w}×{h}' },
    'ads.sponsored': { ar: 'ممول', en: 'Sponsored', it: 'Sponsorizzato' },
    'ads.engage': { ar: 'أعجبني · تعليق · مشاركة', en: 'Like · Comment · Share', it: 'Mi piace · Commenta · Condividi' },
    'ads.safe': { ar: 'المساحة الآمنة', en: 'Safe area', it: 'Area sicura' },
    'ads.self.title': { ar: 'تطلعه إنت', en: 'You publish it', it: 'Lo pubblichi tu' },
    'ads.self.sub': {
        ar: 'نزّل الصورة، انسخ الكلام، وانشرهم من حسابك. مفيش حاجة بتطلع من الجهاز غير اللي إنت بتنزله بإيدك.',
        en: 'Download the picture, copy the words, and post them from your own account. Nothing leaves this device except what you download yourself.',
        it: 'Scarica l\'immagine, copia il testo e pubblicali dal tuo account. Niente esce da questo dispositivo tranne ciò che scarichi tu.',
    },
    'ads.self.download': { ar: 'نزّل صورة {platform}', en: 'Download the {platform} picture', it: 'Scarica l\'immagine per {platform}' },
    'ads.self.copy': { ar: 'انسخ الكلام', en: 'Copy the words', it: 'Copia il testo' },
    'ads.self.copied': { ar: 'اتنسخ', en: 'Copied', it: 'Copiato' },
    'ads.self.share': { ar: 'شارك الصورة', en: 'Share the picture', it: 'Condividi l\'immagine' },
    'ads.self.shareHint': {
        ar: 'على الموبايل بيفتح شيت المشاركة والصورة معاها، فتنشرها في خطوتين.',
        en: 'On a phone this opens the share sheet with the picture attached, so posting takes two taps.',
        it: 'Sul telefono si apre il pannello di condivisione con l\'immagine allegata: pubblichi in due tocchi.',
    },
    'ads.self.shareFail': {
        ar: 'المشاركة مش متاحة في المتصفح ده. نزّل الصورة وانسخ الكلام.',
        en: 'Sharing is not available in this browser. Download the picture and copy the words.',
        it: 'La condivisione non è disponibile in questo browser. Scarica l\'immagine e copia il testo.',
    },
    'ads.self.caption': { ar: 'الكلام اللي هتنشره', en: 'The words you will post', it: 'Il testo che pubblichi' },
    'ads.self.chars': { ar: '{count} حرف', en: '{count} characters', it: '{count} caratteri' },
    'ads.self.over': {
        ar: 'أطول من حد {platform} ({max}). قصّره قبل ما تنشره.',
        en: 'Longer than the {platform} limit ({max}). Shorten it before posting.',
        it: 'Più lungo del limite di {platform} ({max}). Accorcialo prima di pubblicare.',
    },
    'ads.self.note': {
        ar: 'مفيش تحليلات ولا رفع: الصورة بتتعمل هنا وبس.',
        en: 'No analytics, no upload: the picture is made here and nowhere else.',
        it: 'Nessuna analisi, nessun caricamento: l\'immagine nasce qui e da nessun\'altra parte.',
    },
    'ads.paid.title': { ar: 'تنشره مدفوع من جوه البرنامج', en: 'Publish it as a paid ad from here', it: 'Pubblicalo come annuncio a pagamento da qui' },
    'ads.paid.sub': {
        ar: 'ده بيفتح لما حساب فيسبوك وانستجرام وحساب تيك توك يتوصلوا، والمنصتين تدّوا صلاحية الإعلانات. لحد ساعتها الباب مقفول، ومفيش حاجة بتتخصم.',
        en: 'This opens when a Facebook and Instagram account and a TikTok account are connected, and the two platforms grant the ad permissions. Until then the door stays shut and nothing is charged.',
        it: 'Si apre quando un account Facebook e Instagram e un account TikTok sono collegati e le due piattaforme concedono i permessi per gli annunci. Fino ad allora resta chiuso e non viene addebitato nulla.',
    },
    'ads.paid.cta': { ar: 'انشر إعلان مدفوع', en: 'Publish a paid ad', it: 'Pubblica un annuncio a pagamento' },
    'ads.paid.soon': { ar: 'قريباً', en: 'Coming soon', it: 'Presto' },
    'ads.paid.blocked': {
        ar: 'مش هينشر حاجة دلوقتي. الزرار ده بيتفتح بس لما الحسابات تتوصل والصلاحيات تيجي.',
        en: 'Nothing will be published now. This button opens only when the accounts are connected and the permissions arrive.',
        it: 'Adesso non pubblica niente. Questo pulsante si apre solo quando gli account sono collegati e arrivano i permessi.',
    },
    'ads.paid.noCharge': {
        ar: 'مفيش فلوس بتتخصم من البرنامج، ومفيش إعلان بيتنشر لوحده.',
        en: 'The app takes no money, and no ad goes out on its own.',
        it: 'L\'app non prende soldi e nessun annuncio parte da solo.',
    },
    'ads.paid.wouldPost': { ar: 'اللي هيتنشر لو كان مفتوح', en: 'What would go out if it were open', it: 'Cosa uscirebbe se fosse aperto' },
    'ads.paid.budget': { ar: 'الميزانية اليومية', en: 'Daily budget', it: 'Budget giornaliero' },
    'ads.paid.budgetLocked': {
        ar: 'الميزانية بتتحدد من غير ما البرنامج يلمس فلوسك. لسه مش مفتوح.',
        en: 'The budget is set without the app touching your money. Not open yet.',
        it: 'Il budget si imposta senza che l\'app tocchi i tuoi soldi. Non ancora aperto.',
    },
    'ads.conn.title': { ar: 'الحسابات', en: 'Accounts', it: 'Account' },
    'ads.conn.sub': {
        ar: 'كل منصة محتاجة حساب شغل متوصّل. الحالة هنا هي الحقيقة: اللي مكتوب عليه مش متوصّل، هو مش متوصّل فعلاً.',
        en: 'Each platform needs a business account connected. The state here is the truth: if it says not connected, it is not connected.',
        it: 'Ogni piattaforma richiede un account business collegato. Lo stato qui è la verità: se dice non collegato, non è collegato.',
    },
    'ads.conn.state': { ar: 'مش متوصّل', en: 'Not connected', it: 'Non collegato' },
    'ads.conn.count': { ar: '{n} من {total} متوصّلين', en: '{n} of {total} connected', it: '{n} di {total} collegati' },
    'ads.conn.connect': { ar: 'اربط الحساب', en: 'Connect the account', it: 'Collega l\'account' },
    'ads.conn.needs': { ar: 'محتاج', en: 'Needs', it: 'Serve' },
    'ads.conn.fbNeeds': {
        ar: 'حساب مطوّر على ميتا، وتطبيق عدّى المراجعة، وصلاحيات إدارة الإعلانات والصفحات.',
        en: 'A Meta developer account, an app that passed review, and the ad and page management permissions.',
        it: 'Un account sviluppatore Meta, un\'app che ha passato la revisione e i permessi per gestire annunci e pagine.',
    },
    'ads.conn.igNeeds': {
        ar: 'حساب انستجرام بزنس مربوط بصفحة فيسبوك، ونفس مراجعة ميتا.',
        en: 'An Instagram business account linked to a Facebook page, and the same Meta review.',
        it: 'Un account Instagram business collegato a una pagina Facebook e la stessa revisione Meta.',
    },
    'ads.conn.ttNeeds': {
        ar: 'حساب تيك توك للأعمال، وحساب مطوّر على تيك توك، ومراجعة على تطبيقك هناك.',
        en: 'A TikTok business account, a TikTok developer account, and review of your app there.',
        it: 'Un account TikTok per le aziende, un account sviluppatore TikTok e la revisione della tua app.',
    },
    'ads.conn.ownerWork': {
        ar: 'ده شغل صاحب المحل: الحسابات والمراجعة بتتعمل باسمه، والبرنامج مش بيعملها لوحده.',
        en: 'This is the owner\'s work: the accounts and the review happen in his name, and the app does not do it on its own.',
        it: 'È lavoro del titolare: gli account e la revisione sono a suo nome, e l\'app non lo fa da sola.',
    },
    'ads.empty.title': { ar: 'مفيش حاجة مختارة', en: 'Nothing picked yet', it: 'Niente selezionato' },
    'ads.empty.sub': {
        ar: 'اختار عرض أو صنف، أو اكتب بريف، والصورة بتظهر هنا.',
        en: 'Pick an offer or an item, or write a brief, and the picture appears here.',
        it: 'Scegli un\'offerta o un articolo, o scrivi un brief, e l\'immagine compare qui.',
    },
    'ads.err.headline': { ar: 'اكتب عنوان قبل ما تعمل الصورة.', en: 'Write a headline before making the picture.', it: 'Scrivi un titolo prima di creare l\'immagine.' },
    'ads.def.inStock': { ar: 'متوفر دلوقتي في المحل', en: 'In the shop now', it: 'Ora in negozio' },
    'ads.def.backAgain': { ar: 'رجع تاني', en: 'Back again', it: 'Di nuovo disponibile' },
    'ads.def.newItem': { ar: 'وصل جديد', en: 'New arrival', it: 'Novità' },
    'ads.def.onOffer': { ar: 'عليه عرض دلوقتي', en: 'On offer right now', it: 'Ora in offerta' },
    'ads.def.pointsHead': { ar: 'نقاطك بتزيد مع كل فاتورة', en: 'Your points grow with every invoice', it: 'I tuoi punti crescono a ogni fattura' },
    'ads.def.pointsPrice': { ar: '{value} ج.م للنقطة', en: '{value} EGP a point', it: '{value} EGP a punto' },
    'ads.def.pointsBody': { ar: 'كل {per} جنيه بتاخد عليه نقطة', en: 'Every {per} EGP earns you a point', it: 'Ogni {per} EGP ti danno un punto' },
    'ads.money': { ar: '{value} ج.م', en: '{value} EGP', it: '{value} EGP' },
    'ads.contact': { ar: 'للاستفسار: {phone}', en: 'Ask on {phone}', it: 'Chiedi al {phone}' },
    'ads.cap.offer': {
        ar: '{title}\n{body}\nالعرض في {shop} — {area}.\nللاستفسار: {phone}',
        en: '{title}\n{body}\nThe offer is at {shop}, {area}.\nAsk on {phone}',
        it: '{title}\n{body}\nL\'offerta è da {shop}, {area}.\nChiedi al {phone}',
    },
    'ads.cap.new': {
        ar: 'وصل جديد في {shop}: {title}.\n{body}\nموجود دلوقتي في {area}.\nللاستفسار: {phone}',
        en: 'New at {shop}: {title}.\n{body}\nIn the shop now, {area}.\nAsk on {phone}',
        it: 'Novità da {shop}: {title}.\n{body}\nOra in negozio, {area}.\nChiedi al {phone}',
    },
    'ads.cap.points': {
        ar: 'كل {per} جنيه بتاخد عليه نقطة في {shop}، والنقطة بتتحسب {value} جنيه وقت الاستبدال.\n{body}\n{area} — للاستفسار: {phone}',
        en: 'Every {per} EGP you spend earns a point at {shop}, and a point counts as {value} EGP when you redeem it.\n{body}\n{area} — ask on {phone}',
        it: 'Ogni {per} EGP spesi valgono un punto da {shop}, e un punto vale {value} EGP quando lo usi.\n{body}\n{area} — chiedi al {phone}',
    },
    'ads.cap.back': {
        ar: '{title} رجع تاني في {shop}.\n{body}\n{area} — للاستفسار: {phone}',
        en: '{title} is back at {shop}.\n{body}\n{area} — ask on {phone}',
        it: '{title} è tornato da {shop}.\n{body}\n{area} — chiedi al {phone}',
    },
    'ads.tags.offer': { ar: '#عرض #خصم #عرض_اليوم', en: '#offer #discount #dealoftheday', it: '#offerta #sconto #offertadelgiorno' },
    'ads.tags.new': { ar: '#وصل_جديد #جديد', en: '#newarrival #new', it: '#novità #nuovo' },
    'ads.tags.points': { ar: '#نقاط_الولاء #مكافآت', en: '#loyaltypoints #rewards', it: '#puntifedeltà #premi' },
    'ads.tags.back': { ar: '#رجع_تاني #متوفر', en: '#backinstock #available', it: '#ditornudisponibile #disponibile' },
};

export function adsWords(lang: AdsLang = 'ar'): Record<string, string> {
    const out: Record<string, string> = {};
    for (const key of Object.keys(ADS_STRINGS)) {
        const row = ADS_STRINGS[key];
        out[key] = row[lang] || row.ar;
    }
    return out;
}

// {name} slots, filled from the shop's own numbers. A missing value leaves the
// slot empty rather than printing "undefined" on a customer's phone.
export function fillWords(template: string, values: Record<string, string | number>): string {
    return template.replace(/\{(\w+)\}/g, (whole, key: string) => {
        const value = values[key];
        return value === undefined || value === null ? '' : String(value);
    });
}
