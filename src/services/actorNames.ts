import type { DoramaRecord } from "../types/models";
import { buildCanonicalIdMap, canonicalId } from "../utils/derivations";
import { getPersonNames } from "./tmdb";
import { sparqlQuery } from "./wikidata";

export const hasKoreanName = (name: string): boolean => /\p{Script=Hangul}/u.test(name);
export const isRomanizedName = (name: string): boolean =>
  /\p{Script=Latin}/u.test(name) && !/[^\p{Script=Latin}\p{M}\s.'’-]/u.test(name);

async function getWikidataName(qid: string): Promise<string | undefined> {
  if (!/^Q\d+$/.test(qid)) return undefined;
  const data = await sparqlQuery(`SELECT ?name WHERE {
    wd:${qid} rdfs:label ?name . FILTER(LANG(?name) = "en")
  }`);
  return data.results.bindings[0]?.name?.value;
}

/** Consulta uma vez por identidade; não modifica o catálogo durante a rede. */
export async function resolveActorNames(
  doramas: DoramaRecord[],
  aliases: Record<string, string>,
  onProgress: (done: number, total: number) => void,
): Promise<{ names: Map<string, string>; unresolved: number }> {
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
  let unresolved = 0;
  onProgress(0, pending.length);
  for (const [id, members] of pending) {
    let name = members.find((m) => isRomanizedName(m.name))?.name;
    for (const personId of new Set(members.map((m) => m.personId).filter((id) => /^\d+$/.test(id)))) {
      if (name) break;
      try { name = (await getPersonNames(personId)).find(isRomanizedName); } catch { /* Tenta Wikidata abaixo. */ }
    }
    if (!name) {
      const qid = members.flatMap((m) => [m.wikidataId, m.personId]).find((id) => id && /^Q\d+$/.test(id));
      if (qid) {
        try {
          const label = await getWikidataName(qid);
          if (label && isRomanizedName(label)) name = label;
        } catch { /* Preserva o nome original para nova tentativa. */ }
      }
    }
    if (name) names.set(id, name.trim());
    else unresolved++;
    onProgress(names.size + unresolved, pending.length);
  }
  return { names, unresolved };
}

export function applyActorNames(doramas: DoramaRecord[], aliases: Record<string, string>, names: Map<string, string>): DoramaRecord[] {
  const map = buildCanonicalIdMap(doramas, aliases);
  return doramas.map((dorama) => ({ ...dorama, cast: dorama.cast.map((member) => {
    const name = names.get(canonicalId(member, map, aliases));
    return name && hasKoreanName(member.name) ? { ...member, name } : member;
  }) }));
}
