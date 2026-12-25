import { useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  CheckCircle2,
  Clock,
  Copy,
  Download,
  ExternalLink,
  Loader2,
  QrCode,
  ShieldCheck,
  Smartphone,
  Upload,
  X,
} from 'lucide-react';
import { studentApi } from '../../lib/api';
import { BrandLogo } from '../BrandLogo';
import { toast } from '../../utils/toastStore';
import {
  normalizePaymentStatus,
  UNDER_VERIFICATION_MESSAGE,
} from '../../utils/upiReconciliation';
import type { PaymentOcrData, PaymentOrder, PublicBrandInfo } from '../../shared/types';

export interface UpiCheckoutData {
  order: PaymentOrder;
  courseName: string;
  upiId: string;
  upiMerchantName: string;
  upiUri: string;
  qrDataUrl: string;
  instructions: string;
  defaultMobile?: string;
}

interface UpiCheckoutModalProps {
  brand: PublicBrandInfo;
  checkout: UpiCheckoutData;
  onClose: () => void;
  onSubmitted: () => Promise<void> | void;
}

type ModalStage = 'pay' | 'upload' | 'review' | 'under_verification';

export function UpiCheckoutModal({
  brand,
  checkout,
  onClose,
  onSubmitted,
}: UpiCheckoutModalProps) {
  const initialStatus = normalizePaymentStatus(checkout.order.status);
  const initialStage: ModalStage =
    initialStatus === 'UNDER_VERIFICATION'
      ? 'under_verification'
      : initialStatus === 'RECEIPT_RECEIVED'
        ? 'review'
        : 'pay';

  const [stage, setStage] = useState<ModalStage>(initialStage);
  const [selectedMethod, setSelectedMethod] = useState<'upi' | 'qr'>(
    checkout.order.paymentMethod === 'upi' || checkout.order.paymentMethod === 'qr'
      ? checkout.order.paymentMethod
      : 'qr',
  );
  const [uploading, setUploading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [ocrWarning, setOcrWarning] = useState<string>('');
  const [ocrConfidence, setOcrConfidence] = useState<string>(checkout.order.ocrData?.confidence || '');
  const [receiptPreview, setReceiptPreview] = useState<string>('');

  const [utrReference, setUtrReference] = useState(
    checkout.order.utrReference || checkout.order.ocrData?.utrReference || '',
  );
  const [studentMobile, setStudentMobile] = useState(
    checkout.order.studentMobile || checkout.defaultMobile || '',
  );
  const [paidDate, setPaidDate] = useState(
    checkout.order.paidDate ||
      checkout.order.ocrData?.transactionDate ||
      new Date().toISOString().slice(0, 10),
  );
  const [paidTime, setPaidTime] = useState(
    checkout.order.paidTime || checkout.order.ocrData?.transactionTime || '',
  );
  const [displayedStatus, setDisplayedStatus] = useState(
    checkout.order.displayedStatus || checkout.order.ocrData?.displayedStatus || '',
  );
  const [payerUpiId, setPayerUpiId] = useState(
    checkout.order.payerUpiId || checkout.order.ocrData?.payerUpiId || '',
  );
  const [upiAppName, setUpiAppName] = useState(
    checkout.order.upiAppName || checkout.order.ocrData?.upiAppName || '',
  );
  const [submittedOrder, setSubmittedOrder] = useState<PaymentOrder>(checkout.order);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const paymentRef = checkout.order.paymentReference || checkout.order.orderCode;

  const copyValue = async (val: string, label: string) => {
    try {
      await navigator.clipboard.writeText(val);
      toast.success(`${label} copied`);
    } catch {
      toast.error(`Could not copy ${label}`);
    }
  };

  const handleSaveQr = () => {
    if (!checkout.qrDataUrl) return;
    const link = document.createElement('a');
    link.href = checkout.qrDataUrl;
    link.download = `${checkout.order.orderCode}_UPI_QR.png`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    toast.success('QR code saved to your device');
  };

  const handlePayThroughUpi = () => {
    setSelectedMethod('upi');
    if (checkout.upiUri) {
      window.location.href = checkout.upiUri;
    }
    toast.info('Opening UPI app chooser. Return here after completing payment.');
  };

  const handleReceiptSelected = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      toast.error('Please upload a PNG, JPG, or WebP screenshot.');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      toast.error('Screenshot size must be 5 MB or smaller.');
      return;
    }

    setUploading(true);
    setOcrWarning('');
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('Could not read file'));
        reader.readAsDataURL(file);
      });

      setReceiptPreview(dataUrl);

      const res = await studentApi.post<{
        order: PaymentOrder;
        ocrAvailable: boolean;
        ocrData: PaymentOcrData;
        warning?: string;
      }>(`/api/student/payments/${checkout.order.id}/ocr-receipt`, {
        imageDataUrl: dataUrl,
      });

      setSubmittedOrder(res.order);
      if (res.ocrData) {
        if (res.ocrData.utrReference) setUtrReference(res.ocrData.utrReference);
        if (res.ocrData.transactionDate) setPaidDate(res.ocrData.transactionDate);
        if (res.ocrData.transactionTime) setPaidTime(res.ocrData.transactionTime);
        if (res.ocrData.displayedStatus) setDisplayedStatus(res.ocrData.displayedStatus);
        if (res.ocrData.payerUpiId) setPayerUpiId(res.ocrData.payerUpiId);
        if (res.ocrData.upiAppName) setUpiAppName(res.ocrData.upiAppName);
        setOcrConfidence(res.ocrData.confidence);
      }

      if (res.warning) {
        setOcrWarning(res.warning);
        toast.info('Screenshot saved. Please verify or enter the UTR manually.');
      } else if (res.ocrData?.utrReference) {
        toast.success(`Extracted UTR ${res.ocrData.utrReference}. Please review before submitting.`);
      } else {
        setOcrWarning('Transaction ID could not be detected automatically. Please enter your UTR / RRN below.');
        toast.info('Screenshot uploaded. Enter your UTR manually.');
      }
      setStage('review');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed uploading screenshot');
    } finally {
      setUploading(false);
    }
  };

  const handleFinalSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const cleanedUtr = utrReference.trim();
    if (!cleanedUtr && !receiptPreview && !submittedOrder.receiptStorageKey) {
      toast.error('Please upload a payment screenshot or enter your UTR / RRN.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await studentApi.post<{ order: PaymentOrder; message: string }>(
        `/api/student/payments/${checkout.order.id}/submit`,
        {
          utrReference: cleanedUtr,
          studentMobile: studentMobile.trim(),
          paymentMethod: selectedMethod,
          paidDate: paidDate.trim(),
          paidTime: paidTime.trim(),
          displayedStatus: displayedStatus.trim(),
          payerUpiId: payerUpiId.trim(),
          upiAppName: upiAppName.trim(),
        },
      );
      setSubmittedOrder(res.order);
      setStage('under_verification');
      toast.success('Payment details submitted for bank verification.');
      await onSubmitted();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed submitting payment details');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 backdrop-blur-xs p-3 sm:p-4 overflow-y-auto">
      <div
        role="dialog"
        aria-modal="true"
        className="w-full max-w-lg my-auto rounded-[18px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container shadow-2xl overflow-hidden"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-slate-200 dark:border-outline-variant bg-slate-50/70 dark:bg-surface-low/60">
          <div className="flex items-center gap-3 min-w-0">
            <BrandLogo name={brand.platformName} logoUrl={brand.logoUrl} size="sm" />
            <div className="min-w-0">
              <p className="text-[11px] font-mono text-slate-500 dark:text-outline truncate">
                {checkout.order.orderCode} · Ref {paymentRef}
              </p>
              <h3 className="font-display text-base font-bold text-slate-900 dark:text-on-surface truncate">
                {checkout.courseName}
              </h3>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close checkout"
            className="w-8 h-8 rounded-[10px] border border-slate-200 dark:border-outline-variant text-slate-500 hover:text-slate-900 dark:hover:text-on-surface inline-flex items-center justify-center shrink-0 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Amount & Payee Strip */}
        <div className="px-5 py-3 bg-[var(--brand-soft)]/55 border-b border-[var(--brand-border)]/60 flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-[11px] text-slate-600 dark:text-on-surface-variant">Pay to {checkout.upiMerchantName}</p>
            <div className="flex items-center gap-1.5">
              <span className="font-mono text-xs font-semibold text-slate-900 dark:text-on-surface">
                {checkout.upiId}
              </span>
              <button
                type="button"
                onClick={() => copyValue(checkout.upiId, 'UPI ID')}
                className="text-[var(--brand-text)] hover:opacity-75 cursor-pointer"
                title="Copy UPI ID"
              >
                <Copy className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
          <div className="text-right">
            <p className="text-[11px] text-slate-600 dark:text-on-surface-variant">Exact Amount</p>
            <p className="font-mono text-xl font-bold tabular-nums text-slate-900 dark:text-on-surface">
              ₹{Number(checkout.order.expectedAmount).toFixed(2)}
            </p>
          </div>
        </div>

        {/* BODY */}
        <div className="p-5 max-h-[72vh] overflow-y-auto space-y-4">
          {/* STAGE 1: PAY (Option A: UPI Intent | Option B: QR Code) */}
          {stage === 'pay' && (
            <>
              <div className="grid grid-cols-2 gap-2 p-1 rounded-[12px] bg-slate-100 dark:bg-surface-low border border-slate-200 dark:border-outline-variant">
                <button
                  type="button"
                  onClick={() => setSelectedMethod('upi')}
                  className={`h-9 rounded-[9px] text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                    selectedMethod === 'upi'
                      ? 'bg-white dark:bg-surface-container text-slate-900 dark:text-on-surface shadow-xs'
                      : 'text-slate-600 dark:text-on-surface-variant'
                  }`}
                >
                  <Smartphone className="w-3.5 h-3.5" />
                  Pay Through UPI
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedMethod('qr')}
                  className={`h-9 rounded-[9px] text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                    selectedMethod === 'qr'
                      ? 'bg-white dark:bg-surface-container text-slate-900 dark:text-on-surface shadow-xs'
                      : 'text-slate-600 dark:text-on-surface-variant'
                  }`}
                >
                  <QrCode className="w-3.5 h-3.5" />
                  Pay Through QR
                </button>
              </div>

              {selectedMethod === 'upi' ? (
                <div className="p-4 rounded-[14px] border border-slate-200 dark:border-outline-variant bg-slate-50/70 dark:bg-surface-low space-y-3">
                  <div className="space-y-1">
                    <p className="font-display text-sm font-bold text-slate-900 dark:text-on-surface">
                      Option A: Pay via any installed UPI app
                    </p>
                    <p className="text-xs text-slate-600 dark:text-on-surface-variant">
                      Opens PhonePe, Google Pay, Paytm, BHIM, or any compatible UPI app with the payee, exact amount, and payment reference prefilled.
                    </p>
                  </div>
                  <div className="grid grid-cols-2 gap-2 text-[11px] font-mono bg-white dark:bg-surface-container rounded-[10px] border border-slate-200 dark:border-outline-variant p-3">
                    <div>
                      <span className="block text-slate-500 dark:text-outline">Order ID</span>
                      <span className="font-semibold text-slate-900 dark:text-on-surface">{checkout.order.orderCode}</span>
                    </div>
                    <div>
                      <span className="block text-slate-500 dark:text-outline">Payment Ref</span>
                      <span className="font-semibold text-slate-900 dark:text-on-surface truncate block">{paymentRef}</span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={handlePayThroughUpi}
                    className="w-full h-11 rounded-[12px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
                  >
                    <ExternalLink className="w-4 h-4" />
                    Pay Now · ₹{Number(checkout.order.expectedAmount).toFixed(2)}
                  </button>
                  <p className="text-[11px] text-center text-slate-500 dark:text-outline">
                    After completing payment inside your UPI app, return here and upload your receipt screenshot below.
                  </p>
                </div>
              ) : (
                <div className="p-4 rounded-[14px] border border-slate-200 dark:border-outline-variant bg-slate-50/70 dark:bg-surface-low flex flex-col items-center space-y-3">
                  <p className="font-display text-sm font-bold text-slate-900 dark:text-on-surface self-start">
                    Option B: Scan Dynamic UPI QR Code
                  </p>
                  {checkout.qrDataUrl ? (
                    <div className="bg-white p-3 rounded-[14px] border border-slate-200 shadow-xs">
                      <img
                        src={checkout.qrDataUrl}
                        alt={`UPI QR code for ${checkout.order.orderCode}`}
                        className="w-48 h-48 object-contain"
                      />
                    </div>
                  ) : (
                    <div className="w-48 h-48 rounded-[14px] border border-dashed border-slate-300 flex items-center justify-center text-xs text-slate-500">
                      QR unavailable
                    </div>
                  )}
                  <div className="text-center space-y-0.5">
                    <p className="text-xs font-semibold text-slate-900 dark:text-on-surface">
                      {checkout.upiMerchantName} · ₹{Number(checkout.order.expectedAmount).toFixed(2)}
                    </p>
                    <p className="text-[11px] font-mono text-slate-500 dark:text-outline">
                      Ref: {paymentRef}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleSaveQr}
                    className="h-9 px-4 rounded-[10px] border border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-container hover:bg-slate-50 dark:hover:bg-surface-high text-xs font-semibold text-slate-800 dark:text-on-surface inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Save QR Code
                  </button>
                </div>
              )}

              {checkout.instructions && (
                <p className="text-[11px] leading-relaxed text-slate-600 dark:text-on-surface-variant">
                  {checkout.instructions}
                </p>
              )}

              {/* Prominent CTA directly below QR / UPI option as mandated */}
              <div className="pt-2 border-t border-slate-200 dark:border-outline-variant space-y-2">
                <button
                  type="button"
                  onClick={() => setStage('upload')}
                  className="w-full h-11 rounded-[12px] bg-slate-900 hover:bg-slate-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
                >
                  <Upload className="w-4 h-4" />
                  Payment Completed? Upload Screenshot
                </button>
                <p className="text-[11px] text-center text-slate-500 dark:text-outline flex items-center justify-center gap-1">
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  Access activates automatically once verified with the bank.
                </p>
              </div>
            </>
          )}

          {/* STAGE 2: SCREENSHOT UPLOAD */}
          {stage === 'upload' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <h4 className="font-display text-sm font-bold text-slate-900 dark:text-on-surface">
                  Upload Payment Receipt Screenshot
                </h4>
                <button
                  type="button"
                  onClick={() => setStage('pay')}
                  className="text-xs font-medium text-[var(--brand-text)] hover:underline cursor-pointer"
                >
                  Back to Payment
                </button>
              </div>

              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={handleReceiptSelected}
                className="hidden"
              />

              <button
                type="button"
                disabled={uploading}
                onClick={() => fileInputRef.current?.click()}
                className="w-full py-9 px-4 rounded-[14px] border-2 border-dashed border-slate-300 dark:border-outline-variant hover:border-[var(--brand-primary)] bg-slate-50 dark:bg-surface-low flex flex-col items-center justify-center gap-2.5 transition-colors cursor-pointer disabled:opacity-60"
              >
                {uploading ? (
                  <>
                    <Loader2 className="w-7 h-7 animate-spin text-[var(--brand-primary)]" />
                    <span className="text-sm font-semibold text-slate-900 dark:text-on-surface">
                      Scanning receipt with OCR...
                    </span>
                    <span className="text-xs text-slate-500 dark:text-outline">
                      Extracting UTR / RRN, amount, date, and UPI app details
                    </span>
                  </>
                ) : (
                  <>
                    <div className="w-12 h-12 rounded-[14px] bg-[var(--brand-soft)] text-[var(--brand-text)] flex items-center justify-center">
                      <Upload className="w-5 h-5" />
                    </div>
                    <span className="text-sm font-semibold text-slate-900 dark:text-on-surface">
                      Tap to select payment screenshot
                    </span>
                    <span className="text-xs text-slate-500 dark:text-outline">
                      PNG, JPG, or WebP · Max 5 MB
                    </span>
                  </>
                )}
              </button>

              <p className="text-[11px] leading-relaxed text-slate-500 dark:text-outline bg-slate-50 dark:bg-surface-low border border-slate-200 dark:border-outline-variant rounded-[10px] p-3">
                Your screenshot is supporting evidence only and helps match your bank credit faster. It never independently confirms payment or unlocks course access.
              </p>

              <div className="flex items-center justify-between pt-1">
                <button
                  type="button"
                  onClick={() => setStage('review')}
                  className="text-xs font-semibold text-[var(--brand-text)] hover:underline cursor-pointer"
                >
                  Skip upload &amp; enter UTR manually
                </button>
              </div>
            </div>
          )}

          {/* STAGE 3: REVIEW & EDIT EXTRACTED FIELDS */}
          {stage === 'review' && (
            <form onSubmit={handleFinalSubmit} className="space-y-3.5">
              <div className="flex items-center justify-between">
                <div>
                  <h4 className="font-display text-sm font-bold text-slate-900 dark:text-on-surface">
                    Review Payment Details
                  </h4>
                  <p className="text-[11px] text-slate-500 dark:text-outline">
                    {ocrConfidence && ocrConfidence !== 'manual'
                      ? `OCR scan complete (${ocrConfidence} confidence) — verify every digit before submitting.`
                      : 'Confirm or enter your exact bank transaction details.'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setStage('upload')}
                  className="text-xs font-medium text-[var(--brand-text)] hover:underline cursor-pointer shrink-0"
                >
                  Re-upload
                </button>
              </div>

              {ocrWarning && (
                <div className="p-2.5 rounded-[10px] border border-amber-200 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-500/10 text-[11px] text-amber-800 dark:text-amber-200">
                  {ocrWarning}
                </div>
              )}

              {receiptPreview && (
                <div className="flex items-center gap-3 p-2.5 rounded-[10px] border border-slate-200 dark:border-outline-variant bg-slate-50 dark:bg-surface-low">
                  <img
                    src={receiptPreview}
                    alt="Uploaded receipt preview"
                    className="w-14 h-14 rounded-[8px] object-cover border border-slate-200 dark:border-outline-variant shrink-0"
                  />
                  <div className="text-xs min-w-0">
                    <p className="font-semibold text-slate-900 dark:text-on-surface">Screenshot attached securely</p>
                    <p className="text-[11px] text-slate-500 dark:text-outline">
                      Stored privately as supporting evidence for verification.
                    </p>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block sm:col-span-2 space-y-1">
                  <span className="text-[11px] font-semibold text-slate-700 dark:text-on-surface-variant">
                    Transaction ID / UTR / RRN
                  </span>
                  <input
                    value={utrReference}
                    onChange={(e) => setUtrReference(e.target.value)}
                    placeholder="e.g. 435612345678"
                    className="w-full h-10 px-3 font-mono text-sm rounded-[10px] border border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-low text-slate-900 dark:text-on-surface"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="text-[11px] font-semibold text-slate-700 dark:text-on-surface-variant">
                    Student Mobile Number
                  </span>
                  <input
                    value={studentMobile}
                    onChange={(e) => setStudentMobile(e.target.value)}
                    placeholder="10-digit mobile"
                    className="w-full h-9 px-3 text-xs rounded-[10px] border border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-low text-slate-900 dark:text-on-surface"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="text-[11px] font-semibold text-slate-700 dark:text-on-surface-variant">
                    UPI App Name
                  </span>
                  <input
                    value={upiAppName}
                    onChange={(e) => setUpiAppName(e.target.value)}
                    placeholder="PhonePe, GPay, Paytm..."
                    className="w-full h-9 px-3 text-xs rounded-[10px] border border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-low text-slate-900 dark:text-on-surface"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="text-[11px] font-semibold text-slate-700 dark:text-on-surface-variant">
                    Transaction Date
                  </span>
                  <input
                    type="date"
                    value={paidDate}
                    onChange={(e) => setPaidDate(e.target.value)}
                    className="w-full h-9 px-3 text-xs rounded-[10px] border border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-low text-slate-900 dark:text-on-surface"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="text-[11px] font-semibold text-slate-700 dark:text-on-surface-variant">
                    Transaction Time
                  </span>
                  <input
                    value={paidTime}
                    onChange={(e) => setPaidTime(e.target.value)}
                    placeholder="e.g. 02:35 PM"
                    className="w-full h-9 px-3 text-xs rounded-[10px] border border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-low text-slate-900 dark:text-on-surface"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="text-[11px] font-semibold text-slate-700 dark:text-on-surface-variant">
                    Payer UPI ID (Optional)
                  </span>
                  <input
                    value={payerUpiId}
                    onChange={(e) => setPayerUpiId(e.target.value)}
                    placeholder="name@okaxis"
                    className="w-full h-9 px-3 font-mono text-xs rounded-[10px] border border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-low text-slate-900 dark:text-on-surface"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="text-[11px] font-semibold text-slate-700 dark:text-on-surface-variant">
                    Displayed Status
                  </span>
                  <input
                    value={displayedStatus}
                    onChange={(e) => setDisplayedStatus(e.target.value)}
                    placeholder="Success / Completed"
                    className="w-full h-9 px-3 text-xs rounded-[10px] border border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-low text-slate-900 dark:text-on-surface"
                  />
                </label>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200 dark:border-outline-variant">
                <button
                  type="button"
                  onClick={onClose}
                  className="h-9 px-4 rounded-[10px] border border-slate-300 dark:border-outline-variant text-xs font-medium hover:bg-slate-50 dark:hover:bg-surface-high cursor-pointer"
                >
                  Close
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="h-9 px-5 rounded-[10px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-60 cursor-pointer"
                >
                  {submitting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                  {submitting ? 'Submitting...' : 'Submit Payment Details'}
                </button>
              </div>
            </form>
          )}

          {/* STAGE 4: UNDER VERIFICATION CONFIRMATION */}
          {stage === 'under_verification' && (
            <div className="space-y-4">
              <div className="flex items-start gap-3 p-4 rounded-[14px] border border-amber-200 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-500/10">
                <div className="w-10 h-10 rounded-[12px] bg-amber-100 dark:bg-amber-500/20 text-amber-700 dark:text-amber-300 flex items-center justify-center shrink-0">
                  <Clock className="w-5 h-5" />
                </div>
                <div className="space-y-1">
                  <p className="font-display text-sm font-bold text-amber-900 dark:text-amber-200">
                    UNDER VERIFICATION
                  </p>
                  <p className="text-xs leading-relaxed text-amber-900/90 dark:text-amber-100/90">
                    {UNDER_VERIFICATION_MESSAGE}
                  </p>
                </div>
              </div>

              <div className="rounded-[12px] border border-slate-200 dark:border-outline-variant bg-slate-50/70 dark:bg-surface-low divide-y divide-slate-200 dark:divide-outline-variant text-xs">
                <div className="flex justify-between px-3.5 py-2.5">
                  <span className="text-slate-500 dark:text-outline">Course Name</span>
                  <span className="font-semibold text-slate-900 dark:text-on-surface text-right">{checkout.courseName}</span>
                </div>
                <div className="flex justify-between px-3.5 py-2.5">
                  <span className="text-slate-500 dark:text-outline">Purchase Amount</span>
                  <span className="font-mono font-semibold text-slate-900 dark:text-on-surface">
                    ₹{Number(submittedOrder.expectedAmount).toFixed(2)}
                  </span>
                </div>
                <div className="flex justify-between px-3.5 py-2.5">
                  <span className="text-slate-500 dark:text-outline">Order ID</span>
                  <span className="font-mono font-semibold text-slate-900 dark:text-on-surface">{submittedOrder.orderCode}</span>
                </div>
                <div className="flex justify-between px-3.5 py-2.5">
                  <span className="text-slate-500 dark:text-outline">Payment Reference</span>
                  <span className="font-mono font-semibold text-slate-900 dark:text-on-surface">
                    {submittedOrder.paymentReference || paymentRef}
                  </span>
                </div>
                <div className="flex justify-between px-3.5 py-2.5">
                  <span className="text-slate-500 dark:text-outline">Submitted UTR / RRN</span>
                  <span className="font-mono font-semibold text-slate-900 dark:text-on-surface">
                    {submittedOrder.utrReference || utrReference || 'Not provided'}
                  </span>
                </div>
                <div className="flex justify-between px-3.5 py-2.5">
                  <span className="text-slate-500 dark:text-outline">Payment Date &amp; Time</span>
                  <span className="font-mono text-slate-800 dark:text-on-surface">
                    {submittedOrder.paidDate || paidDate || '—'} {(submittedOrder.paidTime || paidTime) ? `· ${submittedOrder.paidTime || paidTime}` : ''}
                  </span>
                </div>
                <div className="flex justify-between px-3.5 py-2.5">
                  <span className="text-slate-500 dark:text-outline">Current Status</span>
                  <span className="font-semibold text-amber-700 dark:text-amber-300">UNDER VERIFICATION</span>
                </div>
              </div>

              <button
                type="button"
                onClick={onClose}
                className="w-full h-10 rounded-[12px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] text-xs font-semibold transition-colors cursor-pointer"
              >
                Done · View Purchase History
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
