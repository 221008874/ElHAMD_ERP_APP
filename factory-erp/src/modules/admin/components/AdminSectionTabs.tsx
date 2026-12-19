import { NavLink } from 'react-router-dom';

/**
 * Section tabs for the administration area (Stitch "المستخدمون والصلاحيات"
 * screen). The three destinations are real routes, so these are links styled as
 * tabs rather than ARIA tabs backed by state.
 */
const TABS = [
  { to: '/users', label: 'المستخدمون' },
  { to: '/roles', label: 'الأدوار ومصفوفة الصلاحيات' },
  { to: '/audit-logs', label: 'سجل التدقيق' },
];

export function AdminSectionTabs() {
  return (
    <nav aria-label="أقسام الإدارة" className="mb-4 flex flex-wrap gap-1 border-b border-outline-variant">
      {TABS.map((tab) => (
        <NavLink
          key={tab.to}
          to={tab.to}
          className={({ isActive }) =>
            `-mb-px inline-flex min-h-[44px] items-center border-b-2 px-4 text-label-lg transition-colors ${
              isActive
                ? 'border-primary text-primary'
                : 'border-transparent text-muted-foreground hover:text-foreground'
            }`
          }
        >
          {tab.label}
        </NavLink>
      ))}
    </nav>
  );
}
