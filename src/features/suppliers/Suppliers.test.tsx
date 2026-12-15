import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import App from "../../app/App";

const user = {
  id: "admin-id",
  email: "admin@example.test",
  name: "Administrateur",
  role: "Admin",
  password_change_required: false,
};
const person = { ...user, role: "User" };
const json = (body: unknown, status = 200, headers: HeadersInit = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
const empty = (status = 204) => new Response(null, { status });
const supplier = {
  supplier_id: 42,
  supplier_code: "DEMO-42",
  legal_name: "Fournisseur de démonstration",
  trade_name: null,
  tax_identifier: null,
  registration_identifier: null,
  email: "contact@example.test",
  phone: null,
  website: null,
  address_line: null,
  city: "Paris",
  country_code: "FR",
  payment_terms: null,
  is_active: true,
  created_at_utc: "2026-01-01T00:00:00Z",
  created_by_user_id: "admin-id",
  updated_at_utc: null,
  updated_by_user_id: null,
};

beforeEach(() => {
  vi.restoreAllMocks();
  Object.defineProperty(navigator, "locks", {
    configurable: true,
    value: {
      request: (_name: string, callback: () => Promise<unknown>) => callback(),
    },
  });
  vi.stubGlobal("BroadcastChannel", undefined);
});

it("permet à User de rechercher et consulter un fournisseur et ses contacts en lecture seule", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string) => {
      const url = new URL(input);
      if (url.pathname.endsWith("/me")) return json(person);
      if (url.pathname.endsWith("/laboratory")) return empty(404);
      if (url.pathname === "/api/suppliers")
        return json({
          items: [supplier],
          page: 1,
          page_size: 20,
          total_count: 1,
        });
      if (url.pathname === "/api/suppliers/42")
        return json(supplier, 200, { ETag: '"AAAAAAAAAAA="' });
      if (url.pathname === "/api/suppliers/42/contacts") return json([]);
      return empty(500);
    }),
  );
  render(<App />);
  await screen.findByRole("heading", { name: "Profil du laboratoire" });
  fireEvent.click(screen.getByRole("button", { name: "Fournisseurs" }));
  await screen.findByText("Fournisseur de démonstration");
  fireEvent.click(screen.getByRole("button", { name: "Consulter" }));
  await screen.findByRole("heading", { name: "Fournisseur de démonstration" });
  expect(screen.getByText("Aucun contact enregistré.")).toBeInTheDocument();
  const dialog = screen.getByRole("dialog", { name: supplier.legal_name });
  expect(within(dialog).getByRole("button", { name: "Retour à la liste" })).toHaveFocus();
  expect(within(dialog).getByRole("searchbox", { name: "Rechercher une référence" })).not.toHaveFocus();
  expect(
    screen.queryByRole("button", { name: "Créer un fournisseur" }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Modifier la fiche" }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Ajouter un contact" }),
  ).not.toBeInTheDocument();
});

it("charge la page suivante depuis l’API sans simuler de pagination locale", async () => {
  const secondSupplier = {
    ...supplier,
    supplier_id: 43,
    supplier_code: "DEMO-43",
    legal_name: "Deuxième fournisseur",
  };
  const fetchMock = vi.fn(async (input: string) => {
    const url = new URL(input);
    if (url.pathname.endsWith("/me")) return json(user);
    if (url.pathname.endsWith("/laboratory")) return empty(404);
    if (url.pathname === "/api/suppliers") {
      const currentPage = Number(url.searchParams.get("page"));
      return json({
        items: [currentPage === 1 ? supplier : secondSupplier],
        page: currentPage,
        page_size: 20,
        total_count: 21,
      });
    }
    return empty(500);
  });
  vi.stubGlobal("fetch", fetchMock);
  render(<App />);
  await screen.findByRole("heading", { name: "Profil du laboratoire" });
  fireEvent.click(screen.getByRole("button", { name: "Fournisseurs" }));
  await screen.findByText("Fournisseur de démonstration");
  fireEvent.click(screen.getByRole("button", { name: "Page suivante" }));
  await screen.findByText("Deuxième fournisseur");
  expect(
    fetchMock.mock.calls.some(
      ([input]) => new URL(input).searchParams.get("page") === "2",
    ),
  ).toBe(true);
});

