import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { RomanizeActorsButton } from "../src/components/catalog/RomanizeActorsButton";
import { applyActorNames, resolveActorNames } from "../src/services/actorNames";
import { getPersonNames } from "../src/services/tmdb";
import { sparqlQuery } from "../src/services/wikidata";
import { useCatalogStore } from "../src/store/catalogStore";
import type { DoramaRecord } from "../src/types/models";

vi.mock("../src/services/tmdb", () => ({ getPersonNames: vi.fn() }));
vi.mock("../src/services/wikidata", () => ({ sparqlQuery: vi.fn() }));
const record = (id: string, personId = "123", name = "이주빈"): DoramaRecord => ({
  id, title: id, addedAt: 1, cast: [{ personId, name, order: 0, protagonist: true }],
});
beforeEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
  useCatalogStore.setState({ doramas: [record("one"), record("two", "alias")], actorAliases: { alias: "123" } });
  vi.mocked(getPersonNames).mockResolvedValue(["이주빈", "Lee Joo-bin"]);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe("romanização de nomes", () => {
  it("consulta uma vez por ator e salva todas as aparições pelo botão", async () => {
    render(<RomanizeActorsButton />);
    await userEvent.setup().click(screen.getByRole("button", { name: "Romanizar nomes dos atores" }));
    expect(await screen.findByText("1 ator atualizado.")).toBeInTheDocument();
    expect(getPersonNames).toHaveBeenCalledTimes(1);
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
    expect(applyActorNames(doramas, {}, names)[0].cast[0].name).toBe("Lee Joo-bin");
    expect(doramas[0].cast[0].name).toBe("이주빈");
  });

  it("resolve ator somente Wikidata pelo label inglês", async () => {
    vi.mocked(sparqlQuery).mockResolvedValue({ results: { bindings: [{ name: { type: "literal", value: "Lee Joo-bin" } }] } });
    const { names } = await resolveActorNames([record("one", "Q123")], {}, vi.fn());
    expect(names.get("Q123")).toBe("Lee Joo-bin");
    expect(getPersonNames).not.toHaveBeenCalled();
  });

  it("preserva nomes sem resultado e continua após falha de rede", async () => {
    vi.mocked(getPersonNames).mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(["Lee Joo-bin"]);
    const doramas = [record("one"), record("two", "456")];
    const { names, unresolved } = await resolveActorNames(doramas, {}, vi.fn());
    expect(unresolved).toBe(1);
    expect(applyActorNames(doramas, {}, names)[0].cast[0].name).toBe("이주빈");
    expect(names.get("456")).toBe("Lee Joo-bin");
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
