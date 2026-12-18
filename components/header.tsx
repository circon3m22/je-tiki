"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCart } from "@/components/cart-provider";
import { useSiteContent } from "@/components/site-content-provider";
import { BrandLogo } from "@/components/brand-logo";

export function Header() {
  const pathname = usePathname();
  const { count, openCart } = useCart();
  const about = useSiteContent("about");
  const isCatalog = pathname.startsWith("/catalog") || pathname.startsWith("/product");

  return (
    <header className="site-header site-header--fixed site-header--solid">
      <a className="skip-link" href="#main-content">Перейти к содержимому</a>
      <nav className="shop-nav" aria-label="Магазин">
        <Link href="/catalog" aria-current={isCatalog ? "page" : undefined}>Каталог</Link>
        <Link href="/#collections">Коллекции</Link>
        {about && <Link href="/#about">О мастерской</Link>}
      </nav>
      <Link className="wordmark" href="/" aria-label="JE TIKI — на главную">
        <BrandLogo className="wordmark-logo" />
      </Link>
      <button className="cart-trigger" type="button" onClick={openCart} aria-label={`Открыть корзину, товаров: ${count}`}>
        <svg aria-hidden="true" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.5" viewBox="0 0 24 24">
          <path d="M5 7h14l1 14H4L5 7ZM9 9V6a3 3 0 0 1 6 0v3" />
        </svg>
        <span>Корзина</span><span className="bag-count">{count}</span>
      </button>
    </header>
  );
}
