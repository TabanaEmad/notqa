// The ad picture, drawn in the app itself.
//
// There is no image service behind this: the poster is drawn on a canvas, in
// Cairo and in the shop's own colours, from the shop's own words. That means it
// works with no key, no budget and no network, and nothing the owner writes
// leaves the device to make it.
//
// Two things decide whether a poster is usable or embarrassing, and both are
// handled here rather than left to the browser:
//
//   1. Arabic has to join. The canvas shapes text with the same engine as the
//      page, so as long as Cairo is loaded before the first line is measured,
//      letters join properly. Every draw waits on ensurePosterFont().
//   2. Nothing may be clipped, and no single word may be left alone on the last
//      line. Lines are measured and wrapped by hand, a lone last word is pulled
//      back up, and the type shrinks until the block fits the safe area.

export const POSTER_FONT = 'Cairo';

const INK = '#251f21';
const INK_2 = '#585254';
const SAND = '#f4efec';
const GREEN = '#1f5d4c';
const TEAL = '#73a89a';
const HAIR = '#ded7d2';
const WHITE = '#ffffff';

export type Inset = { top: number; right: number; bottom: number; left: number };

export type PosterInput = {
    w: number;
    h: number;
    safe: Inset;
    variant: number;
    // The small line at the top: what kind of ad this is, or where the shop is.
    kicker: string;
    headline: string;
    // The line under the headline: a price, a discount, a number. May be empty.
    price: string;
    body: string;
    shop: string;
    contact: string;
};

let fontReady: Promise<void> | null = null;

export function ensurePosterFont(): Promise<void> {
    if (fontReady) return fontReady;
    fontReady = (async () => {
        if (typeof document === 'undefined' || !document.fonts) return;
        const sample = 'نقطة 0123456789 ج.م';
        try {
            await Promise.all([
                document.fonts.load(`400 48px ${POSTER_FONT}`, sample),
                document.fonts.load(`600 48px ${POSTER_FONT}`, sample),
                document.fonts.load(`700 48px ${POSTER_FONT}`, sample),
                document.fonts.load(`800 48px ${POSTER_FONT}`, sample),
                document.fonts.load(`900 48px ${POSTER_FONT}`, sample),
            ]);
            await document.fonts.ready;
        } catch {
            // A missing face still draws in the fallback stack; the shop sees a
            // plainer poster rather than a blank one.
        }
    })();
    return fontReady;
}

function setFont(ctx: CanvasRenderingContext2D, weight: number, size: number) {
    ctx.font = `${weight} ${Math.round(size)}px ${POSTER_FONT}`;
}

// Break one paragraph into lines that fit maxWidth. Words only: Arabic does not
// want to be hyphenated, and a broken word reads as a typo.
function wrap(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
    const out: string[] = [];
    for (const paragraph of text.split('\n')) {
        const words = paragraph.split(/\s+/).filter(Boolean);
        if (!words.length) continue;
        let line = '';
        for (const word of words) {
            const next = line ? `${line} ${word}` : word;
            if (!line || ctx.measureText(next).width <= maxWidth) {
                line = next;
            } else {
                out.push(line);
                line = word;
            }
        }
        if (line) out.push(line);
    }
    return out;
}

// A single word alone on the last line looks like a mistake at poster size, so
// one word comes back up from the line above. Only done once, and only when the
// line above can spare it.
function noWidow(ctx: CanvasRenderingContext2D, lines: string[], maxWidth: number): string[] {
    if (lines.length < 2) return lines;
    const last = lines[lines.length - 1].split(/\s+/).filter(Boolean);
    if (last.length > 1) return lines;
    const above = lines[lines.length - 2].split(/\s+/).filter(Boolean);
    if (above.length < 3) return lines;
    const moved = above.pop() as string;
    const joined = `${moved} ${last[0]}`;
    // Only worth it if the shorter line still fits: a poster must never run off
    // the edge to avoid a lonely word.
    if (ctx.measureText(joined).width > maxWidth) return lines;
    const next = lines.slice();
    next[next.length - 2] = above.join(' ');
    next[next.length - 1] = joined;
    return next;
}

type Block = { size: number; lines: string[]; height: number };

function fitBlock(
    ctx: CanvasRenderingContext2D,
    text: string,
    maxWidth: number,
    maxHeight: number,
    start: number,
    min: number,
    ratio: number,
    weight: number,
): Block {
    const clean = text.trim();
    if (!clean) return { size: start, lines: [], height: 0 };
    let size = start;
    for (; size > min; size -= 2) {
        setFont(ctx, weight, size);
        const lines = noWidow(ctx, wrap(ctx, clean, maxWidth), maxWidth);
        const height = lines.length * size * ratio;
        const widest = lines.reduce((widestLine, line) => Math.max(widestLine, ctx.measureText(line).width), 0);
        if (height <= maxHeight && widest <= maxWidth) return { size, lines, height };
    }
    setFont(ctx, weight, min);
    const lines = noWidow(ctx, wrap(ctx, clean, maxWidth), maxWidth);
    return { size: min, lines, height: lines.length * min * ratio };
}

