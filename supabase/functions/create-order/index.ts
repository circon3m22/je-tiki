import "@supabase/functions-js/edge-runtime.d.ts";
import { withSupabase } from "@supabase/server";
import { sendWebPush } from "../_shared/web-push.ts";

type CheckoutPayload = {
  customer_name?: unknown;
  customer_phone?: unknown;
  customer_email?: unknown;
  shipping_city?: unknown;
  shipping_address?: unknown;
  shipping_method?: unknown;
  comment?: unknown;
  offer_accepted?: unknown;
  personal_data_consent?: unknown;
  expected_lines?: unknown;
  expected_total?: unknown;
  checkout_request_id?: unknown;
};

function requiredText(value: unknown, maxLength: number) {
  if (typeof value !== "string") return null;
  const result = value.trim();
  return result.length > 0 && result.length <= maxLength ? result : null;
}

function isCartSnapshot(value: unknown): value is Record<string, number> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const entries = Object.entries(value);
  return entries.length > 0 && entries.every(([slug, quantity]) =>
    /^[a-z0-9-]+$/.test(slug) && typeof quantity === "number" &&
    Number.isInteger(quantity) && quantity >= 1 && quantity <= 99
  );
}

export default {
  fetch: withSupabase({ auth: "user" }, async (req, ctx) => {
    if (req.method !== "POST") {
      return Response.json({ error: "method_not_allowed" }, { status: 405 });
    }

    let payload: CheckoutPayload;
    try {
      const body: unknown = await req.json();
      if (!body || typeof body !== "object" || Array.isArray(body)) {
        return Response.json({ error: "invalid_json" }, { status: 400 });
      }
      payload = body as CheckoutPayload;
    } catch {
      return Response.json({ error: "invalid_json" }, { status: 400 });
    }

    const customerName = requiredText(payload.customer_name, 120);
    const customerPhone = requiredText(payload.customer_phone, 40);
    const customerEmail = requiredText(payload.customer_email, 254);
    const shippingCity = requiredText(payload.shipping_city, 160);
    const shippingAddress = requiredText(payload.shipping_address, 500);
    const shippingMethod = payload.shipping_method;
    const comment = typeof payload.comment === "string"
      ? payload.comment.trim().slice(0, 1000) || null
      : null;
    const userId = ctx.userClaims?.id;
    const expectedLines = payload.expected_lines;
    const expectedTotal = payload.expected_total;
    const checkoutRequestId = payload.checkout_request_id;
    // Older clients omit both fields. New clients send the cart and total shown at confirmation.
    const hasQuote = expectedLines !== undefined || expectedTotal !== undefined;

    if (
      !userId || !customerName || !customerPhone || !customerEmail ||
      !shippingCity || !shippingAddress ||
      !/^\S+@\S+\.\S+$/.test(customerEmail) ||
      (shippingMethod !== "cdek" && shippingMethod !== "post") ||
      (hasQuote && (!isCartSnapshot(expectedLines) || typeof expectedTotal !== "number"
        || !Number.isInteger(expectedTotal) || expectedTotal < 0 || expectedTotal > 2147483647)) ||
      (checkoutRequestId !== undefined && (typeof checkoutRequestId !== "string"
        || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(checkoutRequestId))) ||
      payload.offer_accepted !== true ||
      payload.personal_data_consent !== true
    ) {
      return Response.json({ error: "invalid_checkout" }, { status: 422 });
    }

    const { data, error } = await ctx.supabaseAdmin.rpc("create_order_checked", {
      p_user_id: userId,
      p_customer_name: customerName,
      p_customer_phone: customerPhone,
      p_customer_email: customerEmail,
      p_shipping_city: shippingCity,
      p_shipping_address: shippingAddress,
      p_shipping_method: shippingMethod,
      p_comment: comment,
      p_expected_lines: expectedLines ?? null,
      p_expected_total: expectedTotal ?? null,
      p_checkout_request_id: checkoutRequestId ?? null,
    });

    if (error || !data?.[0]) {
      console.error("create_order failed", error?.code ?? "empty_result");
      const knownErrors = ["legal_documents_unavailable", "empty_cart", "stock_changed", "cart_changed", "price_changed"];
      const errorCode = knownErrors.find((code) => error?.message === code) ?? "order_not_created";
      return Response.json({ error: errorCode }, { status: 409 });
    }

    const order = data[0];
    if (order.created) EdgeRuntime.waitUntil((async () => { try {
      const { data: subscriptions, error: subscriptionsError } = await ctx.supabaseAdmin
        .from("admin_push_subscriptions")
        .select("id,endpoint,p256dh,auth");
      if (subscriptionsError) throw subscriptionsError;
      await sendWebPush(ctx.supabaseAdmin, subscriptions ?? [], {
        title: `Новый заказ ${order.order_number}`,
        body: `${new Intl.NumberFormat("ru-RU").format(order.total)} ₽`,
        url: "admin/",
        tag: `je-tiki-order-${order.order_id}`,
      });
    } catch {
      console.error("Admin notification failed");
    } })());

    return Response.json({
      order_id: data[0].order_id,
      order_number: data[0].order_number,
      total: data[0].total,
      payment_status: "pending",
    }, { headers: { "Cache-Control": "no-store" } });
  }),
};