it("affiche l’état de recherche, distingue les résultats vides et permet d’effacer le filtre", async () => {
  const fetchMock = vi.fn(async (input: string) => {
    const url = new URL(input);
    if (url.pathname.endsWith("/me")) return json(user);
    if (url.pathname.endsWith("/laboratory")) return empty(404);
    if (url.pathname === "/api/suppliers") {
      const search = url.searchParams.get("search");
      return json({
        items: search ? [] : [supplier],
        page: 1,
        page_size: 20,
        total_count: search ? 0 : 1,
      });
    }
    return empty(500);
  });
  vi.stubGlobal("fetch", fetchMock);
  render(<App />);
  await screen.findByRole("heading", { name: "Profil du laboratoire" });
  fireEvent.click(screen.getByRole("button", { name: "Fournisseurs" }));
  await screen.findByText("Fournisseur de démonstration");

  fireEvent.change(screen.getByLabelText("Rechercher un fournisseur"), {
    target: { value: "absent" },
  });
  expect(screen.getByRole("status")).toHaveTextContent(
    "Recherche des fournisseurs…",
  );
  expect(
    screen.queryByText("Fournisseur de démonstration"),
  ).not.toBeInTheDocument();
  expect(await screen.findByText("Aucun résultat")).toBeInTheDocument();
  expect(
    fetchMock.mock.calls.some(
      ([input]) => new URL(input).searchParams.get("search") === "absent",
    ),
  ).toBe(true);
  fireEvent.change(screen.getByLabelText("Rechercher un fournisseur"), {
    target: { value: "" },
  });
  await screen.findByText("Fournisseur de démonstration");
  expect(
    fetchMock.mock.calls.some(
      ([input]) => new URL(input).searchParams.get("search") === "",
    ),
  ).toBe(true);
});

it("préserve le brouillon fournisseur après 412 et exige relecture puis confirmation avec le nouvel ETag", async () => {
  let detailReads = 0;
  const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
    const url = new URL(input);
    const method = init?.method ?? "GET";
    if (url.pathname.endsWith("/me")) return json(user);
    if (url.pathname.endsWith("/laboratory")) return empty(404);
    if (url.pathname === "/api/suppliers")
      return json({
        items: [supplier],
        page: 1,
        page_size: 20,
        total_count: 1,
      });
    if (url.pathname === "/api/suppliers/42" && method === "GET") {
      detailReads++;
      return json(
        {
          ...supplier,
          legal_name:
            detailReads === 1 ? supplier.legal_name : "Nom serveur récent",
        },
        200,
        { ETag: detailReads === 1 ? '"AAAAAAAAAAA="' : '"BBBBBBBBBBB="' },
      );
    }
    if (url.pathname === "/api/suppliers/42/contacts") return json([]);
    if (url.pathname === "/api/Auth/csrf") return json({ token: "csrf-token" });
    if (url.pathname === "/api/suppliers/42" && method === "PUT")
      return json({ code: "etag_mismatch" }, 412);
    return empty(500);
  });
  vi.stubGlobal("fetch", fetchMock);
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
  render(<App />);
  await screen.findByRole("heading", { name: "Profil du laboratoire" });
  fireEvent.click(screen.getByRole("button", { name: "Fournisseurs" }));
  await screen.findByRole("button", { name: "Consulter" });
  fireEvent.click(screen.getByRole("button", { name: "Consulter" }));
  await screen.findByRole("heading", { name: "Fournisseur de démonstration" });
  fireEvent.click(screen.getByRole("button", { name: "Modifier la fiche" }));
  const name = screen.getByLabelText("Raison sociale (obligatoire)");
  fireEvent.change(name, { target: { value: "Mon brouillon conservé" } });
  fireEvent.click(
    screen.getByRole("button", { name: "Enregistrer les modifications" }),
  );
  await screen.findByText(/modifiée depuis sa lecture/);
  expect(screen.getByLabelText("Raison sociale (obligatoire)")).toHaveValue(
    "Mon brouillon conservé",
  );
  expect(
    screen.getByRole("button", { name: "Enregistrer les modifications" }),
  ).toBeDisabled();
  fireEvent.click(
    screen.getByRole("button", { name: "Relire la fiche serveur" }),
  );
  await screen.findByText(/Version relue : « Nom serveur récent »/);
  expect(screen.getByLabelText("Raison sociale (obligatoire)")).toHaveValue(
    "Mon brouillon conservé",
  );
  fireEvent.click(
    screen.getByRole("button", {
      name: "Conserver mon brouillon et le retenter avec cette version",
    }),
  );
  expect(confirm).toHaveBeenCalled();
  expect(screen.getByLabelText("Raison sociale (obligatoire)")).toHaveValue(
    "Mon brouillon conservé",
  );
  expect(
    screen.getByRole("button", { name: "Enregistrer les modifications" }),
  ).toBeEnabled();
  expect(
    fetchMock.mock.calls.filter(
      ([input, init]) =>
        new URL(input).pathname === "/api/suppliers/42" &&
        init?.method === "PUT",
    ),
  ).toHaveLength(1);
});

