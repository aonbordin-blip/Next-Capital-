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
  Maximize2,
  Pencil,
  RotateCcw,
  RotateCw,
  ScanLine,
  ShieldCheck,
  Sparkles,
  SwitchCamera,
  User,
  UserPlus,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useModalTransition } from '../hooks/useModalTransition';
import { triggerHaptic } from '../utils/haptics';
import { MarqueeText } from './MarqueeText';
import {
  FaceBoundingBox,
  FacePoint,
  PreparedIdScanImage,
  ThaiIdScanData,
  calculateAgeFromIsoDate,
  captureIdCardFrameFromVideo,
  compressImageForIdScan,
  cropIdCardFacePortrait,
  deriveFaceBoxFromCardBox,
  detectFaceBoxViaBrowser,
  formatThaiDateFromIso,
  formatThaiIdDisplay,
  isThaiIdExpired,
  normalizeThaiIdDigits,
  prepareDataUrlForIdScan,
  validateThaiNationalId,
} from '../utils/thaiIdUtils';
import {
  detectLocalFaceAndPortrait,
  runLocalThaiIdOcrFallback,
} from '../utils/thaiIdLocalOcr';

export interface AppliedThaiIdData {
  fullName: string;
  idCard: string;
  address: string;
  birthDateIso: string;
  age: string;
  phone?: string;
  occupation?: string;
  income?: string;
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
  const [isExtractingPortraitOnly, setIsExtractingPortraitOnly] = useState<boolean>(false);

  // Live camera state
  const [liveHint, setLiveHint] = useState<string>('กำลังเปิดกล้อง...');
  const [cameraIssue, setCameraIssue] = useState<string>('');
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [liveCaptureMode, setLiveCaptureMode] = useState<'card' | 'full'>('card');
  const [torchSupported, setTorchSupported] = useState<boolean>(false);
  const [torchEnabled, setTorchEnabled] = useState<boolean>(false);
  const [isCameraReady, setIsCameraReady] = useState<boolean>(false);

