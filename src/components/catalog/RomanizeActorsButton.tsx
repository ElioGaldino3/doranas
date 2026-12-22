import { useState } from "react";
import { useCatalogStore } from "../../store/catalogStore";
import { writeV2Doc } from "../../services/persistence";
import { applyActorNames, resolveActorNames } from "../../services/actorNames";

export function RomanizeActorsButton() {
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const romanize = async () => {
    setBusy(true);
    try {
      const initial = useCatalogStore.getState();
      const { names, unresolved, requests, failed } = await resolveActorNames(initial.doramas, initial.actorAliases,
        (done, total) => setStatus(`Consultando nomes… ${done} de ${total}`));
      // Usa o estado atual para preservar edições feitas durante as consultas.
      const current = useCatalogStore.getState();
      const next = applyActorNames(current.doramas, current.actorAliases, names);
      if (names.size) {
        if (!writeV2Doc(next, { actorAliases: current.actorAliases })) {
          throw new Error("Falha ao salvar os nomes. Tente novamente.");
        }
        current.setDoramas(next);
      }
      setStatus(`${names.size} ${names.size === 1 ? "ator atualizado" : "atores atualizados"}.${unresolved
        ? ` ${unresolved} sem nome romanizado disponível.${failed ? ` ${failed} com falha na consulta; tente novamente depois.` : ""}`
        : names.size === 0 ? " Nenhum nome em coreano para atualizar." : ""} ${requests} ${requests === 1 ? "consulta ao Wikidata" : "consultas ao Wikidata"}; nenhuma ao TMDB.`);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Falha ao atualizar os nomes.");
    } finally { setBusy(false); }
  };
  return (
    <div>
      <button type="button" onClick={romanize} disabled={busy}
        className="flex items-center gap-2 rounded-xl border border-white/[0.06] bg-white/[0.03] px-4 py-2.5 text-sm font-medium text-gray-400 transition-all duration-200 hover:border-amber-500/30 hover:text-amber-400 disabled:opacity-40">
        {busy ? "Atualizando nomes…" : "Romanizar nomes dos atores"}
      </button>
      <p role="status" className={status ? "mt-2 max-w-sm text-xs text-gray-400" : "sr-only"}>{status}</p>
    </div>
  );
}