it("ne rejoue pas automatiquement une création incertaine et conserve les champs jusqu’à confirmation explicite", async () => {
  vi.spyOn(window, "confirm").mockReturnValue(true);
  const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
    const url = new URL(input);
    if (url.pathname.endsWith("/me")) return json(user);
    if (url.pathname.endsWith("/laboratory")) return empty(404);
    if (url.pathname === "/api/suppliers")
      return json({ items: [], page: 1, page_size: 20, total_count: 0 });
    if (url.pathname === "/api/Auth/csrf") return json({ token: "csrf-token" });
    if (url.pathname === "/api/suppliers" && init?.method === "POST")
      throw new TypeError("network");
    return empty(500);
  });
  vi.stubGlobal("fetch", fetchMock);
  render(<App />);
  await screen.findByRole("heading", { name: "Profil du laboratoire" });
  fireEvent.click(screen.getByRole("button", { name: "Fournisseurs" }));
  fireEvent.click(
    await screen.findByRole("button", { name: "Créer un fournisseur" }),
  );
  fireEvent.change(screen.getByLabelText("Code fournisseur (obligatoire)"), {
    target: { value: "DEMO-DRAFT" },
  });
  fireEvent.change(screen.getByLabelText("Raison sociale (obligatoire)"), {
    target: { value: "Brouillon fictif" },
  });
  fireEvent.click(
    screen.getByRole("button", { name: "Créer la fiche fournisseur" }),
  );
  await screen.findByText(/Résultat incertain/);
  expect(screen.getByLabelText("Code fournisseur (obligatoire)")).toHaveValue(
    "DEMO-DRAFT",
  );
  expect(screen.getByLabelText("Raison sociale (obligatoire)")).toHaveValue(
    "Brouillon fictif",
  );
  expect(
    screen.getByRole("button", { name: "Créer la fiche fournisseur" }),
  ).toBeDisabled();
  const createRequests = () =>
    fetchMock.mock.calls.filter(
      ([input, init]) =>
        new URL(input).pathname === "/api/suppliers" && init?.method === "POST",
    );
  expect(createRequests()).toHaveLength(1);
  fireEvent.click(
    screen.getByRole("button", {
      name: "Relire la liste sans renvoyer la création",
    }),
  );
  await screen.findByText(/La liste a été relue/);
  expect(screen.getByLabelText("Code fournisseur (obligatoire)")).toHaveValue(
    "DEMO-DRAFT",
  );
  expect(createRequests()).toHaveLength(1);
  fireEvent.click(
    screen.getByRole("button", {
      name: "J’ai vérifié le code, autoriser une nouvelle tentative",
    }),
  );
  expect(
    screen.getByRole("button", { name: "Créer la fiche fournisseur" }),
  ).toBeEnabled();
  expect(createRequests()).toHaveLength(1);
});