  // Editable review state
  const [fullName, setFullName] = useState<string>('');
  const [idDigits, setIdDigits] = useState<string>('');
  const [birthDateIso, setBirthDateIso] = useState<string>('');
  const [ageInput, setAgeInput] = useState<string>('');
  const [address, setAddress] = useState<string>('');
  const [sourceLabelTh, setSourceLabelTh] = useState<string>('');
  const [confidenceNote, setConfidenceNote] = useState<string>('');
  const [expiryDateIso, setExpiryDateIso] = useState<string>('');
  const [isLifetimeCard, setIsLifetimeCard] = useState<boolean>(false);
  const [facePhotoUrl, setFacePhotoUrl] = useState<string>('');
  const [includeFacePhoto, setIncludeFacePhoto] = useState<boolean>(true);
  const [autoFaceBox, setAutoFaceBox] = useState<FaceBoundingBox | null>(null);
  const [autoHeadBox, setAutoHeadBox] = useState<FaceBoundingBox | null>(null);
  const [autoEyeMidpoint, setAutoEyeMidpoint] = useState<FacePoint | null>(null);
  const [autoCardBox, setAutoCardBox] = useState<FaceBoundingBox | null>(null);
  const [cardOrientationDeg, setCardOrientationDeg] = useState<number>(0);
  const [isFaceCenteredAuto, setIsFaceCenteredAuto] = useState<boolean>(false);
  const [activeFaceBox, setActiveFaceBox] = useState<FaceBoundingBox | null>(null);
  const [isManualCrop, setIsManualCrop] = useState<boolean>(false);
  const [showCropAdjuster, setShowCropAdjuster] = useState<boolean>(false);
  const [cropZoom, setCropZoom] = useState<number>(1);
  const [isRefiningFaceManual, setIsRefiningFaceManual] = useState<boolean>(false);
  const [isTransformingRetry, setIsTransformingRetry] = useState<boolean>(false);
  const [lastCardFramedHint, setLastCardFramedHint] = useState<boolean>(false);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const guideFrameRef = useRef<HTMLDivElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);
  const portraitInputRef = useRef<HTMLInputElement | null>(null);
  const scanRunIdRef = useRef<number>(0);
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
    scanRunIdRef.current += 1;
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
      setLiveCaptureMode('card');
      setLastCardFramedHint(false);
      setFullName('');
      setIdDigits('');
      setBirthDateIso('');
      setAgeInput('');
      setAddress('');
      setSourceLabelTh('');
      setConfidenceNote('');
      setExpiryDateIso('');
      setIsLifetimeCard(false);
      setFacePhotoUrl('');
      setIncludeFacePhoto(true);
      setAutoFaceBox(null);
      setAutoHeadBox(null);
      setAutoEyeMidpoint(null);
      setAutoCardBox(null);
      setCardOrientationDeg(0);
      setIsFaceCenteredAuto(false);
      setActiveFaceBox(null);
      setIsManualCrop(false);
      setShowCropAdjuster(false);
      setCropZoom(1);
    } else {
      stopLiveCamera();
      scanRunIdRef.current += 1;
    }
  }, [isOpen, stopLiveCamera]);

  useEffect(() => {
    return () => {
      stopLiveCamera();
      scanRunIdRef.current += 1;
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

  const applyScannedResultToReview = useCallback(
    async (scannedData: ThaiIdScanData, hiResSource: string | null, runId: number) => {
      const cleanedDigits = normalizeThaiIdDigits(scannedData.idNumber);
      const computedAge = calculateAgeFromIsoDate(scannedData.dateOfBirthIso);
      const detectedOrientation =
        typeof scannedData.cardOrientationDeg === 'number'
          ? scannedData.cardOrientationDeg
          : 0;
      const detectedCardBox = scannedData.cardBox || null;
      let detectedFaceBox: FaceBoundingBox | null =
        scannedData.faceBox ||
        deriveFaceBoxFromCardBox(detectedCardBox, detectedOrientation) ||
        null;
      const detectedHeadBox: FaceBoundingBox | null = scannedData.headBox || null;
      const detectedEyeMidpoint: FacePoint | null = scannedData.eyeMidpoint || null;
      const autoCentered =
        scannedData.faceBoxSource === 'local' &&
        Boolean(detectedFaceBox && (detectedHeadBox || detectedEyeMidpoint));

      let croppedFace =
        hiResSource && detectedFaceBox
          ? await cropIdCardFacePortrait(hiResSource, detectedFaceBox, {
              headBox: detectedHeadBox,
              eyeMidpoint: detectedEyeMidpoint,
              cardOrientationDeg: detectedOrientation,
              zoom: 1,
            })
          : undefined;

      if (hiResSource && !croppedFace && !detectedFaceBox) {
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
            croppedFace = browserCrop;
          }
        }
      }

      if (scanRunIdRef.current !== runId) return;

      setSourceLabelTh(scannedData.sourceLabelTh || 'บัตรประชาชน (สแกนในเครื่อง)');
      setConfidenceNote(scannedData.confidenceNoteTh || '');
      setFullName(scannedData.fullNameTh || '');
      setIdDigits(cleanedDigits);
      setBirthDateIso(scannedData.dateOfBirthIso || '');
      setAgeInput(computedAge !== null ? String(computedAge) : '');
      setAddress(scannedData.addressTh || '');
      setExpiryDateIso(scannedData.expiryDateIso || '');
      setIsLifetimeCard(Boolean(scannedData.isLifetime));
      setAutoFaceBox(detectedFaceBox);
      setAutoHeadBox(detectedHeadBox);
      setAutoEyeMidpoint(detectedEyeMidpoint);
      setAutoCardBox(detectedCardBox);
      setCardOrientationDeg(detectedOrientation);
      setIsFaceCenteredAuto(autoCentered);
      setActiveFaceBox(detectedFaceBox);
      setIsManualCrop(false);
      setShowCropAdjuster(false);
      setCropZoom(1);
      setFacePhotoUrl(croppedFace || '');
      setIncludeFacePhoto(Boolean(croppedFace));

      triggerHaptic('success');
      setStep('review');
    },
    []
  );

  const runLocalScanOnPrepared = useCallback(
    async (
      prepared: PreparedIdScanImage,
      options?: { hintIsCardFramed?: boolean; enhanceContrast?: boolean }
    ) => {
      const runId = ++scanRunIdRef.current;
      const hiResSource = prepared.portraitSourceDataUrl || prepared.previewDataUrl;

      setPreviewUrl(prepared.previewDataUrl);
      setPortraitSourceUrl(hiResSource);
      setLastCardFramedHint(Boolean(options?.hintIsCardFramed));
      setStep('scanning');
      setScanElapsedSec(0);
      setErrorMessage('');
      setScanStageText('กำลังตรวจหาขอบบัตรและเตรียมภาพ...');

      try {
        const localRes = await runLocalThaiIdOcrFallback(
          hiResSource,
          (progressMsg) => {
            if (scanRunIdRef.current === runId) {
              setScanStageText(progressMsg);
            }
          },
          {
            hintIsCardFramed: options?.hintIsCardFramed,
            enhanceContrast: options?.enhanceContrast,
          }
        );

        if (scanRunIdRef.current !== runId) return;

        const ld = localRes.data;
        const hasAnyUsefulData =
          normalizeThaiIdDigits(ld.idNumber).length >= 6 ||
          Boolean(ld.fullNameTh) ||
          Boolean(ld.addressTh) ||
          Boolean(ld.dateOfBirthIso) ||
          Boolean(ld.faceBox);

        if (!hasAnyUsefulData) {
          triggerHaptic('warning');
          setErrorMessage(
            'ยังอ่านข้อมูลจากภาพได้ไม่ชัดเจน ลองกด "หมุนภาพ 90°" หรือ "เร่งความชัด & สแกนซ้ำ" หรือถ่ายให้แสงสว่างขึ้นและหลีกเลี่ยงเงาสะท้อน'
          );
          setStep('error');
          return;
        }

        await applyScannedResultToReview(ld, hiResSource, runId);
      } catch (err) {
        if (scanRunIdRef.current !== runId) return;
        triggerHaptic('warning');
        setErrorMessage(
          err instanceof Error && err.message
            ? `เกิดข้อผิดพลาดระหว่างประมวลผลภาพในเครื่อง: ${err.message}`
            : 'ไม่สามารถประมวลผลภาพในเครื่องได้ กรุณาลองเลือกภาพใหม่หรือกรอกข้อมูลด้วยตนเอง'
        );
        setStep('error');
      }
    },
    [applyScannedResultToReview]
  );

  const handleSeparatePortraitSelected = useCallback(async (file?: File) => {
    if (!file) return;
    triggerHaptic('light');
    setIsExtractingPortraitOnly(true);
    setErrorMessage('');
    try {
      const compressed = await compressImageForIdScan(file, { enhanceContrast: false });
      const hiRes = compressed.portraitSourceDataUrl || compressed.previewDataUrl;

      let foundFaceBox: FaceBoundingBox | null = await detectFaceBoxViaBrowser(hiRes, 0, null);
      if (!foundFaceBox) {
        foundFaceBox = { ymin: 60, xmin: 120, ymax: 940, xmax: 880 };
      }

      const cropped = await cropIdCardFacePortrait(hiRes, foundFaceBox, {
        cardOrientationDeg: 0,
        zoom: 1,
      });

      if (cropped) {
        setPreviewUrl((prev) => prev || compressed.previewDataUrl);
        setPortraitSourceUrl((prev) => prev || hiRes);
        setAutoFaceBox(foundFaceBox);
        setAutoHeadBox(null);
        setAutoEyeMidpoint(null);
        setActiveFaceBox(foundFaceBox);
        setCardOrientationDeg(0);
        setIsFaceCenteredAuto(false);
        setIsManualCrop(false);
        setCropZoom(1);
        setFacePhotoUrl(cropped);
        setIncludeFacePhoto(true);
        triggerHaptic('success');
      }
    } catch {
      setErrorMessage('ไม่สามารถดึงรูปบุคคลจากไฟล์ที่เลือกได้ กรุณาลองรูปอื่น');
    } finally {
      setIsExtractingPortraitOnly(false);
    }
  }, []);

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
        await runLocalScanOnPrepared(compressed, {
          hintIsCardFramed: false,
          enhanceContrast,
        });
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
    [runLocalScanOnPrepared, stopLiveCamera]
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
      const captured = captureIdCardFrameFromVideo(
        v,
        liveCaptureMode === 'card' ? guideFrameRef.current : null,
        liveCaptureMode
      );
      stopLiveCamera();
      await runLocalScanOnPrepared(captured, {
        hintIsCardFramed: liveCaptureMode === 'card',
      });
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

  const handleRotatePreviewAndScan = async () => {
    const source = portraitSourceUrl || previewUrl;
    if (!source || isTransformingRetry) return;
    triggerHaptic('selection');
    setIsTransformingRetry(true);
    try {
      const rotated = await prepareDataUrlForIdScan(source, { rotateDeg: 90 });
      await runLocalScanOnPrepared(rotated, { hintIsCardFramed: lastCardFramedHint });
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
      await runLocalScanOnPrepared(prepared, {
        hintIsCardFramed: lastCardFramedHint,
        enhanceContrast: opts.enhanceContrast,
      });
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
      eyeMidpoint: isManualCrop ? null : autoEyeMidpoint,
      cardOrientationDeg,
      innerInsetRatio: isManualCrop ? 0.01 : 0.015,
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
    autoEyeMidpoint,
    cardOrientationDeg,
  ]);

  const nudgeActiveBox = (dx: number, dy: number) => {
    setActiveFaceBox((prev) => {
      const base: FaceBoundingBox = prev || {
        ymin: 468,
        xmin: 742,
        ymax: 918,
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
      eyeMidpoint: autoEyeMidpoint,
      cardOrientationDeg,
      zoom: 1,
    });
    if (url) {
      setFacePhotoUrl(url);
      setIncludeFacePhoto(true);
    }
  };

  const handleLocalReDetectFace = async () => {
    const cropSource = portraitSourceUrl || previewUrl;
    if (!cropSource || isRefiningFaceManual) return;
    triggerHaptic('light');
    setIsRefiningFaceManual(true);
    try {
      const normDeg =
        cardOrientationDeg === 90 || cardOrientationDeg === 180 || cardOrientationDeg === 270
          ? cardOrientationDeg
          : 0;
      const isDigitalDoc = sourceLabelTh.includes('เอกสาร');
      const result = await detectLocalFaceAndPortrait(
        cropSource,
        normDeg,
        isDigitalDoc ? null : autoCardBox,
        {
          isCardFramed: !isDigitalDoc && lastCardFramedHint,
          isDigitalDocument: isDigitalDoc,
          overrideSlotHint: isDigitalDoc ? undefined : activeFaceBox || autoFaceBox,
        }
      );

      if (result.faceBox) {
        setAutoFaceBox(result.faceBox);
        setAutoHeadBox(result.headBox || null);
        setAutoEyeMidpoint(result.eyeMidpoint || null);
        setIsFaceCenteredAuto(result.faceBoxSource === 'local');
        setIsManualCrop(false);
        setCropZoom(1);
        setActiveFaceBox(result.faceBox);
        const url = await cropIdCardFacePortrait(cropSource, result.faceBox, {
          headBox: result.headBox || null,
          eyeMidpoint: result.eyeMidpoint || null,
          cardOrientationDeg: normDeg,
          zoom: 1,
        });
        if (url) {
          setFacePhotoUrl(url);
          setIncludeFacePhoto(true);
        }
        triggerHaptic('success');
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
        ymin: 468,
        xmin: 742,
        ymax: 918,
        xmax: 978,
      };
    setActiveFaceBox(fallbackBox);
    setShowCropAdjuster(true);
    if (!facePhotoUrl) {
      setIsManualCrop(true);
      const url = await cropIdCardFacePortrait(cropSource, fallbackBox, {
        cardOrientationDeg,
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
      ymin: 468,
      xmin: 742,
      ymax: 918,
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
    const hasPhoto = Boolean(includeFacePhoto && facePhotoUrl);

    if (!cleanName && !cleanDigits && !cleanAddress && !hasPhoto) {
      triggerHaptic('warning');
      setErrorMessage('กรุณาระบุข้อมูลหรือรูปภาพอย่างน้อย 1 รายการก่อนนำเข้าสู่เคส');
      return;
    }

    triggerHaptic('success');
    onApply({
      fullName: cleanName,
      idCard: cleanDigits,
      address: cleanAddress,
      birthDateIso: birthDateIso.trim(),
      age: cleanAge,
      photoUrl: hasPhoto ? facePhotoUrl : undefined,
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
        <input
          ref={portraitInputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            void handleSeparatePortraitSelected(f);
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
                <MarqueeText>สแกนบัตรประชาชนอัตโนมัติ</MarqueeText>
              </h2>
              <p className="text-[10px] text-slate-500 dark:text-slate-400">
                <MarqueeText>อ่านข้อมูลทันทีในเครื่อง ไม่ต้องล็อกอิน ไม่จำกัดครั้ง</MarqueeText>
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
                    <MarqueeText fitContent>เปิดกล้องสแกนบัตรประชาชน</MarqueeText>
                  </div>
                  <p className="text-[10.5px] text-emerald-50/90 mt-0.5 leading-tight">
                    <MarqueeText>วางบัตรให้พอดีกรอบ อ่านเลข 13 หลัก ชื่อ วันเกิด ที่อยู่ และรูปถ่าย</MarqueeText>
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
                      <MarqueeText fitContent>ถ่ายภาพความละเอียดสูง</MarqueeText>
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
                      <MarqueeText fitContent>เลือกรูปบัตรที่บันทึกไว้</MarqueeText>
                    </p>
                  </div>
                </button>
              </div>

              {/* Clipboard Paste */}
              <button
                type="button"
                onClick={() => void handlePasteFromClipboardButton()}
                className="w-full min-h-[38px] py-1.5 px-3 rounded-xl bg-slate-50 hover:bg-slate-100 dark:bg-slate-800/60 dark:hover:bg-slate-800 border border-dashed border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 font-bold text-[11px] flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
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

              {/* Helpful Tips */}
              <div className="px-2.5 py-2 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/80 space-y-1 text-[10.5px] text-slate-600 dark:text-slate-300">
                <div className="font-extrabold text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <span>เคล็ดลับให้สแกนติดแม่นยำในครั้งเดียว</span>
                </div>
                <ul className="space-y-0.5 pl-4 list-disc text-slate-500 dark:text-slate-400 leading-snug">
                  <li>วางบัตรแนวนอนบนพื้นเข้มหรือโต๊ะเรียบ เพื่อให้ระบบจับขอบบัตรอัตโนมัติ</li>
                  <li>หลีกเลี่ยงแสงแฟลชสะท้อนตรงเลขบัตร 13 หลักและรูปใบหน้า</li>
                  <li>ประมวลผลในเครื่อง 100% — ไม่ส่งรูปออกเซิร์ฟเวอร์ ไม่ติดปัญหาคิวเต็ม</li>
                </ul>
              </div>

              {/* PDPA Note */}
              <div className="px-2.5 py-2 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/40 border border-emerald-200/70 dark:border-emerald-800/60 flex items-start gap-1.5 text-[10px] text-emerald-900 dark:text-emerald-200">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                <span className="leading-snug">
                  <strong>ความเป็นส่วนตัว:</strong> อ่านข้อความและตัดรูปใบหน้าภายในอุปกรณ์ของคุณเท่านั้น เก็บเฉพาะรูปโปรไฟล์ย่อในเคส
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

                    {/* Alignment Guide Overlay */}
                    {liveCaptureMode === 'card' ? (
                      <div className="absolute inset-0 pointer-events-none flex items-center justify-center p-4">
                        <div
                          ref={guideFrameRef}
                          className="w-[88%] max-w-[340px] aspect-[1.586/1] rounded-xl shadow-[0_0_0_9999px_rgba(2,6,23,0.52)] border border-emerald-400/80 relative"
                        >
                          <span className="absolute -top-0.5 -left-0.5 w-5 h-5 border-t-[3px] border-l-[3px] border-emerald-400 rounded-tl-xl" />
                          <span className="absolute -top-0.5 -right-0.5 w-5 h-5 border-t-[3px] border-r-[3px] border-emerald-400 rounded-tr-xl" />
                          <span className="absolute -bottom-0.5 -left-0.5 w-5 h-5 border-b-[3px] border-l-[3px] border-emerald-400 rounded-bl-xl" />
                          <span className="absolute -bottom-0.5 -right-0.5 w-5 h-5 border-b-[3px] border-r-[3px] border-emerald-400 rounded-br-xl" />

                          <div className="absolute left-[6%] top-[43%] w-[14%] h-[19%] rounded-sm border border-white/45 bg-white/5 flex items-center justify-center">
                            <span className="text-[7px] font-bold text-white/65 tracking-tight">ชิป</span>
                          </div>
                          <div className="absolute right-[3.5%] bottom-[9%] w-[21%] h-[42%] rounded-sm border border-emerald-300/60 bg-emerald-400/10 flex flex-col items-center justify-center gap-0.5">
                            <User className="w-3.5 h-3.5 text-emerald-200/75" />
                            <span className="text-[7px] font-bold text-emerald-100/80">รูปถ่าย</span>
                          </div>

                          <div className="absolute inset-x-0 -top-6 flex justify-center">
                            <span className="px-2.5 py-0.5 rounded-full bg-slate-950/75 text-emerald-200 text-[10px] font-bold whitespace-nowrap backdrop-blur-xs border border-emerald-400/30">
                              จัดบัตรให้พอดีกรอบ • ถือให้นิ่ง
                            </span>
                          </div>
                        </div>
                      </div>
                    ) : (
                      <div className="absolute inset-3 pointer-events-none rounded-xl border border-dashed border-sky-300/75 flex items-start justify-center pt-2">
                        <span className="px-2.5 py-0.5 rounded-full bg-slate-950/75 text-sky-200 text-[10px] font-bold whitespace-nowrap backdrop-blur-xs border border-sky-400/40">
                          โหมดเต็มจอ — ระบบจะตรวจจับขอบบัตรให้อัตโนมัติ
                        </span>
                      </div>
                    )}

                    {/* Top-left Mode Toggle */}
                    <div className="absolute top-2.5 left-2.5 flex items-center gap-1 bg-slate-900/75 backdrop-blur-md p-0.5 rounded-xl border border-white/20">
                      <button
                        type="button"
                        onClick={() => {
                          triggerHaptic('selection');
                          setLiveCaptureMode('card');
                          setLiveHint('วางบัตรประชาชนให้อยู่ในกรอบสีเขียว แล้วกด "ถ่ายและสแกนทันที"');
                        }}
                        className={`px-2 py-1 rounded-lg text-[10px] font-bold flex items-center gap-1 cursor-pointer transition-colors ${
                          liveCaptureMode === 'card'
                            ? 'bg-emerald-500 text-white'
                            : 'text-slate-200 hover:bg-white/10'
                        }`}
                      >
                        <CreditCard className="w-3 h-3" />
                        <span>กรอบบัตร</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          triggerHaptic('selection');
                          setLiveCaptureMode('full');
                          setLiveHint('ถ่ายเต็มจอ แล้วให้ระบบจับขอบบัตรอัตโนมัติ');
                        }}
                        className={`px-2 py-1 rounded-lg text-[10px] font-bold flex items-center gap-1 cursor-pointer transition-colors ${
                          liveCaptureMode === 'full'
                            ? 'bg-sky-500 text-white'
                            : 'text-slate-200 hover:bg-white/10'
                        }`}
                      >
                        <Maximize2 className="w-3 h-3" />
                        <span>เต็มจอ</span>
                      </button>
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
                <div className="absolute inset-0 bg-slate-950/50 backdrop-blur-[1px] flex flex-col items-center justify-center gap-1.5 text-white px-3">
                  <Loader2 className="w-7 h-7 animate-spin text-emerald-300" />
                  <span className="text-xs font-extrabold tracking-wide drop-shadow">
                    {scanStageText}
                    {scanElapsedSec > 0 ? ` (${scanElapsedSec} วิ)` : ''}
                  </span>
                </div>
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                กำลังจับขอบบัตร แยกเลข 13 หลัก ชื่อ-สกุล วันเกิด ที่อยู่ และใบหน้าในเครื่อง...
              </p>
            </div>
          )}

          {/* STEP 3: RECOVERABLE ERROR + RETRY TOOLS */}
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
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    <button
                      type="button"
                      disabled={isTransformingRetry}
                      onClick={() => void handleRetryWithTransform({ rotateDeg: 0 })}
                      className="min-h-[36px] px-3 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-extrabold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                    >
                      <ScanLine className="w-3.5 h-3.5" />
                      <span>สแกนซ้ำ</span>
                    </button>
                    <button
                      type="button"
                      disabled={isTransformingRetry}
                      onClick={() => void handleRotatePreviewAndScan()}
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

              <div className="p-3 rounded-xl border bg-rose-50 dark:bg-rose-950/50 border-rose-200 dark:border-rose-800/70 text-rose-900 dark:text-rose-200 flex items-start gap-2 text-xs">
                <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                <div className="space-y-1 flex-1 min-w-0">
                  <div className="font-extrabold">ยังอ่านข้อมูลจากภาพนี้ไม่ชัดเจน</div>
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
                      {sourceLabelTh && (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300 border border-emerald-200/80 dark:border-emerald-800/70 text-[10px] font-extrabold">
                            <ScanLine className="w-3 h-3 shrink-0" />
                            <span>{sourceLabelTh}</span>
                          </span>
                        </div>
                      )}
                      <div className="text-[11px] font-extrabold text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                        <span>
                          {hasPartialMissing
                            ? 'ดึงข้อมูลได้บางส่วน — โปรดตรวจหรือเติมให้ครบ'
                            : 'ดึงข้อมูลเรียบร้อย — โปรดตรวจทานก่อนบันทึก'}
                        </span>
                      </div>
                      {confidenceNote && (
                        <div className="text-[10px] text-slate-600 dark:text-slate-300 leading-snug">
                          {confidenceNote}
                        </div>
                      )}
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
                        <button
                          type="button"
                          disabled={isExtractingPortraitOnly}
                          onClick={() => {
                            triggerHaptic('selection');
                            portraitInputRef.current?.click();
                          }}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-sky-50 hover:bg-sky-100 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300 border border-sky-200 dark:border-sky-800 text-[10px] font-bold cursor-pointer disabled:opacity-50"
                        >
                          {isExtractingPortraitOnly ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <UserPlus className="w-3 h-3" />
                          )}
                          <span>{facePhotoUrl ? 'เปลี่ยนรูปบุคคลแยก' : 'เพิ่มรูปบุคคลแยก'}</span>
                        </button>
                        {hasPartialMissing && previewUrl && (
                          <>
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
                            <button
                              type="button"
                              disabled={isTransformingRetry}
                              onClick={() => void handleRotatePreviewAndScan()}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-600 text-[10px] font-bold cursor-pointer disabled:opacity-50"
                            >
                              <RotateCw className="w-3 h-3" />
                              <span>หมุน 90°</span>
                            </button>
                          </>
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
                                  : isFaceCenteredAuto
                                  ? 'จัดกึ่งกลางใบหน้าอัตโนมัติแล้ว • พร้อมบันทึก'
                                  : 'จับกรอบอัตโนมัติ • พร้อมบันทึก'
                                : 'ปิดการแนบรูปโปรไฟล์ในเคสนี้'}
                            </MarqueeText>
                          </div>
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
                            onClick={() => void handleLocalReDetectFace()}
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
                  placeholder="เช่น สมชาย ใจดี"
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
