import React, { useEffect, useRef, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  CreditCard,
  AlertTriangle,
  ImagePlus,
  Loader2,
  MapPin,
  RotateCcw,
  ScanLine,
  ShieldCheck,
  Sparkles,
  User,
  X,
  Calendar,
  Pencil,
  Crop,
  ArrowUp,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useModalTransition } from '../hooks/useModalTransition';
import { triggerHaptic } from '../utils/haptics';
import { MarqueeText } from './MarqueeText';
import {
  FaceBoundingBox,
  ThaiIdScanData,
  calculateAgeFromIsoDate,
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
  validateThaiNationalId,
} from '../utils/thaiIdUtils';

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

type ScannerStep = 'pick' | 'scanning' | 'review' | 'error';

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

  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const cropStageRef = useRef<HTMLDivElement | null>(null);
  const dragStateRef = useRef<{
    startX: number;
    startY: number;
    originBox: FaceBoundingBox;
  } | null>(null);

  const { shouldRender, isClosing, backdropAnimClass, sheetAnimClass } =
    useModalTransition(isOpen, onClose);

  useEffect(() => {
    if (isOpen) {
      setStep('pick');
      setScanElapsedSec(0);
      setPreviewUrl(null);
      setPortraitSourceUrl(null);
      setErrorMessage('');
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
    } else {
      abortControllerRef.current?.abort();
      abortControllerRef.current = null;
    }
  }, [isOpen]);

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
    };
  }, []);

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

  const handleFileSelected = async (file?: File) => {
    if (!file) return;
    triggerHaptic('light');
    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;
    let didTimeout = false;
    const timeoutId = window.setTimeout(() => {
      didTimeout = true;
      controller.abort();
    }, 28000);

    setStep('scanning');
    setScanElapsedSec(0);
    setErrorMessage('');
    setScanStageText('กำลังย่อขนาดภาพ...');

    try {
      const compressed = await compressImageForIdScan(file);
      if (controller.signal.aborted) return;

      setPreviewUrl(compressed.previewDataUrl);
      setPortraitSourceUrl(compressed.portraitSourceDataUrl);
      setScanStageText('กำลังอ่านข้อมูลจากบัตรประชาชน...');

      const response = await fetch('/api/scan-id-card', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imageBase64: compressed.base64,
          mimeType: compressed.mimeType,
        }),
        signal: controller.signal,
      });

      const json = (await response.json().catch(() => null)) as
        | { ok?: boolean; error?: string; data?: ThaiIdScanData }
        | null;

      if (controller.signal.aborted) return;

      if (!response.ok || !json?.ok || !json.data) {
        triggerHaptic('warning');
        setErrorMessage(
          json?.error ||
            'ไม่สามารถอ่านข้อมูลจากภาพได้ กรุณาลองถ่ายใหม่ในที่สว่างและไม่สะท้อนแสง'
        );
        setStep('error');
        return;
      }

      const d = json.data;
      const cleanedDigits = normalizeThaiIdDigits(d.idNumber);
      const computedAge = calculateAgeFromIsoDate(d.dateOfBirthIso);
      const detectedOrientation = typeof d.cardOrientationDeg === 'number' ? d.cardOrientationDeg : 0;
      const detectedCardBox = d.cardBox || null;
      let detectedFaceBox: FaceBoundingBox | null =
        d.faceBox || deriveFaceBoxFromCardBox(detectedCardBox, detectedOrientation);
      let detectedHeadBox: FaceBoundingBox | null = d.headBox || null;
      let detectedRollDeg = 0;
      let refinedByAi = Boolean(d.faceBox);

      const hiResSource = compressed.portraitSourceDataUrl || compressed.previewDataUrl;

      // Fast path: Stage 1 already returned card-validated portrait rectangle -> crop immediately without extra network wait!
      let croppedFace = detectedFaceBox
        ? await cropIdCardFacePortrait(hiResSource, detectedFaceBox, {
            headBox: detectedHeadBox,
            cardOrientationDeg: detectedOrientation,
            fineRollDeg: detectedRollDeg,
            zoom: 1,
          })
        : undefined;

      // Fallback 1 (local, ~25ms): browser native FaceDetector if Stage 1 had neither faceBox nor cardBox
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

      // Fallback 2 (on-demand AI patch refine): ONLY run /api/refine-id-face when Stage 1 + browser detector couldn't locate portrait
      if (!croppedFace && !controller.signal.aborted) {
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
              const refineRes = await fetch('/api/refine-id-face', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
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
                  detectedRollDeg =
                    typeof refineJson.data.rollDeg === 'number' &&
                    Number.isFinite(refineJson.data.rollDeg)
                      ? refineJson.data.rollDeg
                      : 0;
                  refinedByAi = true;
                  croppedFace = await cropIdCardFacePortrait(hiResSource, detectedFaceBox, {
                    headBox: detectedHeadBox,
                    cardOrientationDeg: detectedOrientation,
                    fineRollDeg: detectedRollDeg,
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

      if (controller.signal.aborted) return;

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
      setFineRollDeg(detectedRollDeg);
      setIsFaceRefined(refinedByAi);
      setActiveFaceBox(detectedFaceBox);
      setIsManualCrop(false);
      setShowCropAdjuster(false);
      setCropZoom(1);
      setFacePhotoUrl(croppedFace || '');
      setIncludeFacePhoto(Boolean(croppedFace));

      triggerHaptic('success');
      setStep('review');
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        if (!didTimeout) return;
        triggerHaptic('warning');
        setErrorMessage(
          'การสแกนใช้เวลานานเกินกำหนด กรุณาลองถ่ายใหม่ในที่สว่างหรือเช็กสัญญาณอินเทอร์เน็ต'
        );
        setStep('error');
        return;
      }
      triggerHaptic('warning');
      setErrorMessage(
        err instanceof Error && err.message
          ? err.message
          : 'เกิดข้อผิดพลาดในการเชื่อมต่อเซิร์ฟเวอร์ กรุณาลองใหม่อีกครั้ง'
      );
      setStep('error');
    } finally {
      window.clearTimeout(timeoutId);
    }
  };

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
      const refineRes = await fetch('/api/refine-id-face', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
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
    onClose();
  };

  if (!shouldRender) return null;

  const idValidation = validateThaiNationalId(idDigits);
  const expiredCard = isThaiIdExpired(expiryDateIso, isLifetimeCard);
  const thaiBirthDisplay = formatThaiDateFromIso(birthDateIso);
  const thaiExpiryDisplay = isLifetimeCard
    ? 'ตลอดชีพ'
    : formatThaiDateFromIso(expiryDateIso);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="สแกนบัตรประชาชน"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isClosing) {
          onClose();
        }
      }}
      className={`fixed inset-0 z-[72] flex items-center justify-center p-2 sm:p-4 pb-[max(0.5rem,env(safe-area-inset-bottom))] bg-slate-950/75 backdrop-blur-sm overflow-y-auto overscroll-contain ${backdropAnimClass}`}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={`w-full max-w-md max-h-[calc(100dvh-1rem)] sm:max-h-[calc(100dvh-2rem)] min-h-0 my-auto bg-white dark:bg-slate-900 rounded-[24px] shadow-2xl border border-emerald-200/80 dark:border-slate-700/80 flex flex-col overflow-hidden relative ${sheetAnimClass}`}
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
                <MarqueeText>ดึงชื่อ อายุ เลข 13 หลัก และที่อยู่ลงในเคส</MarqueeText>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-7 h-7 rounded-full bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-500 dark:text-slate-300 flex items-center justify-center transition-colors cursor-pointer shrink-0"
            aria-label="ปิดหน้าต่างสแกนบัตร"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-2.5 overscroll-contain">
          {/* STEP 1: PICK CAMERA OR GALLERY */}
          {step === 'pick' && (
            <div className="space-y-2.5 animate-fade-in">
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('selection');
                    cameraInputRef.current?.click();
                  }}
                  className="group p-2.5 rounded-2xl bg-gradient-to-br from-emerald-50 via-teal-50/70 to-white dark:from-emerald-950/60 dark:via-teal-950/40 dark:to-slate-900 border border-emerald-200 dark:border-emerald-800/70 hover:border-emerald-400 dark:hover:border-emerald-500 text-left transition-all cursor-pointer active:scale-[0.98] shadow-xs flex items-center gap-2"
                >
                  <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-emerald-500 to-teal-600 text-white flex items-center justify-center shadow-sm shadow-emerald-500/25 shrink-0 group-hover:scale-105 transition-transform">
                    <Camera className="w-4 h-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="font-black text-xs text-slate-900 dark:text-slate-100 leading-tight">
                      <MarqueeText>เปิดกล้องถ่าย</MarqueeText>
                    </div>
                    <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5 leading-tight">
                      <MarqueeText>ถ่ายบัตรตัวจริง</MarqueeText>
                    </p>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('selection');
                    galleryInputRef.current?.click();
                  }}
                  className="group p-2.5 rounded-2xl bg-gradient-to-br from-sky-50 via-cyan-50/70 to-white dark:from-sky-950/60 dark:via-cyan-950/40 dark:to-slate-900 border border-sky-200 dark:border-sky-800/70 hover:border-sky-400 dark:hover:border-sky-500 text-left transition-all cursor-pointer active:scale-[0.98] shadow-xs flex items-center gap-2"
                >
                  <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-sky-500 to-indigo-600 text-white flex items-center justify-center shadow-sm shadow-sky-500/25 shrink-0 group-hover:scale-105 transition-transform">
                    <ImagePlus className="w-4 h-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="font-black text-xs text-slate-900 dark:text-slate-100 leading-tight">
                      <MarqueeText>จากคลังภาพ</MarqueeText>
                    </div>
                    <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5 leading-tight">
                      <MarqueeText>รูปจากแชท / LINE</MarqueeText>
                    </p>
                  </div>
                </button>
              </div>

              {/* Photo Tips */}
              <div className="px-2.5 py-2 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/80 space-y-1 text-[10.5px] text-slate-600 dark:text-slate-300">
                <div className="font-extrabold text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <span>เคล็ดลับให้อ่านแม่นยำ</span>
                </div>
                <ul className="space-y-0.5 pl-4 list-disc text-slate-500 dark:text-slate-400 leading-snug">
                  <li>วางบัตรบนพื้นเรียบ เห็นครบทั้ง 4 มุม</li>
                  <li>แสงสว่างพอ ไม่มีเงาสะท้อนทับตัวเลข</li>
                  <li>ระวังนิ้วบังเลขบัตร วันเกิด หรือที่อยู่</li>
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

          {/* STEP 2: SCANNING / PROCESSING */}
          {step === 'scanning' && (
            <div className="py-2 space-y-3 text-center animate-fade-in">
              <div className="relative mx-auto max-w-[240px] aspect-[1.58/1] rounded-2xl overflow-hidden border-2 border-emerald-400/70 dark:border-emerald-500/60 bg-slate-100 dark:bg-slate-800 shadow-lg flex items-center justify-center">
                {previewUrl ? (
                  <img
                    src={previewUrl}
                    alt="ตัวอย่างบัตรประชาชน"
                    className="w-full h-full object-cover opacity-80"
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

          {/* STEP 3: RECOVERABLE ERROR */}
          {step === 'error' && (
            <div className="space-y-2.5 animate-fade-in">
              {previewUrl && (
                <div className="mx-auto max-w-[210px] aspect-[1.58/1] rounded-xl overflow-hidden border border-rose-200 dark:border-rose-800/70 bg-slate-100 dark:bg-slate-800 shadow-xs">
                  <img
                    src={previewUrl}
                    alt="ภาพที่อัปโหลด"
                    className="w-full h-full object-cover"
                  />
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
                  onClick={() => cameraInputRef.current?.click()}
                  className="py-2 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-xs flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                >
                  <Camera className="w-3.5 h-3.5" />
                  <span>ถ่ายรูปใหม่</span>
                </button>
                <button
                  type="button"
                  onClick={() => galleryInputRef.current?.click()}
                  className="py-2 px-3 rounded-xl bg-sky-600 hover:bg-sky-700 text-white font-extrabold text-xs flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                >
                  <ImagePlus className="w-3.5 h-3.5" />
                  <span>เลือกรูปอื่น</span>
                </button>
              </div>

              <button
                type="button"
                onClick={handleOpenManualFallback}
                className="w-full py-2 px-3 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
              >
                <Pencil className="w-3.5 h-3.5" />
                <span>กรอกข้อมูลบัตรด้วยตนเอง</span>
              </button>
            </div>
          )}

          {/* STEP 4: REVIEW & EDIT */}
          {step === 'review' && (
            <div className="space-y-2.5 animate-fade-in">
              {/* Compact reference thumbnail + detected red portrait overlay + interactive fine-tune + expiry badge */}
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
                        <span>สแกนข้อมูลเรียบร้อย — โปรดตรวจทานก่อนบันทึก</span>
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
                className="px-3 py-1.5 rounded-xl bg-slate-200 hover:bg-slate-300 dark:bg-slate-700 dark:hover:bg-slate-600 text-slate-700 dark:text-slate-200 font-bold text-xs flex items-center gap-1.5 cursor-pointer transition-colors"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>สแกนใหม่</span>
              </button>
              <button
                type="button"
                onClick={handleConfirmApply}
                className="flex-1 py-2 px-4 rounded-xl bg-gradient-to-r from-emerald-600 via-teal-600 to-emerald-700 hover:from-emerald-700 hover:to-teal-700 text-white font-black text-xs flex items-center justify-center gap-1.5 shadow-md shadow-emerald-600/25 cursor-pointer active:scale-[0.98] transition-all"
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
                className="text-[11px] font-bold text-slate-500 hover:text-emerald-700 dark:text-slate-400 dark:hover:text-emerald-300 cursor-pointer transition-colors"
              >
                กรอกเองโดยไม่สแกน
              </button>
              <button
                type="button"
                onClick={onClose}
                className="px-3.5 py-1.5 rounded-xl bg-slate-200 hover:bg-slate-300 dark:bg-slate-700 dark:hover:bg-slate-600 text-slate-700 dark:text-slate-200 font-bold text-xs cursor-pointer transition-colors"
              >
                ปิด
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