it("actualise les contacts après la création d’un fournisseur", async () => {
  const createdSupplier = {
    ...supplier,
    supplier_id: 43,
    supplier_code: "DEMO-NEW",
    legal_name: "Nouveau fournisseur DEMO",
  };
  const contact = {
    supplier_contact_id: 8,
    supplier_id: 43,
    name: "Contact DEMO",
    role: "Validation",
    email: null,
    phone: null,
    is_primary: true,
    is_active: true,
  };
  let supplierCreated = false;
  let contactCreated = false;
  const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
    const url = new URL(input);
    const method = init?.method ?? "GET";
    if (url.pathname.endsWith("/me")) return json(user);
    if (url.pathname.endsWith("/laboratory")) return empty(404);
    if (url.pathname === "/api/Auth/csrf") return json({ token: "csrf-token" });
    if (url.pathname === "/api/suppliers" && method === "POST") {
      supplierCreated = true;
      return json(createdSupplier, 201, { ETag: '"AAAAAAAAAAA="' });
    }
    if (url.pathname === "/api/suppliers")
      return json({
        items: supplierCreated ? [createdSupplier] : [],
        page: 1,
        page_size: 20,
        total_count: Number(supplierCreated),
      });
    if (url.pathname === "/api/suppliers/43/products")
      return json({ items: [], page: 1, page_size: 20, total_count: 0 });
    if (url.pathname === "/api/suppliers/43/contacts" && method === "POST") {
      contactCreated = true;
      return json(contact, 201);
    }
    if (url.pathname === "/api/suppliers/43/contacts")
      return json(contactCreated ? [contact] : []);
    return empty(500);
  });
  vi.stubGlobal("fetch", fetchMock);
  render(<App />);
  await screen.findByRole("heading", { name: "Profil du laboratoire" });
  fireEvent.click(screen.getByRole("button", { name: "Fournisseurs" }));
  fireEvent.click(await screen.findByRole("button", { name: "Créer un fournisseur" }));
  fireEvent.change(screen.getByLabelText("Code fournisseur (obligatoire)"), {
    target: { value: createdSupplier.supplier_code },
  });
  fireEvent.change(screen.getByLabelText("Raison sociale (obligatoire)"), {
    target: { value: createdSupplier.legal_name },
  });
  fireEvent.click(screen.getByRole("button", { name: "Créer la fiche fournisseur" }));

  const parentDialog = await screen.findByRole("dialog", { name: createdSupplier.legal_name });
  fireEvent.click(within(parentDialog).getByRole("button", { name: "Ajouter un contact" }));
  await screen.findByRole("dialog", { name: "Nouveau contact fournisseur" });
  fireEvent.change(screen.getByLabelText("Nom du contact (obligatoire)"), {
    target: { value: contact.name },
  });
  fireEvent.click(screen.getByRole("button", { name: "Créer le contact" }));

  await waitFor(() => expect(contactCreated).toBe(true));
  await waitFor(() =>
    expect(screen.queryByRole("dialog", { name: "Nouveau contact fournisseur" })).not.toBeInTheDocument(),
  );
  expect(within(parentDialog).getByText(contact.name)).toBeInTheDocument();
});

