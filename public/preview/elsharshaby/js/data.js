/* ============================================================
   كتالوج تجريبي — الشرشابي للاستالس
   كل البيانات دي بتتحوّل لقاعدة بيانات بعدين، والشكل هنا نفس شكل الجداول
   اللي في الخطة: products / product_options / option_values
   الأسعار بالجنيه المصري. صور توضيحية مؤقتة (بتتبدل بصور الورشة).
   ============================================================ */

export const categories = [
  { id: 'dining', name: 'سفرة', blurb: 'سفرة بأحجام 4 لـ 10 أفراد، سطح خشب أو رخام على هيكل استانلس.', image: 'cat-dining' },
  { id: 'tables', name: 'طرابيزات', blurb: 'قهوة، جانبية، وكونسول — نفس الهيكل بمقاسات وارتفاعات مختلفة.', image: 'cat-tables' },
  { id: 'mirrors', name: 'مرايات', blurb: 'مرايات حائط وأرضية بإطار استانلس، مصنفر أو PVD ذهبي.', image: 'cat-mirrors' },
  { id: 'units', name: 'وحدات ورفوف', blurb: 'رفوف ووحدات مفتوحة للصالة والمطبخ، على المقاس.', image: 'cat-units' },
];

/* مصنع خيارات: بيولّد مجموعات الخيارات بأسعارها */
function options({ sizes, steel = true, thickness = true, finishes, tops, withCustomSize = true }) {
  const out = [];
  out.push({
    key: 'size',
    label: 'المقاس',
    values: [
      ...sizes.map(([id, label, delta]) => ({ id, label, delta })),
      ...(withCustomSize ? [{ id: 'custom', label: 'مقاس خاص', delta: 0, custom: true }] : []),
    ],
  });
  if (steel)
    out.push({
      key: 'steel',
      label: 'نوع الاستانلس',
      values: [
        { id: '201', label: 'استانلس 201', delta: 0 },
        { id: '304', label: 'استانلس 304 (ضد الصدأ)', delta: 1400 },
      ],
    });
  if (thickness)
    out.push({
      key: 'thickness',
      label: 'سُمك الصاج',
      values: [
        { id: '1.0', label: '1 مم', delta: 0 },
        { id: '1.2', label: '1.2 مم', delta: 450 },
      ],
    });
  out.push({ key: 'finish', label: 'التشطيب', values: finishes });
  if (tops) out.push({ key: 'top', label: 'السطح', values: tops });
  return out;
}

const F_BASIC = [
  { id: 'brushed', label: 'مصنفر', delta: 0 },
  { id: 'mirror', label: 'مرآة', delta: 700 },
  { id: 'black', label: 'بودرة أسود مطفي', delta: 900 },
];

