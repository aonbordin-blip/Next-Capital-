import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Calendar,
  Camera,
  CheckCircle2,
  Clipboard,
  Contrast,
  CreditCard,
  Crop,
  Flashlight,
  ImagePlus,
  Loader2,
  MapPin,
  Pencil,
  RotateCcw,
  RotateCw,
  ScanLine,
  ShieldCheck,
  Sparkles,
  SwitchCamera,
  User,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useModalTransition } from '../hooks/useModalTransition';
import { triggerHaptic } from '../utils/haptics';
import { MarqueeText } from './MarqueeText';
import {
  FaceBoundingBox,
  PreparedIdScanImage,
  ThaiIdScanData,
  calculateAgeFromIsoDate,
  captureIdCardFrameFromVideo,
  compressImageForIdScan,
  cropIdCardFacePortrait,
  deriveFaceBoxFromCardBox,
  detectFaceBoxViaBrowser,
  extractPortraitSearchPatch,
  formatThaiDateFromIso,
  formatThaiIdDisplay,
  isThaiIdExpired,
  mapRefinedFaceFromPatch,
  normalizeThaiIdDigits,
  prepareDataUrlForIdScan,
  validateThaiNationalId,
} from '../utils/thaiIdUtils';
import { runLocalThaiIdOcrFallback } from '../utils/thaiIdLocalOcr';
import { auth } from '../firebase';

async function getScanAuthHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const user = auth.currentUser;
  if (user) {
    try {
      const idToken = await user.getIdToken();
      if (idToken) {
        headers.Authorization = `Bearer ${idToken}`;
      }
    } catch {
      // Allow server to respond 401 and fall back cleanly to local OCR
    }
  }
  return headers;
}

export interface AppliedThaiIdData {
  fullName: string;
  idCard: string;
  address: string;
  birthDateIso: string;
  age: string;
  photoUrl?: string;
}

interface Props {
  isOpen: boolean;
  onClose: () => void;
  onApply: (data: AppliedThaiIdData) => void;
  existingCustomerName?: string;
}

type ScannerStep = 'pick' | 'live' | 'scanning' | 'review' | 'error';