it("garde la liste derrière le dialogue et conserve le fournisseur parent pour le formulaire de contact", async () => {
  const contact = {
    supplier_contact_id: 7,
    supplier_id: 42,
    name: "Camille Contact",
    role: null,
    email: null,
    phone: null,
    is_primary: false,
    is_active: true,
  };
  const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
    const url = new URL(input);
    if (url.pathname.endsWith("/me")) return json(user);
    if (url.pathname.endsWith("/laboratory")) return empty(404);
    if (url.pathname === "/api/suppliers")
      return json({ items: [supplier], page: 1, page_size: 20, total_count: 1 });
    if (url.pathname === "/api/suppliers/42" && (!init?.method || init.method === "GET"))
      return json(supplier, 200, { ETag: '"AAAAAAAAAAA="' });
    if (url.pathname === "/api/suppliers/42/contacts" && init?.method === "POST")
      return json(contact, 201);
    if (url.pathname === "/api/suppliers/42/contacts")
      return json(fetchMock.mock.calls.some(([, request]) => request?.method === "POST") ? [contact] : []);
    if (url.pathname === "/api/suppliers/42/products")
      return json({ items: [], page: 1, page_size: 20, total_count: 0 });
    if (url.pathname === "/api/Auth/csrf") return json({ token: "csrf-token" });
    return empty(500);
  });
  vi.stubGlobal("fetch", fetchMock);
  render(<App />);
  await screen.findByRole("heading", { name: "Profil du laboratoire" });
  fireEvent.click(screen.getByRole("button", { name: "Fournisseurs" }));
  await screen.findByRole("button", { name: "Consulter" });
  fireEvent.click(screen.getByRole("button", { name: "Consulter" }));

  const dialog = await screen.findByRole("dialog", { name: supplier.legal_name });
  expect(screen.getByRole("region", { name: /Liste des fournisseurs/ })).toBeInTheDocument();
  expect(screen.getAllByRole("dialog")).toHaveLength(1);
  const addContactButton = within(dialog).getByRole("button", { name: "Ajouter un contact" });
  fireEvent.click(addContactButton);
  const contactPanel = await screen.findByRole("dialog", { name: "Nouveau contact fournisseur" });
  expect(contactPanel).toHaveAttribute("aria-modal", "true");
  expect(screen.getAllByRole("dialog")).toHaveLength(2);
  const contactNameInput = screen.getByLabelText("Nom du contact (obligatoire)");
  expect(contactNameInput).toHaveFocus();
  fireEvent.keyDown(contactNameInput, { key: "Escape" });
  await waitFor(() => expect(contactPanel).not.toBeInTheDocument());
  await waitFor(() => expect(addContactButton).toHaveFocus());
  fireEvent.click(addContactButton);
  const reopenedContactPanel = await screen.findByRole("dialog", { name: "Nouveau contact fournisseur" });
  expect(screen.getAllByRole("dialog")).toHaveLength(2);
  fireEvent.click(within(reopenedContactPanel).getByRole("button", { name: "Créer le contact" }));
  expect(within(reopenedContactPanel).getByRole("alert")).toHaveTextContent("Le nom est obligatoire");
  expect(fetchMock.mock.calls.some(([, request]) => request?.method === "POST")).toBe(false);
  fireEvent.change(screen.getByLabelText("Nom du contact (obligatoire)"), {
    target: { value: contact.name },
  });
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
  fireEvent.keyDown(screen.getByLabelText("Nom du contact (obligatoire)"), { key: "Escape" });
  expect(reopenedContactPanel).toBeInTheDocument();
  expect(dialog).toBeInTheDocument();
  expect(screen.getByLabelText("Nom du contact (obligatoire)")).toHaveValue(contact.name);
  confirm.mockReturnValue(true);
  fireEvent.click(within(reopenedContactPanel).getByRole("button", { name: "Annuler" }));
  await waitFor(() => expect(reopenedContactPanel).not.toBeInTheDocument());
  expect(dialog).toBeInTheDocument();
  fireEvent.click(addContactButton);
  const newContactDialog = await screen.findByRole("dialog", { name: "Nouveau contact fournisseur" });
  expect(within(newContactDialog).getByLabelText("Nom du contact (obligatoire)")).toHaveValue("");
  fireEvent.change(within(newContactDialog).getByLabelText("Nom du contact (obligatoire)"), {
    target: { value: contact.name },
  });
  fireEvent.click(screen.getByRole("button", { name: "Créer le contact" }));

  const contactCreateRequests = () =>
    fetchMock.mock.calls.filter(
      ([input, init]) =>
        new URL(input).pathname === "/api/suppliers/42/contacts" &&
        init?.method === "POST",
    );
  await waitFor(() => expect(contactCreateRequests()).toHaveLength(1));
  await waitFor(() => expect(screen.getAllByRole("dialog")).toHaveLength(1));
  expect(new Headers(contactCreateRequests()[0][1]?.headers).has("If-Match")).toBe(false);
  const addReferenceButton = screen.getByRole("button", { name: "Ajouter une référence" });
  fireEvent.click(addReferenceButton);
  const referenceDialog = await screen.findByRole("dialog", { name: "Nouvelle référence fournisseur" });
  expect(referenceDialog).toHaveAttribute("aria-modal", "true");
  expect(screen.getAllByRole("dialog")).toHaveLength(2);
  const productSearch = within(referenceDialog).getByLabelText("Rechercher un produit actif");
  expect(productSearch).toHaveFocus();
  fireEvent.keyDown(productSearch, { key: "Escape" });
  await waitFor(() => expect(referenceDialog).not.toBeInTheDocument());
  await waitFor(() => expect(addReferenceButton).toHaveFocus());
  expect(dialog).toBeInTheDocument();
});

