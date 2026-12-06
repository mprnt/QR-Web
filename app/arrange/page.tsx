'use client';

import { useRouter } from 'next/navigation';
import { homeHref, usePrintJob } from '@/context/PrintJobContext';
import { ProgressBar } from '@/components/ProgressBar';
import { SessionTimer } from '@/components/SessionTimer';
import { SortableList } from '@/components/arrange/SortableList';
import { IdCardPanel } from '@/components/arrange/IdCardPanel';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  getSourcePreview,
  getSourceThumbnails,
  listSources,
  removeSource,
  reorderSources,
  setSourceLayout,
  type SourceFile,
} from '@/lib/api/client';
import { formatBytes, pluralize } from '@/lib/format';
import { isIdCard, pagesToPrint } from '@/lib/sourceLayout';
import { LoadingScene } from '@/components/LoadingScene';

const IMAGE_TYPES = ['image/png', 'image/jpeg'];

function isPhoto(file: SourceFile): boolean {
  return IMAGE_TYPES.includes(file.fileType);
}

function GripIcon() {
  return (
    <svg className="h-5 w-5" viewBox="0 0 20 20" fill="currentColor" aria-hidden>
      <circle cx="7" cy="5" r="1.6" />
      <circle cx="13" cy="5" r="1.6" />
      <circle cx="7" cy="10" r="1.6" />
      <circle cx="13" cy="10" r="1.6" />
      <circle cx="7" cy="15" r="1.6" />
      <circle cx="13" cy="15" r="1.6" />
    </svg>
  );
}

