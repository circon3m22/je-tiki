"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { ProductCard } from "@/components/product-card";
import { products } from "@/lib/products";
import type { Product } from "@/lib/types";
import { getSupabaseBrowserClient } from "@/lib/supabase";
import { storefrontStorageKey } from "@/lib/site-content";
import { mapSupabaseProduct } from "@/lib/supabase-product";

const categoryOrder = ["Серьги", "Подвески", "Броши", "Браслеты", "Сувениры", "Для бизнеса"];
const byName = new Intl.Collator("ru");
const fallbackCollections = [
  { slug: "amur-rhythm", name: "В ритме Амура" },
  { slug: "seven-guardians", name: "Сэвэны-хранители" },
  { slug: "on-the-way", name: "На Пути" },
  { slug: "corporate", name: "Корпоративные сувениры" },
];
type CatalogCollection = { slug: string; name: string };
type Catalog = { products: Product[]; collections: CatalogCollection[] };
const fallbackCatalog = { products, collections: fallbackCollections };

function catalogProductType(product: Product): string {
  const subtitle = product.subtitle.split("·")[0].toLocaleLowerCase("ru");
  const name = product.name.toLocaleLowerCase("ru");
  const words = (value: string) => value.match(/[а-яё]+/gu) ?? [];
  const labels: Record<string, string> = {
    "брелок": "Брелок",
    "брелоки": "Брелок",
    "брошь": "Брошь",
    "броши": "Брошь",
    "статуэтка": "Статуэтка",
    "статуэтки": "Статуэтка",
    "серьги": "Серьги",
    "серьга": "Серьги",
    "пуссеты": "Пуссеты",
    "амулет": "Амулет",
    "подвеска": "Подвеска",
    "подвески": "Подвеска",
    "браслет": "Браслет",
    "браслеты": "Браслеты",
    "закладка": "Закладка",
    "сувенир": "Сувенир",
    "аксессуар": "Аксессуар",
  };
  for (const value of [subtitle, name]) {
    const matches = [...new Set(words(value).map((word) => labels[word]).filter(Boolean))];
    if (matches.length === 1) return matches[0];
    if (matches.length > 1) return "Аксессуар";
  }
  const categories: Record<string, string> = {
    "Серьги": "Серьги",
    "Подвески": "Подвеска",
    "Броши": "Брошь",
    "Браслеты": "Браслет",
    "Сувениры": "Сувенир",
    "Для бизнеса": "Сувенир",
  };
  return categories[product.category] ?? "Изделие";
}

function belongsTo(product: Product, collection: CatalogCollection) {
  if (product.collectionSlug) return product.collectionSlug === collection.slug;
  return product.collection === collection.name || product.collection.startsWith(`${collection.name} ·`);
}

const remoteCatalogConfigured = Boolean(
  process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
);
let cachedCatalog: Catalog | null = null;

export function CatalogView() {
  return <Suspense fallback={<div className="catalog-loading">Загружаем каталог…</div>}><CatalogContent /></Suspense>;
}