it("modifie un contact dans un dialogue modal et conserve le brouillon en cas d’annulation refusée", async () => {
  const contact = {
    supplier_contact_id: 7,
    supplier_id: 42,
    name: "Camille Contact",
    role: "Commercial",
    email: null,
    phone: null,
    is_primary: false,
    is_active: true,
  };
  const updatedContact = { ...contact, name: "Camille Modifiée" };
  let saved = false;
  const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
    const url = new URL(input);
    if (url.pathname.endsWith("/me")) return json(user);
    if (url.pathname.endsWith("/laboratory")) return empty(404);
    if (url.pathname === "/api/Auth/csrf") return json({ token: "csrf-token" });
    if (url.pathname === "/api/suppliers")
      return json({ items: [supplier], page: 1, page_size: 20, total_count: 1 });
    if (url.pathname === "/api/suppliers/42")
      return json(supplier, 200, { ETag: '"AAAAAAAAAAA="' });
    if (url.pathname === "/api/suppliers/42/products")
      return json({ items: [], page: 1, page_size: 20, total_count: 0 });
    if (url.pathname === "/api/suppliers/42/contacts/7" && init?.method === "PATCH") {
      saved = true;
      return json(updatedContact);
    }
    if (url.pathname === "/api/suppliers/42/contacts")
      return json([saved ? updatedContact : contact]);
    return empty(500);
  });
  vi.stubGlobal("fetch", fetchMock);
  render(<App />);
  await screen.findByRole("heading", { name: "Profil du laboratoire" });
  fireEvent.click(screen.getByRole("button", { name: "Fournisseurs" }));
  fireEvent.click(await screen.findByRole("button", { name: "Consulter" }));

  const parentDialog = await screen.findByRole("dialog", { name: supplier.legal_name });
  const contactRow = (await within(parentDialog).findByText(contact.name)).closest("li")!;
  const editButton = within(contactRow).getByRole("button", { name: "Modifier" });
  fireEvent.click(editButton);
  const editDialog = await screen.findByRole("dialog", { name: "Modifier le contact fournisseur" });
  expect(editDialog).toHaveAttribute("aria-modal", "true");
  const nameInput = within(editDialog).getByLabelText("Nom du contact (obligatoire)");
  expect(nameInput).toHaveValue(contact.name);
  expect(nameInput).toHaveFocus();
  expect(within(editDialog).getByLabelText("Contact actif")).toBeChecked();
  fireEvent.keyDown(nameInput, { key: "Escape" });
  await waitFor(() => expect(editDialog).not.toBeInTheDocument());
  await waitFor(() => expect(editButton).toHaveFocus());

  fireEvent.click(editButton);
  const reopenedDialog = await screen.findByRole("dialog", { name: "Modifier le contact fournisseur" });
  const reopenedName = within(reopenedDialog).getByLabelText("Nom du contact (obligatoire)");
  fireEvent.change(reopenedName, { target: { value: updatedContact.name } });
  vi.spyOn(window, "confirm").mockReturnValue(false);
  fireEvent.keyDown(reopenedName, { key: "Escape" });
  expect(reopenedDialog).toBeInTheDocument();
  expect(reopenedName).toHaveValue(updatedContact.name);
  expect(parentDialog).toBeInTheDocument();
  fireEvent.click(within(reopenedDialog).getByRole("button", { name: "Enregistrer le contact" }));
  await waitFor(() => expect(reopenedDialog).not.toBeInTheDocument());
  await within(parentDialog).findByText(updatedContact.name);
  const patch = fetchMock.mock.calls.find(([, init]) => init?.method === "PATCH");
  expect(patch).toBeDefined();
  expect(JSON.parse(String(patch![1]?.body))).toEqual({ name: updatedContact.name });
});

