/**
 * Runs while the app is open (mounted once, in the root layout):
 *
 * - the background queue (stock.ts, background.ts): the whole stock of tags and comments, French ↔
 *   English, with the one active translation source (providers.ts), unless I turned it off or
 *   paused it in Settings › Translation;
 * - the withdrawal of my proposals to friends that are no longer needed (accepted, stale, gone);
 * - the translation providers that depend on my account: my own Nextcloud's Ollama ("my server",
 *   myServer.ts) and a friend's own server for that friend's comments (ownerServer.ts).
 *
 * Its state ("N comments left") is read by the settings screen with `useBackgroundState`.
 */
import { MAX_AUTO_TR, cleanCommentTr, primaryLang, saveIdFor, type SaveRecord } from '@triangulair/data';
import { communityOfOwner, isCommunityMemberOwner, type Communities } from '@triangulair/sync';
import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react';

import { useMaybeData } from '../data/DataProvider';
import { useNextcloud } from '../nextcloud/state';
import { useStorage } from '../storage/StorageProvider';
import { useSync } from '../sync/SyncProvider';
import { useI18n } from '../i18n';
import { BackgroundTranslator, ItemError, type BackgroundState } from './background';
import { itemErrorOf, sourceFailure, undeterminedLang, unknownLanguageRoute } from './failures';
import { detectFrEn, detectLanguage } from './detect';
import { backgroundSettings, stockDeviceId, stockPaused } from './settings';
import { OwnerServerError, ownerServerProvider } from './ownerServer';
import { activeSource, chooseProvider, commentAuthorProvider, registerTranslationProvider, setMyServerStatus } from './providers';
import { asLabel, autoTrToPrune, buildStock, claimKey, claimValue, claimedElsewhere, failKey, failureValue, nextUtcDay, knownSource, newReadable, parseFailure, quotaReached, readKey, readValue, type CommunityMineInput, type FrEn, type SkippedItem, type StockItem } from './stock';
import { onVisibleChange, placeViews, visiblePlaces } from './visible';
import { conceptOf, labelLang, tagLabel } from '../tags/concepts';
import { autoAttachments, autoProposalEntry, proposalsToWithdraw } from './suggestions';
import { myServerProvider, myServerTarget, type MyServerTarget } from './myServer';

// ------------------------------------------------------------------ my server

let currentMyServer: MyServerTarget | null = null;
/** My own Nextcloud's Ollama (one instance: the settings screen tests and resets it). */
export const myServer = myServerProvider({ target: () => currentMyServer });

/** My server's address and credentials from my storage settings and the Nextcloud serving the app. */
export function useMyServerTarget(): MyServerTarget | null {
  const storage = useStorage();
  const nc = useNextcloud();
  const current = storage.state.current;
  const loggedIn = !!nc.config?.user;
  return useMemo(() => myServerTarget(current, { urls: nc.urls, loggedIn }), [current, nc.urls, loggedIn]);
}

// ------------------------------------------------------------------ settings changes and state

const settingsListeners = new Set<() => void>();
let settingsVersion = 0;
/** Call after changing a translation setting (the agent and the screens follow). */
export function translationSettingsChanged(): void {
  settingsVersion++;
  for (const l of settingsListeners) l();
}
export function useTranslationSettingsVersion(): number {
  return useSyncExternalStore(
    (l) => {
      settingsListeners.add(l);
      return () => settingsListeners.delete(l);
    },
    () => settingsVersion,
  );
}

