import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { RomanizeActorsButton } from "../src/components/catalog/RomanizeActorsButton";
import { ACTOR_NAMES_BATCH_SIZE, ACTOR_NAMES_CACHE_KEY, applyActorNames, resolveActorNames } from "../src/services/actorNames";
import { getPersonNames } from "../src/services/tmdb";
import { sparqlQuery, WikidataHttpError } from "../src/services/wikidata";
import { useCatalogStore } from "../src/store/catalogStore";
import type { DoramaRecord } from "../src/types/models";

vi.mock("../src/services/tmdb", () => ({ getPersonNames: vi.fn() }));
vi.mock("../src/services/wikidata", async (original) => ({
  ...await original<typeof import("../src/services/wikidata")>(), sparqlQuery: vi.fn(),
}));
const response = (key = "123", name = "Lee Joo-bin") => ({ results: { bindings: [{
  key: { type: "literal" as const, value: key }, name: { type: "literal" as const, value: name },
}] } });
const record = (id: string, personId = "123", name = "이주빈"): DoramaRecord => ({
  id, title: id, addedAt: 1, cast: [{ personId, name, order: 0, protagonist: true }],
});
beforeEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
  useCatalogStore.setState({ doramas: [record("one"), record("two", "alias")], actorAliases: { alias: "123" } });
  vi.mocked(sparqlQuery).mockResolvedValue(response());
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe("romanização de nomes", () => {
  it("consulta uma vez por ator e salva todas as aparições pelo botão", async () => {
    render(<RomanizeActorsButton />);
    await userEvent.setup().click(screen.getByRole("button", { name: "Romanizar nomes dos atores" }));
    expect(await screen.findByText(/1 ator atualizado\./)).toBeInTheDocument();
    expect(sparqlQuery).toHaveBeenCalledTimes(1);
    expect(getPersonNames).not.toHaveBeenCalled();
    const persisted = JSON.parse(localStorage.getItem("dorama_graph_data")!);
    expect(persisted.actorAliases).toEqual({ alias: "123" });
    for (const dorama of persisted.doramas) {
      expect(dorama.cast[0]).toMatchObject({ name: "Lee Joo-bin", order: 0, protagonist: true });
    }
  });

  it("reutiliza nome latino existente e preserva nomes já romanizados", async () => {
    const doramas = [record("one"), record("two", "123", "Lee Joo-bin")];
    const { names } = await resolveActorNames(doramas, {}, vi.fn());
    expect(getPersonNames).not.toHaveBeenCalled();
    expect(sparqlQuery).not.toHaveBeenCalled();
    expect(applyActorNames(doramas, {}, names)[0].cast[0].name).toBe("Lee Joo-bin");
    expect(doramas[0].cast[0].name).toBe("이주빈");
  });

  it("resolve ator somente Wikidata pelo label inglês", async () => {
    vi.mocked(sparqlQuery).mockResolvedValue(response("Q123"));
    const { names } = await resolveActorNames([record("one", "Q123")], {}, vi.fn());
    expect(names.get("Q123")).toBe("Lee Joo-bin");
    expect(getPersonNames).not.toHaveBeenCalled();
  });

  it("preserva nomes sem resultado e continua após falha de rede", async () => {
    vi.mocked(sparqlQuery).mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(response("456"));
    const doramas = Array.from({ length: ACTOR_NAMES_BATCH_SIZE + 1 }, (_, i) => record(String(i), String(i === ACTOR_NAMES_BATCH_SIZE ? 456 : 1000 + i)));
    const { names, unresolved } = await resolveActorNames(doramas, {}, vi.fn());
    expect(unresolved).toBe(ACTOR_NAMES_BATCH_SIZE);
    expect(applyActorNames(doramas, {}, names)[0].cast[0].name).toBe("이주빈");
    expect(names.get("456")).toBe("Lee Joo-bin");
  });

  it("resolve 500 atores em 5 consultas e reutiliza resultados negativos por sete dias", async () => {
    vi.mocked(sparqlQuery).mockResolvedValue({ results: { bindings: [] } });
    const doramas = Array.from({ length: 500 }, (_, i) => record(String(i), String(1000 + i)));
    const first = await resolveActorNames(doramas, {}, vi.fn());
    expect(first).toMatchObject({ requests: 5, unresolved: 500, failed: 0 });
    expect(sparqlQuery).toHaveBeenCalledTimes(5);
    expect((await resolveActorNames(doramas, {}, vi.fn())).requests).toBe(0);
    const now = Date.now();
    vi.spyOn(Date, "now").mockReturnValue(now + 8 * 86400000);
    expect((await resolveActorNames(doramas, {}, vi.fn())).requests).toBe(5);
  });

  it("usa cache positivo mesmo se o nome em coreano reaparecer", async () => {
    const doramas = [record("one")];
    await resolveActorNames(doramas, {}, vi.fn());
    const result = await resolveActorNames(doramas, {}, vi.fn());
    expect(result.names.get("123")).toBe("Lee Joo-bin");
    expect(result.requests).toBe(0);
  });

  it("inclui QID e TMDB no mesmo lote e ignora identificadores inválidos", async () => {
    await resolveActorNames([record("one", "Q123"), record("two", "456"), record("bad", 'Q1 } evil')], {}, vi.fn());
    expect(sparqlQuery).toHaveBeenCalledTimes(1);
    const query = vi.mocked(sparqlQuery).mock.calls[0][0];
    expect(query).toContain("wd:Q123");
    expect(query).toContain('"456"');
    expect(query).not.toContain("evil");
  });

  it("cache corrompido não bloqueia e falhas não são salvas como ausência", async () => {
    localStorage.setItem(ACTOR_NAMES_CACHE_KEY, "invalid");
    vi.mocked(sparqlQuery).mockRejectedValueOnce(new Error("offline"));
    expect((await resolveActorNames([record("one")], {}, vi.fn())).failed).toBe(1);
    const retry = await resolveActorNames([record("one")], {}, vi.fn());
    expect(retry.requests).toBe(1);
    expect(retry.names.get("123")).toBe("Lee Joo-bin");
  });

  it("para os lotes quando recebe 429, sem consultas individuais nem repetição automática", async () => {
    vi.mocked(sparqlQuery).mockRejectedValue(new WikidataHttpError(429, "60"));
    const doramas = Array.from({ length: 250 }, (_, i) => record(String(i), String(1000 + i)));
    const result = await resolveActorNames(doramas, {}, vi.fn());
    expect(result).toMatchObject({ requests: 1, unresolved: 250, failed: 250 });
    expect(sparqlQuery).toHaveBeenCalledTimes(1);
  });

  it("não altera estado quando persistência falha", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("quota"); });
    render(<RomanizeActorsButton />);
    await userEvent.setup().click(screen.getByRole("button", { name: "Romanizar nomes dos atores" }));
    expect(await screen.findByText("Falha ao salvar os nomes. Tente novamente.")).toBeInTheDocument();
    expect(useCatalogStore.getState().doramas[0].cast[0].name).toBe("이주빈");
  });
});
