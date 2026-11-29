alter table public.orders add column checkout_request_id uuid;
create unique index orders_checkout_request_idx on public.orders (user_id, checkout_request_id)
where checkout_request_id is not null;

CREATE FUNCTION public.create_order_checked(
  p_user_id uuid,
  p_customer_name text,
  p_customer_phone text,
  p_customer_email text,
  p_shipping_city text,
  p_shipping_address text,
  p_shipping_method text,
  p_comment text,
  p_expected_lines jsonb,
  p_expected_total integer,
  p_checkout_request_id uuid
)
 RETURNS TABLE(order_id uuid, order_number text, total integer, created boolean)
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_cart_id uuid;
  v_lines jsonb;
  v_order_id uuid;
  v_order_number text;
  v_subtotal integer;
  v_shipping integer;
  v_existing_total integer;
  v_legal_document_count integer;
  v_legal_version text;
begin
  if p_user_id is null then raise exception 'missing_user'; end if;
  if p_shipping_method is null or p_shipping_method not in ('cdek', 'post') then raise exception 'invalid_shipping_method'; end if;

  -- Serialize checkouts for this cart and freeze its contents for the entire order.
  select id into v_cart_id from public.carts where user_id = p_user_id for update;

  if p_checkout_request_id is not null then
    select o.id, o.order_number, o.total into v_order_id, v_order_number, v_existing_total
    from public.orders o
    where o.user_id = p_user_id and o.checkout_request_id = p_checkout_request_id;
    if found then
      return query select v_order_id, v_order_number, v_existing_total, false;
      return;
    end if;
  end if;

  with removed as (
    delete from public.cart_items where cart_id = v_cart_id
    returning product_slug, quantity
  )
  select jsonb_object_agg(product_slug, quantity) into v_lines from removed;

  if v_lines is null then raise exception 'empty_cart'; end if;
  if p_expected_lines is not null and p_expected_lines <> v_lines then
    raise exception 'cart_changed';
  end if;

  perform p.id
  from public.products p
  join jsonb_each_text(v_lines) ci(product_slug, quantity) on ci.product_slug = p.slug
  order by p.id
  for update of p;

  if exists (
    select 1
    from jsonb_each_text(v_lines) ci(product_slug, quantity)
    left join public.products p on p.slug = ci.product_slug
    where (p.id is null or not p.orderable or p.status <> 'published' or (p.stock_quantity > 0 and p.stock_quantity < ci.quantity::integer))
  ) then
    raise exception 'stock_changed';
  end if;

  select sum(p.price * ci.quantity::integer)::integer into v_subtotal
  from jsonb_each_text(v_lines) ci(product_slug, quantity)
  join public.products p on p.slug = ci.product_slug;

  v_shipping := case when v_subtotal >= 5000 then 0 else 500 end;
  if p_expected_total is not null and p_expected_total <> v_subtotal + v_shipping then
    raise exception 'price_changed';
  end if;

  select count(*)::integer,
         string_agg(
           d.slug || ':' || to_char(d.updated_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
           ',' order by d.slug
         )
  into v_legal_document_count, v_legal_version
  from public.legal_documents d
  where d.slug in ('offer', 'privacy', 'personal-data', 'returns')
    and d.published
    and nullif(trim(d.body), '') is not null;

  if v_legal_document_count <> 4 then
    raise exception 'legal_documents_unavailable';
  end if;

  insert into public.orders (
    user_id, customer_name, customer_phone, customer_email,
    subtotal, shipping_method, shipping_cost, total,
    shipping_city, shipping_address, comment, status,
    offer_accepted_at, personal_data_consent_at, legal_version, checkout_request_id
  ) values (
    p_user_id, left(trim(p_customer_name), 120), left(trim(p_customer_phone), 40),
    left(trim(lower(p_customer_email)), 254), v_subtotal, p_shipping_method,
    v_shipping, v_subtotal + v_shipping, left(trim(p_shipping_city), 160),
    left(trim(p_shipping_address), 500), nullif(left(trim(p_comment), 1000), ''),
    'awaiting_payment', now(), now(), v_legal_version, p_checkout_request_id
  )
  returning id, orders.order_number into v_order_id, v_order_number;

  insert into public.order_items (
    order_id, product_id, product_slug, product_name, product_subtitle,
    unit_price, quantity, line_total
  )
  select v_order_id, p.id, p.slug, p.name, p.subtitle, p.price, ci.quantity::integer, p.price * ci.quantity::integer
  from jsonb_each_text(v_lines) ci(product_slug, quantity)
  join public.products p on p.slug = ci.product_slug;

  update public.products p
  set stock_quantity = p.stock_quantity - ci.quantity::integer
  from jsonb_each_text(v_lines) ci(product_slug, quantity)
  where ci.product_slug = p.slug and p.stock_quantity > 0;

  return query select v_order_id, v_order_number, v_subtotal + v_shipping, true;
end;
$function$;

revoke all on function public.create_order_checked(uuid, text, text, text, text, text, text, text, jsonb, integer, uuid)
from public, anon, authenticated;
grant execute on function public.create_order_checked(uuid, text, text, text, text, text, text, text, jsonb, integer, uuid)
to service_role;

CREATE OR REPLACE FUNCTION public.create_order(p_user_id uuid, p_customer_name text, p_customer_phone text, p_customer_email text, p_shipping_city text, p_shipping_address text, p_shipping_method text, p_comment text DEFAULT NULL::text)
 RETURNS TABLE(order_id uuid, order_number text, total integer)
 LANGUAGE sql
 SECURITY INVOKER
 SET search_path = ''
AS $$
  select result.order_id, result.order_number, result.total from public.create_order_checked(
    p_user_id, p_customer_name, p_customer_phone, p_customer_email,
    p_shipping_city, p_shipping_address, p_shipping_method, p_comment, null, null, null
  ) as result;
$$;

alter policy collection_products_public_read on public.collection_products
using (
  exists (select 1 from public.collections c where c.id = collection_products.collection_id and c.published)
  and exists (select 1 from public.products p where p.id = collection_products.product_id and p.status = 'published')
);

revoke update on public.orders from authenticated;
grant update (status, payment_status, shipping_status, tracking_number, tracking_url)
on public.orders to authenticated;

revoke execute on function public.sync_product_collection_link() from public, anon, authenticated;
revoke execute on function private.set_updated_at() from public, anon, authenticated;
