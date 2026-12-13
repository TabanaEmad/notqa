// The shape of an ad: which picture sizes a platform wants, what each goal
// starts with, and the words that go out with the picture.
//
// Everything here is built from the shop's own data. A price on a poster is the
// price in the stock book; a points line is the shop's own points rule. Nothing
// invents an offer, and nothing fills a blank with a guess.

import type { Item } from './ops';
import { egp } from './ops';
import type { Shop } from './model';
import { shopInfo } from './model';
import { fillWords } from './adsStrings';
import type { Inset } from './poster';

export type AdGoal = 'offer' | 'new' | 'points' | 'back';
export type AdSourceKind = 'offer' | 'item' | 'brief';

// The three pictures a campaign needs. Facebook and Instagram feed share one:
// both take 1080x1080, so making two identical files would only confuse the
// owner about which one to post.
export type AdCanvasId = 'feed' | 'story' | 'tiktok';

export type AdCanvas = { id: AdCanvasId; w: number; h: number; safe: Inset };

export const CANVASES: Record<AdCanvasId, AdCanvas> = {
    // A feed post: square, and the platform's own chrome sits outside the image,
    // so the margin here is only breathing room.
    feed: { id: 'feed', w: 1080, h: 1080, safe: { top: 84, right: 84, bottom: 84, left: 84 } },
    // A story or reel: the profile row and the reply bar sit on top of the
    // picture, so the words keep clear of 250 at the top and 340 at the foot.
    story: { id: 'story', w: 1080, h: 1920, safe: { top: 250, right: 84, bottom: 340, left: 84 } },
    // TikTok: caption and buttons take the bottom and the right edge, and the
    // top carries the platform tabs. Same 1080x1920 file size, different safe
    // area, which is why it is its own canvas.
    tiktok: { id: 'tiktok', w: 1080, h: 1920, safe: { top: 220, right: 150, bottom: 420, left: 84 } },
};

export const CANVAS_ORDER: AdCanvasId[] = ['feed', 'story', 'tiktok'];

export type PlatformId = 'facebook' | 'instagram' | 'tiktok';

// What each platform shows, and which picture it posts. Facebook and Instagram
// both take the feed picture; the story picture belongs to Instagram; TikTok has
// its own.
export const PLATFORMS: { id: PlatformId; nameKey: string; canvases: AdCanvasId[]; captionMax: number }[] = [
    { id: 'facebook', nameKey: 'ads.platform.facebook', canvases: ['feed'], captionMax: 63206 },
    { id: 'instagram', nameKey: 'ads.platform.instagram', canvases: ['feed', 'story'], captionMax: 2200 },
    { id: 'tiktok', nameKey: 'ads.platform.tiktok', canvases: ['tiktok'], captionMax: 2200 },
];

export const GOALS: { id: AdGoal; key: string }[] = [
    { id: 'offer', key: 'ads.goal.offer' },
    { id: 'new', key: 'ads.goal.new' },
    { id: 'points', key: 'ads.goal.points' },
    { id: 'back', key: 'ads.goal.back' },
];

export const VARIANTS = 4;

// The words a poster starts with, per goal and per source. The owner can change
// every one of them; these are only the first draft.
export function adDefaults(
    goal: AdGoal,
    source: { kind: AdSourceKind; title: string; detail: string; price?: number | null },
    shop: Shop,
    words: Record<string, string>,
): { headline: string; price: string; body: string } {
    const info = shopInfo(shop);
    const priceText =
        source.price !== null && source.price !== undefined ? fillWords(words['ads.money'], { value: egp(source.price) }) : '';
    if (goal === 'points') {
        return {
            headline: words['ads.def.pointsHead'],
            price: fillWords(words['ads.def.pointsPrice'], { value: shop.pointValueEgp }),
            body: fillWords(words['ads.def.pointsBody'], { per: shop.pointsPerEgp }),
        };
    }
    const body =
        source.detail.trim() ||
        (goal === 'new'
            ? words['ads.def.newItem']
            : goal === 'back'
              ? words['ads.def.backAgain']
              : goal === 'offer'
                ? words['ads.def.onOffer']
                : words['ads.def.inStock']);
    return { headline: source.title, price: priceText, body };
}

// The line at the top of the poster: what kind of ad this is, in one word.
export function goalKicker(goal: AdGoal, words: Record<string, string>): string {
    const found = GOALS.find((item) => item.id === goal);
    return found ? words[found.key] : '';
}

// The caption, with the shop's real details. A missing phone or area leaves the
// line shorter instead of leaving a hole in the sentence.
export function adCaption(
    goal: AdGoal,
    input: { headline: string; body: string },
    shop: Shop,
    words: Record<string, string>,
): string {
    const info = shopInfo(shop);
    const key = `ads.cap.${goal}`;
    const template = words[key] || words['ads.cap.offer'];
    const text = fillWords(template, {
        title: input.headline,
        body: input.body,
        shop: shop.name,
        area: info.address || shop.area,
        phone: info.phone,
        per: shop.pointsPerEgp,
        value: shop.pointValueEgp,
    })
        // A line that lost its value reads as a blank line in the post, so it is
        // dropped whole rather than left standing empty.
        .split('\n')
        .filter((line) => line.trim().length > 0 && !line.trim().endsWith(':'))
        .join('\n');
    const tags = words[`ads.tags.${goal}`] || '';
    return tags ? `${text}\n\n${tags}` : text;
}

export function downloadName(canvas: AdCanvasId, shopName: string): string {
    const slug = shopName
        .trim()
        .replace(/[\\/:*?"<>|]+/g, '')
        .replace(/\s+/g, '-')
        .slice(0, 40) || 'notqa';
    return `${slug}-${canvas}-${CANVASES[canvas].w}x${CANVASES[canvas].h}.png`;
}

// The items an ad can be made from: what is actually on the shelf.
export function adItems(items: Item[]): Item[] {
    return items.slice().sort((a, b) => a.name.localeCompare(b.name, 'ar'));
}
