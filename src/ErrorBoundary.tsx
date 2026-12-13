import React from 'react';
import { useLang } from './lib/lang';

// A deploy can land while a shop is open: the page is the new index.html, but the
// chunk a tab needs is gone from the old build, and the browser refuses to fetch
// it. Without this, the screen goes blank and the person behind the counter has
// no idea what happened.
//
// Two things here, and both are on purpose:
//   - one automatic reload, remembered in sessionStorage, so a broken cache does
//     not turn into a reload loop;
//   - a plain sentence and a button after that, with no technical detail on the
//     screen. The details go to the console, where a developer can find them.

const RELOAD_KEY = 'notqa.reload.after-deploy.v1';

function isChunkError(error: unknown): boolean {
    const text = error instanceof Error ? `${error.name} ${error.message}` : String(error || '');
    return /Failed to fetch dynamically imported module|Importing a module script failed|ChunkLoadError|error loading dynamically imported module/i.test(text);
}

function alreadyTried(): boolean {
    try {
        return window.sessionStorage.getItem(RELOAD_KEY) === '1';
    } catch {
        return true; // storage blocked: do not risk a loop
    }
}

function markTried(): void {
    try {
        window.sessionStorage.setItem(RELOAD_KEY, '1');
    } catch {
        // storage blocked: the button stays, the automatic reload does not repeat
    }
}

type State = { failed: boolean; chunk: boolean };

class Boundary extends React.Component<{ children: React.ReactNode; onReload: () => void; words: { chunkTitle: string; chunkBody: string; otherTitle: string; otherBody: string; reload: string } }, State> {
    state: State = { failed: false, chunk: false };

    static getDerivedStateFromError(error: unknown): State {
        return { failed: true, chunk: isChunkError(error) };
    }

    componentDidCatch(error: unknown): void {
        // The console keeps the detail; the screen does not.
        console.error('[notqa] screen failed:', error);
        if (isChunkError(error) && !alreadyTried()) {
            markTried();
            this.props.onReload();
        }
    }

    render(): React.ReactNode {
        if (!this.state.failed) return this.props.children;
        const { words, onReload } = this.props;
        return (
            <div className="nq-broken" role="alert">
                <p className="nq-broken-title">{this.state.chunk ? words.chunkTitle : words.otherTitle}</p>
                <p className="nq-broken-body">{this.state.chunk ? words.chunkBody : words.otherBody}</p>
                <button type="button" className="nq-btn is-small" onClick={onReload}>
                    {words.reload}
                </button>
            </div>
        );
    }
}

export function ScreenBoundary({ children }: { children: React.ReactNode }) {
    const { t } = useLang();
    const reload = () => {
        try {
            window.sessionStorage.removeItem(RELOAD_KEY);
        } catch {
            // storage blocked
        }
        window.location.reload();
    };
    return (
        <Boundary
            onReload={reload}
            words={{
                chunkTitle: t('errors.chunk.title', 'فيه تحديث جديد للبرنامج'),
                chunkBody: t('errors.chunk.body', 'البرنامج اتحدث وإنت شغال. اضغط الزرار وهيرجع زي ما هو، والبيانات محفوظة زي ما هي.'),
                otherTitle: t('errors.other.title', 'حصلت مشكلة في الشاشة دي'),
                otherBody: t('errors.other.body', 'مش عارفين نكمل الشاشة دي. اضغط الزرار، ولو المشكلة رجعت قولنا.'),
                reload: t('errors.reload', 'حدّث الصفحة'),
            }}
        >
            {children}
        </Boundary>
    );
}
