import { useCompanyIdentity } from '../../hooks/useGeneralSettings';
import { cn } from '../../lib/utils';

/**
 * Company letterhead sourced from General Settings
 * (companyName / companyNameEn / taxId / address / contactPhone / contactEmail).
 *
 * Renders nothing when no company name has been configured, so installs that
 * never opened Settings are unaffected. Shared by printed documents
 * (`DocPrintDialog`) and the report pages so both carry the same identity.
 */
export function CompanyIdentityHeader({
  className,
  bordered = true,
}: {
  className?: string;
  /** Draw the bottom rule separating the letterhead from the content below. */
  bordered?: boolean;
}) {
  const settings = useCompanyIdentity();
  const name = settings?.companyName?.trim();
  if (!name) return null;

  const nameEn = settings?.companyNameEn?.trim();
  const taxId = settings?.taxId?.trim();
  const address = settings?.address?.trim();
  const contact = [settings?.contactPhone?.trim(), settings?.contactEmail?.trim()]
    .filter((v): v is string => !!v)
    .join(' · ');

  return (
    <div className={cn('text-center', bordered && 'border-b pb-3', className)}>
      <p className="text-base font-bold">{name}</p>
      {nameEn ? <p className="text-xs text-light-on-surface-variant dark:text-dark-on-surface-variant">{nameEn}</p> : null}
      {taxId ? <p className="text-xs text-light-on-surface-variant dark:text-dark-on-surface-variant">الرقم الضريبي / السجل التجاري: {taxId}</p> : null}
      {address ? <p className="text-xs text-light-on-surface-variant dark:text-dark-on-surface-variant">{address}</p> : null}
      {contact ? <p className="text-xs text-light-on-surface-variant dark:text-dark-on-surface-variant">{contact}</p> : null}
    </div>
  );
}