let bgState: BackgroundState<StockItem> = { kind: 'off' };
/** The queue's counter (from my synced data: the same on all my devices). */
export interface StockProgress {
  done: number;
  total: number;
  /** Given up (« non traduisible »), and which. */
  impossible: number;
  skipped: readonly SkippedItem[];
}
let progress: StockProgress | null = null;
const stateListeners = new Set<() => void>();
function setBgState(s: BackgroundState<StockItem>): void {
  bgState = s;
  for (const l of stateListeners) l();
}
function setStockProgress(p: StockProgress | null): void {
  if (p?.done === progress?.done && p?.total === progress?.total && p?.impossible === progress?.impossible && p?.skipped.map((x) => x.key).join() === progress?.skipped.map((x) => x.key).join()) return;
  progress = p;
  for (const l of stateListeners) l();
}
const subscribe = (l: () => void) => {
  stateListeners.add(l);
  return () => stateListeners.delete(l);
};
export function useBackgroundState(): BackgroundState<StockItem> {
  return useSyncExternalStore(subscribe, () => bgState);
}
/** « 312 / 1,140 comments translated », « 3 impossible » (null: the queue is off). */
export function useStockProgress(): StockProgress | null {
  return useSyncExternalStore(subscribe, () => progress);
}

let forgetFailures: (() => void) | null = null;
/** « Try again »: forgets every failure record of the queue (all my devices try those items again). */
export function forgetStockFailures(): void {
  forgetFailures?.();
}

type Data = NonNullable<ReturnType<typeof useMaybeData>>;

/** What the queue has to do now (stock.ts), from my data, my community reviews and my document. */
function planStock(d: Data, communities: Communities | null, locale: string, device: string) {
  const repo = d.repo;
  const auto = d.store.tagLabelsAuto();
  const tags = repo.tags().map((t) => ({ id: t.id, name: t.name, ...(t.labels && { labels: t.labels }), auto: auto[t.id] ?? {}, deleted: t.deletedAt !== null }));
  const mine = mySaves(repo).map((s) => ({ placeId: s.placeId, comment: s.comment, commentLang: s.commentLang ?? null, commentTr: s.commentTr ?? null, commentTrAuto: s.commentTrAuto ?? null, updatedAt: s.updatedAt }));
  let community: CommunityMineInput[] = [];
  try {
    community = communities?.any() ? communities.myReviews().map((r) => ({ map: r.map, p: r.p, comment: r.comment, lang: r.lang, tr: r.tr, tra: r.tra, at: Date.parse(r.at) || 0 })) : [];
  } catch {
    community = [];
  }
  const others = repo.db
    .all<{ owner_id: string; place_id: string; comment: string; comment_lang: string | null; comment_tr: string | null; updated_at: number }>(
      `SELECT owner_id, place_id, comment, comment_lang, comment_tr, updated_at FROM saves WHERE owner_id <> ? AND deleted_at IS NULL AND comment <> '' ORDER BY updated_at DESC LIMIT 20000`,
      [repo.meId],
    )
    .map((r) => {
      let tr: Record<string, string> = {};
      try {
        tr = r.comment_tr ? cleanCommentTr(JSON.parse(r.comment_tr)) : {};
      } catch {
        tr = {};
      }
      return { placeId: r.place_id, author: r.owner_id, comment: r.comment, commentLang: r.comment_lang, commentTr: tr, updatedAt: r.updated_at };
    });
  return buildStock({
    tags,
    mine,
    community,
    others,
    reader: locale,
    synced: d.store.autoTr(),
    visible: visiblePlaces(),
    views: placeViews(),
    // A tag the built-in dictionary knows (Bar, Café, Pizza…) is already named in both languages.
    builtinLabel: (t, lang) => {
      const lt = { name: t.name, ...(t.labels && { labels: t.labels }) };
      return conceptOf(lt).startsWith('key:') ? null : tagLabel(lt, lang);
    },
    tagLang: (name) => {
      const l = labelLang(name);
      // Not surely French or English: translated into both (buildStock).
      return l === 'fr' || l === 'en' ? l : detectFrEn(name);
    },
    device,
    now: Date.now(),
  });
}

/**
 * My automatic translation of someone else's comment goes where the comment is, under the
 * comment's own access (spec: same access rule): to a friend, as an automatic proposal that their
 * app attaches to their comment (then published with it, under its visibility); in a community
 * map, as a `tr` operation of that map (read by exactly its readers). A public page's comment, or
 * a map I cannot write to: nowhere (my private copy only). Never anywhere the comment is not readable.
 */