export const IdCardScannerModal: React.FC<Props> = ({
  isOpen,
  onClose,
  onApply,
  existingCustomerName,
}) => {
  const [step, setStep] = useState<ScannerStep>('pick');
  const [scanStageText, setScanStageText] = useState<string>('กำลังเตรียมภาพ...');
  const [scanElapsedSec, setScanElapsedSec] = useState<number>(0);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [portraitSourceUrl, setPortraitSourceUrl] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string>('');
  const [isDraggingFile, setIsDraggingFile] = useState<boolean>(false);
  const [pasteFeedback, setPasteFeedback] = useState<string>('');

  // Live camera state
  const [liveHint, setLiveHint] = useState<string>('กำลังเปิดกล้อง...');
  const [cameraIssue, setCameraIssue] = useState<string>('');
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [torchSupported, setTorchSupported] = useState<boolean>(false);
  const [torchEnabled, setTorchEnabled] = useState<boolean>(false);
  const [isCameraReady, setIsCameraReady] = useState<boolean>(false);

  // Editable review state
  const [fullName, setFullName] = useState<string>('');
  const [idDigits, setIdDigits] = useState<string>('');
  const [birthDateIso, setBirthDateIso] = useState<string>('');
  const [ageInput, setAgeInput] = useState<string>('');
  const [address, setAddress] = useState<string>('');
  const [expiryDateIso, setExpiryDateIso] = useState<string>('');
  const [isLifetimeCard, setIsLifetimeCard] = useState<boolean>(false);
  const [facePhotoUrl, setFacePhotoUrl] = useState<string>('');
  const [includeFacePhoto, setIncludeFacePhoto] = useState<boolean>(true);
  const [autoFaceBox, setAutoFaceBox] = useState<FaceBoundingBox | null>(null);
  const [autoHeadBox, setAutoHeadBox] = useState<FaceBoundingBox | null>(null);
  const [autoCardBox, setAutoCardBox] = useState<FaceBoundingBox | null>(null);
  const [cardOrientationDeg, setCardOrientationDeg] = useState<number>(0);
  const [fineRollDeg, setFineRollDeg] = useState<number>(0);
  const [isFaceRefined, setIsFaceRefined] = useState<boolean>(false);
  const [activeFaceBox, setActiveFaceBox] = useState<FaceBoundingBox | null>(null);
  const [isManualCrop, setIsManualCrop] = useState<boolean>(false);
  const [showCropAdjuster, setShowCropAdjuster] = useState<boolean>(false);
  const [cropZoom, setCropZoom] = useState<number>(1);
  const [isRefiningFaceManual, setIsRefiningFaceManual] = useState<boolean>(false);
  const [isTransformingRetry, setIsTransformingRetry] = useState<boolean>(false);
  const [usedLocalOcrFallback, setUsedLocalOcrFallback] = useState<boolean>(false);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const guideFrameRef = useRef<HTMLDivElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const cropStageRef = useRef<HTMLDivElement | null>(null);
  const dragStateRef = useRef<{
    startX: number;
    startY: number;
    originBox: FaceBoundingBox;
  } | null>(null);

  const stopLiveCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {
          // ignore
        }
      });
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setTorchSupported(false);
    setTorchEnabled(false);
    setIsCameraReady(false);
  }, []);

  const handleClose = useCallback(() => {
    stopLiveCamera();
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    onClose();
  }, [onClose, stopLiveCamera]);

  const { shouldRender, isClosing, backdropAnimClass, sheetAnimClass } =
    useModalTransition(isOpen, handleClose);

  useEffect(() => {
    if (isOpen) {
      setStep('pick');
      setScanElapsedSec(0);
      setPreviewUrl(null);
      setPortraitSourceUrl(null);
      setErrorMessage('');
      setCameraIssue('');
      setPasteFeedback('');
      setIsDraggingFile(false);
      setFullName('');
      setIdDigits('');
      setBirthDateIso('');
      setAgeInput('');
      setAddress('');
      setExpiryDateIso('');
      setIsLifetimeCard(false);
      setFacePhotoUrl('');
      setIncludeFacePhoto(true);
      setAutoFaceBox(null);
      setAutoHeadBox(null);
      setAutoCardBox(null);
      setCardOrientationDeg(0);
      setFineRollDeg(0);
      setIsFaceRefined(false);
      setActiveFaceBox(null);
      setIsManualCrop(false);
      setShowCropAdjuster(false);
      setCropZoom(1);
      setUsedLocalOcrFallback(false);
    } else {
      stopLiveCamera();
      abortControllerRef.current?.abort();
      abortControllerRef.current = null;
    }
  }, [isOpen, stopLiveCamera]);

  useEffect(() => {
    return () => {
      stopLiveCamera();
      abortControllerRef.current?.abort();
    };
  }, [stopLiveCamera]);

  useEffect(() => {
    if (step !== 'scanning') {
      setScanElapsedSec(0);
      return;
    }
    const startMs = Date.now();
    const timer = window.setInterval(() => {
      setScanElapsedSec(Math.floor((Date.now() - startMs) / 1000));
    }, 500);
    return () => window.clearInterval(timer);
  }, [step]);

  const sendPreparedImageToScan = useCallback(
    async (prepared: PreparedIdScanImage) => {
      abortControllerRef.current?.abort();
      const controller = new AbortController();
      abortControllerRef.current = controller;
      let didTimeout = false;
      const timeoutId = window.setTimeout(() => {
        didTimeout = true;
        controller.abort();
      }, 22000);

      setPreviewUrl(prepared.previewDataUrl);
      setPortraitSourceUrl(prepared.portraitSourceDataUrl);
      setStep('scanning');
      setScanElapsedSec(0);
      setErrorMessage('');
      setUsedLocalOcrFallback(false);
      setScanStageText('กำลังอ่านข้อมูลจากบัตรประชาชน...');

      const hiResSource = prepared.portraitSourceDataUrl || prepared.previewDataUrl;

      let scannedData: ThaiIdScanData | null = null;
      let usedLocalFallback = false;
      let cloudErrorMsg = '';

      try {
        const scanHeaders = await getScanAuthHeaders();
        const response = await fetch('/api/scan-id-card', {
          method: 'POST',
          headers: scanHeaders,
          body: JSON.stringify({
            imageBase64: prepared.base64,
            mimeType: prepared.mimeType,
          }),
          signal: controller.signal,
        });

        const json = (await response.json().catch(() => null)) as
          | { ok?: boolean; error?: string; data?: ThaiIdScanData }
          | null;

        if (controller.signal.aborted) return;

        if (response.ok && json?.ok && json.data) {
          scannedData = json.data;
        } else {
          cloudErrorMsg =
            json?.error ||
            'ระบบคลาวด์วิเคราะห์ภาพมีผู้ใช้งานหนาแน่นชั่วคราว';
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError' && !didTimeout) {
          return;
        }
        cloudErrorMsg = didTimeout
          ? 'การเชื่อมต่อระบบคลาวด์ใช้เวลานานเกินกำหนด'
          : err instanceof Error && err.message
          ? err.message
          : 'เกิดข้อผิดพลาดในการเชื่อมต่อเซิร์ฟเวอร์';
      } finally {
        window.clearTimeout(timeoutId);
      }

      // Automatic local OCR fallback whenever cloud vision fails or is overloaded (e.g. 503)
      if (!scannedData) {
        if (abortControllerRef.current !== controller) return;
        setScanStageText('ระบบคลาวด์หนาแน่น — กำลังสลับอ่านในเครื่อง...');
        try {
          const localRes = await runLocalThaiIdOcrFallback(hiResSource, (progressMsg) => {
            if (abortControllerRef.current === controller) {
              setScanStageText(progressMsg);
            }
          });
          if (abortControllerRef.current !== controller) return;
          const ld = localRes.data;
          const localHasData =
            normalizeThaiIdDigits(ld.idNumber).length >= 6 ||
            Boolean(ld.fullNameTh) ||
            Boolean(ld.addressTh) ||
            Boolean(ld.dateOfBirthIso);

          if (localHasData) {
            scannedData = ld;
            usedLocalFallback = true;
          }
        } catch {
          // Fall through to recoverable error step below
        }
      }

      if (!scannedData) {
        if (abortControllerRef.current !== controller) return;
        triggerHaptic('warning');
        setErrorMessage(
          cloudErrorMsg ||
            'ไม่สามารถอ่านข้อมูลจากภาพได้ กรุณาลองกด "เร่งความชัด & สแกนซ้ำ" หรือถ่ายใหม่อีกครั้ง'
        );
        setStep('error');
        return;
      }

      try {
        const d = scannedData;
        const cleanedDigits = normalizeThaiIdDigits(d.idNumber);
        const computedAge = calculateAgeFromIsoDate(d.dateOfBirthIso);
        const detectedOrientation =
          typeof d.cardOrientationDeg === 'number' ? d.cardOrientationDeg : 0;
        const detectedCardBox = d.cardBox || null;
        let detectedFaceBox: FaceBoundingBox | null =
          d.faceBox || deriveFaceBoxFromCardBox(detectedCardBox, detectedOrientation);
        let detectedHeadBox: FaceBoundingBox | null = d.headBox || null;
        const detectedRollDeg = 0;
        let refinedByAi = !usedLocalFallback && Boolean(d.faceBox);

        let croppedFace = detectedFaceBox
          ? await cropIdCardFacePortrait(hiResSource, detectedFaceBox, {
              headBox: detectedHeadBox,
              cardOrientationDeg: detectedOrientation,
              fineRollDeg: detectedRollDeg,
              zoom: 1,
            })
          : undefined;

        if (!croppedFace && !detectedFaceBox) {
          const browserFaceBox = await detectFaceBoxViaBrowser(
            hiResSource,
            detectedOrientation,
            detectedCardBox
          );
          if (browserFaceBox) {
            const browserCrop = await cropIdCardFacePortrait(hiResSource, browserFaceBox, {
              cardOrientationDeg: detectedOrientation,
              zoom: 1,
            });
            if (browserCrop) {
              detectedFaceBox = browserFaceBox;
              detectedHeadBox = null;
              croppedFace = browserCrop;
            }
          }
        }

        let finalRollDeg = detectedRollDeg;
        if (!usedLocalFallback && !croppedFace && !controller.signal.aborted) {
          setScanStageText('กำลังตรวจจับและจัดกรอบใบหน้า...');
          try {
            const searchPatch = await extractPortraitSearchPatch(
              hiResSource,
              detectedOrientation,
              detectedCardBox,
              detectedFaceBox
            );
            if (searchPatch && !controller.signal.aborted) {
              const refineController = new AbortController();
              const onOuterAbort = () => refineController.abort();
              controller.signal.addEventListener('abort', onOuterAbort, { once: true });
              const refineTimer = window.setTimeout(() => refineController.abort(), 7000);
              try {
                const refineHeaders = await getScanAuthHeaders();
                const refineRes = await fetch('/api/refine-id-face', {
                  method: 'POST',
                  headers: refineHeaders,
                  body: JSON.stringify({
                    imageBase64: searchPatch.patchBase64,
                    mimeType: searchPatch.patchMimeType,
                  }),
                  signal: refineController.signal,
                });
                const refineJson = (await refineRes.json().catch(() => null)) as {
                  ok?: boolean;
                  data?: {
                    hasFace?: boolean;
                    portraitBox?: FaceBoundingBox;
                    headBox?: FaceBoundingBox;
                    rollDeg?: number;
                  };
                } | null;

                if (refineRes.ok && refineJson?.ok && refineJson.data?.hasFace) {
                  const mapped = mapRefinedFaceFromPatch({
                    patchPortraitBox: refineJson.data.portraitBox,
                    patchHeadBox: refineJson.data.headBox,
                    uSearchBox: searchPatch.uSearchBox,
                    cardOrientationDeg: detectedOrientation,
                  });
                  if (mapped.faceBox) {
                    detectedFaceBox = mapped.faceBox;
                    detectedHeadBox = mapped.headBox || detectedHeadBox;
                    finalRollDeg =
                      typeof refineJson.data.rollDeg === 'number' &&
                      Number.isFinite(refineJson.data.rollDeg)
                        ? refineJson.data.rollDeg
                        : 0;
                    refinedByAi = true;
                    croppedFace = await cropIdCardFacePortrait(hiResSource, detectedFaceBox, {
                      headBox: detectedHeadBox,
                      cardOrientationDeg: detectedOrientation,
                      fineRollDeg: finalRollDeg,
                      zoom: 1,
                    });
                  }
                }
              } finally {
                window.clearTimeout(refineTimer);
                controller.signal.removeEventListener('abort', onOuterAbort);
              }
            }
          } catch {
            // Non-fatal fallback
          }
        }

        if (abortControllerRef.current !== controller) return;

        setFullName(d.fullNameTh || '');
        setIdDigits(cleanedDigits);
        setBirthDateIso(d.dateOfBirthIso || '');
        setAgeInput(computedAge !== null ? String(computedAge) : '');
        setAddress(d.addressTh || '');
        setExpiryDateIso(d.expiryDateIso || '');
        setIsLifetimeCard(Boolean(d.isLifetime));
        setAutoFaceBox(detectedFaceBox);
        setAutoHeadBox(detectedHeadBox);
        setAutoCardBox(detectedCardBox);
        setCardOrientationDeg(detectedOrientation);
        setFineRollDeg(finalRollDeg);
        setIsFaceRefined(refinedByAi);
        setActiveFaceBox(detectedFaceBox);
        setIsManualCrop(false);
        setShowCropAdjuster(false);
        setCropZoom(1);
        setFacePhotoUrl(croppedFace || '');
        setIncludeFacePhoto(Boolean(croppedFace));
        setUsedLocalOcrFallback(usedLocalFallback);

        triggerHaptic('success');
        setStep('review');
      } catch (err) {
        triggerHaptic('warning');
        setErrorMessage(
          err instanceof Error && err.message
            ? err.message
            : 'เกิดข้อผิดพลาดในการประมวลผลภาพ กรุณาลองใหม่อีกครั้ง'
        );
        setStep('error');
      }
    },
    []
  );

  const handleFileSelected = useCallback(
    async (file?: File, enhanceContrast = false) => {
      if (!file) return;
      triggerHaptic('light');
      stopLiveCamera();
      setStep('scanning');
      setScanElapsedSec(0);
      setErrorMessage('');
      setPasteFeedback('');
      setScanStageText('กำลังเตรียมและปรับความคมชัดภาพ...');

      try {
        const compressed = await compressImageForIdScan(file, { enhanceContrast });
        await sendPreparedImageToScan(compressed);
      } catch (err) {
        triggerHaptic('warning');
        setErrorMessage(
          err instanceof Error && err.message
            ? err.message
            : 'ไม่สามารถอ่านไฟล์ภาพนี้ได้ กรุณาลองใหม่อีกครั้ง'
        );
        setStep('error');
      }
    },
    [sendPreparedImageToScan, stopLiveCamera]
  );

  const startLiveCamera = useCallback(
    async (overrideFacing?: 'environment' | 'user') => {
      const targetFacing = overrideFacing || facingMode;
      if (overrideFacing) {
        setFacingMode(overrideFacing);
      }

      if (
        typeof navigator === 'undefined' ||
        !navigator.mediaDevices ||
        typeof navigator.mediaDevices.getUserMedia !== 'function'
      ) {
        triggerHaptic('warning');
        setCameraIssue(
          'เบราว์เซอร์นี้ไม่รองรับกล้องสดในหน้าเว็บ กรุณากด "กล้องมือถือ" หรือ "เลือกรูปจากอัลบั้ม" แทน'
        );
        setStep('live');
        return;
      }

      triggerHaptic('light');
      stopLiveCamera();
      setCameraIssue('');
      setErrorMessage('');
      setLiveHint('กำลังเปิดกล้อง...');
      setStep('live');

      try {
        let stream: MediaStream;
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: {
              facingMode: { ideal: targetFacing },
              width: { ideal: 1920 },
              height: { ideal: 1080 },
            },
            audio: false,
          });
        } catch {
          stream = await navigator.mediaDevices.getUserMedia({
            video: { facingMode: targetFacing },
            audio: false,
          });
        }

        streamRef.current = stream;

        const videoTrack = stream.getVideoTracks()[0];
        if (videoTrack && typeof videoTrack.getCapabilities === 'function') {
          const caps = videoTrack.getCapabilities() as MediaTrackCapabilities & {
            torch?: boolean;
          };
          setTorchSupported(Boolean(caps?.torch));
        }

        const videoEl = videoRef.current;
        if (videoEl) {
          videoEl.srcObject = stream;
          await videoEl.play().catch(() => {});
        }
        setIsCameraReady(true);
        setLiveHint('วางบัตรประชาชนให้อยู่ในกรอบสีเขียว แล้วกด "ถ่ายและสแกนทันที"');
      } catch (err) {
        stopLiveCamera();
        triggerHaptic('warning');
        const isDenied =
          err instanceof Error &&
          (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError');
        setCameraIssue(
          isDenied
            ? 'ยังไม่ได้อนุญาตให้ใช้กล้องในหน้าเว็บ — สามารถใช้ปุ่ม "ถ่ายด้วยกล้องมือถือ" หรือ "เลือกรูปจากอัลบั้ม" ด้านล่างได้ทันที'
            : 'ไม่สามารถเปิดกล้องสดได้ในขณะนี้ — สามารถใช้ "ถ่ายด้วยกล้องมือถือ" หรือ "เลือกรูปจากอัลบั้ม" แทนได้ทันที'
        );
      }
    },
    [facingMode, stopLiveCamera]
  );

  const handleToggleTorch = async () => {
    const track = streamRef.current?.getVideoTracks()?.[0];
    if (!track || typeof track.applyConstraints !== 'function') return;
    const nextState = !torchEnabled;
    try {
      await track.applyConstraints({
        advanced: [{ torch: nextState } as MediaTrackConstraintSet],
      });
      setTorchEnabled(nextState);
      triggerHaptic('selection');
    } catch {
      // Ignore unsupported runtime torch toggle
    }
  };

  const handleCaptureLiveIdCard = async () => {
    const v = videoRef.current;
    if (!v || v.readyState < 2 || !isCameraReady) {
      triggerHaptic('warning');
      return;
    }
    triggerHaptic('medium');
    try {
      const captured = captureIdCardFrameFromVideo(v, guideFrameRef.current);
      stopLiveCamera();
      await sendPreparedImageToScan(captured);
    } catch (err) {
      stopLiveCamera();
      setErrorMessage(
        err instanceof Error && err.message
          ? err.message
          : 'ไม่สามารถจับภาพจากกล้องได้ กรุณาลองใหม่อีกครั้ง'
      );
      setStep('error');
    }
  };

  const handleRotatePreviewOnly = async () => {
    const source = portraitSourceUrl || previewUrl;
    if (!source || isTransformingRetry) return;
    triggerHaptic('selection');
    setIsTransformingRetry(true);
    try {
      const rotated = await prepareDataUrlForIdScan(source, { rotateDeg: 90 });
      setPreviewUrl(rotated.previewDataUrl);
      setPortraitSourceUrl(rotated.portraitSourceDataUrl);
    } finally {
      setIsTransformingRetry(false);
    }
  };

  const handleRetryWithTransform = async (opts: {
    rotateDeg?: 0 | 90 | 180 | 270;
    enhanceContrast?: boolean;
  }) => {
    const source = portraitSourceUrl || previewUrl;
    if (!source || isTransformingRetry) return;
    triggerHaptic('light');
    setIsTransformingRetry(true);
    try {
      const prepared = await prepareDataUrlForIdScan(source, opts);
      await sendPreparedImageToScan(prepared);
    } catch (err) {
      setErrorMessage(
        err instanceof Error && err.message
          ? err.message
          : 'ไม่สามารถปรับภาพเพื่อสแกนซ้ำได้'
      );
    } finally {
      setIsTransformingRetry(false);
    }
  };

  const handlePasteFromClipboardButton = async () => {
    setPasteFeedback('');
    try {
      if (!navigator.clipboard || typeof navigator.clipboard.read !== 'function') {
        setPasteFeedback('เบราว์เซอร์ไม่รองรับปุ่มวางรูป — กด Ctrl+V บนคีย์บอร์ดได้เลย');
        return;
      }
      const items = await navigator.clipboard.read();
      for (const item of items) {
        const imgType = item.types.find((t) => t.startsWith('image/'));
        if (imgType) {
          const blob = await item.getType(imgType);
          const file = new File([blob], 'pasted-id-card.png', { type: imgType });
          await handleFileSelected(file);
          return;
        }
      }
      setPasteFeedback('ยังไม่พบรูปภาพในคลิปบอร์ด (คัดลอกรูปจาก LINE แล้วลองกดอีกครั้ง)');
    } catch {
      setPasteFeedback('กรุณากด Ctrl+V (หรือ Cmd+V) เพื่อวางรูปภาพที่คัดลอกไว้');
    }
  };

  // Global Ctrl+V / Cmd+V image paste while scanner modal is open
  useEffect(() => {
    if (!isOpen) return;
    const onPaste = (e: ClipboardEvent) => {
      if (step !== 'pick' && step !== 'error') return;
      const items = e.clipboardData?.items;
      if (!items) return;
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        if (item.type.startsWith('image/')) {
          const file = item.getAsFile();
          if (file) {
            e.preventDefault();
            void handleFileSelected(file);
            return;
          }
        }
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [isOpen, step, handleFileSelected]);

  useEffect(() => {
    const cropSource = portraitSourceUrl || previewUrl;
    if (step !== 'review' || !cropSource || !activeFaceBox) return;
    if (!isManualCrop && cropZoom === 1) return;
    let cancelled = false;
    void cropIdCardFacePortrait(cropSource, activeFaceBox, {
      headBox: isManualCrop ? null : autoHeadBox,
      cardOrientationDeg,
      fineRollDeg,
      innerInsetRatio: isManualCrop ? 0.015 : 0.02,
      zoom: cropZoom,
    }).then((url) => {
      if (!cancelled && url) {
        setFacePhotoUrl(url);
        setIncludeFacePhoto(true);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [
    step,
    portraitSourceUrl,
    previewUrl,
    activeFaceBox,
    isManualCrop,
    cropZoom,
    autoHeadBox,
    cardOrientationDeg,
    fineRollDeg,
  ]);

  const nudgeActiveBox = (dx: number, dy: number) => {
    setActiveFaceBox((prev) => {
      const base: FaceBoundingBox = prev || {
        ymin: 480,
        xmin: 744,
        ymax: 916,
        xmax: 978,
      };
      const w = base.xmax - base.xmin;
      const h = base.ymax - base.ymin;
      const nextXmin = Math.max(0, Math.min(1000 - w, Math.round(base.xmin + dx)));
      const nextYmin = Math.max(0, Math.min(1000 - h, Math.round(base.ymin + dy)));
      return {
        xmin: nextXmin,
        ymin: nextYmin,
        xmax: nextXmin + w,
        ymax: nextYmin + h,
      };
    });
    setIsManualCrop(true);
    triggerHaptic('selection');
  };

  const handleResetAutoCrop = async () => {
    const cropSource = portraitSourceUrl || previewUrl;
    if (!cropSource || !autoFaceBox) return;
    triggerHaptic('light');
    setIsManualCrop(false);
    setCropZoom(1);
    setActiveFaceBox(autoFaceBox);
    const url = await cropIdCardFacePortrait(cropSource, autoFaceBox, {
      headBox: autoHeadBox,
      cardOrientationDeg,
      fineRollDeg,
      zoom: 1,
    });
    if (url) {
      setFacePhotoUrl(url);
      setIncludeFacePhoto(true);
    }
  };

  const handleAiReDetectFace = async () => {
    const cropSource = portraitSourceUrl || previewUrl;
    if (!cropSource || isRefiningFaceManual) return;
    triggerHaptic('light');
    setIsRefiningFaceManual(true);
    try {
      const searchPatch = await extractPortraitSearchPatch(
        cropSource,
        cardOrientationDeg,
        autoCardBox,
        activeFaceBox || autoFaceBox
      );
      if (!searchPatch) return;
      const refineHeaders = await getScanAuthHeaders();
      const refineRes = await fetch('/api/refine-id-face', {
        method: 'POST',
        headers: refineHeaders,
        body: JSON.stringify({
          imageBase64: searchPatch.patchBase64,
          mimeType: searchPatch.patchMimeType,
        }),
      });
      const refineJson = (await refineRes.json().catch(() => null)) as {
        ok?: boolean;
        data?: {
          hasFace?: boolean;
          portraitBox?: FaceBoundingBox;
          headBox?: FaceBoundingBox;
          rollDeg?: number;
        };
      } | null;

      if (refineRes.ok && refineJson?.ok && refineJson.data?.hasFace) {
        const mapped = mapRefinedFaceFromPatch({
          patchPortraitBox: refineJson.data.portraitBox,
          patchHeadBox: refineJson.data.headBox,
          uSearchBox: searchPatch.uSearchBox,
          cardOrientationDeg,
        });
        if (mapped.faceBox) {
          const nextRoll =
            typeof refineJson.data.rollDeg === 'number' && Number.isFinite(refineJson.data.rollDeg)
              ? refineJson.data.rollDeg
              : 0;
          setAutoFaceBox(mapped.faceBox);
          setAutoHeadBox(mapped.headBox || null);
          setFineRollDeg(nextRoll);
          setIsFaceRefined(true);
          setIsManualCrop(false);
          setCropZoom(1);
          setActiveFaceBox(mapped.faceBox);
          const url = await cropIdCardFacePortrait(cropSource, mapped.faceBox, {
            headBox: mapped.headBox || null,
            cardOrientationDeg,
            fineRollDeg: nextRoll,
            zoom: 1,
          });
          if (url) {
            setFacePhotoUrl(url);
            setIncludeFacePhoto(true);
          }
          triggerHaptic('success');
        }
      }
    } finally {
      setIsRefiningFaceManual(false);
    }
  };

  const handleOpenManualCropInit = async () => {
    const cropSource = portraitSourceUrl || previewUrl;
    if (!cropSource) return;
    triggerHaptic('selection');
    const fallbackBox: FaceBoundingBox = activeFaceBox ||
      autoFaceBox ||
      deriveFaceBoxFromCardBox(autoCardBox, cardOrientationDeg) || {
        ymin: 480,
        xmin: 744,
        ymax: 916,
        xmax: 978,
      };
    setActiveFaceBox(fallbackBox);
    setShowCropAdjuster(true);
    if (!facePhotoUrl) {
      setIsManualCrop(true);
      const url = await cropIdCardFacePortrait(cropSource, fallbackBox, {
        cardOrientationDeg,
        fineRollDeg,
        zoom: cropZoom,
      });
      if (url) {
        setFacePhotoUrl(url);
        setIncludeFacePhoto(true);
      }
    }
  };

  const handleCropPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = cropStageRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const px = ((e.clientX - rect.left) / rect.width) * 1000;
    const py = ((e.clientY - rect.top) / rect.height) * 1000;

    const current: FaceBoundingBox = activeFaceBox || {
      ymin: 480,
      xmin: 744,
      ymax: 916,
      xmax: 978,
    };
    const w = current.xmax - current.xmin;
    const h = current.ymax - current.ymin;

    let origin = current;
    const inside =
      px >= current.xmin &&
      px <= current.xmax &&
      py >= current.ymin &&
      py <= current.ymax;
    if (!inside) {
      const nextXmin = Math.max(0, Math.min(1000 - w, Math.round(px - w / 2)));
      const nextYmin = Math.max(0, Math.min(1000 - h, Math.round(py - h / 2)));
      origin = {
        xmin: nextXmin,
        ymin: nextYmin,
        xmax: nextXmin + w,
        ymax: nextYmin + h,
      };
      setActiveFaceBox(origin);
      setIsManualCrop(true);
    }

    e.currentTarget.setPointerCapture(e.pointerId);
    dragStateRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      originBox: origin,
    };
  };

  const handleCropPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragStateRef.current;
    const el = cropStageRef.current;
    if (!drag || !el) return;
    const rect = el.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const dx = ((e.clientX - drag.startX) / rect.width) * 1000;
    const dy = ((e.clientY - drag.startY) / rect.height) * 1000;
    const w = drag.originBox.xmax - drag.originBox.xmin;
    const h = drag.originBox.ymax - drag.originBox.ymin;
    const nextXmin = Math.max(0, Math.min(1000 - w, Math.round(drag.originBox.xmin + dx)));
    const nextYmin = Math.max(0, Math.min(1000 - h, Math.round(drag.originBox.ymin + dy)));
    setActiveFaceBox({
      xmin: nextXmin,
      ymin: nextYmin,
      xmax: nextXmin + w,
      ymax: nextYmin + h,
    });
    setIsManualCrop(true);
  };

  const handleCropPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragStateRef.current) {
      dragStateRef.current = null;
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
    }
  };

  const handleBirthDateChange = (nextIso: string) => {
    setBirthDateIso(nextIso);
    const calc = calculateAgeFromIsoDate(nextIso);
    if (calc !== null) {
      setAgeInput(String(calc));
    }
  };

  const handleOpenManualFallback = () => {
    stopLiveCamera();
    triggerHaptic('light');
    if (
      !fullName &&
      existingCustomerName &&
      existingCustomerName.trim() !== 'คุณลูกค้า'
    ) {
      setFullName(existingCustomerName.trim());
    }
    setStep('review');
  };

  const handleConfirmApply = () => {
    const cleanDigits = normalizeThaiIdDigits(idDigits);
    const cleanName = fullName.trim();
    const cleanAddress = address.trim();
    const cleanAge = ageInput.trim();

    if (!cleanName && !cleanDigits && !cleanAddress) {
      triggerHaptic('warning');
      setErrorMessage('กรุณาระบุข้อมูลอย่างน้อย 1 รายการก่อนนำเข้าสู่เคส');
      return;
    }

    triggerHaptic('success');
    onApply({
      fullName: cleanName,
      idCard: cleanDigits,
      address: cleanAddress,
      birthDateIso: birthDateIso.trim(),
      age: cleanAge,
      photoUrl: includeFacePhoto && facePhotoUrl ? facePhotoUrl : undefined,
    });
    handleClose();
  };

  if (!shouldRender || typeof document === 'undefined') return null;

  const idValidation = validateThaiNationalId(idDigits);
  const expiredCard = isThaiIdExpired(expiryDateIso, isLifetimeCard);
  const thaiBirthDisplay = formatThaiDateFromIso(birthDateIso);
  const thaiExpiryDisplay = isLifetimeCard
    ? 'ตลอดชีพ'
    : formatThaiDateFromIso(expiryDateIso);
  const hasPartialMissing =
    step === 'review' &&
    Boolean(previewUrl) &&
    (!idValidation.isValid || !fullName.trim() || !address.trim());

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="สแกนบัตรประชาชน"
      data-modal-portal="true"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isClosing) {
          handleClose();
        }
      }}
      className={`fixed inset-0 z-[72] flex items-center justify-center p-2 sm:p-4 pb-[max(0.5rem,env(safe-area-inset-bottom))] bg-slate-950/75 backdrop-blur-sm overflow-y-auto overscroll-contain ${backdropAnimClass}`}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        onDragOver={(e) => {
          if (step === 'pick' || step === 'error') {
            e.preventDefault();
            setIsDraggingFile(true);
          }
        }}
        onDragLeave={() => setIsDraggingFile(false)}
        onDrop={(e) => {
          setIsDraggingFile(false);
          if (step !== 'pick' && step !== 'error') return;
          e.preventDefault();
          const f = e.dataTransfer.files?.[0];
          if (f && f.type.startsWith('image/')) {
            void handleFileSelected(f);
          }
        }}
        className={`w-full max-w-md max-h-[calc(100dvh-1rem)] sm:max-h-[calc(100dvh-2rem)] min-h-0 my-auto bg-white dark:bg-slate-900 rounded-[24px] shadow-2xl border transition-colors flex flex-col overflow-hidden relative ${
          isDraggingFile
            ? 'border-emerald-500 ring-2 ring-emerald-400/50'
            : 'border-emerald-200/80 dark:border-slate-700/80'
        } ${sheetAnimClass}`}
      >
        {/* Top Specular Accent */}
        <div className="absolute inset-x-0 top-0 h-[3px] bg-gradient-to-r from-emerald-400 via-teal-400 to-sky-500 opacity-95" />

        {/* Hidden native file inputs for reliable iOS/Android camera & gallery triggers */}
        <input
          ref={cameraInputRef}
          type="file"
          accept="image/*"
          capture="environment"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            void handleFileSelected(f);
          }}
        />
        <input
          ref={galleryInputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            void handleFileSelected(f);
          }}
        />

        {/* Header */}
        <div className="px-3.5 py-2.5 border-b border-emerald-100 dark:border-slate-800 bg-gradient-to-b from-emerald-50/80 dark:from-slate-800/80 to-transparent flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-emerald-500 to-teal-600 text-white flex items-center justify-center shadow-sm shadow-emerald-500/25 shrink-0">
              <ScanLine className="w-4 h-4" />
            </div>
            <div className="min-w-0 flex-1">
              <h2 className="text-sm font-black text-slate-900 dark:text-slate-100 tracking-tight">
                <MarqueeText>สแกนบัตรประชาชนลูกค้า</MarqueeText>
              </h2>
              <p className="text-[10px] text-slate-500 dark:text-slate-400">
                <MarqueeText>ถ่ายในกรอบ เลือกจากอัลบั้ม หรือวางรูปเพื่อสแกน</MarqueeText>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleClose}
            className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-500 dark:text-slate-300 flex items-center justify-center transition-colors cursor-pointer shrink-0"
            aria-label="ปิดหน้าต่างสแกนบัตร"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-2.5 overscroll-contain">
          {/* STEP 1: PICK METHOD */}
          {step === 'pick' && (
            <div className="space-y-2.5 animate-fade-in">
              {/* Primary CTA: Live Camera with Thai ID Card Alignment Guide */}
              <button
                type="button"
                onClick={() => void startLiveCamera('environment')}
                className="w-full min-h-[56px] p-3 rounded-2xl bg-gradient-to-r from-emerald-600 via-teal-600 to-emerald-700 hover:opacity-95 text-white shadow-md shadow-emerald-600/25 flex items-center gap-3 text-left transition-all cursor-pointer active:scale-[0.98]"
              >
                <div className="w-10 h-10 rounded-xl bg-white/20 backdrop-blur-xs flex items-center justify-center shrink-0">
                  <ScanLine className="w-5 h-5 text-white" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="font-black text-sm leading-tight">
                    <MarqueeText fitContent>เปิดกล้องสแกนบัตร (มีกรอบเทียบ)</MarqueeText>
                  </div>
                  <p className="text-[10.5px] text-emerald-50/90 mt-0.5 leading-tight">
                    <MarqueeText>วางบัตรตรงกรอบ จับภาพเฉพาะบัตร คมชัด อ่านไวและแม่นยำ</MarqueeText>
                  </p>
                </div>
              </button>

              {/* Secondary: Native Camera & Gallery / LINE */}
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('selection');
                    cameraInputRef.current?.click();
                  }}
                  className="group min-h-[52px] p-2.5 rounded-2xl bg-slate-50 hover:bg-emerald-50 dark:bg-slate-800/80 dark:hover:bg-emerald-950/40 border border-slate-200 dark:border-slate-700 hover:border-emerald-300 dark:hover:border-emerald-700 text-left transition-all cursor-pointer active:scale-[0.98] flex items-center gap-2"
                >
                  <div className="w-9 h-9 rounded-xl bg-emerald-100 dark:bg-emerald-900/70 text-emerald-700 dark:text-emerald-300 flex items-center justify-center shrink-0">
                    <Camera className="w-4 h-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="font-extrabold text-xs text-slate-900 dark:text-slate-100 leading-tight">
                      <MarqueeText fitContent>กล้องมือถือ</MarqueeText>
                    </div>
                    <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5 leading-tight">
                      <MarqueeText fitContent>ใช้แอปกล้องเครื่อง</MarqueeText>
                    </p>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('selection');
                    galleryInputRef.current?.click();
                  }}
                  className="group min-h-[52px] p-2.5 rounded-2xl bg-slate-50 hover:bg-sky-50 dark:bg-slate-800/80 dark:hover:bg-sky-950/40 border border-slate-200 dark:border-slate-700 hover:border-sky-300 dark:hover:border-sky-700 text-left transition-all cursor-pointer active:scale-[0.98] flex items-center gap-2"
                >
                  <div className="w-9 h-9 rounded-xl bg-sky-100 dark:bg-sky-900/70 text-sky-700 dark:text-sky-300 flex items-center justify-center shrink-0">
                    <ImagePlus className="w-4 h-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="font-extrabold text-xs text-slate-900 dark:text-slate-100 leading-tight">
                      <MarqueeText fitContent>อัลบั้ม / LINE</MarqueeText>
                    </div>
                    <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5 leading-tight">
                      <MarqueeText fitContent>เลือกรูป / สำเนา / ThaiD</MarqueeText>
                    </p>
                  </div>
                </button>
              </div>

              {/* Clipboard Paste & Drag-Drop Quick Action */}
              <button
                type="button"
                onClick={() => void handlePasteFromClipboardButton()}
                className="w-full min-h-[40px] py-2 px-3 rounded-xl bg-slate-50 hover:bg-slate-100 dark:bg-slate-800/60 dark:hover:bg-slate-800 border border-dashed border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 font-bold text-[11px] flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
              >
                <Clipboard className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400 shrink-0" />
                <MarqueeText fitContent>
                  วางรูปที่คัดลอกไว้ (Ctrl+V) หรือลากรูปมาวางที่นี่
                </MarqueeText>
              </button>

              {pasteFeedback && (
                <div className="px-2.5 py-1.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/70 text-[10.5px] font-semibold text-amber-800 dark:text-amber-200 text-center">
                  {pasteFeedback}
                </div>
              )}

              {/* Concise Photo Tips */}
              <div className="px-2.5 py-2 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/80 space-y-1 text-[10.5px] text-slate-600 dark:text-slate-300">
                <div className="font-extrabold text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <span>เคล็ดลับให้อ่านง่ายและเร็ว</span>
                </div>
                <ul className="space-y-0.5 pl-4 list-disc text-slate-500 dark:text-slate-400 leading-snug">
                  <li>เอียงบัตรหลบแสงไฟสะท้อนเล็กน้อย จะอ่านเลข 13 หลักได้แม่นทันที</li>
                  <li>รองรับทั้งบัตรจริง สำเนาขาว-ดำ และภาพหน้าจอแอป ThaiD</li>
                </ul>
              </div>

              {/* PDPA Note */}
              <div className="px-2.5 py-2 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/40 border border-emerald-200/70 dark:border-emerald-800/60 flex items-start gap-1.5 text-[10px] text-emerald-900 dark:text-emerald-200">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                <span className="leading-snug">
                  <strong>ข้อมูลส่วนตัว:</strong> ใช้รูปบัตรประมวลผลชั่วคราว เก็บเฉพาะรูปโปรไฟล์ย่อในเคส (ไม่แสดงในใบเสนอราคา/LINE)
                </span>
              </div>
            </div>
          )}

          {/* STEP 1B: LIVE CAMERA VIEWFINDER WITH THAI ID ALIGNMENT GUIDE */}
          {step === 'live' && (
            <div className="space-y-2.5 animate-fade-in">
              {cameraIssue ? (
                <div className="p-3.5 rounded-2xl bg-amber-50 dark:bg-amber-950/45 border border-amber-200 dark:border-amber-800/70 space-y-2.5 text-xs text-amber-900 dark:text-amber-200">
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                    <p className="leading-snug font-semibold">{cameraIssue}</p>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        stopLiveCamera();
                        cameraInputRef.current?.click();
                      }}
                      className="min-h-[44px] py-2 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Camera className="w-4 h-4 shrink-0" />
                      <span>กล้องมือถือ</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        stopLiveCamera();
                        galleryInputRef.current?.click();
                      }}
                      className="min-h-[44px] py-2 px-3 rounded-xl bg-sky-600 hover:bg-sky-700 text-white font-extrabold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <ImagePlus className="w-4 h-4 shrink-0" />
                      <span>จากอัลบั้ม</span>
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  <div className="relative rounded-2xl overflow-hidden bg-slate-950 border border-slate-700 aspect-[4/3] shadow-inner">
                    <video
                      ref={videoRef}
                      playsInline
                      muted
                      autoPlay
                      className="w-full h-full object-cover"
                    />

                    {/* Thai National ID Alignment Guide Overlay */}
                    <div className="absolute inset-0 pointer-events-none flex items-center justify-center p-4">
                      <div
                        ref={guideFrameRef}
                        className="w-[88%] max-w-[340px] aspect-[1.586/1] rounded-xl shadow-[0_0_0_9999px_rgba(2,6,23,0.52)] border border-emerald-400/80 relative"
                      >
                        {/* Corner Brackets */}
                        <span className="absolute -top-0.5 -left-0.5 w-5 h-5 border-t-[3px] border-l-[3px] border-emerald-400 rounded-tl-xl" />
                        <span className="absolute -top-0.5 -right-0.5 w-5 h-5 border-t-[3px] border-r-[3px] border-emerald-400 rounded-tr-xl" />
                        <span className="absolute -bottom-0.5 -left-0.5 w-5 h-5 border-b-[3px] border-l-[3px] border-emerald-400 rounded-bl-xl" />
                        <span className="absolute -bottom-0.5 -right-0.5 w-5 h-5 border-b-[3px] border-r-[3px] border-emerald-400 rounded-br-xl" />

                        {/* Smart Card Landmark Hints: Chip (left) & Portrait (bottom-right) */}
                        <div className="absolute left-[6%] top-[43%] w-[14%] h-[19%] rounded-sm border border-white/45 bg-white/5 flex items-center justify-center">
                          <span className="text-[7px] font-bold text-white/65 tracking-tight">ชิป</span>
                        </div>
                        <div className="absolute right-[3.5%] bottom-[9%] w-[21%] h-[42%] rounded-sm border border-emerald-300/60 bg-emerald-400/10 flex flex-col items-center justify-center gap-0.5">
                          <User className="w-3.5 h-3.5 text-emerald-200/75" />
                          <span className="text-[7px] font-bold text-emerald-100/80">รูปถ่าย</span>
                        </div>

                        {/* Top label inside frame */}
                        <div className="absolute inset-x-0 -top-6 flex justify-center">
                          <span className="px-2.5 py-0.5 rounded-full bg-slate-950/75 text-emerald-200 text-[10px] font-bold whitespace-nowrap backdrop-blur-xs border border-emerald-400/30">
                            จัดบัตรให้พอดีกรอบ • ถือให้นิ่ง
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Top-right Quick Camera Controls */}
                    <div className="absolute top-2.5 right-2.5 flex items-center gap-1.5">
                      {torchSupported && (
                        <button
                          type="button"
                          onClick={() => void handleToggleTorch()}
                          className={`min-h-[36px] px-2.5 py-1 rounded-xl text-[11px] font-bold flex items-center gap-1 backdrop-blur-md border cursor-pointer transition-colors ${
                            torchEnabled
                              ? 'bg-amber-400 text-slate-950 border-amber-300'
                              : 'bg-slate-900/75 text-white border-white/25 hover:bg-slate-900/90'
                          }`}
                        >
                          <Flashlight className="w-3.5 h-3.5" />
                          <span>{torchEnabled ? 'ปิดไฟ' : 'ไฟฉาย'}</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          void startLiveCamera(facingMode === 'environment' ? 'user' : 'environment')
                        }
                        className="min-h-[36px] px-2.5 py-1 rounded-xl text-[11px] font-bold flex items-center gap-1 backdrop-blur-md bg-slate-900/75 text-white border border-white/25 hover:bg-slate-900/90 cursor-pointer transition-colors"
                        title="สลับกล้องหน้า/หลัง"
                      >
                        <SwitchCamera className="w-3.5 h-3.5" />
                        <span>สลับกล้อง</span>
                      </button>
                    </div>
                  </div>

                  <p className="text-center text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                    {liveHint}
                  </p>

                  {/* Thumb-zone Action Controls */}
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        stopLiveCamera();
                        setStep('pick');
                      }}
                      className="min-h-[46px] px-3 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-bold text-xs cursor-pointer transition-colors"
                    >
                      กลับ
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        stopLiveCamera();
                        galleryInputRef.current?.click();
                      }}
                      className="min-h-[46px] px-3 rounded-xl bg-sky-50 hover:bg-sky-100 dark:bg-sky-950/60 dark:hover:bg-sky-900/60 text-sky-700 dark:text-sky-300 border border-sky-200 dark:border-sky-800 font-bold text-xs flex items-center gap-1 cursor-pointer transition-colors"
                      title="เลือกรูปจากอัลบั้มแทน"
                    >
                      <ImagePlus className="w-4 h-4 shrink-0" />
                      <span>อัลบั้ม</span>
                    </button>
                    <button
                      type="button"
                      disabled={!isCameraReady}
                      onClick={() => void handleCaptureLiveIdCard()}
                      className="flex-1 min-h-[46px] px-4 rounded-xl bg-gradient-to-r from-emerald-600 via-teal-600 to-emerald-700 hover:opacity-95 disabled:opacity-50 text-white font-black text-xs flex items-center justify-center gap-1.5 shadow-md shadow-emerald-600/25 cursor-pointer active:scale-[0.98] transition-all"
                    >
                      <Camera className="w-4 h-4 shrink-0" />
                      <span>ถ่ายและสแกนทันที</span>
                    </button>
                  </div>
                </>
              )}
            </div>
          )}

          {/* STEP 2: SCANNING / PROCESSING */}
          {step === 'scanning' && (
            <div className="py-2 space-y-3 text-center animate-fade-in">
              <div className="relative mx-auto max-w-[260px] aspect-[1.58/1] rounded-2xl overflow-hidden border-2 border-emerald-400/70 dark:border-emerald-500/60 bg-slate-100 dark:bg-slate-800 shadow-lg flex items-center justify-center">
                {previewUrl ? (
                  <img
                    src={previewUrl}
                    alt="ตัวอย่างบัตรประชาชน"
                    className="w-full h-full object-cover opacity-85"
                  />
                ) : (
                  <CreditCard className="w-10 h-10 text-slate-400" />
                )}
                <div className="absolute inset-0 bg-slate-950/45 backdrop-blur-[1px] flex flex-col items-center justify-center gap-1.5 text-white px-3">
                  <Loader2 className="w-7 h-7 animate-spin text-emerald-300" />
                  <span className="text-xs font-extrabold tracking-wide drop-shadow">
                    {scanStageText}
                    {scanElapsedSec > 0 ? ` (${scanElapsedSec} วินาที)` : ''}
                  </span>
                </div>
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                กำลังแยกชื่อ-สกุล วันเกิด เลขบัตร 13 หลัก และที่อยู่...
              </p>
            </div>
          )}

          {/* STEP 3: RECOVERABLE ERROR + INSTANT RETRY TOOLS */}
          {step === 'error' && (
            <div className="space-y-2.5 animate-fade-in">
              {previewUrl && (
                <div className="space-y-1.5">
                  <div className="mx-auto max-w-[230px] aspect-[1.58/1] rounded-xl overflow-hidden border border-rose-200 dark:border-rose-800/70 bg-slate-100 dark:bg-slate-800 shadow-xs">
                    <img
                      src={previewUrl}
                      alt="ภาพที่อัปโหลด"
                      className="w-full h-full object-contain"
                    />
                  </div>
                  <div className="flex items-center justify-center gap-2">
                    <button
                      type="button"
                      disabled={isTransformingRetry}
                      onClick={() => void handleRotatePreviewOnly()}
                      className="min-h-[36px] px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                    >
                      <RotateCw className="w-3.5 h-3.5" />
                      <span>หมุนภาพ 90°</span>
                    </button>
                    <button
                      type="button"
                      disabled={isTransformingRetry}
                      onClick={() =>
                        void handleRetryWithTransform({ rotateDeg: 0, enhanceContrast: true })
                      }
                      className="min-h-[36px] px-3 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 dark:bg-amber-950/60 dark:hover:bg-amber-900/60 text-amber-800 dark:text-amber-200 border border-amber-200 dark:border-amber-800 text-[11px] font-extrabold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                    >
                      <Contrast className="w-3.5 h-3.5" />
                      <span>เร่งความชัด & สแกนซ้ำ</span>
                    </button>
                  </div>
                </div>
              )}

              <div className="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800/70 flex items-start gap-2 text-xs text-rose-900 dark:text-rose-200">
                <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                <div className="space-y-0.5">
                  <div className="font-extrabold">ไม่สามารถอ่านข้อมูลบัตรได้</div>
                  <p className="text-[11px] leading-snug text-rose-800 dark:text-rose-200/90">
                    {errorMessage}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => void startLiveCamera('environment')}
                  className="min-h-[44px] py-2 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-xs flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                >
                  <ScanLine className="w-4 h-4" />
                  <span>เปิดกล้องสแกนใหม่</span>
                </button>
                <button
                  type="button"
                  onClick={() => galleryInputRef.current?.click()}
                  className="min-h-[44px] py-2 px-3 rounded-xl bg-sky-600 hover:bg-sky-700 text-white font-extrabold text-xs flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                >
                  <ImagePlus className="w-4 h-4" />
                  <span>เลือกรูปอื่น</span>
                </button>
              </div>

              <button
                type="button"
                onClick={handleOpenManualFallback}
                className="w-full min-h-[40px] py-2 px-3 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
              >
                <Pencil className="w-3.5 h-3.5" />
                <span>กรอกข้อมูลบัตรด้วยตนเอง</span>
              </button>
            </div>
          )}

          {/* STEP 4: REVIEW & EDIT */}
          {step === 'review' && (
            <div className="space-y-2.5 animate-fade-in">
              {(previewUrl || facePhotoUrl) && (
                <div className="p-2.5 rounded-2xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200/80 dark:border-slate-700/80 space-y-2.5">
                  <div className="flex items-center gap-3">
                    {previewUrl && (
                      <button
                        type="button"
                        onClick={() => void handleOpenManualCropInit()}
                        className="relative w-24 rounded-xl overflow-hidden border border-slate-200 dark:border-slate-700 shrink-0 bg-slate-200/60 dark:bg-slate-900 cursor-pointer group/thumb"
                        title="แตะเพื่อดูหรือปรับกรอบรูปลูกค้า"
                      >
                        <img
                          src={previewUrl}
                          alt="ภาพบัตรสำหรับเทียบตัวเลข"
                          className="w-full h-auto block"
                        />
                        {activeFaceBox && (
                          <div
                            className="absolute border-2 border-rose-500 shadow-[0_0_0_1px_rgba(255,255,255,0.85)] rounded-[3px] pointer-events-none transition-all duration-150"
                            style={{
                              left: `${activeFaceBox.xmin / 10}%`,
                              top: `${activeFaceBox.ymin / 10}%`,
                              width: `${(activeFaceBox.xmax - activeFaceBox.xmin) / 10}%`,
                              height: `${(activeFaceBox.ymax - activeFaceBox.ymin) / 10}%`,
                            }}
                          />
                        )}
                      </button>
                    )}
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="text-[11px] font-extrabold text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                        <span>
                          {usedLocalOcrFallback
                            ? 'อ่านด้วยระบบสำรองในเครื่องแล้ว — โปรดตรวจทานข้อมูล'
                            : hasPartialMissing
                            ? 'อ่านข้อมูลได้บางส่วน — โปรดตรวจหรือเติมให้ครบ'
                            : 'สแกนข้อมูลเรียบร้อย — โปรดตรวจทานก่อนบันทึก'}
                        </span>
                      </div>
                      {thaiExpiryDisplay && (
                        <div
                          className={`text-[10px] font-bold ${
                            expiredCard
                              ? 'text-rose-700 dark:text-rose-300'
                              : 'text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          วันบัตรหมดอายุ: {thaiExpiryDisplay}
                          {expiredCard ? ' (บัตรหมดอายุแล้ว!)' : ''}
                        </div>
                      )}
                      <div className="flex flex-wrap items-center gap-1.5">
                        {previewUrl && !facePhotoUrl && (
                          <button
                            type="button"
                            onClick={() => void handleOpenManualCropInit()}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 text-[10px] font-bold cursor-pointer"
                          >
                            <Crop className="w-3 h-3" />
                            <span>เลือกกรอบรูปลูกค้าเอง</span>
                          </button>
                        )}
                        {hasPartialMissing && previewUrl && (
                          <button
                            type="button"
                            disabled={isTransformingRetry}
                            onClick={() =>
                              void handleRetryWithTransform({
                                rotateDeg: 0,
                                enhanceContrast: true,
                              })
                            }
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-amber-50 hover:bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-200 border border-amber-200 dark:border-amber-800 text-[10px] font-bold cursor-pointer disabled:opacity-50"
                          >
                            <Contrast className="w-3 h-3" />
                            <span>เร่งความชัดสแกนซ้ำ</span>
                          </button>
                        )}
                      </div>
                    </div>
                  </div>

                  {facePhotoUrl && (
                    <div className="flex items-center justify-between gap-2.5 p-2.5 rounded-xl bg-white dark:bg-slate-900/90 border border-emerald-200/80 dark:border-emerald-800/60">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <img
                          src={facePhotoUrl}
                          alt="รูปใบหน้าจากบัตรประชาชน"
                          className={`w-16 h-16 rounded-2xl object-cover object-center border-2 shrink-0 transition-opacity ${
                            includeFacePhoto
                              ? 'border-emerald-400 dark:border-emerald-500 shadow-sm opacity-100'
                              : 'border-slate-300 dark:border-slate-700 opacity-40 grayscale'
                          }`}
                        />
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="text-[11.5px] font-extrabold text-slate-800 dark:text-slate-100">
                            <MarqueeText>รูปโปรไฟล์จากบัตรประชาชน</MarqueeText>
                          </div>
                          <div className="text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                            <MarqueeText>
                              {includeFacePhoto
                                ? isManualCrop
                                  ? 'ปรับกรอบด้วยตนเองแล้ว • พร้อมบันทึก'
                                  : isFaceRefined
                                  ? 'ตรวจจับใบหน้าแม่นยำ ✓ • พร้อมบันทึก'
                                  : 'จับกรอบอัตโนมัติ • พร้อมบันทึก'
                                : 'ปิดการแนบรูปโปรไฟล์ในเคสนี้'}
                            </MarqueeText>
                          </div>
                          {includeFacePhoto && Math.abs(fineRollDeg) >= 1.2 && !isManualCrop && (
                            <div className="text-[9.5px] text-slate-500 dark:text-slate-400">
                              <MarqueeText>ปรับแนวระดับใบหน้าตรงอัตโนมัติแล้ว</MarqueeText>
                            </div>
                          )}
                        </div>
                      </div>
                      <div className="flex flex-col sm:flex-row items-end sm:items-center gap-1.5 shrink-0">
                        {previewUrl && (
                          <button
                            type="button"
                            onClick={() => {
                              triggerHaptic('selection');
                              if (!showCropAdjuster && !activeFaceBox) {
                                void handleOpenManualCropInit();
                              } else {
                                setShowCropAdjuster((v) => !v);
                              }
                            }}
                            className={`px-2 py-1 rounded-lg text-[10px] font-bold border cursor-pointer transition-colors inline-flex items-center gap-1 whitespace-nowrap ${
                              showCropAdjuster
                                ? 'bg-sky-50 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300 border-sky-300 dark:border-sky-700'
                                : 'bg-slate-50 hover:bg-slate-100 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                            }`}
                            title="ขยับกรอบหรือซูมรูปใบหน้า"
                          >
                            <Crop className="w-3 h-3" />
                            <span>ปรับกรอบ</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            triggerHaptic('selection');
                            setIncludeFacePhoto((v) => !v);
                          }}
                          className={`px-2.5 py-1 rounded-lg text-[10.5px] font-bold border cursor-pointer transition-colors whitespace-nowrap ${
                            includeFacePhoto
                              ? 'bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/60 dark:hover:bg-emerald-900/60 text-emerald-800 dark:text-emerald-200 border-emerald-300 dark:border-emerald-700'
                              : 'bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                          }`}
                        >
                          {includeFacePhoto ? '✓ ใช้รูปนี้' : '+ เปิดใช้รูป'}
                        </button>
                      </div>
                    </div>
                  )}

                  {showCropAdjuster && previewUrl && activeFaceBox && (
                    <div className="p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-sky-200 dark:border-sky-800/70 space-y-2 animate-fade-in">
                      <div className="flex items-center justify-between gap-2 text-[10.5px]">
                        <div className="flex items-center gap-2 min-w-0">
                          {facePhotoUrl && (
                            <img
                              src={facePhotoUrl}
                              alt="ตัวอย่างรูปครอป"
                              className="w-9 h-9 rounded-lg object-cover object-center border border-emerald-400 shrink-0"
                            />
                          )}
                          <span className="font-extrabold text-sky-900 dark:text-sky-200 leading-tight">
                            ลากกรอบสีแดงหรือกดลูกศรเพื่อปรับตำแหน่งรูป
                          </span>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => void handleAiReDetectFace()}
                            disabled={isRefiningFaceManual}
                            className="text-[10px] font-bold text-sky-700 dark:text-sky-300 hover:underline cursor-pointer disabled:opacity-50 whitespace-nowrap inline-flex items-center gap-1"
                          >
                            {isRefiningFaceManual ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : (
                              <Sparkles className="w-3 h-3" />
                            )}
                            <span>{isRefiningFaceManual ? 'กำลังจับกรอบ...' : 'ตรวจจับใหม่'}</span>
                          </button>
                          {autoFaceBox && (
                            <button
                              type="button"
                              onClick={() => void handleResetAutoCrop()}
                              className="text-[10px] font-bold text-emerald-700 dark:text-emerald-300 hover:underline cursor-pointer whitespace-nowrap"
                            >
                              คืนค่าอัตโนมัติ
                            </button>
                          )}
                        </div>
                      </div>

                      <div
                        ref={cropStageRef}
                        onPointerDown={handleCropPointerDown}
                        onPointerMove={handleCropPointerMove}
                        onPointerUp={handleCropPointerUp}
                        onPointerCancel={handleCropPointerUp}
                        className="relative w-full rounded-xl overflow-hidden border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-950 touch-none select-none cursor-crosshair"
                      >
                        <img
                          src={previewUrl}
                          alt="ปรับตำแหน่งกรอบรูปลูกค้า"
                          draggable={false}
                          className="w-full h-auto block pointer-events-none"
                        />
                        <div
                          className="absolute border-2 border-rose-500 bg-rose-500/10 shadow-[0_0_0_9999px_rgba(15,23,42,0.35)] rounded pointer-events-none"
                          style={{
                            left: `${activeFaceBox.xmin / 10}%`,
                            top: `${activeFaceBox.ymin / 10}%`,
                            width: `${(activeFaceBox.xmax - activeFaceBox.xmin) / 10}%`,
                            height: `${(activeFaceBox.ymax - activeFaceBox.ymin) / 10}%`,
                          }}
                        />
                      </div>

                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => nudgeActiveBox(-12, 0)}
                            className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 cursor-pointer"
                            aria-label="เลื่อนซ้าย"
                          >
                            <ArrowLeft className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => nudgeActiveBox(0, -12)}
                            className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 cursor-pointer"
                            aria-label="เลื่อนขึ้น"
                          >
                            <ArrowUp className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => nudgeActiveBox(0, 12)}
                            className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 cursor-pointer"
                            aria-label="เลื่อนลง"
                          >
                            <ArrowDown className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => nudgeActiveBox(12, 0)}
                            className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 cursor-pointer"
                            aria-label="เลื่อนขวา"
                          >
                            <ArrowRight className="w-3.5 h-3.5" />
                          </button>
                        </div>

                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              setCropZoom((z) => Math.max(0.8, Number((z - 0.1).toFixed(2))))
                            }
                            className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 cursor-pointer"
                            aria-label="ซูมออก"
                          >
                            <ZoomOut className="w-3.5 h-3.5" />
                          </button>
                          <span className="text-[10px] font-bold tabular-nums text-slate-600 dark:text-slate-300 w-10 text-center">
                            {Math.round(cropZoom * 100)}%
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              setCropZoom((z) => Math.min(1.4, Number((z + 0.1).toFixed(2))))
                            }
                            className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 cursor-pointer"
                            aria-label="ซูมเข้า"
                          >
                            <ZoomIn className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setShowCropAdjuster(false)}
                            className="px-2.5 py-1 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-[10px] font-bold cursor-pointer"
                          >
                            เสร็จสิ้น
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {expiredCard && (
                <div className="p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/50 border border-amber-300 dark:border-amber-700/70 text-[11px] text-amber-900 dark:text-amber-200 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                  <span>
                    <strong>คำเตือน:</strong> บัตรประชาชนใบนี้ระบุวันหมดอายุ ({thaiExpiryDisplay}) ซึ่งเลยกำหนดแล้ว กรุณาตรวจสอบกับลูกค้าก่อนยื่นขอสินเชื่อ
                  </span>
                </div>
              )}

              {/* 1. Full Name */}
              <div>
                <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-200 mb-1 flex items-center gap-1.5">
                  <User className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  <span>ชื่อ-นามสกุล (จะกรอกลงช่องชื่อลูกค้าอัตโนมัติ)</span>
                </label>
                <input
                  type="text"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="เช่น นายสมชาย ใจดี"
                  className="w-full rounded-xl px-3 py-2 text-xs font-bold text-slate-900 dark:text-slate-100 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 focus:border-emerald-500 focus:outline-none"
                />
              </div>

              {/* 2. 13-digit National ID + Live Mod-11 validation */}
              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label className="text-[11px] font-bold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                    <CreditCard className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                    <span>เลขประจำตัวประชาชน 13 หลัก</span>
                  </label>
                  {idDigits ? (
                    idValidation.isValid ? (
                      <span className="text-[10px] font-extrabold text-emerald-700 dark:text-emerald-300 flex items-center gap-1">
                        <CheckCircle2 className="w-3 h-3" /> ถูกต้องครบ 13 หลัก
                      </span>
                    ) : (
                      <span className="text-[10px] font-bold text-amber-700 dark:text-amber-300 flex items-center gap-1">
                        <AlertTriangle className="w-3 h-3" /> ควรตรวจทาน
                      </span>
                    )
                  ) : null}
                </div>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={17}
                  value={formatThaiIdDisplay(idDigits)}
                  onChange={(e) => setIdDigits(normalizeThaiIdDigits(e.target.value))}
                  placeholder="X-XXXX-XXXXX-XX-X"
                  className={`w-full rounded-xl px-3 py-2 text-sm font-mono font-black tracking-wider tabular-nums outline-none border ${
                    idDigits && !idValidation.isValid
                      ? 'bg-amber-50/70 dark:bg-amber-950/40 border-amber-300 dark:border-amber-700 text-amber-950 dark:text-amber-100'
                      : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 focus:border-emerald-500'
                  }`}
                />
                {idDigits && !idValidation.isValid && idValidation.reason && (
                  <p className="text-[10px] text-amber-700 dark:text-amber-300 mt-1">
                    {idValidation.reason}
                  </p>
                )}
              </div>

              {/* 3. Birth Date & Auto-Calculated Age */}
              <div className="grid grid-cols-12 gap-2.5">
                <div className="col-span-7">
                  <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-200 mb-1 flex items-center gap-1.5">
                    <Calendar className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                    <span>วันเกิด {thaiBirthDisplay ? `(${thaiBirthDisplay})` : '(ค.ศ.)'}</span>
                  </label>
                  <input
                    type="date"
                    value={birthDateIso}
                    onChange={(e) => handleBirthDateChange(e.target.value)}
                    className="w-full rounded-xl px-3 py-2 text-xs font-bold text-slate-900 dark:text-slate-100 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 focus:border-emerald-500 focus:outline-none dark:[color-scheme:dark] tabular-nums"
                  />
                </div>
                <div className="col-span-5">
                  <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-200 mb-1">
                    อายุคำนวณได้ (ปี)
                  </label>
                  <input
                    type="number"
                    min="0"
                    max="99"
                    value={ageInput}
                    onChange={(e) => setAgeInput(e.target.value)}
                    placeholder="เช่น 28"
                    className="w-full rounded-xl px-3 py-2 text-xs font-black text-emerald-800 dark:text-emerald-200 bg-emerald-50/70 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-700/70 focus:border-emerald-500 focus:outline-none tabular-nums"
                  />
                </div>
              </div>

              {/* 4. Address on ID Card */}
              <div>
                <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-200 mb-1 flex items-center gap-1.5">
                  <MapPin className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  <span>ที่อยู่ตามบัตรประชาชน (เก็บในเคสเท่านั้น)</span>
                </label>
                <textarea
                  rows={2}
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  placeholder="บ้านเลขที่ หมู่ ซอย ถนน ตำบล/แขวง อำเภอ/เขต จังหวัด"
                  className="w-full rounded-xl px-3 py-1.5 text-xs font-semibold text-slate-900 dark:text-slate-100 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 focus:border-emerald-500 focus:outline-none leading-snug"
                />
              </div>

              {errorMessage && (
                <div className="p-2 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-[11px] font-bold text-rose-700 dark:text-rose-200">
                  {errorMessage}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-3.5 py-2.5 bg-slate-50 dark:bg-slate-800/70 border-t border-slate-200/80 dark:border-slate-800 flex items-center justify-between gap-2 shrink-0">
          {step === 'review' ? (
            <>
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('light');
                  setStep('pick');
                }}
                className="min-h-[42px] px-3 py-1.5 rounded-xl bg-slate-200 hover:bg-slate-300 dark:bg-slate-700 dark:hover:bg-slate-600 text-slate-700 dark:text-slate-200 font-bold text-xs flex items-center gap-1.5 cursor-pointer transition-colors"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>สแกนใหม่</span>
              </button>
              <button
                type="button"
                onClick={handleConfirmApply}
                className="flex-1 min-h-[42px] py-2 px-4 rounded-xl bg-gradient-to-r from-emerald-600 via-teal-600 to-emerald-700 hover:from-emerald-700 hover:to-teal-700 text-white font-black text-xs flex items-center justify-center gap-1.5 shadow-md shadow-emerald-600/25 cursor-pointer active:scale-[0.98] transition-all"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>ยืนยันนำข้อมูลใส่เคส</span>
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={handleOpenManualFallback}
                className="min-h-[36px] text-[11px] font-bold text-slate-500 hover:text-emerald-700 dark:text-slate-400 dark:hover:text-emerald-300 cursor-pointer transition-colors"
              >
                กรอกเองโดยไม่สแกน
              </button>
              <button
                type="button"
                onClick={handleClose}
                className="min-h-[36px] px-3.5 py-1.5 rounded-xl bg-slate-200 hover:bg-slate-300 dark:bg-slate-700 dark:hover:bg-slate-600 text-slate-700 dark:text-slate-200 font-bold text-xs cursor-pointer transition-colors"
              >
                ปิด
              </button>
            </>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
};
