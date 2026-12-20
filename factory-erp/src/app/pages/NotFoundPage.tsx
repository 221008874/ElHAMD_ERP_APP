import { Link, useNavigate } from 'react-router-dom';

const iconProps = {
  xmlns: 'http://www.w3.org/2000/svg',
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 2,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
} as const;

function CompassOffIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <path d="m13.5 8.5 3 3" />
      <path d="M12 12 8.5 15.5" />
      <path d="M2 12a10 10 0 0 1 10-10" />
      <path d="M22 12a10 10 0 0 1-10 10" />
      <path d="m2 2 20 20" />
    </svg>
  );
}

function ArrowBackIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      {/* Logical arrow: points to the start of the line in RTL and LTR alike. */}
      <path d="M5 12h14" />
      <path d="m12 5 7 7-7 7" />
    </svg>
  );
}

function DashboardIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <rect x="3" y="3" width="7" height="9" rx="1" />
      <rect x="14" y="3" width="7" height="5" rx="1" />
      <rect x="14" y="12" width="7" height="9" rx="1" />
      <rect x="3" y="16" width="7" height="5" rx="1" />
    </svg>
  );
}

export default function NotFoundPage() {
  const navigate = useNavigate();

  return (
    <div className="stitch-warm flex min-h-[60vh] items-center justify-center bg-light-surface px-4 py-8 font-warm-body text-light-on-surface dark:bg-dark-surface dark:text-dark-on-surface">
      <section className="flex w-full max-w-lg flex-col items-center gap-gutter-md rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-xl text-center dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
        <div className="flex h-14 w-14 items-center justify-center rounded-full bg-light-surface-container text-light-primary dark:bg-dark-surface-container dark:text-dark-primary">
          <CompassOffIcon className="h-[30px] w-[30px]" />
        </div>
        <div dir="ltr" className="font-warm-mono text-[56px] font-semibold leading-none text-light-primary dark:text-dark-primary">
          404
        </div>
        <h1 className="font-warm-headline text-warm-headline-md">الصفحة غير موجودة</h1>
        <p className="font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
          يبدو أن المسار المطلوب غير متاح أو تم نقله إلى وحدة أخرى داخل النظام.
        </p>
        {/* `flex-wrap justify-center` (audit D17): the two buttons are ~282px
            together, which overflowed the 272px content width at a 320px viewport. */}
        <div className="flex flex-wrap justify-center gap-3 pt-2">
          <button
            type="button"
            onClick={() => navigate(-1)}
            className="inline-flex min-h-[44px] items-center justify-center gap-2 whitespace-nowrap rounded-warm border border-light-outline-variant px-gutter-lg font-warm-label text-warm-label-md text-light-on-surface transition-colors hover:bg-light-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:text-dark-on-surface dark:hover:bg-dark-surface-container dark:focus-visible:ring-dark-primary"
          >
            <ArrowBackIcon className="h-[18px] w-[18px] rotate-180 rtl:rotate-0" />
            <span>رجوع</span>
          </button>
          <Link
            to="/dashboard"
            className="inline-flex min-h-[44px] items-center justify-center gap-2 whitespace-nowrap rounded-warm bg-light-primary px-gutter-lg font-warm-label text-warm-label-lg text-light-on-primary transition-colors hover:bg-light-primary-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container dark:focus-visible:ring-dark-primary"
          >
            <DashboardIcon className="h-[18px] w-[18px]" />
            <span>الذهاب إلى لوحة التحكم</span>
          </Link>
        </div>
      </section>
    </div>
  );
}
