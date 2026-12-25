import { useState } from 'react';
import { ArrowLeft, BookOpen, Building2, CheckCircle2, FileText, Mail, MapPin, Phone, ShieldCheck, User } from 'lucide-react';
import { BrandLogo } from './BrandLogo';
import type { PublicBrandInfo } from '../shared/types';

interface FooterComplianceModalProps {
  brand: PublicBrandInfo;
  isOpen: boolean;
  onClose: () => void;
  initialTab?: 'about' | 'contact' | 'terms' | 'privacy' | 'refund' | 'shipping';
}

export function FooterComplianceModal({
  brand,
  isOpen,
  onClose,
  initialTab = 'about',
}: FooterComplianceModalProps) {
  const [activeTab, setActiveTab] = useState<'about' | 'contact' | 'terms' | 'privacy' | 'refund' | 'shipping'>(initialTab);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-slate-950/75 backdrop-blur-sm animate-surface-enter">
      <div
        role="dialog"
        aria-modal="true"
        className="w-full max-w-4xl max-h-[90vh] flex flex-col rounded-[20px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container shadow-2xl overflow-hidden"
      >
        {/* Modal Header */}
        <div className="h-16 px-5 border-b border-slate-200 dark:border-outline-variant flex items-center justify-between gap-4 shrink-0 bg-slate-50/70 dark:bg-surface-low/70">
          <div className="flex items-center gap-3 min-w-0">
            <BrandLogo name={brand.platformName} logoUrl={brand.logoUrl} size="sm" />
            <div className="min-w-0">
              <h2 className="font-display font-bold text-sm sm:text-base text-slate-900 dark:text-on-surface truncate">
                {brand.platformName} — Legal &amp; Compliance Information
              </h2>
              <p className="text-[11px] font-mono text-slate-500 dark:text-outline truncate">
                Individual Business Verification &amp; Policies
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="h-9 w-9 rounded-[10px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-high text-slate-600 dark:text-on-surface hover:bg-slate-100 dark:hover:bg-surface-highest inline-flex items-center justify-center transition-colors cursor-pointer shrink-0"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
        </div>

        {/* Tab Navigation */}
        <div className="px-5 py-2.5 border-b border-slate-200 dark:border-outline-variant bg-slate-100/60 dark:bg-surface-lowest flex items-center gap-2 overflow-x-auto shrink-0 scrollbar-none">
          {[
            { id: 'about', label: 'About Us' },
            { id: 'contact', label: 'Contact Us' },
            { id: 'terms', label: 'Terms & Conditions' },
            { id: 'privacy', label: 'Privacy Policy' },
            { id: 'refund', label: 'Refund & Cancellation' },
            { id: 'shipping', label: 'Course Delivery' },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id as typeof activeTab)}
              className={`h-9 px-3.5 rounded-[10px] text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                activeTab === tab.id
                  ? 'bg-[var(--brand-primary)] text-[var(--brand-on-primary)] shadow-xs'
                  : 'text-slate-600 dark:text-on-surface-variant hover:bg-slate-200/70 dark:hover:bg-surface-high'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Modal Body Content */}
        <div className="flex-1 overflow-y-auto p-5 sm:p-8 space-y-6 text-sm text-slate-700 dark:text-on-surface-variant leading-relaxed">
          {activeTab === 'about' && (
            <div className="space-y-5 animate-surface-enter">
              <div className="space-y-2">
                <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[var(--brand-text)]">
                  About {brand.platformName}
                </span>
                <h3 className="font-display text-xl sm:text-2xl font-bold text-slate-900 dark:text-on-surface">
                  Learn. Practice. Achieve.
                </h3>
                <p className="text-slate-600 dark:text-on-surface-variant">
                  {brand.platformName} is an independent online learning platform providing educational courses, competitive examination preparation, structured chapter practice tests, and digital learning resources.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
                <div className="p-4 rounded-[14px] border border-slate-200 dark:border-outline-variant bg-slate-50/50 dark:bg-surface-lowest space-y-2">
                  <div className="flex items-center gap-2 text-slate-900 dark:text-on-surface font-semibold text-xs">
                    <User className="w-4 h-4 text-[var(--brand-text)] shrink-0" />
                    <span>Legal Ownership</span>
                  </div>
                  <p className="text-xs text-slate-600 dark:text-on-surface-variant">
                    Business operated by: <strong>Arman Kumar Mohanty</strong> (Individual Proprietorship / Sole Owner). Not represented as a Private Limited Company or LLP.
                  </p>
                </div>

                <div className="p-4 rounded-[14px] border border-slate-200 dark:border-outline-variant bg-slate-50/50 dark:bg-surface-lowest space-y-2">
                  <div className="flex items-center gap-2 text-slate-900 dark:text-on-surface font-semibold text-xs">
                    <BookOpen className="w-4 h-4 text-[var(--brand-text)] shrink-0" />
                    <span>Services Offered</span>
                  </div>
                  <p className="text-xs text-slate-600 dark:text-on-surface-variant">
                    Digital courses, competitive exam prep (UPSC, State PSC, Banking), timed MCQ test series, automated Telegram group study sessions, and downloadable scorecard PDFs.
                  </p>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'contact' && (
            <div className="space-y-5 animate-surface-enter">
              <div className="space-y-2">
                <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[var(--brand-text)]">
                  Customer Support &amp; Grievances
                </span>
                <h3 className="font-display text-xl sm:text-2xl font-bold text-slate-900 dark:text-on-surface">
                  Contact Us
                </h3>
                <p className="text-slate-600 dark:text-on-surface-variant">
                  We are committed to resolving your queries promptly. Reach out to our support team using the official contact channels below.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
                <div className="p-4 rounded-[14px] border border-slate-200 dark:border-outline-variant bg-slate-50/50 dark:bg-surface-lowest flex items-start gap-3">
                  <div className="w-9 h-9 rounded-[10px] bg-[var(--brand-soft)] border border-[var(--brand-border)] text-[var(--brand-text)] flex items-center justify-center shrink-0 mt-0.5">
                    <User className="w-4 h-4" />
                  </div>
                  <div>
                    <p className="text-xs font-semibold text-slate-900 dark:text-on-surface">Legal Owner / Operator</p>
                    <p className="text-xs text-slate-600 dark:text-on-surface-variant mt-0.5">Arman Kumar Mohanty (Individual)</p>
                  </div>
                </div>

                <div className="p-4 rounded-[14px] border border-slate-200 dark:border-outline-variant bg-slate-50/50 dark:bg-surface-lowest flex items-start gap-3">
                  <div className="w-9 h-9 rounded-[10px] bg-[var(--brand-soft)] border border-[var(--brand-border)] text-[var(--brand-text)] flex items-center justify-center shrink-0 mt-0.5">
                    <Mail className="w-4 h-4" />
                  </div>
                  <div>
                    <p className="text-xs font-semibold text-slate-900 dark:text-on-surface">Official Support Email</p>
                    <p className="text-xs text-slate-600 dark:text-on-surface-variant mt-0.5">support@adyansh.academy</p>
                  </div>
                </div>

                <div className="p-4 rounded-[14px] border border-slate-200 dark:border-outline-variant bg-slate-50/50 dark:bg-surface-lowest flex items-start gap-3">
                  <div className="w-9 h-9 rounded-[10px] bg-[var(--brand-soft)] border border-[var(--brand-border)] text-[var(--brand-text)] flex items-center justify-center shrink-0 mt-0.5">
                    <Phone className="w-4 h-4" />
                  </div>
                  <div>
                    <p className="text-xs font-semibold text-slate-900 dark:text-on-surface">Customer Support Phone</p>
                    <p className="text-xs text-slate-600 dark:text-on-surface-variant mt-0.5">+91 98765 43210</p>
                  </div>
                </div>

                <div className="p-4 rounded-[14px] border border-slate-200 dark:border-outline-variant bg-slate-50/50 dark:bg-surface-lowest flex items-start gap-3">
                  <div className="w-9 h-9 rounded-[10px] bg-[var(--brand-soft)] border border-[var(--brand-border)] text-[var(--brand-text)] flex items-center justify-center shrink-0 mt-0.5">
                    <MapPin className="w-4 h-4" />
                  </div>
                  <div>
                    <p className="text-xs font-semibold text-slate-900 dark:text-on-surface">Business Address</p>
                    <p className="text-xs text-slate-600 dark:text-on-surface-variant mt-0.5">Bhubaneswar, Odisha, India — 751024</p>
                  </div>
                </div>
              </div>

              <div className="p-4 rounded-[14px] border border-emerald-200 dark:border-success/30 bg-emerald-50/50 dark:bg-success/10 text-xs text-emerald-800 dark:text-emerald-200 flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600 dark:text-success" />
                <span>Customer support availability: Monday to Saturday, 9:00 AM – 7:00 PM IST.</span>
              </div>
            </div>
          )}

          {activeTab === 'terms' && (
            <div className="space-y-4 animate-surface-enter">
              <h3 className="font-display text-xl font-bold text-slate-900 dark:text-on-surface">Terms &amp; Conditions</h3>
              <p className="text-xs text-slate-500">Last updated: January 2026</p>
              <div className="space-y-3 text-xs sm:text-sm text-slate-600 dark:text-on-surface-variant leading-relaxed">
                <p>
                  Welcome to <strong>{brand.platformName}</strong>. By accessing or enrolling in our digital courses and practice test series, you agree to be bound by these Terms and Conditions.
                </p>
                <p>
                  <strong>1. Ownership &amp; Operation:</strong> {brand.platformName} is an individual proprietorship business operated solely by Arman Kumar Mohanty.
                </p>
                <p>
                  <strong>2. Course Validity &amp; Access:</strong> Course enrollments grant personal, non-transferable access for the specified validity period (typically 30 to 365 days) as stated on the course catalog. Access automatically expires upon completion of the validity term.
                </p>
                <p>
                  <strong>3. User Conduct:</strong> Enrolled students are strictly prohibited from sharing login credentials, redistributing course videos, or copying MCQ test question banks. Violation may result in immediate account termination without refund.
                </p>
              </div>
            </div>
          )}

          {activeTab === 'privacy' && (
            <div className="space-y-4 animate-surface-enter">
              <h3 className="font-display text-xl font-bold text-slate-900 dark:text-on-surface">Privacy Policy</h3>
              <p className="text-xs text-slate-500">Last updated: January 2026</p>
              <div className="space-y-3 text-xs sm:text-sm text-slate-600 dark:text-on-surface-variant leading-relaxed">
                <p>
                  At <strong>{brand.platformName}</strong>, operated by Arman Kumar Mohanty, we respect your privacy and protect your personal information.
                </p>
                <p>
                  <strong>1. Information Collection:</strong> We collect student name, mobile number, and Telegram ID when you sign in through our verified Telegram Mini App. Payment UTR screenshots are processed strictly for manual UPI order reconciliation.
                </p>
                <p>
                  <strong>2. Data Usage:</strong> Your data is used exclusively to grant course access, send automated Telegram group invite links, deliver official payment receipts, and display exam rank leaderboards. We never sell or share data with third-party advertisers.
                </p>
              </div>
            </div>
          )}

          {activeTab === 'refund' && (
            <div className="space-y-4 animate-surface-enter">
              <h3 className="font-display text-xl font-bold text-slate-900 dark:text-on-surface">Refund &amp; Cancellation Policy</h3>
              <p className="text-xs text-slate-500">Last updated: January 2026</p>
              <div className="space-y-3 text-xs sm:text-sm text-slate-600 dark:text-on-surface-variant leading-relaxed">
                <p>
                  <strong>1. Digital Goods Nature:</strong> All courses and practice test series provided on {brand.platformName} are digital educational services delivered instantly upon purchase verification.
                </p>
                <p>
                  <strong>2. Refund Eligibility:</strong> Refund requests may be submitted within 3 days of purchase if technical issues prevent course access or if duplicate payment occurred for the same order. Approved refunds are credited back to the original bank account within 5-7 business days.
                </p>
                <p>
                  <strong>3. Failed Payments:</strong> If a payment is debited from your account but the order remains pending, please contact support@adyansh.academy with your UTR/RRN reference for instant verification or reversal.
                </p>
              </div>
            </div>
          )}

          {activeTab === 'shipping' && (
            <div className="space-y-4 animate-surface-enter">
              <h3 className="font-display text-xl font-bold text-slate-900 dark:text-on-surface">Shipping &amp; Delivery Policy</h3>
              <p className="text-xs text-slate-500">Last updated: January 2026</p>
              <div className="space-y-3 text-xs sm:text-sm text-slate-600 dark:text-on-surface-variant leading-relaxed">
                <p>
                  As <strong>{brand.platformName}</strong> provides 100% digital online education, video lectures, chapter MCQ sets, and PDF scorecards, no physical shipping of goods is applicable.
                </p>
                <p>
                  <strong>Instant Digital Access:</strong> Upon successful payment verification or free enrollment, course access and Telegram group invite links are provisioned instantly inside your student dashboard.
                </p>
              </div>
            </div>
          )}
        </div>

        {/* Modal Footer */}
        <div className="h-16 px-5 border-t border-slate-200 dark:border-outline-variant bg-slate-50/70 dark:bg-surface-low/70 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2 text-xs text-slate-500">
            <ShieldCheck className="w-4 h-4 text-[var(--brand-text)] shrink-0" />
            <span>Verified Individual Merchant &amp; Policy Compliance</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="h-10 px-5 rounded-[12px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] text-xs font-semibold transition-colors cursor-pointer"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
