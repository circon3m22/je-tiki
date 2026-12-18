"use client";

import { FunctionsFetchError, FunctionsHttpError } from "@supabase/supabase-js";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { useCart } from "@/components/cart-provider";
import { CloseIcon, MinusIcon, PlusIcon } from "@/components/icons";
import {
  calculateShipping,
  formatPrice,
  FREE_SHIPPING_THRESHOLD,
} from "@/lib/money";
import { products } from "@/lib/products";
import { getSupabaseBrowserClient } from "@/lib/supabase";
import { assetPath } from "@/lib/asset-path";
import type { Product } from "@/lib/types";
import { mapSupabaseProduct } from "@/lib/supabase-product";
import { useModalFocus } from "@/lib/use-modal-focus";
import { usePresence } from "@/lib/use-presence";

export function CartDrawer() {
  const router = useRouter();
  const supabase = getSupabaseBrowserClient();
  const { lines, isOpen, closeCart, updateQuantity, removeItem, clearCart, prepareCheckout } = useCart();
  const present = usePresence(isOpen);
  const [checkout, setCheckout] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const [catalogProducts, setCatalogProducts] = useState<Product[]>(supabase ? [] : products);
  const [catalogReady, setCatalogReady] = useState(!supabase);
  const [checkingCheckout, setCheckingCheckout] = useState(false);
  const [checkoutRetry, setCheckoutRetry] = useState(0);
  const [legalDocumentsPublished, setLegalDocumentsPublished] = useState(false);
  const closeRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLElement>(null);
  const checkoutRef = useRef<HTMLFormElement>(null);
  const submittingRef = useRef(false);
  const checkoutAttempt = useRef<{ payload: string; id: string } | null>(null);
  const dismissCart = useCallback(() => {
    if (!submittingRef.current) closeCart();
  }, [closeCart]);

  useModalFocus({ active: present, containerRef: dialogRef, onClose: dismissCart });

  const items = lines.flatMap((line) => {
    const product = catalogProducts.find((item) => item.slug === line.slug);
    return product ? [{ ...line, product }] : [];
  });
  const missingLines = lines.filter((line) => !catalogProducts.some((product) => product.slug === line.slug));
  const subtotal = items.reduce(
    (sum, item) => sum + item.product.price * item.quantity,
    0,
  );
  const shipping = items.length ? calculateShipping(subtotal) : 0;
  const total = subtotal + shipping;
  const remaining = Math.max(0, FREE_SHIPPING_THRESHOLD - subtotal);
  const checkoutBlocked = missingLines.length > 0 || items.some(({ product, quantity }) => (
    !product.orderable || (product.stock > 0 && quantity > product.stock)
  ));
  const checkoutAvailable = Boolean(supabase) && catalogReady && legalDocumentsPublished && !checkingCheckout;

  useEffect(() => {
    if (!supabase || !isOpen) return;
    let active = true;
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 15000);
    setCheckingCheckout(true);
    void (async () => {
      const [productResult, legalResult] = await Promise.all([
        supabase.from("products").select("slug,name,subtitle,description,price,orderable,stock_quantity,material,wood_type,metal,dimensions,care,categories(name),product_images(storage_path,external_url,sort_order)").eq("status", "published").abortSignal(controller.signal),
        supabase.from("legal_documents").select("slug").eq("published", true).in("slug", ["offer", "privacy", "personal-data", "returns"]).abortSignal(controller.signal),
      ]);
      window.clearTimeout(timeout);
      if (!active) return;
      if (productResult.data) setCatalogProducts(productResult.data.map((row) => mapSupabaseProduct(row, products.find((item) => item.slug === row.slug))));
      const publishedSlugs = new Set((legalResult.data ?? []).map((document) => document.slug));
      setLegalDocumentsPublished(["offer", "privacy", "personal-data", "returns"].every((slug) => publishedSlugs.has(slug)));
      setCatalogReady(Boolean(productResult.data));
      setCheckingCheckout(false);
    })();
    return () => {
      active = false;
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [checkoutRetry, isOpen, supabase]);

  useEffect(() => {
    if (!present) { setCheckout(false); setSubmitError(""); }
  }, [present]);

  useEffect(() => {
    if (!isOpen) return;
    const frame = window.requestAnimationFrame(() => {
      dialogRef.current?.scrollTo({ top: 0, behavior: "instant" });
      const target = checkout
        ? checkoutRef.current?.querySelector<HTMLInputElement>("input")
        : closeRef.current;
      target?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [checkout, isOpen]);

  if (!present) return null;

  const retryCheck = supabase && !checkingCheckout && !checkoutAvailable && (
    <button className="text-button" type="button" onClick={() => setCheckoutRetry((value) => value + 1)}>
      Проверить ещё раз
    </button>
  );

  async function submitOrder(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submittingRef.current) return;
    if (!supabase || !checkoutAvailable || checkoutBlocked) {
      setSubmitError("Оформление временно недоступно. Попробуйте позже.");
      return;
    }

    const form = new FormData(event.currentTarget);
    submittingRef.current = true;
    setSubmitting(true);
    setSubmitError("");

    type OrderResponse = { order_number?: string; error?: string };
    let data: OrderResponse | null = null;
    let error: unknown = null;
    try {
      const body = {
        customer_name: form.get("name"),
        customer_phone: form.get("phone"),
        customer_email: form.get("email"),
        shipping_city: form.get("city"),
        shipping_address: form.get("address"),
        shipping_method: form.get("shipping"),
        comment: form.get("comment") || null,
        offer_accepted: form.get("offer_accepted") === "on",
        personal_data_consent: form.get("personal_data_consent") === "on",
        expected_lines: Object.fromEntries(lines.map(({ slug, quantity }) => [slug, quantity])),
        expected_total: total,
      };
      const payload = JSON.stringify(body);
      if (checkoutAttempt.current?.payload !== payload) {
        checkoutAttempt.current = { payload, id: crypto.randomUUID() };
      }
      await prepareCheckout();
      const result = await supabase.functions.invoke("create-order", {
        timeout: 30000,
        body: { ...body, checkout_request_id: checkoutAttempt.current.id },
      });
      data = result.data as OrderResponse | null;
      error = result.error;
      if (error instanceof FunctionsHttpError) {
        data = await error.context.json().catch(() => null) as OrderResponse | null;
      }
    } catch (caughtError) {
      error = caughtError;
    }

    submittingRef.current = false;
    setSubmitting(false);
    if (error || !data?.order_number) {
      const status = error instanceof FunctionsHttpError ? error.context.status :
        error && typeof error === "object" && "status" in error ? error.status : null;
      const code = data?.error ?? (error instanceof Error ? error.message : undefined);
      if (error instanceof FunctionsFetchError) {
        setSubmitError("Нет ответа от магазина. Проверьте соединение и повторите отправку без изменения данных, чтобы избежать дубля.");
        return;
      }
      if (status === 429 || status === 401) {
        setSubmitError(status === 429
          ? "Слишком много попыток. Подождите несколько минут и повторите заказ."
          : "Сеанс истёк. Обновите страницу и повторите оформление. Товары останутся в корзине.");
        return;
      }
      const cartChanged = code === "empty_cart" || code === "stock_changed" || code === "cart_changed";
      if (cartChanged || code === "price_changed" || code === "legal_documents_unavailable") {
        setCheckingCheckout(true);
        setCheckoutRetry((value) => value + 1);
      }
      setSubmitError(
        cartChanged
          ? "Состав корзины изменился. Вернитесь в корзину, проверьте товары и попробуйте ещё раз."
          : code === "price_changed"
            ? "Стоимость заказа изменилась. Проверьте новую сумму перед подтверждением."
          : code === "invalid_checkout"
            ? "Проверьте контактные данные и отметьте оба согласия."
          : code === "legal_documents_unavailable"
            ? "Оформление временно недоступно. Товары остались в корзине. Попробуйте позже."
          : "Не удалось подготовить заказ. Товары остались в корзине. Попробуйте ещё раз.",
      );
      return;
    }

    const orderNumber = data.order_number as string;

    checkoutAttempt.current = null;
    clearCart();
    closeCart();
    router.push(`/order/success?number=${encodeURIComponent(orderNumber)}`);
  }

  return (
    <div className="drawer-backdrop" data-state={isOpen ? "open" : "closing"} role="presentation" onMouseDown={dismissCart}>
      <aside
        ref={dialogRef}
        tabIndex={-1}
        className={`cart-drawer${checkout ? "" : " cart-drawer--basket"}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="cart-title"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="drawer-header">
          <h2 id="cart-title">{checkout ? "Контакты и доставка" : "Корзина"}</h2>
          <button ref={closeRef} data-modal-initial-focus className="icon-button" type="button" onClick={dismissCart} disabled={submitting} aria-label="Закрыть корзину">
            <CloseIcon className="icon" />
          </button>
        </div>

        {!checkout ? (
          <>
            <div className="drawer-content">
              {lines.length > 0 && !catalogReady && checkingCheckout ? (
                <div className="empty-cart" role="status"><p className="empty-title">Загружаем корзину…</p></div>
              ) : lines.length === 0 ? (
                <div className="empty-cart">
                  <p className="empty-title">В корзине пока пусто</p>
                  <button className="text-link" type="button" onClick={() => { closeCart(); router.push("/catalog"); }}>
                    Перейти в каталог
                  </button>
                </div>
              ) : (
                <div className="cart-lines">
                  {items.map(({ product, quantity }) => (
                    <article className="cart-line" key={product.slug}>
                      <div className="cart-line-image">
                        <Image src={product.image ?? assetPath("/je-tiki-logo-v2.svg")} alt="" fill sizes="96px" />
                      </div>
                      <div className="cart-line-info">
                        <div className="cart-line-title">
                          <div><h3>{product.name}</h3><p>{product.subtitle}</p></div>
                          <p className="price">{formatPrice(product.price * quantity)}</p>
                        </div>
                        {!product.orderable && <p className="checkout-unavailable" role="status">Товар временно недоступен для заказа.</p>}
                        {product.stock > 0 && quantity > product.stock && <p className="checkout-unavailable" role="status">Доступно только: {product.stock}. Уменьшите количество.</p>}
                        <div className="cart-line-actions">
                          <div className="quantity compact" aria-label={`Количество товара ${product.name}`}>
                            <button type="button" aria-label="Уменьшить количество" onClick={() => updateQuantity(product.slug, quantity - 1)}>
                              <MinusIcon className="icon-sm" />
                            </button>
                            <span className="tabular">{quantity}</span>
                            <button
                              type="button"
                              aria-label="Увеличить количество"
                              disabled={quantity >= (product.stock > 0 ? Math.min(product.stock, 99) : 99)}
                              onClick={() => updateQuantity(product.slug, quantity + 1)}
                            >
                              <PlusIcon className="icon-sm" />
                            </button>
                          </div>
                          <button className="remove-button" type="button" onClick={() => removeItem(product.slug)}>Удалить</button>
                        </div>
                      </div>
                    </article>
                  ))}
                  {missingLines.map((line) => (
                    <article className="cart-line" key={line.slug}>
                      <div className="cart-line-image">
                        <Image src={assetPath("/je-tiki-logo-v2.svg")} alt="" fill sizes="96px" />
                      </div>
                      <div className="cart-line-info">
                        <div className="cart-line-title"><div><h3>Товар недоступен</h3><p>{line.slug}</p></div></div>
                        <p className="checkout-unavailable" role="status">{!catalogReady ? "Не удалось проверить наличие товара." : "Товар больше не представлен в каталоге."}</p>
                        <button className="remove-button" type="button" onClick={() => removeItem(line.slug)}>Удалить</button>
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </div>

            {lines.length > 0 && (
              <div className="drawer-summary">
                {catalogReady && !checkingCheckout && items.length > 0 && <>
                  {remaining > 0 && <p className="shipping-note">До бесплатной доставки осталось {formatPrice(remaining)}</p>}
                  <div className="summary-row"><span>Товары</span><span>{formatPrice(subtotal)}</span></div>
                  <div className="summary-row"><span>Доставка</span><span>{shipping === 0 ? "Бесплатно" : formatPrice(shipping)}</span></div>
                  <div className="summary-row total"><span>Итого</span><span>{formatPrice(total)}</span></div>
                </>}
                {!checkoutAvailable && (
                  <p id="checkout-unavailable" className="checkout-unavailable" role="status">
                    {checkingCheckout ? "Проверяем наличие и условия заказа…" : "Оформление заказов временно недоступно. Корзина сохранится на этом устройстве."}
                  </p>
                )}
                {retryCheck}
                {checkoutAvailable && checkoutBlocked && (
                  <p id="checkout-blocked" className="checkout-unavailable" role="status">
                    Проверьте доступность и количество товаров перед оформлением.
                  </p>
                )}
                <button
                  className="primary-button full"
                  type="button"
                  aria-describedby={!checkoutAvailable ? "checkout-unavailable" : checkoutBlocked ? "checkout-blocked" : undefined}
                  disabled={!checkoutAvailable || checkoutBlocked}
                  onClick={() => {
                    if (checkoutAvailable && !checkoutBlocked) setCheckout(true);
                  }}
                >
                  Оформить заказ
                </button>
              </div>
            )}
          </>
        ) : (
          <form ref={checkoutRef} className="checkout-form" onSubmit={submitOrder}>
            <div className="checkout-fields" inert={submitting}>
              <label>Имя<input required maxLength={120} name="name" autoComplete="name" placeholder="Анна" /></label>
              <label>Телефон<input required maxLength={40} name="phone" type="tel" autoComplete="tel" inputMode="tel" placeholder="+7 900 000-00-00" /></label>
              <label>Электронная почта<input required maxLength={254} name="email" type="email" autoComplete="email" inputMode="email" placeholder="name@example.com" /></label>
              <label>Город или населённый пункт<input required maxLength={160} name="city" autoComplete="address-level2" placeholder="Владивосток" /></label>
              <label>Адрес<input required maxLength={500} name="address" autoComplete="street-address" placeholder="Улица, дом, квартира" /></label>
              <fieldset>
                <legend>Способ доставки</legend>
                <label className="radio-label"><input defaultChecked type="radio" name="shipping" value="cdek" />СДЭК</label>
                <label className="radio-label"><input type="radio" name="shipping" value="post" />Почта России</label>
              </fieldset>
              <label>
                <span>Комментарий <span className="muted">(необязательно)</span></span>
                <textarea maxLength={1000} name="comment" rows={3} placeholder="Пожелания к заказу" />
              </label>
            </div>
            <fieldset className="checkout-consents" disabled={submitting}>
              <legend>Согласия для оформления заказа</legend>
              <div className="checkout-consent">
                <label htmlFor="offer-accepted">
                  <input id="offer-accepted" required name="offer_accepted" type="checkbox" />
                  <span>Я принимаю условия публичной оферты.</span>
                </label>
                <Link href="/legal/offer" target="_blank" rel="noopener noreferrer">
                  Прочитать публичную оферту<span className="sr-only"> (откроется в новой вкладке)</span>
                </Link>
              </div>
              <div className="checkout-consent">
                <label htmlFor="personal-data-consent">
                  <input id="personal-data-consent" required name="personal_data_consent" type="checkbox" />
                  <span>Я даю согласие на обработку персональных данных.</span>
                </label>
                <Link href="/legal/personal-data" target="_blank" rel="noopener noreferrer">
                  Прочитать текст согласия<span className="sr-only"> (откроется в новой вкладке)</span>
                </Link>
              </div>
            </fieldset>
            <div className="checkout-total">
              <div aria-live="polite"><span>К оплате</span><strong>{catalogReady && !checkingCheckout ? formatPrice(total) : "Уточняем…"}</strong></div>
              <p>После заказа мы свяжемся с вами и согласуем удобный пункт выдачи.</p>
            </div>
            <p className="form-error" role="alert">{submitError}</p>
            {retryCheck}
            <div className="checkout-actions">
              <button className="secondary-button" type="button" disabled={submitting} onClick={() => setCheckout(false)}>Назад к корзине</button>
              <button className="primary-button" type="submit" disabled={submitting || !checkoutAvailable || checkoutBlocked}>
                {submitting ? "Оформляем заказ…" : "Подтвердить заказ"}
              </button>
            </div>
          </form>
        )}
      </aside>
    </div>
  );
}