// Long titles on a tall poster have room to breathe, but breaking "باور بانك
// 10000" into "باور بانك" and "10000" leaves the model number stranded. So on a
// tall picture the headline first tries to hold one line, shrinking only as far
// as 55% of the size that would otherwise be used; if it still will not hold,
// the normal fit wins and the widow rule takes care of the last line.
function fitHeadline(
    ctx: CanvasRenderingContext2D,
    text: string,
    maxWidth: number,
    maxHeight: number,
    start: number,
    min: number,
    ratio: number,
    weight: number,
    keepTogether: boolean,
): Block {
    const fit = fitBlock(ctx, text, maxWidth, maxHeight, start, min, ratio, weight);
    if (!keepTogether || fit.lines.length <= 1) return fit;
    const floor = Math.max(min, Math.round(fit.size * 0.55));
    for (let size = fit.size; size >= floor; size -= 2) {
        setFont(ctx, weight, size);
        const lines = wrap(ctx, text.trim(), maxWidth);
        if (lines.length === 1) return { size, lines, height: size * ratio };
    }
    return fit;
}

// One block of text. Arabic is drawn right-to-left and centred on cx, so a mixed
// line keeps its numbers in the right order.
function drawBlock(
    ctx: CanvasRenderingContext2D,
    block: Block,
    cx: number,
    top: number,
    ratio: number,
    weight: number,
    color: string,
    align: 'center' | 'right' = 'center',
) {
    if (!block.lines.length) return;
    setFont(ctx, weight, block.size);
    ctx.fillStyle = color;
    ctx.direction = 'rtl';
    ctx.textAlign = align;
    ctx.textBaseline = 'alphabetic';
    const step = block.size * ratio;
    block.lines.forEach((line, index) => {
        // The alphabetic baseline sits a little above the line box, so the first
        // line starts one ascender down from the block's top.
        ctx.fillText(line, cx, top + step * index + block.size * 0.82);
    });
}

function circle(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, color: string) {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
}

function rule(ctx: CanvasRenderingContext2D, x1: number, x2: number, y: number, color: string, thickness = 2) {
    ctx.fillStyle = color;
    ctx.fillRect(x1, y, Math.max(0, x2 - x1), thickness);
}

