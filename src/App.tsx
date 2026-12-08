import { ChangeEvent, FormEvent, useEffect, useRef, useState } from "react";
import { createWorker } from "tesseract.js";
import Admin from "./AdminSecure";
import TermsOfUse from "./TermsOfUse";
import { buildOcrImages } from "./imageVariants";
import {
  buildDetectedItems,
  buildRemoteItems,
  mergeDetectedIntoRows,
  mergeOcrPasses,
  type DetectedItem,
  type OcrPassLine,
} from "./textDetection";

type Status = "idle" | "processing" | "complete";
type OcrStatus = "idle" | "scanning" | "complete" | "error";
// `location` is a hint from the Retype detection service about where the text sits.
type TextChange = { id: number; from: string; to: string; location?: string };
type DetectionSource = "device" | "retype";

const MAX_FILE_SIZE = 8 * 1024 * 1024;
// The editing server accepts at most this many completed changes per submission.
const MAX_SUBMITTED_CHANGES = 12;
const MAX_TEXT_ROWS = 100;
// Retype detection reads the image with AI and can take a while.
const REMOTE_DETECTION_TIMEOUT = 120_000;
const SUPPORTED_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];

function UploadIcon() {
  return (
    <svg
      aria-hidden="true"
      className="size-6"
      fill="none"
      viewBox="0 0 24 24"
      stroke="currentColor"
      strokeWidth="1.8"
    >
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M12 16V4m0 0L7.5 8.5M12 4l4.5 4.5M5 14.5v3A2.5 2.5 0 007.5 20h9a2.5 2.5 0 002.5-2.5v-3"
      />
    </svg>
  );
}

function CameraIcon() {
  return (
    <svg
      aria-hidden="true"
      className="size-5"
      fill="none"
      viewBox="0 0 24 24"
      stroke="currentColor"
      strokeWidth="1.8"
    >
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M3.5 8.5A1.5 1.5 0 015 7h2.1l1.25-2h7.3l1.25 2H19a1.5 1.5 0 011.5 1.5v9A1.5 1.5 0 0119 19H5a1.5 1.5 0 01-1.5-1.5v-9z"
      />
      <circle cx="12" cy="13" r="3.25" />
    </svg>
  );
}

