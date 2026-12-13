import { encodeQr, qrPath } from './lib/qr';

// صورة كارت العميل، مرسومة في البرنامج نفسه.
//
// مفيش خدمة صور ورا دي: الكارت بيتـرسم على canvas بالمحل واسم العميل والكود
// والـ QR، وينزل على الجهاز كـ PNG. الكود اللي في الصورة هو نفسه اللي في الكارت
// على الشاشة، فالصورة والكارت ما يختلفوش.
//
// العربي بيتشكّل بنفس محرك الصفحة، فبنستنى الخط يتحمّل الأول (زي ما poster.ts
// بيعمل في بوسترات الإعلانات)، وبعدها بنرسم.

const SAND = '#f4efec';
const INK = '#251f21';
const INK_2 = '#585254';
const GREEN = '#1f5d4c';
const HAIR = '#ded7d2';
const WHITE = '#ffffff';

export type CardPicture = {
    shopName: string;
    customerName: string;
    code: string;
    // What the QR opens: the customer's own card link.
    link: string;
};

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
}

// A long name shrinks until it fits the card instead of running off it.
function fit(ctx: CanvasRenderingContext2D, text: string, max: number, weight: number, size: number): string {
    let at = size;
    for (;;) {
        ctx.font = `${weight} ${at}px Cairo, system-ui, sans-serif`;
        if (ctx.measureText(text).width <= max || at <= 28) return text;
        at -= 4;
    }
}

export async function cardImageBlob(input: CardPicture): Promise<Blob | null> {
    const W = 1080;
    const H = 1350;
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    try {
        await document.fonts.ready;
    } catch {
        // a browser without the font API still draws with the fallback font
    }

    const font = (weight: number, size: number) => `${weight} ${size}px Cairo, system-ui, sans-serif`;
    const pad = 72;

    ctx.fillStyle = SAND;
    ctx.fillRect(0, 0, W, H);

    roundRect(ctx, pad, pad, W - pad * 2, H - pad * 2, 56);
    ctx.fillStyle = WHITE;
    ctx.fill();
    ctx.strokeStyle = HAIR;
    ctx.lineWidth = 3;
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.fillStyle = INK_2;
    ctx.font = font(600, 40);
    ctx.fillText(input.shopName, W / 2, pad + 120);

    ctx.fillStyle = GREEN;
    ctx.font = font(700, 34);
    ctx.fillText('كارت العميل', W / 2, pad + 190);

    ctx.fillStyle = INK;
    const name = fit(ctx, input.customerName, W - pad * 2 - 96, 700, 72);
    ctx.fillText(name, W / 2, pad + 292);

    const qr = encodeQr(input.link);
    const box = 520;
    const x0 = (W - box) / 2;
    const y0 = pad + 360;
    roundRect(ctx, x0 - 30, y0 - 30, box + 60, box + 60, 30);
    ctx.fillStyle = WHITE;
    ctx.fill();
    ctx.strokeStyle = HAIR;
    ctx.lineWidth = 2;
    ctx.stroke();

    const scale = box / qr.size;
    ctx.save();
    ctx.translate(x0, y0);
    ctx.scale(scale, scale);
    ctx.fillStyle = '#111111';
    ctx.fill(new Path2D(qrPath(qr)));
    ctx.restore();

    ctx.fillStyle = INK;
    ctx.font = font(700, 58);
    ctx.fillText(input.code, W / 2, y0 + box + 128);

    ctx.fillStyle = INK_2;
    ctx.font = font(500, 34);
    ctx.fillText('امسح الكود، أو قُل الكود في المحل', W / 2, y0 + box + 196);

    return new Promise((resolve) => {
        canvas.toBlob((blob) => resolve(blob), 'image/png');
    });
}

// The file lands in the phone's downloads, named by the code so two customers
// never overwrite each other's picture.
export async function downloadCardPicture(input: CardPicture): Promise<boolean> {
    const blob = await cardImageBlob(input);
    if (!blob) return false;
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `notqa-card-${input.code || 'customer'}.png`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 4000);
    return true;
}

// The number the chat opens on, or null when the number cannot be a phone.
// A local Egyptian mobile is 01xxxxxxxxx: dropping the zero and putting 20 in
// front of it is what the shop's own WhatsApp expects. Anything that does not
// end up looking like a full international number is refused, so the button
// never opens a chat with a stranger.
export function whatsappPhone(phone: string): string | null {
    const digits = (phone || '').replace(/\D/g, '');
    if (!digits) return null;
    const intl = digits.startsWith('00') ? digits.slice(2) : digits.startsWith('0') ? `20${digits.slice(1)}` : digits;
    if (!/^[1-9]\d{9,14}$/.test(intl)) return null;
    return intl;
}

// The chat with this customer, ready to open. No text: the shopkeeper attaches
// the picture he just downloaded, and a prefilled message would only be in the
// way. `text` stays available for the day a sentence is wanted.
export function whatsappShareLink(phone: string, text?: string): string | null {
    const intl = whatsappPhone(phone);
    if (!intl) return null;
    return text ? `https://wa.me/${intl}?text=${encodeURIComponent(text)}` : `https://wa.me/${intl}`;
}