function CatalogContent() {
  const searchParams = useSearchParams();
  const collection = searchParams.get("collection") ?? "";
  const category = searchParams.get("category") ?? "";
  const sort = searchParams.get("sort") ?? "";
  const groupByCollection = sort === "collection";
  const search = searchParams.get("q") ?? "";
  const query = search.trim().toLowerCase().replaceAll("ё", "е");
  const [catalog, setCatalog] = useState<Catalog | null>(() => cachedCatalog ?? (remoteCatalogConfigured ? null : fallbackCatalog));
  const [refreshing, setRefreshing] = useState(remoteCatalogConfigured && cachedCatalog === null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const selectedCollection = catalog?.collections.find(({ slug, name }) => slug === collection || name === collection);
  const categories = useMemo(() => {
    const available = new Set<string>(catalog?.products.map((product) => product.category));
    return [...categoryOrder.filter((name) => available.delete(name)), ...Array.from(available).sort(byName.compare)];
  }, [catalog]);
  const filtered = useMemo(() => {
    const matches = catalog?.products.filter((product) =>
      (!category || product.category === category) &&
      (!collection || (selectedCollection ? belongsTo(product, selectedCollection) : product.collection === collection)) &&
      (!query || [product.name, product.category, product.subtitle, product.collection, product.material, product.woodType]
        .join(" ").toLowerCase().replaceAll("ё", "е").includes(query))
    ) ?? [];
    if (sort === "asc") matches.sort((a, b) => a.price - b.price);
    if (sort === "desc") matches.sort((a, b) => b.price - a.price);
    return matches;
  }, [catalog, category, collection, selectedCollection, query, sort]);
  const groups = useMemo(() => {
    if (!groupByCollection || collection || !catalog) return [{ name: "", items: filtered }];
    const remaining = new Set(filtered);
    const result = catalog.collections.map((item) => {
      const items = filtered.filter((product) => belongsTo(product, item));
      items.forEach((product) => remaining.delete(product));
      return { name: item.name, items };
    });
    if (remaining.size) result.push({ name: "Другие изделия", items: [...remaining] });
    return result.filter(({ items }) => items.length);
  }, [catalog, collection, filtered, groupByCollection]);

  function updateQuery(values: Record<string, string>) {
    const url = new URL(window.location.href);
    for (const [key, value] of Object.entries(values)) {
      if (value) url.searchParams.set(key, value);
      else url.searchParams.delete(key);
    }
    if (url.href !== window.location.href) {
      if ("q" in values && Object.keys(values).length === 1) window.history.replaceState(null, "", url);
      else window.history.pushState(null, "", url);
    }
  }

  const productQuery = new URLSearchParams();
  if (category) productQuery.set("category", category);
  if (collection) productQuery.set("collection", collection);
  if (sort) productQuery.set("sort", sort);
  if (search) productQuery.set("q", search);

  useEffect(() => {
    const supabase = getSupabaseBrowserClient();
    if (!supabase) return;

    const client = supabase;
    let active = true;
    let request = 0;
    async function refresh() {
      const current = ++request;
      setRefreshing(true);
      const [productResult, collectionResult] = await Promise.all([
        client.from("products").select("slug,name,subtitle,description,price,orderable,stock_quantity,material,wood_type,metal,dimensions,care,categories(name),collections:collections!products_collection_id_fkey(slug,name),product_images(storage_path,external_url,sort_order)").eq("status", "published").order("slug"),
        client.from("collections").select("slug,name").eq("published", true).order("sort_order").order("slug"),
      ]);
      if (!active || current !== request) return;
      if (productResult.data && collectionResult.data) {
        cachedCatalog = {
          products: productResult.data.map((row) => mapSupabaseProduct(row, products.find((item) => item.slug === row.slug))),
          collections: collectionResult.data,
        };
        setCatalog(cachedCatalog);
        setLoadFailed(false);
      } else {
        setLoadFailed(true);
      }
      setRefreshing(false);
    }

    function onStorage(event: StorageEvent) {
      if (event.key === storefrontStorageKey) void refresh();
    }

    void refresh();
    window.addEventListener("focus", refresh);
    window.addEventListener("storage", onStorage);
    return () => {
      active = false;
      window.removeEventListener("focus", refresh);
      window.removeEventListener("storage", onStorage);
    };
  }, [retry]);

  return (
    <>
      <div className="catalog-heading">
        <h1>Каталог</h1>
        <label className="shop-search">
          <svg width="20" height="20" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6">
            <circle cx="10" cy="10" r="7"/><path d="m15 15 6 6" />
          </svg>
          <input type="search" aria-label="Поиск по каталогу" placeholder="Название или материал" value={search}
            onChange={(event) => updateQuery({ q: event.target.value })} />
        </label>
      </div>
      <div className="catalog-controls">
        <div className="category-filter" role="group" aria-label="Типы товаров">
          <button type="button" aria-pressed={!category} onClick={() => updateQuery({ category: "" })}>Все</button>
          {categories.map((name) => (
            <button type="button" key={name} aria-pressed={category === name} onClick={() => updateQuery({ category: name })}>{name}</button>
          ))}
        </div>
        <div className="shop-filters">
          <select aria-label="Коллекция" value={selectedCollection?.slug ?? collection}
            onChange={(event) => updateQuery({ collection: event.target.value, sort: groupByCollection ? "" : sort })}>
            <option value="">Все коллекции</option>
            {collection && !selectedCollection && <option value={collection}>{collection}</option>}
            {catalog?.collections.map(({ slug, name }) => <option key={slug} value={slug}>{name}</option>)}
          </select>
          <select aria-label="Сортировка" value={sort} onChange={(event) => updateQuery({ sort: event.target.value })}>
            <option value="">По умолчанию</option>
            <option value="asc">Сначала дешевле</option>
            <option value="desc">Сначала дороже</option>
            {!collection && <option value="collection">По коллекциям</option>}
          </select>
        </div>
      </div>

      <div className="catalog-results" aria-busy={refreshing}>
        {loadFailed && (
          <div className="catalog-load-note" role="status">
            <p>{catalog ? "Не удалось обновить каталог. Показана предыдущая версия." : "Каталог временно недоступен."}</p>
            <button type="button" className="secondary-button" onClick={() => setRetry((value) => value + 1)}>Повторить</button>
          </div>
        )}
        {refreshing && !catalog ? (
          <p className="catalog-loading" role="status">Загружаем каталог…</p>
        ) : catalog && (
          <>
            <div className="catalog-result-note">
              <span role="status">Найдено изделий: {filtered.length}</span>
              {(category || collection || search || sort) && <button className="text-button" type="button"
                onClick={() => updateQuery({ category: "", collection: "", sort: "", q: "" })}>Сбросить всё ×</button>}
            </div>
            {filtered.length === 0 ? (
              <div className="catalog-empty">
                <p>{category || collection || search ? "По выбранным фильтрам ничего не найдено." : "В каталоге пока нет изделий."}</p>
              </div>
            ) : groups.map(({ name, items }, groupIndex) => (
              <div className="catalog-group" key={name}>
                {name && <h2>{name}</h2>}
                <div className="catalog-grid catalog-grid--uniform">
                  {items.map((product, index) => (
                    <ProductCard key={product.slug} product={{ ...product, subtitle: catalogProductType(product) }} priority={groupIndex === 0 && index < 2} quickAdd catalogQuery={productQuery.toString()} />
                  ))}
                </div>
              </div>
            ))}
          </>
        )}
      </div>
    </>
  );
}