export function shareWithComment(d: Data, communities: Communities | null, author: string, placeId: string, comment: string, lang: string, text: string): 'friend' | 'community' | null {
  if (author === 'public') return null;
  if (isCommunityMemberOwner(author)) {
    try {
      return communities?.translateReviewOf(author, placeId, comment, lang, text) ? 'community' : null;
    } catch {
      return null;
    }
  }
  if (communityOfOwner(author) || !d.repo.getPerson(author)) return null;
  const s = d.repo.getSave(saveIdFor(author, placeId));
  // Only the friend's own comment as I read it now.
  if (!s || s.comment !== comment) return null;
  const [k, v] = autoProposalEntry(author, placeId, lang, comment, text);
  try {
    d.mutate((st) => st.editTrSuggestions({ [k]: v }));
    return 'friend';
  } catch {
    return null;
  }
}

/** Languages the translation source found for originals of unknown language (item key → code), until saved. */
const detectedLangs = new Map<string, string>();
/** The same by text (hash → code), for this session: the second version of a text is not detected again. */
const detectedByHash = new Map<string, string>();

/** Keeps one translation beside its original (never in place of it), and drops the claim. */
function saveStockItem(d: Data, communities: Communities | null, item: StockItem, text: string, device: string, found: string | null = null): void {
  const release = { [claimKey(item)]: null };
  try {
    if (item.kind === 'other') {
      // My copy, for my devices only, until the comment carries the translation itself.
      d.mutate((st) => st.editAutoTr({ ...release, [readKey(item.hash, item.target)]: readValue(text, item.source ?? found, Date.now()) }));
      // Then it goes where the comment is, under the comment's own access (spec: same access rule):
      // to a friend, as an automatic proposal their app attaches to their comment; in a community
      // map, as a `tr` operation of that map. Never anywhere the comment is not readable.
      if (item.author && item.placeId) shareWithComment(d, communities, item.author, item.placeId, item.text, item.target, text);
      const prune = autoTrToPrune(d.store.autoTr(), Date.now(), MAX_AUTO_TR - 500);
      if (prune.length) d.mutate((st) => st.editAutoTr(Object.fromEntries(prune.map((k) => [k, null]))));
      return;
    }
    if (item.kind === 'mine') {
      const cur = d.repo.getMySaveForPlace(item.placeId!);
      // The comment changed while it was being translated: dropped (it comes back with the new text).
      if (cur && cur.comment === item.text) {
        const have = Object.keys(cur.commentTr ?? {}).find((k) => primaryLang(k) === item.target);
        // A version I wrote myself is never replaced.
        if (!have || cur.commentTrAuto?.[have] !== undefined) {
          const lang = have ?? item.target;
          // Another language detected (here or by the source): its code is kept with the original.
          const origLang = item.other && item.detected && !cur.commentLang ? (item.source ?? found) : null;
          // Found by the source to be in the target language itself: no version, only its language.
          if (origLang && primaryLang(origLang) === item.target) {
            d.mutate((st) => st.updateSave(item.placeId!, { commentLang: origLang }));
            return;
          }
          d.mutate((st) => st.updateSave(item.placeId!, { commentTr: { [lang]: text.slice(0, 5000) }, commentTrAuto: { [lang]: item.hash }, ...(origLang && { commentLang: origLang }) }));
        }
      }
    } else if (item.kind === 'community') {
      communities?.translateReview(item.map!, item.p!, item.text, item.target, text, true, item.other && item.detected ? (item.source ?? found) : null);
    } else if (item.kind === 'tag') {
      const t = d.repo.tags().find((x) => x.id === item.tagId);
      const auto = d.store.tagLabelsAuto()[item.tagId!] ?? {};
      const label = asLabel(text, item.text);
      // Still missing, or still filled automatically (never over a label I set).
      if (t && label && (!t.labels?.[item.target] || auto[item.target])) {
        const labels: Record<string, string> = { [item.target]: label };
        if (item.sourceLabel && !t.labels?.[item.sourceLabel.lang]) labels[item.sourceLabel.lang] = item.sourceLabel.text;
        d.mutate((st) => st.updateTag(item.tagId!, { labels, labelsAuto: { [item.target]: item.hash } }));
      }
    }
  } finally {
    try {
      if (d.store.autoTrEntry(claimKey(item)) !== null) d.mutate((st) => st.editAutoTr(release));
    } catch {
      // nothing to release
    }
  }
  void device;
}

