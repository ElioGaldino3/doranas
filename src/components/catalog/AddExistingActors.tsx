import { useState } from "react";
import { useCatalogStore } from "../../store/catalogStore";
import { useCatalogActions } from "../../hooks/useCatalogActions";
import { actorsByAppearance } from "../../utils/derivations";
import { thumbUrl } from "../../utils/images";

export function AddExistingActors({ doramaId }: { doramaId: string }) {
  const doramas = useCatalogStore((s) => s.doramas);
  const aliases = useCatalogStore((s) => s.actorAliases);
  const { addActorToDorama } = useCatalogActions();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("");
  const available = actorsByAppearance(doramas, aliases)
    .filter((actor) => !actor.doramaIds.includes(doramaId));
  const visible = available.filter((actor) =>
    actor.name.toLocaleLowerCase("pt-BR").includes(query.trim().toLocaleLowerCase("pt-BR")),
  );

  return (
    <div className="mb-4">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="rounded-xl border border-white/[0.06] bg-white/[0.03] px-4 py-2.5 text-sm font-medium text-gray-100 hover:border-amber-500/30"
      >
        {open ? "Fechar seleção de atores" : "Adicionar atores"}
      </button>
      {open && (
        <div className="mt-3 rounded-2xl border border-white/[0.06] bg-white/[0.03] p-4">
          <p className="mb-3 text-sm text-gray-400">Atores do catálogo, por quantidade de participações (maior primeiro).</p>
          <input
            type="search"
            aria-label="Buscar ator do catálogo"
            placeholder="Buscar por nome"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            className="mb-3 w-full rounded-xl border border-white/[0.06] bg-white/[0.03] px-3 py-2 text-sm text-gray-100"
          />
          <ul aria-label="Atores disponíveis" className="max-h-80 space-y-2 overflow-y-auto">
            {visible.map((actor) => (
              <li key={actor.personId} className="flex items-center gap-3 rounded-xl border border-white/[0.06] p-3">
                {actor.profileImgUrl && <img src={thumbUrl(actor.profileImgUrl)} alt="" loading="lazy" className="h-10 w-10 rounded-xl object-cover" />}
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-gray-100">{actor.name}</p>
                  <p className="text-xs text-gray-400">{actor.appearances} {actor.appearances === 1 ? "participação" : "participações"}</p>
                </div>
                <button
                  type="button"
                  aria-label={`Adicionar ${actor.name}`}
                  onClick={() => setStatus(addActorToDorama(doramaId, actor.personId)
                    ? `${actor.name} adicionado ao elenco.`
                    : "Falha ao salvar o elenco. Tente novamente.")}
                  className="rounded-xl border border-white/[0.06] px-3 py-2 text-sm text-amber-400 hover:border-amber-500/30"
                >Adicionar</button>
              </li>
            ))}
          </ul>
          {visible.length === 0 && <p className="text-sm text-gray-400">{available.length === 0
            ? "Não há outros atores no catálogo para adicionar."
            : "Nenhum ator corresponde à busca."}</p>}
        </div>
      )}
      <p role="status" className={status ? "mt-3 text-sm text-gray-400" : "sr-only"}>{status}</p>
    </div>
  );
}
