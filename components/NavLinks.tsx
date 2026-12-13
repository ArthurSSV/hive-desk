"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";

/** Разделы в шапке; текущий подсвечен. */
export default function NavLinks({ items }: { items: [href: string, label: string][] }) {
  const path = usePathname() || "";
  const cur = items.reduce((best, [h]) => (path === h || path.startsWith(h + "/")) && h.length > best.length ? h : best, "");
  return <>{items.map(([h, l]) => <Link key={h} prefetch={false} href={h} aria-current={h === cur ? "page" : undefined}>{l}</Link>)}</>;
}