const online = () => typeof navigator === 'undefined' || (navigator as { onLine?: boolean }).onLine !== false;

/** My live saves with a comment. */
function mySaves(repo: NonNullable<ReturnType<typeof useMaybeData>>['repo']): SaveRecord[] {
  const ids = repo.db.all<{ id: string }>(`SELECT id FROM saves WHERE owner_id = ? AND deleted_at IS NULL AND comment <> '' ORDER BY updated_at DESC`, [repo.meId]);
  return ids.map((r) => repo.getSave(r.id)).filter((s): s is SaveRecord => !!s);
}

/** The others' items of the last look (`newReadable`). */
let seenReadable: Set<string> | null = null;

export function TranslationAgent() {
  const data = useMaybeData();
  const { locale } = useI18n();
  const settings = useTranslationSettingsVersion();
  const dataRef = useRef(data);
  dataRef.current = data;
  const worker = useRef<BackgroundTranslator<StockItem> | null>(null);
  const ready = !!data;
  const sync = useSync();
  const syncRef = useRef(sync);
  syncRef.current = sync;
  const me = data?.repo.meId;

  // My own Nextcloud's Ollama: after the on-device translator (10), before my browser's Ollama (20).
  const target = useMyServerTarget();
  useEffect(() => {
    currentMyServer = target;
    myServer.reset();
    if (!target) return;
    const off = registerTranslationProvider(myServer, 15);
    // Comments already on screen look again.
    translationSettingsChanged();
    return () => {
      off();
      currentMyServer = null;
    };
  }, [target]);

  // A friend's own server (Nextcloud app), for the comments that friend wrote: after my own translators.
  useEffect(() => {
    if (!me) return;
    return registerTranslationProvider(commentAuthorProvider(ownerServerProvider({ me, shareOf: (o) => syncRef.current.controller()?.friendTranslate(o) ?? null })), 30);
  }, [me]);

  // My server's state for the choice of the one active source.
  useEffect(() => setMyServerStatus(() => (currentMyServer ? myServer.status() : 'none')), []);

  // The background queue: the whole stock, French ↔ English (stock.ts).
  useEffect(() => {
    const s = backgroundSettings();
    if (!ready || !s.on) {
      setBgState({ kind: 'off' });
      setStockProgress(null);
      return;
    }
    const device = stockDeviceId();
    let quotaUntil = 0;
    // Whether the active source can translate now (checked once a minute, before any claim is written).
    let usable = false;
    let checkedAt = 0;
    const check = () => {
      if (Date.now() - checkedAt < 60_000) return;
      checkedAt = Date.now();
      void (async () => {
        await myServer.refresh().catch(() => undefined);
        const fr = await chooseProvider({ text: 'Bonjour', source: 'fr', target: 'en', author: null });
        const en = fr ?? (await chooseProvider({ text: 'Hello', source: 'en', target: 'fr', author: null }));
        const was = usable;
        usable = !!en;
        if (usable && !was) worker.current?.nudge();
      })();
    };
    const plan = () => {
      const d = dataRef.current;
      if (!d) return null;
      const stock = planStock(d, syncRef.current.controller()?.communityService() ?? null, locale, device);
      setStockProgress({ done: stock.done, total: stock.total, impossible: stock.impossible, skipped: stock.skipped });
      return stock;
    };
    // The source's own test, before a failure that may be the source's counts against an item (at most every 10 min).
    let worksAt = 0;
    const sourceWorks = async () => {
      if (Date.now() - worksAt < 10 * 60_000) return true;
      const req = { text: 'Bonjour tout le monde', source: 'fr', target: 'en', author: null };
      const p = await chooseProvider(req);
      if (!p) return false;
      const ok = !!(await p.translate(req).catch(() => '')).trim();
      if (ok) worksAt = Date.now();
      return ok;
    };
    const w = new BackgroundTranslator<StockItem>({
      // The counter is planned even without a source (the same on all my devices); the items only with one.
      pending: () => {
        const stock = plan();
        return activeSource() ? (stock?.items ?? []) : [];
      },
      blocked: () => {
        if (stockPaused()) return { reason: 'user' };
        if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return { reason: 'hidden' };
        check();
        if (!usable) return { reason: 'none' };
        const now = Date.now();
        if (quotaUntil > now) return { reason: 'quota', until: quotaUntil };
        if (activeSource() === 'my-server' && quotaReached(myServer.quota())) {
          quotaUntil = nextUtcDay(now);
          return { reason: 'quota', until: quotaUntil };
        }
        return null;
      },
      claim: (item) => {
        const d = dataRef.current;
        if (!d) return false;
        const now = Date.now();
        if (claimedElsewhere(d.store.autoTrEntry(claimKey(item)), device, now)) return false;
        try {
          d.mutate((st) => st.editAutoTr({ [claimKey(item)]: claimValue(device, now) }));
        } catch {
          // My document is full: translated without a claim.
        }
        return true;
      },
      release: (item) => {
        try {
          dataRef.current?.mutate((st) => st.editAutoTr({ [claimKey(item)]: null }));
        } catch {
          // nothing to release
        }
      },
      failureOf: (item) => parseFailure(dataRef.current?.store.autoTrEntry(failKey(item))),
      recordFailure: (item, f) => {
        // In my document: every device of mine waits, and counts it the same way.
        dataRef.current?.mutate((st) => st.editAutoTr({ [failKey(item)]: f ? failureValue(f) : null }));
      },
      keyOf: (item) => item.key,
      isGlobal: sourceFailure,
      sourceWorks,
      translate: async (item, signal) => {
        await myServer.refresh().catch(() => undefined);
        // Longer than my server takes: never sent (it would refuse it every time).
        const max = activeSource() === 'my-server' ? myServer.maxChars() : null;
        if (max !== null && item.text.length > max) throw new ItemError('tooLong', true);
        // Another language the device could not name (or a mixed text): the browser's detector,
        // else the source detects it ('') and tells its code, kept with the original.
        const source = knownSource(item, (k) => dataRef.current?.store.autoTrEntry(k), detectedByHash) ?? (await detectLanguage(item.text)) ?? '';
        if (source && !item.source) detectedLangs.set(item.key, source);
        // Already in the target language (a tag name of uncertain language, a text the source placed): kept as it is.
        if (source && primaryLang(source) === item.target) return item.text;
        let undetermined = false;
        const onDetected = (l: string) => {
          if (undeterminedLang(l)) {
            undetermined = true;
            return;
          }
          detectedLangs.set(item.key, l);
          detectedByHash.set(item.hash, l);
        };
        const req = { text: item.text, source, target: item.target, author: item.author, signal, onDetected };
        if (!source) {
          // Unknown here: the active source detects it; without a working one, the queue waits; one
          // that cannot detect (the browser's translator): « non traduisible : langue inconnue ».
          const route = unknownLanguageRoute(activeSource(), usable);
          if (route instanceof ItemError) throw route;
          if (route === 'wait') throw new Error('no translator');
        }
        const provider = await chooseProvider(req);
        if (!provider) {
          // The browser's translator works for French and English but takes nothing for this one: its
          // language (it needs one to start with). Any other source declines only as a whole (paused,
          // its limit, not ready): the queue waits.
          if (usable && activeSource() === 'on-device') throw new ItemError(source ? 'unsupportedLang' : 'unknownLang', !source, false);
          throw new Error('no translator');
        }
        try {
          const out = (await provider.translate(req)).trim();
          // The source says it cannot tell the language: « non traduisible : langue inconnue ».
          if (undetermined) throw new ItemError('unknownLang', true);
          return out;
        } catch (e) {
          if (e instanceof ItemError) throw e;
          if (e instanceof OwnerServerError && e.problem === 'limit') quotaUntil = nextUtcDay(Date.now());
          throw itemErrorOf(e, source) ?? e;
        }
      },
      save: (item, text) => {
        const d = dataRef.current;
        if (!d || !text) return;
        const found = detectedLangs.get(item.key) ?? null;
        detectedLangs.delete(item.key);
        saveStockItem(d, syncRef.current.controller()?.communityService() ?? null, item, text, device, found);
      },
      online,
      onState: (st) => setBgState(st),
      pauseMs: 1_500,
      batchSize: 10,
      batchPauseMs: 20_000,
      idleMs: 60_000,
    });
    worker.current = w;
    forgetFailures = () => {
      const d = dataRef.current;
      if (!d) return;
      const keys = Object.keys(d.store.autoTr()).filter((k) => k.startsWith('f\n'));
      if (keys.length) d.mutate((st) => st.editAutoTr(Object.fromEntries(keys.map((k) => [k, null]))));
    };
    w.start();
    seenReadable = null;
    const offVisible = onVisibleChange(() => w.nudge());
    return () => {
      offVisible();
      w.stop();
      worker.current = null;
      forgetFailures = null;
    };
  }, [ready, settings, locale]);

  // A comment edited, or back online: look again. Comments by others that just became readable (a
  // friend's places after a storage change, a sync) enter the queue at once, places on screen
  // first (the pause between two comments is cut short; the quota and a failing source still wait).
  const version = data?.version;
  const repo = data?.repo;
  useEffect(() => {
    const w = worker.current;
    if (!w) return;
    const t = setTimeout(() => {
      const d = dataRef.current;
      let urgent = false;
      if (d && activeSource()) {
        try {
          const stock = planStock(d, syncRef.current.controller()?.communityService() ?? null, locale, stockDeviceId());
          const n = newReadable(seenReadable, stock.items);
          urgent = n.fresh && seenReadable !== null;
          seenReadable = n.keys;
        } catch {
          // planned again at the next step
        }
      }
      w.nudge(urgent);
    }, 500);
    return () => clearTimeout(t);
  }, [version, repo]); // eslint-disable-line react-hooks/exhaustive-deps

  // Friends' automatic translations of my comments: attached on their own, beside the original
  // (never over a version of mine), so they go with my comment under its own visibility.
  useEffect(() => {
    if (!data) return;
    const ctl = syncRef.current.controller();
    if (!ctl) return;
    let todo: ReturnType<typeof autoAttachments> = [];
    try {
      todo = autoAttachments(ctl.trSuggestions(), (place) => data.repo.getMySaveForPlace(place));
    } catch {
      return;
    }
    for (const a of todo) {
      try {
        data.mutate((st) => st.updateSave(a.place, { commentTr: { [a.lang]: a.text }, commentTrAuto: { [a.lang]: a.src } }));
      } catch {
        // Gone in between, or full: skipped.
      }
    }
  }, [data?.version]); // eslint-disable-line react-hooks/exhaustive-deps

  // My proposals that are no longer needed.
  useEffect(() => {
    if (!data) return;
    let entries: Record<string, string>;
    try {
      entries = data.store.trSuggestions();
    } catch {
      return;
    }
    if (!Object.keys(entries).length) return;
    const gone = proposalsToWithdraw(entries, (friend, place) => {
      if (!data.repo.getPerson(friend)) return null;
      const s = data.repo.getSave(saveIdFor(friend, place));
      return s ? { comment: s.commentVisibility !== 'private' ? s.comment : '', commentTr: s.commentTr ?? null } : undefined;
    });
    if (gone.length) data.mutate((st) => st.editTrSuggestions(Object.fromEntries(gone.map((k) => [k, null]))));
  }, [data?.version]); // eslint-disable-line react-hooks/exhaustive-deps

  return null;
}
