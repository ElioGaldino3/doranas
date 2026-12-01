import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AddExistingActors } from "../src/components/catalog/AddExistingActors";
import { useCatalogStore } from "../src/store/catalogStore";
import { useCatalogActions } from "../src/hooks/useCatalogActions";
import type { CastMember, DoramaRecord } from "../src/types/models";

const member = (id: string, name: string): CastMember => ({ personId: id, name, order: 0, protagonist: true });
const record = (id: string, cast: CastMember[]): DoramaRecord => ({ id, title: id, addedAt: 1, cast });

beforeEach(() => {
  localStorage.clear();
  useCatalogStore.setState({ actorAliases: { alias: "popular" }, doramas: [
    record("target", [member("existing", "Existente")]),
    record("one", [member("rare", "Ana"), member("popular", "Zoe")]),
    record("two", [member("alias", "Zoe")]),
  ] });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe("adicionar atores existentes", () => {
  it("ordena, filtra, adiciona e persiste sem copiar protagonismo", async () => {
    const user = userEvent.setup();
    render(<AddExistingActors doramaId="target" />);
    await user.click(screen.getByRole("button", { name: "Adicionar atores" }));
    const list = screen.getByRole("list", { name: "Atores disponíveis" });
    const rows = within(list).getAllByRole("listitem");
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent("Zoe");
    expect(rows[0]).toHaveTextContent("2 participações");
    expect(within(list).queryByText("Existente")).not.toBeInTheDocument();
    await user.type(screen.getByRole("searchbox"), "zo");
    expect(within(list).queryByText("Ana")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Adicionar Zoe" }));
    expect(screen.queryByRole("button", { name: "Adicionar Zoe" })).not.toBeInTheDocument();
    const cast = useCatalogStore.getState().doramas[0].cast;
    expect(cast[1]).toMatchObject({ personId: "popular", order: null, protagonist: false });
    expect(JSON.parse(localStorage.getItem("dorama_graph_data")!).doramas[0].cast).toEqual(cast);
    expect(useCatalogActions().addActorToDorama("target", "popular")).toBe(true);
    expect(useCatalogStore.getState().doramas[0].cast).toHaveLength(2);
  });

  it("mantém candidato e estado intactos quando não consegue salvar", async () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("quota"); });
    const user = userEvent.setup();
    render(<AddExistingActors doramaId="target" />);
    await user.click(screen.getByRole("button", { name: "Adicionar atores" }));
    await user.click(screen.getByRole("button", { name: "Adicionar Ana" }));
    expect(screen.getByRole("status")).toHaveTextContent("Falha ao salvar");
    expect(useCatalogStore.getState().doramas[0].cast).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Adicionar Ana" })).toBeInTheDocument();
  });

  it("rejeita ator ou dorama ausente sem modificar o catálogo", () => {
    const before = useCatalogStore.getState().doramas;
    expect(useCatalogActions().addActorToDorama("missing", "popular")).toBe(false);
    expect(useCatalogActions().addActorToDorama("target", "missing")).toBe(false);
    expect(useCatalogStore.getState().doramas).toBe(before);
  });
});