it("ignore une fiche fournisseur reçue après la fermeture de son dialogue", async () => {
  let resolveDetail!: (response: Response) => void;
  const delayedDetail = new Promise<Response>((resolve) => {
    resolveDetail = resolve;
  });
  const fetchMock = vi.fn(async (input: string) => {
    const url = new URL(input);
    if (url.pathname.endsWith("/me")) return json(user);
    if (url.pathname.endsWith("/laboratory")) return empty(404);
    if (url.pathname === "/api/suppliers")
      return json({ items: [supplier], page: 1, page_size: 20, total_count: 1 });
    if (url.pathname === "/api/suppliers/42") return delayedDetail;
    return empty(500);
  });
  vi.stubGlobal("fetch", fetchMock);
  render(<App />);
  await screen.findByRole("heading", { name: "Profil du laboratoire" });
  fireEvent.click(screen.getByRole("button", { name: "Fournisseurs" }));
  await screen.findByRole("button", { name: "Consulter" });
  fireEvent.click(screen.getByRole("button", { name: "Consulter" }));
  const dialog = await screen.findByRole("dialog", { name: "Consulter le fournisseur" });
  fireEvent.click(within(dialog).getByRole("button", { name: "Fermer le dialogue" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

  await act(async () => {
    resolveDetail(json(supplier, 200, { ETag: '"AAAAAAAAAAA="' }));
    await delayedDetail;
  });
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(screen.getByRole("region", { name: /Liste des fournisseurs/ })).toBeInTheDocument();
  expect(
    fetchMock.mock.calls.some(([input]) => new URL(input).pathname.endsWith("/contacts")),
  ).toBe(false);
});

it("ignore les contacts d’une sélection précédente après fermeture et réouverture", async () => {
  let resolveFirstContacts!: (response: Response) => void;
  const delayedContacts = new Promise<Response>((resolve) => {
    resolveFirstContacts = resolve;
  });
  const oldContact = {
    supplier_contact_id: 7,
    supplier_id: 42,
    name: "Ancien contact",
    role: null,
    email: null,
    phone: null,
    is_primary: false,
    is_active: true,
  };
  const currentContact = { ...oldContact, supplier_contact_id: 8, name: "Contact actuel" };
  let contactReads = 0;
  const fetchMock = vi.fn(async (input: string) => {
    const url = new URL(input);
    if (url.pathname.endsWith("/me")) return json(user);
    if (url.pathname.endsWith("/laboratory")) return empty(404);
    if (url.pathname === "/api/suppliers")
      return json({ items: [supplier], page: 1, page_size: 20, total_count: 1 });
    if (url.pathname === "/api/suppliers/42")
      return json(supplier, 200, { ETag: '"AAAAAAAAAAA="' });
    if (url.pathname === "/api/suppliers/42/contacts") {
      contactReads++;
      return contactReads === 1 ? delayedContacts : json([currentContact]);
    }
    if (url.pathname === "/api/suppliers/42/products")
      return json({ items: [], page: 1, page_size: 20, total_count: 0 });
    return empty(500);
  });
  vi.stubGlobal("fetch", fetchMock);
  render(<App />);
  await screen.findByRole("heading", { name: "Profil du laboratoire" });
  fireEvent.click(screen.getByRole("button", { name: "Fournisseurs" }));
  await screen.findByRole("button", { name: "Consulter" });
  fireEvent.click(screen.getByRole("button", { name: "Consulter" }));
  let dialog = await screen.findByRole("dialog", { name: supplier.legal_name });
  await screen.findByText("Chargement des contacts…");
  fireEvent.click(within(dialog).getByRole("button", { name: "Fermer le dialogue" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

  fireEvent.click(screen.getByRole("button", { name: "Consulter" }));
  dialog = await screen.findByRole("dialog", { name: supplier.legal_name });
  expect(await within(dialog).findByText(currentContact.name)).toBeInTheDocument();
  await act(async () => {
    resolveFirstContacts(json([oldContact]));
    await delayedContacts;
  });
  expect(screen.queryByText(oldContact.name)).not.toBeInTheDocument();
  expect(within(dialog).getByText(currentContact.name)).toBeInTheDocument();
});
