'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';

const NAV = [
  { href: '/inbox', label: 'Inbox' },
  { href: '/collections', label: 'Collections' },
  { href: '/tags', label: 'Tags' },
  { href: '/search', label: 'Search' },
  { href: '/settings', label: 'Settings' },
];

export function Sidebar() {
  const path = usePathname();
  return (
    <aside className="sidebar">
      <h1>SNS Bookmark Intelligence</h1>
      <nav>
        {NAV.map((n) => (
          <Link key={n.href} href={n.href} className={path.startsWith(n.href) ? 'active' : ''}>
            {n.label}
          </Link>
        ))}
      </nav>
    </aside>
  );
}