export const products = [
  {
    id: 'p1',
    slug: 'sufra-nile',
    name: 'سفرة نايل',
    category: 'dining',
    tagline: 'هيكل استانلس وسطح خشب طبيعي — 6 أفراد',
    description:
      'قاعدة استانلس مقاس 40×40 مم بلحام مخفي، وسطح خشب موسكي طبيعي بسمك 2.5 سم. الأرجل بتتفك للتركيب من غير أدوات، والدهان الحراري بيخلي السطح مقاوم للماء. بتتصنع على مقاس أوضتك، والارتفاع الافتراضي 75 سم.',
    regularPrice: 14900,
    offerPrice: 12600,
    inOffer: true,
    availability: 'made',
    leadDays: [12, 18],
    rating: 4.8,
    reviewCount: 34,
    featured: true,
    images: ['p1-1', 'p1-2', 'p1-3', 'p1-4'],
    options: options({
      sizes: [
        ['160', '160 × 90 سم', 0],
        ['180', '180 × 90 سم', 1100],
        ['200', '200 × 100 سم', 2200],
      ],
      finishes: F_BASIC,
      tops: [
        { id: 'wood', label: 'خشب موسكي', delta: 2400 },
        { id: 'marble', label: 'رخام طبيعي', delta: 4200 },
        { id: 'none', label: 'بدون سطح (هيكل فقط)', delta: 0 },
      ],
    }),
    specs: [
      ['المقاس الافتراضي', '160 × 90 × 75 سم'],
      ['الهيكل', 'مواسير استانلس 40×40 مم'],
      ['السطح', 'خشب موسكي 2.5 سم بدهان حراري'],
      ['وزن القطعة', 'حوالي 38 كجم'],
      ['التركيب', 'أرجل بتتفك — التركيب في 15 دقيقة'],
      ['الضمان', 'سنة على الهيكل، 30 يوم على العيب الصناعي'],
    ],
    reviews: [
      { name: 'محمود ع.', city: 'مدينة نصر', stars: 5, date: '2026-12-02', text: 'السفرة وصلت زي الصور بالظبط، والخشب تقيل ومحترم. التركيب أخد ربع ساعة والراجل ظبط كل حاجة.' },
      { name: 'سارة ح.', city: 'الشيخ زايد', stars: 5, date: '2026-11-19', text: 'طلبتها 180 وبقت مظبوطة على الصالة. أهم حاجة إن السعر ما اتغيرش بعد ما اخترت الخشب.' },
      { name: 'أحمد ط.', city: 'سموحة', stars: 4, date: '2026-11-05', text: 'الشغل نضيف، بس التوصيل اتأخر يومين عن الميعاد. اتصلوا واعتذروا، فمش مشكلة.' },
    ],
  },
  {
    id: 'p2',
    slug: 'sufra-maadi',
    name: 'سفرة المعادي',
    category: 'dining',
    tagline: 'سفرة بتتمدّد — من 6 لـ 10 أفراد',
    description:
      'سفرة بوصلة تمديد مخفية تحت السطح: 140 سم في العادي، وبتوصل 200 سم لما يبقى في عزومة. الهيكل استانلس، والسطح قشرة خشب بدهان مقاوم للخدش. بتتصنع بمقاس أوضتك لو الأبعاد الجاهزة مش مناسبة.',
    regularPrice: 18500,
    offerPrice: 15900,
    inOffer: true,
    availability: 'made',
    leadDays: [16, 22],
    rating: 4.7,
    reviewCount: 21,
    featured: true,
    images: ['p2-1', 'p2-2', 'p2-3'],
    options: options({
      sizes: [
        ['140', '140 × 90 سم (تتمدّد 200)', 0],
        ['160', '160 × 90 سم (تتمدّد 220)', 1400],
      ],
      finishes: F_BASIC,
      tops: [
        { id: 'wood', label: 'قشرة خشب', delta: 0 },
        { id: 'marble', label: 'رخام طبيعي', delta: 4800 },
      ],
    }),
    specs: [
      ['المقاس الافتراضي', '140 × 90 × 75 سم'],
      ['التمديد', 'وصلة مخفية +20 سم لكل ناحية'],
      ['الهيكل', 'استانلس 40×40 مم'],
      ['وزن القطعة', 'حوالي 46 كجم'],
      ['الضمان', 'سنة على الهيكل والوصلة'],
    ],
    reviews: [
      { name: 'نهى م.', city: 'المعادي', stars: 5, date: '2026-12-08', text: 'الوصلة بتفتح بسهولة وبتقفل مخفية تمامًا. استخدمناها في عزومة 10 أفراد ومفيش أي هزّة.' },
      { name: 'كريم ص.', city: 'طنطا', stars: 4, date: '2026-11-11', text: 'جودة عالية بس الوزن تقيل، محتاج اتنين للتركيب.' },
    ],
  },
  {
    id: 'p3',
    slug: 'sufra-sekandari',
    name: 'سفرة سكندري',
    category: 'dining',
    tagline: 'رخام طبيعي على هيكل استانلس',
    description:
      'سطح رخام طبيعي بسمك 2 سم على هيكل استانلس مصنفر. كل بلاطة رخام ليها عروقها، فالقشرة اللي هتوصلك هي القطعة الوحيدة بمواصفاتها. مناسب للأكل والشاي السخن مباشرة.',
    regularPrice: 21000,
    offerPrice: 17900,
    inOffer: true,
    availability: 'made',
    leadDays: [18, 25],
    rating: 4.9,
    reviewCount: 12,
    featured: true,
    images: ['p3-1', 'p3-2', 'p3-3'],
    options: options({
      sizes: [
        ['160', '160 × 90 سم', 0],
        ['180', '180 × 100 سم', 1900],
      ],
      finishes: [
        { id: 'brushed', label: 'مصنفر', delta: 0 },
        { id: 'black', label: 'بودرة أسود مطفي', delta: 900 },
        { id: 'gold', label: 'ذهبي PVD', delta: 1800, disabled: true },
      ],
      tops: [
        { id: 'marble', label: 'رخام كرارا', delta: 0 },
        { id: 'marble-dark', label: 'رخام أسود', delta: 1600 },
      ],
    }),
    specs: [
      ['المقاس الافتراضي', '160 × 90 × 75 سم'],
      ['السطح', 'رخام طبيعي 2 سم'],
      ['الهيكل', 'استانلس 50×25 مم'],
      ['وزن القطعة', 'حوالي 64 كجم'],
      ['ملاحظة', 'عروق الرخام بتختلف من بلاطة للتانية'],
    ],
    reviews: [
      { name: 'هشام ف.', city: 'الزمالك', stars: 5, date: '2026-12-01', text: 'الرخام تحفة، والهيكل مش باين منه أي لحام. تستاهل السعر.' },
    ],
  },
  {
    id: 'p4',
    slug: 'table-dair',
    name: 'طرابيزة قهوة داير',
    category: 'tables',
    tagline: 'دائرية 80 سم — سطح خشب أو رخام',
    description:
      'طرابيزة قهوة دائرية بهيكل استانلس حلقي، ارتفاع 45 سم. الوزن خفيف فبتتحرك بسهولة، والقاعدة مبطنة عشان ما تجرحش الأرضية.',
    regularPrice: 5400,
    offerPrice: 4450,
    inOffer: true,
    availability: 'ready',
    leadDays: [3, 5],
    rating: 4.6,
    reviewCount: 28,
    featured: true,
    images: ['p4-1', 'p4-2', 'p4-3'],
    options: options({
      sizes: [
        ['70', 'قطر 70 سم', 0],
        ['80', 'قطر 80 سم', 500],
        ['90', 'قطر 90 سم', 950],
      ],
      finishes: F_BASIC,
      tops: [
        { id: 'wood', label: 'خشب', delta: 900 },
        { id: 'marble', label: 'رخام', delta: 1900 },
        { id: 'glass', label: 'زجاج سيكوريت', delta: 700 },
      ],
    }),
    specs: [
      ['المقاس الافتراضي', 'قطر 80 × ارتفاع 45 سم'],
      ['الهيكل', 'استانلس 30×30 مم'],
      ['القاعدة', 'حلقة مبطنة ضد الخدش'],
      ['وزن القطعة', 'حوالي 12 كجم'],
    ],
    reviews: [
      { name: 'دينا ر.', city: 'المهندسين', stars: 5, date: '2026-12-06', text: 'خفيفة وشيك، والسطح الزجاج نضيف جدًا. وصلت قبل الميعاد.' },
      { name: 'عمر ب.', city: 'المنصورة', stars: 4, date: '2026-11-22', text: 'حلوة بس كنت عايز قطر أكبر شوية. المقاس 90 كان أحسن اختيار.' },
    ],
  },
  {
    id: 'p5',
    slug: 'console-salma',
    name: 'كونسول سلمى',
    category: 'tables',
    tagline: 'كونسول مدخل بسطح مرايا',
    description:
      'كونسول رفيع للمدخل بعمق 35 سم، بسطح مرايا وحواف مصنفرة. بيتثبت في الحيطة بمسامير مخفية، وبيستحمل لحد 40 كجم.',
    regularPrice: 7200,
    offerPrice: 6100,
    inOffer: true,
    availability: 'made',
    leadDays: [10, 14],
    rating: 4.5,
    reviewCount: 9,
    featured: true,
    images: ['p5-1', 'p5-2', 'p5-3'],
    options: options({
      sizes: [
        ['100', '100 × 35 سم', 0],
        ['120', '120 × 35 سم', 800],
      ],
      finishes: [
        { id: 'brushed', label: 'مصنفر', delta: 0 },
        { id: 'mirror', label: 'مرآة', delta: 700 },
        { id: 'black', label: 'بودرة أسود مطفي', delta: 900 },
      ],
      tops: [
        { id: 'mirror', label: 'سطح مرايا', delta: 600 },
        { id: 'wood', label: 'سطح خشب', delta: 900 },
      ],
    }),
    specs: [
      ['المقاس الافتراضي', '100 × 35 × 80 سم'],
      ['الهيكل', 'استانلس 40×20 مم'],
      ['التحميل', 'لحد 40 كجم موزعة'],
      ['التركيب', 'تثبيت حيطة بمقاسات جاهزة'],
    ],
    reviews: [
      { name: 'مي أ.', city: 'أكتوبر', stars: 5, date: '2026-11-28', text: 'المرايا بتوسّع المدخل. التركيب كان نضيف جدًا.' },
    ],
  },
  {
    id: 'p6',
    slug: 'table-nokta',
    name: 'طرابيزة جانبية نُقطة',
    category: 'tables',
    tagline: 'طرابيزة جانبية 45 سم — ارتفاعين',
    description:
      'طرابيزة جانبية صغيرة للكنبة أو السرير، بقاعدة واحدة في النص. متوفرة بارتفاع 50 سم أو 60 سم، وبتتجاب أزواج بسعر أقل.',
    regularPrice: 3300,
    offerPrice: 2750,
    inOffer: true,
    availability: 'ready',
    leadDays: [3, 5],
    rating: 4.4,
    reviewCount: 17,
    featured: false,
    images: ['p6-1', 'p6-2', 'p6-3'],
    options: options({
      sizes: [
        ['45-50', 'قطر 45 × ارتفاع 50 سم', 0],
        ['45-60', 'قطر 45 × ارتفاع 60 سم', 200],
      ],
      thickness: false,
      finishes: F_BASIC,
      tops: [
        { id: 'wood', label: 'خشب', delta: 500 },
        { id: 'marble', label: 'رخام', delta: 1200 },
        { id: 'none', label: 'بدون سطح', delta: 0 },
      ],
    }),
    specs: [
      ['المقاس الافتراضي', 'قطر 45 × 50 سم'],
      ['الهيكل', 'استانلس 30×30 مم'],
      ['وزن القطعة', 'حوالي 6 كجم'],
    ],
    reviews: [
      { name: 'ياسمين خ.', city: 'الإسكندرية', stars: 4, date: '2026-11-15', text: 'جبت اتنين جانب الكنبة. شكلهم حلو جدًا مع بعض.' },
    ],
  },
  {
    id: 'p7',
    slug: 'mirror-hala',
    name: 'مراية هالة',
    category: 'mirrors',
    tagline: 'مراية حائط دائرية بإطار استانلس',
    description:
      'مراية دائرية بإطار استانلس رفيع 2 سم، بزجاج 4 مم بحواف مصنفرة. بتيجي بمشابك تثبيت مخفية، والمراية نفسها مسطحة مش مقعّرة.',
    regularPrice: 4600,
    offerPrice: 3800,
    inOffer: true,
    availability: 'ready',
    leadDays: [3, 6],
    rating: 4.8,
    reviewCount: 41,
    featured: true,
    images: ['p7-1', 'p7-2', 'p7-3'],
    options: options({
      sizes: [
        ['60', 'قطر 60 سم', 0],
        ['80', 'قطر 80 سم', 900],
        ['100', 'قطر 100 سم', 1900],
      ],
      steel: false,
      thickness: false,
      finishes: [
        { id: 'brushed', label: 'مصنفر', delta: 0 },
        { id: 'gold', label: 'ذهبي PVD', delta: 1100 },
        { id: 'black', label: 'أسود مطفي', delta: 600 },
      ],
    }),
    specs: [
      ['المقاس الافتراضي', 'قطر 60 سم'],
      ['الزجاج', '4 مم مسطح'],
      ['الإطار', 'استانلس 2 سم'],
      ['التثبيت', 'مشابك مخفية + براغي جبس'],
    ],
    reviews: [
      { name: 'رنا س.', city: 'القاهرة الجديدة', stars: 5, date: '2026-12-04', text: 'أحلى مراية جبتها. الإطار رفيع وبسيط والزجاج نضيف.' },
      { name: 'طارق ن.', city: 'بورسعيد', stars: 5, date: '2026-11-20', text: 'وصلت متغلفة كويس جدًا ومفيش أي خربشة.' },
    ],
  },
  {
    id: 'p8',
    slug: 'mirror-setara',
    name: 'مراية الستارة',
    category: 'mirrors',
    tagline: 'مراية أرضية طولية 170 سم',
    description:
      'مراية أرضية طولية بإطار استانلس وقاعدة ثقيلة تمنع الميل. بتتركب على الحيطة بقفل أمان اختياري لو في أطفال.',
    regularPrice: 6900,
    offerPrice: 5700,
    inOffer: true,
    availability: 'made',
    leadDays: [8, 12],
    rating: 4.6,
    reviewCount: 14,
    featured: false,
    images: ['p8-1', 'p8-2', 'p8-3'],
    options: options({
      sizes: [
        ['170', '55 × 170 سم', 0],
        ['190', '65 × 190 سم', 900],
      ],
      steel: false,
      thickness: false,
      finishes: [
        { id: 'brushed', label: 'مصنفر', delta: 0 },
        { id: 'gold', label: 'ذهبي PVD', delta: 1200 },
        { id: 'black', label: 'أسود مطفي', delta: 700 },
      ],
    }),
    specs: [
      ['المقاس الافتراضي', '55 × 170 سم'],
      ['القاعدة', 'قاعدة استانلس مثقلة'],
      ['الأمان', 'قفل تثبيت حيطة اختياري'],
    ],
    reviews: [
      { name: 'لمياء ج.', city: 'المنيا', stars: 5, date: '2026-11-09', text: 'طويلة وبتوضّح كل حاجة، والقاعدة تقيلة فمش بتتحرك.' },
    ],
  },
  {
    id: 'p9',
    slug: 'mirror-dahab',
    name: 'مراية بإطار PVD ذهبي',
    category: 'mirrors',
    tagline: 'تشطيب ذهبي مقاوم للبهتان',
    description:
      'إطار استانلس بتشطيب PVD ذهبي — طبقة معدنية مش دهان، فمش بتبهت مع الشمس. مناسب للمرايات الكبيرة في الصالة.',
    regularPrice: 8400,
    offerPrice: 6900,
    inOffer: true,
    availability: 'made',
    leadDays: [10, 15],
    rating: 4.7,
    reviewCount: 8,
    featured: false,
    images: ['p9-1', 'p9-2', 'p9-3'],
    options: options({
      sizes: [
        ['80', '60 × 80 سم', 0],
        ['120', '80 × 120 سم', 1500],
      ],
      steel: false,
      thickness: false,
      finishes: [{ id: 'gold', label: 'ذهبي PVD', delta: 0 }],
    }),
    specs: [
      ['المقاس الافتراضي', '60 × 80 سم'],
      ['التشطيب', 'PVD ذهبي — طبقة معدنية'],
      ['ملاحظة', 'مقاوم للبهتان مع الاستخدام العادي'],
    ],
    reviews: [
      { name: 'شريف ع.', city: 'مصر الجديدة', stars: 5, date: '2026-11-30', text: 'الذهبي مش لامع زيادة، شكله راقي جدًا.' },
    ],
  },
  {
    id: 'p10',
    slug: 'unit-raff',
    name: 'وحدة رفوف استانلس',
    category: 'units',
    tagline: 'رفوف مفتوحة على المقاس',
    description:
      'وحدة رفوف مفتوحة للصالة أو المطبخ، بعدد أدوار وارتفاع بيتحددوا على مقاس المكان. كل رف بيتحمل لحد 25 كجم.',
    regularPrice: 9800,
    offerPrice: 8200,
    inOffer: true,
    availability: 'made',
    leadDays: [12, 18],
    rating: 4.5,
    reviewCount: 6,
    featured: false,
    images: ['p10-1', 'p10-2', 'p10-3'],
    options: options({
      sizes: [
        ['90', '90 × 35 سم — 4 أدوار', 0],
        ['120', '120 × 35 سم — 5 أدوار', 1600],
      ],
      finishes: F_BASIC,
    }),
    specs: [
      ['المقاس الافتراضي', '90 × 35 × 180 سم'],
      ['الأدوار', '4 أدوار (5 في المقاس الكبير)'],
      ['التحميل', '25 كجم للرف'],
      ['الهيكل', 'استانلس 40×40 مم'],
    ],
    reviews: [
      { name: 'وليد ح.', city: 'شبرا الخيمة', stars: 4, date: '2026-10-28', text: 'عملتها للمطبخ ومريحة جدًا، بس كنت عايز دور زيادة.' },
    ],
  },
];

/* مناطق التوصيل — ⚠️ أسعار مؤقتة، قرار عماد لسه مفتوح (بند 3 في الخطة) */
export const deliveryZones = [
  { id: 'cairo', name: 'القاهرة', fee: 250, install: true },
  { id: 'giza', name: 'الجيزة', fee: 300, install: true },
  { id: 'qalyubia', name: 'القليوبية', fee: 350, install: true },
  { id: 'alex', name: 'الإسكندرية', fee: 450, install: false },
  { id: 'delta', name: 'الدلتا (المنصورة، طنطا، الزقازيق…)', fee: 550, install: false },
  { id: 'upper', name: 'الصعيد (المنيا، أسيوط، سوهاج…)', fee: 750, install: false },
  { id: 'canal', name: 'القناة وسيناء (الإسماعيلية، بورسعيد…)', fee: 700, install: false },
];
