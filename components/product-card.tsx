"use client";

import Image from "next/image";
import Link from "next/link";
import { useState } from "react";
import { useCart } from "@/components/cart-provider";
import { productHref } from "@/lib/product-link";
import { formatPrice } from "@/lib/money";
import { assetPath } from "@/lib/asset-path";
import type { Product } from "@/lib/types";

export function ProductCard({
  product,
  priority = false,
  quickAdd = false,
  duplicate = false,
  catalogQuery = "",
}: {
  product: Product;
  priority?: boolean;
  quickAdd?: boolean;
  duplicate?: boolean;
  catalogQuery?: string;
}) {
  const { addItem } = useCart();
  const href = productHref(product.slug, catalogQuery);
  const alternateImage = product.images[1] !== product.image ? product.images[1] : undefined;
  const [requestedImage, setRequestedImage] = useState<string>();
  const [loadedImage, setLoadedImage] = useState<string>();
  const alternateReady = alternateImage && loadedImage === alternateImage;

  function requestAlternate() {
    if (alternateImage) setRequestedImage(alternateImage);
  }

  function openProduct(event: { preventDefault: () => void }) {
    if (!window.matchMedia("(min-width: 49rem) and (pointer: fine)").matches) return;
    event.preventDefault();
    const url = new URL(window.location.href);
    url.searchParams.set("product", product.slug);
    window.history.pushState({ jeTikiProduct: product.slug }, "", url);
  }

  return (
    <article className={`product-card${quickAdd ? " product-card--quick-add" : ""}`} aria-hidden={duplicate || undefined}>
      <div className="product-media">
        <Link
          href={href}
          onNavigate={openProduct}
          className={`product-image-link${alternateReady ? " product-image-link--alternate" : ""}`}
          onPointerEnter={(event) => {
            if (event.pointerType === "mouse") requestAlternate();
          }}
          onFocus={(event) => {
            if (event.currentTarget.matches(":focus-visible")) requestAlternate();
          }}
          tabIndex={duplicate ? -1 : undefined}
          onMouseDown={duplicate ? (event) => event.preventDefault() : undefined}
        >
          <span className="sr-only">Открыть украшение «{product.name}»</span>
          {product.image ? (
            <>
              <Image
                className="product-image product-image--primary"
                src={product.image}
                alt=""
                fill
                sizes="(max-width: 720px) 50vw, (max-width: 1100px) 44vw, 32vw"
                priority={priority}
              />
              {alternateImage && requestedImage === alternateImage && (
                <Image
                  className="product-image product-image--secondary"
                  src={alternateImage}
                  alt=""
                  fill
                  sizes="(max-width: 720px) 50vw, (max-width: 1100px) 44vw, 32vw"
                  loading="eager"
                  onLoad={() => setLoadedImage(alternateImage)}
                />
              )}
            </>
          ) : (
            <span className="product-placeholder" aria-hidden="true">
              <Image src={assetPath("/je-tiki-logo-v2.svg")} alt="" width={181} height={74} />
              <span>Фотография готовится</span>
            </span>
          )}
        </Link>
      </div>
      <div className="product-meta">
        <div>
          <h3>
            <Link
              href={href}
              onNavigate={openProduct}
              title={product.name}
              tabIndex={duplicate ? -1 : undefined}
              onMouseDown={duplicate ? (event) => event.preventDefault() : undefined}
            >
              {product.name}
            </Link>
          </h3>
          {product.subtitle && <p>{product.subtitle}</p>}
        </div>
        <div className="product-actions">
          <p className="price">{formatPrice(product.price)}</p>
          {quickAdd && (product.orderable ? (
            <button
              className="product-quick-add"
              type="button"
              aria-label={`Добавить «${product.name}» в корзину`}
              title="Добавить в корзину"
              tabIndex={duplicate ? -1 : undefined}
              onMouseDown={duplicate ? (event) => event.preventDefault() : undefined}
              onClick={() => addItem(product.slug)}
            >
              <svg aria-hidden="true" viewBox="0 0 24 24">
                <path d="M12 5v14M5 12h14" />
              </svg>
            </button>
          ) : <span className="product-card-availability">Недоступно</span>)}
        </div>
      </div>
    </article>
  );
}