function App() {
  const [adminMode, setAdminMode] = useState(window.location.hash === "#admin");
  const [inviteCode, setInviteCode] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState("");
  const [textChanges, setTextChanges] = useState<TextChange[]>([{ id: 1, from: "", to: "" }]);
  const [resultDataUrl, setResultDataUrl] = useState("");
  const [detectedTexts, setDetectedTexts] = useState<string[]>([]);
  const [ocrStatus, setOcrStatus] = useState<OcrStatus>("idle");
  const [ocrProgress, setOcrProgress] = useState(0);
  const [detectionSource, setDetectionSource] = useState<DetectionSource>("device");
  const [status, setStatus] = useState<Status>("idle");
  const [error, setError] = useState("");
  const [actionMessage, setActionMessage] = useState("");
  const [termsOpen, setTermsOpen] = useState(false);
  const uploadInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const nextChangeIdRef = useRef(2);
  const ocrRunRef = useRef(0);
  const ocrWorkerRef = useRef<Awaited<ReturnType<typeof createWorker>> | null>(null);
  const remoteDetectionRef = useRef<AbortController | null>(null);
  const detectedItemsRef = useRef<DetectedItem[]>([]);
  const detectionSourceRef = useRef<DetectionSource>("device");
  // The last file and invite code sent to Retype detection, so a failure is not repeated.
  const remoteAttemptRef = useRef<{ file: File; code: string } | null>(null);

  useEffect(() => {
    const handleHashChange = () => setAdminMode(window.location.hash === "#admin");
    window.addEventListener("hashchange", handleHashChange);
    return () => {
      window.removeEventListener("hashchange", handleHashChange);
      ocrRunRef.current++;
      remoteDetectionRef.current?.abort();
      void ocrWorkerRef.current?.terminate();
    };
  }, []);

  /** Shows a finished scan and selects everything it found. */
  function applyDetectedItems(items: DetectedItem[], source: DetectionSource) {
    const previous = detectedItemsRef.current.map((item) => item.text);
    detectedItemsRef.current = items;
    detectionSourceRef.current = source;
    setDetectionSource(source);
    setDetectedTexts(items.map((item) => item.text));
    if (items.length) {
      setTextChanges((current) =>
        mergeDetectedIntoRows(current, previous, items, (item) => ({
          id: nextChangeIdRef.current++,
          from: item.text,
          to: "",
          location: item.location,
        })),
      );
    }
    setOcrStatus(items.length ? "complete" : "error");
    setOcrProgress(100);
  }

  /** Asks the Retype service for every word and number; null when it is unavailable. */
  async function detectWithRetype(selected: File, code: string, runId: number) {
    remoteAttemptRef.current = { file: selected, code };
    const controller = new AbortController();
    remoteDetectionRef.current = controller;
    const timeout = window.setTimeout(() => controller.abort(), REMOTE_DETECTION_TIMEOUT);
    // The service reports no progress, so the bar creeps forward while it works.
    const ticker = window.setInterval(() => {
      if (runId === ocrRunRef.current) {
        setOcrProgress((current) => Math.min(90, current + Math.max(1, Math.round((90 - current) / 12))));
      }
    }, 1000);

    try {
      const formData = new FormData();
      formData.append("inviteCode", code);
      formData.append("image", selected);
      const response = await fetch("/api/detect-text.php", {
        method: "POST",
        body: formData,
        credentials: "same-origin",
        signal: controller.signal,
      });
      if (!response.ok) return null;
      const items = buildRemoteItems(await response.json().catch(() => null));
      return items.length ? items : null;
    } catch {
      return null;
    } finally {
      window.clearTimeout(timeout);
      window.clearInterval(ticker);
      if (remoteDetectionRef.current === controller) remoteDetectionRef.current = null;
    }
  }

  async function detectText(selected: File, code = inviteCode.trim()) {
    const runId = ++ocrRunRef.current;
    remoteDetectionRef.current?.abort();
    const previousWorker = ocrWorkerRef.current;
    ocrWorkerRef.current = null;
    if (previousWorker) {
      await previousWorker.terminate().catch(() => undefined);
    }
    if (runId !== ocrRunRef.current) return;

    setDetectedTexts([]);
    setOcrStatus("scanning");
    setOcrProgress(0);

    // With an invite code the Retype service reads the image; scanning on this
    // device is the fallback when there is no code or the service is unavailable.
    if (code) {
      const remoteItems = await detectWithRetype(selected, code, runId);
      if (runId !== ocrRunRef.current) return;
      if (remoteItems) {
        applyDetectedItems(remoteItems, "retype");
        return;
      }
      setOcrProgress(0);
    }

    try {
      // Several versions of the picture are read so coloured, pale and small text is found too.
      const images: Array<File | HTMLCanvasElement> = await buildOcrImages(selected).catch(() => [
        selected,
      ]);
      if (runId !== ocrRunRef.current) return;

      let passIndex = 0;
      const worker = await createWorker("eng", undefined, {
        logger(message) {
          if (runId === ocrRunRef.current && message.status === "recognizing text") {
            setOcrProgress(Math.round(((passIndex + message.progress) / images.length) * 100));
          }
        },
      });
      if (runId !== ocrRunRef.current) {
        await worker.terminate();
        return;
      }

      ocrWorkerRef.current = worker;
      const passes: OcrPassLine[][] = [];
      for (passIndex = 0; passIndex < images.length; passIndex++) {
        const result = await worker.recognize(
          images[passIndex],
          { rotateAuto: true },
          { blocks: true },
        );
        if (runId !== ocrRunRef.current) return;
        passes.push(
          result.data.blocks?.flatMap((block) =>
            block.paragraphs.flatMap((paragraph) =>
              paragraph.lines.map((line) => ({
                text: line.text,
                confidence: line.confidence,
                bbox: line.bbox,
              })),
            ),
          ) ?? [],
        );
      }
      const lines = mergeOcrPasses(passes);
      const uniqueLines = buildDetectedItems(lines);

      if (runId === ocrRunRef.current) {
        applyDetectedItems(
          uniqueLines.map((text) => ({ text })),
          "device",
        );
      }
    } catch {
      if (runId === ocrRunRef.current) {
        setOcrStatus("error");
      }
    } finally {
      const worker = ocrWorkerRef.current;
      if (worker && runId === ocrRunRef.current) {
        ocrWorkerRef.current = null;
        await worker.terminate().catch(() => undefined);
      }
    }
  }

  /** A code entered after the document was added upgrades the scan to Retype detection. */
  function rescanWithInviteCode() {
    const code = inviteCode.trim();
    const attempt = remoteAttemptRef.current;
    if (!file || !code || status !== "idle" || ocrStatus === "scanning") return;
    if (detectionSourceRef.current === "retype" && attempt?.file === file) return;
    if (attempt?.file === file && attempt.code === code) return;
    void detectText(file, code);
  }

  function emptyTextChange(): TextChange {
    const change = { id: nextChangeIdRef.current, from: "", to: "" };
    nextChangeIdRef.current++;
    return change;
  }

  function toggleDetectedText(text: string) {
    const isSelected = textChanges.some((change) => change.from === text);
    if (!isSelected && textChanges.length >= MAX_TEXT_ROWS) {
      setError(`You can select up to ${MAX_TEXT_ROWS} items in one document.`);
      return;
    }
    setError("");

    setTextChanges((current) => {
      const existing = current.find((change) => change.from === text);
      if (existing) {
        const remaining = current.filter((change) => change.id !== existing.id);
        return remaining.length ? remaining : [emptyTextChange()];
      }

      const next: TextChange = {
        id: nextChangeIdRef.current++,
        from: text,
        to: "",
        location: detectedItemsRef.current.find((item) => item.text === text)?.location,
      };
      const onlyBlank = current.length === 1 && !current[0].from.trim() && !current[0].to.trim();
      return onlyBlank ? [next] : [...current, next];
    });
  }

  function selectAllDetectedText() {
    setTextChanges((current) => {
      const existingByText = new Map(
        current.filter((change) => change.from.trim()).map((change) => [change.from, change]),
      );
      return detectedTexts.map(
        (text) =>
          existingByText.get(text) ?? {
            id: nextChangeIdRef.current++,
            from: text,
            to: "",
            location: detectedItemsRef.current.find((item) => item.text === text)?.location,
          },
      );
    });
    setError("");
  }

  function updateTextChange(id: number, field: "from" | "to", value: string) {
    setTextChanges((current) =>
      current.map((change) =>
        change.id === id
          ? // A hand-edited original no longer matches where the detected text sits.
            { ...change, [field]: value, location: field === "from" ? undefined : change.location }
          : change,
      ),
    );
    setError("");
  }

  function removeTextChange(id: number) {
    setTextChanges((current) => {
      const remaining = current.filter((change) => change.id !== id);
      return remaining.length ? remaining : [emptyTextChange()];
    });
    setError("");
  }

  function selectFile(event: ChangeEvent<HTMLInputElement>) {
    const selected = event.target.files?.[0];
    if (!selected) return;

    if (!SUPPORTED_IMAGE_TYPES.includes(selected.type)) {
      event.target.value = "";
      setError("Retype accepts JPG, PNG, or WebP images. PDF is not supported.");
      return;
    }

    if (selected.size > MAX_FILE_SIZE) {
      event.target.value = "";
      setError("Choose an image that is 8 MiB or smaller.");
      return;
    }

    if (previewUrl) URL.revokeObjectURL(previewUrl);
    detectedItemsRef.current = [];
    setFile(selected);
    setPreviewUrl(URL.createObjectURL(selected));
    setTextChanges([emptyTextChange()]);
    setResultDataUrl("");
    setStatus("idle");
    setError("");
    void detectText(selected);
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();

    const changes = textChanges
      .filter((change) => change.from.trim() && change.to.trim())
      .map((change) => ({
        from: change.from.trim(),
        to: change.to.trim(),
        ...(change.location ? { location: change.location } : {}),
      }));

    if (!inviteCode.trim() || !file || changes.length === 0) {
      setError(
        !inviteCode.trim()
          ? "Enter your invite code to continue."
          : !file
            ? "Add a photo or scan of your document."
            : "Complete at least one original and replacement text pair.",
      );
      return;
    }
    if (changes.length > MAX_SUBMITTED_CHANGES) {
      setError(
        `You can submit up to ${MAX_SUBMITTED_CHANGES} completed text changes at a time. Clear some replacements and submit the rest afterwards.`,
      );
      return;
    }

    setError("");
    setActionMessage("");
    setStatus("processing");
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 180_000);

    try {
      const formData = new FormData();
      formData.append("inviteCode", inviteCode.trim());
      formData.append("image", file);
      formData.append("changes", JSON.stringify(changes));

      const response = await fetch("/api/edit-text.php", {
        method: "POST",
        body: formData,
        credentials: "same-origin",
        signal: controller.signal,
      });
      const data = (await response.json().catch(() => null)) as {
        image?: string;
        error?: string;
      } | null;

      // A reply that is not from the editing server means this address does not run it.
      if (!data) {
        throw new Error(
          "The editing server is not available at this web address. Open the app on the website where it is installed and try again.",
        );
      }
      if (!response.ok) {
        throw new Error(data.error || "The edit could not be completed. Please try again.");
      }
      if (!data.image?.startsWith("data:image/")) {
        throw new Error("Retype returned an invalid image.");
      }

      setResultDataUrl(data.image);
      setStatus("complete");
    } catch (submitError) {
      setStatus("idle");
      setError(
        submitError instanceof DOMException && submitError.name === "AbortError"
          ? "The edit timed out after 180 seconds. Your request was not retried."
          : submitError instanceof Error
            ? submitError instanceof TypeError
              ? "The connection to the editing server was interrupted. Your request was not retried."
              : submitError.message
            : "The edit could not be completed.",
      );
    } finally {
      window.clearTimeout(timeout);
    }
  }

  function resetFile() {
    ocrRunRef.current++;
    void ocrWorkerRef.current?.terminate();
    ocrWorkerRef.current = null;
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    remoteDetectionRef.current?.abort();
    detectedItemsRef.current = [];
    setFile(null);
    setPreviewUrl("");
    setTextChanges([emptyTextChange()]);
    setDetectedTexts([]);
    setOcrStatus("idle");
    setOcrProgress(0);
    setResultDataUrl("");
    setStatus("idle");
    if (uploadInputRef.current) uploadInputRef.current.value = "";
    if (cameraInputRef.current) cameraInputRef.current.value = "";
  }

  async function continueEditingResult() {
    if (!resultDataUrl) return;

    try {
      const resultBlob = await fetch(resultDataUrl).then((response) => response.blob());
      const extension =
        resultBlob.type === "image/webp"
          ? "webp"
          : resultBlob.type === "image/jpeg"
            ? "jpg"
            : "png";
      const resultFile = new File([resultBlob], `edited-document.${extension}`, {
        type: resultBlob.type || "image/png",
      });

      if (previewUrl) URL.revokeObjectURL(previewUrl);
      detectedItemsRef.current = [];
      setFile(resultFile);
      setPreviewUrl(URL.createObjectURL(resultFile));
      setTextChanges([emptyTextChange()]);
      setDetectedTexts([]);
      setOcrStatus("idle");
      setOcrProgress(0);
      setResultDataUrl("");
      setStatus("idle");
      setError("");
      setActionMessage("");
      void detectText(resultFile);
    } catch {
      setActionMessage("This result could not be prepared for another edit.");
    }
  }

  async function shareResult() {
    if (!file || !resultDataUrl) return;

    try {
      const resultBlob = await fetch(resultDataUrl).then((response) => response.blob());
      const resultFile = new File([resultBlob], "edited-document.png", {
        type: resultBlob.type || "image/png",
      });

      if (navigator.share) {
        const shareData: ShareData = {
          title: "My edited document",
          text: "Here is my edited document from Paperwork.",
        };

        if (!navigator.canShare || navigator.canShare({ files: [resultFile] })) {
          shareData.files = [resultFile];
        }

        await navigator.share(shareData);
        setActionMessage("Result shared successfully.");
      } else {
        await navigator.clipboard.writeText(window.location.href);
        setActionMessage("Page link copied to your clipboard.");
      }
    } catch (shareError) {
      if (shareError instanceof DOMException && shareError.name === "AbortError") return;
      setActionMessage("Sharing is not available on this device.");
    }
  }

  function downloadResult() {
    if (!resultDataUrl) return;

    const link = document.createElement("a");
    const mimeType = resultDataUrl.slice(5, resultDataUrl.indexOf(";"));
    const extension =
      mimeType === "image/webp" ? "webp" : mimeType === "image/jpeg" ? "jpg" : "png";
    link.href = resultDataUrl;
    link.download = `edited-document.${extension}`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setActionMessage("Download started.");
  }

  if (adminMode) return <Admin />;

  return (
    <main className="min-h-screen bg-[#f3f1ec] px-4 py-5 text-[#18302b] sm:px-6 sm:py-8">
      <div className="mx-auto flex min-h-[calc(100vh-2.5rem)] max-w-[1120px] flex-col overflow-hidden rounded-[28px] border border-black/5 bg-[#fbfaf7] shadow-[0_24px_80px_rgba(28,45,39,0.12)] sm:min-h-[calc(100vh-4rem)] sm:rounded-[36px]">
        <header className="flex items-center justify-between border-b border-[#18302b]/10 px-6 py-5 sm:px-10">
          <a className="flex items-center gap-3" href="#" aria-label="Paperwork home">
            <span className="grid size-9 place-items-center rounded-xl bg-[#d8ff5f]">
              <span aria-hidden="true" className="text-lg font-bold leading-none">
                P
              </span>
            </span>
            <span className="text-[15px] font-bold tracking-[-0.02em]">paperwork</span>
          </a>
          <div className="flex items-center gap-4 sm:gap-7">
            <button
              className="text-xs font-bold text-[#18302b] underline decoration-[#b3d93d] decoration-2 underline-offset-4 transition hover:decoration-[#18302b] sm:text-sm"
              onClick={() => setTermsOpen(true)}
              type="button"
            >
              Legal Usage &amp; Terms
            </button>
            <a
              className="hidden text-sm font-semibold text-[#18302b]/65 transition hover:text-[#18302b] sm:block"
              href="mailto:hello@paperwork.example"
            >
              Need help?
            </a>
          </div>
        </header>

        <div className="flex flex-1">
          <section className="flex w-full items-center p-6 sm:p-10 lg:p-14">
            <form className="mx-auto w-full max-w-lg" onSubmit={handleSubmit}>
              <div className="mb-8">
                <span className="block text-center text-xs font-bold uppercase tracking-[0.16em] text-[#18302b]/45">
                  Step 01
                </span>
                <label
                  className="mt-2 block text-center text-xl font-semibold tracking-[-0.03em]"
                  htmlFor="invite-code"
                >
                  Enter your invite code
                </label>
                <input
                  id="invite-code"
                  className="mt-4 w-full rounded-2xl border border-[#18302b]/15 bg-white px-5 py-4 font-medium tracking-[0.06em] outline-none transition placeholder:font-normal placeholder:tracking-normal placeholder:text-[#18302b]/30 focus:border-[#18302b] focus:ring-4 focus:ring-[#d8ff5f]/45"
                  value={inviteCode}
                  onChange={(event) => {
                    setInviteCode(event.target.value);
                    setError("");
                  }}
                  onBlur={rescanWithInviteCode}
                  placeholder="e.g. PPR-K7NM-4XQH-W9TR"
                  autoComplete="off"
                />
              </div>

              <div>
                <span className="block text-center text-xs font-bold uppercase tracking-[0.16em] text-[#18302b]/45">
                  Step 02
                </span>
                <h2 className="mt-2 text-center text-xl font-semibold tracking-[-0.03em]">
                  Add your document
                </h2>

                {previewUrl ? (
                  <div className="relative mt-4 overflow-hidden rounded-2xl border border-[#18302b]/15 bg-[#e9e6df]">
                    <img
                      className="h-52 w-full object-contain"
                      src={previewUrl}
                      alt="Selected document preview"
                    />
                    <div className="absolute inset-x-3 bottom-3 flex items-center justify-between gap-3 rounded-xl bg-[#18302b]/90 px-4 py-3 text-white backdrop-blur">
                      <p className="min-w-0 truncate text-sm font-medium">{file?.name}</p>
                      <button
                        className="shrink-0 text-xs font-bold text-[#d8ff5f] transition hover:text-white"
                        type="button"
                        onClick={resetFile}
                      >
                        Replace
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    className="group mt-4 flex w-full flex-col items-center rounded-2xl border border-dashed border-[#18302b]/25 bg-white px-6 py-8 text-center transition hover:border-[#18302b]/60 hover:bg-[#f8f9f1]"
                    type="button"
                    onClick={() => uploadInputRef.current?.click()}
                  >
                    <span className="grid size-12 place-items-center rounded-2xl bg-[#efffbf] transition group-hover:scale-105">
                      <UploadIcon />
                    </span>
                    <span className="mt-4 font-semibold">Upload from your device</span>
                    <span className="mt-1 text-sm text-[#18302b]/50">
                      JPG, PNG or WebP · up to 8 MiB
                    </span>
                  </button>
                )}

                <input
                  ref={uploadInputRef}
                  className="sr-only"
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={selectFile}
                />
                <input
                  ref={cameraInputRef}
                  className="sr-only"
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  capture="environment"
                  onChange={selectFile}
                />

                {!file && (
                  <button
                    className="mt-3 flex w-full items-center justify-center gap-2 rounded-2xl border border-[#18302b]/15 px-5 py-3.5 text-sm font-semibold transition hover:border-[#18302b]/40 hover:bg-white"
                    type="button"
                    onClick={() => cameraInputRef.current?.click()}
                  >
                    <CameraIcon />
                    Scan with your camera
                  </button>
                )}
              </div>

              {file && (
                <div className="mt-5 rounded-2xl border border-[#18302b]/10 bg-[#f3f1ec]/70 p-4">
                  <div className="flex items-center justify-between gap-4">
                    <div>
                      <p className="text-xs font-bold uppercase tracking-[0.12em] text-[#18302b]/50">
                        Select text to replace
                      </p>
                      <p className="mt-1 text-sm text-[#18302b]/60">
                        {ocrStatus === "scanning"
                          ? "Reading text from your image…"
                          : detectedTexts.length
                            ? "Detected text and numbers are selected automatically. Tap to add or remove."
                            : "No text selected. You can type it manually below."}
                      </p>
                    </div>
                    {ocrStatus === "scanning" && (
                      <span className="shrink-0 rounded-full bg-white px-3 py-1 text-xs font-bold">
                        {ocrProgress}%
                      </span>
                    )}
                  </div>

                  {ocrStatus === "scanning" && (
                    <div
                      className="mt-3 h-1.5 overflow-hidden rounded-full bg-[#18302b]/10"
                      role="progressbar"
                      aria-label="Detecting text"
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={ocrProgress}
                    >
                      <div
                        className="h-full rounded-full bg-[#b3d93d] transition-[width]"
                        style={{ width: `${Math.max(4, ocrProgress)}%` }}
                      />
                    </div>
                  )}

                  {detectedTexts.length > 0 && (
                    <div className="mt-3">
                      <div className="flex items-center justify-between gap-3">
                        <span className="text-xs font-semibold text-[#18302b]/55">
                          {
                            textChanges.filter((change) => detectedTexts.includes(change.from))
                              .length
                          }{" "}
                          selected
                        </span>
                        <button
                          className="text-xs font-bold underline decoration-[#b3d93d] decoration-2 underline-offset-4"
                          type="button"
                          onClick={selectAllDetectedText}
                        >
                          Select all
                        </button>
                      </div>
                      <div className="mt-2 flex max-h-36 flex-wrap gap-2 overflow-y-auto">
                        {detectedTexts.map((text) => {
                          const selected = textChanges.some((change) => change.from === text);
                          return (
                            <button
                              key={text}
                              className={`rounded-full border px-3 py-2 text-left text-xs font-semibold transition ${
                                selected
                                  ? "border-[#18302b] bg-[#18302b] text-white"
                                  : "border-[#18302b]/15 bg-white hover:border-[#18302b]/45"
                              }`}
                              type="button"
                              aria-pressed={selected}
                              onClick={() => toggleDetectedText(text)}
                            >
                              {text}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  <p className="mt-3 text-[11px] text-[#18302b]/45">
                    {detectionSource === "retype" && ocrStatus !== "scanning"
                      ? "Text was detected by the Retype service."
                      : inviteCode.trim()
                        ? "Text is detected by the Retype service, or on this device if it is unavailable."
                        : "Text detection runs on this device. Enter your invite code for the most accurate detection."}{" "}
                    Review the selected wording before submitting.
                  </p>
                </div>
              )}

              <div className="mt-6 space-y-3">
                <p className="text-xs text-[#18302b]/50">
                  Only edits with both fields completed will be submitted. Blank replacements are
                  ignored.
                </p>
                {textChanges.map((change, index) => (
                  <div
                    className="rounded-2xl border border-[#18302b]/10 bg-white p-4"
                    key={change.id}
                  >
                    <div className="flex items-center justify-between gap-4">
                      <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#18302b]/40">
                        Edit {String(index + 1).padStart(2, "0")}
                      </span>
                      {textChanges.length > 1 && (
                        <button
                          className="text-xs font-bold text-[#b6402c]"
                          type="button"
                          onClick={() => removeTextChange(change.id)}
                        >
                          Remove
                        </button>
                      )}
                    </div>
                    <div className="mt-3 grid gap-4 sm:grid-cols-2">
                      <label className="block">
                        <span className="text-xs font-bold uppercase tracking-[0.12em] text-[#18302b]/50">
                          Original text
                        </span>
                        <input
                          className="mt-2 w-full rounded-xl border border-[#18302b]/15 bg-[#fbfaf7] px-4 py-3.5 font-medium outline-none transition placeholder:text-[#18302b]/30 focus:border-[#18302b] focus:ring-4 focus:ring-[#d8ff5f]/45"
                          value={change.from}
                          onChange={(event) =>
                            updateTextChange(change.id, "from", event.target.value)
                          }
                          placeholder="OPEN NOW"
                          autoComplete="off"
                        />
                      </label>
                      <label className="block">
                        <span className="text-xs font-bold uppercase tracking-[0.12em] text-[#18302b]/50">
                          Replacement text
                        </span>
                        <input
                          className="mt-2 w-full rounded-xl border border-[#18302b]/15 bg-[#fbfaf7] px-4 py-3.5 font-medium outline-none transition placeholder:text-[#18302b]/30 focus:border-[#18302b] focus:ring-4 focus:ring-[#d8ff5f]/45"
                          value={change.to}
                          onChange={(event) =>
                            updateTextChange(change.id, "to", event.target.value)
                          }
                          placeholder="CLOSED"
                          autoComplete="off"
                        />
                      </label>
                    </div>
                  </div>
                ))}
                {textChanges.length < MAX_TEXT_ROWS && (
                  <button
                    className="w-full rounded-2xl border border-dashed border-[#18302b]/20 px-4 py-3 text-sm font-bold transition hover:border-[#18302b]/45 hover:bg-white"
                    type="button"
                    onClick={() => setTextChanges((current) => [...current, emptyTextChange()])}
                  >
                    Add another text change
                  </button>
                )}
              </div>

              {error && (
                <p className="mt-4 text-sm font-medium text-[#b6402c]" role="alert">
                  {error}
                </p>
              )}

              {status === "complete" ? (
                <div className="mt-6 overflow-hidden rounded-2xl border border-[#18302b]/15 bg-white">
                  <div className="flex items-center justify-between bg-[#d8ff5f] px-5 py-4">
                    <div className="flex items-center gap-3">
                      <span className="grid size-8 shrink-0 place-items-center rounded-full bg-[#18302b] text-white">
                        <svg
                          aria-hidden="true"
                          className="size-4"
                          fill="none"
                          viewBox="0 0 24 24"
                          stroke="currentColor"
                          strokeWidth="2.5"
                        >
                          <path strokeLinecap="round" strokeLinejoin="round" d="M5 12.5l4 4L19 7" />
                        </svg>
                      </span>
                      <div>
                        <p className="font-bold">Edit complete</p>
                        <p className="text-xs text-[#18302b]/60">Your result is ready to use</p>
                      </div>
                    </div>
                    <span className="rounded-full bg-white/65 px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.12em]">
                      Result
                    </span>
                  </div>

                  <div className="p-4">
                    <div className="relative overflow-hidden rounded-xl bg-[#e9e6df]">
                      <img
                        className="h-52 w-full object-contain brightness-[1.03] contrast-[1.04]"
                        src={resultDataUrl}
                        alt="Edited document result"
                      />
                      <span className="absolute left-3 top-3 rounded-full bg-[#18302b]/85 px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-white backdrop-blur">
                        Edited
                      </span>
                    </div>
                    <div className="mt-3 flex items-center justify-between gap-4 text-xs text-[#18302b]/50">
                      <span className="min-w-0 truncate">{file?.name}</span>
                      <span className="shrink-0">Ready now</span>
                    </div>
                    <button
                      className="mt-4 flex w-full items-center justify-center rounded-xl bg-[#18302b] px-4 py-3.5 text-sm font-bold text-white transition hover:bg-[#284a42]"
                      type="button"
                      onClick={continueEditingResult}
                    >
                      Edit this result again
                    </button>
                    <p className="mt-2 text-center text-[11px] text-[#18302b]/45">
                      Continue with the same invite code. Different documents are rejected.
                    </p>
                  </div>

                  {actionMessage && (
                    <p className="px-5 pb-3 text-center text-xs font-semibold" role="status">
                      {actionMessage}
                    </p>
                  )}

                  <div className="grid grid-cols-2 border-t border-[#18302b]/10 bg-[#f8f7f3]">
                    <button
                      className="flex items-center justify-center gap-2 border-r border-[#18302b]/10 px-4 py-4 text-sm font-bold transition hover:bg-[#efffbf]"
                      type="button"
                      onClick={shareResult}
                    >
                      <svg
                        aria-hidden="true"
                        className="size-4"
                        fill="none"
                        viewBox="0 0 24 24"
                        stroke="currentColor"
                        strokeWidth="2"
                      >
                        <circle cx="18" cy="5" r="2.5" />
                        <circle cx="6" cy="12" r="2.5" />
                        <circle cx="18" cy="19" r="2.5" />
                        <path d="M8.2 10.8l7.6-4.5M8.2 13.2l7.6 4.5" />
                      </svg>
                      Share
                    </button>
                    <button
                      className="flex items-center justify-center gap-2 px-4 py-4 text-sm font-bold transition hover:bg-[#efffbf]"
                      type="button"
                      onClick={downloadResult}
                    >
                      <svg
                        aria-hidden="true"
                        className="size-4"
                        fill="none"
                        viewBox="0 0 24 24"
                        stroke="currentColor"
                        strokeWidth="2"
                      >
                        <path
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          d="M12 3v12m0 0l4-4m-4 4l-4-4M5 20h14"
                        />
                      </svg>
                      Download
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  <button
                    className="mt-6 block w-full text-center text-sm font-semibold text-[#18302b]/65 underline decoration-[#b3d93d] decoration-2 underline-offset-4 transition hover:text-[#18302b]"
                    onClick={() => setTermsOpen(true)}
                    type="button"
                  >
                    I agree to the Terms of Use and Acceptable Use Policy
                  </button>
                  <button
                    className="mt-3 flex w-full items-center justify-center rounded-2xl bg-[#18302b] px-6 py-4 font-bold text-white transition hover:bg-[#284a42] disabled:cursor-wait disabled:opacity-70"
                    type="submit"
                    disabled={status === "processing"}
                  >
                    {status === "processing" ? "Editing your image…" : "Agree & submit document"}
                  </button>
                </>
              )}

              <a
                className="mt-5 block text-center text-sm font-semibold text-[#18302b]/60 underline decoration-[#b3d93d] decoration-2 underline-offset-4 transition hover:text-[#18302b]"
                href="mailto:hello@paperwork.example"
              >
                Contact Us @
              </a>
            </form>
          </section>
        </div>
      </div>
      <TermsOfUse open={termsOpen} onClose={() => setTermsOpen(false)} />
    </main>
  );
}

export default App;
