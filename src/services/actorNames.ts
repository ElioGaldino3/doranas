import type { DoramaRecord } from "../types/models";
import { buildCanonicalIdMap, canonicalId } from "../utils/derivations";
import { sparqlQuery, WikidataHttpError } from "./wikidata";

export const hasKoreanName = (name: string): boolean => /\p{Script=Hangul}/u.test(name);
export const isRomanizedName = (name: string): boolean =>
  /\p{Script=Latin}/u.test(name) && !/[^\p{Script=Latin}\p{M}\s.'’-]/u.test(name);

export const ACTOR_NAMES_CACHE_KEY = "dorama_actor_names_v1";
export const ACTOR_NAMES_BATCH_SIZE = 100;
const DAY = 24 * 60 * 60 * 1000;
type CacheEntry = { name: string | null; expiresAt: number };

function readCache(): Map<string, CacheEntry> {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(ACTOR_NAMES_CACHE_KEY) ?? "{}");
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return new Map();
    return new Map(Object.entries(raw).filter(([id, entry]) =>
      /^(Q\d+|\d+)$/.test(id) && entry && typeof entry === "object" &&
      Number.isFinite(entry.expiresAt) && entry.expiresAt > Date.now() &&
      (entry.name === null || typeof entry.name === "string" && isRomanizedName(entry.name)),
    ));
  } catch { return new Map(); }
}

function saveCache(cache: Map<string, CacheEntry>): void {
  try { localStorage.setItem(ACTOR_NAMES_CACHE_KEY, JSON.stringify(Object.fromEntries(cache))); }
  catch { /* Cache opcional: não impede a atualização do catálogo. */ }
}

/** Uma consulta cobre QIDs e IDs TMDB, sem acessar a API do TMDB. */
async function getWikidataNames(ids: string[]): Promise<Map<string, string>> {
  const qids = ids.filter((id) => /^Q\d+$/.test(id));
  const tmdbIds = ids.filter((id) => /^\d+$/.test(id));
  const branches = [];
  if (qids.length) branches.push(`{
    VALUES ?item { ${qids.map((id) => `wd:${id}`).join(" ")} }
    BIND(STRAFTER(STR(?item), "/entity/") AS ?key)
  }`);
  if (tmdbIds.length) branches.push(`{
    VALUES ?key { ${tmdbIds.map((id) => `"${id}"`).join(" ")} }
    ?item wdt:P4985 ?key .
  }`);
  const data = await sparqlQuery(`SELECT ?key ?name WHERE {
    ${branches.join(" UNION ")}
    ?item rdfs:label ?name . FILTER(LANG(?name) = "en")
  }`);
  const names = new Map<string, string>();
  for (const row of data.results.bindings) {
    if (row.key?.value && row.name?.value && isRomanizedName(row.name.value)) {
      names.set(row.key.value, row.name.value.trim());
    }
  }
  return names;
}

/** Reutiliza catálogo/cache e consulta só identificadores pendentes, em lotes. */
export async function resolveActorNames(
  doramas: DoramaRecord[],
  aliases: Record<string, string>,
  onProgress: (done: number, total: number) => void,
): Promise<{ names: Map<string, string>; unresolved: number; requests: number; failed: number }> {
  const map = buildCanonicalIdMap(doramas, aliases);
  const groups = new Map<string, DoramaRecord["cast"]>();
  for (const member of doramas.flatMap((d) => d.cast)) {
    const id = canonicalId(member, map, aliases);
    const group = groups.get(id) ?? [];
    group.push(member);
    groups.set(id, group);
  }
  const pending = [...groups].filter(([, members]) => members.some((m) => hasKoreanName(m.name)));
  const names = new Map<string, string>();
  const cache = readCache();
  const remote = new Set<string>();
  const identifiers = new Map<string, string[]>();
  const failedIds = new Set<string>();
  let requests = 0;
  onProgress(0, pending.length);
  for (const [id, members] of pending) {
    const ids = [...new Set(members.flatMap((m) => [m.wikidataId, m.personId])
      .filter((value): value is string => !!value && /^(Q\d+|\d+)$/.test(value)))];
    identifiers.set(id, ids);
    const name = members.find((m) => isRomanizedName(m.name))?.name ??
      ids.map((key) => cache.get(key)?.name).find((value) => !!value);
    if (name) names.set(id, name.trim());
    else for (const key of ids) if (!cache.has(key)) remote.add(key);
  }
  const ids = [...remote];
  const resolved = new Map<string, string>();
  const settled = new Set<string>();
  const progress = () => onProgress(pending.filter(([id]) => names.has(id) ||
    identifiers.get(id)!.every((key) => !remote.has(key) || settled.has(key))).length, pending.length);
  progress();
  for (let offset = 0; offset < ids.length; offset += ACTOR_NAMES_BATCH_SIZE) {
    const batch = ids.slice(offset, offset + ACTOR_NAMES_BATCH_SIZE);
    try {
      requests++;
      const result = await getWikidataNames(batch);
      for (const key of batch) {
        const name = result.get(key) ?? null;
        if (name) resolved.set(key, name);
        cache.set(key, { name, expiresAt: Date.now() + (name ? 30 : 7) * DAY });
      }
      saveCache(cache);
    } catch (error) {
      for (const key of batch) failedIds.add(key);
      // Não insiste no serviço quando ele pede redução de tráfego.
      if (error instanceof WikidataHttpError && error.status === 429) {
        for (const key of ids.slice(offset)) { failedIds.add(key); settled.add(key); }
        break;
      }
    }
    for (const key of batch) settled.add(key);
    progress();
  }
  let failed = 0;
  for (const [id] of pending) {
    if (names.has(id)) continue;
    const keys = identifiers.get(id)!;
    const name = keys.map((key) => resolved.get(key)).find((value) => !!value);
    if (name) names.set(id, name);
    else if (keys.some((key) => failedIds.has(key))) failed++;
  }
  onProgress(pending.length, pending.length);
  return { names, unresolved: pending.length - names.size, requests, failed };
}

export function applyActorNames(doramas: DoramaRecord[], aliases: Record<string, string>, names: Map<string, string>): DoramaRecord[] {
  const map = buildCanonicalIdMap(doramas, aliases);
  return doramas.map((dorama) => ({ ...dorama, cast: dorama.cast.map((member) => {
    const name = names.get(canonicalId(member, map, aliases));
    return name && hasKoreanName(member.name) ? { ...member, name } : member;
  }) }));
}