// The four looks. Each one keeps its own margin so the same words always land
// inside the safe area, whichever one the owner lands on.
export async function paintPoster(canvas: HTMLCanvasElement, input: PosterInput): Promise<void> {
    await ensurePosterFont();
    const { w, h, safe } = input;
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, w, h);
    ctx.textBaseline = 'alphabetic';

    const left = safe.left;
    const right = w - safe.right;
    const top = safe.top;
    const bottom = h - safe.bottom;
    const width = right - left;
    const cx = left + width / 2;
    const variant = ((input.variant % 4) + 4) % 4;
    const tall = h > w;

    const kicker = input.kicker.trim();
    const headline = input.headline.trim();
    const price = input.price.trim();
    const body = input.body.trim();
    const shop = input.shop.trim();
    const contact = input.contact.trim();

    // One poster, drawn four ways. The body of the poster gets what the footer
    // leaves: the footer is always shop name + contact, the part a customer
    // needs to act.
    const footerH = tall ? 210 : 150;
    const footerTop = bottom - footerH;
    const kickerH = kicker ? (tall ? 90 : 70) : 0;

    if (variant === 0) {
        // Sand, centred, the quiet one. A big soft dot sits behind the words.
        ctx.fillStyle = SAND;
        ctx.fillRect(0, 0, w, h);
        ctx.globalAlpha = 0.16;
        circle(ctx, left + width * 0.86, top + h * 0.06, w * 0.42, TEAL);
        ctx.globalAlpha = 1;

        const kick = fitBlock(ctx, kicker, width, kickerH, 40, 24, 1.3, 600);
        drawBlock(ctx, kick, cx, top, 1.3, 600, GREEN);

        const areaTop = top + kickerH + 30;
        const areaBottom = footerTop - 40;
        const priceBlock = price ? fitBlock(ctx, price, width, (areaBottom - areaTop) * 0.3, tall ? 180 : 112, 40, 1.24, 800) : null;
        const priceH = priceBlock ? priceBlock.height + 26 : 0;
        const bodyBlock = body ? fitBlock(ctx, body, width * 0.92, (areaBottom - areaTop) * 0.24, tall ? 64 : 52, 26, 1.6, 500) : null;
        const bodyH = bodyBlock ? bodyBlock.height + 30 : 0;
        const head = fitHeadline(ctx, headline, width, areaBottom - areaTop - priceH - bodyH, tall ? 230 : 150, 44, 1.3, 800, tall);

        const total = head.height + priceH + bodyH;
        // On a tall picture the block sits a little below the middle: a title
        // card that hugs the top leaves the foot of the frame empty.
        let y = areaTop + Math.max(0, (areaBottom - areaTop - total) * (tall ? 0.62 : 0.5));
        drawBlock(ctx, head, cx, y, 1.3, 800, INK);
        y += head.height;
        if (priceBlock) {
            rule(ctx, cx - 60, cx + 60, y + 12, TEAL, 3);
            drawBlock(ctx, priceBlock, cx, y + 30, 1.24, 800, GREEN);
            y += priceH;
        }
        if (bodyBlock) drawBlock(ctx, bodyBlock, cx, y + 8, 1.6, 500, INK_2);

        const shopBlock = fitBlock(ctx, shop, width, 60, 44, 26, 1.3, 700);
        const contactBlock = fitBlock(ctx, contact, width, 54, 36, 22, 1.4, 500);
        if (tall) {
            // A tall frame needs a base or the whole thing reads top-heavy, so
            // the foot becomes a solid band inside the safe area, with the shop
            // name and the number to call on it.
            ctx.fillStyle = INK;
            ctx.fillRect(0, footerTop, w, h - footerTop);
            // The name sits at the top of the band, inside the safe area: the
            // rest of the band is under the platform's own controls, and words
            // there would be covered by them.
            const footTop = footerTop + 26;
            drawBlock(ctx, shopBlock, cx, footTop, 1.3, 700, WHITE);
            drawBlock(ctx, contactBlock, cx, footTop + shopBlock.height + 12, 1.4, 500, SAND);
        } else {
            rule(ctx, left, right, footerTop, HAIR, 2);
            drawBlock(ctx, shopBlock, cx, footerTop + 24, 1.3, 700, INK);
            drawBlock(ctx, contactBlock, cx, footerTop + 24 + shopBlock.height + 6, 1.4, 500, INK_2);
        }
    } else if (variant === 1) {
        // The green band: a solid top strip and a solid foot, words in between.
        ctx.fillStyle = SAND;
        ctx.fillRect(0, 0, w, h);
        const bandH = top + (tall ? 150 : 120);
        ctx.fillStyle = GREEN;
        ctx.fillRect(0, 0, w, bandH);
        const kick = fitBlock(ctx, kicker, width, bandH - top - 20, 42, 24, 1.3, 600);
        drawBlock(ctx, kick, cx, top - 10, 1.3, 600, WHITE);

        const areaTop = bandH + 50;
        const areaBottom = footerTop - 30;
        const priceBlock = price ? fitBlock(ctx, price, width, (areaBottom - areaTop) * 0.34, tall ? 230 : 170, 56, 1.16, 900) : null;
        const priceH = priceBlock ? priceBlock.height + 20 : 0;
        const bodyBlock = body ? fitBlock(ctx, body, width, (areaBottom - areaTop) * 0.2, tall ? 62 : 50, 26, 1.6, 500) : null;
        const bodyH = bodyBlock ? bodyBlock.height + 24 : 0;
        const head = fitHeadline(ctx, headline, width, areaBottom - areaTop - priceH - bodyH, tall ? 200 : 120, 40, 1.34, 700, tall);

        let y = areaTop;
        drawBlock(ctx, head, right, y, 1.34, 700, INK, 'right');
        y += head.height;
        if (priceBlock) {
            drawBlock(ctx, priceBlock, right, y + 14, 1.16, 900, GREEN, 'right');
            y += priceH;
        }
        if (bodyBlock) drawBlock(ctx, bodyBlock, right, y + 6, 1.6, 500, INK_2, 'right');

        ctx.fillStyle = INK;
        ctx.fillRect(0, footerTop, w, bottom - footerTop + safe.bottom);
        const shopBlock = fitBlock(ctx, shop, width, 56, 42, 26, 1.3, 700);
        drawBlock(ctx, shopBlock, cx, footerTop + 22, 1.3, 700, WHITE);
        const contactBlock = fitBlock(ctx, contact, width, 50, 34, 22, 1.4, 500);
        drawBlock(ctx, contactBlock, cx, footerTop + 22 + shopBlock.height + 4, 1.4, 500, SAND);
    } else if (variant === 2) {
        // White, huge type, one word coloured. The loudest of the four.
        ctx.fillStyle = WHITE;
        ctx.fillRect(0, 0, w, h);
        ctx.globalAlpha = 0.14;
        circle(ctx, left + width * 0.12, bottom - footerH * 0.2, w * 0.36, TEAL);
        ctx.globalAlpha = 1;
        ctx.fillStyle = GREEN;
        ctx.fillRect(left, top, 10, tall ? 160 : 130);

        const kick = fitBlock(ctx, kicker, width - 40, 80, 40, 24, 1.3, 700);
        drawBlock(ctx, kick, right, top + 6, 1.3, 700, GREEN, 'right');

        const areaTop = top + 120;
        const areaBottom = footerTop - 20;
        const priceBlock = price ? fitBlock(ctx, price, width, (areaBottom - areaTop) * 0.28, tall ? 190 : 140, 48, 1.2, 900) : null;
        const priceH = priceBlock ? priceBlock.height + 24 : 0;
        const bodyBlock = body ? fitBlock(ctx, body, width, (areaBottom - areaTop) * 0.18, tall ? 62 : 50, 26, 1.6, 500) : null;
        const bodyH = bodyBlock ? bodyBlock.height + 20 : 0;
        const head = fitHeadline(ctx, headline, width, areaBottom - areaTop - priceH - bodyH, tall ? 240 : 165, 46, 1.26, 900, tall);

        let y = areaTop;
        drawBlock(ctx, head, right, y, 1.26, 900, INK, 'right');
        y += head.height;
        if (priceBlock) {
            drawBlock(ctx, priceBlock, right, y + 12, 1.2, 900, GREEN, 'right');
            y += priceH;
        }
        if (bodyBlock) drawBlock(ctx, bodyBlock, right, y + 4, 1.6, 500, INK_2, 'right');

        rule(ctx, left, right, footerTop, INK, 3);
        const shopBlock = fitBlock(ctx, shop, width, 56, 42, 26, 1.3, 700);
        drawBlock(ctx, shopBlock, right, footerTop + 22, 1.3, 700, INK, 'right');
        const contactBlock = fitBlock(ctx, contact, width, 50, 34, 22, 1.4, 500);
        drawBlock(ctx, contactBlock, right, footerTop + 22 + shopBlock.height + 4, 1.4, 500, INK_2, 'right');
    } else {
        // Ink: dark, the one that reads like a poster on a wall.
        ctx.fillStyle = INK;
        ctx.fillRect(0, 0, w, h);
        ctx.globalAlpha = 0.22;
        circle(ctx, right - width * 0.1, top + h * 0.1, w * 0.4, TEAL);
        ctx.globalAlpha = 1;

        const kick = fitBlock(ctx, kicker, width, 80, 40, 24, 1.3, 600);
        drawBlock(ctx, kick, cx, top, 1.3, 600, TEAL);

        const areaTop = top + (kicker ? 100 : 20);
        const areaBottom = footerTop - 30;
        const priceBlock = price ? fitBlock(ctx, price, width, (areaBottom - areaTop) * 0.3, tall ? 200 : 150, 52, 1.18, 900) : null;
        const priceH = priceBlock ? priceBlock.height + 26 : 0;
        const bodyBlock = body ? fitBlock(ctx, body, width, (areaBottom - areaTop) * 0.2, tall ? 64 : 52, 26, 1.6, 500) : null;
        const bodyH = bodyBlock ? bodyBlock.height + 22 : 0;
        const head = fitHeadline(ctx, headline, width, areaBottom - areaTop - priceH - bodyH, tall ? 220 : 140, 44, 1.32, 800, tall);

        const total = head.height + priceH + bodyH;
        let y = areaTop + Math.max(0, (areaBottom - areaTop - total) / 2);
        drawBlock(ctx, head, cx, y, 1.32, 800, WHITE);
        y += head.height;
        if (priceBlock) {
            rule(ctx, cx - 70, cx + 70, y + 14, TEAL, 3);
            drawBlock(ctx, priceBlock, cx, y + 32, 1.18, 900, TEAL);
            y += priceH;
        }
        if (bodyBlock) drawBlock(ctx, bodyBlock, cx, y + 6, 1.6, 500, SAND);

        rule(ctx, left, right, footerTop, '#4a4245', 2);
        const shopBlock = fitBlock(ctx, shop, width, 56, 42, 26, 1.3, 700);
        drawBlock(ctx, shopBlock, cx, footerTop + 22, 1.3, 700, WHITE);
        const contactBlock = fitBlock(ctx, contact, width, 50, 34, 22, 1.4, 500);
        drawBlock(ctx, contactBlock, cx, footerTop + 22 + shopBlock.height + 4, 1.4, 500, TEAL);
    }
}