export default function ArrangePage() {
  const router = useRouter();
  const { updateDocument, printJob, hydrated } = usePrintJob();
  const sessionId = printJob.backendSessionId;
  const [files, setFiles] = useState<SourceFile[] | null>(null);
  const [thumbnails, setThumbnails] = useState<Record<string, string>>({});
  const [sheet, setSheet] = useState<string | null>(null);
  const [sheetLoading, setSheetLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const sheetRequest = useRef(0);

  useEffect(() => {
    if (hydrated && !printJob.backendSessionId) {
      router.replace(homeHref(printJob.kioskId));
    }
  }, [hydrated, printJob.backendSessionId, printJob.kioskId, router]);

  useEffect(() => {
    router.prefetch('/preview');
  }, [router]);

  // The files, and a thumbnail of each. A file with no picture yet keeps its placeholder.
  useEffect(() => {
    if (!hydrated || !sessionId) return;
    listSources(sessionId)
      .then((list) => {
        setFiles(list);
        if (list.length === 0) router.replace('/upload');
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : 'Could not load your files.');
        setFiles([]);
      });
    getSourceThumbnails(sessionId)
      .then((list) => setThumbnails(Object.fromEntries(list.map((t) => [t.sourceId, t.thumbnail]))))
      .catch(() => {
        // Without pictures the list still works; each file keeps its name.
      });
  }, [hydrated, sessionId, router]);

  /** Keeps the saved document in step with the files, for the settings and review pages. */
  const syncDocument = (list: SourceFile[]) => {
    updateDocument({
      file: null,
      name: list.length === 1 ? list[0].filename : `${list.length} files`,
      pages: pagesToPrint(list) || 1,
      size: list.reduce((sum, f) => sum + f.sizeBytes, 0),
      documentId: `sources:${sessionId}`,
      processed: true,
    });
  };

  const apply = async (action: () => Promise<SourceFile[]>) => {
    if (!sessionId || busy) return;
    setBusy(true);
    setError(null);
    try {
      const list = await action();
      setFiles(list);
      syncDocument(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That did not work. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  // Saves are sent one after another, so the server always ends on the last order chosen.
  const saveQueue = useRef<Promise<void>>(Promise.resolve());
  const latestSave = useRef(0);

  // Drag to reorder: the new order shows at once, and is saved in the background.
  const reorder = (ids: string[]) => {
    if (!sessionId || !files) return;
    const byId = new Map(files.map((f) => [f.id, f]));
    setFiles(ids.map((id) => byId.get(id)!).filter(Boolean));
    setError(null);
    const session = sessionId;
    const mine = ++latestSave.current;
    saveQueue.current = saveQueue.current
      .then(() => reorderSources(session, ids))
      .then((list) => {
        // An older save finishing late must not undo a newer order on screen.
        if (mine !== latestSave.current) return;
        setFiles(list);
        syncDocument(list);
      })
      .catch(() => {
        if (mine !== latestSave.current) return;
        setError('The new order could not be saved. Please try again.');
        listSources(session).then(setFiles).catch(() => undefined);
      });
  };

  const removeFile = (file: SourceFile) => apply(() => removeSource(sessionId!, file.id));

  const idCardOn = files ? isIdCard(files) : false;
  const photos = files ? files.filter(isPhoto) : [];
  const front = files?.find((f) => f.idCardSide === 'front') ?? null;
  const back = files?.find((f) => f.idCardSide === 'back') ?? null;
  const totalPages = files ? pagesToPrint(files) : 0;

  const turnIdCard = (on: boolean) => {
    if (!sessionId || !files) return;
    if (on && photos.length === 2) {
      // A file named "front" or "back" is placed on that side; otherwise upload order decides.
      const rank = (name: string) => (/back/i.test(name) ? 1 : /front/i.test(name) ? -1 : 0);
      const [frontFile, backFile] = [...photos].sort((x, y) => rank(x.filename) - rank(y.filename));
      apply(() =>
        setSourceLayout(sessionId, { layout: 'id_card', frontId: frontFile.id, backId: backFile.id })
      );
    } else {
      apply(() => setSourceLayout(sessionId, { layout: 'standard' }));
    }
  };

  const swapSides = () => {
    if (!sessionId || !front || !back) return;
    apply(() => setSourceLayout(sessionId, { layout: 'id_card', frontId: back.id, backId: front.id }));
  };

  // The printed page as the server builds it, refreshed whenever the sides change.
  const layoutKey = useMemo(() => (files ?? []).map((f) => `${f.id}:${f.idCardSide ?? '-'}`).join('|'), [files]);
  useEffect(() => {
    if (!sessionId || !idCardOn) {
      setSheet(null);
      return;
    }
    const request = ++sheetRequest.current;
    setSheetLoading(true);
    getSourcePreview(sessionId)
      .then((preview) => {
        if (request !== sheetRequest.current) return;
        setSheet(preview.pages[0]?.thumbnail || null);
      })
      .catch(() => {
        if (request === sheetRequest.current) setSheet(null);
      })
      .finally(() => {
        if (request === sheetRequest.current) setSheetLoading(false);
      });
    // layoutKey stands for the files and their sides; the effect runs when either changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId, idCardOn, layoutKey]);

  const idCardBlocked = idCardOn && files !== null && files.length !== 2;
  const canContinue = !busy && !!files && files.length > 0 && !idCardBlocked;

  return (
    <div className="flex min-h-screen flex-col bg-surface">
      {/* Header */}
      <div className="sticky top-0 z-10 border-b border-border bg-surface/80 p-4 backdrop-blur-lg">
        <div className="mx-auto max-w-2xl">
          <div className="mb-3 flex items-center justify-between">
            <button
              onClick={() => router.push('/upload')}
              className="flex items-center gap-2 text-text-muted transition-colors hover:text-text"
            >
              <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
              </svg>
              Back
            </button>
            <SessionTimer />
          </div>
          <ProgressBar currentStep={2} totalSteps={5} />
          <div className="mt-3 text-center">
            <h1 className="text-2xl font-bold text-text">Arrange your print</h1>
            <p className="mt-0.5 text-sm text-text-muted">Drag to set the order, or print an ID card on one page</p>
          </div>
        </div>
      </div>

      <div className="flex-1 p-4 pb-36">
        <div className="mx-auto max-w-2xl space-y-5">
          {error && (
            <div role="alert" className="rounded-xl border border-danger/40 bg-danger/5 p-4 text-sm text-text">
              {error}
            </div>
          )}

          {files === null ? (
            <LoadingScene variant="stack" title="Getting your files" messages={['Fetching your documents…', 'Lining them up in order…']} />
          ) : (
            <>
              {/* ID card: offered when exactly two photos are here, shown once it is on */}
              {idCardOn && front && back && files.length === 2 && (
                <IdCardPanel
                  front={front}
                  back={back}
                  thumbnails={thumbnails}
                  sheet={sheet}
                  sheetLoading={sheetLoading}
                  busy={busy}
                  onSwap={swapSides}
                  onTurnOff={() => turnIdCard(false)}
                />
              )}

              {idCardOn && files.length !== 2 && (
                <div role="alert" className="flex items-start justify-between gap-3 rounded-2xl border border-danger/40 bg-danger/5 p-4">
                  <div>
                    <p className="font-semibold text-text">An ID card prints on its own</p>
                    <p className="text-sm text-text-muted">Remove the other files, or turn the ID card off to print them in order.</p>
                  </div>
                  <button
                    onClick={() => turnIdCard(false)}
                    disabled={busy}
                    className="flex-shrink-0 rounded-lg border border-border px-3 py-2 text-sm font-semibold text-text hover:bg-surface-secondary disabled:opacity-40"
                  >
                    Turn off
                  </button>
                </div>
              )}

              {!idCardOn && photos.length === 2 && (
                <div className="flex items-center justify-between gap-4 rounded-2xl border border-border bg-surface-secondary p-4">
                  <div>
                    <p className="font-semibold text-text">Two photos. Is this an ID card?</p>
                    <p className="text-sm text-text-muted">Print both sides on one page, at true card size.</p>
                  </div>
                  <button
                    onClick={() => turnIdCard(true)}
                    disabled={busy}
                    className="flex-shrink-0 rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold text-white shadow-md shadow-primary/20 transition-transform hover:bg-primary-dark active:scale-[0.97] disabled:opacity-40"
                  >
                    Print as ID card
                  </button>
                </div>
              )}

              {/* The order list, when the files print one after another */}
              {!idCardOn && (
                <>
                  <div className="flex items-baseline justify-between">
                    <h2 className="text-sm font-bold uppercase tracking-wider text-text-muted">Print order</h2>
                    <p className="text-sm text-text-muted">
                      {pluralize(files.length, 'file')} · {pluralize(totalPages, 'page')}
                    </p>
                  </div>

                  <SortableList
                    items={files}
                    onReorder={reorder}
                    renderItem={(file, index, handle, { dragging }) => (
                      <div
                        className={`flex items-center gap-3 rounded-2xl border bg-surface p-3 transition-shadow duration-200 ${
                          dragging ? 'border-primary shadow-2xl shadow-primary/20' : 'border-border shadow-sm'
                        }`}
                      >
                        <button
                          {...handle}
                          aria-label={`Move ${file.filename}. Drag, or use the up and down arrow keys.`}
                          className="flex h-11 w-9 flex-shrink-0 touch-none cursor-grab select-none items-center justify-center rounded-lg text-text-muted hover:bg-surface-secondary active:cursor-grabbing"
                        >
                          <GripIcon />
                        </button>

                        <div className="relative h-12 w-16 flex-shrink-0 overflow-hidden rounded-md border border-border bg-white">
                          {thumbnails[file.id] ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={thumbnails[file.id]} alt="" className="h-full w-full object-contain" />
                          ) : (
                            <div className="absolute inset-0 animate-pulse bg-surface-secondary" />
                          )}
                        </div>

                        <div className="min-w-0 flex-1">
                          <p className="truncate font-semibold text-text">
                            <span className="mr-1.5 text-text-muted">{index + 1}.</span>
                            {file.filename}
                          </p>
                          <p className="text-sm text-text-muted">
                            {pluralize(file.pageCount, 'page')} · {formatBytes(file.sizeBytes)}
                          </p>
                        </div>

                        <button
                          onClick={() => removeFile(file)}
                          disabled={busy}
                          aria-label={`Remove ${file.filename}`}
                          className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-lg text-text-muted transition-colors hover:bg-danger/10 hover:text-danger disabled:opacity-40"
                        >
                          <svg className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
                            <path strokeLinecap="round" d="M6 6l12 12M18 6L6 18" />
                          </svg>
                        </button>
                      </div>
                    )}
                  />

                  <button
                    onClick={() => router.push('/upload')}
                    disabled={busy}
                    className="w-full rounded-2xl border border-dashed border-border py-3 font-semibold text-text-muted transition-colors hover:border-primary hover:text-primary disabled:opacity-40"
                  >
                    + Add more files
                  </button>
                </>
              )}
            </>
          )}
        </div>
      </div>

      {/* Continue */}
      <div className="fixed inset-x-0 bottom-0 border-t border-border bg-surface/90 p-4 backdrop-blur">
        <div className="mx-auto max-w-2xl">
          <button
            onClick={() => router.push('/preview')}
            disabled={!canContinue}
            className="w-full rounded-xl bg-primary py-3.5 text-lg font-semibold text-white shadow-lg shadow-primary/20 transition-all hover:bg-primary-dark active:scale-[0.98] disabled:opacity-40"
          >
            {idCardOn ? 'Check the ID card' : 'Preview your print'}
          </button>
        </div>
      </div>
    </div>
  );
}
